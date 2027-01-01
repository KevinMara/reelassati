import { LOCAL_SPEECH_MODEL, LOCAL_WORD_RECOGNITION } from "@contracts/local-speech-model";
import { captionPeriodicity } from "./caption-pulse";
import { slowed } from "./local-speech-consensus";
import type { LocalSpeechOutput } from "./local-speech-segments";

const rate = LOCAL_SPEECH_MODEL.sampleRate, block = rate / 50;
const terminal = /[.!?।]$/u;
const close = (a: number, b: number) => Math.abs(a - b) <= .08001;

function measured(result: LocalSpeechOutput, seconds: number, allowPoints = false) {
  const words = result.chunks;
  if (!words || result.phraseStarts?.length || words.map(w => w.text).join("") !== result.text)
    return;
  let previous = 0;
  for (const w of words) {
    const [a, b] = w.timestamp;
    if (a == null || b == null || !(a >= previous && (allowPoints ? b >= a : b > a) && b <= seconds)) return;
    previous = b;
  }
  return words;
}

function pitchEvidence(audio: Float32Array, from: number, to: number) {
  const tick = (t: number) => Math.round(t * rate) / block;
  const bins = new Uint8Array(Math.floor(tick(to)));
  const prefix = audio.subarray(0, bins.length * block);
  captionPeriodicity(bins, prefix, rate, Math.round(from * rate), prefix.length);
  const voiced = (start: number, stop: number) =>
    bins.subarray(Math.ceil(tick(start)), Math.floor(tick(stop))).filter(v => v >= 75).length;
  return { voiced, prefix };
}

// Whole words repeatedly given zero duration after sustained short words
// cannot ground cuts if sound also runs through an apparent pause. Count
// distinct spaced words only. Preserve attached subwords and hesitations.
function displacedPoints(audio: Float32Array, words: NonNullable<LocalSpeechOutput["chunks"]>) {
  const points = new Map<string, [number, number]>();
  const gaps: [number, number][] = [];
  for (let i = 1; i < words.length; i++) {
    const prior = words[i - 1], current = words[i];
    const a = prior.timestamp[0]!, b = prior.timestamp[1]!, start = current.timestamp[0]!;
    if (start - b >= 1 && start - b <= 2.5) gaps.push([b, start]);
    if (b - a >= 1 && b === start && start === current.timestamp[1] &&
        /^ (?:\p{L}[\p{M}'’]*){1,5}$/u.test(prior.text) &&
        /^ \p{L}\p{M}*(?:['’]?\p{L}\p{M}*)+[.,!?।]?$/u.test(current.text) &&
        (i + 1 === words.length || /^\s/u.test(words[i + 1].text)))
      points.set(current.text.toLowerCase(), [a, b]);
  }
  if (points.size < 3 || !gaps.length) return false;
  const { voiced } = pitchEvidence(audio, 0, audio.length / rate);
  return [...points.values()].filter(([a, b]) => voiced(a, b) >= (b - a) * 25).length >= 3 &&
    gaps.some(([a, b]) => voiced(a + .08, b - .08) >= 14);
}

// In a restart, a short word can absorb the whole earlier phrase. Then
// the last words of the question disappear into an apparent silence.
// Neither a long word nor sound in a gap alone establishes a lost phrase.
export async function conflictingSpeechGap(
  audio: Float32Array, baseline: LocalSpeechOutput,
  read: (samples: Float32Array) => Promise<LocalSpeechOutput>
) {
  const seconds = audio.length / rate;
  if (seconds < 6 || seconds > LOCAL_WORD_RECOGNITION.maxSeconds) return false;
  const words = measured(baseline, seconds, true);
  if (!words) return false;
  if (words.some(w => w.timestamp[0] === w.timestamp[1])) return displacedPoints(audio, words);
  const last = words.findIndex(w => terminal.test(w.text));
  if (last < 4 || last + 1 >= words.length) return false;
  const end = words[last].timestamp[1]!, next = words[last + 1].timestamp[0]!;
  if (next > 8 || next - end < 1 || next - end > 2.5) return false;
  const from = Math.max(0, last - 5);
  const suspects = words.slice(from, last - 1).flatMap((w, j) =>
    /^ (?:\p{L}\p{M}*){1,4}$/u.test(w.text) &&
    w.timestamp[1]! - w.timestamp[0]! >= 1.2 ? [from + j] : []);
  if (suspects.length !== 1) return false;
  const i = suspects[0], a = words[i].timestamp[0]!, b = words[i].timestamp[1]!;
  const { voiced, prefix } = pitchEvidence(audio, a, next);
  if (voiced(a, b) < (b - a) * 25 || voiced(end + .08, next - .08) < 14) return false;

  // Stop before the next turn. Both the original and a slower crop must
  // move the same stretched word, match its final neighbours and recover
  // the same distinct, timed words in the gap. Never use their text.
  const source = audio.subarray(0, prefix.length - block);
  let prior: Array<{ text: string; start: number; end: number }> | undefined;
  try {
    for (const factor of [1, .95]) {
      const samples = factor === 1 ? source : slowed(source, factor);
      const crop = measured(await read(samples), samples.length / rate);
      if (!crop || crop.length < last + 4 || crop.length > last + 9) return false;
      const row = crop.map(w => ({
        text: w.text, start: w.timestamp[0]! * factor, end: w.timestamp[1]! * factor,
      }));
      if (row[i].start < a + .8 || row[i].end - row[i].start > .45 ||
          !row.slice(i, last + 1).every((w, k) => {
            const old = words[k + i], stop = k + i === last;
            return w.text === (stop ? old.text.replace(terminal, "") : old.text) &&
              close(w.end, old.timestamp[1]!) && (!k || close(w.start, old.timestamp[0]!));
          })) return false;
      const tail = row.slice(last + 1);
      const final = tail.at(-1)!;
      if (!close(tail[0].start, end) || final.end < end + .6 || final.end > next - .04 ||
          final.text.at(-1) !== words[last].text.at(-1) ||
          new Set(tail.map(w => w.text.replace(terminal, ""))).size < 3 ||
          tail.some(w => !/^ \p{L}[\p{L}\p{M}'’]*[.!?।]?$/u.test(w.text) || w.end - w.start < .04))
        return false;
      if (prior && (prior.length !== row.length || prior.some((w, k) =>
          w.text !== row[k].text || !close(w.start, row[k].start) || !close(w.end, row[k].end))))
        return false;
      prior = row;
    }
  } catch {
    return false;
  }
  return true;
}
