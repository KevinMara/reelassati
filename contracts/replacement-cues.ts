import { graphicFrameBoundary } from "./motion-graphics";
import { editorAudioCatalog } from "./editor-audio-catalog";
import { allocateTimelineLane } from "./timeline-edit-helpers";
import type { ClipGroupingSplit } from "./clip-groups";
import type { Asset, EditOperation, EditProject, TimelineClip } from "./workspace";

/** Part of the signed sound recommendation. Only the measured replacement
 * aligner creates it. The source time is independent of every later cut. */
export interface ReplacementCue {
  projectId: string;
  operationId: string;
  sourceClipId: string;
  sourceAssetId: string;
  sourceTime: number;
  delay: number;
  reviewedAt: string;
  textId: string;
}

/** Execution-only identities. The actual catalog import differs from the
 * recommendation, and a ripple or split can give the footage a new ID. */
export interface ReplacementLink {
  pictureId: string;
  audioAssetId: string;
}

const id = (v: unknown): v is string =>
  typeof v === "string" && !!v && v.length <= 256 && v.trim() === v;
const close = (x: number, y: number) =>
  Number.isFinite(x) && Number.isFinite(y) && Math.abs(x - y) <= 1e-6;
function exactly(value: unknown, keys: string[]) {
  return !!value && typeof value === "object" && !Array.isArray(value) &&
    Object.keys(value).length === keys.length && keys.every(k => Object.hasOwn(value, k));
}

export function readReplacementCue(value: unknown): ReplacementCue | undefined {
  if (!exactly(value, ["projectId","operationId","sourceClipId","sourceAssetId","sourceTime","delay","reviewedAt","textId"])) return;
  const c = value as ReplacementCue;
  if (![c.projectId, c.operationId, c.sourceClipId, c.sourceAssetId, c.reviewedAt, c.textId].every(id) ||
      !Number.isFinite(c.sourceTime) || c.sourceTime < 0 || c.sourceTime > 86400 ||
      !Number.isFinite(c.delay) || c.delay < -1e-6 || c.delay > .050001) return;
  return c;
}

function unique<T>(items: readonly T[], test: (item: T) => boolean) {
  const matches = items.filter(test);
  return matches.length === 1 ? matches[0] : undefined;
}

function timeIn(clip: TimelineClip, cue: ReplacementCue) {
  const speed = clip.speed ?? 1;
  if (clip.track !== "video" || clip.assetId !== cue.sourceAssetId || clip.graphic ||
      clip.transitionHandle || !(speed >= .25 && speed <= 4) ||
      ![clip.start, clip.duration, clip.inPoint, clip.outPoint].every(Number.isFinite) ||
      clip.start < 0 || clip.inPoint < 0 || !(clip.duration > 0) ||
      !close(clip.duration, (clip.outPoint - clip.inPoint) / speed)) return;
  // Half-open source intervals assign a cut exactly on the event to the right.
  if (cue.sourceTime < clip.inPoint || cue.sourceTime >= clip.outPoint) return;
  return clip.start + (cue.sourceTime - clip.inPoint) / speed + cue.delay;
}

// The signed delay selects a frame on the initial, already cut clock.
// A later drag, ripple or export rate changes the phase of that clock.
function confirmationStart(time: number, cue: ReplacementCue, fps: number) {
  return graphicFrameBoundary(time - cue.delay, fps) / fps;
}

function rippleShift(
  original: TimelineClip, current: TimelineClip, delta: number, pieces?: readonly TimelineClip[]
) {
  return pieces?.length === 1 && pieces[0].id === original.id && current.id === original.id &&
    close(pieces[0].start, current.start) && close(current.start - original.start, delta);
}

function validAudio(clip: TimelineClip, link: ReplacementLink, duration: number) {
  return clip.track === "audio" && !clip.graphic && !clip.graphicCue && !clip.linkId &&
    !clip.groupId && !clip.transitionHandle && clip.assetId === link.audioAssetId &&
    (clip.speed ?? 1) === 1 && clip.inPoint === 0 &&
    close(clip.outPoint, duration) && close(clip.duration, duration);
}

