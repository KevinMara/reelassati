import {
  captionLines,
  captionLineWidth,
  getCaptionPreset,
} from "@contracts/editor-presets";
import type {
  Asset,
  EditProject,
  TranscriptSegment,
} from "@contracts/workspace";

// Reuse the editor's static default. Only the editable distance from the
// bottom changes. A portrait source has no guaranteed letterbox bars.
const preset = getCaptionPreset();
const width = 360,
  height = 640,
  strip = 192;
const inset = height - strip;
const valid = Number.isFinite;

export type ShortMargin = {
  source: string;
  track: string;
  start: number;
  end: number;
  baseline: number;
  margin: number;
};

function sourceKey(asset: Asset) {
  const {
    id,
    url,
    kind,
    createdAt,
    width: w,
    height: h,
    size,
    duration,
  } = asset;
  if (
    !id ||
    !url ||
    !createdAt ||
    asset.status !== "ready" ||
    kind !== "video" ||
    asset.stock ||
    asset.catalog ||
    asset.parentAssetId ||
    asset.timelineExport ||
    !w ||
    !h ||
    !Number.isSafeInteger(w) ||
    !Number.isSafeInteger(h) ||
    w * 16 !== h * 9 ||
    w < width ||
    w > 1080 ||
    !Number.isSafeInteger(size) ||
    size <= 0 ||
    !duration ||
    !valid(duration) ||
    duration <= 0
  )
    return;
  return JSON.stringify([
    id,
    url,
    createdAt,
    size,
    w,
    h,
    duration,
    asset.contentType,
  ]);
}

function track(cues: readonly TranscriptSegment[], duration: number) {
  if (
    !cues.length ||
    cues.length > 200 ||
    !valid(duration) ||
    duration < 1 ||
    duration > 75 ||
    preset.position !== "bottom" ||
    preset.animation !== "none" ||
    preset.fontId ||
    preset.background ||
    preset.motion
  )
    return;
  const rows = [];
  for (const [i, cue] of cues.entries()) {
    if (
      !cue.id ||
      !cue.text.trim() ||
      cue.text.length > 120 ||
      cue.words ||
      cue.emphasis ||
      cue.captionSide ||
      cue.numberReveal ||
      /[^\u0020-\u007e\u00a0-\u00ff‘’“”…–—\n\r]/u.test(cue.text) ||
      !(cue.start >= 0 && cue.end > cue.start && cue.end <= duration + 1e-6) ||
      (i && cues[i - 1].end > cue.start)
    )
      return;
    const lines = captionLines(cue.text, preset).split("\n");
    const span = Math.max(...lines.map(line => captionLineWidth(line, preset)));
    if (!valid(span) || span <= 0 || span > 76 || lines.length > 3) return;
    // CSS leading is 1.2 em. Include outlines, one percent of the short
    // dimension for clearance, plus quantization of the sampled edge.
    const high =
      (width * (lines.length * preset.size * 1.2 + 2 * preset.outline)) / 100;
    const edge = height * (1 - preset.margin / 100);
    const half = Math.floor((width * span) / 200);
    rows.push({
      start: cue.start,
      end: cue.end,
      high,
      top: Math.floor(edge - high) - inset,
      bottom: Math.ceil(edge) - inset,
      left: width / 2 - half,
      right: width / 2 + half,
    });
  }
  return {
    rows,
    key: JSON.stringify(cues.map(c => [c.id, c.start, c.end, c.text])),
  };
}

/** Consume the lower 30% of each presented frame. Retain only the common
 * margin and a few counters. Missing cadence or a single obstruction can
 * invalidate the whole preview. A small, isolated bright pixel does not by
 * itself warrant changing an otherwise clear caption. */
export function measureShortMargin(
  asset: Asset,
  start: number,
  end: number,
  cues: readonly TranscriptSegment[]
) {
  const source = sourceKey(asset),
    layout = track(cues, end - start);
  if (!source || !layout || !(start >= 0 && end <= asset.duration!)) return;
  let prior: number | undefined,
    previous = 0,
    step = 0;
  let floor: number[] | undefined;
  let margin = preset.margin,
    hits = 0,
    blocked = false,
    done = false;
  return (
    time: number,
    presented: number,
    pixels: Uint8ClampedArray
  ): ShortMargin | "more" | undefined => {
    if (done) return;
    done = true;
    if (
      !valid(time) ||
      time < 0 ||
      time >= end ||
      !Number.isSafeInteger(presented) ||
      presented < 1 ||
      pixels.length !== width * strip * 4
    )
      return;
    if (prior === undefined) {
      if (time > start + 0.001 || time < start - 0.05) return;
    } else {
      const dt = time - prior;
      if (
        presented !== previous + 1 ||
        dt < 0.015 ||
        dt > 0.051 ||
        (step && Math.abs(dt - step) > 0.0011)
      )
        return;
      if (!step) {
        if (time <= start - 0.001) return;
        step = dt;
      }
    }
    prior = time;
    previous = presented;
    const corner = pixels.length - 4;
    floor ??= [pixels[corner], pixels[corner + 1], pixels[corner + 2]];
    const [r, g, b] = floor;
    if (Math.max(r, g, b) > 48 || Math.max(r, g, b) - Math.min(r, g, b) > 12)
      return;
    // Full rows only. A dark center over a moving edge is not an empty band.
    let clear = 0;
    for (let i = corner; i >= 0; i -= 4) {
      if (
        pixels[i + 3] !== 255 ||
        Math.abs(pixels[i] - r) > 7 ||
        Math.abs(pixels[i + 1] - g) > 7 ||
        Math.abs(pixels[i + 2] - b) > 7
      )
        break;
      clear++;
    }
    const room = Math.floor(clear / width);
    if (room < height * 0.08) return;
    const t = time - start;
    let hit = false;
    for (const row of layout.rows) {
      // Cover adjacent display frames, including a change of line count,
      // and the difference between source and 24/25/30 fps output clocks.
      if (t + 0.1 < row.start || t - 0.1 >= row.end) continue;
      margin = Math.min(
        margin,
        Math.floor((100 * (room - row.high - width / 100 - 1)) / height)
      );
      if (margin < 8) return;
      if (blocked || t < row.start || t >= row.end) continue;
      let bright = 0;
      for (let y = row.top; y < row.bottom; y++)
        for (let x = row.left; x < row.right; x++) {
          const i = (y * width + x) * 4;
          if (pixels[i + 1] > 120 && pixels[i + 3] === 255) bright++;
        }
      if (bright >= 24) hit = true;
    }
    hits = hit ? hits + 1 : 0;
    if (hits >= 3) blocked = true;
    if (!step || time + step < end - 0.001) {
      done = false;
      return "more";
    }
    if (blocked && margin < preset.margin)
      return {
        source,
        track: layout.key,
        start,
        end,
        baseline: preset.margin,
        margin,
      };
  };
}

