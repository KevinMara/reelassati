import { FFmpeg, FFFSType } from "@ffmpeg/ffmpeg";
import {
  readMp4VideoTimingByRange,
  type AnalysisVideoTiming,
} from "@contracts/analysis-proxy";
import type { Asset } from "@contracts/workspace";
import { withFfmpegLease } from "./ffmpeg-lease";
import { renderEngineBytes } from "./render-engine-bytes";
import { hasRepeatPrompt } from "./repeated-prompt";

const maxBytes = 32 * 1024 * 1024;
const sourcePath = "/source/media";
type Window = readonly [from: number, to: number];
export type TakeComparison = (
  frames: Uint8Array, width: number, height: number, times: Float64Array
) => boolean;

/** Include the frame already on screen at each edge, and every intervening
 * presentation. No seeking, frame-rate conversion or between-sample inference. */
function frameWindow(
  asset: Asset,
  [from, to]: Window,
  timing: AnalysisVideoTiming
) {
  const { width, height, rotation, frameTimes: times, videoDuration } = timing;
  const area = width * height;
  if (
    rotation !== 0 || !area || area > 1280 * 720 ||
    Math.min(width, height) < 90 || Math.max(width, height) > 1600 ||
    (asset.width !== undefined && width !== asset.width) ||
    (asset.height !== undefined && height !== asset.height) ||
    !times.length || times.length > 3600 || Math.abs(times[0]) > 0.001 ||
    Math.abs(videoDuration - asset.duration!) > 0.05 || to > videoDuration
  ) return;
  let first = 0, end = 0;
  for (const [i, time] of times.entries()) {
    const gap = (times[i + 1] ?? videoDuration) - time;
    if (!(gap >= 1 / 65 && gap <= 1 / 15 + 0.001)) return;
    if (time <= from) first = i;
    if (time <= to) end = i + 1;
  }
  const count = end - first;
  if (count < 2 || count > 300 || count * area > 60_000_000 ||
      end * area > 120_000_000) return;
  return { first, end, times: times.slice(first, end) };
}

// Inspect the largest individual change as well as mean drift, in all three
// planes. A separate 3x3 luma comparison distinguishes a small coherent change
// from isolated ringing at a compressed edge. Compare to a fixed reference so
// gradual motion cannot pass as a series of almost-identical adjacent frames.
function stableStats(data: string | Uint8Array, times: Float64Array, smooth: boolean) {
  if (typeof data !== "string" || data.length > 512_000) return false;
  const [prefix, ...frames] = data.split("frame:");
  if (prefix || frames.length !== times.length) return false;
  const limits = {
    YMAX: smooth ? 18 : 44, UMAX: 12, VMAX: 12,
    YAVG: smooth ? 0.18 : 0.25, UAVG: 0.25, VAVG: 0.25,
  };
  return frames.every((frame, i) => {
    const head = frame.match(/^(\d+)\s+pts:\s*\d+\s+pts_time:\s*([\d.]+)\s/);
    if (!head || Number(head[1]) !== i ||
        !(Math.abs(Number(head[2]) - times[i]) <= 0.001)) return false;
    return Object.entries(limits).every(([key, limit]) => {
      const fields = frame.split("lavfi.signalstats." + key + "=");
      if (fields.length !== 2) return false;
      const value = fields[1].split("\n", 1)[0].trim();
      return value !== "" && Number(value) >= 0 && Number(value) <= (i ? limit : 0);
    });
  });
}

