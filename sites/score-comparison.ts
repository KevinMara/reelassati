import type { Asset, EditOperation, EditProject } from "../contracts/workspace";
import type { SourceEvidence } from "../contracts/edit-decision-evidence";
import type { creativeDirection } from "../contracts/creative-direction";
import { recordedDetails, recordedRhythm, scoreSource } from "../contracts/source-rhythm";
import { editorAudioCatalog } from "../contracts/editor-audio-catalog";
import { assertExecutableEditPlan, type EditPlanningContext } from "../contracts/edit-planning-context";
import { assertPlannedAutonomousComposition } from "../contracts/autonomous-operation-order";
import { preflightAutonomousPlan } from "../contracts/autonomous-execution";
import { EditPlanValidationError } from "../contracts/edit-plan-validation";
import { FRAME_AND_QUIET_NOTE, QUIET_ROOM_NOTE, FRAME_AND_SCORE_NOTE, ORIGINAL_FRAME_NOTE, SCORE_ROOM_NOTE } from "../contracts/editorial-repair-notes";
import {
  MARGIN_NOTE, MARGIN_AND_QUIET_NOTE, MARGIN_AND_SCORE_NOTE,
  TRAVEL_NOTE, TRAVEL_AND_QUIET_NOTE, TRAVEL_AND_SCORE_NOTE,
} from "../contracts/editorial-repair-notes";
import { reconcileEditorialCoverage } from "../contracts/editorial-coverage";
import type { guardEndingOffer } from "./ending-offer";

// For each complete second in the first 32 s of the shipped masters, take
// the median of 60 consecutive absolute peaks (800 stereo frames at 48 kHz),
// in dB relative to full scale. These are levels, not perceived loudness,
// beat annotations or a listening review beyond the reviewed 16 seconds.
const levels = new Map<string, number[]>([
  ["335ecc8bbbc5bc0a95ba505500ff7bd66d025be190ff4e2fb0cf974b7ffe1d7f", [-70.5, -55.7, -34.1, -13.9, -16.1, -18.4, -12, -12.2, -11.6, -12.4, -15.5, -17.5, -12.6, -13.3, -12.4, -12.5, -14.8, -15.9, -12.3, -13, -11.2, -11.7, -14.5, -17.4, -11.5, -13.5, -18, -13, -13.1, -11.9, -13.7, -13.7]],
  ["c5217fa77b612d3d627a5400e28133df7a90aed4a479faf3d4240e02e4908219", [-23.5, -27.9, -24.2, -26.2, -24.2, -27.5, -22.1, -23.6, -24.2, -27.8, -21.8, -28.6, -22.7, -26.7, -24.1, -29.4, -22.4, -26.7, -21.4, -26.5, -21.6, -26.4, -20.4, -24.4, -23.1, -25.3, -21.3, -27.8, -20.7, -26.3, -22.1, -29.7]],
  ["efbd5f34c988e69e516d2af0769c795134f710cae8f035a80ddb565e505e6690", [-14, -16.3, -18.4, -20.6, -13.6, -8.5, -16, -21.9, -24.5, -11.9, -14.3, -16.2, -23.1, -19.2, -13.5, -8.9, -17.3, -22.8, -24.2, -11.9, -7.7, -11.4, -9.9, -12.5, -12, -7.8, -10.5, -8, -9.8, -12.2, -10.3, -26.8]],
  ["9662c96676cf1c392644264f2ec12929b94c320b92eaec7a25e2be61d76367da", [-8.5, -15, -9.1, -12.8, -8.2, -10.9, -10.7, -6.9, -15.2, -7.3, -9.7, -9.7, -9.8, -9.5, -8, -9.5, -6.8, -8.6, -8.1, -7.2, -13.2, -7.8, -12.4, -8.6, -12, -8.2, -6.8, -8.5, -6.4, -8, -7.3, -9.5]],
  ["5ce9df7becca8d7707a407090ea3124f2c7a6de4cb85b4ecd57124bcb19e9000", [-26.8, -8.6, -5.8, -7.5, -8.2, -8.3, -8.4, -5.9, -6.3, -7.2, -6.8, -7.1, -6.4, -8.7, -9.1, -6, -5.1, -6.2, -4.5, -6, -4.6, -6.7, -5.5, -6.1, -6.3, -5.2, -5.3, -4.7, -5.2, -5.6, -5.6, -4.9]],
]);

const db = (gain: number) => 20 * Math.log10(gain);
const round = (n: number) => Math.round(n * 10) / 10;
type Evidence = NonNullable<ReturnType<typeof recordedRhythm> | ReturnType<typeof recordedDetails>>;
function levelDifference(assetId: string, evidence: Evidence, gain: number) {
  const song = editorAudioCatalog.find(t => t.type === "music" && "catalog:" + t.id === assetId);
  const bins = song && levels.get(song.sha256);
  if (!bins || evidence.quietUntil > bins.length) return;
  if ("events" in evidence)
    return evidence.events.map(e => round(bins[e.second] + db(gain) - e.peakDb));
  return evidence.medianPeakDb.map((source, i) => round(bins[evidence.quietAt + i] + db(gain) - source));
}

