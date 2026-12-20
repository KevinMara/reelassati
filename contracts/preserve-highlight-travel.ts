import { TRAVEL_NOTE } from "./editorial-repair-notes";
import type { Asset, EditOperation, EditProject } from "./workspace";
import { delegatesEditChoices } from "./automatic-direction";
import { normalizeClipColorLut } from "./color-lut";
import { isNumericGrade } from "./grade-only";
import { normalizeVisual, visualPose } from "./clip-visual";
import type { SourceEvidence } from "./edit-decision-evidence";
import { plainPicture, samePictureRatio, type TitleSurfaces } from "./title-surface";

export { TRAVEL_NOTE };
export const TRAVEL_DIRECTION = "The sampled highlight moves in screen coordinates across a relatively steady shot. Check it against the original. Do not infer the cause or identity from brightness. Compare holding the original framing with a push. Preserve the subject’s movement and keep the first and last useful light visible. Start on a legible picture when the opening is already strong. A fade from black loses that frame. Let a late change finish before fading, or cut on the last useful image. Treat any added ambience as sound design, never as evidence of what was recorded. Never report sampled coordinates as exact tracking.";

/** Accept only numeric measurements associated with a matching filmstrip
 * and original video. A sample is not a subject name or an instruction. */
export function highlightTravel(
  project: EditProject, assets: Asset[], evidence: readonly SourceEvidence[],
  request: unknown, surfaces: unknown
) {
  const c = plainPicture(project);
  if (!c || !delegatesEditChoices(request) || project.clips.length !== 1 ||
      project.analyzerOptimization || project.storyBeats?.length || project.transcript?.length ||
      project.proposedChanges?.length || project.sourceSpeech?.some(s => s.segments.length) ||
      c.groupId || c.linkId || c.shotTransition || c.visualStart != null || c.fadeIn || c.fadeOut ||
      !surfaces || typeof surfaces !== "object") return;
  const a = assets.find(item => item.id === c.assetId);
  if (a?.kind !== "video" || !a.width || !a.height || !samePictureRatio(a.width / a.height, project.aspectRatio) ||
      !a.duration || a.duration + .001 < c.outPoint ||
      evidence.length !== 1 || evidence[0].assetId !== c.assetId || evidence[0].input !== "original") return;
  const { clipId, assetId, aspectRatio, frames, highlight } = surfaces as Partial<TitleSurfaces>;
  if (clipId !== c.id || assetId !== c.assetId || aspectRatio !== project.aspectRatio ||
      !Array.isArray(frames) || frames.length !== 12 || !Array.isArray(highlight) || highlight.length !== 12) return;
  const points: { time: number; x: number; y: number }[] = [];
  for (const [i, p] of highlight.entries()) {
    if (!p || !Number.isFinite(p.time) || !Number.isFinite(p.x) || !Number.isFinite(p.y) ||
        p.x <= 0 || p.x >= 1 || p.y <= 0 || p.y >= 1 || p.time !== frames[i]?.time ||
        Math.abs(p.time - c.inPoint - (i + .5) * c.duration / 12) > Math.min(.12, c.duration / 25) ||
        (i && p.time <= highlight[i - 1].time)) return;
    points.push({ time: p.time - c.inPoint, x: p.x, y: p.y });
  }
  const dx = points[11].x - points[0].x, dy = points[11].y - points[0].y;
  const d = Math.hypot(dx, dy);
  if (d < .028 || d > .2) return;
  for (let i = 1; i < points.length; i++) {
    const sx = points[i].x - points[i-1].x, sy = points[i].y - points[i-1].y;
    if (sx * dx + sy * dy <= 0 || Math.hypot(sx, sy) > .32 * d) return;
  }
  return { clipId: c.id, duration: c.duration, ratio: a.width / a.height, points };
}

/** For an otherwise untouched shot, attenuate a centred automatic push
 * only when its projection erases a third of the original displacement.
 * Evaluate the middle of the move too. End fades can hide either endpoint.
 * Retain the same timing, grade, easing and audio. Never rewrite a signed op. */
export function preserveHighlightTravel(
  track: ReturnType<typeof highlightTravel>, changes: EditOperation[]
): EditOperation[] | undefined {
  if (!track || changes.some(op => op.status !== "proposed" || op.provenance || op.reviewedAt ||
      (op.type !== "style" && op.type !== "sound"))) return;
  const styles = changes.filter(op => op.type === "style");
  const op = styles.find(item => item.parameters?.scaleMove);
  if (!op || styles.length > 2) return;
  // A planner can put the same shot's numeric grade on a separate operation.
  // Leave it in place. A second move, preset, partial grade or other edit still vetoes.
  if (styles.length === 2) {
    const grade = styles.find(item => item !== op);
    if (!grade || grade.id === op.id || grade.start !== op.start || grade.end !== op.end ||
        grade.targetClipIds.length !== 1 || grade.targetClipIds[0] !== track.clipId ||
        !isNumericGrade(grade.parameters)) return;
  }
  const params = op.parameters, move = params?.scaleMove, patch = params?.visual;
  if (op.start !== 0 || Math.abs(op.end - track.duration) > .000001 ||
      op.targetClipIds.length !== 1 || op.targetClipIds[0] !== track.clipId ||
      !move || move.from !== 1 || !(move.to > 1 && move.to <= 1.12) ||
      !patch || !Array.isArray(patch.keyframes) || patch.keyframes.length !== 2 ||
      params?.fit || params?.styleSource) return;
  const proposed = normalizeVisual(patch);
  const [first, last] = proposed.keyframes;
  if (!first || !last || first.at !== 0 || last.at !== 1 || first.easing === "hold" ||
      first.scale !== move.from || last.scale !== move.to ||
      proposed.mask !== "none" || proposed.flipX || proposed.flipY ||
      Object.values(proposed.crop).some(Boolean) ||
      [proposed.entrance, proposed.exit].some(effect => !["none","dissolve"].includes(effect.kind)) ||
      [first, last, proposed].some(k => k.x || k.y || k.rotation || k.opacity !== 1)) return;
  const loss = travelLoss(track, proposed);
  if (!(loss > 1 / 3)) return;
  const to = 1 + (move.to - 1) * .2 / loss;
  return changes.map(item => item === op ? {
    ...item, label: "Gentle camera move", reason: TRAVEL_NOTE,
    parameters: { ...params, scaleMove: { from: 1, to },
      visual: { ...patch, keyframes: [first, { ...last, scale: to }] } },
  } : item);
}

