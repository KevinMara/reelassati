import type { MotionGraphic } from "@contracts/motion-graphics";
import type { TimelineClip } from "@contracts/workspace";

/** Recheck the edited title after its native render has completed. */
export function saveInspectorGraphic(
  clips: TimelineClip[],
  original: TimelineClip,
  graphic: MotionGraphic
): TimelineClip[] {
  const target = clips.find(clip => clip.id === original.id);
  if (!target || JSON.stringify(target.graphic) !== JSON.stringify(original.graphic))
    throw new Error("A newer workspace copy exists.");
  if (target.locked)
    throw new Error("Unlock this clip to change its settings.");
  return clips.map(clip => clip === target
    ? { ...clip, graphic, label: graphic.text.trim() || clip.label }
    : clip);
}
