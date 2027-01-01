import { projectFromEditBlueprint } from "@contracts/edit-template-blueprint";
import { needsMultilingualReview, sourceRecognitionStamp } from "@contracts/analyzer-speech";
import { freshShortCaptionLayout } from "./short-caption-layout";
import { preferredRecordingSpeech, usableSubtitleImport, type SourceSpeech } from "@contracts/source-speech";
import { mapTranscriptTime } from "@contracts/transcript-timing";
import {
  normalizeReview,
  normalizeSourceObservations,
  reconcileSourceCaptions,
  sourceReviewFacts,
  type SourceReview,
} from "@contracts/source-review";
import type {
  Asset,
  EditProject,
  TimelineClip,
  TranscriptSegment,
  WorkspaceDocument,
} from "@contracts/workspace";

export { needsMultilingualReview };

/** Selection belongs to this editor session. Never silently switch out
 * imported subtitles. A rejected machine receipt also excludes older copies. */
export function clippingSpeech(
  workspace: Pick<WorkspaceDocument, "projects" | "analyzerReports">,
  assetId: string,
  custom?: SourceSpeech
) {
  const sources = [
    ...workspace.projects.flatMap(p => p.sourceSpeech ?? []),
    ...(workspace.analyzerReports ?? []).flatMap(report =>
      report.sourceSpeech && report.assetId === assetId ? [report.sourceSpeech] : []
    ),
  ];
  if (!custom) return preferredRecordingSpeech(assetId, sources);
  if (custom.assetId === assetId && usableSubtitleImport(custom)) return custom;
  const id = custom.provenance?.recordId?.trim();
  const copies = id ? sources.filter(s => s.provenance?.recordId?.trim() === id) : [];
  // An explicit choice can be refused, never auto-replaced by another take.
  return preferredRecordingSpeech(assetId, [custom, ...copies]) === custom
    ? custom
    : undefined;
}

/** Reuse only source facts for the same recording. A speech transcript can
 * guide cutting even when the picture already contains the subtitles. */
export function clippingCaptionReview(
  workspace: Pick<WorkspaceDocument, "projects" | "analyzerReports">,
  asset: Asset,
  speech?: SourceSpeech,
  custom?: SourceSpeech
): SourceReview | undefined {
  if (!asset.duration || !speech || speech.assetId !== asset.id ||
      (custom && !custom.provenance)) return; // Explicit SRT/VTT wins.
  const duration = asset.duration;
  const matches = (n: number) => Math.abs(n - duration) <= .001;
  const linked = workspace.projects.flatMap(p => p.sourceReviews ?? [])
    .filter(r => r.assetId === asset.id && (!r.visualProtection?.sourceDuration ||
      matches(r.visualProtection.sourceDuration)));
  const reports = (workspace.analyzerReports ?? []).flatMap(report => {
    const r = report.result?.review;
    if (!r || report.assetId !== asset.id || !matches(report.duration) ||
        (r.visualProtection?.sourceDuration && !matches(r.visualProtection.sourceDuration))) return [];
    return [{
      assetId: asset.id, reviewedAt: report.createdAt, summary: "", moments: [],
      ...normalizeReview(r, duration),
      observations: normalizeSourceObservations(report.result.insights, duration),
    }];
  });
  const recent = [...linked, ...reports]
    .filter(r => r.captions === "present" || r.captions === "absent")
    .sort((a,b) => b.reviewedAt.localeCompare(a.reviewedAt))[0];
  if (recent?.captions !== "present") return;
  const review = reconcileSourceCaptions(sourceReviewFacts(recent), speech);
  if (review.captions === "present") return review;
}

/** When the review has timed text evidence, don't extend it to an
 * unrelated passage of speech elsewhere in the recording. */
export function protectedShortReview(
  review: SourceReview | undefined, speech: SourceSpeech | undefined,
  start: number, end: number
) {
  if (!review || !speech || speech.assetId !== review.assetId || review.captions !== "present") return;
  const text = review.visualProtection?.regions.filter(r => r.kind === "text" && r.confidence > 0);
  if (speech.segments.some(s => s.start < end && s.end > start &&
      (!text?.length || text.some(t => t.start < Math.min(end,s.end) && t.end > Math.max(start,s.start)))))
    return review;
}

interface ClippingProjectInput {
  asset: Asset;
  start: number;
  end: number;
  title: string;
  sourceSpeech?: SourceSpeech;
  captionReview?: SourceReview;
  importedSubtitles?: boolean;
  keepFullSourceSpeech?: boolean;
  projectId?: string;
  platform?: EditProject["platform"];
}

// Subtract exact subtitle timestamps on their own clock. A floating-point
// remainder can put the displayed endpoint just outside the picture, or
// inside its last caption. Keep higher precision source times as supplied.
export function shortOffset(time: number, origin: number) {
  const end = Math.round(time * 1000), start = Math.round(origin * 1000);
  return Number.isSafeInteger(end) && Number.isSafeInteger(start) &&
    end / 1000 === time && start / 1000 === origin
    ? (end - start) / 1000
    : time - origin;
}

