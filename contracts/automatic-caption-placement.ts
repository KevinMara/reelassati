import { delegatesEditChoices } from "./automatic-direction";
import { captionOnFrameGrid } from "./caption-frame-grid";
import { sideCaptionBounds, sideCaptionLayout, type CaptionSide } from "./caption-side";
import {
  graphicPaintBounds,
  motionCaptionBounds,
  protectedSourceBounds,
} from "./automatic-graphic-protection";
import { captionMotion, captionRuns } from "./caption-runs";
import { editorFontMetrics } from "./editor-fonts";
import { captionLines, captionLineWidth, getCaptionPreset, type CaptionPreset } from "./editor-presets";
import { exportDimensions } from "./export-settings";
import { normalizeSourceVisualEvidence } from "./source-visual-evidence";
import { projectDisplayCaptions } from "./speech-cut-boundaries";
import { effectiveTimelineClips } from "./timeline-mixer";
import type { Asset, EditProject, TranscriptSegment } from "./workspace";

type Box = { x: number; y: number; width: number; height: number };

function captionBoxes(
  cue: TranscriptSegment, preset: CaptionPreset, time: number,
  fps: number, canvas: { width: number; height: number }
): (Box & { leading?: number })[] {
  if (preset.animation === "motion")
    return motionCaptionBounds([cue], preset, time, fps, canvas);
  const runs = captionRuns(cue, preset, time);
  const motion = captionMotion(cue, preset, time, fps);
  if (!runs.length || motion.opacity <= 0) return [];
  const lines = runs.map(run => run.text).join("").split("\n");
  const unit = canvas.width / 100;
  const scale = unit * Math.max(1, motion.scale);
  const outline = preset.outline * scale;
  // Match captionAssStyle's font height. Counting the CSS line leading as
  // painted ink can move a clear compact caption into the platform controls.
  const lineHeight = editorFontMetrics(preset.fontId)?.height ?? 1;
  const width = Math.max(...lines.map(line => captionLineWidth(line, preset))) * scale + 2 * outline;
  const height = lines.length * preset.size * lineHeight * scale + 2 * outline;
  const edge = canvas.height * preset.margin / 100;
  const top = preset.position === "top"
    ? edge - outline : canvas.height - edge - height + outline;
  // Reserve the preview's extra space on any new position.
  const leading = preset.fontId ? 0 : lines.length * preset.size * scale * 0.2;
  return [{ x: (canvas.width - width) / 2, y: top + motion.y * unit, width, height, leading }];
}

type Path = { side: CaptionSide; rect: Box };
type Passage = { end: number; ids: string[]; sides: CaptionSide[]; hit: boolean };

function sidePaths(
  cue: TranscriptSegment, preset: CaptionPreset,
  canvas: { width: number; height: number }
): Path[] {
  // Called only for a non-overlapping track. The original, ungrouped row
  // must fit with room for both the last line and the caption outline.
  const layout = sideCaptionLayout(cue, preset, [], "left");
  if (!layout) return [];
  return (["left", "right"] as const).flatMap(side => {
    const rect = sideCaptionBounds({ ...layout, side }, preset, canvas);
    if (rect.y < canvas.height * 0.08 || rect.y + rect.height > canvas.height * 0.9 ||
        rect.x < canvas.width * 0.05 || rect.x + rect.width > canvas.width * 0.95)
      return [];
    return [{ side, rect }];
  });
}

/** Prefer a single editable margin for a newly prepared track. Evaluate the final
 * composition, including the actual trims, speed, camera moves and titles.
 * Never reinterpret saved projects on load, preview or export. */
