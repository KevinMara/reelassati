import {
  acceptedChangesForBrief,
  type EditProject,
} from "../contracts/workspace";
import { effectiveTimelineClips } from "../contracts/timeline-mixer";
import { verifiedStoryLinks } from "../contracts/story-moments";
import { readDecisionEvidence } from "../contracts/edit-decision-evidence";

/** Optional inspection hints only. The Worker has already checked access,
 * attachment, revision, receipt ownership and the included review. No chat
 * prose, alternatives, identifiers or private source labels leave this step. */
export function movieStoryChecks(
  project: EditProject,
  planId: string,
  duration: number
) {
  const messages = project.editorChat?.messages;
  if (!Array.isArray(messages)) return;
  const matching = messages.filter(
    message =>
      message?.role === "assistant" &&
      message.activity?.kind === "auto-edit" &&
      Array.isArray(message.creditReceipts) &&
      message.creditReceipts.some(row => row?.id === planId)
  );
  if (matching.length !== 1) return;
  const turn = matching[0];
  const receipts = turn.creditReceipts!.filter(row => row?.id === planId);
  if (
    !turn.creditReceiptsComplete ||
    receipts.length !== 1 ||
    receipts[0].status !== "settled" ||
    !(receipts[0].credits > 0) ||
    (turn.status !== "partial" && turn.status !== "completed")
  )
    return;

  const evidence = readDecisionEvidence(turn.activity?.decisionEvidence);
  const comparison = evidence?.comparison,
    story = evidence?.storyPlacement;
  if (
    !comparison ||
    !story?.operations ||
    !Array.isArray(project.proposedChanges)
  )
    return;
  const approved = new Map<string, number>();
  for (const { id } of acceptedChangesForBrief(project))
    approved.set(id, (approved.get(id) ?? 0) + 1);
  if (story.operations.some(id => approved.get(id) !== 1)) return;

  const clips = effectiveTimelineClips(project);
  const end = Math.min(duration, project.duration);
  const points: Array<{
    role: "opening" | "payoff";
    at: number;
    needsPicture?: true;
    hold?: [number, number];
  }> = [];
  for (const { role, at } of verifiedStoryLinks(evidence, clips)) {
    const visit = story[role];
    if (!visit || !(at >= 0 && at < end)) continue;
    const matches = clips.filter(clip => clip.id === visit.clipId);
    if (matches.length !== 1) continue;
    const clip = matches[0],
      speed = clip.speed ?? 1;
    const cue = comparison[comparison.selected][role];
    // Map both edges through the original recording. A source excerpt,
    // a cut on a repeated visit or a frame alone cannot imply a full hold.
    let hold: [number, number] | undefined;
    if (visit.incomingSpeed && cue.hold) {
      const rate = visit.incomingSpeed;
      const a = cue.sourceTime + (cue.hold[0] - cue.at) * rate;
      const b = cue.sourceTime + (cue.hold[1] - cue.at) * rate;
      const start = clip.start + (a - clip.inPoint) / speed;
      const stop = clip.start + (b - clip.inPoint) / speed;
      const epsilon = 0.000002;
      if (
        a >= clip.inPoint - epsilon &&
        b <= clip.outPoint + epsilon &&
        start >= -epsilon &&
        start <= at &&
        stop > at &&
        stop <= clip.start + clip.duration + epsilon &&
        stop <= end + epsilon
      )
        hold = [
          Math.max(0, clip.start, start),
          Math.min(clip.start + clip.duration, end, stop),
        ];
    }
    points.push({
      role,
      at,
      ...(cue.needsPicture && { needsPicture: true }),
      ...(hold && { hold }),
    });
  }
  return points.length ? points : undefined;
}
