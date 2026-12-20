import { isMeasuredSourceSilence } from "./analyzer-speech";
import { delegatesEditChoices } from "./automatic-direction";
import { isPrimaryFootage } from "./timeline-layers";
import type { SourceEvidence } from "./edit-decision-evidence";
import type { Asset, EditProject } from "./workspace";

type Wave = { peaks: Float32Array; duration: number };
type Peak = [bin: number, peakDb: number];
export interface RecordedRhythm {
  clipId: string;
  assetId: string;
  bytes: number;
  duration: number;
  bins: number;
  rises: [bin: number, peakDb: number, beforeDb: number][];
  lead: Peak;
  quietAt: number;
  quietDb: [number, number];
  return: Peak;
}

// Restrict comparisons to one unaltered recording on its original clock.
export function scoreSource(project: EditProject, assets: readonly Asset[], request: unknown) {
  const [clip] = project.clips;
  if (!delegatesEditChoices(request) || project.editStyleTemplate || project.referenceStyleBrief?.trim() ||
      project.analyzerOptimization || project.lastCommand || project.proposedChanges?.length ||
      project.trackSettings?.length || project.storyBeats?.length || project.clips.length !== 1 ||
      !clip.assetId || clip.track !== "video" || !isPrimaryFootage(clip) || clip.hidden || clip.locked ||
      clip.graphic || clip.linkId || clip.groupId || clip.transitionHandle || clip.shotTransition ||
      clip.muted || clip.audioMix || clip.fadeIn || clip.fadeOut || (clip.volume ?? 1) !== 1 ||
      clip.start !== 0 || clip.inPoint !== 0 || (clip.speed ?? 1) !== 1 ||
      clip.duration !== project.duration || clip.outPoint !== clip.duration) return;
  const asset = assets.find(a => a.id === clip.assetId);
  if (!asset || asset.kind !== "video" || asset.status !== "ready" || !asset.contentType?.startsWith("video/") ||
      !Number.isSafeInteger(asset.size) || asset.size <= 0 || !asset.duration || !Number.isFinite(asset.duration) ||
      asset.duration > 300 || !Number.isFinite(clip.duration) || Math.abs(asset.duration - clip.duration) > 0.05) return;
  return { asset, clip };
}

function eligible(project: EditProject, asset: Asset) {
  return project.duration >= 9 && !project.transcript.length &&
    !project.sourceSpeech?.some(s => s.assetId === asset.id &&
      (s.segments.length || isMeasuredSourceSilence(s, asset.id, asset.duration!) || s.provenance?.humanReview?.status === "rejected")) &&
    !project.sourceReviews?.some(r => r.assetId === asset.id && r.audio === "absent");
}

const db = (v: number) => Math.round(200 * Math.log10(Math.max(0.00001, v))) / 10;
const validDb = (v: number) => Number.isFinite(v) && v >= -100 && v <= 0;
const validBin = (v: number, bins: number) => Number.isInteger(v) && v >= 0 && v < bins;

function regular(rises: RecordedRhythm["rises"], bins: number, step: number) {
  if (!Array.isArray(rises) || rises.length !== 6) return false;
  const intervals = [];
  for (let i = 0; i < rises.length; i++) {
    const row = rises[i];
    if (!Array.isArray(row) || row.length !== 3 || !validBin(row[0], bins) ||
        !validDb(row[1]) || !validDb(row[2]) || row[1] < -12 || row[1] - row[2] < 8.8) return false;
    if (i) intervals.push((row[0] - rises[i - 1][0]) * step);
  }
  const min = Math.min(...intervals), max = Math.max(...intervals);
  return min >= 0.25 && max <= 1.5 && max <= min * 1.2;
}

/** At least six near-regular rises, a two-second dip, then a return.
 * Retain a contrast in the recording, never infer what made the sound. */
