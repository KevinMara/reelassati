import { FFmpeg, FFFSType } from "@ffmpeg/ffmpeg";
import { analysisSourceVersion, type SourceAnalysis } from "@contracts/source-analysis";
import type { Asset } from "@contracts/workspace";
import { withFfmpegLease } from "./ffmpeg-lease";
import { renderEngineBytes } from "./render-engine-bytes";
import { platformApi, type UploadRequestScope } from "./platform-api";
import { assertReviewRevision } from "./review-revision";
import { TIMELINE_MEDIA_LIMITS } from "./timeline-media";

// An explicit local measurement has its own budget. No timeline cache, no
// unbounded PCM or channel averaging. Keep only the existing numeric summary.
const maxSource = 256 * 1024 * 1024;
const maxFrames = 40_000;
const maxSeconds = TIMELINE_MEDIA_LIMITS.audioSeconds;
function requireAudio(condition: unknown): asserts condition {
  if (!condition) throw new Error("Waveform unavailable");
}

/** Decode the original sample peak for each native audio frame. A loud frame
 * breaks every quiet bin it touches. Reject unmeasured gaps, delayed tracks
 * and incomplete output instead of inventing silence at those positions. */
export function analyzerFramePeaks(text: string, rate: number) {
  requireAudio(Number.isInteger(rate) && rate >= 8000 && rate <= 96000 && text.length <= 12 * 1024 * 1024);
  const frames = text.trim().split(/^frame:/m);
  requireAudio(frames.length > 1 && frames.length <= maxFrames && !frames[0]);
  const rows: { end: number; peak: number }[] = [];
  let samples = 0, origin = 0;
  for (let i = 1; i < frames.length; i++) {
    const row = frames[i];
    const head = /^(\d+)\s+pts:\s*(-?\d+)\s+pts_time:/.exec(row);
    const count = /^lavfi\.astats\.Overall\.Number_of_samples=(\d+)(?:\.0+)?$/m.exec(row);
    const level = /^lavfi\.astats\.Overall\.Peak_level=(-inf|-?\d+(?:\.\d+)?)$/m.exec(row);
    requireAudio(head && Number(head[1]) === i - 1 && count && level);
    const pts = Number(head[2]), n = Number(count[1]);
    if (i === 1) origin = pts;
    // Allow codec priming at zero and millisecond packet-clock quantization.
    requireAudio(Math.abs(origin) <= rate * 0.008 && Math.abs(pts - origin - samples) <= rate * 0.002 &&
      n > 0 && n <= rate * 0.125 && !/Number[ _]of[ _](?:NaNs|Infs)=(?!0(?:\.0+)?$)/m.test(row));
    const peak = level[1] === "-inf" ? 0 : 10 ** (Number(level[1]) / 20);
    samples += n;
    requireAudio(samples <= rate * maxSeconds && peak >= 0 && peak <= 1);
    rows.push({ end: samples, peak });
  }
  const duration = samples / rate;
  const peaks = new Float32Array(Math.min(TIMELINE_MEDIA_LIMITS.waveformBins, Math.ceil(duration * 60)));
  let start = 0;
  for (const { end, peak } of rows) {
    const last = Math.ceil(end * peaks.length / samples);
    for (let i = Math.floor(start * peaks.length / samples); i < last; i++)
      peaks[i] = Math.max(peaks[i], peak);
    start = end;
  }
  return { duration, peaks };
}

export async function decodeAnalyzerAudio(source: Blob, signal: AbortSignal) {
  signal.throwIfAborted();
  requireAudio(source.size && source.size <= maxSource);
  const engine = new FFmpeg();
  const cancel = () => engine.terminate();
  signal.addEventListener("abort", cancel, { once: true });
  let wasmURL: string | undefined;
  try {
    wasmURL = URL.createObjectURL(await renderEngineBytes(signal));
    signal.throwIfAborted();
    await engine.load({
      classWorkerURL: new URL("/vendor/render/worker.js", location.origin).href,
      coreURL: new URL("/vendor/render/core.js", location.origin).href,
      wasmURL,
    });
    signal.throwIfAborted();
    await engine.createDir("/source");
    requireAudio(await engine.mount(FFFSType.WORKERFS, { blobs: [{ name: "original", data: source }] }, "/source"));
    const code = await engine.ffprobe([
      "-v", "error", "-show_error", "-select_streams", "a",
      "-show_entries", "stream=codec_type,sample_rate,channels,duration",
      "-of", "json", "/source/original", "-o", "audio.json"
    ]);
    const result = await engine.readFile("audio.json", "utf8");
    requireAudio((code === 0 || code === -1) && typeof result === "string" && result.length <= 16384);
    const report = JSON.parse(result);
    requireAudio(!report.error && report.streams?.length === 1);
    const stream = report.streams[0];
    const rate = Number(stream.sample_rate);
    requireAudio(stream.codec_type === "audio" && [1, 2].includes(stream.channels) &&
      Number.isInteger(rate) && rate >= 8000 && rate <= 96000);
    signal.throwIfAborted();
    const status = await engine.exec([
      "-v", "error", "-xerror", "-copyts", "-i", "/source/original", "-map", "0:a:0", "-vn",
      "-af", "astats=metadata=1:reset=1:measure_perchannel=none:measure_overall=Peak_level+Number_of_samples+Number_of_NaNs+Number_of_Infs,ametadata=mode=print:file=audio.txt",
      "-frames:a", String(maxFrames), "-t", String(maxSeconds + 1), "-f", "null", "-"
    ]);
    signal.throwIfAborted();
    requireAudio(status === 0);
    const text = await engine.readFile("audio.txt", "utf8");
    requireAudio(typeof text === "string");
    const measured = analyzerFramePeaks(text, rate);
    if (stream.duration !== undefined)
      requireAudio(Math.abs(Number(stream.duration) - measured.duration) <= 0.05);
    return measured;
  } finally {
    signal.removeEventListener("abort", cancel);
    engine.terminate();
    if (wasmURL) URL.revokeObjectURL(wasmURL);
  }
}

export async function measureLargeAnalyzerAudio(
  asset: Asset, receipt: SourceAnalysis | false | undefined, scope: UploadRequestScope, cancel: AbortSignal
) {
  cancel.throwIfAborted();
  requireAudio(asset.kind === "video" && asset.status === "ready" &&
    Number.isSafeInteger(asset.size) && asset.size > TIMELINE_MEDIA_LIMITS.videoBytes &&
    asset.size <= maxSource && asset.duration && asset.duration > 0 && asset.duration <= maxSeconds &&
    receipt && receipt.sourceVersion);
  const signal = AbortSignal.any([cancel, AbortSignal.timeout(90_000)]);
  return withFfmpegLease(signal, async () => {
    let version: string | undefined;
    const source = await platformApi.downloadAssetBlob(asset.id, signal, {
      scope, expectedBytes: asset.size, onVersion: tag => { version = analysisSourceVersion(tag); }
    });
    requireAudio(version === receipt.sourceVersion && source.size === asset.size && source.type === asset.contentType);
    const measured = await decodeAnalyzerAudio(source, signal);
    await assertReviewRevision(asset, receipt, scope, signal, () => signal.throwIfAborted());
    signal.throwIfAborted();
    return measured;
  });
}
