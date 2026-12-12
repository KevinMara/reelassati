import type { EditProject, TranscriptSegment } from "@contracts/workspace";
import {
  effectiveTimelineClips,
  timelineTrackGain,
} from "@contracts/timeline-mixer";

// Restrict reuse to one unchanged source occurrence. Recut, dubbed and mixed
// timelines don't prove which recording the words belong to.
function source(project: EditProject) {
  const clips = effectiveTimelineClips(project);
  const pictures = clips.filter(c => c.track === "video" && !c.graphic);
  const c = pictures[0];
  if (
    pictures.length !== 1 ||
    !c.assetId ||
    c.hidden ||
    c.muted ||
    c.volume === 0 ||
    c.transitionHandle ||
    !timelineTrackGain(project, c) ||
    !(c.speed == null || c.speed > 0)
  )
    return;
  return c;
}

export function sameRecordingCaptions(
  current: EditProject,
  projects: EditProject[]
) {
  if (
    current.transcript.length ||
    current.clips.some(c => c.track === "audio" && !c.muted && c.volume !== 0)
  )
    return [];
  const clip = source(current);
  if (
    !clip ||
    clip.locked ||
    current.sourceReviews?.some(
      r => r.assetId === clip.assetId && r.captions === "present"
    )
  )
    return [];
  return projects.flatMap(project => {
    if (project.id === current.id || !project.transcript.length) return [];
    const other = source(project);
    if (
      !other ||
      other.assetId !== clip.assetId ||
      other.inPoint !== clip.inPoint ||
      other.outPoint !== clip.outPoint ||
      other.duration !== clip.duration ||
      other.start !== clip.start ||
      (other.speed ?? 1) !== (clip.speed ?? 1)
    )
      return [];
    // A catalog sound effect does not change the voice. Do not copy dialogue
    // from a separate voice recording.
    const extra = project.clips.filter(
      c => c.track === "audio" && !c.muted && c.volume !== 0
    );
    if (
      extra.some(
        c =>
          !project.proposedChanges?.some(
            op =>
              op.id === c.id && op.type === "sound" && op.status === "accepted"
          )
      )
    )
      return [];
    const lines: TranscriptSegment[] = [];
    for (const row of project.transcript) {
      if (
        (row.sourceClipId && row.sourceClipId !== other.id) ||
        !row.text.trim() ||
        !(
          row.end > row.start &&
          row.start >= clip.start &&
          row.end <= clip.start + clip.duration + 0.000001
        ) ||
        (lines.length && lines.at(-1)!.end > row.start)
      )
        return [];
      // Reusing a line does not certify any recognition or word timestamps.
      lines.push({
        id: row.id,
        start: row.start,
        end: row.end,
        text: row.text,
        sourceClipId: clip.id,
        speaker: row.speaker,
        emphasis: row.emphasis,
      });
    }
    return [{ id: project.id, title: project.title, lines }];
  });
}

export type ReusableLines = ReturnType<typeof sameRecordingCaptions>[number];
export function withSelectedCaptions(
  prepared: EditProject,
  choice: ReusableLines,
  makeId: () => string
): EditProject {
  const clip = source(prepared);
  if (
    !clip ||
    !choice.lines.length ||
    choice.lines.some(l => l.sourceClipId !== clip.id) ||
    prepared.sourceReviews?.some(
      r => r.assetId === clip.assetId && r.captions === "present"
    )
  )
    throw new Error(
      "Your edit changed. Please try again with the current timeline."
    );
  // Keep the source speech available for cutting and audio checks, separately
  // from the chosen display text. A machine signature cannot attest to edits.
  return {
    ...prepared,
    transcriptProvenance: undefined,
    transcript: choice.lines.map(line => ({ ...line, id: makeId() })),
  };
}
