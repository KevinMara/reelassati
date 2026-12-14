import { delegatesEditChoices } from "./automatic-direction";
import { normalizeVisual } from "./clip-visual";
import { isPrimaryFootage } from "./timeline-layers";
import type { EditOperation, EditProject } from "./workspace";

/** An automatic emphasis inside a continuous shot should settle before the
 * untreated tail. Do this before signing, without retiming any other layer
 * or changing how the renderer interprets saved or manual keyframes. */
export function settleAutomaticPush(
  project: EditProject,
  operations: EditOperation[],
  request: unknown
): EditOperation[] | undefined {
  if (
    !delegatesEditChoices(request) ||
    project.editStyleTemplate ||
    operations.some(op =>
      [
        "trim",
        "delete",
        "split",
        "transition",
        "silence",
        "move",
        "pacing",
      ].includes(op.type)
    )
  )
    return;

  let changed = false;
  const result = operations.map(op => {
    const params = op.parameters;
    const patch = params?.visual;
    if (
      op.type !== "style" ||
      op.status !== "proposed" ||
      op.provenance ||
      !params ||
      params.styleSource ||
      !patch ||
      patch.keyframes?.length !== 2 ||
      op.targetClipIds.length !== 1 ||
      op.end - op.start < 1 ||
      /\b(?:snap|punch|jump|whip|hard cut|smash cut|hold|freeze)\b/i.test(
        op.label
      )
    )
      return op;
    const id = op.targetClipIds[0];
    const clip = project.clips.find(c => c.id === id);
    if (
      !clip?.assetId ||
      !isPrimaryFootage(clip) ||
      clip.graphic ||
      clip.hidden ||
      clip.locked ||
      clip.linkId ||
      clip.groupId ||
      op.start < clip.start ||
      // At a physical cut there is no untreated continuation to match.
      op.end + 1 / (project.frameRate || 30) >
        Math.min(project.duration, clip.start + clip.duration) ||
      operations.some(
        other =>
          other !== op &&
          other.type === "style" &&
          other.targetClipIds.includes(id) &&
          (other.parameters?.visual || other.parameters?.fit)
      )
    )
      return op;

    const base = normalizeVisual(clip.visual);
    const proposed = normalizeVisual({ ...base, ...patch });
    const [first, last] = proposed.keyframes;
    if (
      base.keyframes.length ||
      base.scale !== 1 ||
      base.x ||
      base.y ||
      base.rotation ||
      base.entrance.kind !== "none" ||
      base.exit.kind !== "none" ||
      proposed.entrance.kind !== "none" ||
      proposed.exit.kind !== "none" ||
      (params.fit && params.fit !== clip.fit) ||
      proposed.flipX !== base.flipX ||
      proposed.flipY !== base.flipY ||
      proposed.mask !== base.mask ||
      JSON.stringify(proposed.crop) !== JSON.stringify(base.crop) ||
      !first ||
      !last ||
      first.at !== 0 ||
      last.at !== 1 ||
      first.easing === "hold" ||
      first.scale !== base.scale ||
      last.scale <= first.scale ||
      last.scale > 1.12 ||
      [first, last].some(
        k =>
          k.x !== base.x ||
          k.y !== base.y ||
          k.rotation !== base.rotation ||
          k.opacity !== base.opacity
      )
    )
      return op;

    // A one-way scaleMove describes the two endpoints. This is now a
    // three-key motion whose *peak* carries that scale. Keep one operation
    // so the return neither splits speech again nor invalidates scene IDs.
    const duration = op.end - op.start;
    const peakAt = 1 - Math.min(duration * 0.35, 1.2) / duration;
    const next = { ...params };
    delete next.scaleMove;
    next.visual = {
      ...patch,
      keyframes: [
        { ...first, easing: "ease-in-out" },
        { ...last, at: peakAt, easing: "ease-in-out" },
        { ...first, at: 1, easing: "ease-in-out" },
      ],
    };
    changed = true;
    return {
      ...op,
      label: "Gentle push-in and return",
      reason: `Ease to ${Number((last.scale * 100).toFixed(2))}% and return to the original framing before the same shot continues.`,
      parameters: next,
    };
  });
  return changed ? result : undefined;
}