/** Source speech stays on the asset clock. Only editable captions move to the short clock. */
export function shortCaptions(
  source: SourceSpeech,
  clip: Pick<TimelineClip, "id" | "inPoint" | "outPoint" | "duration">
): TranscriptSegment[] {
  return source.segments.flatMap(segment => {
    if (
      !Number.isFinite(segment.start) ||
      !Number.isFinite(segment.end) ||
      segment.end <= clip.inPoint ||
      segment.start >= clip.outPoint ||
      segment.start >= segment.end
    )
      return [];
    const caption = mapTranscriptTime(segment, time => shortOffset(time, clip.inPoint), {
      start: 0,
      end: clip.duration,
    });
    if (!caption.text.trim() || caption.end <= caption.start) return [];
    // A partial segment without measured words cannot identify which text survives the cut.
    if (
      !caption.words &&
      (segment.start < clip.inPoint || segment.end > clip.outPoint)
    )
      return [];
    return [
      {
        ...caption,
        sourceClipId: clip.id,
        ...(caption.words && {
          words: caption.words
            .map(word => ({
              ...word,
              start: Math.max(caption.start, word.start),
              end: Math.min(caption.end, word.end),
            }))
            .filter(word => word.end > word.start),
        }),
      },
    ];
  });
}

// The local decoder can strand a sentence's last word after a seven-word
// row. On a fresh static caption, use the free display time before the next
// cue. Neither the source recording nor the editable word clocks move.
function holdShortEnding(lines: TranscriptSegment[], source: SourceSpeech, clip: TimelineClip) {
  const record = source.provenance;
  if (record?.marking?.status !== "verified" ||
      (record.humanReview && record.humanReview.status !== "not-reviewed") ||
      source.parentSpeechRecordId || source.multilingualReview ||
      sourceRecognitionStamp(source).localRecognition?.language !== "en") return lines;
  return lines.map((cue, i) => {
    const lead = lines[i - 1], next = lines[i + 1], word = cue.words?.[0];
    const end = cue.start + 0.75;
    if (!lead || !next || !word || cue.words?.length !== 1 ||
        lead.words?.length !== 7 || lead.end !== cue.start || lead.speaker !== cue.speaker ||
        /[.!?]$/.test(lead.text) || !/^[A-Za-z]{4,16}[.!?]$/.test(cue.text) ||
        word.text !== cue.text || word.start !== cue.start || word.end !== cue.end ||
        cue.end - cue.start >= 0.35 || end > next.start) return cue;
    const original = source.segments.find(s => s.id === cue.id);
    if (!original || original.text !== cue.text || original.start < clip.inPoint ||
        original.end > clip.outPoint || original.words?.length !== 1) return cue;
    return { ...cue, end };
  });
}

export function createClippingProject({
  asset,
  start,
  end,
  title,
  sourceSpeech,
  captionReview,
  importedSubtitles = false,
  platform = "tiktok",
  keepFullSourceSpeech = true,
  projectId = `project-${crypto.randomUUID()}`,
}: ClippingProjectInput): EditProject {
  if (
    asset.status !== "ready" ||
    !(
      asset.kind === "video" ||
      (asset.kind === "export" && asset.contentType.startsWith("video/"))
    ) ||
    !asset.duration ||
    !Number.isFinite(asset.duration) ||
    !Number.isFinite(start) ||
    !Number.isFinite(end) ||
    start < 0 ||
    end <= start ||
    end > asset.duration
  )
    throw new RangeError("Choose times within the source video.");

  const duration = shortOffset(end, start);
  const clip: TimelineClip = {
    id: `clip-${projectId}`,
    assetId: asset.id,
    label: asset.name,
    track: "video",
    lane: 1,
    start: 0,
    inPoint: start,
    outPoint: end,
    duration,
    fit: "contain",
    locked: false,
    muted: false,
    speed: 1,
    volume: 1,
    color: "#6F5AD8",
  };
  const speech = sourceSpeech?.assetId === asset.id ? sourceSpeech : undefined;
  const burned = protectedShortReview(captionReview, speech, start, end);
  const recording =
    speech &&
    (keepFullSourceSpeech
      ? speech
      : {
          assetId: asset.id,
          range: { start, end },
          ...(needsMultilingualReview(speech) && { multilingualReview: true as const }),
          ...(speech.provenance?.recordId?.trim() && {
            parentSpeechRecordId: speech.provenance.recordId.trim(),
          }),
          segments: speech.segments.filter(
            segment => segment.end > start && segment.start < end
          ),
        });
  const project = projectFromEditBlueprint(
    {
      version: 1,
      aspectRatio: "9:16",
      duration,
      clips: [clip],
      transcript: speech && !burned ? shortCaptions(speech, clip) : [],
    },
    projectId,
    title.trim() || asset.name
  );
  const layout = freshShortCaptionLayout(project, asset, importedSubtitles && !speech?.provenance);
  const now = new Date().toISOString();
  return {
    ...project,
    ...layout,
    transcript: layout && speech ? holdShortEnding(project.transcript, speech, clip) : project.transcript,
    platform,
    createdAt: now,
    updatedAt: now,
    activeAssetId: asset.id,
    ...(burned && { sourceReviews: [structuredClone(burned)] }),
    ...(recording && { sourceSpeech: [structuredClone(recording)] }),
  };
}