function consistent(m: RecordedRhythm, asset: Asset, clipId: string) {
  if (!m || m.assetId !== asset.id || m.clipId !== clipId || m.bytes !== asset.size ||
      !Number.isFinite(m.duration) || Math.abs(m.duration - asset.duration!) > 0.1 ||
      !Number.isInteger(m.bins) || m.bins > 18000 || Math.abs(m.bins - m.duration * 60) > 1 ||
      !Number.isInteger(m.quietAt) || m.quietAt < 3 || m.quietAt + 3 > m.duration ||
      !Array.isArray(m.quietDb) || m.quietDb.length !== 2 ||
      !validDb(m.quietDb[0]) || !validDb(m.quietDb[1])) return false;
  const step = m.duration / m.bins, at = m.quietAt;
  const peak = (p: Peak, a: number, b: number) => Array.isArray(p) && p.length === 2 &&
    validBin(p[0], m.bins) && p[0] * step >= a && p[0] * step < b &&
    validDb(p[1]) && p[1] >= -8 && p[1] - Math.max(...m.quietDb) >= 16;
  return regular(m.rises, m.bins, step) && m.rises[5][0] * step < at &&
    Math.max(...m.quietDb) <= -22 && peak(m.lead, at - 3, at) && peak(m.return, at + 2, at + 5);
}

function validWave(asset: Asset, wave: Wave | undefined, details = false) {
  if (!wave || !Number.isFinite(wave.duration)) return;
  if ((details ? !detailClock(asset, wave.duration) : Math.abs(wave.duration - asset.duration!) > 0.1) ||
      !wave.peaks.length || wave.peaks.length > 18000 || Math.abs(wave.peaks.length - 60 * wave.duration) > 1 ||
      wave.peaks.some(p => !Number.isFinite(p) || p < 0 || p > 1)) return;
  return wave;
}

/** Use only the active editor's existing waveform. No decode, samples,
 * transcript fragments or arbitrary text are added to the request. */
export function measureRecordedRhythm(
  project: EditProject, assets: readonly Asset[], request: unknown, cached: (asset: Asset) => Wave | undefined
): RecordedRhythm | undefined {
  const source = scoreSource(project, assets, request);
  if (!source || !eligible(project, source.asset)) return;
  const { asset, clip } = source;
  const wave = validWave(asset, cached(asset));
  if (!wave) return;
  const { duration, peaks } = wave;
  const bins = peaks.length, step = duration / bins;
  const rises: RecordedRhythm["rises"] = [];
  for (let i = 5; i + 4 < bins; i++) {
    if (peaks[i] < 0.25 || (rises.length && i - rises[rises.length - 1][0] < 15)) continue;
    const before = Math.max(...peaks.subarray(i - 5, i - 1));
    if (peaks[i] < 2.8 * before || peaks[i] < 0.8 * Math.max(...peaks.subarray(i, i + 4))) continue;
    rises.push([i, db(peaks[i]), db(before)]);
    if (rises.length > 6) rises.shift();
    if (regular(rises, bins, step)) break;
  }
  if (!regular(rises, bins, step)) return;
  const bin = (t: number) => Math.min(bins, Math.ceil(t / step));
  const peak = (start: number): Peak => {
    let best = bin(start);
    for (let i = best; i < bin(start + 3); i++) if (peaks[i] > peaks[best]) best = i;
    return [best, db(peaks[best])];
  };
  const level = (at: number) => {
    const values = peaks.slice(bin(at), bin(at + 1)).sort();
    const mid = Math.floor(values.length / 2);
    return db((values[mid] + values[values.length % 2 ? mid : mid - 1]) / 2);
  };
  let best: RecordedRhythm | undefined;
  for (let at = Math.max(3, Math.ceil(rises[5][0] * step)); at + 3 <= duration; at++) {
    const current: RecordedRhythm = {
      assetId: asset.id, bytes: asset.size, clipId: clip.id, duration, bins, rises,
      quietAt: at, quietDb: [level(at), level(at + 1)], lead: peak(at - 3), return: peak(at + 2),
    };
    if (consistent(current, asset, clip.id) &&
        (!best || Math.max(...current.quietDb) < Math.max(...best.quietDb))) best = current;
  }
  return best;
}

