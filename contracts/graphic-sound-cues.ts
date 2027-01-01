import type { ClipGroupingSplit } from "./clip-groups";
import type { EditProject, TimelineClip } from "./workspace";

export interface GraphicSoundCue {
  graphicClipId: string;
  edge: "start" | "end";
}

export function readGraphicSoundCue(
  value: unknown
): GraphicSoundCue | undefined {
  if (!value || typeof value !== "object") return;
  const cue = value as Partial<GraphicSoundCue>;
  if (
    typeof cue.graphicClipId === "string" &&
    cue.graphicClipId &&
    (cue.edge === "start" || cue.edge === "end")
  )
    return { graphicClipId: cue.graphicClipId, edge: cue.edge };
}

/** Older Build receipts retain the explicitly requested graphic name and the
 * source clock. A free-standing Library clip carries neither authorization. */
export function bindPlannedGraphicSounds(project: EditProject): EditProject {
  const planned = new Map(
    (project.proposedChanges ?? [])
      .filter(
        op =>
          op.type === "sound" &&
          op.status === "accepted" &&
          op.parameters?.syncGraphicLabel?.trim()
      )
      .map(op => [op.id, op])
  );
  if (!planned.size) return project;
  let changed = false;
  const labelKey = (text?: string) =>
    text?.trim().normalize("NFKC").toLowerCase();
  const clips = project.clips.map(sound => {
    const params = planned.get(sound.id)?.parameters;
    if (
      sound.track !== "audio" ||
      sound.graphicCue ||
      !params?.syncGraphicLabel
    )
      return sound;
    const label = labelKey(params.syncGraphicLabel);
    const matches = project.clips.filter(
      c =>
        c.graphic &&
        (labelKey(c.label) === label || labelKey(c.graphic.text) === label)
    );
    if (matches.length !== 1) return sound;
    const parent = matches[0];
    const event =
      sound.start +
      ((params.syncGraphicSourceTime ?? sound.inPoint) - sound.inPoint) /
        (sound.speed ?? 1);
    const end = parent.start + parent.duration;
    if (event < parent.start - 1e-6 || event > end + 1e-6) return sound;
    changed = true;
    const edge: GraphicSoundCue["edge"] =
      Math.abs(event - end) < 1e-6 ? "end" : "start";
    return { ...sound, graphicCue: { graphicClipId: parent.id, edge } };
  });
  return changed ? { ...project, clips } : project;
}

export function withDependentSoundIds(
  clips: TimelineClip[],
  ids: string[]
): string[] {
  const selected = new Set(ids);
  for (const clip of clips)
    if (
      clip.track === "audio" &&
      clip.graphicCue &&
      selected.has(clip.graphicCue.graphicClipId)
    )
      selected.add(clip.id);
  return [...selected];
}

/** Only the first and last retained pieces own the original graphic's edges.
 * Resolve older saved receipts before a split duplicates the label. The split
 * already projected the audio clock, including any manual offset or ripple. */
export function projectGraphicSoundEdges(
  before: EditProject,
  after: EditProject,
  splits: readonly ClipGroupingSplit[]
): EditProject {
  const graphics = new Map(
    splits
      .filter(s => s.original.graphic &&
        (s.pieces.length !== 1 || s.pieces[0].id !== s.original.id))
      .map(s => [s.original.id, s.pieces])
  );
  if (!graphics.size) return after;
  const originals = new Map(bindPlannedGraphicSounds(before).clips.map(c => [c.id, c]));
  const sourceIds = new Map(
    splits.flatMap(s => s.pieces.map(c => [c.id, s.original.id] as const))
  );
  let changed = false;
  const clips = after.clips.flatMap(sound => {
    if (sound.track !== "audio") return [sound];
    const original = originals.get(sourceIds.get(sound.id) ?? sound.id);
    const cue = original?.graphicCue;
    if (!cue || original.track !== "audio" || original.assetId !== sound.assetId)
      return [sound];
    const pieces = graphics.get(cue.graphicClipId);
    if (!pieces) return [sound];
    const owner = cue.edge === "start" ? pieces[0] : pieces.at(-1);
    if (owner && owner.id === sound.graphicCue?.graphicClipId) return [sound];
    if (sound.locked)
      throw new Error(owner
        ? "Unlock the selected clips before moving them together."
        : "Unlock the selected clips before deleting them.");
    changed = true;
    return owner
      ? [{ ...sound, graphicCue: { ...cue, graphicClipId: owner.id } }]
      : [];
  });
  return changed ? { ...after, clips } : after;
}

/** Timing inspector changes use the moved edge. Editing the opposite edge or
 * trimming an unrelated video leaves the sound at its authored source offset. */
export function followGraphicSoundEdges(
  before: EditProject,
  after: EditProject
): EditProject {
  const originals = new Map(before.clips.map(c => [c.id, c]));
  const edited = new Map(after.clips.map(c => [c.id, c]));
  let changed = false;
  const clips = after.clips.map(sound => {
    const cue = sound.graphicCue;
    if (sound.track !== "audio" || !cue) return sound;
    const original = originals.get(sound.id);
    const oldParent = originals.get(cue.graphicClipId),
      newParent = edited.get(cue.graphicClipId);
    if (
      !original ||
      !oldParent?.graphic ||
      !newParent?.graphic ||
      original.start !== sound.start
    )
      return sound;
    const delta =
      newParent.start -
      oldParent.start +
      (cue.edge === "end" ? newParent.duration - oldParent.duration : 0);
    if (Math.abs(delta) < 1e-7) return sound;
    if (sound.locked)
      throw new Error("Unlock the selected clips before moving them together.");
    const start = sound.start + delta;
    if (start < -1e-6)
      throw new Error("This sound extends outside your selected range.");
    changed = true;
    return { ...sound, start: Math.max(0, start) };
  });
  return changed
    ? {
        ...after,
        clips,
        duration: Math.max(
          after.duration,
          ...clips.map(c => c.start + c.duration)
        ),
      }
    : after;
}
