import type {
  EditProject,
  TimelineClip,
  TranscriptSegment,
  WorkspaceDocument,
} from "@contracts/workspace";
import { automaticCaptionProtection } from "@contracts/automatic-caption-protection";
import { reportSpeechRows, savedSourceSpeech, withBoundedReview } from "@contracts/source-speech";
import { needsMultilingualReview } from "@contracts/analyzer-speech";
import { normalizeTranscriptWords } from "@contracts/transcript-timing";
import { getTranscriptCutWords } from "./transcript-cuts";
import { fitCaptionArea } from "./speech-caption-area";

type Sources = Pick<WorkspaceDocument, "assets" | "projects" | "analyzerReports">;

/** Include only lines still linked to the recorded words. A copied warning
 * does not authorize or assess a person's replacement captions. */
export function captionsNeedListening(
  project: EditProject,
  lines: readonly TranscriptSegment[],
  workspace: Sources
) {
  if (!project.sourceSpeech?.length || !lines.length) return false;
  const reports = reportSpeechRows(workspace.analyzerReports);
  const owners = new Map(project.clips.map(c => [c.id, c.assetId]));
  return project.sourceSpeech.some(row => {
    if (!needsMultilingualReview(withBoundedReview(row, workspace.projects, reports))) return false;
    const recognized = new Set(row.segments.map(s => s.text.trim()));
    return lines.some(line => line.sourceClipId && owners.get(line.sourceClipId) === row.assetId &&
      recognized.has(line.text.trim()));
  });
}

export interface SpeechCaptionDraft {
  scope: string;
  multilingualReview?: true;
  belowPicture?: boolean;
  lines: TranscriptSegment[];
  checked: boolean;
}

// Project the recording alone. Never borrow another project's display text
// or treat the captions being compared as evidence for their own timing.
function recordingLines(project: EditProject, workspace: Sources, listenOnly = false) {
  if (!project.sourceSpeech?.length) return;
  const reports = reportSpeechRows(workspace.analyzerReports);
  const sourceSpeech = project.sourceSpeech.filter(
    row =>
      project.sourceSpeech!.filter(r => r.assetId === row.assetId).length ===
        1 && savedSourceSpeech(project, row.assetId, workspace.projects, reports) === row
  );
  if (!sourceSpeech.length) return;
  const words = getTranscriptCutWords(
    { ...project, sourceSpeech, transcript: [] },
    workspace.assets
  );
  const owners = new Map(project.clips.map(c => [c.id, c]));
  const lines: TranscriptSegment[] = [];
  let previous: (typeof words)[number] | undefined;
  for (const word of words) {
    // Don't assign a line spanning a visual split to only one of its pieces.
    if (
      word.continuationClipIds?.length ||
      (!listenOnly && owners.get(word.sourceClipId)?.locked)
    )
      continue;
    if (previous && word.start < previous.end) return; // competing voices
    const token = { text: word.text, start: word.start, end: word.end };
    if (
      previous?.segmentId === word.segmentId &&
      previous.wordIndex + 1 === word.wordIndex
    ) {
      const row = lines[lines.length - 1];
      row.words!.push(token);
      row.text += " " + token.text;
      row.end = token.end;
    } else {
      lines.push({
        id: "speech-draft-" + lines.length,
        sourceClipId: word.sourceClipId,
        text: token.text,
        start: token.start,
        end: token.end,
        words: [token],
      });
    }
    previous = word;
  }
  if (!lines.length) return;
  return { lines, sourceSpeech, owners, reports };
}

// Shorts subtract two exact subtitle clocks as integers. Projecting the
// recording subtracts seconds instead. Reproduce that second expression
// only for the same exact millisecond inputs, without rounding an edit.
function recordingTime(time: number, clip: TimelineClip) {
  if (clip.start || (clip.speed ?? 1) !== 1 || !clip.inPoint) return time;
  const offset = Math.round(time * 1000), origin = Math.round(clip.inPoint * 1000);
  return Number.isSafeInteger(offset + origin) &&
    offset / 1000 === time && origin / 1000 === clip.inPoint
    ? (offset + origin) / 1000 - clip.inPoint
    : time;
}

