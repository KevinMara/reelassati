import { delegatesEditChoices } from "./automatic-direction";
import { normalizeVisual } from "./clip-visual";
import { SCREEN_FIT_NOTE } from "./editorial-repair-notes";
import { sourcePointToCanvas } from "./source-canvas-point";
import { normalizeSourceVisualEvidence } from "./source-visual-evidence";
import { isPrimaryFootage } from "./timeline-layers";
import type { Asset, EditOperation, EditProject } from "./workspace";

// A timestamped line running across the picture is evidence about its
// extent. The letters themselves cannot authorize an edit. Bound a proposed
// steady framing only on a fresh shot with one unambiguous source clock.
export function recordedScreenLines(project: EditProject, assets: readonly Asset[]) {
  const [clip] = project.clips;
  if (project.clips.length !== 1 || project.editStyleTemplate || project.referenceStyleBrief?.trim() ||
      project.analyzerOptimization || project.lastCommand?.trim() || project.proposedChanges?.length ||
      project.storyBeats?.length || project.trackSettings?.length || !clip.assetId || clip.track !== "video" ||
      !isPrimaryFootage(clip) || clip.hidden || clip.locked || clip.graphic || clip.groupId || clip.linkId ||
      clip.shotTransition || clip.transitionHandle || clip.canvasMatch || clip.fadeIn || clip.fadeOut ||
      clip.visual || clip.visualStart != null || clip.visualDuration != null || clip.fit === "cover" ||
      (clip.speed ?? 1) !== 1 || clip.start !== 0 || !Number.isFinite(project.duration) ||
      !(clip.duration === project.duration && clip.duration > 0 && clip.inPoint >= 0 &&
        Math.abs(clip.outPoint - clip.inPoint - clip.duration) < 1e-6)) return;
  const matches = assets.filter(a => a.id === clip.assetId);
  const a = matches[0];
  const reports = project.sourceReviews?.filter(r => r.assetId === clip.assetId);
  if (matches.length !== 1 || a.status !== "ready" || a.kind !== "video" || a.parentAssetId ||
      a.catalog || a.stock || a.timelineExport || !a.duration || a.duration < clip.outPoint - 1e-6 ||
      !a.width || !a.height || a.width < 1 || a.height < 1 || !Number.isSafeInteger(a.width) ||
      !Number.isSafeInteger(a.height) || reports?.length !== 1) return;
  const source = normalizeSourceVisualEvidence(reports[0].visualProtection, a.duration);
  if (source.coverage === "unknown") return;
  const size = { width: a.width, height: a.height };
  const [width, height] = (project.aspectRatio ?? "").split(":").map(Number);
  if (!(width > 0 && height > 0)) return;
  const canvas = { width, height };
  const lines = source.regions.flatMap(r => {
    if (r.kind !== "text" || r.confidence < .8 || r.rect.width < .6 ||
        r.rect.height > .3) return [];
    const start = Math.max(clip.inPoint, r.start);
    const end = Math.min(clip.outPoint, r.end);
    if (end - start < .25 ||
        !source.reviewedRanges.some(t => t.start <= start && t.end >= end) ||
        !source.observedText.some(t => t.confidence >= .8 && t.regionId === r.id &&
          t.text.trim() && Math.min(end, t.end) - Math.max(start, t.start) >= .25)) return [];
    const left = { x: r.rect.x, y: r.rect.y };
    const right = { x: left.x + r.rect.width, y: left.y + r.rect.height };
    return [{ start: start - clip.inPoint, end: end - clip.inPoint, left, right }];
  });
  return lines.length ? { clip, size, canvas, lines } : undefined;
}

// A conservative rectangle is a risk bound, not a crop target. Retain the
// complete frame after a proposed crop cuts a line. Space around the
// original edges also protects pointers or highlights adjacent to the text.
export function keepScreenText(
  project: EditProject, assets: readonly Asset[], changes: EditOperation[], request: unknown
) {
  if (!delegatesEditChoices(request) || changes.some(op =>
    op.status !== "proposed" || op.provenance || op.reviewedAt ||
    !["style", "audio", "sound"].includes(op.type) || op.parameters?.styleSource
  )) return;
  const styles = changes.filter(c => c.type === "style");
  const op = styles[0], p = op?.parameters;
  if (styles.length !== 1 || !p || p.scaleMove || p.fadeIn || p.fadeOut || p.speed != null ||
      p.transition || op.targetClipIds.length !== 1 || op.start !== 0 ||
      !Number.isFinite(op.end) || Math.abs(op.end - project.duration) > 1e-6) return;
  const v = normalizeVisual(p.visual);
  if ((p.fit !== "cover" && v.scale <= 1) || v.x || v.y || v.rotation ||
      v.opacity !== 1 || v.flipX || v.flipY || v.keyframes.length || v.mask !== "none" ||
      Object.values(v.crop).some(Boolean) || v.blendMode !== "normal" ||
      v.entrance.kind !== "none" || v.exit.kind !== "none") return;
  const evidence = recordedScreenLines(project, assets);
  if (!evidence || op.targetClipIds[0] !== evidence.clip.id) return;
  const { clip, size, canvas, lines } = evidence;
  const proposed = { ...clip, fit: p.fit ?? clip.fit, visual: v };
  const clipped = lines.some(({ start, left, right }) => [left, right].some(point => {
    const after = sourcePointToCanvas(proposed, start, point, size, canvas);
    return after.x < -.1 || after.x > 100.1 || after.y < -.1 || after.y > 100.1;
  }));
  if (!clipped) return;
  // Keep at least 4% on each side (14.4 px at a 360 px phone width).
  const scale = .92;
  return changes.map(c => c === op ? {
    ...c, label: "Style", reason: SCREEN_FIT_NOTE,
    parameters: { ...p, fit: "contain" as const, visual: { ...p.visual, scale } },
  } : c);
}
