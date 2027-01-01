import type { Asset, EditProject } from "@contracts/workspace";
import type { SavedAnalyzerReport } from "@contracts/analyzer-report";
import { planningReviewMatchesHandoff, type PlanningReview } from "@contracts/planning-review";
import { planningFootage } from "@contracts/planning-footage";
import { MAX_AI_MEDIA_BYTES } from "@contracts/uploads";
import {
  analysisSourceKey,
  validSourceAnalysis,
  type ReviewScope,
} from "@contracts/source-analysis";
import { directAnalyzerDigest } from "@contracts/analyzer-return";

/** A previously authorized full-duration review. This selection alone does
 * not authorize sending a different file or buying another analysis. */
export function planningReviewTarget(
  project: EditProject,
  assets: readonly Asset[],
  reports: readonly SavedAnalyzerReport[] | undefined,
  scope: ReviewScope,
  language: string
) {
  const { ordered } = planningFootage(project);
  if (ordered.length !== 1) return;
  const asset = assets.find(a => a.id === ordered[0].assetId);
  if (
    !asset ||
    asset.kind !== "video" ||
    asset.status !== "ready" ||
    asset.size <= MAX_AI_MEDIA_BYTES ||
    !asset.duration ||
    !asset.createdAt
  )
    return;
  const key = analysisSourceKey(scope, asset, project.platform);
  const review = reports
    ?.filter(
      r =>
        r.assetId === asset.id &&
        r.platform === project.platform &&
        r.duration === asset.duration &&
        r.result.provenance.humanReview?.status !== "rejected"
    )
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt))[0];
  const proof = review?.result.sourceAnalysis;
  if (
    !review ||
    !proof ||
    proof.transport === "original" ||
    proof.sourceKey !== key ||
    proof.language !== language.toLowerCase().split("-")[0] ||
    !planningReviewMatchesHandoff(project, asset, review.result.provenance.recordId) ||
    !validSourceAnalysis(review)
  )
    return;
  return { asset, proof };
}

/** Recheck the file against the report at handoff, even for an in-tab hit. */
export async function activePlanningReview(
  project: EditProject,
  assets: readonly Asset[],
  reports: readonly SavedAnalyzerReport[] | undefined,
  scope: ReviewScope,
  language: string,
  read: (asset: Asset) => Blob | undefined,
  signal: AbortSignal
): Promise<PlanningReview | undefined> {
  signal.throwIfAborted();
  const target = planningReviewTarget(project, assets, reports, scope, language);
  if (!target) return;
  const { asset, proof } = target;
  const file = read(asset);
  if (
    !file ||
    file.type !== "video/mp4" ||
    file.size < 16 ||
    file.size > 20 * 1024 * 1024
  )
    return;
  const bytes = await file.arrayBuffer();
  signal.throwIfAborted();
  if (directAnalyzerDigest(bytes) !== proof.reviewedSha256) return;
  return { assetId: asset.id, recordId: proof.provenanceRecordId, file };
}