function measuredAt(time: number, measured: number, clip: TimelineClip) {
  return time === measured || recordingTime(time, clip) === measured;
}

function sameMeasuredLine(line: TranscriptSegment, original: TranscriptSegment, clip: TimelineClip) {
  return line.sourceClipId === original.sourceClipId && line.text === original.text &&
    measuredAt(line.start, original.start, clip) && measuredAt(line.end, original.end, clip) &&
    line.words && line.words.length === original.words?.length &&
    line.words.every((w, i) => w.text === original.words![i].text &&
      measuredAt(w.start, original.words![i].start, clip) && measuredAt(w.end, original.words![i].end, clip));
}

/** A long measured interval can include a pause or the previous syllable.
 * Offer the surrounding audio, without judging spelling or changing timing. */
export function captionListeningContext(
  project: EditProject,
  lines: readonly TranscriptSegment[],
  workspace: Sources,
  source = recordingLines(project, workspace)
) {
  const result = new Map<TranscriptSegment, {
    text: string; seconds: number; start: number; end: number;
  }>();
  if (!lines.length || project.transcriptProvenance) return result;
  if (!source) return result;
  const typical = new Map<string, number>();
  for (const row of source.sourceSpeech) {
    if (!needsMultilingualReview(withBoundedReview(row, workspace.projects, source.reports)) ||
        (!row.provenance && !(row.range && row.parentSpeechRecordId?.trim()))) continue;
    const durations = row.segments.flatMap(s =>
      (normalizeTranscriptWords(s.text, s.words) ?? [])
        .filter(w => /^\p{L}[\p{L}\p{M}]*[.,!?…;:]?$/u.test(w.text))
        .map(w => w.end - w.start)
    ).sort((a, b) => a - b);
    if (durations.length >= 8) typical.set(row.assetId, durations[Math.floor(durations.length / 2)]);
  }
  const byStart = new Map(source.lines.map(row => [row.start, row]));
  for (const line of lines) {
    const clip = line.sourceClipId ? source.owners.get(line.sourceClipId) : undefined;
    if (!clip?.assetId) continue;
    const median = typical.get(clip.assetId);
    const original = byStart.get(line.start) ?? byStart.get(recordingTime(line.start, clip));
    if (!median || !original?.words || !sameMeasuredLine(line, original, clip)) continue;
    for (const word of original.words) {
      if (word.text.length > 32 || !/^\p{L}[\p{L}\p{M}]*[.,!?…;:]?$/u.test(word.text)) continue;
      const seconds = word.end - word.start;
      const duration = seconds * (clip.speed ?? 1);
      // Prioritize possible names in scripts with case. Long outliers in
      // other scripts still qualify. Require corroboration by the local pace.
      const minimum = /^\p{Lu}\p{Ll}{3,}[.,!?…;:]?$/u.test(word.text) ? 1 : 1.5;
      if (duration + 1e-6 < Math.max(minimum, median * 3)) continue;
      result.set(line, {
        text: word.text, seconds,
        start: Math.max(clip.start, line.start - 2.5),
        end: Math.min(project.duration, clip.start + clip.duration, line.end + 0.65),
      });
      break;
    }
  }
  return result;
}

type LineListening = {
  start: number;
  end: number;
  context?: { text: string; seconds: number };
};

// An ordinary 350 ms preview can begin halfway through the preceding
// word, or stop just inside the next one. Use the actual timeline clocks.
// Include a short neighboring line where it fits, otherwise just finish
// the word. Never extend across a cut or chase a long held syllable.
function lineEdge(
  at: number, limit: number, before: boolean,
  rows: TranscriptSegment[], clipId: string, leadLimit = limit
) {
  let lo = 0, hi = rows.length;
  while (lo < hi) {
    const mid = Math.floor((lo + hi) / 2);
    if (rows[mid].end <= at) lo = mid + 1;
    else hi = mid;
  }
  const neighbor = rows[lo];
  if (!neighbor || neighbor.sourceClipId !== clipId || at <= neighbor.start) return at;
  const words = neighbor.words;
  if (!words) return at;
  const index = words.findIndex(w => w.start < at && at < w.end);
  const word = words[index];
  if (!word) return at;

  // A token's measured onset can be late. Prefer a nearby phrase break
  // on this recording, with a little room for a soft first consonant.
  if (before && leadLimit < limit) {
    for (let i = index; i >= 0 && words[i].start >= leadLimit; i--) {
      if (words[i].start < limit && words[i].end - words[i].start > .9) break;
      const previous = rows[lo - 1];
      const prior = i ? words[i - 1] : previous?.sourceClipId === clipId ? previous : undefined;
      if (!prior) break;
      if (words[i].start - prior.end >= .25)
        return Math.max(leadLimit, words[i].start - .08);
    }
  }

  const fits = (value: number) => before ? value >= limit : value <= limit;
  const outside = before ? "start" : "end";
  if (fits(neighbor[outside])) return neighbor[outside];
  // A long token can include a pause or the tail of the target word.
  // Never shorten the listening allowance to fit an uncertain neighbor.
  return fits(word[outside]) ? word[outside] : at;
}

