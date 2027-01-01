import { parseLocalTranscriptSegments } from "./local-transcript";
import {
  LOCAL_SILENCE_CHECK,
  LOCAL_MULTILINGUAL,
  LOCAL_SPEECH_MODEL,
  LOCAL_PAUSE_RECOGNITION,
  LOCAL_WINDOW_RECOGNITION,
  LOCAL_WORD_RECOGNITION,
} from "./local-speech-model";
import type { SourceSpeech } from "./source-speech";
import type { Asset, EditProject } from "./workspace";

// Language tokens in the pinned Whisper generation config. Keep the stamp
// separate from signed provenance and never pass through extra properties.
const whisperLanguages = new Set(
  "af am ar as az ba be bg bn bo br bs ca cs cy da de el en es et eu fa fi fo fr gl gu ha haw he hi hr ht hu hy id is it ja jw ka kk km kn ko la lb ln lo lt lv mg mi mk ml mn mr ms mt my ne nl nn no oc pa pl ps pt ro ru sa sd si sk sl sn so sq sr su sv sw ta te tg th tk tl tr tt uk ur uz vi yi yo zh".split(" ")
);

export function sourceRecognitionStamp(
  source: Pick<SourceSpeech, "localRecognition" | "provenance" | "range">
): Pick<SourceSpeech, "localRecognition"> {
  const { localRecognition: stamp, provenance } = source;
  if (
    !stamp || Array.isArray(stamp) || source.range !== undefined ||
    provenance?.operation !== "transcription" ||
    provenance.provider !== "Local browser" ||
    provenance.origin !== "ai-assisted" ||
    provenance.model !== LOCAL_SPEECH_MODEL.id ||
    typeof provenance.recordId !== "string" || !provenance.recordId.trim()
  ) return {};
  const { language, revision } = stamp;
  if (language === LOCAL_MULTILINGUAL.language &&
      (revision === LOCAL_MULTILINGUAL.revision || revision === "speech-passages-v1"))
    return {localRecognition: { language, revision }};
  if (!whisperLanguages.has(language)) return {};
  const known = language === "it"
    ? ["italian-range-v1", "italian-range-v2", "italian-speech-v3", "italian-speech-v4", "italian-speech-v5", "italian-counts-v1"].includes(revision)
    : revision === LOCAL_WORD_RECOGNITION.revision ||
      (language === "en" && (revision === LOCAL_PAUSE_RECOGNITION ||
        revision === LOCAL_WINDOW_RECOGNITION.revision ||
        revision === LOCAL_WINDOW_RECOGNITION.joined ||
        revision === LOCAL_WINDOW_RECOGNITION.recovered ||
        revision === LOCAL_WINDOW_RECOGNITION.previous));
  return known ? { localRecognition: { language, revision } } : {};
}

/** Retain a caution on a bounded copy without transferring the original's
 * signed identity. A reviewed take or explicit subtitle file stands on its own. */
export function needsMultilingualReview(source: SourceSpeech | undefined) {
  if (!source) return false;
  const p = source.provenance;
  if (!p) return source.multilingualReview === true;
  return p.marking?.status === "verified" &&
    (!p.humanReview || p.humanReview.status === "not-reviewed") &&
    sourceRecognitionStamp(source).localRecognition?.language === "mul";
}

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
    source.range !== undefined ||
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
    return {
      assetId,
      segments,
      provenance: source.provenance,
      ...sourceRecognitionStamp(source),
    };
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
