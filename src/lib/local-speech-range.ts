import { LOCAL_SPEECH_MODEL } from "@contracts/local-speech-model";
import type { LocalSpeechOutput } from "./local-speech-segments";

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

export const ITALIAN_RANGE = { revision: "italian-range-v1", maxSeconds: 30 } as const;
const rate = LOCAL_SPEECH_MODEL.sampleRate;
const textOf = (words: Chunk[]) => words.map(w => w.text).join("");
const word = (w?: Chunk) => w?.text.trim().toLowerCase().replace(/[,;:.!?]$/, "");
const aligned = (a: number, b: number) => Math.abs(a - b) <= 0.020001;

// The preceding range must also have numeric endpoints. Place names and
// directions ("da Roma a ...") are not numerical corroboration.
const counts = new Set([
  "uno", "una", "due", "tre", "quattro", "cinque", "sei", "sette", "otto",
  "nove", "dieci", "undici", "dodici", "tredici", "quattordici", "quindici",
  "sedici", "diciassette", "diciotto", "diciannove", "venti", "trenta",
  "quaranta", "cinquanta", "sessanta", "settanta", "ottanta", "novanta",
]);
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
    return [Math.round(d * rate) + Math.round(offset * rate)];
  });
  return matches.length === 1 ? matches[0] : undefined;
}

export const isItalianSpeech = (language: string) => /^(it|italian)$/i.test(language);

/** On short, fresh Italian inputs only. The full pass owns all existing
 * boundaries. Two different windows must independently measure the same
 * connector, with the original digits and repeated context intact. */
export async function refineItalianRange(
  audio: Float32Array,
  recognize: (samples: Float32Array) => Promise<LocalSpeechOutput>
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
  let boundary: number | undefined;
  for (const seconds of [8, 10]) {
    const start = center - seconds * rate;
    try {
      const result = await recognize(audio.subarray(start, center + seconds * rate));
      const split = readConnector(result, reading, start / rate);
      if (split === undefined || (boundary !== undefined && split !== boundary))
        return baseline;
      boundary = split;
    } catch {
      return baseline;
    }
  }
  if (boundary === undefined || boundary / rate - reading.join < 0.04 ||
      reading.end - boundary / rate < 0.04) return baseline;
  const chunks = words.slice();
  const original = words[reading.index + 1];
  chunks.splice(reading.index + 1, 1,
    { text: " a", timestamp: [reading.join, boundary / rate] },
    { text: " " + original.text.slice(1), timestamp: [boundary / rate, reading.end] }
  );
  return { text: textOf(chunks), chunks };
}
