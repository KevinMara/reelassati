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
  lines: TranscriptSegment[];
  checked: boolean;
}

// Reuse the word cutter's source, clip, mixer and timing checks without
// starting recognition or borrowing another project's display transcript.
export function speechCaptionDraft(
  project: EditProject,
  workspace: Sources
): SpeechCaptionDraft | undefined {
  if (
    project.transcript.length ||
    project.clips.some(c => c.track === "captions") ||
    !project.sourceSpeech?.length
  )
    return;
  const reports = reportSpeechRows(workspace.analyzerReports);
  const sourceSpeech = project.sourceSpeech.filter(
    row =>
      project.sourceSpeech!.filter(r => r.assetId === row.assetId).length ===
        1 && savedSourceSpeech(project, row.assetId, workspace.projects, reports) === row
  );
  if (!sourceSpeech.length) return;
  const words = getTranscriptCutWords(
    { ...project, sourceSpeech },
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

/** Recheck the latest canonical workspace inside the history mutation. A
 * user's display corrections never attest to the recognized source words. */
export function applySpeechCaptions(
  project: EditProject,
  workspace: Sources,
  draft: SpeechCaptionDraft,
  makeId: () => string
): EditProject | undefined {
  if (
    !draft.checked ||
    speechCaptionStatus(
      project,
      speechCaptionDraft(project, workspace),
      draft
    ) !== "ready"
  )
    return;
  return {
    ...project,
    transcriptProvenance: undefined,
    transcript: draft.lines.map(row => {
      const words = normalizeTranscriptWords(row.text, row.words);
      return {
        ...row,
        id: makeId(),
        text: row.text.trim(),
        words: words?.every(w => w.start >= row.start && w.end <= row.end)
          ? words
          : undefined,
      };
    }),
  };
}
