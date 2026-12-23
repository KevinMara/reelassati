import { delegatesEditChoices } from "@contracts/automatic-direction";
import { delegatedStatements } from "@contracts/creative-direction";
import type { buildEditPlanningContext } from "@contracts/edit-planning-context";
import { planningCues } from "@contracts/planning-speech";
import type { EditOperation, EditProject } from "@contracts/workspace";

/** A previous worker may have accepted the proposal. Recheck the surviving
 * operations against this prepared project after local pause review. */
export function clientStatementPairs(
  project: EditProject,
  operations: readonly EditOperation[],
  context: Pick<ReturnType<typeof buildEditPlanningContext>, "speechEvidence" | "clipTargets">,
  request: string,
  fullReview: boolean
) {
  if (!fullReview || !delegatesEditChoices(request) || !context.clipTargets[0]?.picture ||
      !operations.some(op => op.type === "trim" || op.type === "audio" || op.type === "silence") ||
      context.speechEvidence.length < 2) return;
  const { speechEvidence, caution, reviewClips } = planningCues(project, context.speechEvidence, true);
  if (caution || reviewClips.length) return;
  return delegatedStatements(project, speechEvidence);
}
