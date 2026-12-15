import type { Asset, EditOperation, EditProject } from "./workspace";
import type { EditPlanningContext } from "./edit-planning-context";
import { normalizeGraphic } from "./motion-graphics";
import { isMeasuredSourceSilence } from "./analyzer-speech";
import type { SourceEvidence } from "./edit-decision-evidence";

const sourceFacts = ["original", "stills", "review", "dialogue", "silence"] as const;
export type EditorialSourceFact = typeof sourceFacts[number];

export type EditorialCoverageIssue =
  | "missing-decision"
  | "missing-evidence"
  | "invalid-evidence"
  | "missing-reason"
  | "unresolved-source"
  | "missing-operation"
  | "cosmetic-only"
  | "unrelated-operation"
  | "unchanged-operation";

export interface EditorialSceneDecision {
  sceneId: string;
  start: number;
  end: number;
  purpose: string;
  decision: "preserve" | "improve" | "blocked" | "unreviewed";
  reason: string;
  speechIds: string[];
  observationIndexes: number[];
  operationIds: string[];
  /** Receipt only. The client withheld automatic text on this source interval. */
  captionHold?: "layout" | "omitted";
  /** Receipt only, recorded before editing. Never usable as a decision citation. */
  sourceFacts?: EditorialSourceFact[];
  retainedOperations?: Array<{ id: string; label: string }>;
  issues: EditorialCoverageIssue[];
}

/** A source-linked planning/accounting check, not a measured quality score. */
export interface EditorialCoverageReview {
  version: 1;
  status: "accounted" | "partial";
  scenes: EditorialSceneDecision[];
}

export interface PreservedSourceScene {
  start: number;
  end: number;
  assetId: string;
  sourceStart: number;
  sourceEnd: number;
}

/** Match a preserve decision to its original source clock before ripple or trim.
 * A multi-source scene does not identify which layer supplies its meaning. */
export function preservedSourceScenes(
  coverage: EditorialCoverageReview | undefined,
  context: Pick<EditPlanningContext, "scenes">,
  changes: EditOperation[]
): PreservedSourceScene[] {
  if (!coverage || !changes.some(op => ["trim", "silence", "delete", "pacing"].includes(op.type)))
    return [];
  const decisions = new Map(coverage.scenes.map(row => [row.sceneId, row]));
  return context.scenes.flatMap(scene => {
    const decision = decisions.get(scene.id);
    if (
      scene.sources.length !== 1 || decision?.decision !== "preserve" ||
      decision.start !== scene.start || decision.end !== scene.end ||
      !decision.purpose || !decision.reason || decision.issues.length
    ) return [];
    const hasEvidence = decision.speechIds.some(id => scene.speechIds.includes(id)) ||
      decision.observationIndexes.some(index => scene.observations[index]);
    if (!hasEvidence) return [];
    const { assetId, sourceStart, sourceEnd } = scene.sources[0];
    return [{ start: scene.start, end: scene.end, assetId, sourceStart, sourceEnd }];
  });
}

const record = (value: unknown): Record<string, unknown> | undefined =>
  value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : undefined;
const text = (value: unknown, limit = 600) =>
  typeof value === "string" ? value.trim().slice(0, limit) : "";
const captionKey = (value: string) =>
  (
    value
      .normalize("NFKC")
      .toLocaleLowerCase("en")
      .match(/[\p{L}\p{M}]+|\p{N}+(?:[.,]\p{N}+)*/gu) ?? []
  ).join("\u001f");
const contentTypes = new Set<EditOperation["type"]>([
  "trim",
  "move",
  "delete",
  "silence",
  "pacing",
  "broll",
  "caption",
  "graphic",
]);
const overlaps = (
  a: { start: number; end: number },
  b: { start: number; end: number }
) => a.start < b.end && a.end > b.start;
const review = (scenes: EditorialSceneDecision[]): EditorialCoverageReview => ({
  version: 1,
  status:
    !scenes.length || scenes.some(scene => scene.issues.length)
      ? "partial"
      : "accounted",
  // The model's rationale can describe a title or a sound as already present.
  // Once its linked operation is missing, that rationale cannot explain the
  // delivered cut. Keep the scene evidence, surviving IDs and precise issues.
  scenes: scenes.map(scene =>
    scene.decision === "improve" && scene.issues.includes("missing-operation")
      ? { ...scene, reason: scene.retainedOperations?.map(op => op.label).join(" · ") ||
          "The planned operations do not resolve this content need." }
      : scene
  ),
});

