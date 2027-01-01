import { LOCAL_SPEECH_MODEL } from "@contracts/local-speech-model";
import type { LocalSpeechOutput } from "./local-speech-segments";
import type { CountEvidence } from "./analyzer-speech-evidence";

type Chunk = NonNullable<LocalSpeechOutput["chunks"]>[number];
type Reading = {
  index: number;
  first: string;
  last: string;
  following: string;
  start: number;
  join: number;
  end: number;
};

export const ITALIAN_RANGE = { revision: "italian-speech-v5", previous: "italian-speech-v4", observed: "italian-counts-v1", maxSeconds: 30 } as const;
const rate = LOCAL_SPEECH_MODEL.sampleRate;
const textOf = (words: Chunk[]) => words.map(w => w.text).join("");
const word = (w?: Chunk) => w?.text.trim().toLowerCase().replace(/[,;:.!?]$/, "");
const aligned = (a: number, b: number) => Math.abs(a - b) <= 0.020001;

// The preceding range must also have numeric endpoints. Place names and
// directions ("da Roma a ...") are not numerical corroboration.
const units = [
  "uno", "due", "tre", "quattro", "cinque", "sei", "sette", "otto",
  "nove", "dieci", "undici", "dodici", "tredici", "quattordici", "quindici",
  "sedici", "diciassette", "diciotto", "diciannove",
];
const tens = ["venti", "trenta", "quaranta", "cinquanta", "sessanta", "settanta", "ottanta", "novanta"];
const counts = new Map<string, number>([["una", 1]]);
units.forEach((value, i) => counts.set(value, i + 1));
tens.forEach((value, i) => counts.set(value, 20 + i * 10));
const count = (w: Chunk) => {
  const value = word(w);
  return value && (counts.has(value) || /^[1-9]\d?$/.test(value));
};

/** A dot between numbers may really be a decimal or time. Require a second
 * parallel construction in this recording: same word before "da", a separate
 * "a" between the other values and the same word immediately afterwards. */
function parallel(words: Chunk[], at: number, following: string) {
  const preceding = word(words[at - 2]);
  if (!preceding || word(words[at - 1]) !== "da") return false;
  return words.some((w, j) =>
    j > 0 && j + 4 < at - 2 &&
    word(w) === "da" && word(words[j - 1]) === preceding &&
    count(words[j + 1]) && word(words[j + 2]) === "a" && count(words[j + 3]) &&
    word(words[j + 4]) === following
  );
}

function candidate(source: Chunk[]): Reading | undefined {
  let found: Reading | undefined;
  for (let i = 2; i + 2 < source.length; i++) {
    const first = source[i];
    const last = source[i + 1];
    if (!/^ [1-9]\d?$/.test(first.text)) continue;
    const match = /^\.([1-9]\d?)([,;:.!?]?)$/.exec(last.text);
    const following = word(source[i + 2]);
    if (!match || Number(first.text) >= Number(match[1]) || !following ||
        !parallel(source, i, following)) continue;
    const [start, join] = first.timestamp;
    const [next, end] = last.timestamp;
    if (found || start === null || join === null || end === null || join !== next ||
        ![start, join, end].every(Number.isFinite) || !(start < join && join < end))
      return;
    found = { index: i, first: first.text, last: match[1], following, start, join, end };
  }
  return found;
}

function readConnector(output: LocalSpeechOutput, reading: Reading, offset: number) {
  const words = output.chunks;
  if (!words || textOf(words) !== output.text) return;
  const matches = words.flatMap((first, i) => {
    const connector = words[i + 1];
    const last = words[i + 2];
    if (first.text !== reading.first || connector?.text !== " a" ||
        word(last) !== reading.last || word(words[i + 3]) !== reading.following ||
        !parallel(words, i, reading.following)) return [];
    const [a, b] = first.timestamp;
    const [c, d] = connector.timestamp;
    const [e, f] = last.timestamp;
    if (a === null || b === null || d === null || f === null ||
        b !== c || d !== e || !(a >= 0 && a < b && b < d && d < f) ||
        !aligned(a + offset, reading.start) || !aligned(b + offset, reading.join) ||
        !aligned(f + offset, reading.end)) return [];
    return [{ boundary: Math.round(d * rate) + Math.round(offset * rate), index: i, words, offset }];
  });
  return matches.length === 1 ? matches[0] : undefined;
}

type RangeWindow = NonNullable<ReturnType<typeof readConnector>>;
export type VerifyPhrase = (samples: Float32Array, context: string) => Promise<string>;

/** In flowing Italian the final vowel of a numeral can coincide with the
 * connector. Only consider a shifted word boundary when two independent
 * windows contain the same two count words at the original clocks. */
