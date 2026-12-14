import type { EditorialSpeechEvidence } from "./editorial-evidence";
import { LOCAL_SPEECH_MODEL } from "./local-speech-model";
import type { SourceSpeech } from "./source-speech";
import type { EditProject } from "./workspace";

/** Source-clock observation for planning a cue. Never a replacement transcript,
 * a cut point, or permission to remove any part of a recording. */
export interface SpeechRestart {
  assetId: string;
  recordId: string;
  segmentId: string;
  wordStart: number;
  wordEnd: number;
  onset: number;
}

export const MAX_SPEECH_RESTARTS = 12;

/** Only an unreviewed, full-source local recognition whose first word runs
 * unusually long from the exact end of the preceding phrase is a candidate. */
export function restartCandidates(source: SourceSpeech) {
  const { provenance: p, segments } = source;
  if (
    source.range ||
    !Array.isArray(segments) ||
    !p?.recordId ||
    p.operation !== "transcription" ||
    p.provider !== "Local browser" ||
    p.origin !== "ai-assisted" ||
    p.model !== LOCAL_SPEECH_MODEL.id ||
    (p.humanReview && p.humanReview.status !== "not-reviewed")
  )
    return [];
  return segments.flatMap((segment, i) => {
    const prior = segments[i - 1];
    const first = segment?.words?.[0],
      second = segment?.words?.[1];
    if (
      !first ||
      !second ||
      !prior ||
      !segment.id ||
      !Array.isArray(prior.words) ||
      prior.words?.at(-1)?.end !== prior.end ||
      prior.end !== first.start ||
      segment.start !== first.start ||
      first.end > second.start ||
      first.end - first.start < 0.7 ||
      first.end - first.start > 2.5 ||
      ![first.start, first.end, second.start].every(Number.isFinite)
    )
      return [];
    return [
      {
        assetId: source.assetId,
        recordId: p.recordId,
        segmentId: segment.id,
        wordStart: first.start,
        wordEnd: first.end,
      },
    ];
  });
}

export function measureSpeechRestarts(
  candidates: ReturnType<typeof restartCandidates>,
  wave: { peaks: Float32Array; duration: number }
) {
  const { peaks, duration } = wave;
  const step = duration / peaks.length;
  if (!Number.isFinite(step) || step < 0.005 || step > 0.025) return [];
  const result: SpeechRestart[] = [];
  for (const candidate of candidates) {
    const { wordStart, wordEnd } = candidate;
    if (wordStart < 0 || wordEnd > duration) continue;
    const start = Math.floor(wordStart / step);
    const end = Math.floor(wordEnd / step);
    // Conservative peak test on the original channels. Never skip a transient,
    // quiet consonant or bed to chase the next loud vowel.
    let first = start,
      veryQuiet = 0;
    while (first < end && peaks[first] >= 0 && peaks[first] <= 0.001) {
      if (peaks[first] <= 0.0001) veryQuiet++;
      first++;
    }
    const onset = Math.floor(first * step * 1000) / 1000;
    if (
      onset - wordStart < 0.5 ||
      wordEnd - onset < 0.14 ||
      veryQuiet * 2 < first - start
    )
      continue;
    const voiced = (a: number, b: number) =>
      peaks.subarray(Math.max(0, a), b).filter(p => p >= 0.024 && p <= 1)
        .length * step;
    if (
      !(peaks[first] >= 0.008) ||
      !(peaks[first + 1] >= 0.024) ||
      voiced(start - Math.ceil(0.3 / step), start) < 0.05 ||
      voiced(first, Math.min(end, first + Math.ceil(0.12 / step))) < 0.08
    )
      continue;
    result.push({ ...candidate, onset });
    if (result.length === MAX_SPEECH_RESTARTS) break;
  }
  return result;
}

/** Apply observations only to complete timeline occurrences, binding to the
 * registration and exact original word. Keep the signed evidence immutable. */
export function planningSpeech(
  project: EditProject,
  rows: EditorialSpeechEvidence[],
  raw: unknown
) {
  if (!Array.isArray(raw) || !raw.length || raw.length > MAX_SPEECH_RESTARTS)
    return rows;
  const candidates = (project.sourceSpeech ?? [])
    .flatMap(restartCandidates)
    .filter(c =>
      raw.some(h => h?.assetId === c.assetId && h?.segmentId === c.segmentId)
    );
  return rows.map(row => {
    if (row.partial || !row.words.length) return row;
    const clip = project.clips.find(c => c.id === row.clipId);
    const speed = clip?.speed ?? 1;
    const matches = candidates.filter(
      c =>
        c.assetId === row.assetId &&
        Math.abs(c.wordStart - row.sourceStart) < 1e-6 &&
        Math.abs(
          (c.wordEnd - c.wordStart) / speed - (row.words[0].end - row.start)
        ) < 1e-6
    );
    if (matches.length !== 1) return row;
    const candidate = matches[0];
    const hints = raw.filter(
      h =>
        h &&
        h.assetId === candidate.assetId &&
        h.recordId === candidate.recordId &&
        h.segmentId === candidate.segmentId &&
        h.wordStart === candidate.wordStart &&
        h.wordEnd === candidate.wordEnd
    );
    if (hints.length !== 1) return row;
    const onset: unknown = hints[0].onset;
    if (
      typeof onset !== "number" ||
      !Number.isFinite(onset) ||
      onset - candidate.wordStart < 0.5 ||
      candidate.wordEnd - onset < 0.14
    )
      return row;
    const start = row.start + (onset - row.sourceStart) / speed;
    return {
      ...row,
      start,
      sourceStart: onset,
      words: [{ ...row.words[0], start }, ...row.words.slice(1)],
    };
  });
}
