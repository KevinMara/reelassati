import { captionOwner } from "@contracts/caption-ownership";
import { assertNoShotTransition } from "@contracts/adjacent-transition";
import { audioBaseVolume, audioMixAt } from "@contracts/audio-mix";
import {
  effectiveTimelineClips,
  timelineTrackGain,
} from "@contracts/timeline-mixer";
import {
  mapTranscriptTime,
  normalizeTranscriptWords,
  spokenText,
} from "@contracts/transcript-timing";
import {
  buildStoryBeatEvidence,
  storyBeatsAreCurrent,
} from "@contracts/story-beats";
import type { Asset, EditProject, TimelineClip } from "@contracts/workspace";
import { rippleRemove } from "./edit-timeline";
import { SPEECH_HANDLE } from "./speech-cut-safety";

export interface TranscriptWordSelection {
  segmentId: string;
  wordIndex: number;
}
export interface TranscriptCutWord extends TranscriptWordSelection {
  text: string;
  start: number;
  end: number;
  sourceClipId: string;
  sourceStart: number;
  sourceEnd: number;
}
export interface TranscriptCutPlan {
  words: TranscriptCutWord[];
  intervals: Array<{ start: number; end: number }>;
  wordCount: number;
  removedDuration: number;
  adjacentSpeech: boolean;
}

const EPSILON = 0.000001;
export const transcriptWordSelectionKey = (
  selection: TranscriptWordSelection
) => JSON.stringify([selection.segmentId, selection.wordIndex]);

function validSourceClip(clip: TimelineClip | undefined, assets: Asset[]) {
  if (
    !clip ||
    clip.graphic ||
    clip.transitionHandle ||
    !clip.assetId ||
    !["video", "audio", "overlay"].includes(clip.track) ||
    ![
      clip.start,
      clip.duration,
      clip.inPoint,
      clip.outPoint,
      clip.speed ?? 1,
    ].every(Number.isFinite) ||
    clip.start < 0 ||
    clip.duration <= 0 ||
    clip.inPoint < 0 ||
    (clip.speed ?? 1) <= 0 ||
    clip.outPoint <= clip.inPoint ||
    Math.abs(clip.inPoint + clip.duration * (clip.speed ?? 1) - clip.outPoint) >
      EPSILON
  )
    return false;
  const asset = assets.find(asset => asset.id === clip.assetId);
  return Boolean(
    asset &&
    (["video", "audio"].includes(asset.kind) ||
      (asset.kind === "export" &&
        asset.contentType?.toLowerCase().startsWith("video/"))) &&
    asset.status === "ready" &&
    asset.url &&
    Number.isFinite(asset.duration) &&
    asset.duration! > 0 &&
    clip.outPoint <= asset.duration! + EPSILON
  );
}

function intervalIsAudible(
  project: EditProject,
  clip: TimelineClip,
  start: number,
  end: number
) {
  if (clip.muted || !audioBaseVolume(clip) || !timelineTrackGain(project, clip))
    return false;
  const corners =
    clip.audioMix?.gainKeys
      ?.map(key => clip.start + (key.at - clip.inPoint) / (clip.speed ?? 1))
      .filter(time => time > start && time < end) ?? [];
  return [
    start,
    (start + end) / 2,
    end - Math.min(EPSILON, (end - start) / 4),
    ...corners,
  ].some(
    time => audioMixAt(clip, time, timelineTrackGain(project, clip)).gain > 0
  );
}

/** List only complete measured words attached to real, audible source media.
 * Missing/mismatched word timing stays unavailable; cue duration is never divided
 * into guessed word spans. Legacy cues can use captionOwner's primary-source rule. */
export function getTranscriptCutWords(
  project: EditProject,
  assets: Asset[]
): TranscriptCutWord[] {
  return transcriptCutWords(project, assets, []);
}

type SpeechSpan = { start: number; end: number };

