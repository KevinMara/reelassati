import type { Asset, EditOperation, EditProject } from "./workspace";
import { delegatesEditChoices } from "./automatic-direction";
import { isPrimaryFootage } from "./timeline-layers";
import type { SourceEvidence } from "./edit-decision-evidence";

export type ForegroundBox = {
  left: number;
  right: number;
  top: number;
  bottom: number;
  mass: number;
  band: number;
};
type Probe = { sourceTime: number; box?: ForegroundBox };
export const EDGE_NOTE = "Eased back to the original framing before the moving foreground reached the side.";

// The *same* compact region has to grow, travel laterally, reach the edge
// and continue through it. A single bright point, a constant-size pan or
// a late cut to a new close-up is insufficient evidence.
function passage(window: Probe[]) {
  if (
    window.length !== 5 ||
    window.some((p, i) => {
      const b = p?.box;
      if (
        !b ||
        !Number.isInteger(b.band) ||
        b.band < 0 ||
        b.band > 5 ||
        b.band !== window[0].box?.band ||
        !Number.isFinite(p.sourceTime) ||
        ![b.left, b.right, b.top, b.bottom, b.mass].every(n => Number.isFinite(n) && n >= 0 && n <= 1)
      )
        return true;
      const w = b.right - b.left,
        h = b.bottom - b.top,
        density = b.mass / (w * h);
      if (
        w < 0.24 ||
        w > 0.76 ||
        h < 0.18 ||
        h > 0.72 ||
        density < 0.2 ||
        density > 0.82 ||
        b.mass < 0.035 ||
        b.mass > 0.27
      )
        return true;
      if (!i) return false;
      const gap = p.sourceTime - window[i - 1].sourceTime;
      return gap < 0.18 || gap > 1.5;
    })
  )
    return;
  const boxes = window.map(p => p.box!);
  const [a, b, c, d, e] = boxes;
  const left = e.left < 0.03;
  const margin = (x: ForegroundBox) => (left ? x.left : 1 - x.right);
  if (
    margin(a) < 0.3 ||
    margin(b) < 0.18 ||
    margin(c) > 0.18 ||
    margin(d) > 0.09 ||
    margin(e) >= 0.03 ||
    !(
      b.mass > a.mass &&
      c.mass > b.mass &&
      c.mass >= 1.4 * a.mass &&
      d.mass >= 1.4 * a.mass &&
      e.mass >= a.mass &&
      c.mass >= 0.075
    )
  )
    return;
  for (let i = 1; i < boxes.length; i++) {
    const prev = boxes[i - 1],
      next = boxes[i];
    const travel = ((left ? 1 : -1) * (prev.left + prev.right - (next.left + next.right))) / 2;
    if (
      travel < 0.025 ||
      travel > 0.26 ||
      margin(next) >= margin(prev) ||
      Math.abs(prev.top + prev.bottom - next.top - next.bottom) > 0.36 ||
      Math.min(prev.bottom, next.bottom) <= Math.max(prev.top, next.top) ||
      Math.min(prev.right, next.right) <= Math.max(prev.left, next.left)
    )
      return;
  }
  // Release by the last interior observation, not an interpolated crossing.
  return window[1].sourceTime;
}

export function edgeWindow(frames: Probe[]) {
  if (frames.length < 8 || frames.length > 18) return;
  const windows = [];
  for (let i = 0; i + 5 <= frames.length; i++) {
    const samples = frames.slice(i, i + 5);
    if (passage(samples) != null) windows.push(samples.map(({ sourceTime, box }) => ({ sourceTime, box })));
  }
  if (windows.length === 1) return windows[0];
}

