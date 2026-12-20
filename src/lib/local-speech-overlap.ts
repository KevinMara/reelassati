import { LOCAL_SPEECH_MODEL } from "@contracts/local-speech-model";
import type { LocalSpeechOutput } from "./local-speech-segments";

type Chunk = NonNullable<LocalSpeechOutput["chunks"]>[number];
type Word = { text: string; start: number; end: number };

/** A 30 s decoder window advances by 20 s. In the 10 s shared portion,
 * two paths can attach the same word to the same acoustic event. This
 * shape only permits checking the source again. */
export function sharedWordIndex(words: Word[], duration: number) {
  if (!Number.isFinite(duration) || duration <= 30) return;
  let found: number | undefined;
  for (let i = 2; i + 3 < words.length; i++) {
    const a = words[i], b = words[i + 1];
    const join = Math.floor(a.start / 20) * 20;
    if (
      join < 20 || a.end > join + 10 || join + 10 >= duration ||
      ![a.start, b.start, a.end, b.end].every(Number.isFinite) ||
      a.text !== b.text || !/^[a-z]{3,}$/u.test(a.text) ||
      a.end !== b.end || b.start < a.start || b.start - a.start > 0.02001 ||
      b.end - b.start < 0.16 || a.end - a.start > 1 ||
      words[i - 1].end > a.start || b.end > words[i + 2].start ||
      a.text === words[i - 1].text || b.text === words[i + 2].text
    ) continue;
    if (found !== undefined) return;
    found = i;
  }
  return found;
}

function clocked(chunks: Chunk[], duration: number) {
  const words: Word[] = [];
  for (const chunk of chunks) {
    const [start, end] = chunk.timestamp;
    if (start === null || end === null || !Number.isFinite(start) || !Number.isFinite(end) ||
        start < 0 || end <= start || end > duration ||
        start < (words.at(-1)?.start ?? 0) || end < (words.at(-1)?.end ?? 0)) return;
    words.push({ text: chunk.text.trim(), start, end });
  }
  return words;
}

/** One bounded, unprompted crop on the same local worker. Only retain a single
 * occurrence if its clock and both flanks agree. No replacement words or cut
 * times come from the confirmation. Keep the full pass on disagreement. */
export async function confirmSharedWord(
  audio: Float32Array, baseline: LocalSpeechOutput,
  recognize: (clip: Float32Array) => Promise<LocalSpeechOutput>
) {
  const rate = LOCAL_SPEECH_MODEL.sampleRate;
  const duration = audio.length / rate;
  const full = baseline.chunks;
  if (!full || full.map(w => w.text).join("") !== baseline.text || baseline.phraseStarts?.length)
    return baseline;
  const words = clocked(full, duration);
  if (!words) return recoverMissingWindow(audio, baseline, full, recognize);
  const i = sharedWordIndex(words, duration);
  if (i === undefined || full[i].text !== full[i + 1].text || !full[i].text.startsWith(" "))
    return baseline;
  const candidate = words[i];
  const from = Math.round((candidate.start - 6) * rate);
  const clip = audio.subarray(from, Math.round((candidate.end + 6) * rate));
  try {
    const other = await recognize(clip);
    if (!other.chunks || other.chunks.map(w => w.text).join("") !== other.text) return baseline;
    const witness = clocked(other.chunks, clip.length / rate);
    if (!witness) return baseline;
    const matches = witness.flatMap((w, index) =>
      w.text === candidate.text &&
      Math.abs(w.start + from / rate - candidate.start) <= 0.04 &&
      Math.abs(w.end + from / rate - candidate.end) <= 0.04 ? [index] : []
    );
    if (matches.length !== 1) return baseline;
    for (const side of [-2, -1, 1, 2]) {
      const expected = words[i + side + (side > 0 ? 1 : 0)];
      const heard = witness[matches[0] + side];
      if (!heard || heard.text.toLowerCase() !== expected.text.toLowerCase() ||
          Math.abs(heard.start + from / rate - expected.start) > 0.08 ||
          Math.abs(heard.end + from / rate - expected.end) > 0.08) return baseline;
    }
  } catch {
    return baseline;
  }
  const chunks = full.filter((_, n) => n !== i + 1);
  return { ...baseline, chunks, text: chunks.map(w => w.text).join("") };
}