function actuallyChangesContent(
  project: EditProject,
  operation: EditOperation,
  scene: EditPlanningContext["scenes"][number]
) {
  const targets = project.clips.filter(clip =>
    operation.targetClipIds.includes(clip.id)
  );
  const parameters = operation.parameters ?? {};
  switch (operation.type) {
    case "trim":
      // The operation spans the new output. Compare the original scene with
      // the removed source samples and any shift of the surviving take.
      return scene.sources.some(source => {
        const clip = targets.find(item => item.id === source.clipId);
        if (!clip) return false;
        const from = parameters.sourceIn ?? clip.inPoint;
        const to = from + (operation.end - operation.start) * source.speed;
        const priorStart = clip.start + (from - clip.inPoint) / source.speed;
        return (
          source.sourceStart < from - 0.000001 ||
          source.sourceEnd > to + 0.000001 ||
          Math.abs(priorStart - operation.start) > 0.000001
        );
      });
    case "move":
      return targets.some(
        clip =>
          Math.abs((parameters.destination ?? clip.start) - clip.start) >
          0.000001
      );
    case "pacing":
      return targets.some(
        clip => Math.abs((parameters.speed ?? 1) - (clip.speed ?? 1)) > 0.000001
      );
    case "caption":
      return !project.transcript.some(
        segment =>
          segment.start <= operation.start + 0.001 &&
          segment.end >= operation.end - 0.001 &&
          captionKey(segment.text) === captionKey(parameters.text ?? "")
      );
    case "broll":
      return (
        !parameters.assetId ||
        !project.clips.some(
          clip =>
            !clip.hidden &&
            !clip.graphic &&
            clip.track !== "audio" &&
            clip.assetId === parameters.assetId &&
            clip.start <= operation.start &&
            clip.start + clip.duration >= operation.end &&
            Math.abs(
              clip.inPoint +
                (operation.start - clip.start) * (clip.speed ?? 1) -
                (parameters.sourceIn ?? 0)
            ) < 0.000001
        )
      );
    case "graphic": {
      if (parameters.graphicMode !== "update") return true;
      const replacement = normalizeGraphic(parameters.graphic);
      if (!replacement) return false;
      const meaningful = [
        "kind",
        "text",
        "secondaryText",
        "from",
        "to",
        "prefix",
        "suffix",
        "composition",
        "x",
        "y",
        "width",
        "height",
      ] as const;
      return targets.some(clip => {
        const current = normalizeGraphic(clip.graphic);
        return (
          current &&
          meaningful.some(
            key =>
              JSON.stringify(current[key]) !== JSON.stringify(replacement[key])
          )
        );
      });
    }
    default:
      return true;
  }
}

/** Account for every observed scene without imposing any edit/effect quota.
 * Preserve is valid with specific source evidence and a reason. A declared
 * missing explanation/shot cannot be satisfied by grade, zoom, SFX or a split.
 * Invalid/missing review data makes an otherwise safe edit partial, not a retry. */
