import { parseLocalTranscriptSegments } from "./local-transcript";
import { LOCAL_SILENCE_CHECK } from "./local-speech-model";
import type { SourceSpeech } from "./source-speech";
import type { Asset, EditProject } from "./workspace";

/** Only an all-channel measurement of the complete source establishes silence.
 * An empty recognition result can still contain music or other sound. */
export function isMeasuredSourceSilence(
  source: SourceSpeech | undefined,
  assetId: string,
  duration: number | undefined
): boolean {
  return (
    !!source &&
    source.range === undefined &&
    source.provenance?.model === LOCAL_SILENCE_CHECK &&
    source.provenance.humanReview?.status !== "rejected" &&
    typeof duration === "number" &&
    !!analyzerSourceSpeech(source, assetId, duration)
  );
}

export function analyzerSourceSpeech(
  source: SourceSpeech | undefined,
  assetId: string,
  duration: number
): SourceSpeech | undefined {
  if (
    !source ||
    source.assetId !== assetId ||
    source.provenance?.operation !== "transcription" ||
    source.provenance.provider !== "Local browser" ||
    typeof source.provenance.recordId !== "string" ||
    !source.provenance.recordId.trim() ||
    typeof source.provenance.model !== "string" ||
    !source.provenance.model.trim()
  )
    return;
  try {
    const segments = parseLocalTranscriptSegments(source.segments, duration);
    if (
      source.provenance.model === LOCAL_SILENCE_CHECK &&
      (source.provenance.origin !== "standard-edit" || segments.length)
    ) return;
    return { assetId, segments, provenance: source.provenance };
  } catch {
    return;
  }
}

export function findAnalyzerSourceSpeech(
  asset: Pick<Asset, "id" | "duration" | "status">,
  projects: readonly EditProject[],
  reportSpeech?: SourceSpeech
) {
  if (asset.status !== "ready" || !asset.duration) return;
  const attached = analyzerSourceSpeech(reportSpeech, asset.id, asset.duration);
  if (attached) return attached;
  for (const project of projects) {
    if (!project.clips.some(clip => clip.assetId === asset.id)) continue;
    for (const source of project.sourceSpeech ?? []) {
      const speech = analyzerSourceSpeech(source, asset.id, asset.duration);
      if (speech) return speech;
    }
  }
}