export function placeFreshAutomaticCaptions(
  original: EditProject,
  project: EditProject,
  assets: readonly Asset[],
  direction: string,
  checkpoint: () => void = () => undefined
): EditProject {
  if (
    !delegatesEditChoices(direction) || original.transcript.length ||
    original.captionStyle || original.captionAppearance || original.analyzerOptimization ||
    project.editStyleTemplate || !project.transcript.length || !project.sourceReviews?.length ||
    project.transcript.some(row => row.captionSide) ||
    project.clips.some(c => c.track === "captions" || c.shotTransition?.native)
  ) return project;

  const preset = getCaptionPreset(project.captionStyle, project.captionAppearance);
  const anchor = preset.animation === "motion" ? preset.motion?.verticalAnchor : undefined;
  if (anchor === "center") return project;
  const edge = !anchor || anchor === "auto" ? preset.position : anchor;
  const canvas = exportDimensions(project.aspectRatio, 720);
  const fps = project.frameRate ?? 30;
  const gap = Math.min(canvas.width, canvas.height) / 100;
  const layers = effectiveTimelineClips(project)
    .filter(c => !c.hidden && c.track !== "audio")
    .map(clip => {
      const asset = assets.find(a => a.id === clip.assetId);
      const review = project.sourceReviews?.find(r => r.assetId === clip.assetId);
      const evidence = normalizeSourceVisualEvidence(review?.visualProtection, asset?.duration);
      const size = asset?.width && asset.height && Number.isFinite(asset.width) && Number.isFinite(asset.height) && asset.width > 0 && asset.height > 0
        ? { width: asset.width, height: asset.height } : undefined;
      return { clip, size, evidence, reviewed: review?.captions === "absent" };
    });
  const visible = projectDisplayCaptions(project).filter(c => c.text.trim());
  const cues = visible.map(c => captionOnFrameGrid(c, fps)).sort((a, b) => a.start - b.start);
  // A regenerated or combined phrase can have a different identity and
  // wrapping. Never attach a position hint to only part of that phrase.
  const sideEligible = preset.animation === "none" && !project.referenceStyleBrief &&
    !original.referenceStyleBrief && !project.transcript.some(row => row.numberReveal) &&
    new Set(project.transcript.map(row => row.id)).size === project.transcript.length &&
    visible.length === project.transcript.length && visible.every((cue, i) => {
      const source = project.transcript[i];
      return cue.id === source.id && cue.text === source.text &&
        cue.start === source.start && cue.end === source.end;
    });
  const passages: Passage[] = [];
  // One margin moves every cue. Reject a candidate if even one frame would
  // conflict elsewhere. Prefer the least displacement on the same side.
  // Stay within the same 8% inset as the caption sides and the 40% control limit.
  let candidates = Array.from({ length: 40 - 8 + 1 }, (_, i) => i + 8)
    .sort((a, b) => Math.abs(a - preset.margin) - Math.abs(b - preset.margin) || b - a)
    .map(margin => ({ margin, dy: (edge === "top" ? 1 : -1) * (margin - preset.margin) * canvas.height / 100 }));
  let blocked = false;
  let frames = 0;
  let projections = 0;
  for (const [i, cue] of cues.entries()) {
    // Concurrent text may stack differently in preview and libass.
    if (i && cues[i - 1].end > cue.start) return project;
    // Keep consecutive lines on the same side. Only a pause of at least
    // 200 ms separates reading groups. This is a layout heuristic.
    let passage = passages.at(-1);
    // Subtracting source clocks can turn exactly 200 ms into slightly less.
    // Keep genuinely shorter gaps together, even inside a display frame.
    const epsilon = 4 * Number.EPSILON * Math.max(1, Math.abs(cue.start));
    if (!passage || cue.start - passage.end >= 0.2 - epsilon) {
      passage = { ids: [], end: cue.end, hit: false, sides: ["left", "right"] };
      passages.push(passage);
    }
    passage.end = cue.end;
    passage.ids.push(cue.id);
    let paths = sideEligible && passage.sides.length ? sidePaths(cue, preset, canvas) : [];
    const end = Math.min(cue.end, project.duration);
    for (let n = Math.floor(Math.max(0, cue.start) * fps); n / fps < end; n++) {
      const t = n / fps;
      if (t < cue.start) continue;
      if (++frames > 36000) return project;
      if (frames % 120 === 1) checkpoint();
      const boxes = captionBoxes(cue, preset, t, fps, canvas);
      if (!boxes.length) continue;
      const obstacles: Box[] = [];
      for (const { clip, size, evidence, reviewed } of layers) {
        if (t < clip.start || t >= clip.start + clip.duration) continue;
        if (clip.graphic) {
          obstacles.push(...graphicPaintBounds(clip, t, canvas, true));
          continue;
        }
        if (!size || !reviewed || evidence.coverage !== "complete") return project;
        const source = clip.inPoint + (t - clip.start) * (clip.speed ?? 1);
        if (!evidence.sourceDuration || !(source >= 0 && source < Math.min(clip.outPoint, evidence.sourceDuration))) return project;
        for (const region of evidence.regions) {
          if (source < region.start || source >= region.end) continue;
          if (++projections > 60000) return project;
          const box = protectedSourceBounds(clip, t, region.rect, size, canvas);
          if (box) obstacles.push(box);
        }
      }
      if (paths.length) paths = paths.filter(({ rect }) => !obstacles.some(other =>
        rect.x < other.x + other.width && rect.x + rect.width > other.x &&
        rect.y < other.y + other.height && rect.y + rect.height > other.y
      ));
      for (const box of boxes) {
        const peers = obstacles.filter(other =>
          box.x < other.x + other.width + gap && box.x + box.width + gap > other.x
        );
        const conflicts = (y: number, height: number, pad: number) => peers.some(other =>
          box.x < other.x + other.width + pad && box.x + box.width + pad > other.x &&
          y < other.y + other.height + pad && y + height + pad > other.y
        );
        if (conflicts(box.y, box.height, 0)) {
          blocked = true;
          passage.hit = true;
        }
        const height = box.height + (box.leading ?? 0);
        candidates = candidates.filter(({ dy }) => {
          const y = box.y + dy - (edge === "bottom" ? box.leading ?? 0 : 0);
          return y >= gap && y + height <= canvas.height - gap && !conflicts(y, height, gap);
        });
        if (!candidates.length && !sideEligible) return project;
      }
    }
    passage.sides = passage.sides.filter(side => paths.some(path => path.side === side));
  }
  if (!blocked) return project;
  if (!candidates.length) {
    // No shared vertical position is safe. Use an editable side only for a
    // passage with a measured collision, and only if every frame clears.
    const sides = new Map<string, CaptionSide>();
    for (const passage of passages) {
      if (!passage.hit || !passage.sides.length) continue;
      for (const id of passage.ids) sides.set(id, passage.sides[0]);
    }
    if (!sides.size) return project;
    return { ...project, transcript: project.transcript.map(row =>
      sides.has(row.id) ? { ...row, captionSide: sides.get(row.id) } : row) };
  }
  return { ...project, captionAppearance: { ...project.captionAppearance, margin: candidates[0].margin } };
}

