import { LOCAL_SPEECH_MODEL } from "@contracts/local-speech-model";
import { localSpeechSegments, type LocalSpeechOutput } from "./local-speech-segments";

type Chunk = NonNullable<LocalSpeechOutput["chunks"]>[number];
type Detect = (samples: Float32Array) => Promise<{language: string; share: number}>;
type Read = (samples: Float32Array, language: string) => Promise<LocalSpeechOutput>;
const rate = LOCAL_SPEECH_MODEL.sampleRate;
const step = rate / 50;
const sample = (seconds: number) => Math.round(seconds * rate);
const close = (x: number, y: number) => Math.abs(x - y) <= .080001;

function energy(audio: Float32Array, a: number, b: number) {
  const values: number[] = [];
  for (let at = Math.ceil(a * 50) * step; at + step <= sample(b); at += step) {
    let sum = 0;
    for (let i = at; i < at + step; i++) sum += audio[i] * audio[i];
    if (!Number.isFinite(sum)) return [];
    values.push(10 * Math.log10(Math.max(1e-12, sum / step)));
  }
  return values;
}

// Use a quiet boundary only to isolate the acoustic readings. A boundary
// can never by itself identify speech, a language or a caption clock.
function pause(audio: Float32Array, from: number, to: number) {
  const levels = energy(audio, from, to);
  let edge: number | undefined;
  for (let i = 0; i < levels.length;) {
    if (levels[i] > -42) { i++; continue; }
    const first = i;
    while (i < levels.length && levels[i] <= -42) i++;
    if (i - first < 5) continue;
    if (edge !== undefined) return;
    edge = (Math.ceil(from * 50) + (first + i) / 2) / 50;
  }
  return edge;
}

async function hear(
  audio: Float32Array, start: number, end: number, prior: Set<string>,
  detect: Detect, read: Read
) {
  const clip = audio.subarray(sample(start), sample(end));
  const { language, share } = await detect(clip);
  if (!prior.has(language) || !(share >= .85 && share <= 1)) return;
  const output = await read(clip, language);
  const words = output.chunks;
  if (output.phraseStarts?.length || !words?.length || words.length > 4 ||
      words.map(w => w.text).join("").trim() !== output.text.trim()) return;
  const chunks: Chunk[] = [];
  for (const [i, w] of words.entries()) {
    const [a, b] = w.timestamp;
    if (a == null || b == null || !(a >= 0 && b > a && b <= clip.length / rate) ||
        (i && a !== words[i - 1].timestamp[1]) ||
        !/^ \p{Script=Latin}[\p{Script=Latin}\p{M}]*\.?$/u.test(w.text) ||
        /^(no|non|never|not|nunca|ni|sin|nein|nicht|sans|pas)\.?$/i.test(w.text.trim())) return;
    const time = (t: number) => (sample(start) + sample(t)) / rate;
    chunks.push({ text: w.text, timestamp: [time(a), time(b)] });
  }
  if (new Set(words.map(w => w.text.toLowerCase().replace(/\.$/, ""))).size !== words.length)
    return;
  return { language, chunks };
}

/** A multilingual recovery can translate two brief returns into its final
 * script. Only consider detached one-word sentences in that script. Two
 * independently detected, previously sustained languages must each agree
 * on two different unprompted source crops. Keep the whole prior result
 * if either reading is missing, ambiguous or would overlap earlier words. */
export async function confirmLanguageReturn(
  audio: Float32Array, full: LocalSpeechOutput, languages: string[],
  detect: Detect, read: Read
): Promise<LocalSpeechOutput> {
  const prior = new Set(languages);
  prior.delete(languages.at(-1)!);
  const words = full.chunks;
  if (prior.size < 2 || !words || words.length < 3) return full;
  const [before, first, last] = words.slice(-3);
  const [a, b] = first.timestamp, [c, d] = last.timestamp;
  const previous = before.timestamp[1], end = audio.length / rate;
  if (a == null || b == null || c == null || d == null || previous == null ||
      !/[.!?]$/.test(before.text) ||
      ![first, last].every(w => /^ \p{Lu}\p{Ll}{4,18}\.$/u.test(w.text) &&
        !/\p{Script=Latin}/u.test(w.text)) ||
      !(previous + .24 <= a && a + .3 <= b && b + .12 <= c && c + .3 <= d &&
        b - a <= 1.5 && d - c <= 1.5 && end - d >= .5 && end - a <= 3.2) ||
      full.phraseStarts?.some(t => t >= a)) return full;
  const edge = pause(audio, b, c);
  if (edge === undefined || !pause(audio, previous, a) || !pause(audio, d, end) ||
      energy(audio, a, b).filter(x => x > -36).length < 12 ||
      energy(audio, c, d).filter(x => x > -36).length < 12) return full;
  try {
    const chosen: Chunk[] = [];
    for (const [i, windows] of [
      [[a, edge], [a - .08, edge + .04]],
      [[edge, d + .4], [edge - .04, end]],
    ].entries()) {
      const primary = await hear(audio, windows[0][0], windows[0][1], prior, detect, read);
      if (!primary || (i === 0 ? primary.chunks.length !== 1 : primary.chunks.length < 2))
        return full;
      const check = await hear(audio, windows[1][0], windows[1][1], prior, detect, read);
      if (!check || check.language !== primary.language || check.chunks.length !== primary.chunks.length ||
          check.chunks.some((w, j) => w.text !== primary.chunks[j].text ||
            !close(w.timestamp[0]!, primary.chunks[j].timestamp[0]!) ||
            !close(w.timestamp[1]!, primary.chunks[j].timestamp[1]!))) return full;
      prior.delete(primary.language);
      if (!i) {
        // Keep the entire earlier single-word unit, including its release.
        const [x, y] = primary.chunks[0].timestamp;
        if (!close(x!, a) || y! < a + .3 || y! > b || b - y! > .4) return full;
        chosen.push({ ...first, text: primary.chunks[0].text });
      } else {
        const x = primary.chunks[0].timestamp[0]!, y = primary.chunks.at(-1)!.timestamp[1]!;
        if (x < b || Math.abs(c - x) > .2 || Math.abs(d - y) > .16) return full;
        chosen.push(...primary.chunks);
      }
    }
    const chunks = [...words.slice(0, -2), ...chosen];
    const updated = {
      text: chunks.map(w => w.text).join("").trim(), chunks,
      phraseStarts: [...(full.phraseStarts ?? []), a, chosen[1].timestamp[0]!],
    };
    localSpeechSegments(updated, end);
    return updated;
  } catch {
    return full;
  }
}