/** A wording correction is not a new timing measurement. Offer playback
 * at the recorded occurrence without restoring its text or word marks. */
export function captionListeningRanges(
  project: EditProject,
  lines: readonly TranscriptSegment[],
  workspace: Sources,
  currentDraft?: SpeechCaptionDraft
) {
  const ranges = new Map<TranscriptSegment, LineListening>();
  if (!lines.length || project.transcriptProvenance?.humanReview?.status === "rejected") return ranges;
  const source = recordingLines(project, workspace, true);
  if (!source) return ranges;
  // A scoped draft retains its original line IDs through timing edits.
  // Persisted rows get fresh IDs, so require matching recorded endpoints.
  const draftRows = new Map(currentDraft?.lines.map(row => [row.id, row]));
  const hints = captionListeningContext(project, source.lines, workspace, source);
  const byStart = new Map(source.lines.map(row => [row.start, row]));
  const changedOwners = new Set<string>();
  const media = new Set<string>();
  const duplicates = new Set<string>();
  for (const asset of workspace.assets) {
    if (media.has(asset.id)) duplicates.add(asset.id);
    media.add(asset.id);
  }
  for (const revision of project.revisions ?? []) {
    for (const old of revision.clips) {
      if (source.owners.get(old.id)?.assetId !== old.assetId) changedOwners.add(old.id);
    }
  }
  const ordered = lines.filter(line => Number.isFinite(line.start) && Number.isFinite(line.end))
    .sort((a, b) => a.start - b.start);
  let latestEnd = 0;
  for (let i = 0; i < ordered.length; i++) {
    const line = ordered[i];
    const overlaps = latestEnd > line.start || ordered[i + 1]?.start < line.end;
    latestEnd = Math.max(latestEnd, line.end);
    const clip = line.sourceClipId ? source.owners.get(line.sourceClipId) : undefined;
    const draft = draftRows.get(line.id);
    if (overlaps || !clip?.assetId || duplicates.has(clip.assetId) || changedOwners.has(clip.id)) continue;
    const at = draft?.start ?? line.start;
    const original = byStart.get(at) ?? byStart.get(recordingTime(at, clip));
    if (!original || original.sourceClipId !== clip.id ||
        (currentDraft && (!draft || draft.sourceClipId !== clip.id)) ||
        !measuredAt(draft?.end ?? line.end, original.end, clip) ||
        line.start >= original.end || line.end <= original.start ||
        line.end <= line.start || !line.text.trim() || line.start < clip.start ||
        line.end > Math.min(project.duration, clip.start + clip.duration)) continue;
    // Keep the longer review window for this occurrence after a correction.
    // The label may only quote words still exactly present on screen.
    const review = measuredAt(line.start, original.start, clip) && measuredAt(line.end, original.end, clip)
      ? hints.get(original) : undefined;
    const context = review && sameMeasuredLine(line, original, clip) ? review : undefined;
    const start = review?.start ?? Math.max(clip.start, line.start - .35);
    const stop = Math.min(clip.start + clip.duration, project.duration);
    const end = review?.end ?? Math.min(stop, line.end + .35);
    ranges.set(line, {
      start: lineEdge(start, Math.max(clip.start, line.start - (review ? 2.5 : .9)),
        true, source.lines, clip.id, Math.max(clip.start, line.start - 2)),
      end: lineEdge(end, Math.min(stop, line.end + .9), false, source.lines, clip.id),
      ...(context && { context: { text: context.text, seconds: context.seconds } }),
    });
  }
  return ranges;
}

