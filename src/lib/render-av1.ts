import {
  picturePayload,
  decodePictures,
  type PicturePacket as Packet,
} from "./verified-yuv";
import { FFFSType, type FFmpeg } from "@ffmpeg/ffmpeg";
import { av1ExportAdvice } from "./i18n/locales/ui-export-recovery";
import {
  probeSourceReport,
  type RenderSourceMetadata,
} from "./render-source-probe";

const packetLimit = 4096;
const mib = 1024 * 1024;
type Header = Exclude<RenderSourceMetadata["av1"], false | undefined>;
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
    const bytes = await picturePayload(engine, source, packets, "source.av1");
    const blobs: Array<{ name: string; data: Blob }> = [];
    let list = "ffconcat version 1.0\n";
    const micros = (n: number) => Math.round((n * 1_000_000) / h.ticks);
    await decodePictures(
      config,
      bytes,
      packets,
      h,
      signal,
      "av1-709",
      async (raw, start, end) => {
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
      }
    );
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