export function reviewEditorialCoverage(
  raw: unknown,
  project: EditProject,
  context: Pick<EditPlanningContext, "scenes">,
  changes: EditOperation[],
  assets: Asset[] = []
): EditorialCoverageReview {
  const rows = Array.isArray(raw)
    ? raw.slice(0, 1000).map(record).filter(Boolean)
    : [];
  return review(
    context.scenes.map(scene => {
      const matches = rows.filter(row => row!.sceneId === scene.id);
      const row = matches.length === 1 ? matches[0] : undefined;
      const issues: EditorialCoverageIssue[] = [];
      const decision = ["preserve", "improve", "blocked"].includes(
        String(row?.decision)
      )
        ? (row!.decision as "preserve" | "improve" | "blocked")
        : "unreviewed";
      if (decision === "unreviewed") issues.push("missing-decision");
      const purpose = text(row?.purpose, 240),
        reason = text(row?.reason);
      if (row && (!purpose || !reason)) issues.push("missing-reason");
      const evidence = record(row?.evidence);
      const suppliedSpeech = Array.isArray(evidence?.speechIds)
        ? evidence.speechIds
        : [];
      const suppliedObservations = Array.isArray(evidence?.observationIndexes)
        ? evidence.observationIndexes
        : [];
      const speechIds = suppliedSpeech.filter(
        (id): id is string =>
          typeof id === "string" && scene.speechIds.includes(id)
      );
      const observationIndexes = suppliedObservations.filter(
        (index): index is number =>
          Number.isInteger(index) &&
          Number(index) >= 0 &&
          Number(index) < scene.observations.length
      );
      if (!speechIds.length && !observationIndexes.length)
        issues.push("missing-evidence");
      if (
        speechIds.length !== suppliedSpeech.length ||
        observationIndexes.length !== suppliedObservations.length
      )
        issues.push("invalid-evidence");
      const indexes = Array.isArray(row?.operationIndexes)
        ? row.operationIndexes
        : [];
      const operations = indexes.flatMap(index =>
        Number.isInteger(index) && Number(index) >= 0 && changes[Number(index)]
          ? [changes[Number(index)]]
          : []
      );
      if (indexes.length !== operations.length)
        issues.push("missing-operation");
      if (decision === "blocked") issues.push("unresolved-source");
      if (decision === "improve") {
        if (!operations.length) issues.push("missing-operation");
        else {
          const substantive = operations.filter(operation => {
            if (!contentTypes.has(operation.type)) return false;
            if (operation.type !== "broll") return true;
            const assetId = operation.parameters?.assetId;
            const asset = assets.find(item => item.id === assetId);
            // The shared visual catalog contains fixed finishing overlays and
            // frames, not source-observed demonstrations. Imported IDs and the
            // planner's shared: alias retain the same decorative classification.
            return !asset?.catalog && !assetId?.startsWith("shared:");
          });
          if (!substantive.length) issues.push("cosmetic-only");
          const related = substantive.filter(
            operation =>
              (operation.type === "trim" || overlaps(operation, scene)) &&
              (["broll", "graphic", "caption", "silence"].includes(
                operation.type
              ) ||
                scene.sources.some(source =>
                  operation.targetClipIds.includes(source.clipId)
                ))
          );
          if (substantive.length && !related.length)
            issues.push("unrelated-operation");
          if (
            related.length &&
            !related.some(operation =>
              actuallyChangesContent(project, operation, scene)
            )
          )
            issues.push("unchanged-operation");
        }
      }
      return {
        sceneId: scene.id,
        start: scene.start,
        end: scene.end,
        purpose,
        decision,
        reason,
        speechIds: [...new Set(speechIds)],
        observationIndexes: [...new Set(observationIndexes)],
        operationIds: [...new Set(operations.map(operation => operation.id))],
        issues: [...new Set(issues)],
      };
    })
  );
}

/** Reconcile replacements/withdrawals and client omissions against stable IDs.
 * Repairing a rejected graphic with color cannot complete its content objective. */
export function reconcileEditorialCoverage(
  original: EditorialCoverageReview,
  changes: EditOperation[],
  revisedCues: ReadonlyMap<string, string> = new Map()
): EditorialCoverageReview {
  return review(
    original.scenes.map(scene => {
      if (scene.decision !== "improve") return { ...scene };
      const remaining = scene.operationIds.flatMap(id => {
        const operation = changes.find(change => change.id === id);
        return operation ? [operation] : [];
      });
      const issues = [...scene.issues];
      if (remaining.length !== scene.operationIds.length)
        issues.push("missing-operation");
      if (
        remaining.length &&
        !remaining.some(operation => contentTypes.has(operation.type))
      )
        issues.push("cosmetic-only");
      const actualTitles = remaining.flatMap(op => revisedCues.has(op.id) ? [revisedCues.get(op.id)!] : []);
      return { ...scene,
        ...(issues.includes("missing-operation") ? { retainedOperations: remaining.map(({ id, label }) => ({ id, label })) } : {}),
        ...(actualTitles.length ? { reason: `The proposed cue reads ${actualTitles.join(" / ")}.` } : {}),
        issues: [...new Set(issues)] };
    })
  );
}

