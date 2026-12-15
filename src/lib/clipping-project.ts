import { projectFromEditBlueprint } from "@contracts/edit-template-blueprint";
import { freshShortCaptionLayout } from "./short-caption-layout";
import { preferredRecordingSpeech, type SourceSpeech } from "@contracts/source-speech";
import { mapTranscriptTime } from "@contracts/transcript-timing";
import type {
  Asset,
  EditProject,
  TimelineClip,
  TranscriptSegment,
  WorkspaceDocument,
} from "@contracts/workspace";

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
  const id = custom.provenance?.recordId?.trim();
  const copies = id ? sources.filter(s => s.provenance?.recordId?.trim() === id) : [];
  // An explicit choice can be refused, never auto-replaced by another take.
  return preferredRecordingSpeech(assetId, [custom, ...copies]) === custom
    ? custom
    : undefined;
}

interface ClippingProjectInput {
  asset: Asset;
  start: number;
  end: number;
  title: string;
  sourceSpeech?: SourceSpeech;
  keepFullSourceSpeech?: boolean;
  projectId?: string;
}

/** Source speech stays on the asset clock. Only editable captions move to the short clock. */
export function shortCaptions(
  source: SourceSpeech,
  clip: TimelineClip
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
    const caption = mapTranscriptTime(segment, time => time - clip.inPoint, {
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

export function createClippingProject({
  asset,
  start,
  end,
  title,
  sourceSpeech,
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

  const duration = end - start;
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
  const recording =
    speech &&
    (keepFullSourceSpeech
      ? speech
      : {
          assetId: asset.id,
          range: { start, end },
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
      transcript: speech ? shortCaptions(speech, clip) : [],
    },
    projectId,
    title.trim() || asset.name
  );
  const now = new Date().toISOString();
  return {
    ...project,
    ...freshShortCaptionLayout(project, asset),
    platform: "tiktok",
    createdAt: now,
    updatedAt: now,
    activeAssetId: asset.id,
    ...(recording && { sourceSpeech: [structuredClone(recording)] }),
  };
}
