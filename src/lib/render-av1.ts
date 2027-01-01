import { FFFSType, type FFmpeg } from "@ffmpeg/ffmpeg";
import { av1ExportAdvice } from "./i18n/locales/ui-export-recovery";
import {
  probeSourceReport,
  type RenderSourceMetadata,
} from "./render-source-probe";

const packetLimit = 4096;
const mib = 1024 * 1024;
type Header = Exclude<RenderSourceMetadata["av1"], false | undefined>;
type Packet = { pts: number; duration: number; size: number; key: boolean };
type Budget = { pixels: number; bytes: number };

function requireProof(ok: unknown): asserts ok {
  if (!ok) throw new Error(av1ExportAdvice);
}

// Only accept a one-to-one mapping between demuxed packets, displayed frames
// and increasing source timestamps. Do not infer frame times from a nominal FPS.
async function packetsFor(engine: FFmpeg, file: string, header: Header) {
  const { packets } = await probeSourceReport(engine, file, [
    "-select_streams",
    "v:0",
    "-show_entries",
    "packet=pts,dts,duration,size,flags",
    "-read_intervals",
    `%+#${packetLimit}`,
  ]);
  requireProof(
    Array.isArray(packets) &&
      packets.length > 0 &&
      packets.length < packetLimit &&
      (header.count === undefined || header.count === packets.length)
  );
  let previous = -1;
  const result: Packet[] = packets.map(
    ({ pts, dts, duration, size, flags }, index) => {
      requireProof(
        Number.isSafeInteger(pts) &&
          dts === pts &&
          pts > previous &&
          (index > 0 || (pts === 0 && flags === "K_")) &&
          (flags === "K_" || flags === "__") &&
          Number.isSafeInteger(duration) &&
          duration > 0 &&
          duration <= header.ticks &&
          Number.isSafeInteger(+size) &&
          +size > 0
      );
      previous = pts;
      return { pts, duration, size: +size, key: flags === "K_" };
    }
  );
  const last = result[result.length - 1];
  // Matroska stores the default packet duration truncated to whole milliseconds.
  requireProof(
    last.pts < header.videoEnd &&
      Math.abs(last.pts + last.duration - header.videoEnd) <=
        (header.webm ? 1 : 0)
  );
  return result;
}

async function extract(engine: FFmpeg, file: string, packets: Packet[]) {
  const size = packets.reduce((total, packet) => total + packet.size, 0);
  requireProof(size <= 64 * mib);
  const path = "source.av1";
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
async function decode(
  config: VideoDecoderConfig,
  input: Uint8Array,
  packets: Packet[],
  header: Header,
  signal: AbortSignal,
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
  const batchSize = Math.min(24, Math.floor((36 * mib) / frameSize));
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
      const raw = new Uint8Array(frameSize * (end - start));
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
              color.matrix === "bt709" &&
              color.primaries === "bt709" &&
              color.transfer === "bt709" &&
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
    requireProof(flushed && !failed && pending.length === 0);
  } finally {
    signal.removeEventListener("abort", fail);
    if (decoder.state !== "closed") decoder.close();
    for (const frame of pending) frame.close();
  }
}

async function losslessPart(
  engine: FFmpeg,
  bytes: Uint8Array<ArrayBuffer>,
  header: Header,
  packets: Packet[],
  start: number,
  end: number,
  next: number
) {
  const { width, height, ticks } = header;
  const zero = packets[start].pts;
  const pts = packets
    .slice(start, end)
    .map((p, i) => `${p.pts - zero}*eq(N,${i})`)
    .join("+");
  const raw = "part.yuv",
    path = "part.mp4";
  try {
    await engine.writeFile(raw, bytes);
    const code = await engine.exec([
      "-v",
      "error",
      "-y",
      "-f",
      "rawvideo",
      "-pix_fmt",
      "yuv420p",
      "-s",
      `${width}x${height}`,
      "-framerate",
      `${ticks}/${next - packets[end - 1].pts}`,
      "-i",
      raw,
      "-vf",
      `settb=1/${ticks},setpts='${pts}',setsar=1`,
      "-fps_mode",
      "passthrough",
      "-enc_time_base",
      `1:${ticks}`,
      "-video_track_timescale",
      String(ticks),
      "-c:v",
      "libx264",
      "-qp",
      "0",
      "-preset",
      "ultrafast",
      "-tune",
      "zerolatency",
      "-threads",
      "1",
      "-bf",
      "0",
      "-colorspace",
      "bt709",
      "-color_range",
      "tv",
      "-color_primaries",
      "bt709",
      "-color_trc",
      "bt709",
      path,
    ]);
    requireProof(code === 0);
    const part = await engine.readFile(path);
    requireProof(typeof part !== "string" && part.byteLength > 0);
    return new Blob([part as Uint8Array<ArrayBuffer>]);
  } finally {
    await engine.deleteFile(raw).catch(() => false);
    await engine.deleteFile(path).catch(() => false);
  }
}

