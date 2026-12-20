import type { Asset, EditOperation, EditProject } from "../contracts/workspace";
import { delegatesEditChoices } from "../contracts/automatic-direction";
import { isPrimaryFootage } from "../contracts/timeline-layers";
import { assertExecutableEditPlan, type EditPlanningContext } from "../contracts/edit-planning-context";
import { assertPlannedAutonomousComposition } from "../contracts/autonomous-operation-order";
import { preflightAutonomousPlan } from "../contracts/autonomous-execution";
import { EditPlanValidationError } from "../contracts/edit-plan-validation";
import type { EditPlanQualityReview } from "../contracts/edit-plan-quality";
import type { EditorialNote } from "../contracts/editorial-notes";
import { reconcileEditorialCoverage, type EditorialCoverageReview } from "../contracts/editorial-coverage";
import { MARGIN_NOTE, ORIGINAL_FRAME_NOTE, TRAVEL_NOTE } from "../contracts/editorial-repair-notes";
import { preserveGroundedHighlightTravel } from "../contracts/preserve-highlight-travel";
import { normalizeSourceVisualEvidence } from "../contracts/source-visual-evidence";
import { normalizeVisual, visualPose } from "../contracts/clip-visual";
import { sourcePointToCanvas } from "../contracts/source-canvas-point";

export const CAMERA_COMPARISON = [
  "Before combining a full-shot push-in, color treatment and music bed, compare the moving crop with the original framing.",
  "What would be lost by holding the original shot? Prefer it unless a specific visible or spoken event benefits from the zoom.",
  "Look through the end of the move. Keep room for the next subject, labels and hands at the frame edge even when the opening warrants a closer view.",
  "To choose that push, include a short exact distinctive excerpt from the current scene's visualEvidence in the style reason and explain the advantage there.",
  "Return top-level cameraChoice:{sceneId,observationIndex,detail} with that same excerpt in detail (8 or more letters or numbers).",
  "Only when no visual observation is available use {sceneId,speechId,detail} from complete speechEvidence instead. Keep citations out of on-screen copy.",
].join(" ");

type Result = {
  changes: EditOperation[];
  summary: string;
  editorialNotes: EditorialNote[];
  qualityReview?: EditPlanQualityReview;
  editorialCoverage?: EditorialCoverageReview;
};
type Cue = { sceneId: string; observationIndex?: number; speechId?: string; text: string };
const clean = (s: string) => s.normalize("NFC").replace(/\s+/gu, " ").trim();
const length = (s: string) => Array.from(s.replace(/[^\p{L}\p{N}]/gu, "")).length;
const color = [
  "colorLut", "brightness", "contrast", "saturation", "exposure", "temperature",
  "tint", "highlights", "shadows", "whites", "blacks",
] as const;

/** Only a fresh single occurrence. The caller also checks full-program
 * delegation, selection, grade, source mode and reviewed dialogue. */
export function cameraCues(project: EditProject, request: unknown, context: EditPlanningContext): Cue[] {
  const [clip] = project.clips;
  if (!delegatesEditChoices(request) || project.editStyleTemplate || project.referenceStyleBrief?.trim() ||
      project.analyzerOptimization || project.storyBeats?.length || project.proposedChanges?.length ||
      project.trackSettings?.length || project.lastCommand?.trim() || project.clips.length !== 1 ||
      !clip.assetId || clip.track !== "video" || !isPrimaryFootage(clip) || clip.hidden || clip.locked ||
      clip.graphic || clip.groupId || clip.linkId || clip.transitionHandle || clip.shotTransition ||
      clip.start !== 0 || clip.inPoint !== 0 || (clip.speed ?? 1) !== 1 ||
      clip.duration !== project.duration || clip.outPoint !== clip.duration ||
      clip.visual || clip.visualStart != null || clip.visualDuration != null || clip.fit ||
      clip.fadeIn || clip.fadeOut || color.some(key => clip[key] != null)) return [];

  const scenes = context.scenes.filter(s => s.sources.length === 1 &&
    s.sources[0].clipId === clip.id && s.sources[0].assetId === clip.assetId && !s.sources[0].locked);
  const pictures: Cue[] = [];
  for (const scene of scenes)
    scene.observations.forEach((row, observationIndex) => {
      if (row.clipId === clip.id && row.visualEvidence && (row.confidence ?? 1) >= 0.45 &&
          row.start < scene.end && row.end > scene.start && length(row.visualEvidence) >= 8)
        pictures.push({ sceneId: scene.id, observationIndex, text: clean(row.visualEvidence) });
    });
  if (pictures.length || context.multilingualClips?.includes(clip.id) || scenes.some(s => s.observations.length)) return pictures;
  const speech: Cue[] = [];
  for (const row of context.speechEvidence) {
    if (row.clipId !== clip.id || row.assetId !== clip.assetId || row.partial || length(row.text) < 8) continue;
    for (const s of scenes)
      if (s.speechIds.includes(row.id) && row.start < s.end && row.end > s.start)
        speech.push({ sceneId: s.id, speechId: row.id, text: clean(row.text) });
  }
  return speech;
}

