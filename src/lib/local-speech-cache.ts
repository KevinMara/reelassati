import {
  LOCAL_SPEECH_MODEL,
  LOCAL_PAUSE_RECOGNITION,
  LOCAL_WINDOW_RECOGNITION,
  LOCAL_WORD_RECOGNITION,
} from "@contracts/local-speech-model";
import { savedSourceSpeech, sourceSpeechEligibility, type SourceSpeech } from "@contracts/source-speech";
import type { Asset, EditProject } from "@contracts/workspace";
import { isItalianSpeech, ITALIAN_RANGE } from "./local-speech-range";
import { sharedWordIndex } from "./local-speech-overlap";

/** Source or decoder unavailable before registration. Abort, ownership,
 * registration and workspace errors must still reach the caller. */
export class LocalSpeechUnavailable extends Error {
  readonly speechIssue?: "source" | "decode" | "worker" | "recognition" | "word-clock";

  constructor(
    message: string,
    options?: ErrorOptions,
    speechIssue?: LocalSpeechUnavailable["speechIssue"]
  ) {
    super(message, options);
    this.speechIssue = speechIssue;
  }
}

function priorLocalPass(row: SourceSpeech, revision: string) {
  const p = row.provenance;
  return (
    p?.provider === "Local browser" &&
    p.model === LOCAL_SPEECH_MODEL.id &&
    p.operation === "transcription" &&
    p.origin === "ai-assisted" &&
    (!p.humanReview || p.humanReview.status === "not-reviewed") &&
    row.localRecognition?.revision !== revision
  );
}

/** Before language stamps, a short Italian recording could be older than
 * either recognition pass. These shapes only justify checking the audio.
 * A replacement still requires Italian detection and current word timings. */
export function mayNeedItalianSpeech(row?: SourceSpeech) {
  const language = row?.localRecognition?.language;
  if (language) return isItalianSpeech(language);
  if (!row?.segments.length || row.segments.some(s => !s.words?.length)) return false;
  const text = row.segments.map(s => s.text).join(" ").toLowerCase();
  return (
    /\bun\s+[aeiou]\p{L}{2,}(?:ima|iva|osa)\b/u.test(text) ||
    /^non\s+(?:\p{L}+\s+){1,6}(?:chi|quale|quali|cosa|quanto|quanti)\s+\p{L}+e\s+a\s+\p{L}+/u.test(text) ||
    /\bda\s+\d+\s*[.,]\s*\d+\b/u.test(text)
  );
}

/** Only recheck a borrowed first pass. Saved timelines own their words.
 * The application can have many projects with the same asset. Prefer a
 * current result even when a project with an older one was opened later. */
