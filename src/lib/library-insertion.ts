import type { Asset, EditProject, TimelineClip } from "@contracts/workspace";
import { LOCAL_SILENCE_CHECK, LOCAL_SPEECH_MODEL } from "@contracts/local-speech-model";
import { isAutonomousSpeechSource, type SourceSpeech } from "@contracts/source-speech";
import { refreshBorrowedSpeech, sourceSpeechCache } from "./local-speech-cache";
import { sharedCatalogClipDefaults } from "@contracts/shared-media-catalog";
import { allocateTimelineLane, type TimelineLane } from "./timeline-lanes";
import { contentDuration } from "./edit-timeline";
import {
  catalogEffectForAsset,
  catalogEffectClipDefaults,
} from "@contracts/editor-effect-catalog";

/** Source-clock words belong to the added media. Applying timeline captions
 * remains a separate edit, so adding another item never replaces existing text. */
export async function speechForAddedMedia(
  asset: Asset,
  project: EditProject,
  projects: readonly EditProject[],
  recognize: () => Promise<Pick<SourceSpeech, "segments" | "provenance" | "localRecognition">>
): Promise<SourceSpeech | undefined> {
  if (
    !isAutonomousSpeechSource(asset) || catalogEffectForAsset(asset) ||
    !Number.isFinite(asset.duration) || asset.duration! <= 0 ||
    asset.duration! > LOCAL_SPEECH_MODEL.maxSeconds ||
    project.sourceSpeech?.some(record => record.assetId === asset.id)
  ) return;
  const { saved, refresh } = sourceSpeechCache(project, asset, projects);
  const cached = saved ??
    projects.flatMap(item => item.sourceSpeech ?? []).find(record =>
      record.assetId === asset.id && !record.segments.length &&
      record.provenance?.model === LOCAL_SILENCE_CHECK
    );
  if (cached && !refresh) return cached;
  const result = cached ? await refreshBorrowedSpeech(recognize, cached) : await recognize();
  if (!result) return cached;
  const { segments, provenance, localRecognition } = result;
  return { assetId: asset.id, segments, provenance, ...(localRecognition && { localRecognition }) };
}

/** Both direct insertion and drag/drop use the same measured source bounds. */
export function placeLibraryAsset(
  project: EditProject,
  asset: Asset,
  id: string,
  at = contentDuration(project.clips, 0),
  destination?: TimelineLane
): TimelineClip {
  if (asset.status !== "ready") throw new Error("This file is not ready yet.");
  const duration =
    asset.kind === "image" ? asset.duration || 3 : asset.duration;
  if (!duration || !Number.isFinite(duration) || duration <= 0)
    throw new Error(
      "Measure the file duration before adding it to the timeline."
    );
  if (!Number.isFinite(at) || at < 0)
    throw new Error("Choose a valid timeline position.");
  const track = asset.kind === "audio" ? "audio" : "video";
  const catalogDefaults = sharedCatalogClipDefaults(asset);
  const effect = catalogDefaults.track === "overlay" || (!asset.catalog && catalogEffectForAsset(asset));
  if (destination && destination.kind !== track)
    throw new Error("Choose a matching media track.");
  return {
    id,
    assetId: asset.id,
    track,
    lane: allocateTimelineLane(
      project.clips,
      track,
      at,
      duration,
      destination?.number ?? (effect ? 2 : 1)
    ),
    label: asset.name,
    start: at,
    duration,
    inPoint: 0,
    outPoint: duration,
    locked: false,
    muted: false,
    speed: 1,
    volume: 1,
    color: track === "audio" ? "#B45F7A" : "#6F5AD8",
    ...catalogEffectClipDefaults(asset),
    ...catalogDefaults,
  };
}
