import { CAMERA_CONTINUITY_NOTE } from "./editorial-repair-notes";
import { editReference } from "./reference-brief";
import { delegatesEditChoices } from "./automatic-direction";
import { normalizeVisual, type VisualKeyframe } from "./clip-visual";
import { isPrimaryFootage } from "./timeline-layers";
import { effectiveTimelineClips } from "./timeline-mixer";
import { LOCAL_SPEECH_MODEL } from "./local-speech-model";
import type { EditOperation, EditProject } from "./workspace";

export { CAMERA_CONTINUITY_NOTE };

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

// Two matching, unsigned pushes on the two surviving pieces of a copied
// sentence can describe one move. Never infer a splice from asset ID alone.
// This only shapes motion on an existing edit; it cannot authorize a cut.
function repeatedJoin(
  project: EditProject, operations: EditOperation[], cuts: EditOperation[]
) {
  const [a, b] = project.clips;
  if (project.clips.length !== 2 || !a.assetId || b.assetId !== a.assetId ||
      a.track !== "video" || b.track !== "video" || a.fit !== b.fit ||
      a.start !== 0 || a.inPoint !== 0 || a.outPoint !== a.duration ||
      b.start !== a.duration || b.inPoint <= a.outPoint ||
      b.id !== `${a.id}-after-${b.inPoint}` ||
      Math.abs(b.outPoint - b.inPoint - b.duration) > 1e-6 ||
      Math.abs(b.start + b.duration - project.duration) > 1e-6 ||
      project.storyBeats?.length || project.proposedChanges?.length ||
      project.lastCommand?.trim() || project.clips.some(c => c.muted || c.fadeIn || c.fadeOut) ||
      operations.some(op => !["style", "silence", "sound"].includes(op.type) ||
        op.status !== "proposed" || op.provenance || op.reviewedAt)) return;
  const matches = project.sourceSpeech?.filter(s => s.assetId === a.assetId);
  const speech = matches?.[0], receipt = speech?.provenance;
  if (matches?.length !== 1 || !speech || speech.range || !receipt?.recordId ||
      receipt.operation !== "transcription" || receipt.provider !== "Local browser" ||
      receipt.origin !== "ai-assisted" || receipt.marking?.status !== "verified" ||
      receipt.model !== LOCAL_SPEECH_MODEL.id ||
      (receipt.humanReview && receipt.humanReview.status !== "not-reviewed")) return;
  const segments = speech.segments;
  const i = segments.findIndex(s => s.end > a.outPoint);
  const first = segments[i - 1], copy = segments[i], following = segments[i + 1];
  if (!first || !copy || !following || !first.text.trim() || first.text !== copy.text ||
      first.emphasis || copy.emphasis || first.id === copy.id || (first.words?.length ?? 0) < 5 ||
      first.words?.length !== copy.words?.length ||
      first.speaker !== copy.speaker || first.end >= a.outPoint ||
      copy.start <= a.outPoint || copy.end >= b.inPoint || following.start <= b.inPoint ||
      cuts.some(c => c.start <= a.start || c.end >= first.start)) return;
  const styles = operations.filter(op => op.type === "style").sort((x, y) => x.start - y.start);
  if (styles.length !== 2 || styles.some((op, index) => {
    const clip = project.clips[index];
    return op.start !== clip.start || Math.abs(op.end - clip.start - clip.duration) > 1e-6 ||
      op.targetClipIds[0] !== clip.id || op.parameters?.scaleMove?.from !== 1 ||
      op.parameters.fadeIn || op.parameters.fadeOut ||
      /\b(?:reset|restart|snap|jump|punch|whip|hard cut|smash cut|freeze)\b/i.test(op.label + " " + op.reason);
  })) return;
  const peak = styles[0].parameters?.scaleMove?.to;
  if (!peak || peak !== styles[1].parameters?.scaleMove?.to) return;
  const kept = a.duration - cuts.reduce((sum, c) => sum + c.end - c.start, 0);
  if (kept < 1) return;
  return { styles, scale: 1 + (peak - 1) * kept / (kept + b.duration) };
}

