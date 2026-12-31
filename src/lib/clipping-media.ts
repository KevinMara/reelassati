import { FFmpeg, FFFSType } from "@ffmpeg/ffmpeg";
import {
  readMp4VideoTimingByRange,
  type AnalysisVideoTiming,
} from "@contracts/analysis-proxy";
import type { Asset } from "@contracts/workspace";
import { withFfmpegLease } from "./ffmpeg-lease";
import { localSpeechSource } from "./local-speech-source";
import { resolveVideoMetadata } from "./media-metadata";
import type { UploadRequestScope } from "./platform-api";
import { renderEngineBytes } from "./render-engine-bytes";
import {
  probeRenderSource,
  sourceClockArguments,
  type RenderSourceMetadata,
} from "./render-source-probe";

export function shortMediaArguments(
  start: number,
  duration: number,
  decodeStart = start,
  webm?: RenderSourceMetadata
) {
  const offset = start - decodeStart;
  const clock = (webm?.webmOpusClockThrough ?? 0) >= start + duration - 1e-9
    ? sourceClockArguments(webm) : [];
  // A demuxer seek rounds the first Opus packet before audio filters run.
  // Seek the picture independently and read only audio from the mounted
  // original on its verified 48 kHz clock, preserving real gaps and overlaps.
  const first = Math.round(start * 48000);
  const last = first + Math.round(duration * 48000);
  const audio = clock.length
    ? [
        "asettb=1/48000,asetpts='PTS-mod(N,48)'",
        `atrim=end_pts=${last}`,
        "aresample=48000:async=1:first_pts=0:min_hard_comp=0.0005:min_comp=0.0005",
        // The cut may end inside a real gap, before a later packet proves
        // how long the silence was. Never borrow sound past this endpoint.
        `apad=whole_len=${last}`,
        `atrim=start_sample=${first}:end_sample=${last}`,
        "asetpts=PTS-STARTPTS",
      ].join(",")
    : offset > 0 ? `atrim=start=${offset},asetpts=PTS-${offset}/TB` : "";
  const picture = ["pad=ceil(iw/2)*2:ceil(ih/2)*2"];
  if (offset > 0)
    picture.unshift("settb=AVTB", `setpts=max(0\\,PTS-${offset}/TB)`);
  return [
    "-y",
    ...clock,
    "-ss",
    String(decodeStart),
    "-i",
    "/source/media",
    ...(clock.length ? [...clock, "-i", "/source/media"] : []),
    "-t",
    String(duration),
    "-map",
    "0:v:0",
    "-map",
    clock.length ? "1:a:0" : "0:a:0?",
    "-map_metadata",
    "-1",
    "-vf",
    picture.join(","),
    ...(audio ? ["-af", audio] : []),
    "-enc_time_base:v",
    "1/90000",
    "-vsync",
    "vfr",
    "-c:v",
    "libx264",
    "-pix_fmt",
    "yuv420p",
    "-preset",
    "ultrafast",
    "-crf",
    "18",
    "-threads",
    "1",
    "-c:a",
    "aac",
    "-b:a",
    "192k",
    "-movflags",
    "+faststart",
    "/short.mp4",
  ];
}

function mp4Timing(blob: Blob) {
  return readMp4VideoTimingByRange(blob.size, (offset, length) =>
    blob.slice(offset, offset + length).arrayBuffer()
  );
}

/** Seek just before the picture already on screen at the selected source time. */
export function shortDecodeStart(
  start: number,
  timing: Pick<AnalysisVideoTiming, "videoDuration" | "frameTimes"> | null
) {
  if (!timing || !start || start >= timing.videoDuration) return start;
  const frames = timing.frameTimes;
  let low = 0,
    high = frames.length;
  while (low < high) {
    const mid = Math.floor((low + high) / 2);
    if (frames[mid] <= start) low = mid + 1;
    else high = mid;
  }
  // FFmpeg parses seek positions to microseconds. Round toward the wanted frame.
  return low ? Math.max(0, Math.floor(frames[low - 1] * 1e6) / 1e6) : start;
}

/** Prove which VP9 frame is already on screen, including a cut exactly
 * on a frame. Do not infer frame times from an average rate. */
export function shortWebmDecodeStart(start: number, packets: unknown) {
  if (!Array.isArray(packets) || packets[0]?.flags !== "K_") return;
  let previous = -1;
  for (const packet of packets) {
    const pts = packet?.pts;
    if (
      !Number.isSafeInteger(pts) || pts <= previous || packet.dts !== pts ||
      (packet.flags !== "K_" && packet.flags !== "__")
    ) return;
    if (pts / 1000 > start) {
      if (previous >= 0) return previous / 1000;
      // Preserve a genuine initial picture offset rather than inventing a frame.
      if (pts === 7 || pts === 47) return 0;
      return;
    }
    previous = pts;
  }
}