function transcriptCutWords(
  project: EditProject,
  assets: Asset[],
  protectedSpans: SpeechSpan[]
): TranscriptCutWord[] {
  if (!Number.isFinite(project.duration) || project.duration <= 0) return [];
  const effective = new Map(
    effectiveTimelineClips(project).map(clip => [clip.id, clip])
  );
  const duplicateCueIds = new Set(
    project.transcript
      .filter(
        (cue, index, all) =>
          all.findIndex(other => other.id === cue.id) !== index
      )
      .map(cue => cue.id)
  );
  const duplicateClipIds = new Set(
    project.clips
      .filter(
        (clip, index, all) =>
          all.findIndex(other => other.id === clip.id) !== index
      )
      .map(clip => clip.id)
  );
  const authored = new Map<string, SpeechSpan[]>();
  const captions = project.transcript.flatMap(segment => {
    const owner = captionOwner(project, segment);
    if (owner) {
      const ranges = authored.get(owner.id) ?? [];
      ranges.push(segment);
      authored.set(owner.id, ranges);
    }
    if (
      duplicateCueIds.has(segment.id) ||
      ![segment.start, segment.end].every(Number.isFinite) ||
      segment.start < 0 ||
      segment.end <= segment.start ||
      segment.end > project.duration + EPSILON
    )
      return [];
    const audibleOwner = owner && effective.get(owner.id);
    if (
      !owner ||
      !audibleOwner ||
      duplicateClipIds.has(owner.id) ||
      !validSourceClip(owner, assets) ||
      segment.start < owner.start - EPSILON ||
      segment.end > owner.start + owner.duration + EPSILON
    )
      return [];
    const words = normalizeTranscriptWords(segment.text, segment.words);
    if (!words) return [];
    return words.flatMap((word, wordIndex) => {
      if (
        word.start < segment.start - EPSILON ||
        word.end > segment.end + EPSILON ||
        word.start < owner.start ||
        word.end > owner.start + owner.duration ||
        !intervalIsAudible(project, audibleOwner, word.start, word.end)
      )
        return [];
      const sourceStart =
        owner.inPoint + (word.start - owner.start) * (owner.speed ?? 1);
      const sourceEnd =
        owner.inPoint + (word.end - owner.start) * (owner.speed ?? 1);
      if (
        sourceStart < owner.inPoint - EPSILON ||
        sourceEnd > owner.outPoint + EPSILON
      )
        return [];
      return [
        {
          segmentId: segment.id,
          wordIndex,
          text: word.text,
          start: word.start,
          end: word.end,
          sourceClipId: owner.id,
          sourceStart,
          sourceEnd,
        },
      ];
    });
  });
  if (!project.sourceSpeech?.length) return captions;

  // Source speech belongs to a recording, whereas a cut belongs to one
  // occurrence of it. These selection IDs never become captions or revisions.
  const available: TranscriptCutWord[] = [...captions];
  const captionIds = new Set(project.transcript.map(row => row.id));
  for (const clip of effective.values()) {
    if (duplicateClipIds.has(clip.id) || !validSourceClip(clip, assets))
      continue;
    const source = project.sourceSpeech.find(s => s.assetId === clip.assetId);
    if (!source) continue;
    const speed = clip.speed ?? 1;
    const projectEnd = Math.min(project.duration, clip.start + clip.duration);
    const ranges = authored.get(clip.id) ?? [];
    const existing = captions.filter(w => w.sourceClipId === clip.id);
    for (const [index, segment] of source.segments.entries()) {
      if (
        !Number.isFinite(segment.start) ||
        !Number.isFinite(segment.end) ||
        segment.end <= clip.inPoint ||
        segment.start >= clip.outPoint
      )
        continue;
      const measured = normalizeTranscriptWords(segment.text, segment.words);
      if (!measured) continue;
      const segmentId = JSON.stringify([
        "speech",
        clip.id,
        clip.assetId,
        clip.start,
        clip.inPoint,
        clip.outPoint,
        speed,
        index,
        segment.id,
        segment.start,
        segment.end,
      ]);
      for (const [wordIndex, word] of measured.entries()) {
        if (
          word.start < segment.start - EPSILON ||
          word.end > segment.end + EPSILON ||
          (source.range &&
            !(
              word.start >= source.range.start - EPSILON &&
              word.end <= source.range.end + EPSILON
            ))
        )
          continue;
        const from = clip.start + (word.start - clip.inPoint) / speed;
        const to = clip.start + (word.end - clip.inPoint) / speed;
        const start = Math.max(clip.start, from);
        const end = Math.min(projectEnd, to);
        if (
          end <= start + EPSILON ||
          !intervalIsAudible(project, clip, start, end)
        )
          continue;
        const overlaps = (span: SpeechSpan) =>
          span.start < end - EPSILON && span.end > start + EPSILON;
        // Never put stale ASR wording back over a corrected or untimed
        // caption. A timed caption may have waveform-adjusted outer edges.
        if (
          existing.some(
            w =>
              overlaps(w) &&
              ((Math.abs(w.start - start) < EPSILON &&
                Math.abs(w.end - end) < EPSILON) ||
                spokenText(w.text) === spokenText(word.text))
          )
        )
          continue;
        // A trim fragment or a word obscured by an authored row isn't a
        // selectable full word. A ripple from another track must still spare it.
        if (
          from < start - EPSILON ||
          to > end + EPSILON ||
          ranges.some(overlaps) ||
          captionIds.has(segmentId)
        ) {
          protectedSpans.push({ start, end });
          continue;
        }
        available.push({
          segmentId,
          wordIndex,
          text: word.text,
          start,
          end,
          sourceClipId: clip.id,
          sourceStart: word.start,
          sourceEnd: word.end,
        });
      }
    }
  }
  return available.sort((a, b) => a.start - b.start);
}

/** Validate every selected token against the current project before making one
 * change. Duplicated/overlapping selections remove their union, never the gaps. */
