import type { Asset, EditOperation, EditProject } from "./workspace";
import { getCaptionPreset } from "./editor-presets";
import { normalizeSourceVisualEvidence } from "./source-visual-evidence";
import type { pictureBeats } from "./picture-beats";
import { recordedControlPlacement } from "./recorded-control-placement";

/**
 * Keep the whole demonstration in view. Magnify one small changing field in
 * the unused letterbox using the source pixels, never a transcription. The
 * duplicate is a silent, removable layer with the same clock as its parent.
 * Only for delegated, full Build. A focus replaces an empty outline whose
 * source coordinates landed in the letterbox instead of on a named detail.
 */
export function demonstrationInset(
  project: EditProject,
  changes: EditOperation[],
  assets: Asset[],
  beats: ReturnType<typeof pictureBeats>,
  focus?: EditOperation
): EditOperation | undefined {
  if (
    (!focus && beats.length < 2) ||
    project.aspectRatio !== "9:16" ||
    project.trackSettings?.some(t => t.soloPicture) ||
    (!focus && !changes.length) ||
    changes.some(
      op =>
        !["sound", "audio", "style"].includes(op.type) ||
        op.parameters?.visual ||
        op.parameters?.fit === "cover" ||
        (op.parameters?.fadeIn && op.type === "style") ||
        (op.parameters?.fadeOut && op.type === "style")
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
    clip.fadeIn ||
    clip.fadeOut ||
    clip.start !== 0 ||
    clip.duration !== project.duration ||
    (clip.speed ?? 1) !== 1 ||
    Math.abs(clip.outPoint - clip.inPoint - clip.duration) > 0.001
  )
    return;
  const asset = assets.find(a => a.id === clip.assetId);
  if (
    !asset ||
    asset.kind !== "video" ||
    asset.status !== "ready" ||
    !asset.width ||
    !asset.height ||
    !asset.duration ||
    asset.duration < clip.outPoint ||
    asset.width < asset.height
  )
    return;
  // A 5:4 or 4:3 capture leaves less room than a widescreen shot.
  // Only retry a single proposed outline. Never add a running status
  // detail or change an existing placement on this path.
  const compact = asset.width < 1.5 * asset.height;
  if (compact && (!focus || focus.status !== "proposed" || focus.provenance || focus.reviewedAt ||
      ![focus.start, focus.end, clip.inPoint, clip.outPoint, clip.duration, asset.duration].every(Number.isFinite) ||
      clip.inPoint < 0 || !Number.isFinite(focus.confidence) || focus.confidence < .8 ||
      !focus.label?.trim() || project.revisions?.length ||
      project.clips.length !== 1 || project.transcript.length || project.proposedChanges.length ||
      project.editStyleTemplate || project.referenceStyleBrief?.trim() || project.lastCommand?.trim() ||
      project.analyzerOptimization || project.trackSettings?.length || project.storyBeats?.length ||
      clip.groupId || clip.linkId || clip.shotTransition || clip.visualStart != null || clip.visualDuration != null ||
      !Number.isSafeInteger(asset.width) || !Number.isSafeInteger(asset.height) ||
      asset.parentAssetId || asset.stock || asset.catalog || asset.timelineExport ||
      assets.filter(a => a.id === clip.assetId).length !== 1 ||
      project.sourceReviews?.filter(r => r.assetId === clip.assetId).length !== 1 ||
      changes.some(c => c.status !== "proposed" || c.provenance || c.reviewedAt ||
        c.parameters?.styleSource || c.parameters?.scaleMove || c.parameters?.speed != null ||
        c.parameters?.transition))) return;
  const review = project.sourceReviews?.find(r => r.assetId === clip.assetId);
  if (review?.captions !== "absent") return;
  const view = normalizeSourceVisualEvidence(
    review.visualProtection,
    asset.duration
  );
  if (
    (compact
      ? view.coverage === "unknown" || !view.reviewedRanges.some(t =>
          t.start <= clip.inPoint && t.end >= clip.outPoint)
      : view.coverage !== "complete") ||
    view.regions.some(r => r.kind === "face") ||
    !view.regions.some(
      r =>
        r.kind === "demonstration" &&
        r.confidence >= 0.8 &&
        r.start <= clip.inPoint &&
        r.end >= clip.outPoint
    )
  )
    return;
  const height = ((9 / 16) * asset.height) / asset.width;
  const shape = focus?.parameters?.graphic;
  if (
    focus &&
    (focus.type !== "graphic" ||
      focus.parameters?.graphicMode !== "create" ||
      focus.parameters.styleSource ||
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
      focus.start < 0 ||
      focus.end > clip.duration ||
      focus.end - focus.start < 1 ||
      changes.some(c => c.parameters?.syncGraphicLabel) ||
      // Both dimensions of a shape are in canvas-width units.
      Math.abs(shape.y - 50) <=
        50 * height + ((shape.height + (shape.strokeWidth ?? 0.42)) * 9) / 32)
  )
    return;
  const topCaptions =
    getCaptionPreset(project.captionStyle, project.captionAppearance)
      .position === "top";
  // Timed details only require the label and its bounds throughout the
  // requested cue. For a changing status the entire clip is still required.
  const sourceIn = clip.inPoint + (focus?.start ?? 0);
  const sourceOut = focus ? clip.inPoint + focus.end : clip.outPoint;
  const candidates = view.regions
    .filter(
      r =>
        r.kind === "text" &&
        r.confidence >= 0.9 &&
        r.start <= sourceIn &&
        r.end >= sourceOut &&
        r.rect.height * height < 0.033 &&
        r.rect.width <= 0.34 &&
        r.rect.height >= 0.025
    )
    .sort((a, b) => a.rect.height - b.rect.height);
  const named =
    focus && shape
      ? candidates.filter(({ id, rect }) => {
          // Require an explicit observed label and an exact source-space anchor.
          // A decorative shape or an unrelated label must never become a zoom.
          if (
            Math.abs(shape.x - (rect.x + rect.width / 2) * 100) > 0.5 ||
            Math.abs(shape.y - (rect.y + rect.height / 2) * 100) > 0.5
          )
            return false;
          const normalize = (s: string) =>
            " " +
            s
              .normalize("NFKC")
              .toLowerCase()
              .replace(/[^\p{L}\p{N}]+/gu, " ")
              .trim() +
            " ";
          const description = normalize(focus.label + " " + focus.reason);
          return view.observedText.some(
            t =>
              t.regionId === id &&
              t.confidence >= 0.9 &&
              t.start <= sourceIn &&
              t.end >= sourceOut &&
              normalize(t.text).length >= 6 &&
              description.includes(normalize(t.text))
          );
        })
      : candidates;
  if (focus && named.length !== 1) return;
  if (compact && (!shape || ![shape.x, shape.y, shape.width, shape.height].every(Number.isFinite) ||
      !shape.width || !shape.height || shape.width <= 0 || shape.height <= 0)) return;
  for (const region of named) {
    const labels = view.observedText
      .filter(
        t =>
          t.regionId === region.id &&
          t.start < clip.outPoint &&
          t.end > clip.inPoint
      )
      .sort((a, b) => a.start - b.start);
    if (
      !focus &&
      (labels.length < 3 ||
        labels[0].start > clip.inPoint ||
        labels.at(-1)!.end < clip.outPoint ||
        labels.some(
          (t, i) =>
            t.confidence < 0.9 ||
            Math.min(clip.outPoint, t.end) - Math.max(t.start, clip.inPoint) <
              1 ||
            (i &&
              (Math.abs(labels[i - 1].end - t.start) > 0.001 ||
                !beats.some(
                  b =>
                    b.clipId === clip.id &&
                    b.text === t.text &&
                    Math.abs(b.at + clip.inPoint - t.start) <= 0.5
                )))
        ))
    )
      continue;
    const r = region.rect;
    const control = compact && focus
      ? recordedControlPlacement(view, region, focus, sourceIn, sourceOut, asset.width, height, topCaptions)
      : undefined;
    if (compact && !control) continue;
    const left = control?.left ?? Math.max(0, r.x - 0.035);
    const right = control?.right ?? Math.min(1, r.x + r.width + 0.055);
    let top = control?.top ?? Math.max(0, r.y - 0.045);
    let bottom = control?.bottom ?? Math.min(1, r.y + r.height + 0.045);
    const occupied = (a: number, b: number, contextId?: string) =>
      view.regions.some(
        o =>
          o.id !== region.id &&
          !(
            focus &&
            o.kind === "demonstration" &&
            (!contextId || o.id === contextId)
          ) &&
          o.start < sourceOut &&
          o.end > sourceIn &&
          o.rect.x < right &&
          o.rect.x + o.rect.width > left &&
          o.rect.y < b &&
          o.rect.y + o.rect.height > a
      );
    if (occupied(top, bottom)) continue;
    const cx = (left + right) / 2;
    const scale = control?.scale ?? Math.min(
      3,
      0.8 / (right - left),
      0.14 / ((bottom - top) * height),
      0.99 / Math.max(0.01, Math.abs(cx - 0.5))
    );
    if (scale < 2 || scale * r.height * height < 0.036) continue;
    const x = control?.x ?? (0.5 - cx) * scale;
    const offset = (a: number, b: number, center: number) =>
      (topCaptions ? center : -center) - ((a + b) / 2 - 0.5) * height * scale;
    let y = control?.y ?? offset(top, bottom, 0.28);
    // A label along the edge of a control can leave the action just outside
    // a tight crop. Extend inward at the same magnification, only within a
    // single observed demonstration. Keep the whole picture and caption lane.
    if (focus && !compact) {
      const controls = view.regions.filter(
        o =>
          o.kind === "demonstration" &&
          o.confidence >= 0.8 &&
          o.start <= sourceIn &&
          o.end >= sourceOut &&
          o.rect.x <= r.x &&
          o.rect.x + o.rect.width >= r.x + r.width &&
          o.rect.y <= r.y &&
          o.rect.y + o.rect.height >= r.y + r.height
      );
      if (controls.length === 1) {
        const d = controls[0].rect;
        const edge = (r.y + r.height / 2 - d.y) / d.height;
        // The larger crop occupies at most 10.1–29.1% (or its mirror).
        // Even the tallest admitted picture begins at 31.25%.
        const span = 0.19 / (height * scale);
        const a = edge >= 2 / 3 ? Math.max(d.y, bottom - span) : top;
        const b = edge <= 1 / 3 ? Math.min(d.y + d.height, top + span) : bottom;
        const shift = offset(a, b, 0.304);
        if (
          b - a > bottom - top &&
          Math.abs(shift) <= 0.99 &&
          !occupied(a, b, controls[0].id)
        ) {
          top = a;
          bottom = b;
          y = shift;
        }
      }
    }
    if (Math.abs(y) > 0.99) continue;
    const point = (a: number, b: number) => ({
      x: 100 * a,
      y: 100 * (0.5 + (b - 0.5) * height),
    });
    return {
      id: focus?.id ?? crypto.randomUUID(),
      type: "broll",
      label: asset.name,
      reason: focus
        ? "Show a timed close-up of the named detail above or below the full demonstration, using the original pixels."
        : "Magnify the changing status in the unused space while keeping the full demonstration visible.",
      start: focus?.start ?? 0,
      end: focus?.end ?? clip.duration,
      confidence: region.confidence,
      targetClipIds: [clip.id],
      intensity: "light",
      status: "proposed",
      parameters: {
        assetId: asset.id,
        sourceIn,
        fit: "contain",
        visual: {
          x: x * 100,
          y: y * 100,
          scale,
          mask: "polygon",
          polygon: [
            point(left, top),
            point(right, top),
            point(right, bottom),
            point(left, bottom),
          ],
        },
      },
    };
  }
}
