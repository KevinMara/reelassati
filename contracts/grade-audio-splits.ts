import { isNumericGrade } from "./grade-only";
import { acceptedChangesForBrief, type EditProject, type TimelineClip } from "./workspace";

type Splits = NonNullable<EditProject["gradeAudioSplits"]>;

/**
 * An archive keeps only the coordinates needed to find visual subdivisions.
 * This is neither an approval nor authority to join audio. The renderer must
 * still verify the actual pieces, source clocks, fades, mix and transitions.
 */
export function normalizeGradeAudioSplits(value: unknown, clips: TimelineClip[]): Splits {
  if (!Array.isArray(value) || !value.length) return [];
  const ids = new Set(clips.map(c => c.id));
  if (ids.size !== clips.length) return [];
  const result: Splits = [];
  for (const row of value) {
    if (!row || typeof row.id !== "string" || !row.id.trim() || ids.has(row.id) ||
        !Number.isFinite(row.start) || row.start < 0 ||
        !Number.isFinite(row.end) || row.end <= row.start ||
        !Array.isArray(row.targetClipIds) || row.targetClipIds.length > clips.length) continue;
    const targetClipIds: string[] = [];
    for (const id of row.targetClipIds) {
      if (typeof id !== "string" || !id.trim() || !ids.has(id)) continue;
      const prefix = id + "-" + row.id;
      if (ids.has(prefix + "-before") || ids.has(prefix + "-after")) targetClipIds.push(id);
    }
    if (targetClipIds.length && new Set(targetClipIds).size === targetClipIds.length) {
      result.push({ id: row.id, start: row.start, end: row.end, targetClipIds });
    }
  }
  return result;
}

export function gradeAudioSplits(project: EditProject): Splits {
  const active = Array.isArray(project.proposedChanges) && project.proposedChanges.every(Boolean)
    ? acceptedChangesForBrief(project).filter(op => op.type === "style" && isNumericGrade(op.parameters))
    : [];
  return normalizeGradeAudioSplits([
    ...(Array.isArray(project.gradeAudioSplits) ? project.gradeAudioSplits : []),
    ...active,
  ], project.clips);
}