function travelLoss(track: NonNullable<ReturnType<typeof highlightTravel>>, proposed: ReturnType<typeof normalizeVisual>) {
  const { points, ratio } = track;
  const projected = points.map(p => {
    const { scale, x, y } = visualPose(proposed, p.time / track.duration);
    return { x: (p.x - .5) * scale + x / 100, y: (p.y - .5) * scale + y / 100 };
  });
  let loss = 0;
  for (const [i,j] of [[0,11],[2,9],[3,8]]) {
    const dx = (points[j].x - points[i].x) * ratio, dy = points[j].y - points[i].y;
    const px = (projected[j].x - projected[i].x) * ratio, py = projected[j].y - projected[i].y;
    // Signed displacement projected onto the path, in the picture's ratio.
    if (Math.hypot(dx, dy) < .01) continue;
    loss = Math.max(loss, 1 - (px * dx + py * dy) / (dx * dx + dy * dy));
  }
  return loss;
}

function independentLook(params: EditOperation["parameters"]) {
  if (isNumericGrade(params)) return true;
  if (!params?.colorLut || Object.keys(params).length !== 1) return false;
  const look = normalizeClipColorLut(params.colorLut);
  return !!look && look.amount === params.colorLut.amount && look.name === params.colorLut.name;
}

/** Only after the automatic camera comparison has retained this exact
 * grounded push. Running this earlier could rescue an unsupported push.
 * Keyframes are sufficient without adding a missing scale declaration. */
export function preserveGroundedHighlightTravel(
  track: ReturnType<typeof highlightTravel>, changes: EditOperation[]
): EditOperation[] | undefined {
  if (!track || track.points.length !== 12 || changes.some(op =>
    op.status !== "proposed" || op.provenance || op.reviewedAt || op.parameters?.styleSource ||
    (op.type !== "style" && op.type !== "sound"))) return;
  const styles = changes.filter(op => op.type === "style");
  const op = styles.find(item => item.parameters?.visual);
  if (!op || styles.length > 2 || op.start !== 0 || !Number.isFinite(op.end) ||
      Math.abs(op.end - track.duration) > .000001 || styles.some(item =>
        item.start !== op.start || item.end !== op.end || item.targetClipIds.length !== 1 ||
        item.targetClipIds[0] !== track.clipId)) return;
  const grade = styles.find(item => item !== op);
  if (styles.length === 2 && (!grade || grade.id === op.id || !independentLook(grade.parameters))) return;

  const params = op.parameters, patch = params?.visual, move = params?.scaleMove;
  if (!patch || !Array.isArray(patch.keyframes) || patch.keyframes.length !== 2 ||
      params?.fit || Object.keys(patch).some(k => !["keyframes", "entrance", "exit"].includes(k)) ||
      [patch.entrance, patch.exit].some(t => t &&
        (t.kind !== "dissolve" || t.at != null || t.sourceDuration != null))) return;
  const [first, last] = patch.keyframes;
  if (!first || !last || first.at !== 0 || last.at !== 1 || first.scale !== 1 ||
      !(last.scale > 1 && last.scale <= 1.12) || first.y !== 0 || !Number.isFinite(last.y) ||
      Math.abs(last.y) > Math.min(1, (last.scale - 1) * 50) ||
      patch.keyframes.some(k => k.x !== 0 || k.opacity !== 1 || k.rotation !== 0 ||
        !["linear", "ease-in", "ease-out", "ease-in-out"].includes(k.easing)) ||
      (move !== undefined && (!move || move.from !== 1 || move.to !== last.scale))) return;
  // The earlier, pre-comparison pass owns ordinary declared centered
  // pushes, including a separate numeric grade. Never retry that pass.
  if (move && !last.y && !grade?.parameters?.colorLut) return;

  const loss = travelLoss(track, normalizeVisual(patch));
  if (!(loss > 1 / 3) || !Number.isFinite(loss)) return;
  // Both properties interpolate with the same easing. Reducing the
  // offset and the excess scale together preserves the motion direction
  // and keeps the image covering the canvas throughout the move.
  const fraction = .2 / loss;
  const to = 1 + (last.scale - 1) * fraction;
  const end = { ...last, scale: to, y: last.y * fraction };
  return changes.map(item => item === op ? {
    ...item, label: "Gentle camera move", reason: TRAVEL_NOTE,
    parameters: { ...params, ...(move && { scaleMove: { from: 1, to } }),
      visual: { ...patch, keyframes: [first, end] } },
  } : item);
}