/** Match a single intact placement to its own accepted operation. Labels,
 * filenames, nearest neighbors and a reused Library sound are never links. */
function binding(project: EditProject, sound: TimelineClip, assets?: Asset[]) {
  const link = sound.replacementLink;
  if (!link || !exactly(link, ["pictureId","audioAssetId"]) ||
      !id(link.pictureId) || !id(link.audioAssetId) || !id(sound.id) ||
      !unique(project.clips, c => c.id === sound.id)) return;
  const op = unique(project.proposedChanges ?? [], o => o.id === sound.id);
  const p = op?.parameters;
  const cue = readReplacementCue(p?.replacementCue);
  if (!op || op.status !== "accepted" || op.type !== "sound" || !p ||
      p.syncGraphicLabel != null || p.syncGraphicSourceTime != null || p.sourceIn ||
      p.scoreClock || !cue || cue.projectId !== project.id ||
      cue.operationId !== sound.id || op.provenance?.humanReview?.status === "rejected" ||
      !Array.isArray(op.targetClipIds) || op.targetClipIds.length !== 1 ||
      op.targetClipIds[0] !== cue.sourceClipId) return;
  const entry = editorAudioCatalog.find(e => "catalog:" + e.id === p.assetId);
  if (!entry || entry.type !== "sfx" || !entry.tags.includes("ui") ||
      !entry.tags.some(t => ["complete","checkpoint","check"].includes(t)) ||
      !close(op.end - op.start, entry.duration) || !validAudio(sound, link, entry.duration)) return;
  if (!Array.isArray(project.sourceReviews)) return;
  const review = unique(project.sourceReviews, r => r?.assetId === cue.sourceAssetId);
  const texts = review?.visualProtection?.observedText;
  if (!review || review.reviewedAt !== cue.reviewedAt || !Array.isArray(texts) ||
      !unique(texts, t => t?.id === cue.textId && Number.isFinite(t.start) &&
        Math.abs(t.start - cue.sourceTime) <= .5)) return;
  const picture = unique(project.clips, c => c.id === link.pictureId);
  if (!picture) return;
  const at = timeIn(picture, cue), fps = project.frameRate ?? 30;
  // Before the plan's cuts are applied, and in earlier saved projects,
  // the clip still carries the signed source delay.
  if (at == null || !(close(sound.start, at) || close(sound.start, confirmationStart(at, cue, fps))) ||
      project.clips.some(c => {
        if (c === picture || c.assetId !== cue.sourceAssetId) return false;
        const other = timeIn(c, cue);
        return other != null && close(confirmationStart(other, cue, fps), confirmationStart(at, cue, fps));
      })) return;
  if (assets) {
    const source = unique(assets, a => a.id === cue.sourceAssetId);
    const audio = assets.filter(a => a.id === sound.assetId);
    if (!source || source.kind !== "video" || source.status !== "ready" ||
        !audio.length || audio.some(a => a.kind !== "audio" || a.status !== "ready" ||
          (a.id !== p.assetId && a.variantGroupId !== "builtin-audio:" + entry.id))) return;
  }
  return { op, picture, cue, entry, link, at };
}

/** A frame-rate override belongs only to the export. No new links,
 * changes to independent cue placements or writes to the saved timeline. */
export function replacementExportClips(
  project: EditProject, clips: TimelineClip[], assets: Asset[], frameRate: number
) {
  if ((project.frameRate ?? 30) === frameRate || !clips.some(c => c.replacementLink)) return clips;
  return clips.map(sound => {
    if (!sound.replacementLink || sound.locked || sound.muted) return sound;
    const b = binding(project, sound, assets);
    const picture = b && clips.find(c => c.id === b.picture.id);
    if (!b || !picture || picture.hidden || picture.locked) return sound;
    const start = confirmationStart(b.at, b.cue, frameRate);
    if (close(start, sound.start) || start >= picture.start + picture.duration ||
        start + sound.duration > project.duration + 1e-6) return sound;
    // Do not turn a clean audio join into an overlap or change its mix lane.
    const lane = sound.lane ?? 1;
    if (allocateTimelineLane(clips, "audio", start, sound.duration, lane, sound.id) !== lane) return sound;
    return { ...sound, start };
  });
}

