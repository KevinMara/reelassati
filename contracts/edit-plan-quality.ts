import { automaticCueSource, cueTranscript, reliableWordRuns } from "./planning-speech";
import { provisionalSpeechWords } from "./editorial-evidence";
import { delegatesEditChoices } from "./automatic-direction";
import { automaticCardFits } from "./automatic-card-fit";
import { hasCrossingPlates } from "./native-slide-paint";
import { planningCueRoles, unboundGraphicDecisions, type SavedGraphicSource } from "./saved-graphic-sources";
import { projectedSourceRegions } from "./graphic-planning-space";
import type { Asset, EditOperation, EditProject } from "./workspace";
import type { StockMedia } from "./stock-media";
import { editorAudioCatalog } from "./editor-audio-catalog";
import { EditPlanValidationError } from "./edit-plan-validation";
import {
  draftAutonomousPlan,
  preflightAutonomousPlan,
  type AutonomousGraphicDecision,
  type AutonomousGraphicReview,
} from "./autonomous-execution";
import { normalizeGraphic } from "./motion-graphics";
import { graphicCardLayout, graphicShapeDimensions } from "./graphic-layout";
import { graphicLayoutSpace } from "./graphic-layout-space";
import { allowsNativeTitleFit, fitNativeGraphicText, nativeGraphicTemplate, nativeGraphicTextProblems, nativePrimaryCopyFit } from "./native-graphics";
import { automaticGraphicIntent } from "./automatic-graphic-protection";
import { requestedEditorialCueCopy, requestedEditorialCueLabels } from "./editorial-cue-labels";
import { normalizeSourceVisualEvidence } from "./source-visual-evidence";
import { normalizeTranscriptWords } from "./transcript-timing";
import { effectiveTimelineClips } from "./timeline-mixer";
import { addressesNativeBadge, improveNativeRoleBadgeContrast, nativeBadgeColorDirection } from "./graphic-readability";

export interface EditPlanQualityReview {
  repairedOperationIds: string[];
  withdrawn: AutonomousGraphicDecision[];
  omittedSounds?: AutonomousGraphicReview["omittedSounds"];
}

export function nativeCuePresentation(graphic: NonNullable<NonNullable<EditOperation["parameters"]>["graphic"]>) {
  const copy = [graphic.text, graphic.secondaryText].filter(Boolean).map(value => `“${value}”`).join(" / ");
  const percent = (value: number) => Number(value.toFixed(1)) + "%";
  return `${copy} (x ${percent(graphic.x)}, y ${percent(graphic.y)})`;
}

/** Reconcile claims about visible copy and placement with the final values.
 * The anchor is in canvas percentages from the top left. */
export function changedNativeCuePresentation(before: EditOperation[], after: EditOperation[]) {
  const updated = new Map<string, string>();
  for (const change of after) {
    const previous = before.find(op => op.id === change.id)?.parameters?.graphic;
    const final = change.parameters?.graphic;
    if (!previous?.native || !final?.native || previous.native.id !== final.native.id) continue;
    const changedSize = previous.size !== final.size;
    if (!changedSize && nativeCuePresentation(previous) === nativeCuePresentation(final)) continue;
    updated.set(change.id, nativeCuePresentation(final) +
      (changedSize ? `, size ${Number(final.size.toFixed(3))}` : ""));
  }
  return updated;
}

/** A model's design rationale predates the final copy/placement preflight. */
export function reconcileNativeCueReasons(changes: EditOperation[], presentations: ReadonlyMap<string, string>) {
  return changes.map(op => {
    const presentation = presentations.get(op.id), graphic = op.parameters?.graphic;
    if (!presentation || !graphic?.native) return op;
    const design = nativeGraphicTemplate(graphic.native.id)?.name;
    return { ...op, reason: `The proposed cue reads ${presentation}.${design ? ` Editable design: ${design}.` : ""}` };
  });
}

/** Match the client's measured media inventory; URLs are not needed to draft. */
export function editPlanQualityAssets(
  assets: Asset[],
  stock: StockMedia[]
): Asset[] {
  return [
    ...assets,
    ...stock.map(item => ({
      id: `stock:${item.provider}:${item.id}`,
      name: item.title,
      kind: item.kind,
      status: "ready" as const,
      duration: item.duration,
      url: "",
      size: 0,
      createdAt: "",
      contentType: `${item.kind}/${item.kind === "video" ? "webm" : "jpeg"}`,
    })),
    ...editorAudioCatalog.map(item => ({
      id: `catalog:${item.id}`,
      name: item.name,
      kind: "audio" as const,
      status: "ready" as const,
      duration: item.duration,
      url: "",
      size: 0,
      createdAt: "",
      contentType: "audio/wav",
    })),
  ];
}

