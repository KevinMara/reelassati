import { delegatesEditChoices } from "./automatic-direction";
import {
  graphicPaintBounds,
  motionCaptionBounds,
  protectedSourceBounds,
} from "./automatic-graphic-protection";
import { captionMotion, captionRuns } from "./caption-runs";
import { editorFontMetrics } from "./editor-fonts";
import { captionLineWidth, getCaptionPreset, type CaptionPreset } from "./editor-presets";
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

/** A single editable margin for a newly prepared track. Evaluate the final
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
  const cues = projectDisplayCaptions(project).filter(c => c.text.trim()).sort((a, b) => a.start - b.start);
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
      for (const box of boxes) {
        const peers = obstacles.filter(other =>
          box.x < other.x + other.width + gap && box.x + box.width + gap > other.x
        );
        const conflicts = (y: number, height: number, pad: number) => peers.some(other =>
          box.x < other.x + other.width + pad && box.x + box.width + pad > other.x &&
          y < other.y + other.height + pad && y + height + pad > other.y
        );
        if (conflicts(box.y, box.height, 0)) blocked = true;
        const height = box.height + (box.leading ?? 0);
        candidates = candidates.filter(({ dy }) => {
          const y = box.y + dy - (edge === "bottom" ? box.leading ?? 0 : 0);
          return y >= gap && y + height <= canvas.height - gap && !conflicts(y, height, gap);
        });
        if (!candidates.length) return project;
      }
    }
  }
  if (!blocked) return project;
  return { ...project, captionAppearance: { ...project.captionAppearance, margin: candidates[0].margin } };
}