/** Only a fresh, delegated transfer can fall back to the destination's
 * existing layout. Keep the saved lettering, palette and emphasis. Require
 * an observed face collision and a clear alternative on every caption frame. */
export function fitTransferredCaptionLayout(
  original: EditProject,
  project: EditProject,
  assets: readonly Asset[],
  direction: string,
  checkpoint: () => void = () => undefined
): EditProject {
  const style = original.editStyleTemplate;
  if (!delegatesEditChoices(direction) || original.analyzerOptimization || original.referenceStyleBrief?.trim() ||
      !style?.profile?.captionTreatment || style.profile.disabledTreatments?.includes("captions") ||
      project.editStyleTemplate?.id !== style.id || project.referenceStyleBrief?.trim() ||
      !original.captionAppearance?.position || !project.sourceReviews?.length || !project.transcript.length ||
      project.transcript.some(row => row.captionSide || row.numberReveal)) return project;
  const target = getCaptionPreset(original.captionStyle, original.captionAppearance);
  const preset = getCaptionPreset(project.captionStyle, project.captionAppearance);
  const selected = style.profile.captionTreatment;
  if (preset.animation !== "none" || target.animation !== "none" || preset.position === target.position ||
      JSON.stringify(preset) !== JSON.stringify(getCaptionPreset(selected.preset, selected.appearance)))
    return project;

  // A single visible camera, including trimmed or retimed shots. No assumed
  // clearance through transitions, additional layers, gaps or missing reviews.
  const layers = effectiveTimelineClips(project).filter(c => !c.hidden && c.track !== "audio");
  if (layers.length !== 1) return project;
  const clip = layers[0];
  if (clip.track !== "video" || clip.locked || clip.graphic || clip.shotTransition || !clip.assetId) return project;
  const matches = assets.filter(a => a.id === clip.assetId);
  const reviews = project.sourceReviews.filter(r => r.assetId === clip.assetId);
  if (matches.length !== 1 || reviews.length !== 1 || reviews[0].captions !== "absent") return project;
  const { width, height, duration, kind } = matches[0];
  if (kind !== "video" || !width || !height || !duration ||
      ![width, height, duration].every(n => Number.isFinite(n) && n > 0)) return project;
  const evidence = normalizeSourceVisualEvidence(reviews[0].visualProtection, duration);
  if (evidence.coverage !== "complete" || !evidence.regions.some(r => r.kind === "face" && r.confidence >= 0.8))
    return project;

  const moved = { ...project.captionAppearance, position: target.position, margin: target.margin };
  const layouts = [moved];
  if (target.size < preset.size)
    layouts.push({ ...moved, size: target.size, maxCharacters: target.maxCharacters });
  let options = layouts.map(appearance => ({ appearance, look: getCaptionPreset(project.captionStyle, appearance) }));
  const fps = project.frameRate ?? 30;
  if (!Number.isFinite(fps) || fps <= 0) return project;
  const canvas = exportDimensions(project.aspectRatio, 720);
  const gap = Math.min(canvas.width, canvas.height) / 100;
  const cues = projectDisplayCaptions(project).filter(c => c.text.trim())
    .map(c => captionOnFrameGrid(c, fps)).sort((a, b) => a.start - b.start);
  const normalize = (s: string) => s.trim().replace(/\s+/gu, " ");
  let hit = false, frames = 0, projections = 0;
  for (const [i, cue] of cues.entries()) {
    if (i && cues[i - 1].end > cue.start) return project;
    // At 30 fps (31 / 30) * 30 is slightly greater than 31. Compare
    // delivery times, just as the preview does, instead of rounding that up.
    let first = Math.floor(cue.start * fps);
    if (first / fps < cue.start) first++;
    const time = first / fps;
    if (time >= cue.end || cue.start < clip.start || cue.end > clip.start + clip.duration) return project;
    // Static text has one envelope per cue. Reserve the preview's leading
    // and reject a narrower wrap if it splits or drops a word.
    const [paint] = captionBoxes(cue, preset, time, fps, canvas);
    if (!paint) return project;
    const boxes = new Map(options.map(option => {
      const [box] = captionBoxes(cue, option.look, time, fps, canvas);
      if (!box || normalize(captionLines(cue.text, option.look)) !==
          normalize(option.look.uppercase ? cue.text.toUpperCase() : cue.text)) return [option, undefined] as const;
      const leading = box.leading ?? 0;
      const y = box.y - (target.position === "bottom" ? leading : 0);
      if (box.width > canvas.width * 0.84 || y < gap || y + box.height + leading > canvas.height - gap)
        return [option, undefined] as const;
      return [option, { ...box, y, height: box.height + leading }] as const;
    }));
    options = options.filter(option => boxes.get(option));
    if (!options.length) return project;
    for (let frame = first; frame / fps < cue.end; frame++) {
      if (++frames > 36000) return project;
      if (frames % 120 === 1) checkpoint();
      const t = frame / fps;
      const source = clip.inPoint + (t - clip.start) * (clip.speed ?? 1);
      if (!(source >= 0 && source < Math.min(clip.outPoint, duration))) return project;
      for (const region of evidence.regions) {
        if (source < region.start || source >= region.end) continue;
        if (++projections > 60000) return project;
        const obstacle = protectedSourceBounds(clip, t, region.rect, { width, height }, canvas);
        if (!obstacle) continue;
        const overlaps = (box: Box, pad: number) =>
          box.x < obstacle.x + obstacle.width + pad && box.x + box.width + pad > obstacle.x &&
          box.y < obstacle.y + obstacle.height + pad && box.y + box.height + pad > obstacle.y;
        if (region.kind === "face" && region.confidence >= 0.8 && overlaps(paint, 0)) hit = true;
        options = options.filter(option => !overlaps(boxes.get(option)!, gap));
        if (!options.length) return project;
      }
    }
  }
  return hit ? { ...project, captionAppearance: options[0].appearance } : project;
}
