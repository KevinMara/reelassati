import type {
  EditProject,
  TimelineClip,
  TranscriptSegment,
  TranscriptWord,
} from "@contracts/workspace";
import { isPrimaryFootage } from "@contracts/timeline-layers";
import { savedSourceSpeech } from "@contracts/source-speech";
import { automaticCaptionProtection } from "@contracts/automatic-caption-protection";
import { normalizeTranscriptWords } from "@contracts/transcript-timing";
import {
  effectiveTimelineClips,
  timelineTrackGain,
} from "@contracts/timeline-mixer";

// Restrict reuse to one unchanged source occurrence. Recut, dubbed and mixed
// timelines don't prove which recording the words belong to.
function source(project: EditProject) {
  const clips = effectiveTimelineClips(project);
  const pictures = clips.filter(
    c => c.track === "video" && !c.hidden && isPrimaryFootage(c)
  );
  const c = pictures[0];
  if (
    pictures.length !== 1 ||
    !c.assetId ||
    c.hidden ||
    ![c.inPoint, c.outPoint, c.start, c.duration, c.speed ?? 1].every(
      Number.isFinite
    ) ||
    c.start < 0 ||
    c.inPoint < 0 ||
    c.duration <= 0 ||
    Math.abs(c.outPoint - c.inPoint - c.duration * (c.speed ?? 1)) > 0.000001 ||
    c.muted ||
    c.volume === 0 ||
    c.transitionHandle ||
    !timelineTrackGain(project, c) ||
    clips.some(
      other =>
        other !== c &&
        (other.track === "video" || other.track === "overlay") &&
        other.assetId &&
        !other.graphic &&
        !other.muted &&
        other.volume !== 0 &&
        timelineTrackGain(project, other) > 0
    ) ||
    !(c.speed == null || c.speed > 0)
  )
    return;
  return c;
}

function extraSound(project: EditProject) {
  return effectiveTimelineClips(project).filter(
    c => c.track === "audio" && !c.muted && c.volume !== 0 &&
      timelineTrackGain(project, c) > 0
  );
}

function sourceClock(clip: TimelineClip) {
  return JSON.stringify([
    clip.assetId,
    clip.inPoint,
    clip.outPoint,
    clip.start,
    clip.duration,
    clip.speed ?? 1,
  ]);
}

export function sameRecordingCaptions(
  current: EditProject,
  projects: EditProject[]
) {
  if (current.transcript.length || extraSound(current).length)
    return [];
  const clip = source(current);
  if (!clip || clip.locked) return [];
  const protection = automaticCaptionProtection(current);
  return projects.flatMap(project => {
    if (project.id === current.id || !project.transcript.length) return [];
    const other = source(project);
    if (!other || sourceClock(other) !== sourceClock(clip)) return [];
    // A catalog sound effect does not change the voice. Do not copy dialogue
    // from a separate voice recording.
    const extra = extraSound(project);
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
        protection.overlaps(row) ||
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
    return [
      { id: project.id, title: project.title, clock: sourceClock(clip), lines },
    ];
  });
}

// Selected lines carry display text only. Recover individual clocks from this
// recording when the whole phrase agrees, even across recognizer segments.
// Never transfer a different project's word timings or split a word by guess.
function measuredLines(
  prepared: EditProject,
  clip: TimelineClip,
  lines: TranscriptSegment[]
) {
  const speech = clip.assetId && savedSourceSpeech(prepared, clip.assetId);
  if (!speech) return lines;
  const speed = clip.speed ?? 1;
  const clock = (at: number) => clip.start + (at - clip.inPoint) / speed;
  const words: TranscriptWord[] = [];
  for (const segment of speech.segments) {
    if (segment.end <= clip.inPoint || segment.start >= clip.outPoint) continue;
    const tokens = normalizeTranscriptWords(segment.text, segment.words);
    if (!tokens) return lines;
    for (const token of tokens) {
      const start = clock(token.start);
      const end = clock(token.end);
      if (
        !(token.start >= segment.start && token.end <= segment.end) ||
        (words.length && start < words[words.length - 1].end)
      )
        return lines;
      words.push({ text: token.text, start, end });
    }
  }
  let cursor = 0;
  return lines.map(line => {
    while (cursor < words.length && words[cursor].end <= line.start) cursor++;
    const first = cursor;
    while (cursor < words.length && words[cursor].end <= line.end) cursor++;
    if (
      first === cursor ||
      words[first].start < line.start ||
      (cursor < words.length && words[cursor].start < line.end)
    )
      return line;
    const display = line.text.trim().split(/\s+/u);
    if (display.length !== cursor - first) return line;
    const measured = words.slice(first, cursor);
    if (
      measured.some(
        (w, i) =>
          !/[\p{L}\p{N}]/u.test(w.text) ||
          !normalizeTranscriptWords(display[i], [w])
      )
    )
      return line;
    return {
      ...line,
      words: measured.map((word, i) => ({ ...word, text: display[i] })),
    };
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
    choice.clock !== sourceClock(clip) ||
    clip.locked ||
    prepared.transcript.length ||
    choice.lines.some(
      (l, i) =>
        !(
          l.start >= clip.start &&
          l.end <= clip.start + clip.duration + 0.000001 &&
          l.end > l.start &&
          (!i || l.start >= choice.lines[i - 1].end)
        )
    ) ||
    extraSound(prepared).length ||
    choice.lines.some(l => l.sourceClipId !== clip.id) ||
    choice.lines.some(automaticCaptionProtection(prepared).overlaps)
  )
    throw new Error(
      "Your edit changed. Please try again with the current timeline."
    );
  // Keep the source speech available for cutting and audio checks, separately
  // from the chosen display text. A machine signature cannot attest to edits.
  return {
    ...prepared,
    transcriptProvenance: undefined,
    transcript: measuredLines(prepared, clip, choice.lines).map(line => ({
      ...line,
      id: makeId(),
    })),
  };
}