// Originals stay mounted for audio, verified timing and Analyzer identity.
// The lossless I420 parts live only in this render's read-only worker mount.
export async function prepareAv1Picture(
  engine: FFmpeg,
  index: number,
  metadata: RenderSourceMetadata,
  signal: AbortSignal,
  budget: Budget,
  progress: (fraction: number) => void
): Promise<RenderSourceMetadata> {
  try {
    signal.throwIfAborted();
    const h = metadata.av1;
    requireProof(
      h &&
        typeof VideoDecoder !== "undefined" &&
        typeof EncodedVideoChunk !== "undefined"
    );
    if (h.webm && metadata.hasAudio)
      requireProof(
        metadata.webmOpusPreroll &&
          (metadata.webmOpusClockThrough ?? 0) >= h.sourceEnd
      );
    const config: VideoDecoderConfig = {
      codec: `av01.0.${String(h.level).padStart(2, "0")}M.08`,
      codedWidth: h.width,
      codedHeight: h.height,
      hardwareAcceleration: "prefer-software",
      optimizeForLatency: true,
    };
    requireProof((await VideoDecoder.isConfigSupported(config)).supported);
    signal.throwIfAborted();
    const source = `/sources/input-${index}`;
    const packets = await packetsFor(engine, source, h);
    budget.pixels += packets.length * h.width * h.height;
    requireProof(budget.pixels <= 2_000_000_000);
    signal.throwIfAborted();
    const bytes = await extract(engine, source, packets);
    const blobs: Array<{ name: string; data: Blob }> = [];
    let list = "ffconcat version 1.0\n";
    const micros = (n: number) => Math.round((n * 1_000_000) / h.ticks);
    await decode(config, bytes, packets, h, signal, async (raw, start, end) => {
      const next = packets[end]?.pts ?? h.videoEnd;
      const duration = micros(next) - micros(packets[start].pts);
      const name = `p${start}.mp4`;
      const data = await losslessPart(
        engine,
        raw,
        h,
        packets,
        start,
        end,
        next
      );
      budget.bytes += data.size;
      requireProof(budget.bytes <= 768 * mib);
      blobs.push({ name, data });
      list += `file ${name}\nduration ${(duration / 1_000_000).toFixed(6)}\n`;
      progress(end / packets.length);
    });
    signal.throwIfAborted();
    const dir = `/av1-${index}`,
      file = dir + "/index.ffconcat";
    blobs.push({ name: "index.ffconcat", data: new Blob([list]) });
    await engine.createDir(dir);
    requireProof(await engine.mount(FFFSType.WORKERFS, { blobs }, dir));
    // Check the final mounted stream in its actual clock, including part joins.
    const joined = await probeSourceReport(engine, file, [
      "-select_streams",
      "v:0",
      "-show_entries",
      "packet=pts,duration:stream=codec_name,width,height,time_base,pix_fmt,color_range,color_space,color_transfer,color_primaries",
      "-read_intervals",
      `%+#${packets.length + 1}`,
    ]);
    const stream = Array.isArray(joined.streams) && joined.streams[0];
    const rows = joined.packets;
    requireProof(
      stream &&
        stream.codec_name === "h264" &&
        stream.pix_fmt === "yuv420p" &&
        stream.color_space === "bt709" &&
        stream.color_range === "tv" &&
        stream.color_transfer === "bt709" &&
        stream.color_primaries === "bt709" &&
        stream.width === h.width &&
        stream.height === h.height &&
        stream.time_base === `1/${h.ticks}` &&
        Array.isArray(rows) &&
        rows.length === packets.length &&
        rows.every((row, i) => row.pts === packets[i].pts) &&
        rows.at(-1).pts + rows.at(-1).duration === h.videoEnd
    );
    signal.throwIfAborted();
    const videoEnd = h.videoEnd / h.ticks;
    return {
      ...metadata,
      av1Picture: file,
      bt709Sdr: true,
      opaquePicture: { width: h.width, height: h.height },
      ...(videoEnd < h.sourceEnd && metadata.hasAudio
        ? {
            terminalVideo: {
              lastFrameStart: packets[packets.length - 1].pts / h.ticks,
              videoEnd,
              sourceEnd: h.sourceEnd,
            },
          }
        : {}),
    };
  } catch {
    signal.throwIfAborted();
    throw new Error(av1ExportAdvice);
  }
}