// Only the already accepted placement and its actual PTS count. This
// optional measurement cannot introduce a zoom, cut, asset or new clock.
export function edgeRelease(
  project: EditProject,
  assets: readonly Asset[],
  evidence: readonly SourceEvidence[],
  samples: unknown
) {
  if (
    !Array.isArray(samples) ||
    samples.length !== 5 ||
    project.clips.length !== 1 ||
    project.sourceReviews?.length ||
    project.trackSettings?.length ||
    project.proposedChanges?.length ||
    project.referenceStyleBrief?.trim() ||
    project.editStyleTemplate ||
    project.analyzerOptimization
  )
    return;
  const [clip] = project.clips;
  if (
    !clip?.assetId ||
    !isPrimaryFootage(clip) ||
    clip.hidden ||
    clip.locked ||
    clip.graphic ||
    clip.linkId ||
    clip.groupId ||
    clip.shotTransition ||
    clip.transitionHandle ||
    clip.visual ||
    clip.visualStart != null ||
    clip.visualDuration != null ||
    clip.start !== 0 ||
    clip.inPoint !== 0 ||
    (clip.speed ?? 1) !== 1 ||
    clip.duration !== project.duration ||
    clip.outPoint !== clip.duration
  )
    return;
  const asset = assets.find(a => a.id === clip.assetId);
  if (typeof project.aspectRatio !== "string") return;
  const [w, h] = project.aspectRatio.split(":").map(Number);
  if (
    asset?.kind !== "video" ||
    asset.status !== "ready" ||
    !asset.width ||
    !asset.height ||
    !(Math.abs((asset.width * h) / (asset.height * w) - 1) < 0.01)
  )
    return;
  const [packet] = evidence;
  const times = packet?.times;
  const time = passage(samples);
  if (
    evidence.length !== 1 ||
    packet?.input !== "stills" ||
    packet.assetId !== asset.id ||
    !times ||
    times.length < 8 ||
    times.length > 18 ||
    time == null ||
    time < project.duration * 0.4 ||
    time > project.duration * 0.85 ||
    !times.some((_, i) => samples.every((p, j) => p.sourceTime === times[i + j]))
  )
    return;
  return time;
}

// Use a smooth, shorter version of the chosen move. A smoothstep's
// maximum slope is 1.5, so cap the rise to the original linear speed.
export function easeEdgePush(
  project: EditProject,
  changes: EditOperation[],
  request: unknown,
  release: number
) {
  if (
    !delegatesEditChoices(request) ||
    !Number.isFinite(release) ||
    project.clips.length !== 1 ||
    release < project.duration * 0.4 ||
    release > project.duration * 0.85 ||
    release < 2.5 ||
    changes.some(
      c =>
        c.status !== "proposed" || c.provenance || c.reviewedAt || (c.type !== "style" && c.type !== "sound")
    )
  )
    return;
  const moves = changes.filter(
    c => c.type === "style" && (c.parameters?.visual || c.parameters?.scaleMove || c.parameters?.fit)
  );
  if (moves.length !== 1) return;
  const [op] = moves,
    params = op.parameters,
    visual = params?.visual;
  const keys = visual?.keyframes;
  if (
    op.targetClipIds.length !== 1 ||
    op.targetClipIds[0] !== project.clips[0].id ||
    op.start !== 0 ||
    op.end !== project.duration ||
    !params?.scaleMove ||
    !visual ||
    !keys ||
    keys.length !== 2 ||
    Object.keys(visual).some(k => k !== "keyframes") ||
    Object.keys(params).some(k => k !== "visual" && k !== "scaleMove") ||
    /\b(?:intentional|deliberate|punch|snap|jump|freeze|whip|close[- ]?up|tight crop|hold|reveal|dettaglio|primo piano)\b/i.test(
      op.label + " " + op.reason
    )
  )
    return;
  const [first, last] = keys;
  if (
    first.at !== 0 ||
    last.at !== 1 ||
    first.scale !== 1 ||
    params.scaleMove.from !== 1 ||
    params.scaleMove.to !== last.scale ||
    !(last.scale > 1 && last.scale <= 1.12) ||
    keys.some(k => k.x !== 0 || k.y !== 0 || k.rotation !== 0 || k.opacity !== 1 || k.easing !== "linear")
  )
    return;
  const finish = release / project.duration;
  const atRisk = 1 + (last.scale - 1) * finish;
  if ((1 - 1 / atRisk) / 2 < 0.015) return;
  const peak = 1 + ((last.scale - 1) * finish) / 3;
  const pose = { ...first, easing: "ease-in-out" as const };
  const keyframes = [
    pose,
    { ...pose, at: finish / 2, scale: peak },
    { ...pose, at: finish },
    { ...pose, at: 1 },
  ];
  return changes.map(c =>
    c === op
      ? { ...c, label: "Gentle move and settle", reason: EDGE_NOTE, parameters: { visual: { keyframes } } }
      : c
  );
}