// An active direct example can guide the opening move. Only settle one
// unlinked, proposed push when the same untreated target shot continues.
// A saved Style, authored move or explicit request remains authoritative.
function referenceOpeningPush(project: EditProject, operations: EditOperation[]) {
  const ref = editReference(project.referenceStyleBrief);
  const clip = project.clips[0];
  if (!ref?.aspects.includes("Framing and color") || project.clips.length !== 1 ||
      !clip.assetId || clip.assetId === ref.assetId || clip.track !== "video" ||
      clip.start !== 0 || clip.inPoint !== 0 || (clip.speed ?? 1) !== 1 ||
      Math.abs(clip.duration - project.duration) > 1e-6 ||
      Math.abs(clip.outPoint - clip.duration) > 1e-6 ||
      clip.visual || clip.visualStart != null || clip.visualDuration != null ||
      clip.shotTransition || clip.transitionHandle || project.storyBeats?.length ||
      project.proposedChanges?.length ||
      operations.some(op => op.status !== "proposed" || op.provenance || op.reviewedAt ||
        op.targetClipIds.length !== 1 || op.targetClipIds[0] !== clip.id ||
        op.parameters?.styleSource || op.parameters?.fit || op.parameters?.graphic ||
        !["style", "silence", "sound"].includes(op.type))) return false;
  const moves = operations.filter(op =>
    op.type === "style" && (op.parameters?.visual || op.parameters?.scaleMove));
  const move = moves[0], patch = move?.parameters?.visual;
  const intent = (move?.label ?? "") + " " + (move?.reason ?? "");
  return moves.length === 1 && move.start === 0 && move.end < clip.duration &&
    move.parameters?.scaleMove?.from === 1 && !!patch && patch.keyframes?.length === 2 &&
    patch.keyframes.every(k => k.easing === "linear") &&
    operations.every(op => op.type !== "silence" || op.start > move.end) &&
    // Unknown timing intent stays as proposed. Only a gentle opening
    // emphasis is eligible, never an explicit hold through the cut.
    /\b(?:gentle|soft|subtle|slow|restrained|legger[oa]|delicat[oa]|lento|douce?|léger|suave|sanft)\b/iu.test(intent) &&
    /\b(?:opening|opener|introduction|hook|apertura|inizio|ouverture|inicio|einstieg)\b/iu.test(intent) &&
    !/\b(?:reset|return|restart|snap|jump|punch|whip|cut|freeze|hold|keep|maintain|until|sustain|stay|remain|mantieni|mantenere|fino|taglio|mant[ée]n|mantener|hasta|corte|maintenir|maintien[st]?|garder|reste|coupe|jusqu|halte[n]?|bleib[et]?|bis|schnitt|halten|segure|manter)\b/iu.test(intent);
}

/** An automatic emphasis inside a continuous shot should settle before the
 * untreated tail. Do this before signing, without retiming any other layer
 * or changing how the renderer interprets saved or manual keyframes. */
export function settleAutomaticPush(
  project: EditProject,
  operations: EditOperation[],
  request: unknown,
  activeDirectReference = false
): EditOperation[] | undefined {
  const ripples = operations.filter(op => op.type === "silence");
  if (
    !delegatesEditChoices(request) ||
    project.editStyleTemplate ||
    project.analyzerOptimization ||
    (project.referenceStyleBrief?.trim() &&
      (!activeDirectReference || !referenceOpeningPush(project, operations))) ||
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
  const join = repeatedJoin(project, operations, ripples);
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
    const paired = join?.styles.includes(op);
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
      (!throughPause && !paired && op.end + frame > Math.min(project.duration, clip.start + clip.duration)) ||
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
    // Outer opacity fades do not move the camera. Never retime an anchored
    // effect, an internal transition or a gap that touches the fade itself.
    const outerFade = (edge: "entrance" | "exit") => {
      const effect = proposed[edge];
      if (effect.kind === "none") return true;
      if (!(throughPause || paired) || effect.kind !== "dissolve" ||
          effect.at != null || effect.sourceDuration != null) return false;
      return edge === "entrance"
        ? op.start === 0 && interior.every(c => c.start >= effect.duration + frame)
        : Math.abs(op.end - project.duration) < 1e-6 &&
          interior.every(c => c.end <= op.end - effect.duration - frame);
    };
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
      !outerFade("entrance") || !outerFade("exit") ||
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

    if (throughPause || paired) {
      if (!params.scaleMove || clip.visual || clip.visualStart != null ||
          clip.visualDuration != null || clip.shotTransition || clip.transitionHandle ||
          (clip.speed ?? 1) !== 1 || op.end > project.duration + 1e-6 ||
          interior.some(c => c.targetClipIds.length !== 1 || c.targetClipIds[0] !== id) ||
          clips.some(c => c.id !== id && c.track !== "audio" && !c.hidden &&
            c.start < op.end && c.start + c.duration > op.start)) return op;
      if (paired && join) {
        const from = op === join.styles[0] ? first.scale : join.scale;
        const to = op === join.styles[0] ? join.scale : last.scale;
        const path = keys.map(k => ({ ...k, scale: k.at === 0 ? from : to }));
        const keyframes = continuousPush(path, interior, op.start, op.end, frame);
        if (!keyframes) return op;
        return {
          ...op, reason: "Carry one gradual push-in through the retained footage without restarting at the join.",
          parameters: { ...params, scaleMove: { from, to }, visual: { ...patch, keyframes } },
        };
      }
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
  // Both pieces must have passed every ordinary guard, regardless of order.
  if (join && join.styles.some(op => result[operations.indexOf(op)] === op)) return;
  return changed ? result : undefined;
}
