import { sourceRecognitionStamp } from "./analyzer-speech";
import type { EditorialSpeechEvidence } from "./editorial-evidence";
import { LOCAL_SPEECH_MODEL } from "./local-speech-model";
import { sourceReviewFacts, type SourceReview } from "./source-review";
import type { SourceSpeech } from "./source-speech";
import type { EditProject, TranscriptWord } from "./workspace";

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

type CueRow = EditorialSpeechEvidence & {
  id: string;
  /** Preserve original word positions in the prompt and the resolver. */
  cueWords?: (TranscriptWord | null)[];
};

/** Only a full, unreviewed local English recognition can lose precision.
 * Human timing, accepted text and deliberate directions remain authoritative. */
export function automaticCueSource(source: SourceSpeech | undefined) {
  const p = source?.provenance;
  return !!source && p?.marking?.status === "verified" && !source.parentSpeechRecordId &&
    (!p.humanReview || p.humanReview.status === "not-reviewed") &&
    sourceRecognitionStamp(source).localRecognition?.language === "en";
}

function stretched(word: TranscriptWord, rate = 1) {
  return (word.end - word.start) * rate >= 2 - 1e-6 &&
    /^[a-z]{1,3}[.,!?…]?$/i.test(word.text.trim());
}

/** Keep repair suggestions and automatic title copy on the same source
 * clock as cue selection. Never join across an uncertain word. */
export function reliableWordRuns(words: TranscriptWord[]) {
  const runs: TranscriptWord[][] = [];
  let current: TranscriptWord[] = [];
  for (const word of words) {
    if (stretched(word)) { current = []; continue; }
    if (!current.length) runs.push(current);
    current.push(word);
  }
  return runs;
}

/** Ignore verbatim machine echoes as a second clock. Still check actual
 * display placements for overlap. Preserve authored and retimed captions. */
export function cueTranscript(project: EditProject) {
  const indexed = new Map<string, Map<string, SourceSpeech["segments"][number]>>();
  return project.transcript.filter(t => {
    const id = t.sourceClipId;
    if (!id || !t.id.startsWith("chat-caption-" + id + "-")) return true;
    const clip = project.clips.find(c => c.id === id);
    if (!clip?.assetId) return true;
    let rows = indexed.get(clip.assetId);
    if (!rows) {
      const source = project.sourceSpeech?.find(s => s.assetId === clip.assetId &&
        s.provenance?.humanReview?.status !== "rejected");
      rows = new Map(source && automaticCueSource(source)
        ? source.segments.map(s => [s.id, s]) : []);
      indexed.set(clip.assetId, rows);
    }
    const row = rows.get(t.id.slice(("chat-caption-" + id + "-").length));
    if (!row || row.text !== t.text || !row.words?.some(w => stretched(w))) return true;
    const same = (time: number, original: number) =>
      Math.abs(clip.inPoint + (time - clip.start) * (clip.speed ?? 1) - original) < 1e-6;
    if (!same(t.start, row.start) || !same(t.end, row.end)) return true;
    return !!t.words && (t.words.length !== row.words.length || t.words.some((w, i) => {
      const original = row.words![i];
      return w.text !== original.text || !same(w.start, original.start) || !same(w.end, original.end);
    }));
  });
}

/** Project only the precision we can defend. A prolonged syllable and a
 * recognition spanning a pause can look identical. Neither warrants guessing
 * a new onset. Keep the wording and recording, including during cuts. */
export function planningCues(
  project: EditProject,
  rows: EditorialSpeechEvidence[],
  automatic: boolean
) {
  const eligible = new Set<string>();
  const multilingual = new Set<string>();
  const seen = new Set<string>();
  if (automatic) for (const source of project.sourceSpeech ?? []) {
    // Same first non-rejected record as buildEditorialSpeechEvidence.
    if (source.provenance?.humanReview?.status === "rejected" || seen.has(source.assetId)) continue;
    seen.add(source.assetId);
    if (automaticCueSource(source)) eligible.add(source.assetId);
    if (source.provenance?.marking?.status === "verified" &&
        (!source.provenance.humanReview || source.provenance.humanReview.status === "not-reviewed") &&
        sourceRecognitionStamp(source).localRecognition?.language === "mul")
      multilingual.add(source.assetId);
  }
  const speed = new Map(project.clips.map(c => [c.id, c.speed ?? 1]));
  const wording: { clipId: string; order: number; text: string; speaker?: string }[] = [];
  const times = new Set<string>();
  const key = (asset: string, edge: string, seconds: number) =>
    JSON.stringify([asset, edge, Math.round(seconds * 1e6)]);
  const speechEvidence: CueRow[] = [];
  for (const [index, row] of rows.entries()) {
    const id = "speech:" + index;
    const rate = speed.get(row.clipId) ?? 1;
    const source = (t: number) => row.sourceStart + (t - row.start) * rate;
    const cueWords = eligible.has(row.assetId) && row.words.map(word => {
      if (!stretched(word, rate)) return word;
      times.add(key(row.assetId, "start", source(word.start)));
      times.add(key(row.assetId, "end", source(word.end)));
      return null;
    });
    if (!cueWords || !cueWords.includes(null)) {
      speechEvidence.push({ ...row, id });
      continue;
    }
    wording.push({
      clipId: row.clipId, order: index,
      text: row.partial ? row.words.map(w => w.text).join(" ") : row.text,
      ...(row.speaker ? { speaker: row.speaker } : {}),
    });
    const words = cueWords.filter((word): word is TranscriptWord => !!word);
    if (!words.length) continue;
    const start = words[0].start, end = words[words.length - 1].end;
    speechEvidence.push({
      ...row, id, partial: true, words, cueWords, start, end,
      sourceStart: source(start), sourceEnd: source(end),
    });
  }
  // Auto preparation also copies exact source clocks into observation prose.
  // Keep the words and independent observations, then rebuild derived moments.
  const reviewFacts = (review: SourceReview) => {
    const facts = sourceReviewFacts(review);
    if (!times.size || !eligible.has(review.assetId)) return facts;
    return sourceReviewFacts({
      ...facts,
      observations: facts.observations?.map(o => ({
        ...o,
        audioEvidence: o.audioEvidence.replace(
          /Measured source speech \((\d+(?:\.\d+)?)–(\d+(?:\.\d+)?)s\): /g,
          (prefix, a, b) => times.has(key(review.assetId, "start", Number(a))) ||
            times.has(key(review.assetId, "end", Number(b)))
            ? "Recognized wording with uncertain timing: " : prefix
        ),
      })),
    });
  };
  const caution = wording.length ? {
    wording,
    sourceReviews: project.sourceReviews?.map(reviewFacts),
    transcript: cueTranscript(project),
  } : undefined;
  const reviewClips = [...new Set(rows.filter(r => multilingual.has(r.assetId)).map(r => r.clipId))];
  return { speechEvidence, reviewFacts, caution, reviewClips };
}

export function cueSpeechPayload(rows: CueRow[]) {
  return rows.map(({ cueWords, ...row }) => cueWords ? { ...row, words: cueWords } : row);
}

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
