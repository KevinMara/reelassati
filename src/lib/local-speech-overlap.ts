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
  if (!words) return baseline;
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