async function shortWebmClock(
  ffmpeg: FFmpeg, source: Blob, start: number, end: number, signal: AbortSignal
) {
  if (source.size < 4 || source.size > 64 * 1024 * 1024) return;
  const report = "short-clock.json";
  let probing = false;
  try {
    const header = new DataView(await source.slice(0, 4).arrayBuffer());
    if (header.getUint32(0) !== 0x1a45dfa3) return;
    const metadata = await probeRenderSource(ffmpeg, "/source/media", undefined, true);
    if (!metadata.webmOpusPreroll || !metadata.opaquePicture ||
        (metadata.webmOpusClockThrough ?? 0) < end) return;
    signal.throwIfAborted();
    probing = true;
    const code = await ffmpeg.ffprobe([
      "-v", "error", "-show_error", "-select_streams", "v:0",
      "-show_entries", "packet=pts,dts,flags",
      "-read_intervals", `${start}%+#4096`, "-of", "json", "/source/media", "-o", report,
    ]);
    if (code !== 0 && code !== -1) return;
    const text = await ffmpeg.readFile(report, "utf8");
    if (typeof text !== "string") return;
    const data = JSON.parse(text);
    if (!data || "error" in data) return;
    const decodeStart = shortWebmDecodeStart(start, data.packets);
    if (decodeStart !== undefined) return { metadata, decodeStart };
  } catch {
    // An incomplete probe must not opt in to timestamp compensation.
    signal.throwIfAborted();
  } finally {
    if (probing) await ffmpeg.deleteFile(report).catch(() => false);
  }
}

/** The MP4 presentation edit list includes the entire last picture's hold.
 * Packets from older demuxers can omit that hold on a nonzero-start track. */
export function rangeMatchesPresentation(
  expected: number,
  measured: number,
  timing: Pick<
    AnalysisVideoTiming,
    "duration" | "videoDuration" | "frameTimes" | "audioDuration"
  > | null
) {
  const tolerance = 0.002; // browser and MP4 clocks have millisecond rounding
  if (!Number.isFinite(measured) || measured < expected - tolerance)
    return false;
  if (Math.abs(measured - expected) <= tolerance) return true;
  if (!timing || !timing.frameTimes.length) return false;
  return (
    Math.abs(timing.duration - measured) <= tolerance &&
    Math.abs(timing.videoDuration - measured) <= tolerance &&
    timing.frameTimes[timing.frameTimes.length - 1] < expected + tolerance &&
    (timing.audioDuration ?? 0) <= expected + tolerance
  );
}

/** Mount the original Blob without copying it into WASM memory. Accurate input
 * seeking decodes to the requested point instead of copying the previous keyframe. */
export async function encodeShortMedia(
  asset: Asset,
  start: number,
  end: number,
  signal: AbortSignal,
  scope: UploadRequestScope
) {
  return withFfmpegLease(signal, async () => {
    const source = await localSpeechSource(asset, signal, scope);
    const ffmpeg = new FFmpeg();
    const cancel = () => ffmpeg.terminate();
    let wasmUrl: string | undefined;
    let previewUrl: string | undefined;
    signal.addEventListener("abort", cancel, { once: true });
    try {
      signal.throwIfAborted();
      wasmUrl = URL.createObjectURL(await renderEngineBytes(signal));
      await ffmpeg.load({
        classWorkerURL: new URL("/vendor/render/worker.js", location.origin)
          .href,
        coreURL: new URL("/vendor/render/core.js", location.origin).href,
        wasmURL: wasmUrl,
      });
      signal.throwIfAborted();
      await ffmpeg.createDir("/source");
      await ffmpeg.mount(
        FFFSType.WORKERFS,
        { blobs: [{ name: "media", data: source }] },
        "/source"
      );
      const timing = await mp4Timing(source);
      const webm = timing ? undefined : await shortWebmClock(ffmpeg, source, start, end, signal);
      const decodeStart = webm?.decodeStart ?? shortDecodeStart(start, timing);
      signal.throwIfAborted();
      const code = await ffmpeg.exec(
        shortMediaArguments(start, end - start, decodeStart, webm?.metadata)
      );
      signal.throwIfAborted();
      if (code !== 0)
        throw new Error("Could not prepare the selected video range.");
      const bytes = await ffmpeg.readFile("/short.mp4");
      if (typeof bytes === "string" || !bytes.byteLength)
        throw new Error("Could not prepare the selected video range.");
      const blob = new Blob([new Uint8Array(bytes).buffer], {
        type: "video/mp4",
      });
      previewUrl = URL.createObjectURL(blob);
      const measured = await resolveVideoMetadata(
        {
          ...asset,
          kind: "video",
          url: previewUrl,
          duration: undefined,
          width: undefined,
          height: undefined,
        },
        signal
      );
      if (
        !measured.duration ||
        !rangeMatchesPresentation(
          end - start,
          measured.duration,
          await mp4Timing(blob)
        )
      ) {
        throw new Error(
          "The prepared video does not match the selected range."
        );
      }
      return {
        blob,
        width: measured.width!,
        height: measured.height!,
        duration: measured.duration,
      };
    } finally {
      signal.removeEventListener("abort", cancel);
      ffmpeg.terminate();
      if (wasmUrl) URL.revokeObjectURL(wasmUrl);
      if (previewUrl) URL.revokeObjectURL(previewUrl);
    }
  });
}
