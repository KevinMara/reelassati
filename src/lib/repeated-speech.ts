import type { TranscriptSegment } from "@contracts/workspace";

type Span = { start: number; end: number };
type Pcm = Pick<AudioBuffer, "sampleRate" | "numberOfChannels" | "length" | "getChannelData">;

/** Source seconds only. No permission to change a project or to delete a picture. */
export interface RepeatedSpeechEvidence {
  first: Span;
  second: Span;
  remove: Span;
  delay: number;
  correlation: number;
}

const normalize = (text: string) => text.normalize("NFC").trim().replace(/\s+/gu, " ");

function timedWords(s: TranscriptSegment) {
  const words = s.words;
  if (!Array.isArray(words) || words.length < 5 || words.length > 16 ||
      s.end - s.start < 1.2 || s.end - s.start > 5 || s.emphasis ||
      !/[.。]$/u.test(s.text.trim())) return;
  let previous = s.start;
  const tokens: string[] = [];
  for (const w of words) {
    if (!w || !Number.isFinite(w.start) || !Number.isFinite(w.end) ||
        w.start < previous || w.start - previous > .2 || w.end <= w.start ||
        w.end > s.end || typeof w.text !== "string" || w.text.length > 80) return;
    const token = normalize(w.text);
    if (!/[\p{L}\p{N}]/u.test(token)) return;
    tokens.push(token);
    previous = w.end;
  }
  if (words[0].start - s.start > .02 || s.end - previous > .02 ||
      new Set(tokens).size < 4 || tokens.join(" ") !== normalize(s.text)) return;
  return words;
}

/** One isolated adjacent pair only. No fuzzy text, paraphrase or token deletion. */
function candidate(segments: readonly TranscriptSegment[]) {
  if (!Array.isArray(segments) || segments.length < 2 || segments.length > 256) return;
  let found: number | undefined;
  let previous = 0;
  for (let i = 0; i < segments.length; i++) {
    const s: TranscriptSegment = segments[i];
    if (!s || typeof s.text !== "string" || !s.text.trim() || s.text.length > 1024 ||
        !Number.isFinite(s.start) || !Number.isFinite(s.end) ||
        s.start < previous || s.end <= s.start) return;
    if (s.words && (!Array.isArray(s.words) || s.words.length > 128 ||
        s.words.some(w => !w || !(s.start <= w.start && w.start < w.end && w.end <= s.end)))) return;
    previous = s.end;
    if (!i) continue;
    const a = segments[i - 1];
    if (normalize(a.text) !== normalize(s.text)) continue;
    if (found !== undefined || s.start - a.end < .24 || s.start - a.end > 1.5 ||
        a.speaker !== s.speaker || a.sourceClipId !== s.sourceClipId || a.id === s.id) return;
    const first = timedWords(a), second = timedWords(s);
    if (!first || !second || first.length !== second.length ||
        first.some((w,j) => normalize(w.text) !== normalize(second[j].text) ||
          Math.abs(w.start - a.start - (second[j].start - s.start)) > .36 ||
          Math.abs(w.end - a.start - (second[j].end - s.start)) > .36)) return;
    found = i;
  }
  if (found === undefined) return;
  const a = segments[found - 1], b = segments[found];
  if (segments.filter(s => normalize(s.text) === normalize(a.text)).length !== 2) return;
  return { a, b, before: segments[found - 2], after: segments[found + 1] };
}

export function repeatedSpeechCandidate(segments: readonly TranscriptSegment[]) {
  return !!candidate(segments);
}

// Measure every channel, including stereo side information. Do not equate
// a silent downmix or equal display peaks with duplicate PCM.
function activity(channels: Float32Array[], left: number, right: number) {
  let first = right, last = left;
  for (const samples of channels) {
    for (let i = left; i < right; i++) {
      const value = Math.abs(samples[i]);
      if (!(value < .999)) return;
      if (value > .0005) {
        first = Math.min(first, i);
        last = Math.max(last, i + 1);
      }
    }
  }
  if (first < last) return { start: first, end: last };
}

// A timestamp midpoint can still land in the end of the first word group.
function quietSplit(channels: Float32Array[], rate: number, a: number, b: number) {
  const guard = Math.ceil(.10 * rate);
  let count = 0;
  for (let i = Math.ceil(a * rate); i < Math.floor(b * rate); i++) {
    if (Math.abs(channels[0][i]) <= .0005 &&
        (!channels[1] || Math.abs(channels[1][i]) <= .0005)) count++;
    else count = 0;
    if (count === 2 * guard) return i + 1 - guard;
  }
}

function dotScore(x: Float32Array, start: number, end: number, shift: number, stride: number) {
  let aa = 0, ab = 0, bb = 0;
  for (let i = start; i < end; i += stride) {
    const j = i + shift;
    // Smooth only while finding the fractional delay. Verify the raw signal below.
    const a = x[i - 1] + 2 * x[i] + x[i + 1];
    const b = x[j - 1] + 2 * x[j] + x[j + 1];
    aa += a * a;
    ab += a * b;
    bb += b * b;
  }
  return ab / Math.sqrt(aa * bb || 1);
}

function sampleDelay(x: Float32Array, a: Span, b: Span, rate: number) {
  const estimate = Math.round(((b.start - a.start) + (b.end - a.end)) / 2);
  const radius = Math.ceil(rate * .016);
  const stride = Math.max(1, Math.ceil((a.end - a.start) / 192));
  let best = 0, lag = 0;
  for (let d = estimate - radius; d <= estimate + radius; d++) {
    const score = dotScore(x, a.start, a.end, d, stride);
    if (score > best) { lag = d; best = score; }
  }
  if (best < .96) return;
  const left = dotScore(x, a.start, a.end, lag - 1, 1);
  const center = dotScore(x, a.start, a.end, lag, 1);
  const right = dotScore(x, a.start, a.end, lag + 1, 1);
  const peak = 2 * center - left - right;
  if (peak < .0001 || center < Math.max(left, right)) return;
  return lag + .5 * (right - left) / peak;
}

