import { LOCAL_SPEECH_MODEL } from "@contracts/local-speech-model";
import type { ShortClipCandidate, ShortClipPreset } from "@contracts/short-clips";
import type { SourceSpeech } from "@contracts/source-speech";
import { normalizeTranscriptWords } from "@contracts/transcript-timing";
import type { Asset } from "@contracts/workspace";
import { SPEECH_HANDLE } from "./speech-cut-safety";
import { boundedSource, TIMELINE_MEDIA_LIMITS } from "./timeline-media";

type Ends = Map<string, number>;
type EndCheck = { ends?: Ends; retry?: true };
type ShortMedia = Pick<Asset, "kind"> & { contentType?: string };

// The picker, deadline and both size checks must agree on video exports.
export function isClippingVideo(asset: ShortMedia) {
  return asset.kind === "video" ||
    (asset.kind === "export" && asset.contentType?.startsWith("video/") === true);
}

function sourceByteLimit(asset: ShortMedia) {
  if (isClippingVideo(asset)) return TIMELINE_MEDIA_LIMITS.videoBytes;
  return asset.kind === "export" ? 0 : TIMELINE_MEDIA_LIMITS.audioBytes;
}

// This reads a selected source, not a local audio buffer. A small signed
// video can take several seconds just to start streaming. Bound the total
// wait and allow manual edits at any point, including during a retry.
export function checkShortEnds(
  asset: ShortMedia & Pick<Asset, "size">,
  measure: (signal: AbortSignal) => Promise<Ends | undefined>,
  publish: (result: EndCheck) => void
) {
  const job = new AbortController();
  const wait = isClippingVideo(asset)
    ? Math.min(45000, 15000 + Math.ceil(asset.size / 1048576) * 1000)
    : 6000;
  const stop = () => {
    clearTimeout(timer);
    job.abort();
  };
  const finish = (result: EndCheck) => {
    if (job.signal.aborted) return;
    stop();
    publish(result);
  };
  const failed = () => finish({ retry: true });
  const timer = setTimeout(failed, wait);
  void measure(job.signal).then(ends => finish({ ends }), failed);
  return stop;
}

function localSource(asset: Asset, speech: SourceSpeech | undefined) {
  const p = speech?.provenance;
  const duration = asset.duration;
  if (
    !duration || duration > TIMELINE_MEDIA_LIMITS.audioSeconds ||
    asset.status !== "ready" || !Number.isSafeInteger(asset.size) || asset.size <= 0 ||
    asset.size > sourceByteLimit(asset) ||
    !speech || speech.assetId !== asset.id || speech.range ||
    !p?.recordId || p.origin !== "ai-assisted" || p.operation !== "transcription" ||
    p.provider !== "Local browser" || p.model !== LOCAL_SPEECH_MODEL.id ||
    p.marking?.status !== "verified" ||
    (p.humanReview && p.humanReview.status !== "not-reviewed")
  ) return;
  return { duration, record: p.recordId };
}

// The two-burst release test needs a final word. Interior candidates can
// only keep continuous sound that is already audible across their boundary.
export function shortReleaseTarget(
  asset: Asset, speech: SourceSpeech | undefined,
  suggestions: readonly ShortClipCandidate[], preset: ShortClipPreset
) {
  const source = localSource(asset, speech);
  if (!source || !speech) return;
  const { duration, record } = source;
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
  return { id: item.id, start: word.start, end: word.end, record };
}

type Boundary = {
  id: string; start: number; end: number; record: string;
  terminal?: true;
  // Within a brief pause a second burst might belong to the next phrase.
  nearNext?: true;
  atEnd?: true;
};

