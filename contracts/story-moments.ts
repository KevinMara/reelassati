import type {
  EditDecisionEvidence,
  ProposalComparison,
  ProposalCue,
} from "./edit-decision-evidence";
import type { Asset, EditOperation, EditProject, TimelineClip } from "./workspace";
import { allocateTimelineLane, generatedSplitParents } from "./timeline-edit-helpers";
import { clipLaneNumber } from "./timeline-layers";
import { normalizeVisual } from "./clip-visual";
import { assertSupportingMedia } from "./supporting-media";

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
export type MomentPlacement = {
  clipId: string;
  at: number;
  /** Speed of the incoming visit where the director marked the hold. */
  incomingSpeed?: number;
} | null;
export type StoryPlacement = {
  opening: MomentPlacement;
  payoff: MomentPlacement;
  /** Applied edit IDs, for withdrawing review pointers on Undo. */
  operations?: string[];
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
// An optional interval is advisory and belongs to a single visit. It never
// widens the evidence from one still or from a text-only scene observation.
export function readMotionHold(
  value: unknown,
  at: number,
  basis: ProposalCue["basis"]
): [number, number] | undefined {
  if (
    (basis !== "original" && basis !== "copy") ||
    !Array.isArray(value) ||
    value.length !== 2
  )
    return;
  const [from, to] = value;
  if (
    Number.isFinite(from) &&
    Number.isFinite(to) &&
    from >= 0 &&
    from <= at &&
    at < to
  )
    return [from, to];
}
function completeHold(clip: TimelineClip | undefined, cue: ProposalCue) {
  const span = readMotionHold(cue.hold, cue.at, cue.basis);
  return Boolean(
    span &&
    clip &&
    span[0] >= clip.start - precision &&
    span[1] <= clip.start + clip.duration + precision &&
    cue.sourceTime + (span[1] - cue.at) * (clip.speed ?? 1) <=
      clip.outPoint + precision
  );
}
function crosses(from: number, to: number, cue: ProposalCue) {
  // A note on a scene is not a sampled instant. Do not invent a protected
  // frame from the description or from the losing treatment.
  if (cue.basis === "review" || !(to > from)) return false;
  if (from <= cue.at && cue.at < to) return true;
  const span = readMotionHold(cue.hold, cue.at, cue.basis);
  // A cut touching either edge leaves the entire recorded action intact.
  return Boolean(
    span && from < span[1] - precision && to > span[0] + precision
  );
}
export function crossesChosenMoment(
  comparison: ProposalComparison,
  from: number,
  to: number
) {
  const pair = comparison[comparison.selected];
  return crosses(from, to, pair.opening) || crosses(from, to, pair.payoff);
}

/** The receipt records one actual interval removed on the incoming cut,
 * never the position of a retained take on the proposed outgoing cut. */
function lostInterval(clip: TimelineClip, cue: ProposalCue, op: EditOperation) {
  const end = clip.start + clip.duration;
  if (op.type === "delete") return { from: clip.start, to: end };
  if (op.type !== "trim") return;
  const speed = clip.speed ?? 1;
  const sourceIn = op.parameters?.sourceIn ?? clip.inPoint;
  const duration = Math.min(
    op.end - op.start,
    (clip.outPoint - sourceIn) / speed
  );
  if (!Number.isFinite(duration) || duration <= 0) return;
  // Same source clock and half-open projection as the executed trim and
  // verifiedStoryLinks. Moving the retained piece is not itself a loss.
  const retained = onVisit(
    {
      ...clip,
      start: op.start,
      duration,
      inPoint: sourceIn,
      outPoint: sourceIn + duration * speed,
    },
    cue
  );
  const first = clip.start + (sourceIn - clip.inPoint) / speed;
  if (retained) {
    // The chosen frame can survive while the lead-in or the settling
    // motion disappears. Check both edges on the original visit's clock.
    if (!cue.hold) return;
    if (first > cue.hold[0] + precision)
      return { from: clip.start, to: Math.min(first, end) };
    if (first + duration < cue.hold[1] - precision)
      return { from: Math.max(first + duration, clip.start), to: end };
    return;
  }
  // Projecting an exclusive end onto the incoming clock can round up
  // (13.6 -> 13.600000000000001). Only align a proven loss within the
  // same microsecond tolerance used to bind the cue in the first place.
  const last = first + duration;
  const boundary = last > cue.at && last - cue.at <= precision ? cue.at : last;
  return cue.sourceTime < sourceIn
    ? { from: clip.start, to: Math.min(first, end) }
    : { from: Math.max(boundary, clip.start), to: end };
}

type PictureContext = {
  assets: readonly Asset[];
  trackSettings?: EditProject["trackSettings"];
};

// An automatic cutaway can leave the original clip and its audio in place
// while completely replacing the chosen picture. Only consider a new,
// plain full-frame insert. Keep authored layouts and unknown media intact.
function coversPicture(
  op: EditOperation,
  clips: TimelineClip[],
  anchors: ProposalCue[],
  context: PictureContext
) {
  const p = op.parameters;
  if (
    op.status !== "proposed" || op.provenance || op.reviewedAt ||
    !p?.assetId || p.styleSource || (p.fit && p.fit !== "cover") ||
    context.trackSettings?.some(row => row.soloPicture) ||
    !op.targetClipIds.every(id => clips.some(c => c.id === id && !c.locked))
  ) return false;
  const asset = context.assets.find(a => a.id === p.assetId);
  if (!asset || asset.kind !== "video" || asset.contentType !== "video/mp4") return false;
  const sourceIn = p.sourceIn ?? 0;
  const duration = op.end - op.start;
  try {
    assertSupportingMedia(asset, sourceIn, duration);
  } catch {
    // Let normal preflight reject an invalid reference.
    return false;
  }
  const v = normalizeVisual(p.visual);
  if (
    v.opacity !== 1 || v.blendMode !== "normal" || v.scale !== 1 ||
    v.x || v.y || v.rotation || v.flipX || v.flipY || v.mask !== "none" ||
    Object.values(v.crop).some(Boolean) || v.keyframes.length ||
    v.entrance.kind !== "none" || v.exit.kind !== "none"
  ) return false;
  const lane = allocateTimelineLane(clips, "video", op.start, duration, 2);
  return anchors.some(cue => {
    if (!cue.needsPicture || !crosses(op.start, op.end, cue)) return false;
    const visit = clips.find(clip => clip.id === cue.clipId);
    if (!visit || visit.locked || lane <= clipLaneNumber(visit)) return false;
    // The insert plays at 1x. Another visit to the same asset is a match
    // only when the source clock agrees throughout the required action.
    return asset.id !== cue.assetId ||
      Math.abs(sourceIn + cue.at - op.start - cue.sourceTime) > precision ||
      Boolean(cue.hold && (visit.speed ?? 1) !== 1);
  });
}

/** Only after validation of a delegated whole cut. Silence ripples on the
 * incoming clock. A compatible trim does not invalidate that clock, even
 * when a contradictory trim or deletion must itself be held. */
export function storyCutHolds(
  clips: TimelineClip[],
  comparison: ProposalComparison,
  changes: EditOperation[],
  picture?: PictureContext
): StoryHold[] {
  const pair = comparison[comparison.selected];
  const anchors = [pair.opening, pair.payoff]
    .filter(
      cue =>
        cue.basis !== "review" &&
        anchored(clips, cue) &&
        !changes.some(
          op =>
            (op.type === "move" || op.type === "pacing") &&
            op.targetClipIds.includes(cue.clipId)
        )
    )
    .map(cue => {
      if (!cue.hold || completeHold(clips.find(c => c.id === cue.clipId), cue))
        return cue;
      return { ...cue, hold: undefined };
    });
  return changes.flatMap(op => {
    if (
      (op.type === "silence" && anchors.some(cue => crosses(op.start, op.end, cue))) ||
      (op.type === "broll" && picture && coversPicture(op, clips, anchors, picture))
    )
      return [{ operation: op.id, from: op.start, to: op.end }];
    if (op.type !== "trim" && op.type !== "delete") return [];
    // Never edit around a lock or inaccessible target. Leave validation
    // and rejection of the original operation to the normal executor.
    if (
      !op.targetClipIds.every(id => clips.some(c => c.id === id && !c.locked))
    )
      return [];
    for (const cue of anchors) {
      if (!op.targetClipIds.includes(cue.clipId)) continue;
      const clip = clips.find(c => c.id === cue.clipId);
      const lost = clip && lostInterval(clip, cue, op);
      if (lost && crosses(lost.from, lost.to, cue))
        return [{ operation: op.id, ...lost }];
    }
    return [];
  });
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
      if (!found) continue;
      const source = before.find(c => c.id === cue.clipId);
      if (source && completeHold(source, cue))
        return { ...found, incomingSpeed: source.speed ?? 1 };
      return found;
    }
    return null;
  };
  return { opening: position(pair.opening), payoff: position(pair.payoff) };
}
