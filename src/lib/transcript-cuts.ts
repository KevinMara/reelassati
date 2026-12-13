import { captionOwner } from "@contracts/caption-ownership";
import { assertNoShotTransition } from "@contracts/adjacent-transition";
import { audioBaseVolume, audioMixAt } from "@contracts/audio-mix";
import { clipLaneNumber } from "@contracts/timeline-layers";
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
  /** Further audible pieces of this exact word after a visual-only split. */
  continuationClipIds?: string[];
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

export function continuesSpeechClip(left: TimelineClip, right: TimelineClip) {
  return (
    left.id !== right.id &&
    left.assetId === right.assetId &&
    left.track === right.track &&
    clipLaneNumber(left) === clipLaneNumber(right) &&
    (left.speed ?? 1) === (right.speed ?? 1) &&
    Math.abs(left.start + left.duration - right.start) <= EPSILON &&
    Math.abs(left.outPoint - right.inPoint) <= EPSILON
  );
}

type WordPiece = SpeechSpan & { clip: TimelineClip; word: TranscriptCutWord };

/** Reassemble a measured word only when its entire interval survived. Each
 * piece has already passed source, mixer, range and caption ownership checks. */
function joinWordPieces(pieces: WordPiece[], protectedSpans: SpeechSpan[]) {
  const groups = new Map<string, WordPiece[]>();
  for (const piece of pieces) {
    const { clip, word } = piece;
    const key = JSON.stringify([clip.assetId, clip.track, clipLaneNumber(clip), word.text]);
    const group = groups.get(key) ?? [];
    group.push(piece);
    groups.set(key, group);
  }
  const complete: TranscriptCutWord[] = [];
  for (const group of groups.values()) {
    group.sort((a, b) => a.start - b.start);
    let first = 0;
    for (let i = 1; i <= group.length; i++) {
      const last = group[i - 1], next = group[i], head = group[first];
      if (
        next && continuesSpeechClip(last.clip, next.clip) &&
        Math.abs(last.end - next.start) <= EPSILON &&
        Math.abs(head.word.start - next.word.start) <= EPSILON &&
        Math.abs(head.word.end - next.word.end) <= EPSILON
      ) continue;
      if (
        i - first > 1 &&
        Math.abs(head.start - head.word.start) <= EPSILON &&
        Math.abs(last.end - head.word.end) <= EPSILON
      ) {
        complete.push({
          ...head.word,
          start: head.start,
          end: last.end,
          continuationClipIds: group.slice(first + 1, i).map(p => p.clip.id),
        });
      } else {
        for (let j = first; j < i; j++) {
          const { start, end } = group[j];
          protectedSpans.push({ start, end });
        }
      }
      first = i;
    }
  }
  return complete;
}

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
  const captionPieces: WordPiece[] = [];
  const captions: TranscriptCutWord[] = project.transcript.flatMap(segment => {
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
      // projectSplitCaptions keeps the full measured word in each clipped cue.
      // A single overhanging copy is insufficient to establish the other side.
      if (word.start < owner.start - EPSILON || word.end > owner.start + owner.duration + EPSILON) {
        const start = Math.max(owner.start, word.start);
        const end = Math.min(owner.start + owner.duration, word.end);
        const speed = owner.speed ?? 1;
        if (
          end > start + EPSILON &&
          start >= segment.start - EPSILON && end <= segment.end + EPSILON &&
          intervalIsAudible(project, audibleOwner, start, end)
        ) captionPieces.push({
          clip: owner, start, end,
          word: {
            ...word, wordIndex, segmentId: segment.id, sourceClipId: owner.id,
            sourceStart: owner.inPoint + (word.start - owner.start) * speed,
            sourceEnd: owner.inPoint + (word.end - owner.start) * speed,
          },
        });
        return [];
      }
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
  if (captionPieces.length) {
    captions.push(...joinWordPieces(captionPieces, protectedSpans));
    captions.sort((a, b) => a.start - b.start);
  }
  if (!project.sourceSpeech?.length) return captions;

  // Source speech belongs to a recording, whereas a cut belongs to one
  // occurrence of it. These selection IDs never become captions or revisions.
  const available: TranscriptCutWord[] = [...captions];
  const sourcePieces: WordPiece[] = [];
  const captionIds = new Set(project.transcript.map(row => row.id));
  for (const clip of effective.values()) {
    if (duplicateClipIds.has(clip.id) || !validSourceClip(clip, assets))
      continue;
    const source = project.sourceSpeech.find(s => s.assetId === clip.assetId);
    if (!source) continue;
    const speed = clip.speed ?? 1;
    // An unretimed piece with identical clocks should reproduce the saved
    // measurements bit for bit, including words far beyond the split.
    const timelineTime = speed === 1 && clip.start === clip.inPoint
      ? (time: number) => time
      : (time: number) => clip.start + (time - clip.inPoint) / speed;
    const projectEnd = Math.min(project.duration, clip.start + clip.duration);
    const ranges = authored.get(clip.id) ?? [];
    const existing = captions.filter(w =>
      w.sourceClipId === clip.id || w.continuationClipIds?.includes(clip.id)
    );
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
        const from = timelineTime(word.start);
        const to = timelineTime(word.end);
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
                (w.continuationClipIds && Math.abs(w.start - from) < EPSILON &&
                  Math.abs(w.end - to) < EPSILON) ||
                spokenText(w.text) === spokenText(word.text))
          )
        )
          continue;
        if (ranges.some(overlaps) || captionIds.has(segmentId)) {
          protectedSpans.push({ start, end });
          continue;
        }
        const measuredWord = {
          segmentId,
          wordIndex,
          text: word.text,
          start,
          end,
          sourceClipId: clip.id,
          sourceStart: word.start,
          sourceEnd: word.end,
        };
        if (from < start - EPSILON || to > end + EPSILON) {
          sourcePieces.push({ clip, start, end, word: { ...measuredWord, start: from, end: to } });
        } else available.push(measuredWord);
      }
    }
  }
  return [...available, ...joinWordPieces(sourcePieces, protectedSpans)].sort((a, b) => a.start - b.start);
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
  // Keep full clocks shared by the remaining pieces of one word. Clamping
  // both copies after an unrelated ripple would turn them into two words.
  const crossing = cut.transcript.some(row => row.words?.some(word =>
    word.start < row.start - EPSILON || word.end > row.end + EPSILON
  )) ? getTranscriptCutWords({ ...cut, sourceSpeech: [] }, assets)
    .filter(word => word.continuationClipIds) : [];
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
              .map(word => {
                if (crossing.some(other =>
                  other.text === word.text &&
                  Math.abs(other.start - word.start) <= EPSILON &&
                  Math.abs(other.end - word.end) <= EPSILON &&
                  (other.sourceClipId === bounded.sourceClipId ||
                    (bounded.sourceClipId && other.continuationClipIds?.includes(bounded.sourceClipId)))
                )) return word;
                return {
                  ...word,
                  start: Math.max(word.start, bounded.start),
                  end: Math.min(word.end, bounded.end),
                };
              })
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
