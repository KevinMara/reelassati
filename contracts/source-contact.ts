import { isMeasuredSourceSilence } from "./analyzer-speech";
import { audioMixAt } from "./audio-mix";
import { delegatesEditChoices } from "./automatic-direction";
import type { SourceEvidence } from "./edit-decision-evidence";
import { sourceReviewFacts } from "./source-review";
import { isPrimaryFootage } from "./timeline-layers";
import { effectiveTimelineClips, timelineTrackGain } from "./timeline-mixer";
import type { Asset, EditProject } from "./workspace";

/** Only bounded numbers from a waveform that the foreground editor has
 * already decoded. No samples, free text, URLs, media rights or actions. */
export interface ContactPeak {
  clip: number;
  observation: number;
  duration: number;
  bins: number;
  peakBin: number;
  peak: number;
  before: number;
  after: number;
  ringFloor?: number;
  ringCrest?: number;
}
type Wave = { peaks: Float32Array; duration: number };
type Window = {
  clip: number;
  observation: number;
  asset: Asset;
  ring: boolean;
  start: number;
  end: number;
};

const limit = 8;
const resonance = /\b(?:ring|ringing|clinks?|tintinnio)\b/u;
const evidence = (text: string) => text.normalize("NFC").toLowerCase()
  .replace(/["“«][^"”»\n]*["”»]/gu, " ");
const uncertain = /\b(?:unverified|unassessed|unknown|inaudible|unclear|unavailable|silent|silence|uncertain|possibly|maybe|suggests?|appears to|might|could|seems?|presumed|inferred|sampled frames|frames only|no|not|without|cannot|can't|unheard|muted|non|senza|silenzio|forse|sembra|incert[oa]|sconosciut[oa]|presunt[oa]|solo fotogrammi)\b/u;
const action = /\b(?:touch(?:es)?|strik(?:e|es|ing)|collid(?:e|es|ing)|clinks?|taps?|shakes?|drops?|releases?|makes? contact|glasses converge|si toccano|si urtano|urtano|colpisce|scuote|lascia cadere|si scontrano)\b/u;
const recordedImpact = /\b(?:clinks?|clacks?|rattles?|knocks?|clang(?:s)?|thuds?|ring (?:peaks|follows|rings out|is loudest)|ringing (?:sound|tone)|metallic (?:ring|impact)|tintinnio|tocco metallico|colpo secco|sferragliamento|schiocco)\b/u;
const competing = /\b(?:subtitle|caption|ocr|reads?|suggestion|add|added|synthetic|stock|notification|phone|music|soundtrack|speech timing|transcri\w+|scritta|sottotitol\w*|aggiunt\w*|musica|suoneria|telefono|trascri\w+)\b/u;

/** Require a same-interval visual cause and an independently described
 * contact sound. A transcript, motion maximum or loud sample alone cannot
 * identify a sound. Work on one clear source placement at a time. */
function windows(project: EditProject, assets: readonly Asset[], brief: unknown) {
  const found: Window[] = [];
  if (!delegatesEditChoices(brief) || project.editStyleTemplate || project.referenceStyleBrief?.trim() ||
      project.analyzerOptimization || !Number.isFinite(project.duration)) return found;
  const clips = effectiveTimelineClips(project);
  for (const [clip, c] of clips.entries()) {
    if (!c.assetId || c.track !== "video" || !isPrimaryFootage(c) || c.hidden || c.muted || c.locked ||
        c.graphic || c.shotTransition || c.transitionHandle || timelineTrackGain(project, c) <= 0 ||
        !((c.volume ?? 1) > 0) || c.audioMix?.gainKeys?.length) continue;
    const asset = assets.find(a => a.id === c.assetId);
    const speed = c.speed ?? 1;
    if (!asset || asset.kind !== "video" || asset.status !== "ready" ||
        !asset.duration || !Number.isFinite(asset.duration) || asset.duration > 300 ||
        !asset.contentType?.startsWith("video/") || !Number.isSafeInteger(asset.size) || asset.size <= 0 ||
        ![speed,c.start,c.duration,c.inPoint,c.outPoint].every(Number.isFinite) ||
        speed <= 0 || c.start < 0 || c.duration <= 0 || c.start + c.duration > project.duration + 1e-6 ||
        c.inPoint < 0 || c.outPoint > asset.duration + 1e-6 ||
        project.sourceSpeech?.some(row => row.assetId === asset.id &&
          (row.provenance?.humanReview?.status === "rejected" ||
           isMeasuredSourceSilence(row, asset.id, asset.duration)))) continue;
    const reports = project.sourceReviews?.filter(r => r.assetId === asset.id);
    if (reports?.length !== 1) continue;
    const r = sourceReviewFacts(reports[0]);
    const note = evidence(r.audioNote);
    if (r.audio !== "present" || !note.trim() || uncertain.test(note) || competing.test(note)) continue;
    for (const [observation, row] of (r.observations ?? []).entries()) {
      if ((row.confidence ?? 0) < 0.8 || row.end - row.start > 2 || row.end - row.start < 0.15 ||
          row.start < c.inPoint || row.end > Math.min(c.outPoint, c.inPoint + c.duration * speed) + 1e-6) continue;
      const picture = evidence(row.visualEvidence), sound = evidence(row.audioEvidence);
      const ring = resonance.test(sound);
      if (!ring && row.end - row.start > 1.5) continue;
      if (!action.test(picture) || !recordedImpact.test(sound) ||
          uncertain.test(picture + " " + sound) || competing.test(picture + " " + sound)) continue;
      const start = c.start + (row.start - c.inPoint) / speed;
      const end = c.start + (row.end - c.inPoint) / speed;
      if (clips.some(other => other !== c && other.start < end &&
          other.start + other.duration > start &&
          ((other.track !== "audio" && !other.hidden) ||
           (!other.muted && other.assetId)))) continue;
      found.push({clip, observation, asset, ring, start: row.start, end: row.end});
      if (found.length === limit) return found;
    }
  }
  return found;
}

// Require a distinct attack above the preceding level and a falling tail.
// The peak under inspection is not necessarily the onset. A resonant
// contact can have a stronger crest after the first loud local peak.
function audible(project: EditProject, w: Window, p: ContactPeak) {
  const c = project.clips[w.clip];
  const drift = Math.abs(p.duration - w.asset.duration!);
  const ringing = p.ringFloor !== undefined || p.ringCrest !== undefined;
  const tail = ringing ? 30 : 8;
  if (![p.duration,p.bins,p.peakBin,p.peak,p.before,p.after].every(Number.isFinite) ||
      !Number.isInteger(p.peakBin) || !(p.duration > 0) || p.duration > 300 ||
      p.bins !== Math.ceil(p.duration * 60) || p.peakBin < 4 || p.peakBin + tail > p.bins ||
      p.peak > 1 || p.peak < 0.08 || p.before < 0 || p.after < 0 ||
      p.before > p.peak * 0.4 || p.after > p.peak * 0.65) return;
  if (ringing) {
    const { ringFloor, ringCrest } = p;
    if (!w.ring || typeof ringFloor !== "number" || typeof ringCrest !== "number" ||
        !Number.isFinite(ringFloor) || !Number.isFinite(ringCrest) ||
        ringFloor < p.peak * 0.25 || ringFloor > p.peak ||
        ringCrest < p.peak || ringCrest > 1 || p.peak < ringCrest * 0.75 ||
        p.before > p.peak * 0.18 || p.after > p.peak * 0.5) return;
  } else if (w.end - w.start > 1.5) return;
  const step = p.duration / p.bins;
  const start = p.peakBin * step;
  const peak = start + step / 2;
  const speed = c.speed ?? 1;
  // Codec padding can make a short audio track end just before picture.
  // Keep the decoded clock. Require the entire uncertainty to fit inside
  // the observation, with the extra allowance capped at four 60 Hz bins.
  if (drift > 0.04 && (p.duration > w.asset.duration! || drift > 4 / 60 || drift > w.asset.duration! * 0.005 ||
      peak - drift < w.start || peak + drift >= w.end)) return;
  if (peak < w.start || peak >= w.end || start - 4 * step < c.inPoint ||
      (ringing && start + 13 * step > w.end) ||
      start + tail * step > Math.min(c.outPoint, c.inPoint + c.duration * speed)) return;
  const time = (t: number) => c.start + (t - c.inPoint) / speed;
  // A coincident syllable can explain a sharp peak even when the picture
  // has an action. Do not copy speech or guess its exact sound source.
  const bodyEnd = ringing ? start + 13 * step : peak;
  const speechAt = (rows: EditProject["transcript"], at: number, until: number) =>
    !Array.isArray(rows) || rows.some(s => !s || (s.start <= until && s.end > at));
  if (project.sourceSpeech?.some(row => row.assetId === w.asset.id && speechAt(row.segments, peak, bodyEnd)) ||
      speechAt(project.transcript, time(peak), time(bodyEnd))) return;
  const gain = audioMixAt(c, time(peak), timelineTrackGain(project, c)).gain;
  if (!(p.peak * gain >= 0.05)) return;
  return {
    clipId: c.id, observation: w.observation,
    at: time(w.start), until: time(w.end), peakAt: time(peak),
  };
}
export type SourceContact = NonNullable<ReturnType<typeof audible>>;

export function measureSourceContacts(
  project: EditProject, assets: readonly Asset[], brief: unknown,
  cached: (asset: Asset) => Wave | undefined
): ContactPeak[] {
  return windows(project, assets, brief).flatMap(w => {
    const wave = cached(w.asset);
    if (!wave || !Number.isFinite(wave.duration) || !(wave.duration > 0) ||
        !wave.peaks.length || wave.peaks.length > 18000) return [];
    const { peaks, duration } = wave;
    const step = duration / peaks.length;
    const start = Math.max(0, Math.ceil(w.start / step - 0.5));
    const end = Math.min(peaks.length, Math.ceil(w.end / step - 0.5));
    let peakBin = start;
    if (start >= end) return [];
    for (let i = start; i < end; i++) {
      if (!Number.isFinite(peaks[i]) || peaks[i] < 0 || peaks[i] > 1) return [];
      if (peaks[i] > peaks[peakBin]) peakBin = i;
    }
    if (peakBin < 4 || peakBin + 7 >= peaks.length) return [];
    const p = {
      clip: w.clip, observation: w.observation, duration, bins: peaks.length,
      peakBin, peak: peaks[peakBin],
      before: Math.max(...peaks.subarray(peakBin - 4, peakBin - 1)),
      after: Math.max(...peaks.subarray(peakBin + 4, peakBin + 8)),
    };
    if (audible(project, w, p)) return [p];
    if (!w.ring || p.peak < 0.08) return [];
    // A resonant clink can rise sharply, sustain through several crests,
    // then decay. Check the first strong local peak and a continuous
    // ~200 ms body followed by a quieter tail ~450 ms after that peak.
    for (let j = Math.max(4, start, peakBin - 12); j <= peakBin && j + 30 <= peaks.length; j++) {
      if (peaks[j] < p.peak * 0.75 || peaks[j] < peaks[j + 1]) continue;
      const ring = {
        ...p, peakBin: j, peak: peaks[j],
        before: Math.max(...peaks.subarray(j - 4, j)),
        ringFloor: Math.min(...peaks.subarray(j, j + 13)),
        ringCrest: p.peak,
        after: Math.max(...peaks.subarray(j + 25, j + 30)),
      };
      if (audible(project, w, ring)) return [ring];
    }
    return [];
  });
}

/** Bind to the current owner's assets and the actual planner media packet.
 * The server can check consistency, not certify a browser measurement. */
export function plannerSourceContacts(
  project: EditProject, assets: readonly Asset[], brief: unknown,
  packet: readonly SourceEvidence[], measurements: unknown
): SourceContact[] {
  if (!Array.isArray(measurements) || !measurements.length || measurements.length > limit) return [];
  return windows(project, assets, brief).flatMap(w => {
    const rows = measurements.filter(p => p?.clip === w.clip && p?.observation === w.observation);
    if (rows.length !== 1 || !packet.some(m => m.assetId === w.asset.id &&
        (m.input === "original" || (m.input === "stills" &&
          m.times?.some(t => Number.isFinite(t) && t >= w.start && t < w.end))))) return [];
    const contact = audible(project, w, rows[0]);
    return contact ? [contact] : [];
  });
}
