import type { EditOperation, EditProject } from "./workspace";
import { EditPlanValidationError } from "./edit-plan-validation";

/** The executor addresses changes on the original timeline until ripple cuts run. */
export const EDIT_CUT_GUIDANCE = [
  "Cut semantics: trim REPLACES each target clip with ONE retained range. start is the new timeline position, end-start is its retained duration, and parameters.sourceIn is the source-media offset of the first frame to KEEP. Emit at most one trim per original clip, inside its existing source bounds.",
  "If the complete requested edit is to keep one usable take from a single clip, a single trim is sufficient. For example, to keep source 7..12 at 1x and start the result at zero, emit only trim start=0,end=5,sourceIn=7. This retains the embedded voice and removes everything before AND after that take. Do not also move it, remove those intervals, or add a unity-volume operation to preserve the voice.",
  "When the requested edit needs local treatments as well as removing time, author the treatments on the ORIGINAL timeline and use disjoint silence ripple cuts on that original clock to remove unwanted intervals. A trim that moves a retained take cannot share a plan with other clock-dependent edits on that source. Never combine input and output timestamps.",
  "To remove an evidenced gap at 4..4.3 while preserving both surrounding phrases, use silence start=4,end=4.3. This ripple-deletes across unlocked tracks and closes the gap. Check every affected track. Never infer removable silence solely from missing ASR words. Use the actual audio, transcript and picture for cut boundaries. Keep each wanted phrase through its last audible word and preserve meaningful visual action.",
].join(" ");

/** Reject contradictory retained ranges before executing or charging for a plan.
 * Never reinterpret an ambiguous model trim as permission to erase footage. */
export function assertAutonomousTrimSemantics(
  project: Pick<EditProject, "clips">,
  operations: EditOperation[]
) {
  const trimmed = new Set<string>();
  for (const [index, operation] of operations.entries()) {
    if (operation.type !== "trim") continue;
    for (const id of new Set(operation.targetClipIds)) {
      if (trimmed.has(id))
        throw new EditPlanValidationError(
          "trim_duplicate",
          "The edit plan trims the same clip more than once. Gap removals need separate ripple cuts.",
          index,
          operation.type
        );
      trimmed.add(id);
      const clip = project.clips.find(candidate => candidate.id === id);
      if (!clip)
        throw new EditPlanValidationError(
          "missing_target",
          "The trim target is no longer available.",
          index,
          operation.type
        );
      const sourceIn = operation.parameters?.sourceIn ?? clip.inPoint;
      const sourceOut =
        sourceIn + (operation.end - operation.start) * (clip.speed ?? 1);
      if (
        !Number.isFinite(sourceIn) ||
        !Number.isFinite(sourceOut) ||
        sourceOut <= sourceIn ||
        sourceIn < clip.inPoint - 0.001 ||
        sourceOut > clip.outPoint + 0.001
      )
        throw new EditPlanValidationError(
          "trim_bounds_invalid",
          "The trim must retain a range inside the selected source clip.",
          index,
          operation.type
        );
    }
  }
}