/** Bind once when the measured operation inserts its own sound, before
 * projecting that sound and picture through the plan's structural edits. */
export function attachReplacement(project: EditProject, execution: EditOperation, assets: Asset[]) {
  const cue = readReplacementCue(execution.parameters?.replacementCue);
  if (!cue || execution.type !== "sound" || !id(execution.parameters?.assetId) ||
      execution.targetClipIds.length !== 1) return project;
  const pictureId = execution.targetClipIds[0], audioAssetId = execution.parameters.assetId;
  const sound = unique(project.clips, c => c.id === execution.id);
  if (!sound || sound.replacementLink) return project;
  const attached = { ...sound, replacementLink: { pictureId, audioAssetId } };
  const b = binding(project, attached, assets);
  if (!b || b.op.targetClipIds[0] !== pictureId || !close(b.op.start, execution.start) ||
      JSON.stringify(cue) !== JSON.stringify(b.op.parameters?.replacementCue)) return project;
  return { ...project, clips: project.clips.map(c => c === sound ? attached : c) };
}

function intactCard(card: TimelineClip, op: EditOperation) {
  const d = op.end - op.start;
  return card.track === "overlay" && !card.assetId && !card.groupId && !card.linkId &&
    !card.graphicCue && !card.replacementLink && !card.transitionHandle &&
    (card.speed ?? 1) === 1 && card.inPoint === 0 && close(card.duration,d) &&
    close(card.outPoint,d) && close(card.graphicDuration ?? d,d) &&
    card.graphic?.kind === "callout" && card.graphic.motion?.length === 5 &&
    JSON.stringify(card.graphic) === JSON.stringify(op.parameters?.graphic);
}

// The saved motion already holds every pre-event pose transparent.
// Move that authored clock by the exact source displacement. Rounding
// again can detach a rippled card or extend it beyond the picture.
function cardStart(picture: TimelineClip, cue: ReplacementCue, op: EditOperation) {
  const at = timeIn(picture, cue);
  if (at != null) return op.start + (at - cue.delay - cue.sourceTime);
}

function matchesCard(
  picture: TimelineClip, cue: ReplacementCue, op: EditOperation, start: number, fps: number
) {
  const at = timeIn(picture, cue);
  if (at == null) return false;
  if (close(start, cardStart(picture, cue, op) ?? NaN)) return true;
  // An untouched older card may carry the previous frame-rounded shift.
  const source = graphicFrameBoundary(cue.sourceTime, fps) / fps;
  return close(source, cue.sourceTime + cue.delay) &&
    close(start, op.start + confirmationStart(at, cue, fps) - source);
}

function cardBinding(p: EditProject, card: TimelineClip, assets?: Asset[]) {
  if (!id(card.answerPictureId) || !id(card.id) || !unique(p.clips,c => c.id === card.id) ||
      p.clips.some(s => s.graphicCue?.graphicClipId === card.id)) return;
  const op = unique(p.proposedChanges ?? [],o => o.id === card.id);
  const cue = readReplacementCue(op?.parameters?.answerCue);
  if (!op || !cue || op.type !== "graphic" || op.status !== "accepted" ||
      op.parameters?.graphicMode !== "create" || !op.parameters.styleSource?.palette ||
      op.provenance?.humanReview?.status === "rejected" || cue.projectId !== p.id ||
      cue.operationId !== card.id || op.targetClipIds?.length !== 1 ||
      op.targetClipIds[0] !== cue.sourceClipId || !intactCard(card,op)) return;
  const review = unique(p.sourceReviews ?? [],r => r.assetId === cue.sourceAssetId);
  const rows = review?.visualProtection?.observedText;
  if (!review || review.reviewedAt !== cue.reviewedAt || !Array.isArray(rows) ||
      !unique(rows,r => r.id === cue.textId && Math.abs(r.start-cue.sourceTime) <= .5)) return;
  const picture = unique(p.clips,c => c.id === card.answerPictureId);
  const fps = p.frameRate ?? 30;
  if (!picture || !matchesCard(picture, cue, op, card.start, fps) ||
      p.clips.some(c => c !== picture && matchesCard(c, cue, op, card.start, fps))) return;
  if (assets && !unique(assets,a => a.id === cue.sourceAssetId && a.kind === "video" && a.status === "ready")) return;
  return { op, cue, picture };
}