export function buildTranscriptCutPlan(
  project: EditProject,
  assets: Asset[],
  selections: TranscriptWordSelection[]
): TranscriptCutPlan {
  if (
    !Array.isArray(selections) ||
    !selections.length ||
    selections.length > 5000
  )
    throw new Error("Select between one and 5,000 measured words to cut.");
  const protectedSpans: SpeechSpan[] = [];
  const available = new Map(
    transcriptCutWords(project, assets, protectedSpans).map(word => [
      transcriptWordSelectionKey(word),
      word,
    ])
  );
  const words = new Map<string, TranscriptCutWord>();
  for (const selection of selections) {
    if (
      !selection ||
      typeof selection.segmentId !== "string" ||
      !Number.isSafeInteger(selection.wordIndex) ||
      selection.wordIndex < 0
    )
      throw new Error(
        "Choose valid measured words from the current transcript."
      );
    const key = transcriptWordSelectionKey(selection);
    const word = available.get(key);
    if (!word)
      throw new Error(
        "A selected word no longer has valid, audible source timing. Select it again from the current transcript."
      );
    words.set(key, word);
  }
  const intervals: TranscriptCutPlan["intervals"] = [];
  for (const word of [...words.values()].sort(
    (a, b) => a.start - b.start || a.end - b.end
  )) {
    const last = intervals.at(-1);
    if (last && word.start <= last.end) last.end = Math.max(last.end, word.end);
    else intervals.push({ start: word.start, end: word.end });
  }
  // Measured speech may overlap across words or speakers. A ripple cut affects
  // all tracks, so each unselected word must keep its measured range.
  let intervalIndex = 0;
  let adjacentSpeech = false;
  const spoken = [
    ...protectedSpans,
    ...[...available.values()].filter(
      word => !words.has(transcriptWordSelectionKey(word))
    ),
  ].sort((a, b) => a.start - b.start);
  for (const word of spoken) {
    while (
      intervalIndex < intervals.length &&
      intervals[intervalIndex].end <= word.start + EPSILON
    )
      intervalIndex++;
    const interval = intervals[intervalIndex];
    if (interval && interval.start < word.end - EPSILON)
      throw new Error("Select all overlapping words to cut them together.");
    const previous = intervals[intervalIndex - 1];
    if (
      (previous && word.start - previous.end < SPEECH_HANDLE) ||
      (interval && interval.start - word.end < SPEECH_HANDLE)
    )
      adjacentSpeech = true;
  }
  const earliest = intervals[0].start;
  const affected = project.clips.filter(
    clip => clip.start + clip.duration > earliest
  );
  if (affected.some(clip => clip.locked))
    throw new Error(
      "Unlock clips after the first selected word before closing the gaps."
    );
  assertNoShotTransition(
    project,
    affected.map(clip => clip.id)
  );
  return {
    words: [...words.values()],
    intervals,
    adjacentSpeech,
    wordCount: words.size,
    removedDuration: intervals.reduce(
      (sum, interval) => sum + interval.end - interval.start,
      0
    ),
  };
}

/** Real footage/audio cuts, using the same engine as timeline ripple delete.
 * The caller saves this result as one revision; restoration is that revision's
 * normal undo, not a separate collection of imaginary deleted tokens. */
export function cutTranscriptWords(
  project: EditProject,
  assets: Asset[],
  selections: TranscriptWordSelection[]
): EditProject {
  const plan = buildTranscriptCutPlan(project, assets, selections);
  const cut = [...plan.intervals]
    .reverse()
    .reduce(
      (current, interval) =>
        rippleRemove(current, interval.start, interval.end),
      project
    );
  // Keep measured word spans inside their remapped cue and source piece.
  const transcript = cut.transcript.map(segment => {
    // The source-clock projection can introduce tiny floating-point changes in
    // untouched earlier cues. Preserve their exact measured clocks and evidence.
    const unchangedBefore = project.transcript.find(
      original =>
        original.id === segment.id &&
        original.end <= plan.intervals[0].start &&
        original.text === segment.text &&
        Math.abs(original.start - segment.start) < EPSILON &&
        Math.abs(original.end - segment.end) < EPSILON
    );
    const stable = unchangedBefore
      ? { ...unchangedBefore, sourceClipId: segment.sourceClipId }
      : segment;
    const bounded = mapTranscriptTime(stable, time => time, {
      start: stable.start,
      end: stable.end,
    });
    return {
      ...bounded,
      ...(bounded.words
        ? {
            words: bounded.words
              .map(word => ({
                ...word,
                start: Math.max(word.start, bounded.start),
                end: Math.min(word.end, bounded.end),
              }))
              .filter(word => word.end > word.start),
          }
        : {}),
    };
  });
  const next = { ...cut, transcript };
  const evidence = buildStoryBeatEvidence(next);
  return {
    ...next,
    storyBeats: next.storyBeats?.filter(beat =>
      storyBeatsAreCurrent([beat], evidence)
    ),
  };
}
