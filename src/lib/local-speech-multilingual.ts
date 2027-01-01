import { LOCAL_SPEECH_MODEL } from "@contracts/local-speech-model";
import { confirmLanguageReturn } from "./local-speech-return";
import {
  localSpeechSegments,
  type LocalSpeechOutput,
} from "./local-speech-segments";

const rate = LOCAL_SPEECH_MODEL.sampleRate;
const block = rate / 50;
type Interval = { start: number; end: number };
type Reading = { language: string; share: number };
type Chunk = NonNullable<LocalSpeechOutput["chunks"]>[number];

// These edges only partition language detection. All final words still
// require timestamps measured on the decoded audio, even for the first word.
export function speechLanguageWindows(
  audio: Float32Array
): Interval[] | undefined {
  const bins: number[] = [];
  for (let at = 0; at < audio.length; at += block) {
    const end = Math.min(at + block, audio.length);
    let sum = 0;
    for (let i = at; i < end; i++) sum += audio[i] * audio[i];
    if (!Number.isFinite(sum)) return;
    bins.push(10 * Math.log10(Math.max(1e-12, sum / (end - at))));
  }
  const sorted = bins.slice().sort((a, b) => a - b);
  const low = sorted[Math.floor(bins.length * 0.1)];
  const high = sorted[Math.floor(bins.length * 0.9)];
  if (high - low < 18 || high < -50) return;
  const quiet = Math.max(-60, Math.min(-38, low + 7, high - 20));
  const pauses: Array<Interval & { mid: number }> = [];
  for (let i = 0; i < bins.length;) {
    if (bins[i] > quiet) {
      i++;
      continue;
    }
    const start = i;
    while (i < bins.length && bins[i] <= quiet) i++;
    if (start > 0 && i < bins.length && i - start >= 20)
      pauses.push({ start, end: i, mid: ((start + i) * block) / 2 });
  }
  const windows: Interval[] = [];
  let start = 0;
  while (start < audio.length) {
    let end = audio.length;
    if (end - start > 24 * rate) {
      // Prefer a pause near ten seconds. Keep very short interjections
      // between close pauses together with the preceding context.
      const options = pauses.filter(
        p =>
          p.mid - start >= 8 * rate &&
          p.mid - start <= 24 * rate &&
          end - p.mid >= 8 * rate
      );
      if (!options.length) return;
      const distance = (p: (typeof pauses)[number]) =>
        Math.abs(p.mid - start - 10 * rate);
      const gap = options.reduce((a, b) =>
        distance(a) < distance(b) ||
        (distance(a) === distance(b) && a.end - a.start >= b.end - b.start)
          ? a
          : b
      );
      const next = options[options.indexOf(gap) + 1];
      end = next && next.start - gap.end <= 16 ? next.mid : gap.mid;
    }
    const active = bins
      .slice(Math.ceil(start / block), Math.floor(end / block))
      .filter(level => level > quiet + 6);
    if (active.length < 100) return;
    windows.push({ start, end });
    start = end;
  }
  return windows;
}

function plausiblePass(output: LocalSpeechOutput, seconds: number) {
  if (!output.text.trim() || !output.chunks?.length) return false;
  const words = localSpeechSegments(output, seconds).flatMap(
    s => s.words ?? []
  );
  if (!words.length || words[0].start > 5 || seconds - words.at(-1)!.end > 5)
    return false;
  const tokens = words.map(w => w.text.toLowerCase().replace(/\p{P}/gu, ""));
  for (const [i, word] of words.entries()) {
    if (word.end - word.start > 5 || (i && word.start - words[i - 1].end > 5))
      return false;
    // Reject a periodic decoder loop, even if its timestamps advance.
    for (let size = 1; size <= 6 && i + size * 4 <= words.length; size++) {
      if (
        tokens
          .slice(i, i + size * 3)
          .every((s, j) => s && s === tokens[i + j + size])
      )
        return false;
    }
  }
  return true;
}

/** One additional, device-only path for unusable clocks on long speech.
 * A working baseline and a user-selected language always take precedence.
 * Never splice a translated fragment into the original or keep half a pass.
 * The caller owns cancellation and the time limit. */
export async function recoverMultilingualSpeech(
  audio: Float32Array,
  baseline: LocalSpeechOutput,
  language: string,
  detect: (audio: Float32Array) => Promise<Reading>,
  transcribe: (
    audio: Float32Array,
    language: string
  ) => Promise<LocalSpeechOutput>
): Promise<LocalSpeechOutput | undefined> {
  const duration = audio.length / rate;
  if (
    duration <= 30 ||
    duration > LOCAL_SPEECH_MODEL.maxSeconds ||
    !baseline.chunks?.length ||
    !baseline.text?.trim() ||
    baseline.phraseStarts?.length
  )
    return;
  try {
    localSpeechSegments(baseline, duration);
    return;
  } catch {
    // Only attempt recovery when measured word clocks actually go backwards.
    if (
      !baseline.chunks.some((c, i, all) => {
        const [a, b] = c?.timestamp ?? [];
        const prev = all[i - 1]?.timestamp?.[1];
        return a != null && b != null && (b < a || (prev != null && prev > b));
      })
    )
      return;
  }
  const windows = speechLanguageWindows(audio);
  if (!windows || windows.length < 4) return;
  try {
    const chunks: Chunk[] = [],
      text: string[] = [],
      phraseStarts: number[] = [];
    const runs: Array<{
      language: string;
      spans: Interval[];
      consecutive: number;
      supported: boolean;
    }> = [];
    for (const w of windows) {
      const r = await detect(audio.subarray(w.start, w.end));
      if (!/^[a-z]{2,3}$/.test(r.language) || !(r.share > 0 && r.share <= 1))
        return;
      let run = runs.at(-1);
      if (!run || run.language !== r.language) {
        if (run && !run.supported) return;
        run = {
          language: r.language,
          spans: [],
          consecutive: 0,
          supported: false,
        };
        runs.push(run);
      }
      // A single weak vote never introduces a new language. Require two
      // consecutive majority votes in every unbroken run of matching winners.
      run.consecutive = r.share > 0.5 ? run.consecutive + 1 : 0;
      if (run.consecutive >= 2) run.supported = true;
      // Preserve the full recording, merging same-language neighbors only
      // inside a single decoder window.
      const last = run.spans.at(-1);
      if (last && w.end - last.start <= 27 * rate) last.end = w.end;
      else run.spans.push({ ...w });
    }
    if (
      runs.length < 2 ||
      !runs.at(-1)!.supported ||
      !runs.some(r => r.language === language)
    )
      return;
    for (const run of runs) {
      for (const span of run.spans) {
        const samples = audio.subarray(span.start, span.end);
        const part = await transcribe(samples, run.language);
        if (!plausiblePass(part, samples.length / rate)) return;
        const shift = (seconds: number) =>
          (span.start + Math.round(seconds * rate)) / rate;
        for (const [index, word] of part.chunks!.entries()) {
          const [a, b] = word.timestamp;
          if (
            a == null ||
            b == null ||
            b > samples.length / rate ||
            !word.text.trim()
          )
            return;
          if (!index || part.phraseStarts?.includes(a))
            phraseStarts.push(shift(a));
          chunks.push({ text: word.text, timestamp: [shift(a), shift(b)] });
        }
        text.push(part.text.trim());
      }
    }
    const recovered = { text: text.join(" "), chunks, phraseStarts };
    localSpeechSegments(recovered, duration);
    return confirmLanguageReturn(audio, recovered, runs.map(r => r.language), detect, transcribe);
  } catch {
    return;
  }
}