// Capture the original occurrence clocks while they are available. The final
// timeline may be trimmed or reordered, so a saved chat must not recompute this.
function sourceFactsForReceipt(
  project: EditProject, assets: Asset[], packet: readonly SourceEvidence[]
) {
  const inputs = new Map<string, SourceEvidence | null>();
  for (const source of packet)
    inputs.set(source.assetId, inputs.has(source.assetId) ? null : source);
  const silent = new Set<string>();
  const seen = new Set<string>();
  for (const row of project.sourceSpeech ?? []) {
    const id = row.assetId;
    if (seen.has(id)) { silent.delete(id); continue; }
    seen.add(id);
    if (!Array.isArray(row.segments) || row.segments.length || row.localRecognition ||
        row.provenance?.marking?.status !== "verified") continue;
    const asset = assets.find(a => a.id === id);
    if (asset?.status === "ready" && isMeasuredSourceSilence(row, id, asset.duration))
      silent.add(id);
  }
  return (scene: EditPlanningContext["scenes"][number]) => {
    const facts = new Set<EditorialSourceFact>();
    for (const source of scene.sources) {
      const input = inputs.get(source.assetId);
      if (input?.input === "original") facts.add("original");
      if (input?.input === "stills" && input.times?.some(t =>
        Number.isFinite(t) && t >= source.sourceStart && t < source.sourceEnd))
        facts.add("stills");
      if (scene.sources.length === 1 && silent.has(source.assetId) && !scene.speechIds.length)
        facts.add("silence");
    }
    if (scene.observations.length) facts.add("review");
    if (scene.speechIds.length) facts.add("dialogue");
    return sourceFacts.filter(f => facts.has(f));
  };
}

/** Recheck the current prepared source and actual retained operations locally;
 * missing/legacy coverage never becomes complete because a request succeeded. */
export function reviewAppliedEditorialCoverage(
  value: unknown,
  project: EditProject,
  context: Pick<EditPlanningContext, "scenes">,
  changes: EditOperation[],
  assets: Asset[] = [],
  packet?: readonly SourceEvidence[]
): EditorialCoverageReview {
  const prior = normalizeEditorialCoverage(value);
  const current = reviewEditorialCoverage(
    prior?.scenes.map(scene => ({
      ...scene,
      evidence: {
        speechIds: scene.speechIds,
        observationIndexes: scene.observationIndexes,
      },
      operationIndexes: scene.operationIds.map(id =>
        changes.findIndex(change => change.id === id)
      ),
    })),
    project,
    context,
    changes,
    assets
  );
  const describe = packet && sourceFactsForReceipt(project, assets, packet);
  const checked = review(
    current.scenes.map((scene, index) => {
      const previous = prior?.scenes.find(item => item.sceneId === scene.sceneId);
      const issues = [...new Set([...scene.issues, ...(previous?.issues ?? [])])];
      return { ...scene, issues,
        ...(describe ? { sourceFacts: describe(context.scenes[index]) } : {}),
        ...(issues.includes("missing-operation") ? {
        retainedOperations: changes.filter(op => scene.operationIds.includes(op.id)).map(({ id, label }) => ({ id, label })),
      } : {}) };
    })
  );
  if (prior?.status === "partial") checked.status = "partial";
  return checked;
}