// Scene IDs restart on each project. Require a matching excerpt in the
// actual proposed move's reason, not just an in-range scene number.
function grounded(cues: Cue[], choice: unknown, reason: string) {
  if (!choice || typeof choice !== "object" || Array.isArray(choice)) return false;
  const row = choice as Record<string, unknown>;
  if (typeof row.detail !== "string" || row.detail.length > 300) return false;
  const detail = clean(row.detail), why = clean(reason);
  return length(detail) >= 8 && why.includes(detail) && length(why.replaceAll(detail, "")) >= 8 &&
    cues.some(s => row.sceneId === s.sceneId && row.observationIndex === s.observationIndex &&
      row.speechId === s.speechId && s.text.includes(detail));
}

// Compare only a continuous push bundled with full-shot grading and a
// music bed. Leave a pan, reveal, cut, accent, timed cue or designed crop
// alone. The music's identity and the wording of the plan are immaterial.
function fullPush(project: EditProject, context: EditPlanningContext, operations: EditOperation[]) {
  if (operations.some(op => op.status !== "proposed" || op.provenance || op.reviewedAt ||
      op.parameters?.styleSource || op.start !== 0 || Math.abs(op.end - project.duration) > 1e-6 ||
      (op.type !== "style" && op.type !== "sound"))) return;
  const beds = operations.filter(op => op.type === "sound");
  if (beds.length !== 1 || !context.freeSounds.some(sound =>
    sound.assetId === beds[0].parameters?.assetId && sound.type === "music")) return;
  const styles = operations.filter(op => op.type === "style");
  const controls = new Set<string>([...color, "visual", "scaleMove", "fadeIn", "fadeOut"]);
  if (!styles.some(op => color.some(key => op.parameters?.[key] != null)) ||
      styles.some(op => op.targetClipIds.length !== 1 || op.targetClipIds[0] !== project.clips[0].id ||
        !op.parameters || Object.keys(op.parameters).some(k => !controls.has(k)))) return;
  const moving = styles.filter(op => op.parameters?.visual || op.parameters?.scaleMove);
  if (moving.length !== 1) return;
  const op = moving[0], patch = op.parameters!.visual, keys = patch?.keyframes;
  if (!patch || !keys || keys.length !== 2 ||
      Object.keys(patch).some(k => !["keyframes", "entrance", "exit"].includes(k)) ||
      [patch.entrance, patch.exit].some(t => t && (t.kind !== "dissolve" || t.at != null || t.sourceDuration != null))) return;
  const [first, last] = keys, move = op.parameters!.scaleMove;
  // At most a small centering offset inside the new crop.
  if (first.at !== 0 || first.scale !== 1 || first.x || first.y || last.at !== 1 || !(last.scale > 1) ||
      keys.some(k => k.opacity !== 1 || k.rotation !== 0) ||
      Math.hypot(last.x, last.y) > Math.min(1, (last.scale - 1) * 50) ||
      (move && (move.from !== first.scale || move.to !== last.scale))) return;
  return op;
}

