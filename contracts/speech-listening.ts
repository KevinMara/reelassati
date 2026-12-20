import type { Asset, EditProject } from "./workspace";
import { needsMultilingualReview } from "./analyzer-speech";
import type { SourceEvidence } from "./edit-decision-evidence";
import { buildEditorialSpeechEvidence, type EditorialSpeechEvidence } from "./editorial-evidence";

// Multilingual recognition can attach the room tone before a new phrase
// to the word itself. Point back to the original for comparison. These are
// listening ranges only, never silence, sentiment, trim or subtitle times.
type Wave = { peaks: Float32Array; duration: number };
export type ListeningPair = {
  clipId: string; assetId: string; offset: number;
  first: number; firstEnd: number; last: number; lastEnd: number;
};

function listeningPairs(project: EditProject, rows: EditorialSpeechEvidence[]) {
  const clip = project.clips[0];
  if (project.clips.length !== 1 || !clip?.assetId || clip.track !== "video" ||
    clip.hidden || clip.locked || clip.muted || clip.graphic || clip.transitionHandle ||
    clip.start !== 0 || (clip.speed ?? 1) !== 1 || clip.duration !== project.duration ||
    !Number.isFinite(clip.inPoint) || clip.inPoint < 0 ||
    !(Math.abs(clip.outPoint - clip.inPoint - clip.duration) < 0.001) ||
    project.referenceStyleBrief?.trim() || project.editStyleTemplate || project.analyzerOptimization) return;
  const records = project.sourceSpeech?.filter(s => s.assetId === clip.assetId);
  const rec = records?.[0];
  if (!rec || records?.length !== 1 || !needsMultilingualReview(rec) ||
    (!rec.provenance && !(rec.range && rec.parentSpeechRecordId?.trim())) ||
    (rec.range && (clip.inPoint < rec.range.start || clip.outPoint > rec.range.end + 1e-6))) return;
  if (rows.length < 3 || rows.length > 200 ||
    rows.some(r => r.clipId !== clip.id || r.assetId !== clip.assetId || r.partial ||
      !r.words.length || r.speaker !== rows[0].speaker)) return;
  const words = rows.flatMap(r => r.words);
  if (words.length < 12 || words.length > 1000 ||
    words.some((w, i) => !(w.start >= 0 && w.end > w.start && w.end <= clip.duration + 1e-6) ||
      (i > 0 && w.start < words[i - 1].end - 1e-6))) return;
  const times = words.map(w => w.end - w.start).sort((a,b) => a - b);
  const floor = Math.max(1.5, 3 * times[Math.floor(times.length / 2)]);
  const long = words.flatMap((w,i) => w.end - w.start >= floor - 1e-6 ? [i] : []);
  if (long.length < 2 || long.length > 16) return;
  const pairs: ListeningPair[] = [];
  for (let i = 1; i < long.length; i++) {
    const a = long[i - 1], b = long[i];
    if (b - a < 5 || a < 3 || b >= words.length - 2) continue;
    const first = words[a], last = words[b];
    if (first.end - first.start > 3 || last.end - last.start > 3 ||
      last.start - first.end < 2 || last.start - first.end > 12) continue;
    pairs.push({ clipId: clip.id, assetId: clip.assetId, offset: clip.inPoint,
      first: first.start, firstEnd: first.end, last: last.start, lastEnd: last.end });
  }
  return pairs;
}

// Require a low-level run and a sustained return on *both* outliers. A long
// held vowel, a music bed or a missing waveform supplies no additional hint.
export async function measureListeningPair(project: EditProject, assets: Asset[],
  read: (a: Asset) => Wave | undefined | Promise<Wave | undefined>) {
  if (project.clips.length !== 1 || !project.sourceSpeech?.some(needsMultilingualReview)) return;
  const pairs = listeningPairs(project, buildEditorialSpeechEvidence(project, assets));
  if (!pairs?.length) return;
  const asset = assets.find(a => a.id === pairs[0].assetId);
  if (!asset || asset.kind !== "video" || !asset.duration) return;
  const wave = await read(asset);
  if (!wave || !(Math.abs(wave.duration - asset.duration) <= 0.05)) return;
  const step = wave.duration / wave.peaks.length;
  if (!(step >= 0.005 && step <= 0.035) || project.clips[0].outPoint > wave.duration + 0.05) return;
  function returns(peaks: Float32Array, start: number, stop: number) {
    let quiet = 0, ready = false, raised = 0, longest = 0;
    for (let i = Math.ceil(start / step); i < Math.floor(stop / step); i++) {
      const p = peaks[i];
      if (!(p >= 0 && p <= 1)) return false;
      quiet = p < 0.012 ? quiet + step : 0;
      if (quiet >= 0.45) ready = true;
      raised = ready && p >= 0.06 ? raised + step : 0;
      longest = Math.max(longest, raised);
    }
    return longest >= 0.12;
  }
  const matches = pairs.filter(hint =>
    returns(wave.peaks, hint.offset + hint.first, hint.offset + hint.firstEnd) &&
    returns(wave.peaks, hint.offset + hint.last, hint.offset + hint.lastEnd));
  return matches.length === 1 ? matches[0] : undefined;
}

export function plannerListeningPair(project: EditProject, rows: EditorialSpeechEvidence[],
  packet: SourceEvidence[], raw: unknown) {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return;
  const h = listeningPairs(project, rows)?.find(pair =>
    Object.entries(pair).every(([k,v]) => (raw as Record<string, unknown>)[k] === v));
  if (!h || !packet.some(p => p.assetId === h.assetId && p.input === "original")) return;
  const time = (t: number) => Math.round(t * 1000) / 1000;
  return {
    clipId: h.clipId,
    listenOnTimeline: [time(h.first), time(h.lastEnd)],
    compare: "Two unusually long word timings contain lower recorded levels followed by louder sound. Inspect the original through the following sentence. Compare the whole account with just the necessary setup and a complete thought between these changes in level. Check the expression during the line and after it. Keep the pause if it carries meaning. Avoid an extra hold that changes the tone. Preserve attribution, qualifications, changes of language and any later reversal. These are listening pointers only. Never trim at them or infer silence, speaker identity or intent from them.",
  };
}