const questions: Record<string, string> = {
  movement: "Does the phrase build into the pass or change when the subject hands off? Compare against motion alone.",
  atmosphere: "Does a sustained opening deepen the hold? Compare its first change with the light or texture in the shot.",
  demonstration: "Can the viewer hear the action stop and inspect the result? Compare the recorded rhythm with an added one.",
  reveal: "Does the music give away the change? Compare delaying its entrance with keeping the reveal unscored.",
  explanation: "Do the quiet words and pauses still carry the thought? Compare a sparse opening with speech alone.",
  contact: "Does an added beat compete with the original contact and decay?",
  performance: "Does an added rhythm displace the performance's own phrasing?",
};

export function compareScoreOptions(
  project: EditProject, assets: readonly Asset[], request: unknown, packet: readonly SourceEvidence[],
  context: EditPlanningContext, direction: NonNullable<ReturnType<typeof creativeDirection>>,
  soloSilence: boolean, measurement: unknown, detailMeasurement?: unknown
) {
  const source = scoreSource(project, assets, request);
  if (!source || !packet.some(p => p.assetId === source.asset.id && p.input !== "indirect")) return;
  const spoken = context.speechEvidence.length || context.speechCaution || project.transcript.length ||
    project.sourceSpeech?.some(s => s.assetId === source.asset.id && s.segments.length);
  const rhythm = !spoken && !soloSilence ? recordedRhythm(project, assets, request, packet, measurement) : undefined;
  const details = !spoken && !soloSilence && measurement === undefined && detailMeasurement !== undefined
    ? recordedDetails(project, assets, request, packet, detailMeasurement) : undefined;
  const evidence = rhythm ?? details;
  const option = direction.options.find(o => o.form !== "preserve");
  const purpose = option?.form ?? "preserve";
  const test = questions[purpose] ?? "What would be lost if the original soundtrack played alone?";
  const recording = spoken ? "Protect the recorded words, including quiet starts and tails."
    : soloSilence ? "Measured silence. Compare a sole score against intentionally holding silence."
    : rhythm ? "Client waveform shows repeated rises, a quieter passage and a return. Preserve that contrast. No sound identity or silence is established."
    : details ? "Brief peaks recur over a low background. Check whether these details carry the shot. Compare the recording alone with a quieter entrance or deliberate counterpoint. Identity and importance unknown."
    : "Sound content unverified. Missing words do not establish silence or a need for music.";
  const zeroOffsetTest = evidence && context.freeSounds.flatMap(item => {
    if (item.type !== "music") return [];
    const difference = levelDifference(item.assetId, evidence, 0.15);
    return difference ? [{ assetId: item.assetId, difference }] : [];
  });
  return {
    purpose, test, recording,
    ...(rhythm && { rhythm }),
    ...(details && { details }),
    ...(evidence && {
      ...(zeroOffsetTest?.length ? {
        zeroOffsetTest,
        units: details
          ? "Each difference follows details.events in order. Built-in music median of 60 peaks at trial gain 0.15 minus the timeline recording peak in that second, dB before fades. The lower-rate timeline may miss high frequencies and differ slightly in time from the 48 kHz master. Positive suggests masking risk only. This is a level estimate, not perceived loudness or exact coincidence. Only listed IDs and seconds at sourceIn 0 are measured. Other excerpts and later levels are unknown."
          : "At sourceIn 0, trial gain 0.15 before fades. Each difference is the music minus the recording in median peak dB for each second of the dip. Positive means a stronger music envelope. Never apply this estimate to a different excerpt or treat it as a target gain.",
      } : {}),
    }),
  };
}

export const SCORE_COMPARISON = [
  "Use project.scoreComparison for this soundtrack decision. Compare the recording on its own with two contrasting suitable openings from freeSounds when available. Choose by what the audience should hear at the actual turn, not catalog order. Use openingReview only inside its time range.",
  "If adding music, name that moment and why this particular entrance helps in the sound reason. Keep the comparison off screen.",
].join(" ");

export const SCORE_COUNTERPOINT = "If you deliberately want a full-length music bed to take the foreground during the quieter passage, also return top-level scoreChoice:{assetId,quietAt,role:'counterpoint',reason}. Use the exact proposed music ID, rhythm.quietAt or details.quietAt as supplied, and the same reason as the sound change.";

type Plan = Parameters<typeof guardEndingOffer>[2];
function intended(choice: unknown, track: EditOperation, evidence: Evidence) {
  const row = choice as Record<string, unknown> | undefined;
  return row?.role === "counterpoint" && row.assetId === track.parameters?.assetId &&
    row.quietAt === evidence.quietAt && row.reason === track.reason && track.reason.trim().length > 0;
}

