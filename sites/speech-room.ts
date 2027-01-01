import type { Asset, EditOperation, EditProject } from "../contracts/workspace";
import type { EditorialSpeechEvidence } from "../contracts/editorial-evidence";
import { delegatesEditChoices } from "../contracts/automatic-direction";
import { editorAudioCatalog } from "../contracts/editor-audio-catalog";
import { audioMixAt } from "../contracts/audio-mix";
import { effectiveTimelineClips, timelineTrackGain } from "../contracts/timeline-mixer";
import { SPEECH_ROOM_NOTE } from "../contracts/editorial-repair-notes";
import { reconcileEditorialCoverage } from "../contracts/editorial-coverage";
import { assertExecutableEditPlan } from "../contracts/edit-planning-context";
import { assertPlannedAutonomousComposition } from "../contracts/autonomous-operation-order";
import { preflightAutonomousPlan } from "../contracts/autonomous-execution";
import { EditPlanValidationError } from "../contracts/edit-plan-validation";
import type { guardEndingOffer } from "./ending-offer";
import { accentWindow } from "./accent-windows";

type Plan = Parameters<typeof guardEndingOffer>[2];
function speakingAt(row: EditorialSpeechEvidence, at: number) {
  if (row.provisionalWords?.length || at < row.start || at >= row.end) return false;
  if (row.words.length)
    return row.words.some(word => word.text.trim() && word.start <= at && word.end > at);
  // Some recognizers return phrases only. A complete short utterance can
  // constrain an effect level without inventing timestamps for its words.
  return !row.partial && row.end - row.start <= 4 && /\p{L}/u.test(row.text) &&
    !/[[\]()♪♫]/u.test(row.text);
}

function masterWindow(op: EditOperation) {
  const p = op.parameters;
  if (op.type !== "sound" || !p || (p.sourceIn ?? 0) !== 0 ||
      (p.fadeIn ?? .015) !== .015 || (p.fadeOut ?? .04) !== .04 ||
      p.speed || p.replacementCue || p.scoreClock || p.prompt || p.syncGraphicSourceTime != null ||
      p.syncGraphicLabel || p.answerCue) return;
  const entry = editorAudioCatalog.find(e => p.assetId === "catalog:" + e.id);
  if (!entry || Math.abs(op.end - op.start - entry.duration) > 1e-6) return;
  return accentWindow(entry);
}

/** Before signing the chosen effect. This is a conservative
 * ceiling for a new effect, never a measurement of the speaker's loudness.
 * The recording, any authored levels, timing, fades and source stay intact. */
export function leaveRoomForSpeech(
  project: EditProject, assets: Asset[], speech: readonly EditorialSpeechEvidence[], request: string,
  plan: Plan, checkpoint: () => void
): Plan {
  if (!delegatesEditChoices(request) || !speech.length ||
      project.analyzerOptimization || project.editStyleTemplate || project.referenceStyleBrief?.trim() ||
      plan.qualityReview?.omittedSounds?.length || plan.qualityReview?.withdrawn.length ||
      plan.qualityReview?.repairedOperationIds?.length ||
      !plan.changes.some(c => c.type === "sound") ||
      // A new cue could inherit a non-unity audio lane after allocation.
      project.trackSettings?.some(row => row.soloSound || (row.kind === "audio" && (row.gain ?? 1) !== 1)) ||
      plan.changes.some(c => c.status !== "proposed" || c.provenance || c.reviewedAt ||
        c.parameters?.styleSource ||
        !["sound", "caption", "graphic", "style", "silence", "broll"].includes(c.type))) return plan;
  const speakers = new Map(effectiveTimelineClips(project)
    .filter(c => !c.muted && !c.graphic && !c.transitionHandle && !c.shotTransition)
    .map(c => [c.id, c]));
  const repairs: string[] = [];
  const changes = plan.changes.map(op => {
    const master = masterWindow(op);
    if (!master || plan.changes.some(c => c.type === "silence" && c.start < op.end && c.end > op.start)) return op;
    const at = op.start + master.frame / 48000 + .010;
    const gain = op.parameters?.volume ?? .2;
    if (!(gain > 0 && gain <= 2)) return op;
    let ceiling = gain;
    for (const row of speech) {
      const clip = speakers.get(row.clipId);
      if (!clip || clip.assetId !== row.assetId || !speakingAt(row, at)) continue;
      const voice = audioMixAt(clip, at, timelineTrackGain(project, clip)).gain;
      if (!(voice > 0)) continue;
      // Target at most -30 dBFS over the loudest 20 ms at unity dialogue
      // gain. Follow a quieter source mix, including source-time gain keys.
      // Respect the inspector's minimum positive gain and never increase
      // a quiet cue or chase a boosted recording.
      const limit = Math.min(1, voice) * 10 ** ((-30 - master.rmsDbfs) / 20);
      ceiling = Math.min(ceiling, Math.max(.01, Math.floor(limit * 10000) / 10000));
    }
    if (ceiling === gain) return op;
    repairs.push(op.id);
    return { ...op, reason: SPEECH_ROOM_NOTE, parameters: { ...op.parameters, volume: ceiling } };
  });
  if (!repairs.length) return plan;
  try {
    assertExecutableEditPlan(changes);
    assertPlannedAutonomousComposition(project, changes);
    const review = preflightAutonomousPlan(project, changes, assets, checkpoint, { request }, [], true);
    if (review.omitted.length || review.omittedSounds?.length ||
        review.changes.length !== changes.length ||
        review.changes.some((op, i) => op.id !== changes[i].id)) return plan;
  } catch (error) {
    checkpoint();
    if (!(error instanceof EditPlanValidationError)) throw error;
    return plan;
  }
  const coverage = plan.editorialCoverage;
  return {
    ...plan, changes, summary: `Prepared ${changes.length} ${changes.length === 1 ? "change" : "changes"}. ${SPEECH_ROOM_NOTE}`,
    editorialNotes: plan.editorialNotes.filter(n => n.kind !== "decision"),
    qualityReview: { ...plan.qualityReview, repairedOperationIds: repairs, withdrawn: [] },
    editorialCoverage: coverage && reconcileEditorialCoverage({
      ...coverage,
      scenes: coverage.scenes.map(s => s.operationIds.some(id => repairs.includes(id))
        ? { ...s, reason: SPEECH_ROOM_NOTE } : s),
    }, changes),
  };
}