export function speechCaptionDraft(
  project: EditProject,
  workspace: Sources
): SpeechCaptionDraft | undefined {
  if (project.transcript.length || project.clips.some(c => c.track === "captions")) return;
  const projected = recordingLines(project, workspace);
  if (!projected) return;
  const { lines, owners, sourceSpeech, reports } = projected;
  const included = new Set(lines.map(line => owners.get(line.sourceClipId!)?.assetId));
  const multilingualReview = sourceSpeech.some(row =>
    included.has(row.assetId) &&
    needsMultilingualReview(withBoundedReview(row, workspace.projects, reports))
  );
  // A playhead move is harmless. A change to the recording, mix, picture
  // review or edit requires a fresh review even if the spelling stayed equal.
  return {
    scope: JSON.stringify([
      project.id,
      project.duration,
      project.frameRate,
      project.aspectRatio,
      project.captionStyle,
      project.captionAppearance,
      project.editStyleTemplate?.id,
      project.referenceStyleBrief,
      project.clips,
      project.trackSettings,
      project.sourceReviews,
      sourceSpeech,
      multilingualReview,
      lines,
    ]),
    ...(multilingualReview && { multilingualReview: true as const }),
    lines,
    checked: false,
  };
}

export function speechCaptionStatus(
  project: EditProject,
  current: SpeechCaptionDraft | undefined,
  draft: SpeechCaptionDraft
) {
  if (current?.scope !== draft.scope) return "stale";
  const owners = new Map(project.clips.map(clip => [clip.id, clip]));
  if (
    !draft.lines.length ||
    draft.lines.some((row, i, rows) => {
      const clip = row.sourceClipId && owners.get(row.sourceClipId);
      return (
        !clip ||
        !row.text.trim() ||
        !Number.isFinite(row.start) ||
        !Number.isFinite(row.end) ||
        row.start < clip.start ||
        row.end > Math.min(clip.start + clip.duration, project.duration) ||
        row.end <= row.start ||
        (i > 0 && rows[i - 1].end > row.start)
      );
    })
  )
    return "invalid";
  if (draft.lines.some(automaticCaptionProtection(project).overlaps))
    return "protected";
  return "ready";
}

/** A pending track is visible only in its matching editor. Never persist
 * a preview or treat the user's spelling as verified source words. */
export function previewSpeechCaptions(
  project: EditProject,
  current: SpeechCaptionDraft | undefined,
  draft: SpeechCaptionDraft
): EditProject | undefined {
  if (!current || speechCaptionStatus(project, current, draft) !== "ready") return;
  const originals = new Map(current.lines.map(row => [row.id, row]));
  const preview = {
    ...project,
    transcriptProvenance: undefined,
    transcript: draft.lines.map(row => {
      // Typing drops measured word positions as soon as the text no longer
      // matches. Recover them after an exact revert of the same source span.
      const source = originals.get(row.id);
      const restored = source && source.sourceClipId === row.sourceClipId &&
        source.start === row.start && source.end === row.end && source.text === row.text
        ? source.words : undefined;
      const words = normalizeTranscriptWords(row.text, row.words ?? restored);
      return {
        ...row,
        text: row.text.trim(),
        words: words?.every(w => w.start >= row.start && w.end <= row.end)
          ? words
          : undefined,
      };
    }),
  };
  return draft.belowPicture ? fitCaptionArea(preview) : preview;
}

/** Recheck the latest workspace inside the single history mutation, even
 * if the words and picture were already previewed and approved. */
export function applySpeechCaptions(
  project: EditProject,
  workspace: Sources,
  draft: SpeechCaptionDraft,
  makeId: () => string
): EditProject | undefined {
  if (!draft.checked) return;
  const preview = previewSpeechCaptions(project, speechCaptionDraft(project, workspace), draft);
  if (!preview) return;
  return {
    ...preview,
    transcript: preview.transcript.map(row => ({ ...row, id: makeId() })),
  };
}
