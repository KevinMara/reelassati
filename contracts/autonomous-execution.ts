import type {
  Asset,
  EditOperation,
  EditProject,
  TimelineClip,
} from "./workspace";
import { referenceOnlyVideo } from "./reference-brief";
import { insertsStyleAsset, styleOnlyAssets } from "./style-media-scope";
import { applyEditOperation } from "./edit-timeline";
import { attachAnswerCard, attachReplacement } from "./replacement-cues";
import { assertSupportingMedia } from "./supporting-media";
import { auditAutomatedEdit } from "./automated-edit-audit";
import type { PreservedSourceScene } from "./editorial-coverage";
import { audioBaseVolume, audioEnvelopeAt, normalizeAudioMix } from "./audio-mix";
import { normalizeTranscriptWords } from "./transcript-timing";
import { effectiveTimelineClips, timelineTrackGain } from "./timeline-mixer";
import {
  nativeBadgeColorDirection,
  nativeRoleBadgeContrast,
  roleBadgeAuditKey,
  roleBadgeContrastWarning,
} from "./graphic-readability";
import { assertAutonomousTrimSemantics } from "./edit-cut-semantics";
import { delegatesEditChoices } from "./automatic-direction";
import { generatedSplitParents } from "./timeline-edit-helpers";
import { assertDeclaredScaleMotion, ungroundedGraphicSounds, type AutonomousSoundOmission } from "./edit-effect-evidence";
import { orderAutonomousOperations } from "./autonomous-operation-order";
import { applyAutonomousTransition } from "./autonomous-transition";
import {
  EditPlanValidationError,
  type EditPlanValidationReason,
} from "./edit-plan-validation";
import {
  automaticGraphicProblems,
  graphicRequestScope,
  type AutomaticGraphicPolicy,
  type GraphicProtectionIssue,
} from "./automatic-graphic-protection";
const captionKey = (text: string) =>
  (
    text
      .normalize("NFKC")
      .toLocaleLowerCase("en")
      .match(/[\p{L}\p{M}]+|\p{N}+(?:[.,]\p{N}+)*/gu) ?? []
  ).join("\u001f");

const overlaps = (clip: TimelineClip, operation: EditOperation) =>
  clip.start < operation.end && clip.start + clip.duration > operation.start;

/** Validate the entire generation allowance before submitting the first asset. */
export function assertAutonomousMediaBudget(
  operations: EditOperation[],
  limits?: { images: number; videos: number }
) {
  let images = 0,
    videos = 0;
  for (const op of operations) {
    if (op.type !== "broll" || op.parameters?.assetId || !op.parameters?.prompt)
      continue;
    if (op.parameters.mediaKind === "video") videos++;
    else if (op.parameters.mediaKind === "image") images++;
    else
      throw new Error(`${op.label}: choose an image or video generation type.`);
  }
  if (limits && (images > limits.images || videos > limits.videos))
    throw new Error(
      "The edit plan exceeds the approved supporting-media allowance. No media generation was started."
    );
}

/** Exercise the complete draft before buying optional media. Placeholders model
 * the exact five-second video allowance; they are never saved or rendered. */
export function draftAutonomousPlan(
  project: EditProject,
  operations: EditOperation[],
  assets: Asset[],
  checkpoint: () => void = () => undefined
) {
  const placeholders: Asset[] = [];
  const reserved = new Set(assets.map(asset => asset.id));
  const resolved = operations.map(operation => {
    if (
      operation.type !== "broll" ||
      operation.parameters?.assetId ||
      !operation.parameters?.prompt
    )
      return operation;
    if (!["image", "video"].includes(operation.parameters.mediaKind ?? ""))
      throw new Error(
        `${operation.label}: choose an image or video generation type.`
      );
    let id = `preflight-${operation.id}`;
    while (reserved.has(id)) id += "-placeholder";
    reserved.add(id);
    const kind = operation.parameters.mediaKind as "image" | "video";
    placeholders.push({
      id,
      name: operation.label,
      kind,
      duration: kind === "video" ? 5 : undefined,
      status: "ready",
      contentType: kind === "video" ? "video/mp4" : "image/png",
      size: 0,
      url: "",
      createdAt: "",
    });
    return {
      ...operation,
      parameters: { ...operation.parameters, assetId: id },
    };
  });
  const allAssets = [...assets, ...placeholders];
  let previous = project;
  const graphicOwners = new Map<string, string>();
  const mediaOwners = new Map<string, string>();
  const draft = executeAutonomousPlan(
    project,
    resolved,
    allAssets,
    checkpoint,
    (next, operation) => {
      const parents = [...previous.clips].sort(
        (a, b) => b.id.length - a.id.length
      );
      for (const clip of next.clips) {
        const old = previous.clips.find(candidate => candidate.id === clip.id);
        if (!old && !clip.graphic && !clip.transitionHandle) {
          if (operation.type === "broll" && clip.id === operation.id)
            mediaOwners.set(clip.id, operation.id);
          else {
            const parent = parents.find(
              candidate =>
                clip.id.startsWith(`${candidate.id}-`) &&
                clip.assetId === candidate.assetId &&
                mediaOwners.has(candidate.id)
            );
            if (parent) mediaOwners.set(clip.id, mediaOwners.get(parent.id)!);
          }
        }
        if (!clip.graphic) continue;
        if (
          operation.type === "graphic" &&
          (!old || JSON.stringify(old.graphic) !== JSON.stringify(clip.graphic))
        )
          graphicOwners.set(clip.id, operation.id);
        else if (!old) {
          const parent = parents.find(
            candidate =>
              clip.id.startsWith(`${candidate.id}-`) &&
              graphicOwners.has(candidate.id)
          );
          if (parent) graphicOwners.set(clip.id, graphicOwners.get(parent.id)!);
        }
      }
      previous = next;
    }
  );
  return { draft, allAssets, graphicOwners, mediaOwners };
}

