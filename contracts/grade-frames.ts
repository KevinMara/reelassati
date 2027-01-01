import type { GradeOnlyRange } from "./grade-only";
import { planningFootage } from "./planning-footage";
import { MAX_AI_MEDIA_BYTES } from "./uploads";
import type { EditProject, Asset } from "./workspace";

export const GRADE_FRAME_VERSION = "range-v1" as const;

/** Build a picture-only view of the requested range for both decoders and
 * the server's receipt checks. Keep visit identity and timeline time.
 * This view is never saved or used as an editing target. */
export function gradePictures(
  project: EditProject,
  range: GradeOnlyRange
): EditProject {
  const { clips } = planningFootage(project, [], range);
  return {
    ...project,
    trackSettings: [],
    transcript: [],
    sourceReviews: [],
    clips: clips.map(c => {
      const speed = c.speed ?? 1;
      const start = Math.max(c.start, range.start);
      const end = Math.min(c.start + c.duration, range.end);
      return {
        ...c,
        start,
        duration: end - start,
        inPoint: c.inPoint + (start - c.start) * speed,
        outPoint: Math.min(c.outPoint, c.inPoint + (end - c.start) * speed),
      };
    }),
  };
}

/** Predict the original-media budget only for grade targets. Linked
 * audio and the same recording in multiple visits count zero extra bytes. */
export function needsGradeFrames(
  project: EditProject,
  range: GradeOnlyRange,
  assets: readonly Asset[]
) {
  const { ordered } = planningFootage(project, [], range);
  const items = ordered.map(c => assets.find(a => a.id === c.assetId));
  if (!items.some(a => a?.kind === "video" || a?.kind === "export"))
    return false;
  if (
    items.some(
      a =>
        !a ||
        a.status !== "ready" ||
        !Number.isSafeInteger(a.size) ||
        a.size <= 0
    )
  )
    return false;
  const total = items.reduce((sum, a) => sum + (a?.size ?? 0), 0);
  return ordered.length > 4 || total > MAX_AI_MEDIA_BYTES;
}
