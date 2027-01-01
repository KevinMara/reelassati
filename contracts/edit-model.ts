import { editReference } from "./reference-brief";
import type { EditProject } from "./workspace";
import type { GradeOnlyRange } from "./grade-only";
import { PREVIOUS_EDIT_MODEL, ROUTE_MODELS, executionModel } from "./model-plan";

export const EDIT_MODELS = [
  PREVIOUS_EDIT_MODEL,
  "moonshotai/kimi-k3.1-pro",
  ROUTE_MODELS.execution,
] as const;
export type EditModel = (typeof EDIT_MODELS)[number];
export type EditEffort = "balanced" | "max";
export function editModel(value: unknown, specialist = false): EditModel {
  // Old saved requests can refer to either original model. The authenticated
  // rollout selects the execution contract, never a setting inside an edit.
  if (value === undefined || value === PREVIOUS_EDIT_MODEL || value === EDIT_MODELS[1])
    return executionModel(specialist);
  if (specialist && value === ROUTE_MODELS.execution) return ROUTE_MODELS.execution;
  throw new Error("Choose a supported editing model.");
}
export const editReasoningEffort = (value: unknown) =>
  value === "max" ? ("high" as const) : ("low" as const);

/**
 * The operator pilot can use Flash's routine effort for one isolated
 * numeric grade on a single untreated shot. Never infer simplicity from
 * a short prompt or an empty timeline. A retry or style match stays at
 * full effort. This policy does not apply to the chat's manual selector.
 */
export function automaticPlanningEffort(
  project: Pick<EditProject,"clips"|"editStyleTemplate"|"referenceStyleBrief"|"analyzerOptimization">,
  options: {
    specialist: boolean;
    grade?: {range: GradeOnlyRange; targets: string[]} | null;
    retry?: boolean;
  }
): EditEffort {
  const {grade} = options;
  if (!options.specialist || !grade || options.retry || project.editStyleTemplate ||
      project.referenceStyleBrief || project.analyzerOptimization || grade.targets.length !== 1)
    return "max";
  const {start,end} = grade.range;
  const shot = project.clips.find(c => c.id === grade.targets[0]);
  if (!shot || shot.track !== "video" || !shot.assetId || shot.graphic || shot.transitionHandle ||
      shot.hidden || shot.locked || shot.linkId || shot.groupId || shot.shotTransition || shot.colorLut ||
      shot.visual || (shot.speed ?? 1) !== 1 ||
      !(start >= shot.start && end > start && end <= shot.start + shot.duration && end - start <= 15))
    return "max";
  const treatment = [shot.exposure, shot.temperature, shot.tint, shot.highlights, shot.shadows,
    shot.whites, shot.blacks, shot.brightness].some(value => (value ?? 0) !== 0) ||
    (shot.contrast ?? 1) !== 1 || (shot.saturation ?? 1) !== 1;
  return treatment ? "max" : "balanced";
}

/** Output includes the reasoning, the edit decisions and the per-scene review.
 * Asking for the largest possible completion also reserves it on short edits. */
export function editPlanOutputTokens(
  scenes: number,
  clips: number,
  seconds: number,
  effort: unknown,
  graphicSources: readonly { exampleId: string }[] = [],
  referenceBrief?: string
) {
  const beats = Math.max(scenes, clips, Math.ceil(seconds / 3));
  const timelineBudget = (effort === "max" ? 8_192 : 6_144) + 384 * beats;
  // A short timeline can still need several source designs, native controls,
  // protected copy, and per-example attribution in the same complete JSON.
  const examples = new Set(graphicSources.map(source => source.exampleId)).size;
  const graphicBudget = examples * 2_048 + graphicSources.length * 512;
  // A Library movie has no saved editable layers. Budget a source and its
  // selected traits as we do for a layered example. Keep the two paths
  // exclusive. Free-form notes, repeated traits and stale text add nothing.
  const reference = !graphicSources.length && editReference(referenceBrief);
  const referenceBudget = reference ? 2_048 + reference.aspects.length * 512 : 0;
  return Math.min(24_000, timelineBudget + graphicBudget + referenceBudget);
}
