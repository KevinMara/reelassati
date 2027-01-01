import type { Asset } from "@contracts/workspace";
import { readDecodedFrame } from "./region-tracking";
import { waitMedia } from "./timeline-media";
export type ShortUpload = { id: string; createdAt: string; file: File };
import { shortSource, darkNeutral, type CanvasMatch } from "./short-canvas";

export type CanvasSample = { source: string; time: number; rgb?: number[] };

const similar = (a: number[], b: number[], delta: number) =>
  a.every((v, i) => Math.abs(v - b[i]) <= delta);

// A busy image with dark corners is insufficient. Require uniform margins on
// every side, the same flat field inside, and a visible foreground on it.
export function slateColor({ data, width: w, height: h }: ImageData) {
  if (w < 96 || h < 54 || w / h < 1.6 || data.length !== w * h * 4) return;
  const rgb = Array.from(data.subarray((2 * w + 2) * 4, (2 * w + 2) * 4 + 3));
  if (!darkNeutral(rgb)) return;
  let same = 0,
    bright = 0;
  const misses = [0, 0, 0, 0];
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const i = (y * w + x) * 4;
      if (data[i + 3] !== 255) return;
      if (
        Math.abs(data[i] - rgb[0]) <= 6 &&
        Math.abs(data[i + 1] - rgb[1]) <= 6 &&
        Math.abs(data[i + 2] - rgb[2]) <= 6
      )
        same++;
      else {
        if (x < 3) misses[0]++;
        if (x >= w - 3) misses[1]++;
        if (y < 3) misses[2]++;
        if (y >= h - 3) misses[3]++;
        if (data[i + 1] > 145) bright++;
      }
    }
  if (
    misses.some((n, i) => n > 3 * (i < 2 ? h : w) * 0.03) ||
    same < w * h * 0.6 ||
    bright < w * h * 0.001
  )
    return;
  return rgb;
}

export function matchSamples(
  source: string,
  projectId: string,
  from: number,
  to: number,
  samples: CanvasSample[]
): CanvasMatch | undefined {
  const rows = samples
    .filter(s => s.source === source && s.time >= from && s.time < to)
    .sort((a, b) => a.time - b.time);
  const rgb = rows[0]?.rgb;
  if (
    !rgb ||
    !darkNeutral(rgb) ||
    rows.length < 6 ||
    rows[0].time - from > 0.5 ||
    to - rows.at(-1)!.time > 0.5 ||
    rows.some(
      (r, i) =>
        !r.rgb ||
        !similar(rgb, r.rgb, 3) ||
        (i && (r.time <= rows[i - 1].time || r.time - rows[i - 1].time > 1.2))
    )
  )
    return;
  const color = "#" + rgb.map(c => c.toString(16).padStart(2, "0")).join("");
  return { source, projectId, from, to, color, enabled: true };
}

function observe(
  video: HTMLVideoElement,
  asset: Asset,
  time: number,
  picture: CanvasImageSource = video
): CanvasSample | undefined {
  const source = shortSource(asset);
  if (
    !source ||
    video.videoWidth !== asset.width ||
    video.videoHeight !== asset.height ||
    !(Math.abs(video.duration - asset.duration!) < 0.05) ||
    !Number.isFinite(time)
  )
    return;
  const canvas = document.createElement("canvas");
  canvas.width = 320;
  canvas.height = Math.round((320 * video.videoHeight) / video.videoWidth);
  const context = canvas.getContext("2d", { willReadFrequently: true });
  if (!context) return;
  context.imageSmoothingQuality = "high";
  context.drawImage(picture, 0, 0, canvas.width, canvas.height);
  return {
    source,
    time,
    rgb: slateColor(context.getImageData(0, 0, canvas.width, canvas.height)),
  };
}

// Passive observations of an already playing preview. Never seek the visible
// player, trigger playback or make its CORS requirements stricter.
export function observeShortPreview(
  video: HTMLVideoElement,
  asset: Asset,
  samples: CanvasSample[]
) {
  if (
    video.paused ||
    video.seeking ||
    video.readyState < 2 ||
    !shortSource(asset) ||
    video.getAttribute("src") !== asset.url ||
    video.currentSrc !== video.src ||
    typeof VideoFrame !== "function"
  )
    return;
  try {
    const frame = new VideoFrame(video);
    try {
      const t = frame.timestamp / 1e6;
      if (Math.abs(t - (samples.at(-1)?.time ?? -1)) < 0.2) return;
      const row = observe(video, asset, t, frame);
      if (row) {
        samples.push(row);
        if (samples.length > 360) samples.shift();
      }
    } finally {
      frame.close();
    }
  } catch {
    /* Unreadable footage keeps the default. */
  }
}