export function previewShortMargin(
  video: HTMLVideoElement,
  asset: Asset,
  start: number,
  end: number,
  cues: readonly TranscriptSegment[],
  signal: AbortSignal,
  offer: (margin: ShortMargin) => void
) {
  if (
    signal.aborted ||
    typeof VideoFrame !== "function" ||
    typeof document === "undefined" ||
    typeof video.requestVideoFrameCallback !== "function" ||
    typeof video.cancelVideoFrameCallback !== "function"
  )
    return;
  const measure = measureShortMargin(asset, start, end, cues);
  if (!measure) return;
  // This is the user's ordinary range preview. Never start, seek, fetch,
  // decode a second copy, retain a picture or delay a save for measurement.
  try {
    const canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = strip;
    const ctx = canvas.getContext("2d", { willReadFrequently: true });
    if (!ctx) return;
    ctx.imageSmoothingQuality = "high";
    const source = sourceKey(asset);
    let callback = 0;
    const stop = () => {
      if (callback) video.cancelVideoFrameCallback(callback);
      callback = 0;
    };
    const inspect: VideoFrameRequestCallback = (_, meta) => {
      callback = 0;
      try {
        if (
          signal.aborted ||
          sourceKey(asset) !== source ||
          video.seeking ||
          video.paused ||
          video.playbackRate !== 1 ||
          video.readyState < 2 ||
          video.getAttribute("src") !== asset.url ||
          video.currentSrc !== video.src ||
          video.videoWidth !== asset.width ||
          video.videoHeight !== asset.height ||
          meta.width !== asset.width ||
          meta.height !== asset.height ||
          !(Math.abs(video.duration - asset.duration!) < 0.05)
        )
          return;
        const frame = new VideoFrame(video);
        try {
          const time = frame.timestamp / 1e6;
          if (
            !(Math.abs(time - meta.mediaTime) <= 0.001) ||
            frame.displayWidth !== asset.width ||
            frame.displayHeight !== asset.height
          )
            return;
          const h = frame.displayHeight;
          ctx.drawImage(
            frame,
            0,
            h * 0.7,
            frame.displayWidth,
            h * 0.3,
            0,
            0,
            width,
            strip
          );
          const answer = measure(
            time,
            meta.presentedFrames,
            ctx.getImageData(0, 0, width, strip).data
          );
          if (answer === "more")
            callback = video.requestVideoFrameCallback(inspect);
          else if (answer && !signal.aborted) offer(answer);
        } finally {
          frame.close();
        }
      } catch {
        // Cross-origin, stale media or unreadable footage keeps the default.
      }
    };
    signal.addEventListener("abort", stop, { once: true });
    callback = video.requestVideoFrameCallback(inspect);
  } catch {
    // A missing canvas or frame API cannot stop ordinary playback.
  }
}

/** Only for a newly created, unchanged short after the user opts in. */
export function applyShortMargin(
  project: EditProject,
  asset: Asset,
  offer: ShortMargin
) {
  const clip = project.clips[0];
  if (
    offer.baseline !== preset.margin ||
    !Number.isInteger(offer.margin) ||
    offer.margin < 8 ||
    offer.margin >= preset.margin ||
    !offer.source ||
    sourceKey(asset) !== offer.source ||
    project.aspectRatio !== "9:16" ||
    project.clips.length !== 1 ||
    project.captionAppearance ||
    project.captionStyle ||
    project.editStyleTemplate ||
    project.referenceStyleBrief ||
    project.revisions.length ||
    project.proposedChanges.length ||
    project.trackSettings?.length ||
    project.analyzerOptimization ||
    project.sourceReviews?.length ||
    clip.assetId !== asset.id ||
    clip.track !== "video" ||
    clip.fit !== "contain" ||
    clip.inPoint !== offer.start ||
    clip.outPoint !== offer.end ||
    clip.start !== 0 ||
    clip.duration !== offer.end - offer.start ||
    project.duration !== clip.duration ||
    clip.locked ||
    clip.hidden ||
    clip.visual ||
    clip.graphic ||
    clip.fadeIn ||
    clip.fadeOut ||
    clip.shotTransition ||
    clip.transitionHandle ||
    clip.canvasMatch ||
    clip.colorLut ||
    (clip.speed ?? 1) !== 1 ||
    project.transcript.some(row => row.sourceClipId !== clip.id) ||
    !offer.track ||
    track(project.transcript, project.duration)?.key !== offer.track
  )
    return;
  return { ...project, captionAppearance: { margin: offer.margin } };
}