/** Bounded display/persistence normalization. Never upgrade an incomplete report. */
export function normalizeEditorialCoverage(
  value: unknown
): EditorialCoverageReview | undefined {
  const raw = record(value);
  if (raw?.version !== 1 || !Array.isArray(raw.scenes)) return;
  const allowedIssues: EditorialCoverageIssue[] = [
    "missing-decision",
    "missing-evidence",
    "invalid-evidence",
    "missing-reason",
    "unresolved-source",
    "missing-operation",
    "cosmetic-only",
    "unrelated-operation",
    "unchanged-operation",
  ];
  const scenes = raw.scenes.slice(0, 1000).flatMap(value => {
    const row = record(value);
    if (
      !row ||
      !text(row.sceneId) ||
      !Number.isFinite(row.start) ||
      !Number.isFinite(row.end) ||
      Number(row.end) <= Number(row.start)
    )
      return [];
    const issues = Array.isArray(row.issues)
      ? row.issues.filter((issue): issue is EditorialCoverageIssue =>
          allowedIssues.includes(issue as EditorialCoverageIssue)
        )
      : ["missing-decision" as const];
    if (Array.isArray(row.issues) && issues.length !== row.issues.length)
      issues.push("missing-decision");
    const decision = ["preserve", "improve", "blocked", "unreviewed"].includes(
      String(row.decision)
    )
      ? (row.decision as EditorialSceneDecision["decision"])
      : "unreviewed";
    const speechIds = Array.isArray(row.speechIds)
      ? row.speechIds
          .map(id => text(id, 100))
          .filter(Boolean)
          .slice(0, 500)
      : [];
    const observationIndexes = Array.isArray(row.observationIndexes)
      ? row.observationIndexes
          .filter(
            (index): index is number =>
              Number.isInteger(index) && Number(index) >= 0
          )
          .slice(0, 500)
      : [];
    const facts = row.sourceFacts;
    const knownFacts = Array.isArray(facts) && facts.length <= sourceFacts.length &&
      facts.every(f => sourceFacts.includes(f)) &&
      (!speechIds.length || facts.includes("dialogue")) &&
      (!observationIndexes.length || facts.includes("review"))
      ? sourceFacts.filter(f => facts.includes(f)) : undefined;
    const operationIds = Array.isArray(row.operationIds)
      ? row.operationIds
          .map(id => text(id, 100))
          .filter(Boolean)
          .slice(0, 500)
      : [];
    if (decision === "unreviewed") issues.push("missing-decision");
    if (decision === "blocked") issues.push("unresolved-source");
    if (!text(row.purpose) || !text(row.reason)) issues.push("missing-reason");
    if (!speechIds.length && !observationIndexes.length)
      issues.push("missing-evidence");
    if (decision === "improve" && !operationIds.length)
      issues.push("missing-operation");
    const retainedOperations = Array.isArray(row.retainedOperations) ? row.retainedOperations.flatMap(value => {
      const op = record(value);
      const id = text(op?.id, 100), label = text(op?.label, 320);
      return id && label && operationIds.includes(id) ? [{ id, label }] : [];
    }).slice(0, 500) : undefined;
    return [
      {
        sceneId: text(row.sceneId, 100),
        start: Number(row.start),
        end: Number(row.end),
        purpose: text(row.purpose, 240),
        reason: text(row.reason),
        decision,
        speechIds,
        observationIndexes,
        operationIds,
        ...(knownFacts ? { sourceFacts: knownFacts } : {}),
        ...(row.captionHold === "layout" || row.captionHold === "omitted"
          ? { captionHold: row.captionHold as "layout" | "omitted" } : {}),
        ...(retainedOperations?.length ? { retainedOperations } : {}),
        issues: [...new Set(issues)],
      },
    ];
  });
  const normalized = review(scenes);
  if (raw.status !== "accounted" || scenes.length !== raw.scenes.length)
    normalized.status = "partial";
  return normalized;
}

export const EDITORIAL_COVERAGE_DIRECTION = `
Return editorialCoverage as a content decision for EVERY supplied scene, including
any source gaps. Each row is {sceneId,purpose,decision:
preserve|improve|blocked,reason,evidence:{speechIds:[],observationIndexes:[]},
operationIndexes:[]}. sceneId and speechIds must match the supplied scene exactly;
observationIndexes are zero-based indexes in THAT scene's observations.
operationIndexes are zero-based positions in your final changes array.
Compare any apparent restart with the complete take. Repeated words alone do
not establish a discard. Protect corrections that change meaning, intentional
pauses, unique setup and proof. When one verified continuous take fully replaces
an abandoned attempt and choosing it solves the edit, use one retained trim.
Mark the ORIGINAL scenes losing unwanted material as improve and link that trim,
even when its output interval is elsewhere. Keep a complete surviving scene as
preserve if its content already works. Never call audible outtakes silence.
Explain the scene's role in the coherent story and whether its existing source
already delivers the needed meaning, demonstration or context. Cite the actual
evidence and give a specific reason. Preserve is a first-class decision when the
source already works; it needs no invented edit. An improvement decision must
identify actual content-changing operations addressing that scene. Color, zoom,
sound hits and splitting alone do not supply a missing explanation or demonstration.
Use preserve even when adding color, camera motion or sound to a scene whose
content already works. For example: an existing spoken hook plus a readable
headline, with only grade and a push-in added, is preserve, not improve. This
describes the content decision, not whether the image received any finishing.
Shared catalog frames, transitions and textures are finishing treatments; inserting
one as broll does not supply a missing subject demonstration or explanatory shot.
They may finish a sound scene, whose content decision should then be preserve.
Missing speech, missing source material, unsupported factual additions and source-
baked defects that the available tools cannot repair must remain blocked with the
specific limitation in chat. Never treat a decorative fallback as a resolved need.
Do not force a shot/effect count, manufacture defects, or claim this planning
accountability check measures audience retention or guarantees creative quality.
`.trim();