// The cited moment can be well framed while a later hand, label or
// subject runs out of room. A reviewed rectangle is a conservative union
// over its interval. It describes risk, never exact pixel loss.
function crowdsEdge(project: EditProject, assets: Asset[], push: EditOperation) {
  const [clip] = project.clips;
  const asset = assets.find(a => a.id === clip.assetId);
  const reviews = project.sourceReviews?.filter(r => r.assetId === clip.assetId);
  if (!asset || asset.kind !== "video" || asset.status !== "ready" ||
      !asset.width || !asset.height || !asset.duration || reviews?.length !== 1 ||
      Math.abs(asset.duration - clip.duration) > .001) return false;
  const ratio = project.aspectRatio === "9:16" ? 9 / 16 :
    project.aspectRatio === "16:9" ? 16 / 9 : project.aspectRatio === "1:1" ? 1 : 0;
  if (!ratio || !Number.isFinite(asset.width) || asset.width < 1 ||
      !Number.isFinite(asset.height) || asset.height < 1) return false;
  // cameraCues admits only an untouched clip. Both preview and export fit
  // that picture inside the canvas. A bar protects one axis but not the other.
  const size = { width: asset.width, height: asset.height };
  const canvas = { width: ratio, height: 1 };
  const view = normalizeSourceVisualEvidence(reviews[0].visualProtection, asset.duration);
  if (view.coverage === "unknown") return false;
  const v = normalizeVisual(push.parameters?.visual);
  return view.regions.some(({ start, end, rect: r, confidence }) => {
    if (confidence < .75 || end - start < .25 ||
        !view.reviewedRanges.some(t => t.start <= start && t.end >= end)) return false;
    // At least 250 ms of encroachment on this monotone two-key move.
    // Allow ordinary centered subjects and small changes in clearance.
    const pose = visualPose(v, (end - .25) / clip.duration);
    const cramped = (margin: number, shift: number) => {
      const after = .5 + (margin - .5) * pose.scale + shift / 100;
      return margin - after >= .015 && after <= .03;
    };
    const first = sourcePointToCanvas(clip, start, r, size, canvas);
    const last = sourcePointToCanvas(clip, start, { x: r.x + r.width, y: r.y + r.height }, size, canvas);
    return cramped(first.x / 100, pose.x) || cramped(1 - last.x / 100, -pose.x) ||
      cramped(first.y / 100, pose.y) || cramped(1 - last.y / 100, -pose.y);
  });
}

/** One comparison before signing. Neither branch starts a repair request.
 * Keep independent color, fades and mix settings byte-for-byte. */
export function compareAutomaticCamera(
  project: EditProject, assets: Asset[], context: EditPlanningContext,
  request: string, choice: unknown, plan: Result, checkpoint: () => void,
  travel?: Parameters<typeof preserveGroundedHighlightTravel>[0]
): Result {
  const prior = plan.qualityReview;
  if (prior?.withdrawn.length || prior?.omittedSounds?.length || prior?.repairedOperationIds.length) return plan;
  const cues = cameraCues(project, request, context);
  if (!cues.length) return plan;
  const push = fullPush(project, context, plan.changes);
  if (!push) return plan;
  const cited = grounded(cues, choice, push.reason);
  const crowded = cited && crowdsEdge(project, assets, push);
  let changes: EditOperation[];
  let reason: string;
  if (cited && !crowded) {
    // The usual travel comparison precedes this one. Only consider
    // additional recipes after the shot has actually earned its move.
    const reduced = preserveGroundedHighlightTravel(travel, plan.changes);
    if (!reduced || !reduced.some(op => op.id === push.id && op.reason === TRAVEL_NOTE)) return plan;
    changes = reduced;
    reason = TRAVEL_NOTE;
  } else {
    reason = crowded ? MARGIN_NOTE : ORIGINAL_FRAME_NOTE;
    const parameters = { ...push.parameters };
    delete parameters.scaleMove;
    const visual = { ...parameters.visual };
    delete visual.keyframes;
    if (Object.keys(visual).length) parameters.visual = visual;
    else delete parameters.visual;
    changes = plan.changes.flatMap(op => op !== push ? [op] : Object.keys(parameters).length
      ? [{ ...op, label: "Style", reason, parameters }] : []);
  }
  const retained = changes.some(op => op.id === push.id);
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
  return {
    ...plan, changes,
    summary: "Prepared " + changes.length + " changes. " + reason,
    editorialNotes: plan.editorialNotes.filter(n => n.kind !== "decision"),
    qualityReview: { ...prior, repairedOperationIds: retained ? [push.id] : [], withdrawn: [] },
    editorialCoverage: coverage && reconcileEditorialCoverage({
      ...coverage,
      scenes: coverage.scenes.map(s => s.operationIds.includes(push.id)
        ? { ...s, reason } : s),
    }, changes),
  };
}