export interface AutonomousGraphicDecision {
  operationId: string;
  label: string;
  issues: GraphicProtectionIssue[];
}
export interface AutonomousGraphicReview {
  changes: EditOperation[];
  /** Client-side source audio checks may withhold proposed pause removals. */
  omittedPauses?: string[];
  omittedPictureCuts?: string[];
  heldStoryCut?: boolean;
  omittedSpeechTrims?: string[];
  omittedRecordingChanges?: string[];
  omitted: AutonomousGraphicDecision[];
  warnings: AutonomousGraphicDecision[];
  preservedRoleBadges?: string[];
  omittedSounds?: AutonomousSoundOmission[];
}

function soundExecution(
  project: EditProject,
  operation: EditOperation,
  assets: Asset[]
): EditOperation {
  const asset = assets.find(a => a.id === operation.parameters?.assetId);
  const sourceIn = operation.parameters?.sourceIn ?? 0;
  if (!asset || asset.kind !== "audio")
    throw new Error(
      `${operation.label}: sound placement requires an available audio file.`
    );
  if (
    !Number.isFinite(asset.duration) ||
    !asset.duration ||
    asset.duration <= 0
  )
    throw new Error(
      `${operation.label}: sound placement requires a measured audio duration.`
    );
  if (!Number.isFinite(sourceIn) || sourceIn < 0 || sourceIn >= asset.duration)
    throw new Error(
      `${operation.label}: the sound placement starts outside the audio source.`
    );
  if (
    !Number.isFinite(operation.start) ||
    !Number.isFinite(operation.end) ||
    operation.start < 0 ||
    operation.end <= operation.start ||
    operation.end > project.duration
  )
    throw new Error(
      `${operation.label}: the sound placement is outside the edit.`
    );
  // Keep the start and source offset; a short cue ends naturally, without looping.
  const end = Math.min(
    operation.end,
    operation.start + asset.duration - sourceIn
  );
  return end < operation.end ? { ...operation, end } : operation;
}

/** Collapse only dense runs of identical entrance effects on one uninterrupted
 * picture. Two uses can be a callback. A new shot, a pause, another graphic or
 * a different treatment starts a new run. Leave authored designs intact. */
