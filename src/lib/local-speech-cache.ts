import {
  LOCAL_SPEECH_MODEL,
  LOCAL_WORD_RECOGNITION,
} from "@contracts/local-speech-model";
import { savedSourceSpeech, type SourceSpeech } from "@contracts/source-speech";
import type { Asset, EditProject } from "@contracts/workspace";

/** Source or decoder unavailable before registration. Abort, ownership,
 * registration and workspace errors must still reach the caller. */
export class LocalSpeechUnavailable extends Error {}

function priorLocalPass(row: SourceSpeech) {
  const p = row.provenance;
  return (
    p?.provider === "Local browser" &&
    p.model === LOCAL_SPEECH_MODEL.id &&
    p.operation === "transcription" &&
    p.origin === "ai-assisted" &&
    (!p.humanReview || p.humanReview.status === "not-reviewed") &&
    row.localRecognition?.revision !== LOCAL_WORD_RECOGNITION.revision
  );
}

/** Only recheck a borrowed first pass. Saved timelines own their words.
 * The application can have many projects with the same asset. Prefer a
 * current result even when a project with an older one was opened later. */
export function sourceSpeechCache(
  project: EditProject,
  asset: Asset,
  projects: readonly EditProject[] = []
) {
  const saved = savedSourceSpeech(project, asset.id, projects);
  if (
    !saved ||
    project.sourceSpeech?.includes(saved) ||
    !priorLocalPass(saved) ||
    project.transcript.length ||
    asset.status !== "ready" ||
    !asset.duration ||
    asset.duration <= 0 ||
    asset.duration > LOCAL_WORD_RECOGNITION.maxSeconds
  )
    return { saved, refresh: false };

  const current = savedSourceSpeech(
    project,
    asset.id,
    projects.filter(item =>
      item.sourceSpeech?.some(
        row =>
          row.assetId === asset.id &&
          !row.range &&
          row.localRecognition?.revision === LOCAL_WORD_RECOGNITION.revision
      )
    )
  );
  if (current) return { saved: current, refresh: false };

  // Early recordings have no detected-language field. Only a complete
  // word-timed transcript with a potential interior split merits a retry.
  const language = saved.localRecognition?.language;
  if (
    (language && !/^(en|english)$/i.test(language)) ||
    saved.segments.some(
      s =>
        !s.words?.length ||
        s.words.map(w => w.text).join(" ") !== s.text ||
        (!language && /\p{L}/u.test(s.text.replace(/[a-z]/gi, "")))
    )
  )
    return { saved, refresh: false };
  const words = saved.segments.flatMap(s => s.words!);
  const refresh = words
    .slice(2, -2)
    .some(w => /^[a-z]{4,}[,.!?;:]?$/.test(w.text));
  return { saved, refresh };
}

export async function refreshBorrowedSpeech<
  T extends Pick<SourceSpeech, "segments" | "localRecognition">,
>(recognize: () => Promise<T>) {
  try {
    const fresh = await recognize();
    if (
      fresh.segments.length &&
      fresh.localRecognition?.revision === LOCAL_WORD_RECOGNITION.revision &&
      /^(en|english)$/i.test(fresh.localRecognition.language)
    )
      return fresh;
  } catch (error) {
    if (!(error instanceof LocalSpeechUnavailable)) throw error;
  }
}
