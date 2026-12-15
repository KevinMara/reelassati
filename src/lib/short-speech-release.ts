import { LOCAL_SPEECH_MODEL } from "@contracts/local-speech-model";
import type { ShortClipCandidate, ShortClipPreset } from "@contracts/short-clips";
import type { SourceSpeech } from "@contracts/source-speech";
import { normalizeTranscriptWords } from "@contracts/transcript-timing";
import type { Asset } from "@contracts/workspace";
import { SPEECH_HANDLE } from "./speech-cut-safety";
import { boundedSource, TIMELINE_MEDIA_LIMITS } from "./timeline-media";

// Only an automatic, speech-derived proposal at the very last word of a
// verified local recording can qualify. Preserve imported or reviewed times.
export function shortReleaseTarget(
  asset: Asset, speech: SourceSpeech | undefined,
  suggestions: readonly ShortClipCandidate[], preset: ShortClipPreset
) {
  const p = speech?.provenance;
  const duration = asset.duration;
  if (
    !duration || duration > TIMELINE_MEDIA_LIMITS.audioSeconds ||
    asset.status !== "ready" || !asset.size || asset.size > TIMELINE_MEDIA_LIMITS.audioBytes ||
    !speech || speech.assetId !== asset.id || speech.range ||
    !p?.recordId || p.origin !== "ai-assisted" || p.operation !== "transcription" ||
    p.provider !== "Local browser" || p.model !== LOCAL_SPEECH_MODEL.id ||
    p.marking?.status !== "verified" ||
    (p.humanReview && p.humanReview.status !== "not-reviewed")
  ) return;
  const last = speech.segments.at(-1);
  const word = last && normalizeTranscriptWords(last.text, last.words)?.at(-1);
  if (
    !last || !word || word.end !== last.end ||
    word.end - word.start < 0.26 || word.end - word.start > 0.8 ||
    word.start < last.start || word.end < 0.3 || duration - word.end < 0.6 ||
    speech.segments.some(s => s.end > word.end || s.words?.some(w => w.end > word.end))
  ) return;
  const item = suggestions.find(c => c.evidence === "speech" && c.end === word.end);
  if (!item || item.start > word.start ||
      item.end - item.start + 0.35 > (preset === "interview" ? 75 : 60) ||
      suggestions.some(c => c !== item && c.start >= item.end && c.start < item.end + 0.35)
  ) return;
  return { id: item.id, start: word.start, end: word.end, record: p.recordId };
}

function cosine(a: Float32Array, b: Float32Array) {
  let aa = 0, bb = 0, dot = 0;
  for (let i = 0; i < a.length; i++) {
    aa += a[i] ** 2;
    bb += b[i] ** 2;
    dot += a[i] * b[i];
  }
  return dot / Math.sqrt(aa * bb);
}

// Require compatible periodicity and spectral shape in the two central
// 60 ms windows. Shared loudness alone can equally well describe an effect.
function voicedPart(x: Float32Array) {
  let peak = 0, sum = 0, period = 0, best = 0;
  for (const v of x) {
    sum += v * v;
    peak = Math.max(peak, Math.abs(v));
  }
  const rms = Math.sqrt(sum / x.length);
  if (!(rms >= 0.025 && peak > 2 * rms && peak < 6 * rms)) return;
  for (let lag = 25; lag <= 92; lag++) {
    const r = cosine(x.subarray(lag), x);
    if (r > best) { best = r; period = lag; }
  }
  if (best < 0.8 || best > 0.985) return;
  const d = x.subarray(1).map((v, i) => v - x[i]);
  const shape = Float32Array.from(
    { length: 16 }, (_, i) => cosine(d.subarray(i + 1), d)
  );
  return { rms, period, shape };
}

