import { LOCAL_SPEECH_MODEL, LOCAL_WORD_RECOGNITION } from "@contracts/local-speech-model";
import type { LocalSpeechOutput } from "./local-speech-segments";
import type { CountEvidence } from "./analyzer-speech-evidence";
import { isItalianSpeech, refineItalianRange, type VerifyPhrase } from "./local-speech-range";
import { recognizeItalianWords } from "./local-speech-italian";
import { confirmSharedWord } from "./local-speech-overlap";
import { readEnglishJoin } from "./local-speech-joins";

type Chunk = NonNullable<LocalSpeechOutput["chunks"]>[number];
type NearTie = { word: string; alternative: string };
type Scores = { data: Float32Array };
type Observe = (ids: bigint[][], scores: Scores) => Scores;
type Recognize = (
  audio: Float32Array,
  observe?: Observe
) => Promise<LocalSpeechOutput>;

// Keep the full signal inside a single 30 s decoder window, even at 90%.
// This only handles a possible fused word in English. A different tokenizer,
// chunk boundaries or a longer passage need independent alignment evidence.
const rates = [0.95, 0.9] as const;
const tolerance = 0.08; // four Whisper timestamp intervals

function nearTie(scores: Float32Array, decode: (token: number) => string) {
  let first = -1;
  let next = -1;
  for (let i = 0; i < scores.length; i++) {
    if (first < 0 || scores[i] > scores[first]) {
      next = first;
      first = i;
    } else if (next < 0 || scores[i] > scores[next]) next = i;
  }
  const margin = scores[first] - scores[next];
  // The decoder's top two tokens must be within 1.25:1 odds. Never
  // treat a punctuation, case, subword or numeric choice as a word split.
  if (!Number.isFinite(margin) || margin > Math.log(1.25)) return;
  const a = decode(first);
  const b = decode(next);
  if (/^ [a-z]{4,}$/.test(a) && /^ [a-z]{1,4}$/.test(b) && a !== b)
    return { word: a.trim(), alternative: b.trim() };
}

export function slowed(audio: Float32Array, rate: number) {
  const result = new Float32Array(Math.floor(audio.length / rate));
  for (let i = 0; i < result.length; i++) {
    const at = i * rate;
    const left = Math.floor(at);
    const mix = at - left;
    result[i] =
      audio[left] * (1 - mix) + (audio[left + 1] ?? audio[left]) * mix;
  }
  return result;
}

const letters = (chunk: Chunk) => chunk.text.trim().replace(/[,.:;!?]$/, "");
const fullText = (words: Chunk[]) => words.map(w => w.text).join("");
type Split = { first: string; second: string; boundary: number };

function readSplit(
  original: Chunk[],
  index: number,
  alternative: string,
  output: LocalSpeechOutput,
  rate: number
): Split | undefined {
  const words = output.chunks;
  if (
    !words ||
    words.length !== original.length + 1 ||
    fullText(words) !== output.text
  )
    return;
  // Require exact agreement everywhere else, including punctuation.
  if (
    original.some(
      (w, i) => i !== index && w.text !== words[i < index ? i : i + 1].text
    )
  )
    return;
  const before = original[index];
  const first = words[index];
  const second = words[index + 1];
  if (
    !/^ [a-z]{1,4}$/.test(first.text) ||
    !/^ [a-z]{2,}[,.!?;:]?$/.test(second.text)
  )
    return;
  if (!first.text.trim().startsWith(alternative)) return;
  // Keep the original word ending intact across the new boundary. Neither
  // dropping letters nor just inserting another word qualifies as a split.
  const joined = first.text.trim() + second.text.trim();
  if (
    !joined.endsWith(before.text.trim()) ||
    letters(second).length >= letters(before).length
  )
    return;
  const [start, end] = before.timestamp;
  const [a, b] = first.timestamp;
  const [c, d] = second.timestamp;
  if (
    start == null ||
    end == null ||
    a == null ||
    b == null ||
    b !== c ||
    d == null ||
    ![start, end, a, b, d].every(Number.isFinite) ||
    a < 0 ||
    a >= b ||
    b >= d ||
    Math.abs(a * rate - start) > tolerance ||
    Math.abs(d * rate - end) > tolerance
  )
    return;
  const boundary = b * rate;
  if (
    boundary - start < tolerance ||
    end - boundary < tolerance ||
    boundary < (original[index - 1].timestamp[1] ?? Infinity) ||
    boundary > (original[index + 1].timestamp[0] ?? -Infinity)
  )
    return;
  return { first: first.text, second: second.text, boundary };
}

/** Recheck a close lexical decision on the same local model before saving.
 * The first pass owns every original word boundary. Only an internal measured
 * boundary can be added, never an estimated cut or words from a reference. */
export async function transcribeWithSpeechConsensus(
  audio: Float32Array,
  language: string,
  recognize: Recognize,
  decode: (token: number) => string,
  verifyPhrase?: VerifyPhrase,
  counts?: CountEvidence[]
): Promise<LocalSpeechOutput> {
  if (isItalianSpeech(language)) {
    const ambiguous = new Set<number>();
    return refineItalianRange(
      audio,
      samples => samples === audio
        ? recognizeItalianWords(audio, recognize, decode, slowed, t => ambiguous.add(t))
        : recognize(samples),
      verifyPhrase, ambiguous, counts
    );
  }
  if (!/^(en|english)$/i.test(language)) return recognize(audio);
  if (audio.length > LOCAL_WORD_RECOGNITION.maxSeconds * LOCAL_SPEECH_MODEL.sampleRate) {
    if (audio.length <= 30 * LOCAL_SPEECH_MODEL.sampleRate) return recognize(audio);
    const full = await readEnglishJoin(audio, recognize, decode);
    return confirmSharedWord(audio, full, recognize, slowed);
  }
  const ties: NearTie[] = [];
  const baseline = await recognize(audio, (_, scores) => {
    const tie = nearTie(scores.data, decode);
    if (tie) ties.push(tie);
    return scores; // Observe without biasing generation.
  });
  const words = baseline.chunks;
  if (ties.length !== 1 || !words || fullText(words) !== baseline.text)
    return baseline;
  const [tie] = ties;
  const index = words.findIndex(w => letters(w) === tie.word);
  if (
    index < 2 ||
    index >= words.length - 2 ||
    words.some((w, i) => index !== i && letters(w) === tie.word)
  )
    return baseline;
  let match: Split | undefined;
  for (const rate of rates) {
    let other: LocalSpeechOutput;
    try {
      other = await recognize(slowed(audio, rate));
    } catch {
      // An optional check must not discard a valid first result.
      return baseline;
    }
    const split = readSplit(words, index, tie.alternative, other, rate);
    if (!split) return baseline;
    if (!match) match = split;
    else if (
      match.first !== split.first ||
      match.second !== split.second ||
      Math.abs(match.boundary - split.boundary) > tolerance
    )
      return baseline;
  }
  if (!match) return baseline;
  const [start, end] = words[index].timestamp;
  const chunks = words.slice();
  chunks.splice(
    index,
    1,
    { text: match.first, timestamp: [start, match.boundary] },
    { text: match.second, timestamp: [match.boundary, end] }
  );
  return { text: fullText(chunks), chunks };
}
