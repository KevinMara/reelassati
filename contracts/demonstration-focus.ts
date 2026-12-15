import { projectedSourceRegions } from "./graphic-planning-space";
import { normalizeSourceVisualEvidence } from "./source-visual-evidence";
import type { Asset, EditOperation, EditProject } from "./workspace";

export const FOCUS_NOTE =
  "Aligned the outline to the demonstrated area in the fitted video.";

/** Before signing a delegated Build, recover a source-space outline whose
 * center and dimensions identify a single detail, but which misses it on
 * the canvas. The candidate must still pass full composition preflight. */
export function demonstrationFocus(
  project: EditProject,
  changes: EditOperation[],
  assets: Asset[],
  checkpoint?: () => void
) {
  if (
    project.editStyleTemplate ||
    project.referenceStyleBrief?.trim() ||
    project.analyzerOptimization ||
    project.trackSettings?.some(t => t.soloPicture) ||
    changes.some(
      c =>
        c.status !== "proposed" ||
        c.reviewedAt ||
        c.provenance ||
        !["style", "audio", "sound", "graphic"].includes(c.type) ||
        c.parameters?.styleSource ||
        c.parameters?.visual ||
        c.parameters?.scaleMove ||
        c.parameters?.speed != null ||
        c.parameters?.transition ||
        c.parameters?.fit === "cover" ||
        c.parameters?.syncGraphicLabel ||
        (c.type === "style" && (c.parameters?.fadeIn || c.parameters?.fadeOut))
    )
  )
    return;
  const pictures = project.clips.filter(
    c => c.track !== "audio" && c.track !== "captions"
  );
  const clip = pictures[0];
  if (
    pictures.length !== 1 ||
    clip.track !== "video" ||
    clip.hidden ||
    clip.locked ||
    clip.graphic ||
    clip.visual ||
    clip.fit === "cover" ||
    clip.transitionHandle ||
    clip.shotTransition ||
    clip.fadeIn ||
    clip.fadeOut ||
    (clip.speed ?? 1) !== 1 ||
    clip.start !== 0 ||
    clip.duration !== project.duration ||
    Math.abs(clip.outPoint - clip.inPoint - clip.duration) > 0.001
  )
    return;
  const graphics = changes.filter(c => c.type === "graphic");
  const focus = graphics[0];
  const shape = focus?.parameters?.graphic;
  if (
    graphics.length !== 1 ||
    focus.parameters?.graphicMode !== "create" ||
    shape?.kind !== "highlight" ||
    shape.text ||
    shape.secondaryText ||
    shape.composition ||
    shape.rotation ||
    !shape.width ||
    !shape.height ||
    !["none", "fade"].includes(shape.animation) ||
    focus.targetClipIds?.length !== 1 ||
    focus.targetClipIds[0] !== clip.id ||
    !(focus.start >= 0 && focus.end <= clip.duration && focus.end > focus.start)
  )
    return;
  const asset = assets.find(a => a.id === clip.assetId);
  const reviews = project.sourceReviews?.filter(
    r => r.assetId === clip.assetId
  );
  if (
    !asset?.duration ||
    asset.kind !== "video" ||
    asset.status !== "ready" ||
    !asset.width ||
    !asset.height ||
    asset.duration < clip.outPoint ||
    reviews?.length !== 1
  )
    return;
  const view = normalizeSourceVisualEvidence(
    reviews[0].visualProtection,
    asset.duration
  );
  const from = clip.inPoint + focus.start,
    to = clip.inPoint + focus.end;
  const details = view.regions.filter(
    r => r.kind === "demonstration" && r.start < to && r.end > from
  );
  const detail = details[0];
  if (
    view.coverage !== "complete" ||
    details.length !== 1 ||
    detail.confidence < 0.8 ||
    detail.start > from ||
    detail.end < to
  )
    return;
  const source = detail.rect;
  if (
    Math.abs(shape.x - (source.x + source.width / 2) * 100) > 0.6 ||
    Math.abs(shape.y - (source.y + source.height / 2) * 100) > 0.6 ||
    Math.abs(shape.width - source.width * 100) > 3 ||
    Math.abs(shape.height - source.height * 100) > 3
  )
    return;
  const area = projectedSourceRegions(project, assets, checkpoint).find(
    r => r.sourceClipId === clip.id && r.regionId === detail.id
  );
  const box = area?.samples[0].canvasPercent;
  if (
    !area ||
    !box ||
    area.samples.some(
      ({ canvasPercent: b }) =>
        !b ||
        b.x !== box.x ||
        b.y !== box.y ||
        b.width !== box.width ||
        b.height !== box.height
    )
  )
    return;
  const [cw, ch] = project.aspectRatio.split(":").map(Number);
  const ratio = cw / ch;
  const x = box.x + box.width / 2,
    y = box.y + box.height / 2;
  // Both dimensions are in percent of canvas width. Keep the existing
  // breathing room and leave a margin around the entire protected area.
  const stroke = shape.strokeWidth ?? 0.42;
  if (
    Math.abs(shape.x - x) <= (shape.width + stroke) / 2 &&
    Math.abs(shape.y - y) <= ((shape.height + stroke) * ratio) / 2
  )
    return;
  // Avoid widening an already safe frame into its enclosing card rule.
  const pad = 0.5 + stroke;
  const width = Math.max(shape.width, box.width + pad);
  const height = Math.max(shape.height, box.height / ratio + pad);
  if (
    width > 90 ||
    height > 60 ||
    (width + stroke) / 2 > Math.min(x, 100 - x) ||
    ((height + stroke) * ratio) / 2 > Math.min(y, 100 - y)
  )
    return;
  const graphic = { ...shape, x, y, width, height };
  return changes.map(c =>
    c === focus
      ? {
          ...focus,
          reason: FOCUS_NOTE,
          parameters: { ...focus.parameters, graphic },
        }
      : c
  );
}
