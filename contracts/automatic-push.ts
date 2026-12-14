import { delegatesEditChoices } from "./automatic-direction";
import { normalizeVisual } from "./clip-visual";
import { isPrimaryFootage } from "./timeline-layers";
import { effectiveTimelineClips } from "./timeline-mixer";
import type { EditOperation, EditProject } from "./workspace";

/** An automatic emphasis inside a continuous shot should settle before the
 * untreated tail. Do this before signing, without retiming any other layer
 * or changing how the renderer interprets saved or manual keyframes. */
export function settleAutomaticPush(
  project: EditProject,
  operations: EditOperation[],
  request: unknown
): EditOperation[] | undefined {
  const ripples = operations.filter(op => op.type === "silence");
  if (
    !delegatesEditChoices(request) ||
    project.editStyleTemplate ||
    project.referenceStyleBrief?.trim() ||
    ripples.some(cut =>
      cut.status !== "proposed" || cut.provenance ||
      !(cut.start >= 0 && cut.start < cut.end && cut.end <= project.duration)
    ) ||
    operations.some(op =>
      [
        "trim",
        "delete",
        "split",
        "transition",
        "move",
        "pacing",
      ].includes(op.type)
    )
  )
    return;

  const frame = 1 / (project.frameRate || 30);
  const clips = effectiveTimelineClips(project);
  const terminal = new Set<EditOperation>();
  const candidates = operations.map((op): EditOperation => {
    const params = op.parameters;
    const patch = params?.visual;
    if (
      op.type !== "style" ||
      op.status !== "proposed" ||
      op.provenance ||
      !params ||
      params.styleSource ||
      params.graphic ||
      params.transition ||
      !patch ||
      (patch.keyframes?.length !== 2 && patch.keyframes?.length !== 3) ||
      op.targetClipIds.length !== 1 ||
      !Number.isFinite(op.start) ||
      !Number.isFinite(op.end) ||
      op.end - op.start < 1 ||
      /\b(?:snap|punch|jump|whip|hard cut|smash cut|freeze)\b/i.test(
        op.label
      )
    )
      return op;
    const id = op.targetClipIds[0];
    const clip = clips.find(c => c.id === id);
    // Ripples run after the original-clock motion. Only a cut removing the
    // entire remaining tail can end exactly on a separate final push.
    const tail = ripples.find(cut =>
      cut.start === op.end && cut.end === project.duration
    );
    if (
      !clip?.assetId ||
      !isPrimaryFootage(clip) ||
      clip.graphic ||
      clip.hidden ||
      clip.locked ||
      clip.linkId ||
      clip.groupId ||
      op.start < clip.start ||
      (!tail && /\bhold\b/i.test(op.label)) ||
      ripples.some(cut =>
        cut !== tail && cut.start < op.end + frame && cut.end > op.start - frame
      ) ||
      // At a physical cut there is no untreated continuation to match.
      op.end + frame > Math.min(project.duration, clip.start + clip.duration) ||
      clips.some(
        other =>
          other.shotTransition?.incomingId === id ||
          other.shotTransition?.outgoingId === id ||
          (!other.hidden &&
            other.graphic &&
            other.start < op.end &&
            other.start + other.duration > op.start)
      ) ||
      operations.some(
        other =>
          (other.type === "graphic" || other.type === "broll") &&
          other.start < op.end &&
          other.end > op.start
      )
    )
      return op;

    const base = normalizeVisual(clip.visual);
    const proposed = normalizeVisual({ ...base, ...patch });
    const keys = proposed.keyframes;
    const first = keys[0],
      last = keys.at(-1);
    const plateau = keys.length === 3 ? keys[1] : undefined;
    if (
      keys.length !== patch.keyframes.length ||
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
      proposed.blendMode !== base.blendMode ||
      proposed.opacity !== base.opacity ||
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
      (params.scaleMove &&
        (params.scaleMove.from !== first.scale ||
          params.scaleMove.to !== last.scale)) ||
      (plateau &&
        (plateau.easing !== "hold" || plateau.scale !== last.scale)) ||
      keys.some(
        k =>
          k.x !== base.x ||
          k.y !== base.y ||
          k.rotation !== base.rotation ||
          k.opacity !== base.opacity
      )
    )
      return op;

    // This compatible move has no surviving untreated continuation. Leave it
    // untouched without vetoing an independent earlier return on this source.
    if (tail) {
      terminal.add(op);
      return op;
    }

    // Keep an authored rise and at least half the available hold. Reserve
    // one frame at the original scale before the same shot continues.
    const duration = op.end - op.start;
    const finish = plateau ? 1 - frame / duration : 1;
    const release = Math.min(
      duration * 0.35,
      1.2,
      plateau ? ((finish - plateau.at) * duration) / 2 : Infinity
    );
    if (plateau && release < 0.25) return op;
    // The peak is no longer the endpoint of a one-way scaleMove. Keep one
    // operation so the return neither splits speech nor changes scene IDs.
    const next = { ...params };
    delete next.scaleMove;
    next.visual = {
      ...patch,
      keyframes: [
        ...(plateau
          ? [first, plateau]
          : [{ ...first, easing: "ease-in-out" as const }]),
        { ...last, at: finish - release / duration, easing: "ease-in-out" },
        { ...first, at: finish, easing: "ease-in-out" },
      ],
    };
    return {
      ...op,
      label: "Gentle push-in and return",
      reason: `Ease to ${Number((last.scale * 100).toFixed(2))}% and return to the original framing before the same shot continues.`,
      parameters: next,
    };
  });
  // Separate compatible moves by a full untreated frame. A final hold at
  // the retained ending stays unchanged. Reject both sides of a conflict.
  let changed = false;
  const result = operations.map((op, index) => {
    if (candidates[index] === op) return op;
    if (
      operations.some(
        (other, i) =>
          i !== index &&
          other.type === "style" &&
          other.targetClipIds.includes(op.targetClipIds[0]) &&
          (other.parameters?.visual ||
            other.parameters?.fit ||
            other.parameters?.scaleMove) &&
          ((candidates[i] === other && !terminal.has(other)) ||
            (other.start < op.end + frame && op.start < other.end + frame))
      )
    )
      return op;
    changed = true;
    return candidates[index];
  });
  return changed ? result : undefined;
}
