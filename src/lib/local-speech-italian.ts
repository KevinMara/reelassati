import type { LocalSpeechOutput } from "./local-speech-segments";
import { ITALIAN_RANGE } from "./local-speech-range";
import { LOCAL_SPEECH_MODEL } from "@contracts/local-speech-model";

type Chunk = NonNullable<LocalSpeechOutput["chunks"]>[number];
type Scores = { data: Float32Array };
type Recognize = (
  audio: Float32Array,
  observe?: (ids: bigint[][], scores: Scores) => Scores
) => Promise<LocalSpeechOutput>;
type Decode = (id: number) => string;
type Choice = ReturnType<typeof alternatives>;
const text = (words: Chunk[]) => words.map(w => w.text).join("");
const letters = (w: Chunk) => w.text.toLowerCase().replace(/[,.:;!?]$/, "");
const rate = LOCAL_SPEECH_MODEL.sampleRate;

function alternatives(scores: Float32Array, decode: Decode) {
  let a = -1,
    b = -1,
    c = -1;
  for (let i = 0; i < scores.length; i++) {
    if (!Number.isFinite(scores[i])) continue;
    if (a < 0 || scores[i] > scores[a]) {
      c = b;
      b = a;
      a = i;
    } else if (b < 0 || scores[i] > scores[b]) {
      c = b;
      b = i;
    } else if (c < 0 || scores[i] > scores[c]) c = i;
  }
  return [a, b, c]
    .filter(id => id >= 0)
    .map(id => ({
      id,
      token: decode(id),
      gap: scores[a] - scores[id],
    }));
}

/** Only combine a contiguous indefinite article and a vowel-initial
 * feminine adjective when the model itself proposed the apostrophe at
 * near-even odds. Do not elide masculine or common-gender nouns. */
function elide(words: Chunk[], scores: Choice[]) {
  const starts = new Set<number>();
  let pos = 0;
  for (const [first, second] of scores) {
    if (
      second?.token === "'" &&
      second.gap <= Math.log(2) &&
      /^ [aeiou]/.test(first.token)
    )
      starts.add(pos);
    pos += first?.token.length ?? 0;
  }
  if (!starts.size) return words;
  const result: Chunk[] = [];
  pos = 0;
  for (const w of words) {
    const article = result.at(-1);
    const [join, end] = w.timestamp;
    const start = article?.timestamp[0];
    if (
      starts.has(pos) &&
      article &&
      /^ [Uu]n$/.test(article.text) &&
      /^ [aeiou]\p{L}{2,}(?:ima|iva|osa)$/u.test(letters(w)) &&
      start != null &&
      join !== null &&
      end !== null &&
      start >= 0 &&
      start < join &&
      join < end &&
      article.timestamp[1] === join
    ) {
      result[result.length - 1] = {
        text: article.text + "'" + w.text.trimStart(),
        timestamp: [start, end],
      };
    } else result.push(w);
    pos += w.text.length;
  }
  return result.length === words.length ? words : result;
}

function opening(words: Chunk[], scores: Choice[]) {
  // An unstressed preposition can fuse into the preceding vowel in an
  // indirect question. Do not reinterpret a direct question, a statement
  // without a negation, or a verb with no following infinitive.
  const i = words.findIndex(w =>
    /^ (chi|quale|quali|cosa|quanto|quanti)$/.test(w.text)
  );
  if (
    i < 2 ||
    i > 7 ||
    i + 3 >= words.length ||
    !/^ [Nn]on$/.test(words[0].text) ||
    !/[aeiou]$/.test(words[i - 1].text) ||
    !/^ \p{L}{3,}e$/u.test(words[i + 1].text) ||
    words[i + 2].text !== " a" ||
    !/^ \p{L}+[aei]r(?:e|la|lo|li|le|ne|si|ti|ci|mi|vi)$/u.test(
      letters(words[i + 3])
    )
  )
    return;
  const stop = words.findIndex(w => /[.!?]$/.test(w.text));
  const until = words[stop]?.timestamp[1];
  if (stop < i + 3 || until == null || !(until > 0 && until < 10)) return;
  const prefix = text(words.slice(0, i));
  const q = words[i].text,
    verb = words[i + 1].text;
  const k = scores.findIndex(row => row[0]?.token === q);
  if (
    k < 1 ||
    scores
      .slice(0, k)
      .map(s => s[0]?.token)
      .join("") !== prefix ||
    !scores[k].some(t => t.token === " a" && t.gap <= Math.log(6)) ||
    scores[k + 1]?.[0]?.token !== verb ||
    scores[k + 1]?.[1]?.token !== verb.slice(0, -1) ||
    scores[k + 1][1].gap > Math.log(3)
  )
    return;
  return { i, k, q, verb, prefix, until };
}

