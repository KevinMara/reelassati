import { correctionPhrases } from "@contracts/saved-style-callouts";
import { measuredPair } from "@contracts/strike-option";
import { numberRevealAt } from "@contracts/number-reveal";
import type { EditProject } from "@contracts/workspace";
import type { TimelineWaveform } from "./timeline-media";

// A sustained voiced-to-unvoiced transition inside the reported word can
// corroborate a late attack. This is not a new recognized word boundary.
// Reject quiet gaps, noisy beds, weak evidence and competing transitions.
function attackPhase(wave: TimelineWaveform | undefined, start: number, end: number) {
  if (!wave?.periodicity || wave.peaks.length !== wave.periodicity.length ||
      end > wave.duration || wave.duration > 300) return 0;
  const { peaks, periodicity } = wave;
  const step = wave.duration / peaks.length;
  if (!(step > .016 && step <= .017)) return 0;
  const span = end - start;
  const candidates: number[] = [];
  for (let i = Math.ceil(start/step); i*step <= Math.min(start+.15,start+.4*span,end-.2); i++) {
    if (i < 5 || i+10 >= peaks.length || (i+10)*step >= end ||
        periodicity[i-1] < 55 || periodicity[i] > 45 ||
        !peaks.subarray(i-5,i+10).every(p => p > .025 && p <= 1) ||
        periodicity.subarray(i-5,i).filter(v => v >= 70).length < 4 ||
        !periodicity.subarray(i,i+4).every(v => v <= 50) ||
        periodicity.subarray(i+4,i+10).filter(v => v >= 65).length < 3) continue;
    candidates.push((i*step-start)/span);
  }
  return candidates.length === 1 ? candidates[0] : 0;
}

/** Only for new automatic captions on an original, locally measured source.
 * A protected or user-selected transcript never enters this path. */
export function revealCorrection(
  project: EditProject, measurements: unknown, request: string,
  wave?: TimelineWaveform
): EditProject {
  const assetId = project.clips[0]?.assetId;
  if (!assetId || request !== "") return project;
  const pair = measuredPair(project, measurements, request, [{ assetId, input:"original" }]);
  if (!pair) return project;
  const copy = correctionPhrases(project,pair);
  const reply = copy?.reply;
  const word = reply?.words?.at(-1);
  const source = project.sourceSpeech?.find(s => s.assetId === assetId)?.segments.at(-1)?.words?.at(-1);
  if (!reply || !word || !source || reply.numberReveal ||
      Math.abs(word.start - source.start - pair.offset) > .001 ||
      Math.abs(word.end - source.end - pair.offset) > .001 ||
      word.start < pair.first.sourceTime + pair.offset ||
      word.end > pair.second.sourceTime + pair.offset) return project;
  const phase = attackPhase(wave,source.start,source.end);
  const updated = {
    ...reply,
    numberReveal: { text: reply.text, phase, confirmationAt: pair.second.sourceTime },
  };
  if (numberRevealAt(updated) == null) return project;
  return { ...project, transcript: project.transcript.map(r => r === reply ? updated : r) };
}
