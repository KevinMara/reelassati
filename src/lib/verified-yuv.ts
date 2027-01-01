import type { FFmpeg } from "@ffmpeg/ffmpeg";

export type PicturePacket = {
  pts: number;
  duration: number;
  size: number;
  key: boolean;
};
const mib = 1024 * 1024;
function requireProof(ok: unknown): asserts ok {
  if (!ok) throw new Error("Unverified picture sequence");
}

export async function picturePayload(
  engine: FFmpeg,
  file: string,
  packets: PicturePacket[],
  path: string
) {
  const size = packets.reduce((total, packet) => total + packet.size, 0);
  requireProof(size <= 64 * mib);
  try {
    // Let the same demuxer that supplied PTS remove container headers and lacing.
    // Global -copyts persists across exec() in this core. Setting it here
    // would shift the subsequent Opus mix by another 336 samples.
    const code = await engine.exec([
      "-v",
      "fatal",
      "-y",
      "-i",
      file,
      "-map",
      "0:v:0",
      "-c:v",
      "copy",
      "-f",
      "data",
      path,
    ]);
    requireProof(code === 0);
    const bytes = await engine.readFile(path);
    requireProof(typeof bytes !== "string" && bytes.byteLength === size);
    return bytes;
  } finally {
    await engine.deleteFile(path).catch(() => false);
  }
}

// Keep at most eight packets in flight. A flush between batches would require
// restarting from a keyframe and could silently lose pictures between batches.
export async function decodePictures(
  config: VideoDecoderConfig,
  input: Uint8Array,
  packets: PicturePacket[],
  header: { width: number; height: number; ticks: number },
  signal: AbortSignal,
  mode: "av1-709" | "vp9-borders",
  batch: (
    bytes: Uint8Array<ArrayBuffer>,
    start: number,
    end: number
  ) => Promise<void>
) {
  const { width, height, ticks } = header;
  // Never hold the expanded movie in JS or the WASM heap. Blob-backed parts
  // have a separate, cumulative limit across all sources in this render.
  const frameSize = (width * height * 3) / 2;
  const batchSize =
    mode === "vp9-borders"
      ? 1
      : Math.min(24, Math.floor((36 * mib) / frameSize));
  requireProof(batchSize > 0 && packets.length > 0);
  // The border reader consumes each plane before returning. Exporters can
  // transfer their byte buffers to a worker and need fresh allocations.
  const one = mode === "vp9-borders" ? new Uint8Array(frameSize) : undefined;
  const pending: VideoFrame[] = [];
  let failed = false,
    flushed = false;
  let wake: (() => void) | undefined;
  const fail = () => {
    failed = true;
    wake?.();
  };
  const decoder = new VideoDecoder({
    output(frame) {
      if (failed || pending.length >= 8) {
        frame.close();
        fail();
        return;
      }
      pending.push(frame);
      wake?.();
    },
    error: fail,
  });
  const wait = async () => {
    if (failed || flushed || signal.aborted) return;
    await new Promise<void>(resolve => {
      const timeout = setTimeout(fail, 10000);
      wake = () => {
        clearTimeout(timeout);
        resolve();
      };
    });
    wake = undefined;
    signal.throwIfAborted();
  };
  const micros = (n: number) => Math.round((n * 1_000_000) / ticks);
  signal.addEventListener("abort", fail, { once: true });
  try {
    decoder.configure(config);
    let offset = 0,
      sent = 0;
    for (let start = 0; start < packets.length; start += batchSize) {
      signal.throwIfAborted();
      const end = Math.min(packets.length, start + batchSize);
      const raw = one ?? new Uint8Array(frameSize * (end - start));
      for (let i = start; i < end; i++) {
        signal.throwIfAborted();
        while (sent < packets.length && sent < i + 8) {
          const packet = packets[sent++];
          decoder.decode(
            new EncodedVideoChunk({
              type: packet.key ? "key" : "delta",
              timestamp: micros(packet.pts),
              duration: micros(packet.duration),
              data: input.subarray(offset, offset + packet.size),
            })
          );
          offset += packet.size;
          if (sent === packets.length)
            void decoder.flush().then(() => {
              flushed = true;
              wake?.();
            }, fail);
        }
        if (!pending.length) await wait();
        requireProof(!failed && pending.length);
        const frame = pending.shift()!;
        try {
          const color = frame.colorSpace,
            rect = frame.visibleRect;
          requireProof(
            frame.timestamp === micros(packets[i].pts) &&
              frame.format === "I420" &&
              frame.displayWidth === width &&
              frame.displayHeight === height &&
              rect &&
              !rect.x &&
              !rect.y &&
              rect.width === width &&
              rect.height === height &&
              color.fullRange === false &&
              (mode === "vp9-borders" ||
                (color.matrix === "bt709" &&
                  color.primaries === "bt709" &&
                  color.transfer === "bt709")) &&
              frame.allocationSize() === frameSize
          );
          const at = (i - start) * frameSize;
          const planes = await frame.copyTo(raw.subarray(at, at + frameSize));
          requireProof(
            planes.length === 3 &&
              planes[0].offset === 0 &&
              planes[0].stride === width &&
              planes[1].offset === width * height &&
              planes[1].stride === width / 2 &&
              planes[2].offset === (width * height * 5) / 4 &&
              planes[2].stride === width / 2
          );
        } finally {
          frame.close();
        }
      }
      signal.throwIfAborted();
      await batch(raw, start, end);
    }
    if (!flushed) await wait();
    requireProof(
      flushed && !failed && pending.length === 0 && offset === input.byteLength
    );
  } finally {
    signal.removeEventListener("abort", fail);
    if (decoder.state !== "closed") decoder.close();
    for (const frame of pending) frame.close();
  }
}
