import type {
  EditDecisionEvidence,
  ProposalComparison,
  ProposalCue,
} from "./edit-decision-evidence";
import type { EditOperation, TimelineClip } from "./workspace";
import { generatedSplitParents } from "./timeline-edit-helpers";

export type StoryHold = { operation: string; from: number; to: number };
export type StoryLink = { role: "opening" | "payoff"; at: number };

/** A saved receipt is historical. Only offer a jump if the exact piece,
 * visible track and source sample still agree on the current cut. */
export function verifiedStoryLinks(
  evidence:
    Pick<EditDecisionEvidence, "comparison" | "storyPlacement"> | undefined,
  clips: readonly TimelineClip[]
): StoryLink[] {
  const { comparison, storyPlacement } = evidence ?? {};
  if (!comparison || !storyPlacement) return [];
  const selected = comparison[comparison.selected];
  const links: StoryLink[] = [];
  for (const role of ["opening", "payoff"] as const) {
    const cue = selected[role];
    const saved = storyPlacement[role];
    if (!saved || cue.basis === "review") continue;
    const piece = clips.find(clip => clip.id === saved.clipId);
    if (!piece) continue;
    const current = onVisit(piece, cue);
    if (current && Math.abs(current.at - saved.at) <= precision)
      links.push({ role, at: current.at });
  }
  return links;
}
export type MomentPlacement = { clipId: string; at: number } | null;
export type StoryPlacement = {
  opening: MomentPlacement;
  payoff: MomentPlacement;
};

// The scene map rounds the incoming source clock to microseconds. Use
// source time for identity and half-open intervals for time on the cut.
const precision = 0.000002;
function onVisit(piece: TimelineClip, cue: ProposalCue) {
  const speed = piece.speed ?? 1;
  if (
    piece.assetId !== cue.assetId ||
    piece.hidden ||
    piece.graphic ||
    piece.transitionHandle ||
    (piece.track !== "video" && piece.track !== "overlay") ||
    !Number.isFinite(speed) ||
    speed <= 0
  )
    return null;
  const offset = (cue.sourceTime - piece.inPoint) / speed;
  if (
    !Number.isFinite(offset) ||
    offset < -precision ||
    offset >= piece.duration - 1e-9 ||
    cue.sourceTime >= piece.outPoint - 1e-9
  )
    return null;
  return { clipId: piece.id, at: piece.start + Math.max(0, offset) };
}
function anchored(clips: TimelineClip[], cue: ProposalCue) {
  const clip = clips.find(c => c.id === cue.clipId);
  const position = clip && onVisit(clip, cue);
  return Boolean(position && Math.abs(position.at - cue.at) <= precision);
}
function crosses(from: number, to: number, cue: ProposalCue) {
  // A note on a scene is not a sampled instant. Do not invent a protected
  // frame from the description or from the losing treatment.
  return cue.basis !== "review" && from <= cue.at && cue.at < to;
}
export function crossesChosenMoment(
  comparison: ProposalComparison,
  from: number,
  to: number
) {
  const pair = comparison[comparison.selected];
  return crosses(from, to, pair.opening) || crosses(from, to, pair.payoff);
}

/** Only for a server-verified delegated whole cut. A silence operation
 * ripples the entire timeline regardless of the named target. It runs in
 * descending time, so earlier safe cuts do not change these comparisons.
 * Never infer a decision for a trim, a moved take, or a requested edit. */
export function storyCutHolds(
  clips: TimelineClip[],
  comparison: ProposalComparison,
  changes: EditOperation[]
): StoryHold[] {
  const pair = comparison[comparison.selected];
  const anchors = [pair.opening, pair.payoff].filter(
    cue =>
      anchored(clips, cue) &&
      !changes.some(
        op =>
          ["move", "pacing", "trim", "delete"].includes(op.type) &&
          op.targetClipIds.includes(cue.clipId)
      )
  );
  return changes.flatMap(op =>
    op.type === "silence" && anchors.some(cue => crosses(op.start, op.end, cue))
      ? [{ operation: op.id, from: op.start, to: op.end }]
      : []
  );
}

/** Follow actual split descendants, not other uses of the same recording.
 * This verifies a source clock on the edited tracks. It does not certify
 * compositing, full-frame visibility or a decoded MP4. */
export function placedStoryMoments(
  comparison: ProposalComparison,
  before: TimelineClip[],
  steps: { clips: TimelineClip[] }[]
): StoryPlacement {
  const pair = comparison[comparison.selected];
  const roots = new Map<string, string>();
  for (const cue of [pair.opening, pair.payoff])
    if (anchored(before, cue)) roots.set(cue.clipId, cue.clipId);
  let current = before;
  for (const step of steps) {
    const next = new Map<string, string>();
    for (const piece of step.clips) {
      const root = roots.get(piece.id);
      if (root) next.set(piece.id, root);
    }
    for (const { child, parent } of generatedSplitParents(
      current,
      step.clips
    )) {
      const root = roots.get(parent.id);
      if (root) next.set(child.id, root);
    }
    roots.clear();
    for (const [id, root] of next) roots.set(id, root);
    current = step.clips;
  }
  const position = (cue: ProposalCue) => {
    if (!anchored(before, cue)) return null;
    for (const piece of current) {
      if (roots.get(piece.id) !== cue.clipId) continue;
      const found = onVisit(piece, cue);
      if (found) return found;
    }
    return null;
  };
  return { opening: position(pair.opening), payoff: position(pair.payoff) };
}
