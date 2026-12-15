import { LOCAL_SPEECH_MODEL } from "@contracts/local-speech-model";
import { measureSpeechCutBoundaries } from "@contracts/speech-cut-boundaries";
import {
  localSpeechSegments,
  type LocalSpeechOutput,
} from "./local-speech-segments";

const rate = LOCAL_SPEECH_MODEL.sampleRate;
const block = rate / 50;

// Require exactly two sustained regions with a long, very quiet gap.
// The margins supply decoder context, never word or edit boundaries.
function isolatedTurns(audio: Float32Array) {
  const turns: { start: number; end: number }[] = [];
  for (let i = 0; i < audio.length; i += block) {
    const end = Math.min(i + block, audio.length);
    if (!audio.subarray(i, end).some(sample => Math.abs(sample) > 0.004))
      continue;
    const last = turns.at(-1);
    if (!last || i - last.end >= 1.25 * rate) {
      if (turns.length === 2) return;
      turns.push({ start: i, end });
    } else last.end = end;
  }
  if (turns.length !== 2 || turns.some(t => t.end - t.start < rate)) return;
  return turns.map(t => {
    const from = Math.max(0, t.start - 16 * block);
    const to = Math.min(audio.length, t.end + 16 * block);
    return { offset: from / rate, samples: audio.subarray(from, to), from, to };
  });
}

/** Recover only when all published word timings would collapse to one
 * instant. Keep the failed full-pass text as an independent cross-check.
 * A valid transcript, explicit language or ambiguous split stays untouched. */
export async function recoverSeparatedTurns(
  audio: Float32Array,
  baseline: LocalSpeechOutput,
  language: string,
  detect: (samples: Float32Array) => Promise<string>,
  transcribe: (
    samples: Float32Array,
    language: string
  ) => Promise<LocalSpeechOutput>
): Promise<LocalSpeechOutput | undefined> {
  const at = baseline.chunks?.[0]?.timestamp?.[0];
  if (
    audio.length > 30 * rate ||
    at == null ||
    !Number.isFinite(at) ||
    !baseline.text.trim() ||
    !baseline.chunks?.every(
      c => c.timestamp?.[0] === at && c.timestamp[1] === at
    )
  )
    return;
  const turns = isolatedTurns(audio);
  if (!turns) return;
  const languages = [
    await detect(turns[0].samples),
    await detect(turns[1].samples),
  ];
  if (languages[0] === languages[1] || !languages.includes(language)) return;
  const chunks: NonNullable<LocalSpeechOutput["chunks"]> = [];
  const text: string[] = [];
  const phraseStarts: number[] = [];
  for (const [i, turn] of turns.entries()) {
    let { offset, samples } = turn;
    let output = await transcribe(samples, languages[i]);
    // A clipped context can merge two words even when the full pass heard
    // both. Only on the corroborating turn, try one more acoustic reading
    // with an extra 160 ms of silence context on either side. The two
    // windows remain disjoint even at the minimum 1.25 s separation.
    if (
      languages[i] === language &&
      output.text.trim() !== baseline.text.trim()
    ) {
      const from = Math.max(0, turn.from - 8 * block);
      const to = Math.min(audio.length, turn.to + 8 * block);
      if (from === turn.from && to === turn.to) return;
      samples = audio.subarray(from, to);
      if ((await detect(samples)) !== language) return;
      output = await transcribe(samples, language);
      offset = from / rate;
    }
    const seconds = samples.length / rate;
    if (
      !output.text.trim() ||
      !output.chunks?.length ||
      (languages[i] === language && output.text.trim() !== baseline.text.trim())
    )
      return;
    // Validate each crop independently so a bad timestamp in the first
    // response cannot be hidden by the longer source duration.
    const words = localSpeechSegments(output, seconds).flatMap(
      s => s.words ?? []
    );
    if (!words.length) return;
    // Keep source clocks intact. Isolate a reply or a measured restart so
    // the caption display can apply its usual waveform check to that edge.
    phraseStarts.push(offset + words[0].start);
    const peaks = new Float32Array(Math.ceil(samples.length / block));
    for (let j = 0; j < samples.length; j++) {
      const bin = Math.floor(j / block);
      peaks[bin] = Math.max(peaks[bin], Math.abs(samples[j]));
    }
    for (const hint of measureSpeechCutBoundaries("", words, {
      peaks,
      duration: seconds,
    })) {
      if (hint.cutIn !== undefined && hint.cutIn - hint.wordStart >= 0.35)
        phraseStarts.push(offset + hint.wordStart);
    }
    for (const c of output.chunks) {
      const [start, end] = c.timestamp;
      if (start == null || end == null || end > seconds) return;
      chunks.push({ text: c.text, timestamp: [offset + start, offset + end] });
    }
    text.push(output.text.trim());
  }
  return { text: text.join(" "), chunks, phraseStarts };
}
