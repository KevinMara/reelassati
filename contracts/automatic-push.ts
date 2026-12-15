import { delegatesEditChoices } from "./automatic-direction";
import { normalizeVisual, type VisualKeyframe } from "./clip-visual";
import { isPrimaryFootage } from "./timeline-layers";
import { effectiveTimelineClips } from "./timeline-mixer";
import type { EditOperation, EditProject } from "./workspace";

export const CAMERA_CONTINUITY_NOTE = "Adjusted the camera movement to keep the framing continuous.";

// A ripple retains both pieces' original motion clock. Give the two sides
// of each proposed gap the same pose, then advance at one constant rate
// through the surviving frames. A withheld cut simply holds that pose.
function continuousPush(
  keys: VisualKeyframe[], cuts: EditOperation[], start: number, end: number, frame: number
) {
  const [first, last] = keys;
  const duration = end - start;
  const retained = duration - cuts.reduce((sum, cut) => sum + cut.end - cut.start, 0);
  if (keys.length !== 2 || first.easing !== "linear" || last.easing !== "linear" ||
      cuts.length * 2 + 2 > 24 || retained < 1 || retained < duration / 2) return;
  const result = [first];
  let elapsed = 0, prior = start;
  for (const cut of cuts.sort((a, b) => a.start - b.start)) {
    if (cut.start < prior + frame || cut.end > end - frame) return;
    elapsed += cut.start - prior;
    const scale = first.scale + (last.scale - first.scale) * (elapsed / retained);
    for (const time of [cut.start, cut.end])
      result.push({ ...first, at: (time - start) / duration, scale });
    prior = cut.end;
  }
  return [...result, last];
}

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
    project.analyzerOptimization ||
    project.referenceStyleBrief?.trim() ||
    ripples.some(cut =>
      cut.status !== "proposed" || cut.provenance || cut.reviewedAt ||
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
      op.reviewedAt ||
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
    const interior = ripples.filter(cut => cut.start > op.start && cut.end < op.end);
    const throughPause = interior.length > 0 && clip?.start === op.start &&
      Math.abs(op.end - clip.start - clip.duration) < 1e-6 && !tail;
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
        cut !== tail && !(throughPause && interior.includes(cut)) &&
        cut.start < op.end + frame && cut.end > op.start - frame
      ) ||
      // At a physical cut there is no untreated continuation to match.
      (!throughPause && op.end + frame > Math.min(project.duration, clip.start + clip.duration)) ||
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
      (throughPause ? first.scale < 1 : first.scale !== base.scale) ||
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

    if (throughPause) {
      if (!params.scaleMove || clip.visual || clip.visualStart != null ||
          clip.visualDuration != null || clip.shotTransition || clip.transitionHandle ||
          (clip.speed ?? 1) !== 1 || op.end > project.duration + 1e-6 ||
          interior.some(c => c.targetClipIds.length !== 1 || c.targetClipIds[0] !== id) ||
          clips.some(c => c.id !== id && c.track !== "audio" && !c.hidden &&
            c.start < op.end && c.start + c.duration > op.start)) return op;
      const keyframes = continuousPush(keys, interior, op.start, op.end, frame);
      if (!keyframes) return op;
      return { ...op, parameters: { ...params, visual: { ...patch, keyframes } } };
    }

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