function repeatedReveals(
  draft: EditProject,
  operations: EditOperation[],
  automatic: Set<string>,
  policy: AutomaticGraphicPolicy
): AutonomousGraphicDecision[] {
  if (automatic.size < 3 || draft.editStyleTemplate || draft.referenceStyleBrief?.trim())
    return [];
  if (typeof policy === "object" && policy.request.split(/[.!?;\n]/u).some(part =>
    /\b(?:repeat|recurring|each|every|ripeti|ripet[ia]|ogni|chaque|cada|jede[sn]?)\b/iu.test(part) &&
    /\b(?:graphics?|overlays?|titles?|labels?|callouts?|cues?|grafic[aohe]+|titol[oi]|testo|etichette?|segnal[ei]|titres?|títulos?|titel)\b/iu.test(part) &&
    !/\b(?:no|not|never|avoid|don['’]t|non|senza|evita|pas|nunca|kein|ohne)\b/iu.test(part)
  )) return [];
  const created = new Map(operations.filter(op =>
    automatic.has(op.id) && op.type === "graphic" && op.status === "proposed" &&
    op.parameters?.graphicMode !== "update" && !op.parameters?.styleSource
  ).map(op => [op.id, op]));
  const visible = effectiveTimelineClips(draft).filter(clip => !clip.hidden);
  const pictures = visible.filter(clip =>
    !clip.graphic && clip.track !== "audio" && clip.track !== "captions"
  );
  const rejected: AutonomousGraphicDecision[] = [];
  let run: TimelineClip[] = [];
  for (const clip of visible.filter(c => c.graphic).sort((a, b) => a.start - b.start)) {
    const graphic = clip.graphic!;
    if (!created.has(clip.id) || graphic.native || graphic.motion?.length ||
        !["callout", "text"].includes(graphic.kind) ||
        !["pop", "slide"].includes(graphic.animation) ||
        (graphic.composition && graphic.composition !== "plain")) {
      run = [];
      continue;
    }
    const last = run.at(-1);
    if (last) {
      const gap = clip.start - last.start - last.duration;
      const end = clip.start + clip.duration;
      const sources = pictures.filter(p => p.start < end && p.start + p.duration > run[0].start);
      if (gap < -0.000001 || gap > 1 || JSON.stringify(last.graphic) !== JSON.stringify(graphic) ||
          sources.length !== 1 || sources[0].start > run[0].start || sources[0].start + sources[0].duration < end)
        run = [];
    }
    run.push(clip);
    if (run.length < 3) continue;
    for (const duplicate of run.length === 3 ? run.slice(1) : [clip]) {
      rejected.push({
        operationId: duplicate.id,
        label: created.get(duplicate.id)!.label,
        issues: [{
          reason: "repeated-source-text",
          detail: "The same animated title repeats in quick succession over one shot.",
        }],
      });
    }
  }
  return rejected;
}

/** Validate the final composed draft, not the proposal's pre-cut clock. Omit
 * unsafe unsolicited graphics without discarding other useful paid planning.
 * Signed proposals stay unchanged; omissions are a separate execution receipt. */
export function filterAutonomousGraphics(
  project: EditProject,
  operations: EditOperation[],
  assets: Asset[],
  policy: AutomaticGraphicPolicy = "automatic",
  checkpoint: () => void = () => undefined
): AutonomousGraphicReview {
  if (!operations.some(operation => operation.type === "graphic"))
    return { changes: operations, omitted: [], warnings: [] };
  let changes = operations;
  const omitted: AutonomousGraphicDecision[] = [];
  const preserveBadge = typeof policy === "object" &&
    nativeBadgeColorDirection(policy.request) === "preserve";
  // Each nonfinal pass removes at least one operation, so this is bounded by
  // the submitted graphic count. Rebuild because omitting an update restores
  // its original graphic, which can obstruct another previously clear title.
  for (
    let pass = 0;
    pass <= operations.filter(op => op.type === "graphic").length;
    pass++
  ) {
    const { draft, allAssets, graphicOwners } = draftAutonomousPlan(
      project,
      changes,
      assets,
      checkpoint
    );
    const decisions = new Map<
      string,
      { issues: GraphicProtectionIssue[]; requested: boolean; exactBadge: boolean }
    >();
    const automatic = new Set<string>();
    for (const clip of draft.clips) {
      const operationId = graphicOwners.get(clip.id);
      if (!operationId || !clip.graphic) continue;
      checkpoint();
      const { intent, replacementRegions } = graphicRequestScope(
        draft,
        clip.graphic,
        policy
      );
      if (intent === "automatic" || intent === "source-design") automatic.add(operationId);
      const issues = automaticGraphicProblems(
        draft,
        clip,
        allAssets,
        intent,
        checkpoint,
        replacementRegions
      );
      if (issues.length)
        decisions.set(operationId, {
          issues: [...(decisions.get(operationId)?.issues ?? []), ...issues],
          requested: intent === "requested" || intent === "replace",
          exactBadge: preserveBadge && nativeRoleBadgeContrast(clip.graphic)?.sourceColors === true,
        });
    }
    const rejected: AutonomousGraphicDecision[] = [],
      warnings: AutonomousGraphicDecision[] = [];
    for (const operation of changes) {
      const result = decisions.get(operation.id);
      if (!result?.issues.length) continue;
      const decision = {
        operationId: operation.id,
        label: operation.label,
        issues: [
          ...new Map(
            result.issues.map(issue => [issue.reason, issue])
          ).values(),
        ],
      };
      if (result.issues.every(issue =>
        (result.requested && issue.uncertain) ||
        (result.exactBadge && issue.reason === "role-badge-contrast")
      ))
        warnings.push(decision);
      else rejected.push(decision);
    }
    // Only the stable, post-cut draft can establish a sequence. An unsafe
    // opening card must not suppress the first usable entrance after it.
    if (!rejected.length)
      rejected.push(...repeatedReveals(draft, changes, automatic, policy));
    if (!rejected.length) return { changes, omitted, warnings };
    omitted.push(...rejected);
    const excluded = new Set(rejected.map(decision => decision.operationId));
    changes = changes.filter(operation => !excluded.has(operation.id));
  }
  throw new Error("The graphic placement check did not reach a stable draft.");
}

export function autonomousGraphicReceipt(review: AutonomousGraphicReview) {
  const parts: string[] = [];
  const duplicateSounds =
    review.omittedSounds?.filter(sound => sound.duplicate).length ?? 0;
  const unavailableSounds =
    review.omittedSounds?.filter(sound => !sound.duplicate && !sound.missingGraphic).length ?? 0;
  const missingActions = review.omittedSounds?.filter(sound => sound.missingGraphicAction).length ?? 0;
  if (missingActions)
    parts.push(`Skipped ${missingActions} sound cue${missingActions === 1 ? "" : "s"} without a matching graphic action.`);
  const missingGraphics = review.omittedSounds?.filter(sound => sound.missingGraphic && !sound.missingGraphicAction).length ?? 0;
  if (missingGraphics)
    parts.push("Skipped sound cues whose graphic is missing at the cue time: " + missingGraphics + ".");
  if (unavailableSounds)
    parts.push(
      `Skipped ${unavailableSounds} unavailable sound cue${unavailableSounds === 1 ? "" : "s"}.`
    );
  if (duplicateSounds)
    parts.push(
      `Skipped ${duplicateSounds} duplicate sound cue${duplicateSounds === 1 ? "" : "s"}.`
    );
  if (review.omitted.length)
    parts.push(
      `Skipped ${review.omitted.length} graphic${review.omitted.length === 1 ? "" : "s"}: ${[...new Set(review.omitted.flatMap(item => item.issues.map(issue => issue.detail)))].slice(0, 2).join(" ")}`
    );
  if (review.warnings.some(item => item.issues.some(issue => issue.reason === "role-badge-contrast")))
    parts.push(roleBadgeContrastWarning);
  const placementWarnings = review.warnings.filter(item => item.issues.some(issue => issue.uncertain));
  if (placementWarnings.length)
    parts.push(
      `Placement of ${placementWarnings.length} requested graphic${placementWarnings.length === 1 ? "" : "s"} could not be verified from the saved source analysis.`
    );
  return parts.join(" ");
}

/** A preserved beat must survive on screen. Count each source interval once at
 * its best surviving exposure. Repeats and slow motion cannot buy back missing
 * footage, and a fast-forward cannot claim the original reading time. */
function preservedSceneLoss(
  scene: PreservedSourceScene,
  footage: TimelineClip[],
  project: EditProject
) {
  const { sourceStart, sourceEnd } = scene;
  const elapsed = scene.end - scene.start;
  const originalRate = elapsed / (sourceEnd - sourceStart);
  const edges = footage.flatMap(clip => {
    if (clip.assetId !== scene.assetId) return [];
    const speed = clip.speed ?? 1;
    const start = Math.max(sourceStart, clip.inPoint);
    const end = Math.min(sourceEnd, clip.outPoint, clip.inPoint + clip.duration * speed);
    if (start >= end) return [];
    const rate = Math.min(originalRate, 1 / speed);
    return [{ at: start, rate }, { at: end, rate: -rate }];
  }).sort((a, b) => a.at - b.at);
  if (!edges.length) return "removes the entire";

  const active = new Map<number, number>();
  const spans: { start: number; end: number; rate: number }[] = [];
  let prev = sourceStart;
  for (const edge of edges) {
    if (active.size && edge.at > prev)
      spans.push({ start: prev, end: edge.at, rate: Math.max(...active.keys()) });
    const key = Math.abs(edge.rate);
    const count = (active.get(key) ?? 0) + Math.sign(edge.rate);
    if (count) active.set(key, count);
    else active.delete(key);
    prev = edge.at;
  }
  const exposure = (from: number, to: number) => spans.reduce(
    (sum, span) => sum + span.rate * Math.max(0, Math.min(to, span.end) - Math.max(from, span.start)),
    0
  );
  // Use the native title reading floor, bounded by the original exposure.
  // Only count words unambiguously contained in this preserved beat.
  if (exposure(sourceStart, sourceEnd) + 1e-6 < Math.min(elapsed, 0.5))
    return "leaves only a flash of the";
  const review = project.sourceReviews?.find(row => row.assetId === scene.assetId);
  const cards = new Map<string, { start: number; end: number; lines: Map<string, number> }>();
  for (const text of review?.visualProtection?.observedText ?? []) {
    if (text.confidence < 0.8 || text.start < sourceStart || text.end > sourceEnd || !text.text.trim())
      continue;
    // A heading and a call to action in one region share the same reading
    // window. Duplicate observations of the same line do not add words.
    const key = JSON.stringify([text.start, text.end, text.regionId, text.regionId ? null : text.id]);
    const card = cards.get(key) ?? { start: text.start, end: text.end, lines: new Map<string, number>() };
    card.lines.set(captionKey(text.text), text.text.trim().split(/\s+/).length);
    cards.set(key, card);
  }
  for (const { start, end, lines } of cards.values()) {
    const words = [...lines.values()].reduce((sum, count) => sum + count, 0);
    const readTime = Math.max(0.5, words / 4);
    const original = (end - start) * originalRate;
    if (exposure(start, end) + 1e-6 < Math.min(original, readTime))
      return "leaves too little reading time for on-screen text in the";
  }
}

type SourceSpan = Pick<TimelineClip, "inPoint" | "outPoint">;

// Volume operations leave the lane and source-clock envelope in place.
// An ordinary quarter-level duck can start on an already quiet recording.
// For deeper reductions count only the portions still at the inspector's
// first positive step after mixing. An authored silent span stays silent.
function retainedSpeechRanges(draft: EditProject, piece: TimelineClip, original: number): SourceSpan[] {
  const volume = audioBaseVolume(piece);
  const step = .01;
  if (volume < Math.min(step, original)) return [];
  if (volume >= .25 * Math.min(1, original)) return [piece];
  const gain = volume * timelineTrackGain(draft, piece);
  const mix = normalizeAudioMix(piece.audioMix);
  const times = [
    piece.inPoint,
    ...mix.gainKeys.map(k => k.at).filter(t => t > piece.inPoint && t < piece.outPoint),
    piece.outPoint,
  ];
  const spans: SourceSpan[] = [];
  let left = gain * audioEnvelopeAt(mix, times[0]);
  for (let i = 1; i < times.length; i++) {
    const inPoint = times[i - 1], outPoint = times[i];
    const right = gain * audioEnvelopeAt(mix, outPoint);
    if ((left >= step && right >= step) || (left === 0 && right === 0)) {
      spans.push({ inPoint, outPoint });
    } else if ((left >= step) !== (right >= step)) {
      // Split a linear ramp exactly where it crosses the gain threshold.
      const at = inPoint + (outPoint - inPoint) * (step - left) / (right - left);
      spans.push(left >= step ? { inPoint, outPoint: at } : { inPoint: at, outPoint });
    }
    left = right;
  }
  return spans;
}

// Both preflights derive the pairs from a delegated single-recording edit.
// A clip may have been split into many pieces by the time the draft plays.
// Compare the audible source ranges, never the post-ripple time of a piece.
type StatementCheck = {
  clipId: string; at: number; pivot: number; until: number;
  former?: readonly { at: number; until: number }[];
};
function checkSpokenContext(project: EditProject, draft: EditProject, pairs: readonly StatementCheck[]) {
  const clip = project.clips[0];
  if (project.clips.length !== 1 || !clip.assetId) return;
  const audio = effectiveTimelineClips(draft).filter(piece =>
    piece.assetId === clip.assetId && !piece.muted && (piece.volume ?? 1) > 0 &&
    !piece.graphic && !piece.transitionHandle
  );
  // A local adjustment can suppress one word while preserving both edges.
  // Count overlapping retained source ranges just once.
  const original = audioBaseVolume(clip);
  const retained = audio.flatMap(piece => retainedSpeechRanges(draft, piece, original))
    .sort((a, b) => a.inPoint - b.inPoint);
  const speech = project.sourceSpeech?.find(s =>
    s.assetId === clip.assetId && s.provenance?.humanReview?.status !== "rejected"
  )?.segments;
  const missingTime = (start: number, end: number) => {
    let through = start, missing = 0;
    for (const piece of retained) {
      if (piece.inPoint >= end || through >= end) break;
      missing += Math.max(0, piece.inPoint - through);
      through = Math.max(through, piece.outPoint);
    }
    return missing + Math.max(0, end - through);
  };
  // Use measured words when available. With a cue clock alone protect the
  // cue without guessing where a qualification or a negation falls in it.
  const evidence = speech?.flatMap(cue => {
    if (!cue.text.trim()) return [];
    const words = normalizeTranscriptWords(cue.text, cue.words);
    return words?.every(w => w.start >= cue.start && w.end <= cue.end) ? words : [cue];
  });
  const coverage = (from: number, to: number) => {
    let heard = false, missing = false;
    for (const span of evidence ?? []) {
      const start = Math.max(from, span.start), end = Math.min(to, span.end);
      if (end <= start) continue;
      const length = end - start, tolerance = Math.min(.035, length / 4) + 1e-6;
      const lost = missingTime(start, end);
      heard ||= length - lost > tolerance;
      missing ||= lost > tolerance;
      if (heard && missing) break;
    }
    return { heard, missing };
  };
  const speed = clip.speed ?? 1;
  const source = (time: number) => clip.inPoint + (time - clip.start) * speed;
  for (const pair of pairs) {
    if (pair.clipId !== clip.id) continue;
    const at = source(pair.at), pivot = source(pair.pivot), until = source(pair.until);
    let keepsPrior = false;
    for (const passage of pair.former ?? []) {
      const { heard, missing } = coverage(source(passage.at), source(passage.until));
      keepsPrior ||= heard;
      if (heard && missing)
        throw new EditPlanValidationError(
          "audit_spoken_context_lost",
          "The edit retains only part of the speaker's earlier statement."
        );
    }
    if (!pair.former?.length || !evidence?.length)
      keepsPrior = audio.some(piece => Math.min(piece.outPoint, pivot) - Math.max(piece.inPoint, at) > .001 * speed);
    if (!keepsPrior) {
      // Starting with "but now I say" still promises the answer. Starting
      // on a later, self-contained cue need not restore the setup.
      const first = speech?.find(s => s.start <= pivot + .001 * speed && s.end > pivot + .001 * speed);
      if (!first || !coverage(pivot, Math.min(first.end, until)).heard) continue;
    }
    // Keep both speech edges. Hearing just "But now I would say..." is not
    // the answer. Preserve split pieces and allow the same small boundary
    // tolerance as the spoken-word audit. Interior pauses can still be cut.
    const pad = Math.min(.035, (until - pivot) / 4);
    const covers = (t: number) => retained.some(piece => piece.inPoint <= t && piece.outPoint >= t);
    if (!covers(pivot + pad) || !covers(until - pad) || coverage(pivot, until).missing)
      throw new EditPlanValidationError(
        "audit_spoken_context_lost",
        "The edit loses part of the current answer."
      );
  }
}

/** Exercise the complete filtered draft before buying optional media. Existing
 * callers keep their explicit-edit behavior unless an auto-edit intent is set. */
export function preflightAutonomousPlan(
  project: EditProject,
  operations: EditOperation[],
  assets: Asset[],
  checkpoint: () => void = () => undefined,
  graphicIntent?: AutomaticGraphicPolicy,
  preservedScenes: PreservedSourceScene[] = [],
  protectContinuity = false,
  statementPairs?: readonly StatementCheck[]
): AutonomousGraphicReview {
  const omittedSounds: NonNullable<AutonomousGraphicReview["omittedSounds"]> =
    [];
  const placementByCue = new Map<string, string>();
  // Unusable decorative cues must not discard an otherwise valid automatic edit.
  // Never invent a replacement, change the signed proposal, or relax manual edits.
  const executable =
    graphicIntent === undefined
      ? operations
      : operations.filter(operation => {
          if (operation.type !== "sound") return true;
          checkpoint();
          try {
            const placed = soundExecution(project, operation, assets);
            const key = JSON.stringify([
              placed.parameters?.assetId,
              placed.start.toFixed(6),
              placed.end.toFixed(6),
              (placed.parameters?.sourceIn ?? 0).toFixed(6),
            ]);
            placementByCue.set(operation.id, key);
            return true;
          } catch (error) {
            omittedSounds.push({
              operationId: operation.id,
              label: operation.label,
              reason:
                error instanceof Error ? error.message : "Unavailable audio",
            });
            return false;
          }
        });
  const review =
    graphicIntent === undefined
      ? { changes: operations, omitted: [], warnings: [] }
      : filterAutonomousGraphics(
          project,
          executable,
          assets,
          graphicIntent,
          checkpoint
        );
  let { draft, allAssets, graphicOwners } = draftAutonomousPlan(
    project,
    review.changes,
    assets,
    checkpoint
  );
  if (graphicIntent !== undefined) {
    const delegated = !project.analyzerOptimization && (graphicIntent === "automatic" ||
      (typeof graphicIntent === "object" && delegatesEditChoices(graphicIntent.request)));
    const missing = ungroundedGraphicSounds(draft, review.changes, assets, delegated);
    omittedSounds.push(...missing);
    const ids = new Set(missing.map(item => item.operationId));
    const retained = new Set<string>();
    // A withdrawn graphic cue cannot displace an independently motivated sound
    // with an identical source and timeline interval.
    for (const op of review.changes) {
      const key = placementByCue.get(op.id);
      if (key === undefined || ids.has(op.id)) continue;
      if (retained.has(key)) {
        ids.add(op.id);
        omittedSounds.push({ operationId: op.id, label: op.label,
          reason: "The same source interval already plays at this beat.", duplicate: true });
      } else retained.add(key);
    }
    if (ids.size) {
      review.changes = review.changes.filter(op => !ids.has(op.id));
      ({ draft, allAssets, graphicOwners } = draftAutonomousPlan(project, review.changes, assets, checkpoint));
    }
  }
  let auditReason: EditPlanValidationReason = "validation_failed";
  const exactBadgeOperations = new Set(review.warnings
    .filter(warning => warning.issues.some(issue => issue.reason === "role-badge-contrast"))
    .map(warning => warning.operationId));
  const preservedRoleBadges = draft.clips
    .filter(clip => exactBadgeOperations.has(graphicOwners.get(clip.id) ?? ""))
    .map(roleBadgeAuditKey);
  const problems = auditAutomatedEdit(project, draft, allAssets, reason => {
    if (auditReason === "validation_failed") auditReason = reason;
  }, preservedRoleBadges, protectContinuity);
  if (problems.length)
    throw new EditPlanValidationError(
      auditReason,
      `The edit plan needs correction: ${problems.slice(0, 3).join("; ")}. No supporting media was generated.`
    );
  if (protectContinuity && statementPairs?.length) {
    checkSpokenContext(project, draft, statementPairs);
    // The local waveform check can hold each ripple independently. Restore
    // cuts on the earlier statement but retain isolated cuts on the answer.
    // A single cut spanning both disappears as a unit if it is held.
    const cuts = review.changes.filter(op => op.type === "silence");
    if (cuts.length) {
      const fixed = review.changes.filter(op => op.type === "trim" || op.type === "audio");
      const restored = fixed.length ? executeAutonomousPlan(project, fixed, assets, checkpoint) : project;
      if (fixed.length) checkSpokenContext(project, restored, statementPairs);
      if (cuts.length > 1) {
        for (const pair of statementPairs) {
          if (!cuts.some(cut => cut.start < pair.pivot && cut.end > pair.at)) continue;
          const later = cuts.filter(cut => cut.start >= pair.pivot && cut.start < pair.until);
          const checkRestoration = (remaining: EditOperation[]) =>
            checkSpokenContext(project, executeAutonomousPlan(project, [...fixed, ...remaining], assets, checkpoint), [pair]);
          // Two independently held ripples can jointly remove a complete
          // quotation while either one alone leaves a changed statement.
          const isolated = new Set<EditOperation>();
          for (const passage of pair.former ?? []) {
            const inside = cuts.filter(cut => cut.start < passage.until && cut.end > passage.at);
            if (inside.length > 1) inside.forEach(cut => isolated.add(cut));
          }
          for (const cut of isolated) checkRestoration([cut]);
          if (later.length) checkRestoration(later);
          // A cut may start in the old quote and cross into the new one.
          // A separate cut can give the preceding words back independently.
          for (const crossing of cuts) {
            if (crossing.start > pair.at && crossing.start < pair.pivot && crossing.end > pair.pivot)
              checkRestoration([crossing, ...later]);
          }
        }
      }
    }
  }
  if (preservedScenes.length) {
    const footage = effectiveTimelineClips(draft).filter(clip =>
      !clip.hidden && !clip.graphic && !clip.transitionHandle &&
      clip.track !== "audio" && clip.track !== "captions"
    );
    for (const scene of preservedScenes) {
      const loss = preservedSceneLoss(scene, footage, project);
      if (loss) throw new EditPlanValidationError(
        "audit_preserved_scene_removed",
        `The proposed cut ${loss} ${scene.start.toFixed(2)}–${scene.end.toFixed(2)}s scene that the edit plan says to preserve.`
      );
    }
  }
  return { ...review, ...(omittedSounds.length ? { omittedSounds } : {}),
    ...(preservedRoleBadges.length ? { preservedRoleBadges } : {}) };
}

/** Execute one proposal against its original timeline clock. Local operations
 * can split a source into several pieces: subsequent local operations must find
 * those pieces, rather than silently address only the old ID's surviving tail.
 * Any failed operation rejects the draft; callers publish only the full result. */
export function executeAutonomousPlan(
  project: EditProject,
  operations: EditOperation[],
  assets: Asset[],
  checkpoint: () => void = () => undefined,
  onStep?: (project: EditProject, operation: EditOperation) => void
): EditProject {
  // Recheck older or cached proposals before any timeline step. A manual
  // placement is separate and does not approve more copies of the example.
  const referenceOnlyId = referenceOnlyVideo(project, assets);
  if (referenceOnlyId) {
    const index = operations.findIndex(op =>
      (op.type === "broll" || op.type === "sound" || op.type === "audio") &&
      op.parameters?.assetId === referenceOnlyId);
    if (index >= 0)
      throw new EditPlanValidationError(
        "reference_conflict", "A reference video cannot be inserted as supporting media.",
        index, operations[index].type
      );
  }
  // Older proposals can still name an asset absent from the current plan.
  // Validate the entire list against the original target before any step.
  const styleOnly = styleOnlyAssets(project);
  if (styleOnly.size) {
    const index = operations.findIndex(op => insertsStyleAsset(styleOnly, op.type, op.parameters));
    if (index >= 0)
      throw new EditPlanValidationError(
        "reference_conflict", "A saved Style example cannot be inserted as supporting media.",
        index, operations[index].type
      );
  }
  assertAutonomousTrimSemantics(project, operations);
  operations.forEach(assertDeclaredScaleMotion);
  let working = structuredClone(project);
  const roots = new Map(project.clips.map(clip => [clip.id, clip.id]));
  const seen = new Set<string>();
  // Materialize original-clock layers before cuts, then retain clock-preserving
  // source trims before local style/audio operations split their target clips.
  const ordered = orderAutonomousOperations(project, operations);
  for (const operation of ordered) {
    checkpoint();
    const fail = (reason: EditPlanValidationReason, message: string) =>
      new EditPlanValidationError(
        reason,
        message,
        operations.indexOf(operation),
        operation.type
      );
    if (seen.has(operation.id))
      throw fail("execution_duplicate", "The edit plan repeats an operation.");
    seen.add(operation.id);
    const base = project.clips.filter(c =>
      operation.targetClipIds.includes(c.id)
    );
    // A sound is inserted on its own lane. Referencing a locked picture as its
    // timing anchor does not grant permission to alter that picture.
    if (operation.type !== "sound" && base.some(c => c.locked))
      throw fail(
        "execution_locked",
        `${operation.label}: a requested clip is locked.`
      );
    let execution = operation;
    const photoId = operation.type === "graphic" && operation.parameters?.graphic?.native?.photoAssetId;
    if (photoId && !assets.some(a => a.id === photoId && a.kind === "image" && a.status === "ready"))
      throw fail("missing_media", "The portrait graphic needs an available Library image.");
    if (["style", "audio", "split", "delete"].includes(operation.type)) {
      const targetClipIds = working.clips
        .filter(
          c =>
            operation.targetClipIds.includes(roots.get(c.id) ?? c.id) &&
            (operation.type === "delete"
              ? true
              : operation.type === "split"
                ? operation.start > c.start &&
                  operation.start < c.start + c.duration
                : overlaps(c, operation))
        )
        .map(c => c.id);
      if (!targetClipIds.length)
        throw fail(
          "execution_interval_unavailable",
          `${operation.label}: its source interval is no longer available.`
        );
      execution = { ...operation, targetClipIds };
    }
    if (operation.type === "caption") {
      const words = captionKey(operation.parameters?.text ?? "");
      if (!words)
        throw fail(
          "missing_control",
          `${operation.label}: caption words are missing.`
        );
      // Preparation already installs real captions. A planner repeating them is
      // not permission to put a second caption layer over the same speech.
      if (
        working.transcript.some(
          s =>
            s.start <= operation.start + 0.001 &&
            s.end >= operation.end - 0.001 &&
            captionKey(s.text) === words
        )
      ) {
        working.proposedChanges = working.proposedChanges.map(op =>
          op.id === operation.id
            ? {
                ...op,
                status: "accepted",
                reviewedAt: new Date().toISOString(),
              }
            : op
        );
        continue;
      }
      if (
        working.transcript.some(
          s => s.start < operation.end && s.end > operation.start
        )
      )
        throw fail(
          "execution_caption_overlap",
          `${operation.label}: this would overlap existing captions.`
        );
    }
    if (operation.type === "sound") {
      // A cue may finish before its visual beat. Shorten only its execution copy:
      // never stretch/loop audio, move its start/source offset, or rewrite the
      // signed recommendation retained in proposedChanges. The resulting range
      // is a subset of the already-approved placement, including local ranges.
      execution = soundExecution(project, operation, assets);
      // The signed recommendation keeps its original full-project range.
      // Only shorten this execution copy after the actual ripple decisions.
      if (operation.parameters?.scoreClock === "retained")
        execution = { ...execution, end: Math.min(execution.end, working.duration) };
    }
    if (operation.type === "broll") {
      const asset = assets.find(a => a.id === operation.parameters?.assetId);
      try {
        assertSupportingMedia(
          asset,
          operation.parameters?.sourceIn ?? 0,
          operation.end - operation.start
        );
      } catch (error) {
        throw fail(
          "execution_supporting_media",
          `${operation.label}: ${(error as Error).message}`
        );
      }
    }
    const before = working;
    try {
      working =
        operation.type === "transition"
          ? applyAutonomousTransition(
              project,
              working,
              execution,
              assets,
              roots
            )
          : applyEditOperation(working, execution);
      if (operation.type === "graphic" && operation.parameters?.answerCue)
        working = attachAnswerCard(working, execution, assets);
      // Staging sound must not shrink the original clock before a later cut
      // addresses an intentional gap or outro within that clock.
      if (operation.type === "sound") {
        working.duration = Math.max(before.duration, working.duration);
        if (operation.parameters?.replacementCue)
          working = attachReplacement(working, execution, assets);
      }
    } catch (error) {
      throw fail(
        "execution_apply_failed",
        `${operation.label}: ${error instanceof Error ? error.message : "the operation could not be applied."}`
      );
    }
    // Only IDs actually created by this operation can inherit a source root.
    // Never infer membership by matching unrelated pre-existing clip names.
    for (const { child, parent } of generatedSplitParents(before.clips, working.clips))
      roots.set(child.id, roots.get(parent.id) ?? parent.id);
    // A structural decision referring to an original source after it moved or
    // split needs a fresh decision, not a best-effort change to the wrong piece.
    if (
      ["trim", "move", "pacing"].includes(operation.type) &&
      base.some(
        c =>
          before.clips.filter(piece => roots.get(piece.id) === c.id).length > 1
      )
    )
      throw fail(
        "execution_split_target",
        `${operation.label}: split source pieces need explicit structural targets.`
      );
    onStep?.(structuredClone(working), operation);
  }
  checkpoint();
  return working;
}
