import { LOCAL_SPEECH_MODEL } from "@contracts/local-speech-model";
import { captionPeriodicity } from "./caption-pulse";
import type { LocalSpeechOutput } from "./local-speech-segments";

type Detection = { language: string; share: number };
const rate = LOCAL_SPEECH_MODEL.sampleRate, block = rate / 50;

function phrase(output: LocalSpeechOutput, seconds: number) {
  const words = output.chunks;
  if (!words || output.phraseStarts?.length || words.length < 2 || words.length > 3 ||
      words.map(w => w.text).join("") !== output.text) return;
  let previous = 0;
  for (const word of words) {
    const [a, b] = word.timestamp;
    if (a == null || (previous ? a !== previous : !(a >= 0 && a <= .04)) ||
        b == null || !(b > a && b <= seconds) ||
        !/^ [A-Za-z]+[.!?]?$/.test(word.text)) return;
    previous = b;
  }
  return { first: words[0].timestamp[1]!, last: previous, pair: words.length === 2 };
}

/** A brief reply can swallow an earlier voice. A low language vote or a
 * signal outside the transcript alone is not enough. Require a quiet
 * boundary, evidence of voice on both sides, and two later readings of the
 * very same phrase with a very different first word. Both must put the
 * reply at the same end or well beyond the claimed speech.
 * Withhold the uncertain clocks. Never substitute the isolated reply. */
export async function conflictingReply(
  audio: Float32Array, full: LocalSpeechOutput, detected: Detection,
  detect: (clip: Float32Array) => Promise<Detection>,
  read: (clip: Float32Array) => Promise<LocalSpeechOutput>
) {
  const seconds = audio.length / rate;
  if (detected.language !== "en" || !(detected.share > 0 && detected.share <= 1) ||
      seconds < 1.8 || seconds > 5) return false;
  const clocks = phrase(full, seconds);
  if (!clocks || clocks.first < .2 || clocks.first > 1.6 ||
      seconds - clocks.last < .6) return false;
  const samples = audio.subarray(0, Math.floor(audio.length / block) * block);
  const bins = new Uint8Array(samples.length / block);
  const at = Math.round(clocks.first * 50);
  // Only test a separate later occurrence on a stronger language vote
  // if the *entire* second word sits in near silence. Require both reads
  // to reproduce it after the purported end, with measured clocks.
  const endBin = Math.ceil(Math.round(clocks.last * rate) / block);
  const last = samples.subarray(Math.round(clocks.first * rate), Math.round(clocks.last * rate));
  const displaced = clocks.pair && last.length >= rate * .18 &&
    last.every(v => Math.abs(v) < .016) &&
    last.reduce((sum, v) => sum + v * v, 0) < last.length * .0032 ** 2;
  if (!displaced && (clocks.first < .6 || detected.share >= .5)) return false;
  const room = samples.subarray((at + 2) * block, (at + 10) * block);
  if (!displaced && room.some(v => !Number.isFinite(v) || Math.abs(v) > .016)) return false;
  captionPeriodicity(bins, samples, rate, 0, samples.length);
  const late = endBin + 12;
  if (bins.subarray(late).filter(v => v >= 75).length < 8) return false;
  const lead = bins.subarray(0, at).filter(v => v >= 75).length;
  if (displaced) {
    if (lead < 2 || bins.subarray(at, endBin - 1).some(v => v >= 70)) return false;
  } else {
    if (lead < 6) return false;
    const before = await detect(samples.subarray(0, (at + 5) * block));
    if (!(before.share > 0 && before.share < .5)) return false;
  }
  let second: number | undefined, finish: number | undefined;
  const from = displaced ? endBin : at + 5;
  for (const start of [from, from + 4]) {
    const suffix = audio.subarray(start * block);
    const vote = await detect(suffix);
    if (vote.language !== detected.language || !(vote.share >= .7 && vote.share <= 1)) return false;
    const pass = await read(suffix);
    const local = phrase(pass, suffix.length / rate);
    if (!local || pass.text !== full.text) return false;
    const join = local.first + start / 50, end = local.last + start / 50;
    if (join - clocks.first < .4 ||
        (displaced ? join - clocks.last < .2 :
          Math.abs(end - clocks.last) > .04001 && join - clocks.last < .2) ||
        (second !== undefined && Math.abs(join - second) > .04001) ||
        (finish !== undefined && Math.abs(end - finish) > .04001)) return false;
    second = join;
    finish = end;
  }
  return true;
}
