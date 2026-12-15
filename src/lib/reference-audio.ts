import type { ReferenceAudioMeasurement } from "@contracts/reference-brief";
import type { Asset } from "@contracts/workspace";
import { decodeOriginal } from "./local-transcription";
import { platformApi, type UploadRequestScope } from "./platform-api";
import { TIMELINE_MEDIA_LIMITS } from "./timeline-media";

export interface ReferenceAudio {
  assetId: string;
  sourceDuration: number;
  measured: ReferenceAudioMeasurement;
}

const db = (amplitude: number) =>
  amplitude === 0 ? null : Math.round(200 * Math.log10(amplitude)) / 10;

/** Per-channel energy avoids anti-phase cancellation. Rises following a
 * sustained quiet interval may be words. They are never classified as SFX. */
export async function inspectReferenceAudio(
  audio: AudioBuffer, sourceDuration: number, signal: AbortSignal
): Promise<ReferenceAudioMeasurement | undefined> {
  signal.throwIfAborted();
  const { sampleRate, numberOfChannels: channels, length } = audio;
  if (!Number.isInteger(channels) || channels < 1 || channels > 8 ||
      !Number.isInteger(sampleRate) || sampleRate < 8000 ||
      !Number.isSafeInteger(length) || length < 1 ||
      !(sourceDuration > 0 && sourceDuration <= TIMELINE_MEDIA_LIMITS.audioSeconds) ||
      !Number.isFinite(audio.duration) || Math.abs(audio.duration - length / sampleRate) > .000001 ||
      Math.abs(length / sampleRate - sourceDuration) > .05) return;
  // Allow one frame of container or decoder padding. Never place evidence
  // outside either the original picture or the decoded source clock.
  const count = Math.min(length, Math.floor(sourceDuration * sampleRate));
  const duration = Math.floor(count * 1000 / sampleRate) / 1000;
  if (!duration) return;
  const step = Math.round(sampleRate / 50);
  const energy = new Float64Array(Math.ceil(count / step));
  let sum = 0, peak = 0, strongest = 0;
  for (let c = 0; c < channels; c++) {
    const samples = audio.getChannelData(c);
    if (samples.length !== length) return;
    for (let i = 0; i < energy.length; i++) {
      if (i && i % 512 === 0) await new Promise(resolve => setTimeout(resolve, 0));
      signal.throwIfAborted();
      const from = i * step, to = Math.min(count, from + step);
      let squares = 0;
      for (let j = from; j < to; j++) {
        const sample = samples[j];
        if (!Number.isFinite(sample)) return;
        peak = Math.max(peak, Math.abs(sample));
        squares += sample * sample;
      }
      sum += squares;
      energy[i] = Math.max(energy[i], Math.sqrt(squares / (to - from)));
      strongest = Math.max(strongest, energy[i]);
    }
  }
  if (!peak && Math.abs(length / sampleRate - sourceDuration) > 1 / sampleRate + 1e-6) return;
  // 20 ms RMS, 32 dB below the strongest window, bounded to -60..-44 dBFS.
  const floor = Math.max(.001, Math.min(10 ** (-44 / 20), strongest * 10 ** (-32 / 20)));
  const at = (i: number) => Math.min(duration, Math.round(i * step * 1000 / sampleRate) / 1000);
  const gaps: { start: number; end: number; rise: boolean }[] = [];
  for (let i = 0; i < energy.length;) {
    if (energy[i] > floor) { i++; continue; }
    const start = at(i);
    while (i < energy.length && energy[i] <= floor) i++;
    const end = at(i);
    if (end - start < .1999) continue;
    // At least 16 dB above the quiet gate and within 12 dB of the strongest
    // window in the following 120 ms. Preserve only the longest eight gaps.
    const rise = end < duration && energy.subarray(i, i + 6).some(v =>
      v >= Math.max(floor * 10 ** (16 / 20), strongest * 10 ** (-12 / 20)));
    gaps.push({ start, end, rise });
  }
  const retained = gaps.sort((a,b) => (b.end - b.start) - (a.end - a.start))
    .slice(0, 8).sort((a,b) => a.start - b.start);
  return {
    basis: "local-decoded-channels-v1", duration, channels, peakDbfs: db(peak),
    rmsDbfs: db(Math.sqrt(sum / (channels * count))),
    quiet: retained.map(g => [g.start, g.end]),
    accents: retained.filter(g => g.rise).map(g => g.end),
  };
}

/** Optional foreground read of the original owned file. No recognition,
 * registration, analysis retry, content upload or persisted audio buffer. */
export async function measureReferenceAudio(
  asset: Asset, signal: AbortSignal, scope: UploadRequestScope
): Promise<ReferenceAudio | undefined> {
  signal.throwIfAborted();
  if (asset.kind !== "video" || asset.status !== "ready" || !asset.id ||
      !asset.duration || asset.duration > TIMELINE_MEDIA_LIMITS.audioSeconds ||
      !Number.isSafeInteger(asset.size) || asset.size <= 0 ||
      asset.size > TIMELINE_MEDIA_LIMITS.audioBytes || typeof AudioContext === "undefined") return;
  const page = new AbortController();
  const stop = () => page.abort();
  window.addEventListener("pagehide", stop, { once: true });
  try {
    const current = AbortSignal.any([signal, page.signal, AbortSignal.timeout(15000)]);
    const file = await platformApi.downloadAssetBlob(asset.id, current, { scope, maxBytes: asset.size });
    current.throwIfAborted();
    if (file.size !== asset.size) return;
    const audio = await decodeOriginal(file, current);
    const measured = await inspectReferenceAudio(audio, asset.duration, current);
    current.throwIfAborted();
    if (measured) return { assetId: asset.id, sourceDuration: asset.duration, measured };
  } catch {
    signal.throwIfAborted();
    page.signal.throwIfAborted();
    // Inaccessible, truncated and undecodable audio leave the analysis intact.
  } finally {
    window.removeEventListener("pagehide", stop);
  }
}
