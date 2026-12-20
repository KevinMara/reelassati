import { delegatesEditChoices } from "./automatic-direction";
import { visualTransitionDuration } from "./clip-visual";
import { CLOSING_TEXT_NOTE } from "./editorial-repair-notes";
import { sourceReviewFacts } from "./source-review";
import { isPrimaryFootage } from "./timeline-layers";
import { effectiveTimelineClips } from "./timeline-mixer";
import type { EditOperation, EditProject } from "./workspace";

export { CLOSING_TEXT_NOTE };

/** Before signing a new, whole-project automatic grade. Only withdraw
 * a proposed picture dissolve. Never edit a stored fade or the audio. */
export function holdClosingText(
  project: EditProject,
  operations: EditOperation[],
  request: unknown
): EditOperation[] | undefined {
  if (
    !delegatesEditChoices(request) || project.editStyleTemplate ||
    project.referenceStyleBrief?.trim() || project.analyzerOptimization ||
    project.clips.length !== 1 || operations.some(op =>
      op.status !== "proposed" || op.provenance || op.reviewedAt ||
      op.parameters?.styleSource ||
      !["style", "sound", "caption"].includes(op.type)
    )
  ) return;
  const [clip] = effectiveTimelineClips(project);
  if (!clip?.assetId || !isPrimaryFootage(clip) || clip.track !== "video" ||
      clip.graphic || clip.locked || clip.hidden || clip.linkId || clip.groupId ||
      clip.shotTransition || clip.fadeOut || clip.visual || clip.start !== 0 ||
      Math.abs(clip.duration - project.duration) > 0.001) return;

  const styles = operations.filter(op => op.type === "style");
  const [op] = styles;
  const p = op?.parameters;
  const exit = p?.visual?.exit;
  if (styles.length !== 1 || op.targetClipIds.length !== 1 ||
      op.targetClipIds[0] !== clip.id || op.start !== 0 ||
      Math.abs(op.end - project.duration) > 0.001 || !p || p.fadeOut ||
      exit?.kind !== "dissolve" || exit.at != null || exit.sourceDuration != null ||
      !(exit.duration >= 0.05 && exit.duration <= 5)) return;
  // A standalone dissolve must never turn into a no-op style operation.
  const grade = ["brightness", "contrast", "saturation", "exposure",
    "temperature", "tint", "highlights", "shadows", "whites", "blacks"] as const;
  const changed = grade.some(key => {
    const neutral = key === "contrast" || key === "saturation" ? 1 : 0;
    return Number.isFinite(p[key]) && p[key] !== (clip[key] ?? neutral);
  });
  if (!changed && (!p.colorLut || JSON.stringify(p.colorLut) === JSON.stringify(clip.colorLut))) return;

  const reviews = project.sourceReviews?.filter(r => r.assetId === clip.assetId);
  if (reviews?.length !== 1) return;
  const { ending, visualProtection: picture } = sourceReviewFacts(reviews[0]);
  const speed = clip.speed ?? 1;
  if (!ending?.completed || ending.confidence < 0.75 ||
      ending.trailingContent !== "meaningful" || picture?.coverage !== "complete" ||
      !picture.sourceDuration || !(speed > 0) ||
      Math.abs(clip.outPoint - picture.sourceDuration) > 0.001 ||
      Math.abs(clip.inPoint + clip.duration * speed - clip.outPoint) > 0.001) return;

  const fade = visualTransitionDuration(exit, clip.duration * speed, speed);
  // Only short, newly visible closing copy. Keep a long-standing title or
  // watermark eligible for a finish. Compare on the actual playback clock.
  const atRisk = picture.observedText.some(t => {
    const hold = (clip.outPoint - t.start) / speed;
    return t.confidence >= 0.85 && t.start >= clip.inPoint &&
      ending.time >= t.start && ending.time <= t.end + 0.001 &&
      Math.abs(t.end - clip.outPoint) <= 0.001 &&
      hold > 0 && hold <= 3 && fade >= hold / 4 &&
      picture.regions.some(r =>
        r.id === t.regionId && r.kind === "text" && r.confidence >= 0.85 &&
        r.start <= t.start && r.end >= t.end
      );
  });
  if (!atRisk) return;
  const parameters = { ...p };
  const visual = { ...p.visual };
  delete visual.exit;
  if (Object.keys(visual).length) parameters.visual = visual;
  else delete parameters.visual;
  return operations.map(change => change === op
    ? { ...op, label: "Color grade", reason: CLOSING_TEXT_NOTE, parameters }
    : change);
}