// Read just the end of the word and 500 ms after it. A stable, lower-level
// stereo bed must remain under the quieter closure and after the last vowel.
export function stereoShortEnd(
  left: Float32Array, right: Float32Array,
  word: { start: number; end: number }
) {
  const rate = 8000, block = 160, edge = 12;
  const base = Math.round(word.end * rate) - edge * block;
  const mid = new Float32Array(37 * block);
  if (base < 0 || left.length !== right.length || base + mid.length > left.length) return;
  const bins: { voice: number; side: number }[] = [];
  for (let i = 0; i < mid.length; i += block) {
    let m = 0, s = 0;
    for (let j = i; j < i + block; j++) {
      const a = left[base + j], b = right[base + j];
      mid[j] = (a + b) / 2;
      m += mid[j] ** 2;
      s += ((a - b) / 2) ** 2;
    }
    bins.push({ voice: Math.sqrt(m / block), side: Math.sqrt(s / block) });
  }
  const sides = bins.map(x => x.side);
  const low = Math.min(...sides), high = Math.max(...sides);
  if (!(low >= 0.001 && high <= 0.03 && high < low * 2.5)) return;
  const voiced = (i: number) => bins[i].voice > Math.max(0.025, bins[i].side * 3);
  const bed = (i: number) => bins[i].voice < Math.min(0.025, bins[i].side * 2.5);
  if (!bed(edge - 1) || !bed(edge)) return;
  let first = edge, last = edge;
  while (first && !voiced(first - 1)) first--;
  while (last < bins.length && !voiced(last)) last++;
  if (last - first > 8 || last - edge > 5 || last - edge < 2 || first < 3) return;
  let from = first, to = last;
  while (from && voiced(from - 1)) from--;
  while (to < bins.length && voiced(to)) to++;
  if (first - from < 3 || to - last < 5 || to - last > 8 || to - edge > 13) return;
  for (let i = to; i < bins.length; i++) if (!bed(i)) return;
  // A stop releases before voicing resumes. Without a local burst in the
  // quieter interval, a second vowel could belong to an unrelated phrase.
  const attack = (a: number, b: number) => {
    let peak = 0;
    for (let i = a * block + 1; i < b * block; i++)
      peak = Math.max(peak, Math.abs(mid[i] - mid[i - 1]));
    return peak;
  };
  if (attack(last - 2, last) < Math.max(0.03, 2.5 * attack(edge - 1, edge + 1))) return;
  // Require a soft attack and a single tapered ending, not the sudden
  // appearance or disappearance of an unrelated word over the same bed.
  const top = Math.max(...bins.slice(last, to).map(b => b.voice));
  const rise = bins[last - 1].voice, final = bins[to - 1].voice;
  if (
    rise < top * 0.2 || rise > top * 0.6 || bins[last].voice > top * 0.95 ||
    final > top * 0.5 || bins[to].voice < final * 0.25
  ) return;
  for (let i = to - 3; i < to; i++) if (bins[i].voice >= bins[i - 1].voice) return;
  const part = (a: number, b: number) => {
    const center = ((a + b) * block) / 2;
    return voicedPart(mid.subarray(center - 240, center + 240));
  };
  const before = part(from, first), after = part(last, to);
  if (
    !before || !after || !(after.rms < before.rms && after.rms >= before.rms * 0.3) ||
    Math.abs(before.period - after.period) > before.period * 0.22 ||
    !(cosine(before.shape, after.shape) > 0.8)
  ) return;
  return Math.round((word.end + (to - edge) * 0.02 + SPEECH_HANDLE) * 1000) / 1000;
}

export async function readShortEnd(
  asset: Asset, target: { start: number; end: number }, signal: AbortSignal
) {
  signal.throwIfAborted();
  if (typeof AudioContext === "undefined") return;
  const blob = await boundedSource(asset, signal);
  signal.throwIfAborted();
  if (blob.size !== asset.size) return;
  const context = new AudioContext({ sampleRate: 8000 });
  try {
    if (context.sampleRate !== 8000) return;
    const bytes = await blob.arrayBuffer();
    signal.throwIfAborted();
    const d = await context.decodeAudioData(bytes);
    signal.throwIfAborted();
    if (
      d.numberOfChannels !== 2 || d.sampleRate !== 8000 ||
      !asset.duration || Math.abs(d.duration - asset.duration) > 0.12 ||
      d.duration > TIMELINE_MEDIA_LIMITS.audioSeconds
    ) return;
    return stereoShortEnd(d.getChannelData(0), d.getChannelData(1), target);
  } finally { await context.close().catch(() => undefined); }
}