export function attachAnswerCard(p: EditProject, execution: EditOperation, assets: Asset[]) {
  const cue = readReplacementCue(execution.parameters?.answerCue);
  const clip = unique(p.clips,c => c.id === execution.id);
  if (!clip || !cue || clip.answerPictureId || execution.targetClipIds[0] !== cue.sourceClipId) return p;
  const linked = { ...clip, answerPictureId:cue.sourceClipId };
  const b = cardBinding(p,linked,assets);
  if (!b || !close(b.op.start,execution.start) || b.picture.inPoint !== 0 ||
      JSON.stringify(cue) !== JSON.stringify(b.cue)) return p;
  return { ...p, clips:p.clips.map(c => c === clip ? linked : c) };
}

function freeCard(clip: TimelineClip) {
  const next = { ...clip };
  delete next.answerPictureId;
  return next;
}

function followCards(before: EditProject, after: EditProject, splits: readonly ClipGroupingSplit[]) {
  if (!before.clips.some(c => c.answerPictureId !== undefined)) return after;
  const clips = after.clips.flatMap(card => {
    if (card.answerPictureId === undefined) return [card];
    const original = unique(before.clips,c => c.id === card.id);
    const b = original && cardBinding(before,original);
    if (!original || !b || card.answerPictureId !== b.picture.id ||
        !intactCard(card,b.op) || after.clips.some(s => s.graphicCue?.graphicClipId === card.id))
      return [freeCard(card)];
    const pieces = splits.find(s => s.original.id === b.picture.id)?.pieces;
    const children = after.clips.filter(c => pieces
      ? pieces.some(piece => piece.id === c.id) : c.id === b.picture.id);
    if ((pieces ? pieces.length !== children.length : children.length > 1) ||
        children.some(c => c.assetId !== b.cue.sourceAssetId || c.track !== "video" || c.graphic))
      return [freeCard(card)];
    const kept = children.filter(c => timeIn(c,b.cue) != null);
    if (kept.length > 1) return [freeCard(card)];
    if (!kept.length) {
      if (!close(card.start,original.start) ||
          children.some(c => !(b.cue.sourceTime < c.inPoint || b.cue.sourceTime >= c.outPoint)))
        return [freeCard(card)];
      if (card.locked) throw new Error("Unlock the selected clips before deleting them.");
      return [];
    }
    const picture = kept[0];
    const delta = timeIn(picture, b.cue)! - timeIn(b.picture, b.cue)!;
    const start = close(delta, 0) ? original.start : cardStart(picture, b.cue, b.op);
    if (start == null || start < 0 ||
        (!close(card.start,start) && !close(card.start,original.start) &&
          !rippleShift(original, card, delta, splits.find(s => s.original.id === original.id)?.pieces)))
      return [freeCard(card)];
    if (close(card.start,start) && picture.id === b.picture.id) return [card];
    if (card.locked) throw new Error("Unlock the selected clips before moving them together.");
    return [{ ...card, start, answerPictureId:picture.id,
      lane:allocateTimelineLane(after.clips,"text",start,card.duration,card.lane,card.id) }];
  });
  return { ...after, clips };
}

function detached(clip: TimelineClip) {
  const next = { ...clip };
  delete next.replacementLink;
  return next;
}

/** After server-side operation and project provenance reconciliation, accept
 * only verified links to the actual catalog import in this workspace. */