export function sourceSpeechCache(
  project: EditProject,
  asset: Asset,
  projects: readonly EditProject[] = [],
  additional: readonly SourceSpeech[] = []
) {
  const saved = savedSourceSpeech(project, asset.id, projects, additional);
  const language = saved?.localRecognition?.language;
  const italian = mayNeedItalianSpeech(saved);
  const multiWindow = !!asset.duration && asset.duration > 30 && /^(en|english)$/i.test(language ?? "");
  const policy = italian ? ITALIAN_RANGE
    : multiWindow ? LOCAL_WINDOW_RECOGNITION : LOCAL_WORD_RECOGNITION;
  if (
    !saved ||
    project.sourceSpeech?.includes(saved) ||
    saved.localRecognition?.revision === LOCAL_PAUSE_RECOGNITION ||
    (italian && (saved.localRecognition?.revision === ITALIAN_RANGE.previous ||
      saved.localRecognition?.revision === ITALIAN_RANGE.observed)) ||
    (multiWindow && (saved.parentSpeechRecordId ||
      saved.localRecognition?.revision !== LOCAL_WORD_RECOGNITION.revision)) ||
    (language && !italian && !/^(en|english)$/i.test(language)) ||
    !priorLocalPass(saved, policy.revision) ||
    project.transcript.length ||
    asset.status !== "ready" ||
    !asset.duration ||
    asset.duration <= 0 ||
    asset.duration > policy.maxSeconds
  )
    return { saved, refresh: false };

  // Keep the rejection set from the full workspace before selecting only
  // current-version rows. A stale copy can share a rejected receipt.
  const eligible = sourceSpeechEligibility(project, asset.id, projects, additional);
  const current = savedSourceSpeech(
    project,
    asset.id,
    projects.map(item => ({
      ...item,
      sourceSpeech: item.sourceSpeech?.filter(row =>
        row.assetId === asset.id &&
        !row.range &&
        eligible(row) &&
        (row.localRecognition?.revision === policy.revision ||
          (!italian && row.localRecognition?.revision === LOCAL_PAUSE_RECOGNITION) ||
          (italian && (row.localRecognition?.revision === ITALIAN_RANGE.previous ||
            row.localRecognition?.revision === ITALIAN_RANGE.observed)) ||
          (multiWindow && (row.localRecognition?.revision === LOCAL_WINDOW_RECOGNITION.previous ||
            row.localRecognition?.revision === LOCAL_WINDOW_RECOGNITION.joined ||
            row.localRecognition?.revision === LOCAL_WINDOW_RECOGNITION.recovered))) &&
        (italian ? isItalianSpeech(row.localRecognition.language) : /^(en|english)$/i.test(row.localRecognition.language))
      ),
    }))
  );
  if (current) return { saved: current, refresh: false };
  // A new edit may borrow an obsolete local Italian pass even after a
  // recognition upgrade. Re-read the audio once, only for this new edit.
  // Leave the donor and all manually reviewed or project-owned words alone.
  if (italian) return { saved, refresh: true };

  // Early recordings have no detected-language field. Only a complete
  // word-timed transcript with a potential interior split merits a retry.
  if (
    saved.segments.some(
      s =>
        !s.words?.length ||
        s.words.map(w => w.text).join(" ") !== s.text ||
        (!language && /\p{L}/u.test(s.text.replace(/[a-z]/gi, "")))
    )
  )
    return { saved, refresh: false };
  const words = saved.segments.flatMap(s => s.words!);
  if (multiWindow) return { saved, refresh: sharedWordIndex(words, asset.duration) !== undefined };
  const refresh = words
    .slice(2, -2)
    .some(w => /^[a-z]{4,}[,.!?;:]?$/.test(w.text));
  return { saved, refresh };
}

export async function refreshBorrowedSpeech<
  T extends Pick<SourceSpeech, "segments" | "localRecognition">,
>(recognize: () => Promise<T>, previous?: SourceSpeech) {
  try {
    const fresh = await recognize();
    const stamp = fresh.localRecognition;
    if (!stamp || !fresh.segments.some(s =>
      s.text.trim() && Number.isFinite(s.start) && Number.isFinite(s.end) &&
      s.start >= 0 && s.end > s.start
    )) return;
    if (mayNeedItalianSpeech(previous)) {
      if ((stamp.revision === ITALIAN_RANGE.revision || stamp.revision === ITALIAN_RANGE.observed) &&
          isItalianSpeech(stamp.language))
        return fresh;
    } else if ((stamp.revision === LOCAL_PAUSE_RECOGNITION ||
                stamp.revision === LOCAL_WORD_RECOGNITION.revision ||
                stamp.revision === LOCAL_WINDOW_RECOGNITION.revision ||
                stamp.revision === LOCAL_WINDOW_RECOGNITION.joined ||
                stamp.revision === LOCAL_WINDOW_RECOGNITION.previous ||
                stamp.revision === LOCAL_WINDOW_RECOGNITION.recovered) &&
               /^(en|english)$/i.test(stamp.language)) {
      return fresh;
    }
  } catch (error) {
    if (!(error instanceof LocalSpeechUnavailable)) throw error;
  }
}