export function reviewEditPlanGraphics(
  project: EditProject,
  changes: EditOperation[],
  assets: Asset[],
  request: string,
  checkpoint: () => void,
  savedSources: readonly SavedGraphicSource[] = []
): AutonomousGraphicReview {
  checkpoint();
  try {
    const review = preflightAutonomousPlan(
      project,
      changes,
      assets,
      checkpoint,
      { request }
    );
    const decisions: AutonomousGraphicDecision[] = unboundGraphicDecisions(changes, savedSources);
    const roles = assignedCueLabels(changes, savedSources, request);
    const cueCopy = requestedEditorialCueCopy(request);
    const roleNames = new Set([...roles.values()].flatMap(role => cueCopy.get(role.toLowerCase()) ?? [role]).map(text => text.toLowerCase()));
    const alternateNames = new Set([...cueCopy.values()].flatMap(([, alternate]) => alternate ? [alternate.toLowerCase()] : []));
    let composed: ReturnType<typeof draftAutonomousPlan> | undefined;
    for (const change of changes) {
      const expected = roles.get(change.id);
      const actual = change.parameters?.graphic?.text?.trim().toLowerCase();
      const graphic = change.parameters?.graphic;
      if (graphic && delegatesEditChoices(request) && change.type === "graphic" &&
          change.parameters?.graphicMode !== "update" && hasCrossingPlates(graphic.native?.id) &&
          !graphic.secondaryText?.trim()) {
        decisions.push({ operationId: change.id, label: change.label, issues: [{
          reason: "text-readability",
          detail: "Both plates remain visible. Use two distinct grounded labels if useful, choose a single-field treatment or withdraw this cue. Do not invent a badge.",
        }] });
      }
      const alternateCue = actual && alternateNames.has(actual) && graphic &&
        change.parameters?.graphicMode !== "update" && !graphic.secondaryText?.trim() &&
        nativeGraphicTemplate(graphic.native?.id)?.presentation === "lower-third";
      if (actual && ((expected && roleNames.has(actual)) || alternateCue) &&
          !cueCopy.get(expected?.toLowerCase() ?? "")?.some(text => text.toLowerCase() === actual)) {
        decisions.push({ operationId: change.id, label: change.label, issues: [{
          reason: "unsupported-source-copy",
          detail: "The requested editorial label belongs to a different cue interval.",
        }] });
      }
      if (!expected || !graphic || (actual === expected.toLowerCase() && !graphic.secondaryText?.trim()) ||
          !project.transcript.length || nativeGraphicTemplate(graphic.native?.id)?.presentation !== "lower-third" ||
          /\b(?:badge|secondary|subline|second line|seconda riga|sottotitolo)\b/iu.test(request)) continue;
      composed ??= draftAutonomousPlan(project, changes, assets, checkpoint);
      const clip = composed.draft.clips.find(item => composed!.graphicOwners.get(item.id) === change.id);
      if (!clip) continue;
      const renderedCaptions = composed.draft.transcript.filter(segment =>
        segment.start < clip.start + clip.duration && segment.end > clip.start
      ).map(segment => captionTokens(segment.text));
      const fields = [graphic.text, graphic.secondaryText ?? ""].map(captionTokens)
        .filter(copy => copy && copy !== captionTokens(expected));
      if (fields.length && fields.every(copy => renderedCaptions.some(caption =>
          ` ${caption} `.includes(` ${copy} `)))) {
        decisions.push({ operationId: change.id, label: change.label, issues: [{
          reason: "repeated-source-text",
          detail: "The requested editorial cue repeats its own beat’s editable captions.",
        }] });
      }
    }
    if (!decisions.length) return review;
    const omitted = new Map(
      review.omitted.map(item => [item.operationId, item])
    );
    for (const decision of decisions) {
      const prior = omitted.get(decision.operationId);
      omitted.set(decision.operationId, {
        ...decision,
        issues: [...decision.issues, ...(prior?.issues ?? [])],
      });
    }
    return {
      ...review,
      changes: review.changes.filter(change => !omitted.has(change.id)),
      omitted: [...omitted.values()],
    };
  } catch (error) {
    // Preserve cancellation/deadline identity; never turn it into a repair request.
    checkpoint();
    if (error instanceof EditPlanValidationError) throw error;
    throw new EditPlanValidationError(
      "graphic_refinement_unsafe",
      "The composed edit cannot pass preflight."
    );
  }
}

