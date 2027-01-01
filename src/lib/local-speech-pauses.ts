import { LOCAL_SPEECH_MODEL } from "@contracts/local-speech-model";
import { captionPeriodicity } from "./caption-pulse";
import type { LocalSpeechOutput } from "./local-speech-segments";

type Chunk = NonNullable<LocalSpeechOutput["chunks"]>[number];
type Reading = (samples: Float32Array) => Promise<LocalSpeechOutput>;
const rate = LOCAL_SPEECH_MODEL.sampleRate, block = rate / 50;
const close = (a: number, b: number, tolerance = .08) => Math.abs(a - b) <= tolerance + 1e-6;

function verified(output: LocalSpeechOutput, seconds: number) {
  const words = output.chunks;
  if (!words || output.phraseStarts?.length || words.map(w => w.text).join("") !== output.text) return;
  let previous = 0;
  for (const w of words) {
    const [a, b] = w.timestamp;
    if (a == null || b == null || !(a >= previous && b >= a && b <= seconds)) return;
    previous = b;
  }
  return words;
}

// A short connective can absorb the sustained end of the preceding word
// AND a pause. Look for an uninterrupted pitched sound crossing that cut,
// a clean release, quiet room and a separate audible attack. Levels or
// periodicity alone can never tell us which word was spoken on either side.
function pause(audio: Float32Array, cut: number, end: number) {
  const offset = Math.round(cut * 50) - 20;
  const edge = Math.round(end * 50) - offset;
  const pcm = audio.subarray(offset * block, (offset + edge + 20) * block);
  const levels = new Float32Array(edge + 20);
  if (pcm.length !== levels.length * block) return;
  for (let i = 0; i < levels.length; i++) {
    let square = 0;
    for (let n = i * block; n < (i + 1) * block; n++) square += pcm[n] ** 2;
    levels[i] = 10 * Math.log10(Math.max(1e-12, square / block));
  }
  const sorted = levels.slice().sort();
  const floor = sorted[Math.floor(levels.length * .1)];
  const voice = sorted[Math.floor(levels.length * .9)];
  if (!(voice > -36 && voice - floor >= 22)) return;
  const quiet = Math.max(-62, Math.min(-38, floor + 7, voice - 18));
  let start = 20;
  while (start < edge && levels[start] > quiet) start++;
  if (start < 30 || start > 45) return;
  let finish = start;
  while (finish < levels.length && levels[finish] <= quiet) finish++;
  if (finish - start < 13 || finish - start > 32 || finish > edge || edge - finish > 10 ||
      Math.max(...levels.subarray(finish, finish + 4)) < quiet + 14) return;
  const pitch = new Uint8Array(levels.length);
  captionPeriodicity(pitch, pcm, rate, 16 * block, (finish + 14) * block);
  if (pitch.subarray(16, start - 1).some(v => v < 75) ||
      !pitch.subarray(finish, finish + 14).some(v => v >= 75)) return;
  const release = (offset + start) / 50, attack = (offset + finish) / 50;
  return { release, attack, middle: Math.round((release + attack) * rate / 2) };
}

function candidate(audio: Float32Array, words: Chunk[]) {
  let found;
  for (let i = 3; i + 4 < words.length; i++) {
    const [start, cut] = words[i].timestamp, end = words[i + 1].timestamp[1];
    if (start == null || cut == null || end == null || start < 6 || (end + 6) * rate > audio.length ||
        cut - start < .16 || cut - start > 1 || end - cut < .58 || end - cut > 1.4 ||
        !/^ [a-z]{3,}$/.test(words[i].text) || !/^ [a-z]{1,3}$/.test(words[i + 1].text)) continue;
    const context = words.slice(i - 3, i + 5);
    if (context.some((w, j) => !/^ [A-Za-z]+$/.test(w.text) ||
        /^ (?:no\w*|never|neither|cannot|without|hardly|barely|seldom|unless|except)$/i.test(w.text) ||
        w.timestamp[0] === w.timestamp[1] ||
        (j && w.timestamp[0] !== context[j - 1].timestamp[1]) ||
        w.text === context[j + 1]?.text)) continue;
    const gap = pause(audio, cut, end);
    if (!gap) continue;
    if (found) return; // Several possibilities. Do not rank or try them all.
    found = { i, context, ...gap };
  }
  return found;
}

function agrees(crop: Chunk[], offset: number, context: Chunk[], right: boolean) {
  const edge = right ? crop.slice(0, 4) : crop.slice(-4);
  return edge.length === 4 && edge.every((w, j) => {
    const target = context[j + (right ? 4 : 0)];
    const [a, b] = w.timestamp;
    const text = !right && j === 3 ? w.text.replace(/[.!?]$/, "") : w.text;
    return text === target.text && a != null && b != null && b > a &&
      (!j || a === edge[j - 1].timestamp[1]) &&
      ((right && !j) || close(a + offset, target.timestamp[0]!)) &&
      close(b + offset, target.timestamp[1]!, !right && j === 3 ? .16 : .08);
  });
}

/** Only for fresh automatic English recognition. Keep every word. Require
 * two short unprompted reads on each side, including the same following
 * boundary. Never update a prior transcript or turn a gap into a deletion. */
export async function confirmSpeechPause(
  audio: Float32Array, baseline: LocalSpeechOutput, language: string, read: Reading
): Promise<LocalSpeechOutput> {
  if (language !== "en" || audio.length > LOCAL_SPEECH_MODEL.maxSeconds * rate) return baseline;
  try {
    const words = verified(baseline, audio.length / rate);
    const match = words && candidate(audio, words);
    if (!words || !match) return baseline;
    const { i, context, middle, release, attack } = match;
    let first: number | undefined, next: number | undefined;
    for (const seconds of [4, 6]) {
      const left = verified(await read(audio.subarray(middle - seconds * rate, middle)), seconds);
      if (!left || !agrees(left, middle / rate - seconds, context, false)) return baseline;
      const right = verified(await read(audio.subarray(middle, middle + seconds * rate)), seconds);
      if (!right || !agrees(right, middle / rate, context, true)) return baseline;
      const shift = (at: number) => (middle + Math.round(at * rate)) / rate;
      const a = shift(right[0].timestamp[0]!), b = shift(right[0].timestamp[1]!);
      if (a > attack || attack - a > .12 || b <= attack || b - a < .08 ||
          (first !== undefined && (!close(a, first, .04) || b !== next))) return baseline;
      first = Math.min(first ?? a, a);
      next = b;
    }
    if (first === undefined || next === undefined || next >= words[i + 2].timestamp[1]!) return baseline;
    const chunks = words.slice();
    chunks[i] = { ...words[i], timestamp: [words[i].timestamp[0], release] };
    chunks[i + 1] = { ...words[i + 1], timestamp: [first, next] };
    chunks[i + 2] = { ...words[i + 2], timestamp: [next, words[i + 2].timestamp[1]] };
    return { ...baseline, chunks, phraseStarts: [first] };
  } catch {
    return baseline;
  }
}
