import { normalizeClipGroups } from "@contracts/clip-groups";
import { gradeAudioSplits } from "@contracts/grade-audio-splits";
import { clipLaneNumber } from "@contracts/timeline-layers";
import type { EditProject, TimelineClip } from "@contracts/workspace";

const sameTime = (a: number, b: number) => Math.abs(a - b) < 1e-8;
const end = (clip: TimelineClip) => clip.start + clip.duration;

function continuous(left: TimelineClip, right: TimelineClip) {
  return left.assetId === right.assetId && left.track === right.track &&
    Boolean(left.linkId) === Boolean(right.linkId) &&
    clipLaneNumber(left) === clipLaneNumber(right) &&
    sameTime(end(left), right.start) && sameTime(left.outPoint, right.inPoint) &&
    (left.speed ?? 1) === (right.speed ?? 1) &&
    (left.volume ?? 1) === (right.volume ?? 1) &&
    JSON.stringify(left.audioMix) === JSON.stringify(right.audioMix) &&
    !left.fadeOut && !right.fadeIn;
}

/**
 * Color edits split the picture for independent grading. Restarting a resampler
 * or atempo there changes speech even after the graded interval. Reassemble
 * only pieces from an active numeric grade or its saved Style coordinates.
 * Adjacent source times alone never identify a visual split.
 */
export function gradeAudioSpans(project: EditProject, clips: TimelineClip[]) {
  return groupedGradeAudio(project, clips).spans;
}

/** Source-clock gain edits use the same groups as export. An envelope
 * shared by the pieces must stay identical to avoid a speed reset. */
export function groupedGradeAudio(project: EditProject, clips: TimelineClip[]) {
  const spans: Array<TimelineClip | undefined> = clips.slice();
  const members = new Map<number, string[]>();
  const splits = gradeAudioSplits(project);
  if (!splits.length) return { spans, members };
  const byId = new Map(clips.map((clip, index) => [clip.id, index]));
  if (byId.size !== clips.length) return { spans, members };
  const linked = new Set(normalizeClipGroups(project).clips.filter(c => c.linkId).map(c => c.id));
  const transitions = new Set(project.clips.flatMap(c => c.shotTransition
    ? [c.shotTransition.incomingId, c.shotTransition.outgoingId] : []));
  const eligible = (c: TimelineClip) =>
    c.assetId && !c.locked && !c.muted && !c.transitionHandle && !c.shotTransition &&
    !transitions.has(c.id) && !c.graphicCue && !c.replacementLink &&
    (!c.linkId || linked.has(c.id)) && (c.speed ?? 1) > 0 &&
    c.duration > 0 && c.inPoint >= 0 && c.outPoint > c.inPoint &&
    (c.fadeIn ?? 0) <= c.duration && (c.fadeOut ?? 0) <= c.duration &&
    sameTime(c.inPoint + c.duration * (c.speed ?? 1), c.outPoint);

  // Undo the most recent subdivision first. The timeline, input indices and
  // picture layers remain exactly as saved, including masks and visual clocks.
  for (const op of splits.reverse()) {
    for (const id of op.targetClipIds) {
      const index = byId.get(id);
      if (index === undefined) continue;
      const middle = spans[index];
      if (!middle || !eligible(middle) || (middle.track === "audio" && !middle.linkId) ||
          middle.start < op.start - 1e-8 || end(middle) > op.end + 1e-8) continue;
      const prefix = byId.get(id + "-" + op.id + "-before");
      const suffix = byId.get(id + "-" + op.id + "-after");
      if ((prefix === undefined && suffix === undefined) ||
          (prefix !== undefined && prefix >= index) || (suffix !== undefined && suffix <= index)) continue;
      const first = spans[prefix ?? index]!;
      const last = spans[suffix ?? index]!;
      if ((prefix !== undefined && (!eligible(first) || !continuous(first, middle) ||
            !sameTime(op.start, middle.start))) ||
          (suffix !== undefined && (!eligible(last) || !continuous(middle, last) ||
            !sameTime(op.end, end(middle))))) continue;

      const joined = [prefix, index, suffix].flatMap(slot => slot === undefined
        ? [] : members.get(slot) ?? [clips[slot].id]);
      for (const slot of [prefix, index, suffix]) if (slot !== undefined) members.delete(slot);
      members.set(prefix ?? index, joined);
      if (prefix !== undefined) byId.delete(first.id);
      if (suffix !== undefined) {
        byId.delete(last.id);
        spans[suffix] = undefined;
      }
      spans[index] = undefined;
      byId.set(id, prefix ?? index);
      spans[prefix ?? index] = {
        ...middle, start: first.start, duration: end(last) - first.start,
        inPoint: first.inPoint, outPoint: last.outPoint,
        fadeIn: first.fadeIn, fadeOut: last.fadeOut,
      };
    }
  }
  return { spans, members };
}