function shiftedPair(source: Chunk[], at: number, view: RangeWindow) {
  const { words, offset, index } = view;
  const left = word(source[at]);
  const right = word(source[at + 1]);
  if (!left || !right?.startsWith("a")) return;
  const matches = words.flatMap((first, i) => {
    if (i < 2 || i + 2 >= index || word(words[i - 1]) !== "da" ||
        word(words[i - 2]) !== word(words[index - 2]) ||
        word(words[i + 2]) !== word(source[at + 2])) return [];
    const second = words[i + 1];
    const a = word(first);
    const b = word(second);
    // At the new boundary Italian "acq" loses the doubled /k/.
    if (!a || !b || left + "a" !== a ||
        right.slice(1).replace(/^cq/, "q") !== b) return [];
    const low = counts.get(a), high = counts.get(b);
    if (!low || !high || low >= high) return [];
    const [x, y] = first.timestamp;
    const [z, end] = second.timestamp;
    if (x === null || y === null || y !== z || end === null || !(x < y && y < end) ||
        !aligned(offset + x, source[at].timestamp[0]!) ||
        !aligned(offset + y, source[at].timestamp[1]!) ||
        !aligned(offset + end, source[at + 1].timestamp[1]!)) return [];
    return [{ low, high }];
  });
  return matches.length === 1 ? matches[0] : undefined;
}

async function confirmEarlierRange(
  audio: Float32Array, chunks: Chunk[], reading: Reading,
  windows: RangeWindow[], verify: VerifyPhrase,
  witnesses?: CountEvidence[]
) {
  const positions = chunks.flatMap((first, i) => {
    if (i < 2 || i + 2 >= reading.index - 2 ||
        word(chunks[i - 1]) !== "da" ||
        word(chunks[i - 2]) !== word(chunks[reading.index - 2])) return [];
    const last = chunks[i + 1];
    // Reject a continuing noun phrase, a real article or a non-numeric term.
    const punctuation = /([,;.?!])$/.exec(last.text)?.[1];
    const [x, y] = first.timestamp;
    const [z, end] = last.timestamp;
    const from = chunks[i - 1].timestamp[0];
    const next = chunks[i + 2].timestamp[0];
    if (!punctuation || from === null || next === null || x === null ||
        y === null || y !== z || end === null || !(from < x && x < y && y < end) ||
        next - end < 0.1 || next - from > 3) return [];
    const [one, two] = windows.map(view => shiftedPair(chunks, i, view));
    if (!one || !two || one.low !== two.low || one.high !== two.high ||
        one.high >= Number(reading.first)) return [];
    return [{ i, from, next, punctuation, ...one }];
  });
  if (positions.length !== 1) return;
  const { i, from, next, punctuation, low, high } = positions[0];
  const { words, index } = windows[0];
  // Supply a different measured range as local language context. Never
  // include either proposed number or markup in the decoder prefix.
  const context = textOf(words.slice(Math.max(0, index - 5), index + 4));
  if (!/^ [\p{L}0-9 ]{1,100}$/u.test(context) ||
      context.trim().toLowerCase().split(/\s+/).some(t =>
        [low, high].includes(counts.get(t) ?? Number(t)))) return;
  const clip = audio.subarray(
    Math.max(0, Math.round((from - 0.02) * rate)),
    Math.round((next - 0.04) * rate)
  );
  const actual = await verify(clip, context);
  const expected = `da ${low} a ${high}`;
  if (actual.trim() !== expected) {
    // The short reading must still contain the same two counts. Require
    // both the caption transition and a separate matching prop. Neither
    // supplies words to the final read on the exact untrimmed interval.
    const pair = /^da ([a-z]+) ([1-9]\d?)$/.exec(actual.trim());
    const join = chunks[i].timestamp[1]!;
    if (!pair || counts.get(pair[1]) !== low || Number(pair[2]) !== high ||
        chunks.slice(Math.max(0, i - 6), i + 4).some(c =>
          /^(non|mai|meno|senza|nessun[oa]?|virgola|punto)$/.test(word(c) ?? "")) ||
        !witnesses || witnesses.filter(w =>
          w.low === low && w.high === high && w.before === word(chunks[i - 2]) &&
          w.after === word(chunks[i + 2]) && w.start <= from && w.end >= next &&
          Math.abs(w.join - join) <= .080001).length !== 1) return;
    const reference = textOf(words.slice(index - 1, index + 3));
    if (!/^ da [1-9]\d? a [1-9]\d?$/.test(reference)) return;
    const exact = audio.subarray(Math.round(from * rate), Math.round(next * rate));
    if ((await verify(exact, reference)).trim() !== expected) return;
  }
  // Prompted attention can leak into timestamps. Preserve both original
  // intervals. The connector and upper number remain a single cut unit.
  chunks[i] = { ...chunks[i], text: " " + low };
  chunks[i + 1] = { ...chunks[i + 1], text: " a " + high + punctuation };
}