export function verifiedReplacementLinks(project: EditProject, assets: Asset[]) {
  const linked = (clips: TimelineClip[]) => Array.isArray(clips) && clips.some(c => c?.replacementLink !== undefined || c?.answerPictureId !== undefined);
  if (!linked(project.clips) && !project.revisions.some(r => linked(r.clips))) return project;
  const checked = (clips: TimelineClip[]) => {
    if (!linked(clips)) return clips;
    const snapshot = { ...project, clips };
    return clips.map(c => {
      if (c.answerPictureId !== undefined) {
        const card = cardBinding(snapshot,c,assets);
        if (card?.op.provenance?.marking?.status === "verified" &&
            card.op.provenance.operation === "edit-planning") return c;
        c = freeCard(c);
      }
      if (c.replacementLink === undefined) return c;
      const b = binding(snapshot, c, assets);
      return b?.op.provenance?.marking?.status === "verified" &&
        b.op.provenance.operation === "edit-planning" &&
        b.op.parameters?.assetId !== c.assetId ? c : detached(c);
    });
  };
  return {
    ...project, clips: checked(project.clips),
    revisions: project.revisions.map(r => ({ ...r, clips: checked(r.clips) })),
  };
}

/** Follow only the previous verified occurrence and explicitly supplied split
 * children. A separate edit to the audio clock detaches it permanently. */
export function followReplacementCues(
  before: EditProject, after: EditProject, splits: readonly ClipGroupingSplit[] = []
): EditProject {
  after = followCards(before,after,splits);
  if (!before.clips.some(c => c.replacementLink !== undefined)) return after;
  const originals = new Map(before.clips.map(c => [c.id, c]));
  const edits = new Map(splits.map(s => [s.original.id, s.pieces]));
  const generated = new Map<string, TimelineClip>();
  for (const { original, pieces } of splits)
    if (original.replacementLink) for (const piece of pieces)
      if (piece.id !== original.id) generated.set(piece.id, original);
  let changed = false;
  const clips = after.clips.flatMap(sound => {
    if (sound.replacementLink === undefined) return [sound];
    const original = originals.get(sound.id) ?? generated.get(sound.id);
    const b = original && binding(before, original);
    const release = () => {
      changed = true;
      return [detached(sound)];
    };
    if (!b || !original || sound.replacementLink?.pictureId !== b.link.pictureId ||
        sound.replacementLink?.audioAssetId !== b.link.audioAssetId) return release();
    const pieces = edits.get(b.picture.id);
    const children = pieces
      ? after.clips.filter(c => pieces.some(piece => piece.id === c.id))
      : after.clips.filter(c => c.id === b.picture.id);
    if ((pieces ? children.length !== pieces.length : children.length > 1) ||
        children.some(c => c.assetId !== b.cue.sourceAssetId || c.graphic || c.track !== "video"))
      return release();
    const kept = children.filter(c => timeIn(c, b.cue) != null);
    if (kept.length > 1) return release();
    const picture = kept[0];
    const at = picture && timeIn(picture, b.cue);
    if (at == null) {
      // Only a definite removal of the event can remove its linked sound.
      if (children.some(c => !(b.cue.sourceTime < c.inPoint || b.cue.sourceTime >= c.outPoint)))
        return release();
      // A ripple can cut into the sound as it removes the event. Remove
      // only that operation's own remnant, never a previously trimmed cue.
      if (sound.locked) throw new Error("Unlock the selected clips before deleting them.");
      changed = true;
      return [];
    }
    if (sound.id !== original.id || !validAudio(sound, b.link, b.entry.duration)) return release();
    const start = close(at, b.at) ? original.start : confirmationStart(at, b.cue, after.frameRate ?? 30);
    const moved = !close(sound.start, start);
    if (moved && !close(original.start, sound.start) &&
        !rippleShift(original, sound, at - b.at, edits.get(original.id))) return release();
    if (!moved && picture.id === b.picture.id) return [sound];
    if (sound.locked) throw new Error("Unlock the selected clips before moving them together.");
    changed = true;
    return [{
      ...sound, start,
      ...(moved ? { lane: allocateTimelineLane(after.clips, "audio", start, sound.duration, sound.lane, sound.id) } : {}),
      replacementLink: { ...b.link, pictureId: picture.id },
    }];
  });
  return changed ? { ...after, clips } : after;
}
