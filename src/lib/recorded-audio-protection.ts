import { catalogSoundPeakSeconds, editorAudioCatalog, hasMeasuredSoundPeak } from "@contracts/editor-audio-catalog";
import { measureRecordedRhythm } from "@contracts/source-rhythm";
import type { Asset, EditOperation, EditProject } from "@contracts/workspace";
import type { TimelineWaveform } from "./timeline-media";

// A recorded rise is evidence of sound, not of its cause. Use the same
// 60 Hz clock as the phrase detector. Require a sharp rise AND a fall.
// Protect a sustained body only while it stays above the local floor.
function recordedBursts({ duration, peaks }: TimelineWaveform) {
  const step = duration / peaks.length;
  const bursts = [];
  for (let i = 5; i + 8 <= peaks.length; i++) {
    const peak = peaks[i];
    const before = Math.max(...peaks.subarray(i - 5, i - 1));
    if (peak < .3 || peak < 2.8 * before ||
        peak < .8 * Math.max(...peaks.subarray(i, i + 4)) ||
        Math.max(...peaks.subarray(i + 4, i + 8)) > peak * .7) continue;
    // Allow one bin of attack before the crest. Three consecutive bins back
    // near the bed end the hold. Bound the search to avoid locking a new phrase.
    const floor = Math.max(before, peak * .16);
    const limit = Math.min(i + 45, peaks.length);
    let release = i + 4;
    while (release + 2 < limit &&
           Math.max(peaks[release], peaks[release + 1], peaks[release + 2]) > floor)
      release++;
    bursts.push({ start: (i - 1) * step, peak: (i + .5) * step, end: release * step });
    i += 3;
  }
  return bursts;
}

// Only plain, measured physical effects have a known peak on this clock.
// A linked graphic, a replacement, a shortened source and an authored
// layer each have their own timing contract.
function impactPeak(op: EditOperation) {
  const params = op.parameters;
  if (!params || !params.assetId || !(params.volume == null || params.volume > 0) ||
      (params.sourceIn ?? 0) !== 0 ||
      Object.keys(params).some(k => !["assetId", "volume", "sourceIn"].includes(k))) return;
  const sound = editorAudioCatalog.find(s => params.assetId === "catalog:" + s.id);
  if (!sound || !hasMeasuredSoundPeak(sound) ||
      Math.abs(op.end - op.start - sound.duration) > .001 ||
      !(sound.tags.includes("impact") && sound.tags.includes("hit") ||
        sound.tags.includes("metal") && (sound.tags.includes("short") || sound.tags.includes("thud")))) return;
  return op.start + catalogSoundPeakSeconds(sound);
}

/** Foreground Auto-edit only. Keep the signed response immutable. Record
 * omissions once, beside the quote, without a new media or planning request. */
export function recordedAudioHolds(
  project: EditProject, assets: readonly Asset[], request: string,
  operations: readonly EditOperation[], cached: (asset: Asset) => TimelineWaveform | undefined
): string[] {
  const trim = operations.length === 1 && operations[0].type === "trim";
  if (!trim && (!operations.some(o => o.type === "sound") ||
      operations.some(o => o.type !== "style" && o.type !== "sound"))) return [];
  if (new Set(operations.map(o => o.id)).size !== operations.length ||
      operations.some(o => !o.id || o.status !== "proposed" || o.reviewedAt ||
        !(o.start >= 0 && o.end > o.start && o.end <= project.duration + .001))) return [];
  let wave: TimelineWaveform | undefined;
  const rhythm = measureRecordedRhythm(project, assets, request, asset => (wave = cached(asset)));
  if (!rhythm || !wave || Math.abs(wave.duration - project.duration) > .05) return [];
  const bursts = recordedBursts(wave);
  if (trim) {
    const op = operations[0];
    const start = op.parameters?.sourceIn ?? 0;
    const end = start + op.end - op.start;
    if (op.targetClipIds.length !== 1 || op.targetClipIds[0] !== rhythm.clipId ||
        !(start >= 0 && end <= project.duration + .001)) return [];
    return bursts.some(b => (start >= b.start && start < b.end) || (end > b.start && end < b.end))
      ? [op.id] : [];
  }
  return operations.flatMap(op => {
    if (op.type !== "sound" || op.targetClipIds.some(id => id !== rhythm.clipId)) return [];
    const peak = impactPeak(op);
    // A hit on the attack can double it. Keep the rest of the ringing
    // interval available for separate events, especially quieter answers.
    return peak !== undefined && bursts.some(b =>
      peak >= b.peak - .08 && peak < Math.min(b.end, b.peak + .18)) ? [op.id] : [];
  });
}