export const isItalianSpeech = (language: string) => /^(it|italian)$/i.test(language);

// An ordinary decimal, price, unit, date or time is not a second range.
// For the extended check, require the same earlier pair of increasing
// counts in every window and the same transition to a following clause.
function series(words: Chunk[], index: number, reading: Reading) {
  if (!/^(allora|poi|quindi|invece|mentre|dunque|altrimenti)$/.test(reading.following))
    return;
  const number = (w: Chunk) => counts.get(word(w)!) ?? Number(word(w));
  const pairs = words.flatMap((w, j) => {
    if (j < 1 || j + 4 >= index - 2 || word(w) !== "da" ||
        word(words[j - 1]) !== word(words[index - 2]) ||
        !count(words[j + 1]) || word(words[j + 2]) !== "a" ||
        !count(words[j + 3]) || word(words[j + 4]) !== reading.following) return [];
    const low = number(words[j + 1]), high = number(words[j + 3]);
    if (low >= high || high >= Number(reading.first) ||
        words.slice(Math.max(0, j - 5), index + 5).some(c =>
          /^(non|mai|senza|nessun[oa]?|meno|virgola|punto|circa)$/.test(word(c) ?? "")))
      return [];
    return [low + "-" + high];
  });
  return pairs.length === 1 ? pairs[0] : undefined;
}

function repeatsAmbiguity(
  output: LocalSpeechOutput, reading: Reading, offset: number, prior: string
) {
  const words = output.chunks;
  if (!words || textOf(words) !== output.text) return false;
  const item = candidate(words);
  return !!item && item.first === reading.first && item.last === reading.last &&
    item.following === reading.following && series(words, item.index, item) === prior &&
    aligned(item.start + offset, reading.start) &&
    aligned(item.join + offset, reading.join) && aligned(item.end + offset, reading.end);
}

/** On short, fresh Italian inputs only. The full pass owns all existing
 * boundaries. Two different windows must independently measure the same
 * connector, with the original digits and repeated context intact. */
export async function refineItalianRange(
  audio: Float32Array,
  recognize: (samples: Float32Array) => Promise<LocalSpeechOutput>,
  verifyPhrase?: VerifyPhrase,
  ambiguous?: ReadonlySet<number>,
  witnesses?: CountEvidence[]
): Promise<LocalSpeechOutput> {
  const baseline = await recognize(audio);
  const words = baseline.chunks;
  if (audio.length > ITALIAN_RANGE.maxSeconds * rate || !words || textOf(words) !== baseline.text)
    return baseline;
  const reading = candidate(words);
  if (!reading) return baseline;
  const center = Math.round(reading.start * rate);
  if (center < 10 * rate || center + 10 * rate > audio.length ||
      reading.end > reading.start + 8) return baseline;
  const windows: RangeWindow[] = [];
  let prior: string | undefined;
  for (const seconds of [8, 10, 13]) {
    const start = center - seconds * rate;
    if (start < 0) return baseline;
    try {
      const result = await recognize(audio.subarray(start, center + seconds * rate));
      const split = readConnector(result, reading, start / rate);
      // A short crop can echo the exact same ambiguous punctuation. Only
      // then consider one wider context, still inside one decoder window.
      // Neither dotted reading can count as a vote for the connector.
      if (!split && seconds === 8 && ambiguous?.has(reading.join)) {
        prior = series(words, reading.index, reading);
        if (prior && repeatsAmbiguity(result, reading, start / rate, prior)) continue;
      }
      if (!split || (prior && series(split.words, split.index, reading) !== prior) ||
          (windows.length && split.boundary !== windows[0].boundary)) return baseline;
      windows.push(split);
      if (windows.length === 2) break;
    } catch {
      return baseline;
    }
  }
  const boundary = windows[0].boundary;
  if (boundary / rate - reading.join < 0.04 ||
      reading.end - boundary / rate < 0.04) return baseline;
  const chunks = words.slice();
  const original = words[reading.index + 1];
  chunks.splice(reading.index + 1, 1,
    { text: " a", timestamp: [reading.join, boundary / rate] },
    { text: " " + original.text.slice(1), timestamp: [boundary / rate, reading.end] }
  );
  if (verifyPhrase) {
    try {
      await confirmEarlierRange(audio, chunks, reading, windows, verifyPhrase, witnesses);
    } catch {
      // A context read is optional. Keep the two-window result.
    }
  }
  return { text: textOf(chunks), chunks };
}
