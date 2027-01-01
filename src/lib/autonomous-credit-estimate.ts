import {
  AI_CREDIT_COSTS,
  imageCreditCost,
  timedCreditCost,
  videoCreditCost,
} from "@contracts/billing";
import type { Asset, EditOperation, EditProject } from "@contracts/workspace";
import type { SavedAnalyzerReport } from "@contracts/analyzer-report";
import { findSavedAutonomousReview } from "./autonomous-preparation";
import { needsSupportingGeneration } from "@contracts/auto-media-choice";
import { normalizeEditorialCoverage } from "@contracts/editorial-coverage";

/** Use the same preparation evidence as execution when quoting the review. */
export function autonomousSourceReviewCost(
  sources: Asset[],
  platform: EditProject["platform"],
  reports: SavedAnalyzerReport[] | undefined,
  reviewLanguage = "en",
  scope?: import("@contracts/source-analysis").ReviewScope
) {
  return sources
    .filter(
      asset =>
        asset.kind === "video" &&
        !findSavedAutonomousReview(asset, platform, reports, true, reviewLanguage, scope)
    )
    .reduce(
      (cost, asset) =>
        cost +
        timedCreditCost(asset.duration, AI_CREDIT_COSTS.videoAnalysisPerMinute),
      0
    );
}

/** Only explicitly optional shots widen the range. Owned and stock assets are free. */
export function priceSupportingShots(
  changes: readonly EditOperation[],
  specialist = false
) {
  return changes.filter(needsSupportingGeneration).map(op => {
    if (
      !op.parameters ||
      (op.parameters.mediaKind !== "image" &&
        op.parameters.mediaKind !== "video")
    )
      throw new Error("Choose a supported media kind.");
    const cost =
      op.parameters.mediaKind === "video"
        ? videoCreditCost({
            duration: 5,
            resolution: "720p",
            generateAudio: false,
            continuation: false,
          }, specialist)
        : imageCreditCost("1K", specialist);
    return {
      id: op.id,
      label: op.label,
      prompt: String(op.parameters.prompt),
      kind: op.parameters.mediaKind as "image" | "video",
      optional: op.parameters.optional === true,
      cost,
    };
  });
}

export type SupportingShot = ReturnType<typeof priceSupportingShots>[number];

export function autonomousCreditEstimate(
  changes: readonly EditOperation[],
  preparation: number,
  specialist = false
) {
  return supportingShotTotals(priceSupportingShots(changes, specialist), preparation);
}

export function supportingShotTotals(shots: readonly SupportingShot[], preparation = 0) {
  let minimum = preparation;
  let maximum = preparation;
  let images = 0;
  let videos = 0;
  for (const shot of shots) {
    if (shot.kind === "image") images++;
    else videos++;
    maximum += shot.cost;
    if (!shot.optional) minimum += shot.cost;
  }
  return { minimum, maximum, images, videos };
}

/** Reprice exactly what the user saw. Separate optional operations with the
 * same prompt, and never let an omitted item erase another step by ID. */
export function supportingShotSelection(
  changes: readonly EditOperation[],
  offered: readonly SupportingShot[],
  selected: ReadonlySet<string>,
  acceptedCredits: number,
  specialist: boolean
) {
  const shots = priceSupportingShots(changes, specialist);
  const skipped = new Set<string>();
  const accepted = shots.filter(shot => {
    if (selected.has(shot.id)) return true;
    if (shot.optional) skipped.add(shot.id);
    return false;
  });
  if (
    JSON.stringify(shots) !== JSON.stringify(offered) ||
    new Set(changes.map(op => op.id)).size !== changes.length ||
    shots.some(shot => !shot.id) ||
    accepted.length !== selected.size ||
    accepted.length + skipped.size !== shots.length ||
    supportingShotTotals(accepted).maximum !== acceptedCredits
  ) throw new Error("Your edit changed. Please try again with the current timeline.");
  return skipped;
}

/** Project only a deliberate opt-out onto the receipt. An unrelated missing
 * edit or unsupported scene still needs review. Keep the signed plan intact. */
export function coverageAfterMediaChoice(
  original: unknown,
  proposed: readonly EditOperation[],
  skipped: ReadonlySet<string>,
  skippedLabel: string
) {
  const prior = normalizeEditorialCoverage(original);
  if (!prior || !skipped.size) return prior;
  const optional = new Set(proposed.filter(op =>
    skipped.has(op.id) && needsSupportingGeneration(op) && op.parameters?.optional === true
  ).map(op => op.id));
  const labels = new Map(proposed.map(op => [op.id, op.label]));
  return {
    ...prior,
    scenes: prior.scenes.map(scene => {
      const operationIds = scene.operationIds.filter(id => !optional.has(id));
      if (operationIds.length === scene.operationIds.length) return scene;
      const preserving = !operationIds.length && scene.decision === "improve" && !scene.issues.length;
      return {
        ...scene,
        operationIds,
        // The planner's reason can promise a shot that the user declined.
        reason: operationIds.map(id => labels.get(id)).filter(Boolean).join(" · ") || skippedLabel,
        decision: preserving ? ("preserve" as const) : scene.decision,
      };
    }),
  };
}