async function inspect(
  source: Blob,
  timing: AnalysisVideoTiming,
  frames: NonNullable<ReturnType<typeof frameWindow>>,
  signal: AbortSignal,
  compare?: TakeComparison
) {
  const wasm = await renderEngineBytes(signal);
  signal.throwIfAborted();
  const ffmpeg = new FFmpeg();
  const wasmURL = URL.createObjectURL(new Blob([wasm], { type: "application/wasm" }));
  const stop = () => ffmpeg.terminate();
  signal.addEventListener("abort", stop, { once: true });
  try {
    await ffmpeg.load({
      classWorkerURL: new URL("/vendor/render/worker.js", location.origin).href,
      coreURL: new URL("/vendor/render/core.js", location.origin).href,
      wasmURL,
    });
    await ffmpeg.createDir("/source");
    if (!await ffmpeg.mount(FFFSType.WORKERFS, {
      blobs: [{ name: "media", data: source }],
    }, "/source")) return false;
    // The shipped ffprobe also returns -1 on success. Verify the fresh report.
    const code = await ffmpeg.ffprobe([
      "-v", "error", "-show_error", "-select_streams", "v",
      "-show_entries", "stream=codec_name,width,height,pix_fmt,nb_frames,field_order",
      "-of", "json", sourcePath, "-o", "video.json",
    ]);
    if (code !== 0 && code !== -1) return false;
    const json = await ffmpeg.readFile("video.json", "utf8");
    if (typeof json !== "string" || json.length > 16_384) return false;
    const report = JSON.parse(json);
    if (report.error || !Array.isArray(report.streams) || report.streams.length !== 1)
      return false;
    const [video] = report.streams;
    if (video.codec_name !== "h264" || video.pix_fmt !== "yuv420p" ||
        video.field_order !== "progressive" || video.width !== timing.width ||
        video.height !== timing.height || Number(video.nb_frames) !== timing.frameTimes.length)
      return false;

    // Numbered slates need a comparison between occurrences instead of a
    // stationary-picture test. Keep presentation order and all three planes.
    if (compare) {
      const pixels = timing.width * timing.height;
      const expected = frames.times.length * pixels * 1.5;
      if (timing.width % 2 || timing.height % 2 || expected > 48 * 1024 * 1024) return false;
      const status = await ffmpeg.exec([
        "-v", "error", "-xerror", "-err_detect", "explode", "-threads", "1",
        "-noautorotate", "-i", sourcePath, "-map", "0:v:0", "-an",
        "-vf", "trim=start_frame=" + frames.first + ":end_frame=" + frames.end,
        "-vsync", "0", "-threads", "1", "-pix_fmt", "yuv420p", "-f", "rawvideo", "frames.yuv",
      ], 12_000);
      if (status !== 0) return false;
      const data = await ffmpeg.readFile("frames.yuv");
      signal.throwIfAborted();
      return data instanceof Uint8Array && data.length === expected &&
        compare(data, timing.width, timing.height, frames.times);
    }

    // Both checks share one decode. Read at most one source luma plane for
    // a lesson prompt, and only after every picture passes the stability test.
    const inspectText = typeof OffscreenCanvas !== "undefined";
    const difference = "blend=all_mode=difference:repeatlast=1,signalstats,metadata=mode=print:file=";
    const graph = [
      "[0:v:0]trim=start_frame=" + frames.first + ":end_frame=" + frames.end + ",split[raw][low]",
      inspectText ? "[raw]split=3[a][b][input]" : "[raw]split[a][b]",
      ...(inspectText ? ["[input]trim=end_frame=1,extractplanes=y[label]"] : []),
      "[b]trim=end_frame=1[ref]",
      "[a][ref]" + difference + "raw.txt[direct]",
      "[low]boxblur=1:1:0:0,split[c][d]", "[d]trim=end_frame=1[near]",
      "[c][near]" + difference + "low.txt[local]",
    ].join(";");
    const status = await ffmpeg.exec([
      "-v", "error", "-xerror", "-err_detect", "explode", "-threads", "1",
      "-filter_complex_threads", "1", "-noautorotate", "-i", sourcePath,
      "-filter_complex", graph, "-map", "[direct]", "-map", "[local]",
      "-an", "-vsync", "0", "-f", "null", "-",
      ...(inspectText ? ["-map", "[label]", "-threads", "1", "-f", "rawvideo", "label.y"] : []),
    ], 12_000);
    if (status !== 0) return false;
    if (!stableStats(await ffmpeg.readFile("raw.txt", "utf8"), frames.times, false) ||
        !stableStats(await ffmpeg.readFile("low.txt", "utf8"), frames.times, true)) return false;
    if (!inspectText) return true;
    const plane = await ffmpeg.readFile("label.y");
    return plane instanceof Uint8Array && plane.length === timing.width * timing.height &&
      !hasRepeatPrompt(plane, timing.width, timing.height);
  } finally {
    signal.removeEventListener("abort", stop);
    stop();
    URL.revokeObjectURL(wasmURL);
  }
}

/** An optional veto on one already evidenced duplicate recording. No transcript,
 * permission, proof of meaning or proposed edit can be derived from this check. */
export async function repeatedPictureStable(
  asset: Asset,
  window: Window,
  signal: AbortSignal,
  sourceBlob?: Blob,
  compare?: TakeComparison
): Promise<boolean> {
  signal.throwIfAborted();
  const [from, to] = window;
  if (
    asset.kind !== "video" || asset.status !== "ready" ||
    asset.contentType !== "video/mp4" || !Number.isSafeInteger(asset.size) ||
    asset.size <= 0 || asset.size > maxBytes || !asset.duration ||
    ![from, to, asset.duration].every(Number.isFinite) ||
    from < 0 || to > asset.duration || to - from < 0.4 || to - from > 10
  ) return false;
  try {
    const budget = AbortSignal.any([signal, AbortSignal.timeout(16_000)]);
    const source = sourceBlob ?? await (await import("./platform-api")).platformApi
      .downloadAssetBlob(asset.id, budget, { maxBytes });
    if (source.size !== asset.size) return false;
    const timing = await readMp4VideoTimingByRange(source.size, (offset, length) =>
      source.slice(offset, offset + length).arrayBuffer()
    );
    budget.throwIfAborted();
    const frames = timing && frameWindow(asset, window, timing);
    if (!timing || !frames) return false;
    const result = await withFfmpegLease(budget, () => inspect(source, timing, frames, budget, compare));
    budget.throwIfAborted();
    return result;
  } catch {
    signal.throwIfAborted();
    return false;
  }
}
