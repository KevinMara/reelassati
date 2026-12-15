import { delegatesEditChoices } from "./automatic-direction";
import { editorAudioCatalog } from "./editor-audio-catalog";
import { isGraphicLinkedSound } from "./edit-effect-evidence";
import { directSoundReference } from "./reference-brief";
import type { EditOperation, EditProject } from "./workspace";

/** Before signing a new, whole-project Auto-edit only. Keep the approved
 * range on the original timeline. Timed effects still follow the picture. */
export function continuousAutomaticScore(
  project: EditProject,
  operations: EditOperation[],
  request: unknown,
  activeDirectReference = false
): EditOperation[] | undefined {
  const brief = project.referenceStyleBrief;
  if (brief?.trim()) {
    // The movie informs sound treatment. It supplies neither the backing
    // track nor a beat map. Only carry a newly chosen bed across the cuts.
    const [clip] = project.clips;
    const source = activeDirectReference && directSoundReference(brief);
    if (!source || project.clips.length !== 1 || source === clip.assetId ||
        clip.audioMix || clip.muted || clip.graphicCue || clip.transitionHandle ||
        project.storyBeats?.length || operations.some(op =>
          (op.type === "silence" || op.type === "sound") &&
          (op.targetClipIds.length !== 1 || op.targetClipIds[0] !== clip.id)
        )) return;
  }
  if (
    !delegatesEditChoices(request) ||
    project.editStyleTemplate ||
    project.analyzerOptimization || project.trackSettings?.length ||
    project.clips.some(c => c.track === "audio" || c.locked || c.linkId || c.groupId || c.shotTransition) ||
    operations.some(op =>
      op.status !== "proposed" || op.provenance || op.reviewedAt ||
      op.parameters?.styleSource ||
      ["trim", "delete", "split", "transition", "move", "pacing"].includes(op.type)
    )
  ) return;

  const cuts = operations.filter(op => op.type === "silence");
  if (!cuts.length || cuts.some(c =>
    !(c.start > 0 && c.start < c.end && c.end < project.duration)
  )) return;

  let score: EditOperation | undefined;
  for (const op of operations) {
    if (op.type !== "sound") continue;
    const p = op.parameters;
    const row = editorAudioCatalog.find(entry => "catalog:" + entry.id === p?.assetId);
    if (!row || !p) return;
    if (row.type === "sfx") continue;
    if (
      score || p.scoreClock || p.sourceIn || p.speed || isGraphicLinkedSound(op) ||
      p.syncGraphicSourceTime != null || p.prompt || op.start !== 0 ||
      Math.abs(op.end - project.duration) > 1e-6 ||
      row.duration < op.end
    ) return;
    score = op;
  }
  if (!score) return;
  const retained = score.end - cuts.reduce((sum, c) => sum + c.end - c.start, 0);
  if (!(retained >= 2 * Math.max(
    score.parameters?.fadeIn ?? 0.015, score.parameters?.fadeOut ?? 0.04
  ))) return;
  return operations.map(op => op !== score ? op : {
    ...op,
    parameters: { ...op.parameters, scoreClock: "retained" },
  });
}