// One source-sample offset often lands between samples after browser resampling.
// A short windowed sinc prevents high consonants from disappearing in a linear blend.
function interpolation(delay: number) {
  const fraction = delay - Math.round(delay);
  if (Math.abs(fraction) < .005) return [1];
  const taps = Array.from({ length: 21 }, (_, i) => {
    const w = Math.PI * (i - 10 - fraction);
    return Math.sin(w) / w * (.5 + .5 * Math.cos(w / 11));
  });
  const sum = taps.reduce((a, b) => a + b, 0);
  return taps.map(t => t / sum);
}

function verifyChannel(x: Float32Array, from: number, to: number, delay: number, rate: number) {
  const taps = interpolation(delay);
  const offset = Math.round(delay) - Math.floor(taps.length / 2);
  // Whole-phrase correlation alone can miss a clipped or changed final word.
  const block = Math.round(rate * .025);
  let aa = 0, ab = 0, bb = 0, quiet = 0, voiced = 0;
  for (let i = from; i < to; i += block) {
    const end = Math.min(i + block, to);
    let sum = 0, error = 0;
    for (let j = i; j < end; j++) {
      const a = x[j];
      let b = 0;
      if (taps.length === 1) b = x[j + offset];
      else for (let k = 0; k < taps.length; k++) b += taps[k] * x[j + offset + k];
      sum += a * a;
      ab += a * b;
      bb += b * b;
      error += (a - b) ** 2;
    }
    const rms = Math.sqrt(sum / (end - i));
    if (Math.sqrt(error / (end - i)) > .00085 + .12 * rms) return;
    if (i - from > .1 * rate && to - end > .1 * rate && rms < .012) quiet++;
    if (rms > .025) voiced++;
    aa += sum;
  }
  const score = ab / Math.sqrt(aa * bb);
  if (quiet < 2 || voiced < 16 || Math.sqrt(aa / (to - from)) < .018 ||
      Math.abs(Math.sqrt(bb / aa) - 1) > .03 || !(score >= .9994)) return;
  return Math.min(score, 1);
}

/** Call only with fresh, untrimmed source channels and its own eligible word clocks.
 * This signal check does not establish intent, rights, picture or mix eligibility.
 * Keep ambiguity, decoder failures and unavailable quiet handles non-actionable.
 */
export function repeatedSpeechEvidence(
  segments: readonly TranscriptSegment[],
  audio: Pcm,
  sourceDuration: number
): RepeatedSpeechEvidence | undefined {
  const match = candidate(segments);
  if (!match || !audio) return;
  const { a, b, before, after } = match;
  const rate = audio.sampleRate;
  if (!Number.isInteger(rate) || rate < 8000 || rate > 48000 ||
      !Number.isFinite(sourceDuration) || sourceDuration <= 0 || sourceDuration > 300 ||
      !Number.isSafeInteger(audio.length) || Math.abs(audio.length / rate - sourceDuration) > .08 ||
      ![1, 2].includes(audio.numberOfChannels) || segments[segments.length - 1].end > sourceDuration + .02) return;
  const channels: Float32Array[] = [];
  try {
    for (let i = 0; i < audio.numberOfChannels; i++) {
      const samples = audio.getChannelData(i);
      if (!(samples instanceof Float32Array) || samples.length !== audio.length) return;
      channels.push(samples);
    }
  } catch {
    return;
  }

  const left = Math.ceil(Math.max(0, before?.end ?? 0, a.start - .5) * rate);
  const mid = quietSplit(channels, rate, a.end, b.start);
  if (mid === undefined) return;
  const right = Math.min(audio.length, Math.floor(Math.min(after?.start ?? sourceDuration, b.end + .6) * rate));
  const x = activity(channels, left, mid);
  const y = activity(channels, mid, right);
  if (!x || !y || x.start - left < .1 * rate || right - y.end < .1 * rate ||
      y.start - x.end < .24 * rate || Math.abs(x.end - x.start - (y.end - y.start)) > .035 * rate) return;
  for (const [speech, measured] of [[a, x], [b, y]] as const) {
    if (Math.abs(speech.start - measured.start / rate) > .28 ||
        Math.abs(speech.end - measured.end / rate) > .30) return;
  }

  const lag = sampleDelay(channels[0], x, y, rate);
  if (lag === undefined) return;
  // Include each measured edge from either recording and the quiet handles.
  const start = Math.floor(Math.min(x.start, y.start - lag));
  const end = Math.ceil(Math.max(x.end, y.end - lag));
  const pad = Math.round(.045 * rate);
  if (start - pad < left || end + lag + pad > right) return;
  let correlation = 1;
  for (const samples of channels) {
    const score = verifyChannel(samples, start - pad, end + pad, lag, rate);
    if (score === undefined) return;
    correlation = Math.min(correlation, score);
  }

  const delay = lag / rate;
  const first = { start: start / rate, end: end / rate };
  const second = { start: first.start + delay, end: first.end + delay };
  const kept = Math.max(a.end, first.end);
  const next = Math.min(b.start, second.start);
  const seam = Math.round((kept + next) * 500) / 1000;
  const remove = { start: seam, end: Math.round((seam + delay) * 1000) / 1000 };
  if (remove.start - kept < .10 || next - remove.start < .10 ||
      remove.end - Math.max(b.end, second.end) < .10 ||
      right / rate - remove.end < .09) return;
  return { first, second, remove, delay, correlation };
}
