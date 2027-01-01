import type {
  EditProject,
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
function recordingLines(project: EditProject, workspace: Sources) {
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
      owners.get(word.sourceClipId)?.locked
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

/** A long measured interval can include a pause or the previous syllable.
 * Offer the surrounding audio, without judging spelling or changing timing. */
export function captionListeningContext(
  project: EditProject,
  lines: readonly TranscriptSegment[],
  workspace: Sources
) {
  const result = new Map<TranscriptSegment, {
    text: string; seconds: number; start: number; end: number;
  }>();
  if (!lines.length || project.transcriptProvenance) return result;
  const source = recordingLines(project, workspace);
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
    const original = byStart.get(line.start);
    if (!median || !original?.words || original.sourceClipId !== clip.id ||
        line.text !== original.text || line.end !== original.end ||
        line.words?.length !== original.words.length ||
        line.words.some((w, i) => w.text !== original.words![i].text ||
          w.start !== original.words![i].start || w.end !== original.words![i].end))
      continue;
    for (const word of line.words) {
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