export async function sampleShortCanvas(
  asset: Asset,
  player: HTMLVideoElement | null,
  samples: CanvasSample[],
  projectId: string,
  from: number,
  to: number,
  signal: AbortSignal,
  upload?: ShortUpload
) {
  signal.throwIfAborted();
  const source = shortSource(asset);
  if (!source || !(from >= 0 && to <= asset.duration! && to - from >= 3))
    return;
  const active =
    player?.getAttribute("src") === asset.url &&
    player.currentSrc === player.src;
  const watched = active && matchSamples(source, projectId, from, to, samples);
  if (watched) return watched;
  const preview = active && asset.url.startsWith("blob:");
  const media =
    upload?.id === asset.id && upload.createdAt === asset.createdAt
      ? upload.file
      : preview
        ? asset.url
        : undefined;
  if (media)
    return sampleOwnedCanvas(
      asset,
      media,
      samples,
      projectId,
      from,
      to,
      signal
    );
}

// Only bytes already held by the current upload or encoder, or ClipReview's
// private blob. A signed URL never reaches this second decoder.
export async function sampleOwnedCanvas(
  asset: Asset,
  media: Blob | string,
  samples: CanvasSample[],
  projectId: string,
  from: number,
  to: number,
  signal: AbortSignal
) {
  signal.throwIfAborted();
  const source = shortSource(asset);
  if (
    !source ||
    typeof document === "undefined" ||
    !(
      from >= 0 &&
      to <= asset.duration! &&
      to - from >= 3 &&
      to - from <= 16
    ) ||
    asset.width! * asset.height! > 4096 * 2160 ||
    asset.size > 16 * 1024 * 1024 ||
    (typeof media === "string"
      ? media !== asset.url || !media.startsWith("blob:")
      : media.size !== asset.size)
  )
    return;
  const video = document.createElement("video");
  let temporary: string | undefined;
  try {
    const local = AbortSignal.any([signal, AbortSignal.timeout(2500)]);
    const url =
      typeof media === "string"
        ? media
        : (temporary = URL.createObjectURL(media));
    video.muted = true;
    video.playsInline = true;
    const paused = typeof VideoFrame === "function";
    if (paused)
      await waitMedia(video, "loadedmetadata", local, () => {
        video.src = url;
      });
    else if (typeof video.requestVideoFrameCallback === "function")
      await readDecodedFrame(video, local, () => {
        video.src = url;
        video.load();
      });
    else return;
    const rows: CanvasSample[] = [];
    const count = Math.max(6, Math.ceil(to - from) + 1);
    for (let i = 0; i < count; i++) {
      const t = from + 0.22 + ((to - from - 0.44) * i) / (count - 1);
      if (!paused) {
        let row: CanvasSample | undefined;
        const time = await readDecodedFrame(
          video,
          local,
          () => {
            video.currentTime = t;
          },
          true,
          () => {
            row = observe(video, asset, t);
          }
        );
        if (!row?.rgb || Math.abs(time - t) > 0.25 || time < from || time >= to)
          return;
        rows.push({ ...row, time });
        continue;
      }
      await waitMedia(video, "seeked", local, () => {
        video.currentTime = t;
      });
      local.throwIfAborted();
      // Use the presentation time and pixels of the same paused picture.
      const frame = new VideoFrame(video);
      try {
        const time = frame.timestamp / 1e6;
        if (Math.abs(time - t) > 0.25 || time < from || time >= to) return;
        const row = observe(video, asset, time, frame);
        if (!row?.rgb) return;
        rows.push(row);
      } finally {
        frame.close();
      }
    }
    if (
      samples.some(
        s =>
          s.source === source &&
          s.time >= from &&
          s.time < to &&
          (!s.rgb || !similar(rows[0].rgb!, s.rgb, 3))
      )
    )
      return;
    return matchSamples(source, projectId, from, to, rows);
  } catch {
    signal.throwIfAborted();
  } finally {
    video.removeAttribute("src");
    video.load();
    if (temporary) URL.revokeObjectURL(temporary);
  }
}

export { previewShortMargin, applyShortMargin, type ShortMargin } from "./short-caption-clearance";