function reductionDb(gaps: number[], evidence: Evidence) {
  if (!("events" in evidence)) {
    // Both seconds must favor the bed, at least one by 3 dB or more.
    if (gaps.some(v => v <= 0) || Math.max(...gaps) < 3) return;
    return Math.min(6, Math.max(...gaps) + 2);
  }
  // An isolated peak is already the strongest moment in its second.
  // Intervene only if the bed's typical level exceeds at least 3 in 4.
  if (gaps.filter(v => v > 0).length < gaps.length * 0.75) return;
  const sorted = [...gaps].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  const median = (sorted[mid] + sorted[sorted.length % 2 ? mid : mid - 1]) / 2;
  // Reserve extra margin for comparisons based on smaller rises.
  if (median < (evidence.smallerRises ? 6 : 3)) return;
  return Math.min(12, median + (evidence.smallerRises ? 3 : 6));
}

/** Never replace the selected track. Compare the actual proposed gain
 * only where the recording and master clocks still match. */
export function leaveRoomForRecording(
  project: EditProject, assets: Asset[], request: string, evidence: Evidence,
  choice: unknown, plan: Plan, checkpoint: () => void, heldFrameThisPass = false
): Plan {
  const prior = plan.qualityReview?.repairedOperationIds ?? [];
  // Only the route's just-completed frame comparison can be combined.
  // A separate push can disappear entirely, leaving no retained style ID.
  const camera = heldFrameThisPass && [
    { reason: ORIGINAL_FRAME_NOTE, quiet: FRAME_AND_QUIET_NOTE, score: FRAME_AND_SCORE_NOTE },
    { reason: MARGIN_NOTE, quiet: MARGIN_AND_QUIET_NOTE, score: MARGIN_AND_SCORE_NOTE },
    { reason: TRAVEL_NOTE, quiet: TRAVEL_AND_QUIET_NOTE, score: TRAVEL_AND_SCORE_NOTE },
  ].find(c => plan.summary === "Prepared " + plan.changes.length + " changes. " + c.reason);
  if (heldFrameThisPass) {
    if (!camera || !plan.qualityReview || prior.length > 1) return plan;
    const moving = camera.reason === TRAVEL_NOTE;
    if (moving && prior.length !== 1) return plan;
    if (prior.some(id => !plan.changes.some(c =>
      c.id === id && c.type === "style" && c.reason === camera.reason &&
      (moving ? c.parameters?.visual?.keyframes?.length === 2 :
        !c.parameters?.scaleMove && !c.parameters?.visual?.keyframes?.length)
    ))) return plan;
  }
  if (!scoreSource(project, assets, request) || (!heldFrameThisPass && prior.length) ||
      plan.qualityReview?.omittedSounds?.length || plan.qualityReview?.withdrawn.length ||
      plan.changes.some(c => c.status !== "proposed" || c.provenance || c.reviewedAt ||
        c.parameters?.styleSource || !["style", "sound"].includes(c.type))) return plan;
  const sounds = plan.changes.filter(c => c.type === "sound");
  const track = sounds[0], p = track?.parameters;
  if (sounds.length !== 1 || !p?.assetId || track.start !== 0 || Math.abs(track.end - project.duration) > 1e-6 ||
      p.sourceIn || p.speed || p.syncGraphicLabel || p.scoreClock || p.replacementCue || p.answerCue ||
      (p.fadeIn ?? 0) > evidence.quietAt || track.end - (p.fadeOut ?? 0) < evidence.quietUntil ||
      typeof p.volume !== "number" || !(p.volume >= 0.08 && p.volume <= 0.25) ||
      intended(choice, track, evidence)) return plan;
  const details = "events" in evidence;
  if (details && !editorAudioCatalog.some(t => "catalog:" + t.id === p.assetId && t.duration >= track.end)) return plan;
  const gaps = levelDifference(p.assetId, evidence, p.volume);
  const reduction = gaps && reductionDb(gaps, evidence);
  if (!reduction) return plan;
  const reason = details ? QUIET_ROOM_NOTE : SCORE_ROOM_NOTE;
  const volume = Number((p.volume * 10 ** (-reduction / 20)).toFixed(4));
  const changes = plan.changes.map(c => c === track
    ? { ...c, reason, parameters: { ...p, volume } } : c);
  try {
    assertExecutableEditPlan(changes);
    assertPlannedAutonomousComposition(project, changes);
    const review = preflightAutonomousPlan(project, changes, assets, checkpoint, { request }, [], true);
    if (review.omitted.length || review.omittedSounds?.length || review.changes.length !== changes.length ||
        review.changes.some((op, i) => op.id !== changes[i].id)) return plan;
  } catch (error) {
    checkpoint();
    if (!(error instanceof EditPlanValidationError)) throw error;
    return plan;
  }
  const coverage = plan.editorialCoverage;
  const note = camera ? (details ? camera.quiet : camera.score) : reason;
  return {
    ...plan, changes, summary: "Prepared " + changes.length + " changes. " + note,
    editorialNotes: plan.editorialNotes.filter(n => n.kind !== "decision"),
    qualityReview: { ...plan.qualityReview, repairedOperationIds: [...prior, track.id], withdrawn: [] },
    editorialCoverage: coverage && reconcileEditorialCoverage({
      ...coverage,
      scenes: coverage.scenes.map(s => s.operationIds.includes(track.id)
        ? { ...s, reason: s.operationIds.some(id => prior.includes(id)) ? note : reason }
        : s),
    }, changes),
  };
}
