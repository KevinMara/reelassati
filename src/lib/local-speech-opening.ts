import { LOCAL_SPEECH_MODEL } from "@contracts/local-speech-model";
import { captionPeriodicity } from "./caption-pulse";
import { localSpeechSegments, type LocalSpeechOutput } from "./local-speech-segments";

const rate = LOCAL_SPEECH_MODEL.sampleRate, block = rate / 50;

function opening(output: LocalSpeechOutput, duration: number) {
  const words = output.chunks;
  if (!words || words.length < 5 || words[0].timestamp[0] !== 0 ||
      words.map(w => w.text).join("") !== output.text) return;
  let previous = 0;
  for (const [i, w] of words.entries()) {
    const [a, b] = w.timestamp;
    if (a == null || b == null || !(a >= previous && b > a && b <= duration)) return;
    if (i < 5 && (a !== previous || (i && b - a > .8) ||
        !(i ? /^ [a-z]+$/ : /^ [A-Z][a-z]{1,6}$/).test(w.text) ||
        /^ (?:no\w*|never|neither|cannot|without|hardly|barely|seldom|unless|except)$/i.test(w.text))) return;
    previous = b;
  }
  const first = words.slice(0, 5);
  if (new Set(first.map(w => w.text.toLowerCase())).size !== first.length) return;
  return words;
}

// Only a long, very quiet lead followed by a distinct pitched attack.
// Keep at least 120 ms ahead of the attack for quiet consonants. Any
// earlier measured signal or gradual rise should leave the old clock alone.
function cleanLead(audio: Float32Array, end: number) {
  const ticks = Math.round(end * 50);
  const levels = new Float32Array(ticks);
  for (let i = 0; i < ticks; i++) {
    let square = 0;
    for (let n = i * block; n < (i + 1) * block; n++) square += audio[n] ** 2;
    levels[i] = Math.sqrt(square / block);
  }
  const attack = levels.findIndex(v => v >= .003);
  const lead = attack - 6;
  if (lead < 60 || ticks - attack < 7 || ticks - attack > 20 ||
      levels.subarray(0, lead).some(v => !(v < .0008)) ||
      audio.subarray(0, lead * block).some(v => !(Math.abs(v) < .006)) ||
      levels.subarray(attack).some(v => !(v >= .003)) ||
      Math.max(...levels.subarray(attack, attack + 6)) < .025 ||
      Math.max(...levels.subarray(attack)) < .05) return;
  const pitch = new Uint8Array(ticks);
  captionPeriodicity(pitch, audio.subarray(0, ticks * block), rate, attack * block, (attack + 4) * block);
  if (pitch.subarray(attack, attack + 4).some(v => v < 70)) return;
  return lead;
}

/** A decoder may attach a quiet opening to the first word. Confirm the
 * opening on two unprompted crops, ending the second after a complete
 * sentence. Use a corroborated crop edge without changing sound or text. */
export async function confirmSpeechOpening(
  audio: Float32Array, baseline: LocalSpeechOutput, language: string,
  read: (samples: Float32Array) => Promise<LocalSpeechOutput>
): Promise<LocalSpeechOutput> {
  const duration = audio.length / rate;
  const end = baseline.chunks?.[0]?.timestamp?.[1];
  if (language !== "en" || end == null || !(end >= 1.5 && end <= 4) ||
      duration > LOCAL_SPEECH_MODEL.maxSeconds || duration < 7) return baseline;
  try {
    const words = opening(baseline, duration);
    const lead = words && cleanLead(audio, end);
    if (!words || lead === undefined) return baseline;
    const start = lead / 50;
    // Do not infer the onset from an isolated tone or an otherwise
    // empty opening. Each following anchor needs actual signal as well.
    for (const w of words.slice(1, 5)) {
      const part = audio.subarray(Math.round(w.timestamp[0]! * rate), Math.round(w.timestamp[1]! * rate));
      if (!part.some(v => Math.abs(v) > .04)) return baseline;
    }
    const index = words.findIndex(w => /[.!?]$/.test(w.text));
    if (index < 5 || index + 1 >= words.length) return baseline;
    const finish = words[index].timestamp[1]!, next = words[index + 1].timestamp[0]!;
    const stop = Math.round((finish + next) * rate / 2);
    if (next - finish < .4 || finish - start < 4 || stop / rate - start > 8 ||
        audio.subarray(Math.round((finish + .1) * rate), stop).some(v => !(Math.abs(v) < .006)))
      return baseline;
    const prior = localSpeechSegments(baseline, duration);
    if (prior.length < 2 || prior[0].end - start < .6) return baseline;
    const chunks = words.slice();
    chunks[0] = { ...chunks[0], timestamp: [start, end] };
    // A shorter first cue must not draw later words forward or reflow
    // unrelated captions. Keep the prior measured second cue boundary.
    const phraseStarts = [...new Set([prior[1].start, ...(baseline.phraseStarts ?? [])])];
    const candidate = { ...baseline, chunks, phraseStarts };
    const after = localSpeechSegments(candidate, duration);
    if (after.length !== prior.length || prior.some((s, i) =>
      s.text !== after[i].text || s.end !== after[i].end ||
      after[i].start !== (i ? s.start : start))) return baseline;

    const from = (lead - 10) * block;
    for (const [a, b] of [[from, from + 4 * rate], [lead * block, stop]]) {
      const crop = opening(await read(audio.subarray(a, b)), (b - a) / rate);
      if (!crop || (b === stop ? crop.length !== index + 1 : crop.length > index) ||
          crop.some((w, j) => w.text !== words[j].text ||
            (j && Math.abs(w.timestamp[0]! + a / rate - words[j].timestamp[0]!) > .08001) ||
            Math.abs(w.timestamp[1]! + a / rate - words[j].timestamp[1]!) >
              (j ? .08001 : .04001))) return baseline;
    }
    return candidate;
  } catch {
    return baseline;
  }
}