const lexical = (text: string) => text.trim().toLowerCase().replace(/[.,!?]+$/u, "");
const nearby = (a: number, b: number) => Math.abs(a - b) <= 0.08001;

/** At a failed 30 s decoder window, a zero-width token on its last tick
 * can precede the same word at the next window's start, *losing speech*
 * between them. Never sort or just remove the duplicate. Re-read that
 * interval once on the same device, keeping the original failure unless
 * both flanks agree and the new words cover the missing interval. */
async function recoverMissingWindow(
  audio: Float32Array, baseline: LocalSpeechOutput, full: Chunk[],
  recognize: (clip: Float32Array) => Promise<LocalSpeechOutput>
) {
  const rate = LOCAL_SPEECH_MODEL.sampleRate;
  const i = full.findIndex(w => w.timestamp[0] === w.timestamp[1]);
  if (i < 3 || i + 4 >= full.length) return baseline;
  const stalled = full[i].timestamp[0];
  const [join, rightEnd] = full[i + 1].timestamp;
  const leftEnd = full[i - 1].timestamp[1];
  if (stalled === null || join === null || rightEnd === null || leftEnd === null ||
      join < 40 || join % 20 !== 0 || stalled >= audio.length / rate ||
      Math.abs(stalled - (join + 9.98)) > 1e-5 ||
      Math.abs(leftEnd - (join - 10)) > 1 ||
      full[i].text !== full[i + 1].text || !/^ [A-Za-z]+$/.test(full[i].text) ||
      rightEnd - join > 1) return baseline;
  // Every other clock, including the part outside this window, must be valid.
  const valid = clocked(full.filter((_, n) => n !== i), audio.length / rate);
  if (!valid) return baseline;
  const offset = join - 16;
  const samples = audio.subarray(offset * rate, (join + 6) * rate);
  try {
    const pass = await recognize(samples);
    const crop = pass.chunks;
    if (!crop || pass.phraseStarts?.length || crop.map(c => c.text).join("") !== pass.text)
      return baseline;
    const local = clocked(crop, samples.length / rate);
    if (!local) return baseline;
    // Keep millisecond precision when translating the 20 ms word grid.
    const time = (t: number) => Math.round((offset + t) * rate) / rate;
    const aligned = local.map(w => ({ text: w.text, start: time(w.start), end: time(w.end) }));
    const anchor = (first: number) => {
      const indices = aligned.flatMap((_, n) =>
        [0, 1, 2].every(k => {
          const a = aligned[n + k], b = valid[first + k];
          return a && lexical(a.text) && lexical(a.text) === lexical(b.text) &&
            nearby(a.start, b.start) && nearby(a.end, b.end);
        }) ? [n] : []);
      return indices.length === 1 ? indices[0] : undefined;
    };
    const left = anchor(i - 3), right = anchor(i + 1);
    if (left === undefined || right === undefined || right - left < 7) return baseline;
    const first = left + 3;
    const resumed = aligned[right - 1];
    if (crop[right - 1].text !== full[i + 1].text ||
        !nearby(resumed.end, rightEnd) || resumed.start < join - 0.1 ||
        aligned[first].start < leftEnd || aligned[first].start - leftEnd > 1 ||
        aligned[right - 2].end < join - 1) return baseline;
    // The full pass can start the resumed word early, overlapping the last
    // recovered word. Splice at a confirmed boundary, never clamp a word.
    const boundary = [0, 1, 2].find(k =>
      aligned[right + k - 1].end <= valid[i + 1 + k].start
    );
    if (boundary === undefined) return baseline;
    const inserted = aligned.slice(first, right + boundary);
    if (!crop[first].text.startsWith(" ") || !full[i + 2 + boundary].text.startsWith(" ") ||
        new Set(inserted.map(w => lexical(w.text))).size < 4 ||
        inserted.some((w, j) => w.end <= w.start || w.end - w.start > 2 ||
          (j && (w.start < inserted[j-1].end || w.start - inserted[j-1].end > 1.5))))
      return baseline;
    const chunks: Chunk[] = [
      ...full.slice(0, i),
      ...inserted.map((w, j): Chunk => ({
        text: crop[first + j].text, timestamp: [w.start, w.end],
      })),
      ...full.slice(i + 2 + boundary),
    ];
    if (!clocked(chunks, audio.length / rate)) return baseline;
    return { ...baseline, chunks, text: chunks.map(w => w.text).join("") };
  } catch {
    return baseline;
  }
}