async function reconsider(
  words: Chunk[],
  scores: Choice[],
  audio: Float32Array,
  recognize: Recognize,
  decode: Decode,
  slow: (audio: Float32Array, rate: number) => Float32Array
) {
  const match = opening(words, scores);
  if (!match) return;
  const { i, k, q, verb, prefix, until } = match;
  const crop = audio.subarray(0, Math.round((until + 0.2) * rate));
  const [start, qEnd] = words[i].timestamp;
  const end = words[i + 2].timestamp[1];
  if (
    start === null ||
    qEnd === null ||
    end === null ||
    !(start >= 0 && start < qEnd && qEnd < end && end < until) ||
    words[i - 1].timestamp[1] !== start ||
    words[i + 1].timestamp[0] !== qEnd ||
    words[i + 1].timestamp[1] !== words[i + 2].timestamp[0] ||
    words[i + 3].timestamp[0] !== end
  )
    return;

  // First require an independent, unprompted reading of the alternate
  // verb with no separate preposition after it. Don't use slowed clocks.
  const changed = verb.slice(0, -1) + "a";
  const other = await recognize(slow(crop, 0.78));
  const alt = other.chunks;
  if (
    !alt ||
    alt.length <= i + 2 ||
    text(alt) !== other.text ||
    text(alt.slice(0, i + 1)) !== prefix + q ||
    alt[i + 1].text !== changed ||
    letters(alt[i + 2]) !== letters(words[i + 3])
  )
    return;

  // Explore only alternatives in the top three of both decodes. Neither
  // a reference script nor a prompt is fed to the model. The interrogative
  // and the verb ending must both be predicted freely, with a large lead.
  let step = 0,
    selected = 0,
    confident = 0;
  const reading = await recognize(crop, (_, logits) => {
    const j = step++ - k;
    if (j < 0 || j > 3) return logits;
    const choices = alternatives(logits.data, decode);
    if (choices.length < 2) return logits;
    const [first, second] = choices;
    if (j === 1 || j === 3) {
      if (first.token === (j === 1 ? q : "a") && second.gap >= Math.log(10))
        confident++;
    } else {
      const next =
        j === 0 && first.token === q
          ? choices.find(t => t.token === " a" && t.gap <= Math.log(10))
          : j === 2 &&
              first.token === verb &&
              second.token === verb.slice(0, -1) &&
              second.gap <= Math.log(3)
            ? second
            : undefined;
      if (next) {
        logits.data[next.id] = logits.data[first.id] + 0.01;
        selected++;
      }
    }
    return logits;
  });
  const result = reading.chunks;
  if (
    selected !== 2 ||
    confident !== 2 ||
    !result ||
    result.length <= i + 3 ||
    text(result) !== reading.text ||
    text(result.slice(0, i)) !== prefix ||
    result[i].text !== " a" ||
    result[i + 1].text !== q ||
    result[i + 2].text !== changed ||
    letters(result[i + 3]) !== letters(words[i + 3])
  )
    return;
  // Retain every outer boundary. The original waveform must also support
  // the new internal separation within two Whisper timestamp intervals.
  const [a, b] = result[i].timestamp;
  const [c, d] = result[i + 1].timestamp;
  const [e, f] = result[i + 2].timestamp;
  if (
    a === null ||
    b === null ||
    d === null ||
    f === null ||
    b !== c ||
    d !== e ||
    !(a >= 0 && a < b && b < d && d < f) ||
    Math.abs(a - start) > 0.040001 ||
    Math.abs(d - qEnd) > 0.040001 ||
    Math.abs(f - end) > 0.040001 ||
    b - start < 0.03999 ||
    qEnd - b < 0.03999
  )
    return;
  return {
    i,
    replacement: [
      { text: result[i].text, timestamp: [start, b] },
      { text: q, timestamp: [b, qEnd] },
      { text: changed, timestamp: [qEnd, end] },
    ] as Chunk[],
  };
}

export async function recognizeItalianWords(
  audio: Float32Array,
  recognize: Recognize,
  decode: Decode,
  slow: (audio: Float32Array, rate: number) => Float32Array,
  onAmbiguousDot?: (time: number) => void
): Promise<LocalSpeechOutput> {
  if (audio.length > ITALIAN_RANGE.maxSeconds * rate) return recognize(audio);
  const scores: Choice[] = [];
  const original = await recognize(audio, (_, logits) => {
    scores.push(alternatives(logits.data, decode));
    return logits;
  });
  const words = original.chunks;
  if (
    !words ||
    !scores.length ||
    text(words) !== original.text ||
    !scores
      .map(c => c[0]?.token)
      .join("")
      .startsWith(original.text)
  )
    return original;
  // Record only a dot whose closest alternative is a hyphen, at the exact
  // source clock. This is permission to check a number, never to change it.
  if (onAmbiguousDot) {
    const positions = new Set<number>();
    let at = 0;
    for (const [first, second] of scores) {
      if (first?.token === "." && second?.token === "-" &&
          second.gap > 0 && second.gap <= Math.log(1.5)) positions.add(at);
      at += first?.token.length ?? 0;
    }
    at = 0;
    for (const w of words) {
      if (w.timestamp[0] != null && positions.has(at)) onAmbiguousDot(w.timestamp[0]);
      at += w.text.length;
    }
  }
  // Score offsets refer to the unmodified output. Only apply the second
  // correction when the first one left the affected indices intact.
  let chunks = elide(words, scores);
  try {
    const change = await reconsider(
      words,
      scores,
      audio,
      recognize,
      decode,
      slow
    );
    if (change && chunks[change.i] === words[change.i]) {
      chunks = chunks.slice();
      chunks.splice(change.i, 3, ...change.replacement);
    }
  } catch {
    // Additional decoding is optional. Keep the complete first reading.
  }
  return chunks === words ? original : { text: text(chunks), chunks };
}
