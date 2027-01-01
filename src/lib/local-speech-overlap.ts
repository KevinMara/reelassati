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
  recognize: (clip: Float32Array) => Promise<LocalSpeechOutput>, slow: Slow
) {
  const rate = LOCAL_SPEECH_MODEL.sampleRate;
  const duration = audio.length / rate;
  const full = baseline.chunks;
  if (!full || full.map(w => w.text).join("") !== baseline.text || baseline.phraseStarts?.length)
    return baseline;
  const words = clocked(full, duration);
  if (!words) return recoverMissingWindow(audio, baseline, full, recognize, slow);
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
  recognize: (clip: Float32Array) => Promise<LocalSpeechOutput>, slow: Slow
) {
  const rate = LOCAL_SPEECH_MODEL.sampleRate;
  const i = full.findIndex(w => w.timestamp[0] === w.timestamp[1]);
  if (i < 3 || i + 4 >= full.length) return baseline;
  const stalled = full[i].timestamp[0];
  const [join, rightEnd] = full[i + 1].timestamp;
  if (join != null && join % 20 !== 0)
    return (await resumeSentence(audio, full, i, recognize, slow)) ?? baseline;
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

type Slow = (samples: Float32Array, factor: number) => Float32Array;

// A failed window ended its last word on the final 20 ms tick, emitted a
// stranded lowercase token on the next final tick, then resumed after a
// pause at that same token capitalized. Only enter on a rejected clock.
async function resumeSentence(
  audio: Float32Array, full: Chunk[], i: number,
  recognize: (clip: Float32Array) => Promise<LocalSpeechOutput>, slow: Slow
): Promise<LocalSpeechOutput | undefined> {
  const rate = LOCAL_SPEECH_MODEL.sampleRate;
  const [cut, clipped] = full[i - 1].timestamp;
  const stalled = full[i].timestamp[0];
  const [resume, end] = full[i + 1].timestamp;
  if (i < 4 || cut == null || clipped == null || stalled == null || resume == null || end == null) return;
  const stride = Math.floor(resume / 20) * 20;
  const token = full[i].text, last = full[i - 1].text;
  if (stride < 40 || resume <= stride || resume - stride > .8 || end - resume > 1 ||
      Math.abs(stalled - stride - 9.98) > 1e-5 || stalled >= audio.length / rate ||
      Math.abs(clipped - stride + 10.02) > 1e-5 ||
      !/^ [a-z]+$/.test(token) || full[i + 1].text !== token[0] + token[1].toUpperCase() + token.slice(2) ||
      !/^ [a-zA-Z]+[.]$/.test(last) ||
      !clocked(full.filter((_, n) => n !== i), audio.length / rate)) return;

  // Direct evidence of a clipped release, plus a clean restart. A late
  // duplicate alone cannot establish that the middle contains speech.
  const part = (a: number, b: number) => audio.subarray(Math.round(a * rate), Math.round(b * rate));
  const quiet = (a: number, b: number) => part(a, b).every(v => Math.abs(v) < .04);
  if (quiet(clipped, clipped + .16) || !quiet(stride, resume)) return;
  const read = async (padding: number, factor: number) => {
    const from = stride - 10 - padding, clip = part(from, stride + padding);
    const crop = factor === 1 ? clip : slow(clip, factor);
    const pass = await recognize(crop), words = pass.chunks;
    // A discarded trailing word can be rounded to the nearest 20 ms
    // tick. Require both anchors and the splice inside the true duration.
    const seconds = crop.length / rate;
    if (!words || pass.phraseStarts?.length || words.map(w => w.text).join("") !== pass.text ||
        !clocked(words, Math.max(seconds, Math.round(seconds * 50) / 50))) return;
    const time = (t: number) => Math.round((from + t * factor) * rate) / rate;
    const local = words.map(w => ({
      text: w.text, start: time(w.timestamp[0]!), end: time(w.timestamp[1]!),
    }));
    // Compare the unchanged outside anchors in the full pass's 20 ms
    // resolution. Never round the newly measured words to make them fit.
    const tick = (t: number) => Math.round(t * 50) / 50;
    const anchor = (first: number) => {
      const hits = local.flatMap((_, n) => [0, 1, 2].every(k => {
        const a = local[n + k], b = full[first + k];
        return a && a.text === b.text && lexical(a.text) &&
          nearby(tick(a.start), b.timestamp[0]!) && nearby(tick(a.end), b.timestamp[1]!);
      }) ? [n] : []);
      return hits.length === 1 ? hits[0] : undefined;
    };
    const left = anchor(i - 4), right = anchor(i + 2);
    if (left === undefined || right === undefined || right - left < 10 ||
        words[right + 2].timestamp[1]! > seconds) return;
    const row = local.slice(left + 3, right - 1), following = local[right - 1];
    if (row[0].text !== last.slice(0, -1) + "," || !nearby(row[0].start, cut) ||
        row[0].end <= clipped || row[0].end - clipped > .4 ||
        following.text !== full[i + 1].text || !nearby(following.end, end) ||
        following.start < stride - .08 || following.start > resume ||
        row.at(-1)!.end < stride - 1 || row.at(-1)!.end > following.start ||
        !quiet(row.at(-1)!.end + .06, resume) || new Set(row.map(w => lexical(w.text))).size < 6 ||
        row.some((w, j) => !/^ [A-Za-z]+(?:['’-][A-Za-z]+)*[.,!?;:]?$/.test(w.text) ||
          w.end - w.start < .039 || w.end - w.start > 1.5 ||
          j && (w.start < row[j - 1].end || w.start - row[j - 1].end > 1.2))) return;
    return row;
  };
  try {
    const source = await read(6, 1);
    if (!source || source[0].start !== cut ||
        source.some((w, j) => quiet(w.start, w.end) ||
          (j && !quiet(source[j - 1].end + .06, w.start - .06)))) return;
    // Keep only the original-speed clocks. Two shorter readings must
    // independently preserve every token, including articles and negation.
    for (const factor of [.95, .9]) {
      const check = await read(2, factor);
      if (!check || check.length !== source.length || check.some((w, j) => {
        const original = source[j];
        const gap = j === 1 && original.start - source[0].end > .3;
        return w.text !== original.text || !nearby(w.end, original.end) ||
          (!nearby(w.start, original.start) && !(gap && Math.abs(w.start - original.start) <= .16 &&
            quiet(Math.min(w.start, original.start), Math.max(w.start, original.start))));
      })) return;
    }
    const chunks: Chunk[] = [
      ...full.slice(0, i - 1),
      ...source.map((w): Chunk => ({ text: w.text, timestamp: [w.start, w.end] })),
      ...full.slice(i + 1),
    ];
    if (!clocked(chunks, audio.length / rate)) return;
    // Keep an independently measured restart out of the preceding cue.
    // Otherwise phrase captions can announce the next clause seconds early.
    const phraseStarts = source.flatMap((w, j) =>
      j && source[j - 1].text.endsWith(",") && w.start - source[j - 1].end >= .5 ? [w.start] : []);
    return { chunks, text: chunks.map(w => w.text).join(""), phraseStarts };
  } catch {
    return;
  }
}