export function allowsAutomaticGraphicPlacement(request: string): boolean {
  if (delegatesEditChoices(request)) return true;
  // A copy or style request alone does not relinquish a specific placement.
  const direction = request.replace(
    /"[^"]*"|“[^”]*”|«[^»]*»|‘[^‘\n]*?’(?![\p{L}\p{N}])|(?<![\p{L}\p{N}])'[^\n]*?'(?![\p{L}\p{N}])/gu,
    " "
  );
  const fixedPlacement =
    /\b(?:do not|don['’]t|never)\s+(?:move|reposition|relocate)\s+(?:it|(?:the|this)\s+(?:card|title|graphic|label|overlay))\b|\bnon\s+(?:spostare|riposizionare)\s+(?:il titolo|la grafica|il testo|la scheda)\b|\b(?:keep|leave)\s+(?:(?:the|this)\s+(?:card|title|graphic|label|overlay)|it)\s+(?:exactly\s+)?(?:here|there|in place|where it is)\b/iu;
  if (fixedPlacement.test(direction)) return false;
  return /\b(?:available space|clear space|where(?:ver)? (?:it fits|there is room)|spazio (?:libero|disponibile))\b/iu.test(direction) &&
    !/\b(?:top|bottom|left|right|cent(?:er|re)|angolo|destra|sinistra|centro|in alto|in basso)\b|\d\s*%/iu.test(direction);
}

function repositionGraphic(operation: EditOperation, x: number, y: number, savedConnector = false): EditOperation | undefined {
  const graphic = normalizeGraphic(operation.parameters?.graphic);
  if (!graphic || !(["text", "callout"].includes(graphic.kind) || (savedConnector && graphic.kind === "line")) ||
      operation.parameters?.graphicMode === "update" ||
      ![x, y].every(v => Number.isFinite(v) && v >= 0 && v <= 100)) return;
  const motion = graphic.motion?.map(frame => ({
    ...frame, x: frame.x + (x - graphic.x), y: frame.y + (y - graphic.y),
  }));
  if (motion?.some(frame => frame.x < 0 || frame.x > 100 || frame.y < 0 || frame.y > 100)) return;
  return { ...operation, parameters: { ...operation.parameters,
    graphic: { ...graphic, x, y, ...(motion ? { motion } : {}) } } };
}

/** A palette resemblance alone does not identify an authored native layer. */
function isSavedNativeCreate(
  operation: EditOperation | undefined,
  savedSources: readonly SavedGraphicSource[]
) {
  const parameters = operation?.parameters;
  const binding = parameters?.styleSource;
  const nativeId = parameters?.graphic?.native?.id;
  return Boolean(
    operation?.type === "graphic" && parameters?.graphicMode !== "update" &&
    nativeId && binding && !binding.palette &&
    savedSources.some(layer => layer.exampleId === binding.exampleId &&
      layer.layerId === binding.layerId && layer.nativeId === nativeId)
  );
}

const layoutIssues = new Set(["source-overlap", "competing-text"]);

/** A selected style can bind several simultaneous cards to one horizontal
 * row. Require the actual archived geometry, not a label or palette match. */
function savedCalloutRows(project: EditProject, changes: EditOperation[]) {
  const template = project.editStyleTemplate;
  if (!template) return [];
  const examples = template.examples?.length
    ? template.examples.filter(example => example.feedback !== "exclude")
    : [template];
  const rows = new Map<string, EditOperation[]>();
  const tracks = new Map<string, EditOperation[]>();
  const authored = new Set<string>();
  for (const op of changes) {
    const binding = op.parameters?.styleSource;
    const graphic = op.parameters?.graphic;
    if (op.type !== "graphic" || op.parameters?.graphicMode !== "create" ||
        !binding || binding.palette || !graphic || graphic.native ||
        !["callout", "ellipse", "line"].includes(graphic.kind)) continue;
    const layer = /^layer-(\d+)$/.exec(binding.layerId);
    const example = examples.find(item => item.id === binding.exampleId);
    const source = layer && example?.blueprint?.clips[Number(layer[1])];
    if (!source || source.hidden || source.graphic?.kind !== graphic.kind || source.graphic.native ||
        source.graphic.x !== graphic.x || source.graphic.y !== graphic.y ||
        !Number.isFinite(source.start) || !(source.duration > 0) ||
        (graphic.kind !== "ellipse" && graphic.motion?.some(pose => pose.x !== graphic.x))) continue;
    const key = JSON.stringify([binding.exampleId, source.start, source.duration,
      graphic.y, op.start, op.end, op.targetClipIds]);
    // A changed caption is expected. Layout, motion and colors must still
    // identify the original composition before moving a connector with it.
    const card = graphic.kind === "callout";
    if ((!card || source.graphic.text?.trim()) &&
        JSON.stringify(normalizeGraphic({ ...source.graphic, text: graphic.text })) ===
        JSON.stringify(normalizeGraphic(graphic))) authored.add(op.id);
    const group = card ? rows : tracks;
    const row = group.get(key) ?? [];
    row.push(op);
    group.set(key, row);
  }
  return [...rows].flatMap(([key, row]) => {
    if (row.length < 2 || new Set(row.map(op => op.parameters!.graphic!.x)).size !== row.length) return [];
    const track = tracks.get(key) ?? [];
    return [{ row, track: [...row, ...track].every(op => authored.has(op.id)) ? track : [] }];
  });
}

/** Separate the three painted bands of a saved progress display. The filled
 * marker retains its path. Only the connecting stroke and card row translate.
 * The complete proposal still has to pass the ordinary frame-by-frame review. */
function separateSavedSteps(project: EditProject, row: EditOperation[], track: EditOperation[]) {
  const marker = track.find(op => op.parameters!.graphic!.kind === "ellipse");
  const line = track.find(op => op.parameters!.graphic!.kind === "line");
  if (track.length !== 2 || !marker || !line) return;
  const dot = marker.parameters!.graphic!, rule = line.parameters!.graphic!;
  const cards = row.map(op => op.parameters!.graphic!);
  const xs = cards.map(card => card.x).sort((a, b) => a - b);
  const path = dot.motion?.map(pose => pose.x).filter((x, i, all) => x !== all[i - 1]);
  // Only an authored connector that joins the endpoints of this exact path.
  if (!path || path.length !== xs.length ||
      !(path.every((x, i) => x === xs[i]) || path.every((x, i) => x === xs[xs.length - 1 - i])) ||
      rule.x !== (xs[0] + xs[xs.length - 1]) / 2 ||
      graphicShapeDimensions(rule).width !== xs[xs.length - 1] - xs[0] ||
      [dot, rule, ...cards].some(g => g.animation !== "none" || g.rotation || g.secondaryText ||
        g.composition || g.motion?.some(p => p.y !== dot.y || p.rotation || p.scale > 1))) return;
  // Shape sizes and the one-unit gaps use canvas width. Anchors use height.
  const unit = project.aspectRatio === "9:16" ? 9 / 16 : project.aspectRatio === "16:9" ? 16 / 9 : 1;
  const inward = dot.y >= 50 ? -unit : unit;
  const stroke = Math.max(0.2, rule.strokeWidth || 0.4);
  const cardHeight = Math.max(...cards.map(g => graphicCardLayout(g.text, g.size, g.padding, g.secondaryText, g.fontId).height));
  const lineY = dot.y + inward * (graphicShapeDimensions(dot).height / 2 + 1 + stroke / 2);
  const rowY = lineY + inward * (stroke / 2 + 1 + cardHeight / 2);
  const moved = [marker, repositionGraphic(line, rule.x, lineY, true),
    ...row.map((op, i) => repositionGraphic(op, cards[i].x, rowY))];
  if (moved.every((op): op is EditOperation => !!op)) return moved;
}
const copyIssues = new Set(["repeated-source-text", "unsupported-source-copy"]);
const captionTokens = (text: string) => (text.normalize("NFKC").toLowerCase()
  .match(/[\p{L}\p{M}]+|\p{N}+(?:[.,]\p{N}+)*/gu) ?? []).join(" ");
function hasPlacementDirection(request: string) {
  const directions = request.replace(/"[^"]*"|“[^”]*”|«[^»]*»|‘[^’]*’/gu, " ");
  return /\b(?:positions?|placement|anchors?|coordinates?|align\w*|upper|lower[- ](?:left|right)|top|bottom|left|right|cent(?:er|re)|above|below|between|under|underneath|beside|corner|in place|where (?:it|they) (?:is|are)|(?:do not|don['’]t|never) (?:move|reposition|relocate)|posizion\w*|sinistra|destra|centro|angolo|sopra|sotto|tra|non spostare)\b|\d\s*%/iu.test(directions);
}

function changesLiteralCopy(request: string, previous: string | undefined, next: unknown) {
  if (!previous?.trim() || next === undefined || next === previous) return false;
  return [...request.matchAll(/"([^"]+)"|“([^”]+)”|«([^»]+)»|‘([^’]+)’|(?:^|\s)'([^'\n]+)'/gu)]
    .some(match => match.slice(1).some(literal => literal?.trim() === previous.trim()));
}

function changesBlankBadge(request: string, previous: string | undefined, next: unknown) {
  if (previous?.trim() || typeof next !== "string" || !next.trim()) return false;
  return requestedEditorialCueLabels(request).length > 0 ||
    /\b(?:badge|secondary (?:label|text|field)|second line)\s+(?:(?:text|should|must|be|stay|remain)\s+)*(?:empty|blank)\b|\b(?:no|without) (?:badge|secondary) text\b/iu.test(request);
}

export function canRepairSavedNativeTitle(
  operation: EditOperation | undefined, decision: AutonomousGraphicDecision,
  savedSources: readonly SavedGraphicSource[], request: string
) {
  if (!isSavedNativeCreate(operation, savedSources)) return false;
  if (decision.issues.every(issue => issue.reason === "text-readability")) return true;
  const graphic = normalizeGraphic(operation?.parameters?.graphic);
  const directed = requestedEditorialCueLabels(request).length > 0 ||
    (graphic && automaticGraphicIntent(request, graphic) === "requested");
  return Boolean(directed) && decision.issues.every(issue =>
    issue.reason === "text-readability" || layoutIssues.has(issue.reason) || copyIssues.has(issue.reason)
  );
}

/** Match only an explicit first/last order or a unique requested cue. Two
 * unspecified narrative roles have no automatic chronological assignment. */
function assignedCueLabels(changes: EditOperation[], savedSources: readonly SavedGraphicSource[], request: string) {
  const roles = planningCueRoles(request);
  const cues = changes.filter(op => isSavedNativeCreate(op, savedSources)).sort((a, b) => a.start - b.start);
  const result = new Map<string, string>();
  if (roles.length !== cues.length || !cues.length || cues.some((op, i) => i > 0 && op.start < cues[i - 1].end)) return result;
  if (cues.length === 1) result.set(cues[0].id, roles[0]);
  if (cues.length === 2) {
    const first = roles.filter(role => /^(?:first|initial|original|before|prim[ao])\b/iu.test(role));
    const last = roles.filter(role => /^(?:second|last|final|after|second[ao]|ultim[ao]|dopo)\b/iu.test(role));
    const opening = first.length === 1 ? first[0] : last.length === 1 ? roles.find(role => role !== last[0]) : undefined;
    if (opening && (!last.length || last.length === 1 && last[0] !== opening)) {
      result.set(cues[0].id, opening);
      result.set(cues[1].id, roles.find(role => role !== opening)!);
    }
  }
  return result;
}

/** Check the entire composed result after each change to a proposed graphic.
 * A new verified native cue may use a requested role and available space while
 * preserving its design and duration. Existing overlays keep their anchors. */
export function finalizeEditPlanGraphics(
  project: EditProject,
  changes: EditOperation[],
  assets: Asset[],
  request: string,
  checkpoint: () => void,
  savedSources: readonly SavedGraphicSource[] = [],
  // Optional Style examples can prove a particular title's identity without
  // requiring every other graphic in the composition to use that example.
  fitSources: readonly SavedGraphicSource[] = []
): { changes: EditOperation[]; qualityReview: EditPlanQualityReview } {
  const adjustedBadges = new Set<string>();
  if (nativeBadgeColorDirection(request) === "adjust") {
    const badgeCount = changes.filter(op => nativeGraphicTemplate(op.parameters?.graphic?.native?.id)?.roleBadge).length;
    changes = changes.map(operation => {
      const original = operation.parameters?.graphic;
      if (operation.type !== "graphic" || !original?.native ||
          project.clips.some(clip => clip.locked && clip.graphic && operation.targetClipIds.includes(clip.id))) return operation;
      const graphic = normalizeGraphic(original);
      if (!graphic || !addressesNativeBadge(request, graphic, badgeCount)) return operation;
      const corrected = improveNativeRoleBadgeContrast(graphic);
      if (corrected === graphic) return operation;
      adjustedBadges.add(operation.id);
      return { ...operation, parameters: { ...operation.parameters, graphic: {
        ...original, native: { ...original.native, values: corrected.native!.values },
      } } };
    });
  }
  const review = reviewEditPlanGraphics(
    project,
    changes,
    assets,
    request,
    checkpoint,
    savedSources
  );
  const rejected = new Map(
    review.omitted.map(item => [item.operationId, item])
  );
  const accepted = new Map(
    changes.filter(item => !rejected.has(item.id)).map(item => [item.id, item])
  );
  const repairedOperationIds: string[] = [];
  const delegated = allowsAutomaticGraphicPlacement(request);
  const roles = assignedCueLabels(changes, savedSources, request);
  let feedback: ReturnType<typeof editPlanGraphicFeedback> | undefined;
  const sceneFor = (id: string) => {
    feedback ??= editPlanGraphicFeedback(project, changes, assets, review, checkpoint, request, savedSources);
    return feedback.rejected.find(item => item.operationId === id);
  };
  // Commit a placement only after the whole proposed composition passes.
  // Keep the original operation order and every previously accepted edit.
  const tryPlacement = (candidates: EditOperation[]) => {
    const tentative = new Map(accepted);
    for (const op of candidates) tentative.set(op.id, op);
    // The server restores unresolved layers for its correction pass. Do not
    // place a row through a still-pending marker just because it was rejected.
    const withPeers = candidates.length > 1 && rejected.size > candidates.length;
    const attempt = changes.flatMap(op => tentative.get(op.id) ?? (withPeers ? op : []));
    try {
      const checked = reviewEditPlanGraphics(project, attempt, assets, request, checkpoint, savedSources);
      if (checked.omitted.some(item => tentative.has(item.operationId))) return false;
    } catch (error) {
      checkpoint();
      // Only a new render-safe frame failure rejects this candidate. Keep
      // source, execution and cancellation failures on their normal path.
      if (error instanceof EditPlanValidationError && error.reason === "audit_graphic_readability")
        return false;
      throw error;
    }
    for (const op of candidates) {
      accepted.set(op.id, op);
      rejected.delete(op.id);
      // An unchanged marker can now be admitted alongside its relocated peers.
      if (!changes.includes(op)) repairedOperationIds.push(op.id);
    }
    return true;
  };
  if (delegated && rejected.size > 1) {
    for (const { row, track } of savedCalloutRows(project, changes)) {
      if (!row.every(op => rejected.get(op.id)?.issues.every(issue => layoutIssues.has(issue.reason))))
        continue;
      if (track.length && !hasPlacementDirection(request) &&
          track.every(op => rejected.get(op.id)?.issues.every(issue => issue.reason === "competing-text"))) {
        const group = separateSavedSteps(project, row, track);
        if (group && tryPlacement(group)) continue;
      }
      const sourceY = row[0].parameters!.graphic!.y;
      const xs = row.map(op => op.parameters!.graphic!.x);
      const spaces = sceneFor(row[0].id)?.layoutCandidates ?? [];
      const centers = spaces.filter(r => r.x <= Math.min(...xs) && r.x + r.width >= Math.max(...xs))
        .map(r => r.y + r.height / 2);
      const closest = (a: number, b: number) => Math.abs(a - sourceY) - Math.abs(b - sourceY);
      const ys = [...new Set([...centers.sort(closest), ...[15, 30, 50, 70, 85].sort(closest)])];
      const oppositeHalf = (y: number) => Number((y - 50) * (sourceY - 50) < 0);
      ys.sort((a, b) => oppositeHalf(a) - oppositeHalf(b));
      for (const y of ys) {
        checkpoint();
        if (y === sourceY) continue;
        const moved = row.map((op, i) => repositionGraphic(op, xs[i], y));
        if (moved.every((op): op is EditOperation => !!op) && tryPlacement(moved)) break;
      }
    }
  }
  for (const operation of changes) {
    const decision = rejected.get(operation.id);
    const graphic = normalizeGraphic(operation.parameters?.graphic);
    if (
      !decision ||
      operation.parameters?.graphicMode === "update" ||
      project.clips.some(clip => clip.locked && operation.targetClipIds.includes(clip.id)) ||
      !graphic ||
      !["text", "callout"].includes(graphic.kind)
    )
      continue;
    const verified = canRepairSavedNativeTitle(operation, decision, savedSources, request) ||
      (request === "" && isSavedNativeCreate(operation, fitSources) &&
        decision.issues.every(issue => issue.reason === "text-readability" || layoutIssues.has(issue.reason)));
    const role = verified ? roles.get(operation.id) : undefined;
    const directed = requestedEditorialCueLabels(request).length > 0 || automaticGraphicIntent(request, graphic) === "requested";
    const canMove = delegated || (verified && directed && !hasPlacementDirection(request));
    if (!canMove && !verified) continue;
    if (decision.issues.some(issue => !layoutIssues.has(issue.reason) &&
        !(role && copyIssues.has(issue.reason)) &&
        !(issue.reason === "text-readability" && graphic.native &&
          (verified || automaticGraphicIntent(request, graphic) === "requested")))) continue;
    let source = operation;
    let revised = graphic;
    const wording = captionTokens(graphic.text);
    const repeatsOcr = role && wording && sceneFor(operation.id)?.scene.some(scene =>
      scene.visibleSourceText.some(line => ` ${captionTokens(line.text)} `.includes(` ${wording} `))
    );
    if (role && (repeatsOcr || decision.issues.some(issue => copyIssues.has(issue.reason)))) {
      const optionalBadge = nativeGraphicTemplate(graphic.native?.id)?.presentation === "lower-third" &&
        !/\b(?:badge|secondary|subline|second line|seconda riga|sottotitolo)\b/iu.test(request);
      revised = normalizeGraphic({ ...graphic, text: role, ...(optionalBadge ? { secondaryText: "" } : {}) })!;
      source = { ...operation, parameters: { ...operation.parameters, graphic: revised } };
    }
    if (revised.native && nativeGraphicTextProblems(revised, project.aspectRatio).length) {
      if (!allowsNativeTitleFit(request, true)) continue;
      const fitted = fitNativeGraphicText(revised, project.aspectRatio, checkpoint);
      if (!fitted) continue;
      source = { ...operation, parameters: { ...operation.parameters, graphic: fitted } };
    }
    const positions = source !== operation ? [{ x: graphic.x, y: graphic.y }] : [];
    if (canMove) {
      const spaces = sceneFor(operation.id)?.layoutCandidates ?? [];
      positions.push(...spaces.map(r => ({ x: r.x + r.width / 2, y: r.y + r.height / 2 })));
      const grid = [...new Set([graphic.x, 25, 50, 75])].flatMap(x =>
        [...new Set([graphic.y, 15, 30, 50, 70, 85])].map(y => ({ x, y }))
      );
      positions.push(...grid.sort((a, b) =>
        Math.hypot(a.x - graphic.x, a.y - graphic.y) - Math.hypot(b.x - graphic.x, b.y - graphic.y)
      ));
    }
    for (const position of positions) {
      checkpoint();
      const sameAnchor = position.x === graphic.x && position.y === graphic.y;
      const candidate = sameAnchor ? source : repositionGraphic(source, position.x, position.y);
      if (!candidate || candidate === operation) continue;
      if (tryPlacement([candidate])) break;
    }
    // An editable plate can be slightly too wide for every clear lane on a
    // new canvas. Only after trying its authored scale, allow an unprompted
    // Style build to fit a new lower third. Check the original lettering,
    // full entrance/exit, speech, protected picture and accepted peer edits.
    if (rejected.has(operation.id) && request === "" && !savedSources.length &&
        isSavedNativeCreate(operation, fitSources) && source === operation &&
        graphic.native && nativeGraphicTemplate(graphic.native.id)?.presentation === "lower-third" &&
        !graphic.rotation && !graphic.motion?.length && !graphic.composition &&
        !project.editStyleTemplate?.examples?.some(example => example.feedbackNotes?.trim()) &&
        decision.issues.every(issue => layoutIssues.has(issue.reason))) {
      for (const ratio of [15 / 16, 7 / 8]) {
        const scaled = { ...graphic, size: Number((graphic.size * ratio).toFixed(3)) };
        if (nativeGraphicTextProblems(scaled, project.aspectRatio).length) break;
        const resize = { ...operation, parameters: { ...operation.parameters, graphic: scaled } };
        for (const { x, y } of [{ x: graphic.x, y: graphic.y }, ...positions]) {
          checkpoint();
          const candidate = repositionGraphic(resize, x, y);
          if (candidate && tryPlacement([candidate])) break;
        }
        if (!rejected.has(operation.id)) break;
      }
    }
    if (rejected.has(operation.id) && delegatesEditChoices(request) &&
        !savedSources.length && !graphic.native &&
        decision.issues.every(issue => layoutIssues.has(issue.reason))) {
      const current = changes.flatMap(op =>
        op === operation ? [operation] : accepted.has(op.id) ? [accepted.get(op.id)!] : []
      );
      const { draft } = draftAutonomousPlan(project, current, assets, checkpoint);
      for (const candidate of automaticCardFits(project, draft, assets, changes, operation, checkpoint)) {
        checkpoint();
        if (tryPlacement([candidate])) break;
      }
    }
  }
  let result = changes.flatMap(item =>
    accepted.has(item.id) ? [accepted.get(item.id)!] : []
  );
  // An authored layout can accept both choices yet shrink one below the
  // source lettering size. Only a modifier from this very cue's timing clause
  // can replace its role. Leave a safe original intact if its alternative
  // collides, repeats source text, or would put the same label on two beats.
  const cueCopy = requestedEditorialCueCopy(request);
  for (const [id, role] of roles) {
    const operation = result.find(op => op.id === id);
    const graphic = normalizeGraphic(operation?.parameters?.graphic);
    const alternate = cueCopy.get(role.toLowerCase())?.[1];
    if (!operation || !graphic || !alternate || graphic.text.toLowerCase() !== role.toLowerCase() ||
        graphic.secondaryText?.trim() || nativeGraphicTemplate(graphic.native?.id)?.presentation !== "lower-third" ||
        result.some(op => op.id !== id && op.parameters?.graphic?.text?.toLowerCase() === alternate.toLowerCase())) continue;
    const previousFit = nativePrimaryCopyFit(graphic, graphic.text);
    if (previousFit === undefined || previousFit >= 1 || nativePrimaryCopyFit(graphic, alternate) !== 1) continue;
    const tentative = result.map(op => op.id === id ? { ...op, parameters: { ...op.parameters,
      graphic: { ...op.parameters!.graphic!, text: alternate } } } : op);
    if (!reviewEditPlanGraphics(project, tentative, assets, request, checkpoint, savedSources).omitted.length) {
      result = tentative;
      repairedOperationIds.push(id);
    }
  }
  const finalReview = reviewEditPlanGraphics(
    project,
    result,
    assets,
    request,
    checkpoint,
    savedSources
  );
  if (finalReview.omitted.length)
    throw new EditPlanValidationError(
      "graphic_refinement_unsafe",
      "The final composed graphics changed after validation."
    );
  return {
    changes: result,
    qualityReview: {
      repairedOperationIds: [...new Set([...repairedOperationIds, ...result.filter(op => adjustedBadges.has(op.id)).map(op => op.id)])],
      withdrawn: [...rejected.values()],
    },
  };
}

function graphicCorrectionInput(operation: EditOperation | undefined) {
  const { styleSource: source, ...parameters } = operation?.parameters ?? {};
  if (!operation || !source) return operation;
  // The compiler verifies these selectors against the saved examples again.
  // Its internal styleSource receipt is not a valid edit instruction.
  return {
    ...operation,
    parameters: {
      ...parameters,
      ...(source.palette
        ? { styleInspiration: { ...source } }
        : { templateExampleId: source.exampleId, templateClipId: source.layerId }),
    },
  };
}

function cueSceneEvidence(project: EditProject, assets: Asset[], automatic: boolean, operation?: EditOperation) {
  if (!operation) return [];
  return effectiveTimelineClips(project).flatMap(clip => {
    if (!clip.assetId || clip.hidden || clip.graphic || clip.transitionHandle ||
        clip.track === "captions" || clip.track === "audio") return [];
    const start = Math.max(clip.start, operation.start);
    const end = Math.min(clip.start + clip.duration, operation.end);
    const speed = clip.speed ?? 1;
    if (end <= start || !(speed > 0)) return [];
    const sourceStart = clip.inPoint + (start - clip.start) * speed;
    const sourceEnd = Math.min(clip.outPoint, clip.inPoint + (end - clip.start) * speed);
    const { observedText } = normalizeSourceVisualEvidence(
      project.sourceReviews?.find(item => item.assetId === clip.assetId)?.visualProtection,
      assets.find(asset => asset.id === clip.assetId)?.duration
    );
    const source = project.sourceSpeech?.find(item => item.assetId === clip.assetId);
    const guardWords = automatic && automaticCueSource(source);
    const provisional = automatic ? provisionalSpeechWords(project, clip, source, assets) : undefined;
    const timedSpeech = clip.muted || (clip.volume ?? 1) <= 0 ? [] : source?.segments ?? [];
    const spoken = timedSpeech.flatMap(segment => {
      if (segment.start >= sourceEnd || segment.end <= sourceStart) return [];
      const words = normalizeTranscriptWords(segment.text, segment.words);
      if (!words) return segment.start >= sourceStart && segment.end <= sourceEnd
        ? [{ start: segment.start, end: segment.end, text: segment.text }] : [];
      const audible = words.filter(word => word.start < sourceEnd && word.end > sourceStart &&
        word.start >= clip.inPoint && word.end <= clip.outPoint);
      const runs = reliableWordRuns(audible, guardWords, provisional);
      return runs.map(run => ({ start: run[0].start, end: run.at(-1)!.end, text: run.map(w => w.text).join(" ") }));
    });
    return [{ assetId: clip.assetId, timeline: { start, end }, source: { start: sourceStart, end: sourceEnd },
      visibleSourceText: observedText.filter(item => item.start < sourceEnd && item.end > sourceStart)
        .map(({ start, end, text }) => ({ start, end, text })),
      spokenSourcePhrases: spoken }];
  });
}

/** Source rectangles are normalized; these measured samples are in canvas %.
 * They help composition but never replace the guard's complete frame sampling. */
export function editPlanGraphicFeedback(
  project: EditProject,
  changes: EditOperation[],
  assets: Asset[],
  review: AutonomousGraphicReview,
  checkpoint: () => void,
  request = "",
  savedSources: readonly SavedGraphicSource[] = []
) {
  const { draft } = draftAutonomousPlan(project, changes, assets, checkpoint);
  const protectedRegions = projectedSourceRegions(draft, assets, checkpoint);
  const roles = assignedCueLabels(changes, savedSources, request);
  const automatic = delegatesEditChoices(request);
  const captions = automatic ? cueTranscript(draft) : draft.transcript;
  return {
    rejected: review.omitted.map(decision => {
      const operation = changes.find(item => item.id === decision.operationId);
      return {
        ...decision,
        scene: cueSceneEvidence(draft, assets, automatic, operation),
        requestedBeatLabel: roles.get(decision.operationId),
        editableCaptions: operation ? captions.filter(segment => segment.start < operation.end && segment.end > operation.start)
          .map(({ start, end, text }) => ({ start, end, text })) : [],
        operation: graphicCorrectionInput(operation),
        layoutCandidates: (() => {
          if (
            decision.issues.some(
              issue => issue.reason === "unknown-source-layout"
            )
          )
            return [];
          if (!operation) return [];
          const regions = protectedRegions.filter(
            region => region.start < operation.end && region.end > operation.start
          );
          if (
            regions.some(region =>
              region.samples.some(sample => !sample.canvasPercent)
            )
          )
            return [];
          return graphicLayoutSpace(
            regions.flatMap(region =>
              region.samples.flatMap(sample =>
                sample.canvasPercent ? [sample.canvasPercent] : []
              )
            )
          );
        })(),
      };
    }),
    immutableChanges: changes.filter(
      operation =>
        !review.omitted.some(item => item.operationId === operation.id)
    ),
    geometry: {
      aspectRatio: draft.aspectRatio,
      frameRate: draft.frameRate ?? 30,
      captionStyle: draft.captionStyle,
      captionAppearance: draft.captionAppearance,
      sourceSizes: assets
        .filter(asset => asset.width && asset.height)
        .map(({ id, width, height }) => ({ assetId: id, width, height })),
      composedClips: draft.clips,
      protectedRegions,
      sampleNote:
        "Illustrative boundary/midpoint samples only. layoutCandidates are unobstructed rectangles across those samples with a 2% clearance, not guaranteed safe positions. Use them to fit the entire painted composition, not only its center; choose a common area across comparison beats. A lower-third is not automatically clear. Final validation checks every rendered frame and animation states; do not infer safety between these samples.",
    },
  };
}

const record = (value: unknown): Record<string, unknown> | undefined =>
  value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : undefined;
const invalid = () =>
  new EditPlanValidationError(
    "graphic_refinement_invalid",
    "The graphic correction response is incomplete or ambiguous."
  );
const scopeError = () =>
  new EditPlanValidationError(
    "graphic_refinement_scope",
    "A graphic correction exceeds its original edit scope."
  );
// A rejected overlay must not be "repaired" by hiding or reframing its source.
// Geometry, fit, opacity and transition controls need their own editorial
// decision. Only a subtle grade is available as a graphic-to-style fallback.
const refinementColorBounds = {
  exposure: [-0.5, 0.5],
  temperature: [-0.15, 0.15],
  tint: [-0.15, 0.15],
  highlights: [-0.15, 0.15],
  shadows: [-0.15, 0.15],
  whites: [-0.15, 0.15],
  blacks: [-0.15, 0.15],
  brightness: [-0.1, 0.1],
  contrast: [0.85, 1.15],
  saturation: [0.85, 1.15],
} satisfies Record<string, readonly [number, number]>;

function assertRefinementParameters(type: unknown, value: unknown, compiled = false) {
  const parameters = record(value);
  if (!parameters || !Object.keys(parameters).length) throw scopeError();
  for (const [key, control] of Object.entries(parameters)) {
    if (type === "graphic") {
      const provenance = compiled ? ["styleSource"] : ["templateExampleId", "templateClipId", "styleInspiration"];
      if (!["graphic", "graphicMode", ...provenance].includes(key)) throw scopeError();
    } else if (type === "style") {
      const bounds = Object.hasOwn(refinementColorBounds, key)
        ? refinementColorBounds[key as keyof typeof refinementColorBounds]
        : undefined;
      if (
        !bounds ||
        typeof control !== "number" ||
        !Number.isFinite(control) ||
        control < bounds[0] ||
        control > bounds[1]
      )
        throw scopeError();
    } else throw scopeError();
  }
}

/** Repairs can replace only rejected graphics. No general replanning, new
 * spending, speech changes, new targets or silent omission of valid operations. */
export function mergeGraphicRefinement(
  original: EditOperation[],
  rejected: AutonomousGraphicDecision[],
  response: unknown,
  compile: (raw: unknown) => EditOperation[],
  request = "",
  savedSources: readonly SavedGraphicSource[] = [],
  graphicOnly = false
): {
  changes: EditOperation[];
  summary: string;
  qualityReview: EditPlanQualityReview;
} {
  const output = record(response);
  if (
    !output ||
    typeof output.summary !== "string" ||
    !output.summary.trim() ||
    !Array.isArray(output.corrections) ||
    output.corrections.length !== rejected.length ||
    Object.keys(output).some(
      key => !["summary", "corrections", "editorialNotes"].includes(key)
    )
  )
    throw invalid();
  const replacements = new Map<string, EditOperation | null>();
  const withdrawn: AutonomousGraphicDecision[] = [];
  for (const raw of output.corrections) {
    const row = record(raw);
    const id = row?.operationId;
    const decision = rejected.find(item => item.operationId === id);
    const prior = original.find(item => item.id === id);
    if (
      !row ||
      typeof id !== "string" ||
      !decision ||
      !prior ||
      replacements.has(id) ||
      Object.keys(row).some(
        key => !["operationId", "operation", "placement", "nativeTitle", "withdraw"].includes(key)
      )
    )
      throw invalid();
    if (row.nativeTitle !== undefined) {
      const title = record(row.nativeTitle);
      const graphic = normalizeGraphic(prior.parameters?.graphic);
      const controls = nativeGraphicTemplate(graphic?.native?.id)?.controls;
      if (
        Object.keys(row).length !== 2 ||
        !title ||
        !graphic?.native ||
        !controls?.some(
          (control) => control.type === "text" && (control.textSlot ?? 0) === 0
        ) ||
        (title.secondaryText &&
          !controls.some(
            (control) => control.type === "text" && control.textSlot === 1
          )) ||
        !decision.issues.some(
          (issue) =>
            issue.reason === "text-readability" ||
            copyIssues.has(issue.reason)
        ) ||
        Object.keys(title).some(
          (key) => !["text", "secondaryText", "size", "placement"].includes(key)
        ) ||
        typeof title.text !== "string" ||
        !title.text.trim() ||
        title.text.length > 500 ||
        (title.secondaryText !== undefined &&
          (typeof title.secondaryText !== "string" ||
            title.secondaryText.length > 500)) ||
        (title.size !== undefined &&
          (typeof title.size !== "number" ||
            !Number.isFinite(title.size) ||
            title.size < 2 ||
            title.size > 16))
      )
        throw invalid();
      if (title.size !== undefined && title.size !== graphic.size && !allowsNativeTitleFit(request, true)) throw scopeError();
      if (changesLiteralCopy(request, graphic.text, title.text) ||
          changesLiteralCopy(request, graphic.secondaryText, title.secondaryText) ||
          changesBlankBadge(request, graphic.secondaryText, title.secondaryText)) throw scopeError();
      const { placement, ...copy } = title;
      const updated = normalizeGraphic({ ...graphic, ...copy });
      if (!updated) throw invalid();
      const correction = { ...prior, parameters: { ...prior.parameters, graphic: updated } };
      if (placement === undefined) replacements.set(id, correction);
      else {
        const point = record(placement);
        if (!point || Object.keys(point).some(key => key !== "x" && key !== "y") ||
            typeof point.x !== "number" || typeof point.y !== "number" ||
            !prior.parameters?.styleSource || hasPlacementDirection(request)) throw scopeError();
        const moved = repositionGraphic(correction, point.x, point.y);
        if (!moved) throw scopeError();
        replacements.set(id, moved);
      }
      continue;
    }
    if (row.placement !== undefined) {
      const p = record(row.placement);
      if (row.operation !== undefined || row.withdraw !== undefined || !p ||
          Object.keys(p).some(k => k !== "x" && k !== "y") ||
          typeof p.x !== "number" || typeof p.y !== "number") throw invalid();
      const moved = repositionGraphic(prior, p.x, p.y);
      if (!moved || (prior.parameters?.styleSource && hasPlacementDirection(request))) throw scopeError();
      replacements.set(id, moved);
      continue;
    }
    const withdrawal = record(row.withdraw);
    if (withdrawal) {
      if (
        row.operation !== undefined ||
        Object.keys(withdrawal).some(key => key !== "reason")
      )
        throw invalid();
      const issue = decision.issues.find(
        item => item.reason === withdrawal.reason
      );
      if (!issue) throw invalid();
      withdrawn.push({ ...decision, issues: [issue] });
      replacements.set(id, null);
      continue;
    }
    const operation = record(row.operation);
    if (
      !operation ||
      row.withdraw !== undefined ||
      (graphicOnly && operation.type !== "graphic") ||
      !["graphic", "style"].includes(String(operation.type))
    )
      throw scopeError();
    if (operation.type !== "graphic" && (decision.issues.some(issue => issue.reason === "unverified-style-source") ||
        isSavedNativeCreate(prior, savedSources) && requestedEditorialCueLabels(request).length)) {
      withdrawn.push(decision);
      replacements.set(id, null);
      continue;
    }
    const params = record(operation.parameters);
    const priorNative = prior.parameters?.graphic?.native?.id;
    if (operation.type === "graphic" && priorNative && params?.presetId === priorNative) {
      const controls = { ...params };
      delete controls.presetId;
      assertRefinementParameters(operation.type, controls);
    } else assertRefinementParameters(operation.type, operation.parameters);
    // The correction receives canonical clip IDs from the compiled draft.
    // Check its stated scope before a new graphic can infer a picture anchor.
    if (
      operation.targetClipIds != null &&
      (!Array.isArray(operation.targetClipIds) ||
        operation.targetClipIds.some(id => !prior.targetClipIds.includes(id)))
    )
      throw scopeError();
    const compiled = compile([operation]);
    if (compiled.length !== 1) throw invalid();
    const replacement = compiled[0];
    if (priorNative && replacement.type === "graphic" && replacement.parameters?.graphic?.native?.id !== priorNative)
      throw scopeError();
    if (replacement.type !== operation.type) throw scopeError();
    if (isSavedNativeCreate(prior, savedSources) && replacement.type === "graphic") {
      const old = normalizeGraphic(prior.parameters?.graphic);
      const next = normalizeGraphic(replacement.parameters?.graphic);
      const binding = prior.parameters?.styleSource;
      if (!old || !next || !binding || binding.exampleId !== replacement.parameters?.styleSource?.exampleId ||
          binding.layerId !== replacement.parameters.styleSource.layerId ||
          changesLiteralCopy(request, old.text, next.text) ||
          changesLiteralCopy(request, old.secondaryText, next.secondaryText) ||
          changesBlankBadge(request, old.secondaryText, next.secondaryText) ||
          (next.size !== old.size && !allowsNativeTitleFit(request, true))) throw scopeError();
      const moved = next.x !== old.x || next.y !== old.y;
      if (moved && hasPlacementDirection(request)) throw scopeError();
      const basis = moved ? repositionGraphic(prior, next.x, next.y)?.parameters?.graphic : old;
      // Recompiling the same native ID must not replace the authored tint, timing,
      // badge or animation with defaults. Only the correction controls may differ.
      if (!basis || JSON.stringify(normalizeGraphic({ ...basis, text: next.text,
          secondaryText: next.secondaryText, size: next.size })) !== JSON.stringify(next)) throw scopeError();
    }
    // Reject unsafe controls; never rely on normalization silently dropping or
    // clamping them, or allow compilation to add a new control after this check.
    assertRefinementParameters(replacement.type, replacement.parameters, true);
    if (
      replacement.start < prior.start - 0.001 ||
      replacement.end > prior.end + 0.001 ||
      replacement.targetClipIds.some(
        target => !prior.targetClipIds.includes(target)
      ) ||
      (prior.parameters?.graphicMode === "update" &&
        (replacement.type !== "graphic" ||
          replacement.parameters?.graphicMode !== "update" ||
          JSON.stringify(replacement.targetClipIds) !==
            JSON.stringify(prior.targetClipIds))) ||
      (prior.parameters?.graphicMode !== "update" &&
        replacement.parameters?.graphicMode === "update")
    )
      throw scopeError();
    // Keeping the original object is insufficient if a replacement overwrites
    // the same accepted control later in execution. Additive visual treatment
    // may use other controls, but cannot undo a validated grade or framing.
    if (
      replacement.type === "style" &&
      original.some(
        accepted =>
          !rejected.some(item => item.operationId === accepted.id) &&
          accepted.type === "style" &&
          accepted.start < replacement.end &&
          accepted.end > replacement.start &&
          accepted.targetClipIds.some(target =>
            replacement.targetClipIds.includes(target)
          ) &&
          Object.keys(replacement.parameters ?? {}).some(
            key => key in (accepted.parameters ?? {})
          )
      )
    )
      throw scopeError();
    replacements.set(id, { ...replacement, id });
  }
  return {
    changes: original.flatMap(operation =>
      replacements.has(operation.id)
        ? replacements.get(operation.id)
          ? [replacements.get(operation.id)!]
          : []
        : [operation]
    ),
    summary: output.summary.trim(),
    qualityReview: {
      repairedOperationIds: [...replacements]
        .filter(([, operation]) => operation)
        .map(([id]) => id),
      withdrawn,
    },
  };
}

export const EDIT_PLAN_GRAPHIC_REFINEMENT_DIRECTION = `The draft has failed the editor's deterministic graphic preflight. Make one bounded correction, not a new plan. Return JSON only {"summary":"accurate final proposal summary", "editorialNotes":[], "corrections":[{"operationId":"exact rejected ID","operation":{...complete replacement operation...}} OR {"operationId":"exact rejected ID","withdraw":{"reason":"one of this ID's exact reported reason codes"}}]}. Account for every rejected ID exactly once. Immutable changes and the prepared captions must remain unchanged; do not return them or add new operations. Prefer a useful source-supported graphic repair; a subtle color-only style treatment may replace it on the same targets and within the original interval. If the source already communicates the point, or no useful safe treatment fits, explicitly withdraw that rejected graphic with its actual reported reason. Do not force a graphic quota or claim withdrawn work was applied. Replacements may only be graphic or style, within the original interval and target IDs. Never create media, sounds, captions, speech, structural edits, new targets, or spending. Keep graphicMode=create unless repairing an existing update. For graphic parameters use graphic, graphicMode and, when binding a selected saved layer, templateExampleId with templateClipId, or a verified styleInspiration palette from the supplied savedGraphicSources. Resolve unverified-style-source by selecting an appropriate real layer, visibly adapting verified source colors, or withdrawing that graphic using its reason. A placement-only change or an unrelated grade cannot satisfy a missing design source. For other controls, style accepts only finite color controls within these inclusive bounds: ${JSON.stringify(refinementColorBounds)}. Never use visual, fit, position, scale, rotation, crop, masks, keyframes, opacity, fades or transitions as a graphic replacement. Rejecting a graphic never authorizes hiding or removing its source. Do not overwrite any immutable style control on an overlapping target and interval; add a different supported control instead. Use exact human-supplied copy when the graphicRequest explicitly supplies it (including an exact social handle); otherwise use exact contiguous source speech/OCR phrases overlapping the graphic interval. Never replace the requested handle with a template placeholder, paraphrase a medical claim or invent text. Preserve a requested native template and its editable controls when repairing placement; changing its identity or copy is not a placement repair. Place the actual painted shape clear of all protected regions and concurrent text across its full motion, preserve readability time, and respect source aspect/fit/crop/transform. Source evidence, source coordinates and timeline clocks in the request remain authoritative. A generated command's general instruction to use graphics is not permission to cover source content. When editorialCoverage identifies a content objective for a rejected operationId, prefer a useful source-supported graphic repair that still serves that objective within the existing scope. A color fallback or withdrawal leaves that content objective unresolved; do not describe it as fulfilled or add unrelated operations to compensate. Summary must describe the final proposal, including important deliberate withdrawals, and never claim execution.`;
