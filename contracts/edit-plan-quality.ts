import { unboundGraphicDecisions, type SavedGraphicSource } from "./saved-graphic-sources";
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
import { graphicLayoutSpace } from "./graphic-layout-space";
import { allowsNativeTitleFit, fitNativeGraphicText, nativeGraphicTemplate, nativeGraphicTextProblems } from "./native-graphics";
import { automaticGraphicIntent } from "./automatic-graphic-protection";
import { addressesNativeBadge, improveNativeRoleBadgeContrast, nativeBadgeColorDirection } from "./graphic-readability";

export interface EditPlanQualityReview {
  repairedOperationIds: string[];
  withdrawn: AutonomousGraphicDecision[];
  omittedSounds?: AutonomousGraphicReview["omittedSounds"];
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
    const decisions = unboundGraphicDecisions(changes, savedSources);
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
  if (!request.trim()) return true;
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

function repositionGraphic(operation: EditOperation, x: number, y: number): EditOperation | undefined {
  const graphic = normalizeGraphic(operation.parameters?.graphic);
  if (!graphic || !["text", "callout"].includes(graphic.kind) ||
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
export function canFitSavedNativeTitle(
  operation: EditOperation | undefined,
  decision: AutonomousGraphicDecision,
  savedSources: readonly SavedGraphicSource[]
) {
  const parameters = operation?.parameters;
  const binding = parameters?.styleSource;
  const nativeId = parameters?.graphic?.native?.id;
  return Boolean(
    operation?.type === "graphic" && parameters?.graphicMode !== "update" &&
    nativeId && binding && !binding.palette &&
    decision.issues.every(issue => issue.reason === "text-readability") &&
    savedSources.some(layer => layer.exampleId === binding.exampleId &&
      layer.layerId === binding.layerId && layer.nativeId === nativeId)
  );
}

/** Only unanchored text cards with delegated placement may move.
 * Every candidate uses the full renderer-aware source and motion checks. Text,
 * duration, source timing and every unrelated operation stay untouched. A
 * requested native card may grow to its minimum legible size when permitted. */
export function finalizeEditPlanGraphics(
  project: EditProject,
  changes: EditOperation[],
  assets: Asset[],
  request: string,
  checkpoint: () => void,
  savedSources: readonly SavedGraphicSource[] = []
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
  const canMove = allowsAutomaticGraphicPlacement(request);
  for (const operation of changes) {
    const decision = rejected.get(operation.id);
    const graphic = normalizeGraphic(operation.parameters?.graphic);
    if (
      !decision ||
      operation.parameters?.graphicMode === "update" ||
      !graphic ||
      !["text", "callout"].includes(graphic.kind)
    )
      continue;
    const fitAtAnchor = canFitSavedNativeTitle(operation, decision, savedSources);
    if (!canMove && !fitAtAnchor) continue;
    if (decision.issues.some(issue => !["source-overlap", "competing-text"].includes(issue.reason) &&
        !(issue.reason === "text-readability" && graphic.native &&
          (fitAtAnchor || automaticGraphicIntent(request, graphic) === "requested")))) continue;
    let source = operation;
    if (graphic.native && decision.issues.some(issue => issue.reason === "text-readability") &&
        nativeGraphicTextProblems(graphic, project.aspectRatio).length) {
      if (!allowsNativeTitleFit(request, true)) continue;
      const fitted = fitNativeGraphicText(graphic, project.aspectRatio, checkpoint);
      if (!fitted) continue;
      source = { ...operation, parameters: { ...operation.parameters, graphic: fitted } };
    }
    const positions = fitAtAnchor && source !== operation ? [{ x: graphic.x, y: graphic.y }] : [];
    if (canMove) {
      const spaces = editPlanGraphicFeedback(project, changes, assets, { ...review, omitted: [decision] }, checkpoint).rejected[0].layoutCandidates;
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
      const attempt = changes.flatMap(item =>
        item.id === operation.id
          ? [candidate]
          : accepted.has(item.id)
            ? [accepted.get(item.id)!]
            : []
      );
      let checked: AutonomousGraphicReview;
      try {
        checked = reviewEditPlanGraphics(
          project,
          attempt,
          assets,
          request,
          checkpoint,
          savedSources
        );
      } catch (error) {
        checkpoint();
        // A new placement can fail the render-safe frame check. Only that
        // candidate is rejected; source, execution and cancellation failures
        // keep their normal failure path.
        if (
          error instanceof EditPlanValidationError &&
          error.reason === "audit_graphic_readability"
        )
          continue;
        throw error;
      }
      if (checked.omitted.length) continue;
      accepted.set(operation.id, candidate);
      rejected.delete(operation.id);
      repairedOperationIds.push(operation.id);
      break;
    }
  }
  const result = changes.flatMap(item =>
    accepted.has(item.id) ? [accepted.get(item.id)!] : []
  );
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
  const source = operation?.parameters?.styleSource;
  if (!operation || !source) return operation;
  const { styleSource: _verified, ...parameters } = operation.parameters!;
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

/** Source rectangles are normalized; these measured samples are in canvas %.
 * They help composition but never replace the guard's complete frame sampling. */
export function editPlanGraphicFeedback(
  project: EditProject,
  changes: EditOperation[],
  assets: Asset[],
  review: AutonomousGraphicReview,
  checkpoint: () => void
) {
  const { draft } = draftAutonomousPlan(project, changes, assets, checkpoint);
  const protectedRegions = projectedSourceRegions(draft, assets, checkpoint);
  return {
    rejected: review.omitted.map(decision => ({
      ...decision,
      operation: graphicCorrectionInput(changes.find(
        operation => operation.id === decision.operationId
      )),
      layoutCandidates: (() => {
        if (
          decision.issues.some(
            issue => issue.reason === "unknown-source-layout"
          )
        )
          return [];
        const operation = changes.find(
          item => item.id === decision.operationId
        );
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
    })),
    immutableChanges: changes.filter(
      operation =>
        !review.omitted.some(item => item.operationId === operation.id)
    ),
    geometry: {
      aspectRatio: draft.aspectRatio,
      frameRate: draft.frameRate ?? 30,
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
  compile: (raw: unknown) => EditOperation[]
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
            issue.reason === "unsupported-source-copy"
        ) ||
        Object.keys(title).some(
          (key) => !["text", "secondaryText", "size"].includes(key)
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
      // Copy and scale are the only editable fields here. The full composition
      // passes the same source-copy, native readability and overlap preflight.
      const updated = normalizeGraphic({ ...graphic, ...title });
      if (!updated) throw invalid();
      replacements.set(id, {
        ...prior,
        parameters: { ...prior.parameters, graphic: updated }
      });
      continue;
    }
    if (row.placement !== undefined) {
      const p = record(row.placement);
      if (row.operation !== undefined || row.withdraw !== undefined || !p ||
          Object.keys(p).some(k => k !== "x" && k !== "y") ||
          typeof p.x !== "number" || typeof p.y !== "number") throw invalid();
      const moved = repositionGraphic(prior, p.x, p.y);
      if (!moved) throw scopeError();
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
      !["graphic", "style"].includes(String(operation.type))
    )
      throw scopeError();
    if (operation.type !== "graphic" && decision.issues.some(issue => issue.reason === "unverified-style-source")) {
      withdrawn.push({...decision, issues: decision.issues.filter(issue => issue.reason === "unverified-style-source")});
      replacements.set(id, null);
      continue;
    }
    const params = record(operation.parameters);
    const priorNative = prior.parameters?.graphic?.native?.id;
    if (operation.type === "graphic" && priorNative && params?.presetId === priorNative) {
      const { presetId: _id, ...controls } = params;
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
