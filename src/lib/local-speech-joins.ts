import { LOCAL_SPEECH_MODEL } from "@contracts/local-speech-model";
import type { LocalSpeechOutput } from "./local-speech-segments";

type Chunk = NonNullable<LocalSpeechOutput["chunks"]>[number];
type Scores = { data: Float32Array };
type Observe = (ids: bigint[][], scores: Scores) => Scores;
type Token = { word: string; alternative?: string };
type Recognize = (audio: Float32Array, observe?: Observe) => Promise<LocalSpeechOutput>;
const rate = LOCAL_SPEECH_MODEL.sampleRate;
const text = (w: Chunk[]) => w.map(x => x.text).join("");
const close = (a: number, b: number, tolerance = .08) => Math.abs(a - b) <= tolerance + 1e-6;

function readToken(scores: Float32Array, decode: (token: number) => string): Token {
  let first = -1, next = -1;
  for (let i = 0; i < scores.length; i++) {
    if (first < 0 || scores[i] > scores[first]) {
      next = first;
      first = i;
    } else if (next < 0 || scores[i] > scores[next]) next = i;
  }
  const margin = scores[first] - scores[next];
  return {
    word: decode(first),
    ...(Number.isFinite(margin) && margin > 0 && margin <= Math.log(1.5) && { alternative: decode(next) }),
  };
}

function valid(result: LocalSpeechOutput, seconds: number) {
  const words = result.chunks;
  if (!words || result.phraseStarts?.length || text(words) !== result.text) return;
  let previous = 0;
  for (const {timestamp:[a, b]} of words) {
    if (a == null || b == null || !(a >= previous && b >= a && b <= seconds)) return;
    previous = b;
  }
  return words;
}

// At a 20 s stride, only examine a pair the merger took from the first
// window. The next window must begin with BOTH runners-up in order, then
// the same three words. Keep names, subwords, negations and numbers out.
function proposal(words: Chunk[], at: number, windows: Token[][]) {
  const from = words[at].timestamp[0]!;
  const join = Math.round(from / 20) * 20;
  if (!join || !close(from, join, .04) || words[at].timestamp[1]! <= join) return;
  const row = words.slice(at - 3, at + 5);
  if (row.some((w, i) => w.timestamp[0] === w.timestamp[1] || !/^ [a-z]+$/.test(w.text) ||
      /^ (?:no\w*|never|neither|cannot|without|hardly|barely|seldom|unless|except)$/.test(w.text) ||
      (i && w.timestamp[0] !== row[i - 1].timestamp[1]))) return;
  const before = windows[join / 20 - 1], after = windows[join / 20];
  if (!before || !after) return;
  const pos = before.flatMap((_, i) =>
    row.every((w, j) => w.text === before[i + j]?.word) ? [i + 3] : []);
  if (pos.length !== 1) return;
  const first = before[pos[0]], second = before[pos[0] + 1];
  const a = first.alternative, b = second.alternative;
  // Only a shortened article and a similar sounding content word. Do
  // not generalize a close score to freely interchangeable vocabulary.
  if (!a || !b || !/^ (?:a|an|the)$/.test(a) || !first.word.startsWith(a) ||
      first.word.length <= a.length || first.word.length > a.length + 2 ||
      !/^ [a-z]{4,}$/.test(b) || second.word.length < 5 ||
      second.word.slice(0, 4) !== b.slice(0, 4) ||
      Math.abs(second.word.length - b.length) > 1 ||
      b.startsWith(second.word) || second.word.startsWith(b) ||
      [a, b, ...row.slice(5).map(w => w.text)].some((t, i) => t !== after[i]?.word)) return;
  return { join, at, a, b, row };
}

type Proposal = NonNullable<ReturnType<typeof proposal>>;
function corroborate(clip: Chunk[], offset: number, suggestion: Proposal) {
  const { row, a, b } = suggestion;
  const matches = clip.flatMap((_, i) => row.every((w, k) =>
    clip[i + k]?.text === (k === 3 ? a : k === 4 ? b : w.text)
  ) ? [i] : []);
  if (matches.length !== 1) return;
  const edges: number[] = [];
  for (const [k, w] of row.entries()) {
    const [x, y] = clip[matches[0] + k].timestamp;
    if (x === y || k && x !== clip[matches[0] + k - 1].timestamp[1]) return;
    // Tolerate a wider drift at the following word boundary, only when
    // both crops independently locate the same three edges.
    if (!close(x! + offset, w.timestamp[0]!, k === 5 ? .16 : .08) ||
        !close(y! + offset, w.timestamp[1]!, k === 4 ? .16 : .08)) return;
    if (k >= 2 && k <= 4) edges.push(Math.round((y! + offset) * rate));
  }
  return edges;
}

/** Observe, never bias, the existing independent decoder windows. At most
 * one contested pair may be confirmed by two centered unprompted crops.
 * Only the words change. Every measured cut time stays with the full pass. */
export async function readEnglishJoin(
  audio: Float32Array, recognize: Recognize, decode: (token: number) => string
) {
  const windows: Token[][] = [];
  let previous = 0, failed = false;
  const full = await recognize(audio, (ids, scores) => {
    if (failed) return scores;
    try {
      const n = ids[0]?.length;
      if (n === 4) windows.push([]); // four Whisper control tokens
      else if (!windows.length || n !== previous + 1) failed = true;
      if (!failed) windows.at(-1)!.push(readToken(scores.data, decode));
      previous = n;
    } catch { failed = true; }
    return scores;
  });
  const duration = audio.length / rate;
  if (failed || windows.length !== 1 + Math.ceil((duration - 30) / 20)) return full;
  const words = valid(full, duration);
  if (!words) return full;
  let found: Proposal | undefined;
  for (let i = 3; i + 4 < words.length; i++) {
    const next = proposal(words, i, windows);
    if (!next) continue;
    if (found) return full;
    found = next;
  }
  if (!found) return full;
  const { join, at, a, b } = found;
  let edges: number[] | undefined;
  try {
    for (const seconds of [6, 10]) {
      const start = join - seconds;
      const samples = audio.subarray(start * rate, (join + seconds) * rate);
      const heard = valid(await recognize(samples), samples.length / rate);
      const next = heard && corroborate(heard, start, found);
      if (!next || (edges && !next.every((v, k) => v === edges![k]))) return full;
      edges = next;
    }
  } catch { return full; }
  const chunks = words.slice();
  chunks[at] = { ...chunks[at], text: a };
  chunks[at + 1] = { ...chunks[at + 1], text: b };
  return { ...full, chunks, text: text(chunks) };
}