export function shortReleaseTargets(
  asset: Asset, speech: SourceSpeech | undefined,
  suggestions: readonly ShortClipCandidate[], preset: ShortClipPreset
): Boundary[] {
  const source = localSource(asset, speech);
  if (!source || !speech) return [];
  const terminal = shortReleaseTarget(asset, speech, suggestions, preset);
  const output: Boundary[] = [];
  for (const clip of suggestions) {
    if (terminal && terminal.id === clip.id) {
      output.push({ ...terminal, terminal: true });
      continue;
    }
    const remaining = source.duration - clip.end;
    if (clip.evidence !== "speech" || clip.end < 0.3 || remaining < 0.06 ||
        clip.end - clip.start + 0.35 > (preset === "interview" ? 75 : 60) ||
        suggestions.some(c => c !== clip && c.start < clip.end + 0.35 && c.end > clip.end)) continue;
    const segment = speech.segments.find(s => s.end === clip.end);
    const atEnd = remaining <= 0.35 && segment === speech.segments.at(-1);
    if (!atEnd && remaining < 0.6) continue;
    if (!segment || speech.segments.some(s => s !== segment && (
      (s.start < clip.end + 0.35 && s.end >= clip.end) ||
      s.words?.some(w => w.start < clip.end + 0.6 && w.end > clip.end &&
        (w.start < clip.end + 0.35 || w.start < s.start))
    ))) continue;
    const word = normalizeTranscriptWords(segment.text, segment.words)?.at(-1);
    if (!word || word.end !== clip.end || word.start < Math.max(segment.start, clip.start) ||
        word.end - word.start < 0.08 || word.end - word.start > 0.8) continue;
    const nearNext = speech.segments.some(s => s.start >= clip.end && s.start < clip.end + 0.6);
    output.push({
      id: clip.id, start: word.start, end: word.end, record: source.record,
      ...(atEnd && { atEnd: true as const }), ...(nearNext && { nearNext: true as const }),
    });
  }
  return output;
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

// Detect a continuous voiced tail decaying into room tone. Never bridge
// a pause or take an attack after the recognized word as a continuation.
export function decayingShortEnd(
  left: Float32Array, right: Float32Array, end: number, wordStart?: number
): number | undefined {
  const edge = Math.round(end * 8000);
  if (!Number.isFinite(edge) || edge < 800 || left.length !== right.length ||
      edge + 4000 > left.length) return;
  const l = left.subarray(edge - 800, edge + 4000);
  const r = right.subarray(edge - 800, edge + 4000);
  // An unrelated sound on the other channel must not vanish in a downmix.
  if (!(cosine(l.subarray(320, 1120), r.subarray(320, 1120)) > 0.75)) return;
  const mono = l.map((v, i) => (v + r[i]) / 2);
  const bins: number[] = [];
  for (let i = 0; i < mono.length; i += 160) {
    let sum = 0, peak = 0;
    for (let j = i; j < i + 160; j++) {
      const amplitude = Math.max(Math.abs(l[j]), Math.abs(r[j]));
      peak = Math.max(peak, amplitude);
      sum += amplitude * amplitude;
    }
    const rms = Math.sqrt(sum / 160);
    if (!Number.isFinite(rms) || peak >= 0.999 || peak > Math.max(0.01, rms * 8)) return;
    bins.push(rms);
  }
  const floor = Math.max(0.0005, ...bins.slice(20));
  const quiet = Math.max(0.002, floor * 1.65);
  if (floor > 0.009 || Math.min(...bins.slice(2, 6)) < Math.max(0.006, floor * 2.4) ||
      Math.max(...bins.slice(0, 5)) < Math.max(0.015, floor * 6)) return;
  // Require a periodic component, with more structure than a sine tone.
  const voiced = [0, 160, 320, 480].some(i => {
    const x = mono.subarray(i, i + 480);
    let best = 0;
    for (let lag = 25; lag <= 106; lag++) best = Math.max(best, cosine(x.subarray(lag), x));
    return best > 0.63 && best < 0.992;
  });
  let at = 5;
  while (at < 19 && bins[at] > quiet) {
    if (bins[at] > bins[at - 1] * 1.65) return;
    at++;
  }
  if (at < 7 || at >= 19 || bins.slice(at).some(v => v > quiet) ||
      bins[at - 1] > bins[5] * 0.8) return;
  const stop = Math.round((end + (at - 5) * 0.02 + SPEECH_HANDLE) * 1000);
  if (!voiced) {
    // A word can lose its pitch before its final consonant dies away.
    // Require a continuous taper and a second measurement wholly within
    // that word's attack history. Omit wordStart to forbid another retry.
    if (wordStart === undefined || !Number.isFinite(wordStart) ||
        wordStart < 0 || edge - Math.round(wordStart * 8000) < 1120 || at < 9)
      return;
    for (let i = 5; i < at; i++)
      if (bins[i] > bins[i - 1] * 1.12) return;
    const earlier = decayingShortEnd(left, right, end - 0.04);
    if (earlier === undefined || Math.abs(Math.round(earlier * 1000) - stop) > 20)
      return;
  }
  return stop / 1000;
}

// A close following breath can be louder than a word's release. Look for a
// steep, uninterrupted drop to a genuine local minimum before it rises again.
// At EOF only keep a short, already fading tail. Never extend beyond the file.
export function shortBoundaryEnd(
  l: Float32Array, r: Float32Array, t: Boundary, duration: number
) {
  if (!t.atEnd && !t.nearNext)
    return (t.terminal ? stereoShortEnd(l, r, t) : undefined)
      ?? decayingShortEnd(l, r, t.end, t.start);
  const edge = Math.round(t.end * 8000);
  const remaining = duration - t.end;
  if (!Number.isFinite(edge) || edge < 800 || l.length !== r.length ||
      t.end - t.start < 0.18 || remaining <= 0) return;
  const limit = t.atEnd ? l.length : edge + 1600;
  if (limit > l.length || limit - edge < 640 ||
      (t.atEnd && (remaining > 0.35 || Math.abs(l.length / 8000 - duration) > 0.025))) return;
  const from = edge - 800;
  if (!(cosine(l.subarray(from, edge + 320), r.subarray(from, edge + 320)) > 0.85)) return;
  const bins: number[] = [];
  // A file rarely ends on a 20 ms boundary. Overlap the last block so
  // even a final partial burst is checked with a full RMS window.
  for (let offset = from; offset < limit; offset += 160) {
    const i = Math.min(offset, limit - 160);
    let power = 0, peak = 0;
    for (let j = i; j < i + 160; j++) {
      const sample = Math.max(Math.abs(l[j]), Math.abs(r[j]));
      peak = Math.max(peak, sample);
      power += sample * sample;
    }
    const rms = Math.sqrt(power / 160);
    if (!Number.isFinite(rms) || peak >= 0.999 || peak > Math.max(0.01, rms * 8)) return;
    bins.push(rms);
  }
  if (t.atEnd) {
    const tail = bins.slice(5);
    const start = Math.max(...bins.slice(0, 5));
    if (start < 0.012 || bins[4] < 0.006 || tail[0] < 0.002 ||
        Math.max(...tail) > start * 0.8 || tail.at(-1)! > tail[0] * 0.4 ||
        tail.some((v, i) => i && v > Math.max(0.001, tail[i-1] * 1.6))) return;
    return duration;
  }
  if (Math.min(...bins.slice(2, 6)) < 0.018 || bins[5] > bins[4] * 1.25) return;
  for (let i = 6; i <= 12; i++) {
    if (bins[i] > bins[i-1]) return;
    if (i >= 9 && bins[i] < Math.min(0.008, bins[5] * 0.08) &&
        bins[i+1] > bins[i] * 1.1 && bins[i+2] > bins[i] * 1.5)
      return Math.round((t.end + (i - 4) * 0.02) * 1000) / 1000;
  }
}

export async function readShortEnds(
  asset: Asset, targets: readonly Boundary[], signal: AbortSignal
) {
  signal.throwIfAborted();
  if (typeof AudioContext === "undefined" || !targets.length) return;
  // Only for the selected, already transcribed clip. No larger waveform
  // cache entry is created for the editor or supplied to the planner.
  const blob = await boundedSource(asset, signal, Math.min(asset.size, sourceByteLimit(asset)));
  signal.throwIfAborted();
  // An incomplete transfer can be retried. Never decode a partial recording.
  if (blob.size !== asset.size) throw new Error("Incomplete source download.");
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
    const l = d.getChannelData(0), r = d.getChannelData(1);
    const ends = new Map<string, number>();
    for (const t of targets) {
      const adjusted = shortBoundaryEnd(l, r, t, asset.duration);
      if (adjusted !== undefined && adjusted > t.end && adjusted <= asset.duration)
        ends.set(t.id, adjusted);
    }
    return ends;
  } finally { await context.close().catch(() => undefined); }
}