/** A consistency check against current owner media and the actual packet,
 * not authentication of client measurements or authority for any media read. */
export function recordedRhythm(
  project: EditProject, assets: readonly Asset[], request: unknown,
  packet: readonly SourceEvidence[], raw: unknown
) {
  const source = scoreSource(project, assets, request);
  if (!source || !eligible(project, source.asset)) return;
  const m = raw as RecordedRhythm;
  if (!consistent(m, source.asset, source.clip.id)) return;
  const matching = packet.filter(p => p.assetId === source.asset.id);
  if (matching.length !== 1 || matching[0].input !== "original") return;
  const time = (bin: number) => Math.round(1000 * bin * m.duration / m.bins) / 1000;
  return {
    risesAt: m.rises.map(p => time(p[0])), quietAt: m.quietAt, quietUntil: m.quietAt + 2,
    medianPeakDb: m.quietDb.map(v => Math.round(v * 10) / 10), returnsBy: time(m.return[0]),
  };
}

/** Bounded evidence of brief isolated rises on a quiet but measurable
 * background. This says nothing about identity, importance or speech. */
export type RecordedDetails = Pick<RecordedRhythm, "clipId" | "assetId" | "bytes" | "duration" | "bins"> & {
  medianDb: number;
  p90Db: number;
  events: [bin: number, peakDb: number, medianDb: number, p95Db: number, sideDb: number][];
};

// A container can outlast the browser's decoded audio by a fraction
// of a second. Only tolerate the extra shortfall when the entire
// profiled opening is present. Never stretch the decoded waveform.
function detailClock(asset: Asset, decoded: number) {
  const difference = asset.duration! - decoded;
  return Math.abs(difference) <= 0.1 ||
    (decoded >= 32 && difference > 0 && difference <= 0.125);
}

function quietBackground(median: number, p90: number) {
  return validDb(median) && validDb(p90) && median >= -55 && median <= -35 &&
    p90 >= median && p90 <= -30;
}

type EventPeak = RecordedDetails["events"][number];

function strong([, peak, median, high, side]: EventPeak) {
  return peak - median >= 9 && peak - high >= 3 && peak - side >= 6;
}

function spansOpening(rows: EventPeak[], step: number) {
  return rows.length >= 4 && (rows[rows.length - 1][0] - rows[0][0]) * step >= 6;
}

function variableBackground(median: number, p90: number) {
  // For smaller rises, demand a changing floor as well. Constant
  // noise and isolated impulses on silence cannot establish detail.
  return p90 - median >= 3 && p90 - median <= 7;
}

function isolated(row: EventPeak, bins: number) {
  if (!Array.isArray(row) || row.length !== 5) return false;
  const [bin, peak, median, high, side] = row;
  return validBin(bin, bins) && bin >= 6 && bin + 6 < bins &&
    validDb(peak) && validDb(median) && validDb(high) && validDb(side) &&
    median >= -55 && median <= -34 && peak >= -42 && peak <= -20 &&
    high >= median && peak - median >= 6 && peak - high >= 2 && peak - side >= 4;
}

export function measureRecordedDetails(
  project: EditProject, assets: readonly Asset[], request: unknown, cached: (asset: Asset) => Wave | undefined
): RecordedDetails | undefined {
  const source = scoreSource(project, assets, request);
  if (!source || !eligible(project, source.asset)) return;
  const { asset, clip } = source;
  const wave = validWave(asset, cached(asset), true);
  if (!wave) return;
  const { duration, peaks } = wave;
  const bins = peaks.length, step = duration / bins;
  const sorted = peaks.slice().sort();
  const medianDb = db(sorted[Math.floor((bins - 1) / 2)]);
  const p90Db = db(sorted[Math.floor((bins - 1) * 0.9)]);
  if (!quietBackground(medianDb, p90Db)) return;
  const isolatedPeaks: EventPeak[] = [];
  const strongPeaks: EventPeak[] = [];
  const neighbor = (start: number) => {
    const local = peaks.slice(start, start + 6).sort();
    return db((local[2] + local[3]) / 2);
  };
  // Only complete seconds in the profiled opening. At most one event
  // per second, separated across boundaries, on both sides of the peak.
  for (let second = 1; second + 1 <= Math.min(duration, 32); second++) {
    const start = Math.ceil(second / step), end = Math.ceil((second + 1) / step);
    let at = start;
    for (let i = start + 1; i < end; i++) if (peaks[i] > peaks[at]) at = i;
    if (at + 6 >= bins) continue;
    const window = peaks.slice(start, end).sort();
    const row: RecordedDetails["events"][number] = [
      at, db(peaks[at]), db(window[Math.floor((window.length - 1) / 2)]),
      db(window[Math.floor((window.length - 1) * 0.95)]),
      Math.max(neighbor(at - 6), neighbor(at + 1)),
    ];
    if (!isolated(row, bins)) continue;
    const spaced = (rows: EventPeak[]) => !rows.length || (at - rows[rows.length - 1][0]) * step >= 0.5;
    if (strong(row) && spaced(strongPeaks)) strongPeaks.push(row);
    if (spaced(isolatedPeaks)) isolatedPeaks.push(row);
  }
  // Prefer strong evidence. The 8 kHz timeline decode can attenuate
  // high frequencies, so test smaller rises separately and cautiously.
  const rows = spansOpening(strongPeaks, step) ? strongPeaks : isolatedPeaks;
  if (!spansOpening(rows, step) ||
      (rows === isolatedPeaks && !variableBackground(medianDb, p90Db))) return;
  const events = rows.length <= 8 ? rows :
    Array.from({ length: 8 }, (_, i) => rows[Math.floor(i * (rows.length - 1) / 7)]);
  return { assetId: asset.id, bytes: asset.size, clipId: clip.id, duration, bins, medianDb, p90Db, events };
}

/** Recheck the bounded client observation and project clock. Never
 * forward client-authored labels or infer a sound from a waveform. */
export function recordedDetails(
  project: EditProject, assets: readonly Asset[], request: unknown,
  packet: readonly SourceEvidence[], raw: unknown
) {
  const source = scoreSource(project, assets, request);
  if (!source || !eligible(project, source.asset)) return;
  const m = raw as RecordedDetails;
  if (!m || m.assetId !== source.asset.id || m.clipId !== source.clip.id || m.bytes !== source.asset.size ||
      !Number.isFinite(m.duration) || !detailClock(source.asset, m.duration) ||
      !Number.isInteger(m.bins) || m.bins > 18000 || Math.abs(m.bins - m.duration * 60) > 1 ||
      !quietBackground(m.medianDb, m.p90Db) || !Array.isArray(m.events) ||
      m.events.length < 4 || m.events.length > 8) return;
  const matching = packet.filter(p => p.assetId === source.asset.id);
  if (matching.length !== 1 || matching[0].input !== "original") return;
  const step = m.duration / m.bins;
  const events = [];
  let previous = -1;
  for (const row of m.events) {
    if (!isolated(row, m.bins)) return;
    const at = row[0] * step, second = Math.floor(at);
    if (second < 1 || second + 1 > Math.min(32, m.duration, project.duration) ||
        at - previous < 0.5 || second === Math.floor(previous)) return;
    events.push({ second, peakDb: Math.round(row[1] * 10) / 10 });
    previous = at;
  }
  if (!spansOpening(m.events, step)) return;
  const smallerRises = !m.events.every(strong);
  if (smallerRises && !variableBackground(m.medianDb, m.p90Db)) return;
  return { quietAt: events[0].second, quietUntil: events[events.length - 1].second + 1, events, smallerRises };
}
