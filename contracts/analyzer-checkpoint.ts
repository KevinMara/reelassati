import type { Asset, WorkspaceDocument } from "./workspace";
import { analysisSourceKey, type ReviewScope } from "./source-analysis";
import { AI_CREDIT_COSTS, timedCreditCost } from "./billing";

/** File one explicit review before settlement. No raw captions, prompt or
 * owner data is needed to match a lost response. An ID is not authorization. */
export type AnalysisCheckpoint = {
  protocol: "file-v1";
  submission: string;
  prior: string | null;
  assetId: string;
  duration: number;
  size: number;
  contentType: string;
  createdAt: string;
  width: number;
  height: number;
  platform: string;
  acceptedCredits: number;
  // Only for Auto-edit's fixed source review. It cannot authorize a different
  // instruction, rollout, source, owner, workspace or editorial opinion.
  layout?: { sourceKey: string; language: string; specialist: boolean };
};

export function analysisCheckpoint(
  asset: Asset,
  platform: string,
  previous: string | undefined,
  submission: string
): AnalysisCheckpoint {
  return {
    protocol: "file-v1",
    submission,
    prior: previous ?? null,
    assetId: asset.id,
    duration: asset.duration!,
    size: asset.size,
    width: asset.width!,
    height: asset.height!,
    contentType: asset.contentType,
    createdAt: asset.createdAt,
    platform,
    acceptedCredits: timedCreditCost(
      asset.duration,
      AI_CREDIT_COSTS.videoAnalysisPerMinute
    ),
  };
}

export function layoutCheckpoint(
  asset: Asset,
  platform: string,
  previous: string | undefined,
  submission: string,
  scope: ReviewScope,
  language: string,
  specialist: boolean
): AnalysisCheckpoint {
  return {
    ...analysisCheckpoint(asset, platform, previous, submission),
    layout: {
      sourceKey: analysisSourceKey(scope, asset, platform),
      language: language.toLowerCase().split("-")[0],
      specialist,
    },
  };
}

export function acceptsAnalysisCheckpoint(
  value: AnalysisCheckpoint | undefined,
  workspace: Pick<WorkspaceDocument, "assets" | "analyzerReports">,
  assetId: string,
  platform: string
) {
  if (
    !value ||
    value.protocol !== "file-v1" ||
    value.assetId !== assetId ||
    value.platform !== platform ||
    !["instagram", "tiktok", "youtube"].includes(platform) ||
    typeof value.submission !== "string" ||
    !/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(value.submission)
  )
    return false;
  const assets = workspace.assets.filter(a => a.id === assetId);
  const a = assets[0];
  if (
    assets.length !== 1 ||
    a.kind !== "video" ||
    a.status !== "ready" ||
    !a.duration ||
    !Number.isFinite(a.duration) ||
    a.duration <= 0 ||
    !a.width ||
    !a.height ||
    a.duration !== value.duration ||
    a.width !== value.width ||
    a.height !== value.height ||
    a.createdAt !== value.createdAt ||
    a.size !== value.size ||
    a.contentType !== value.contentType ||
    value.acceptedCredits !==
      timedCreditCost(a.duration, AI_CREDIT_COSTS.videoAnalysisPerMinute)
  )
    return false;
  const reviews = workspace.analyzerReports ?? [];
  if (reviews.some(r => r.submission === value.submission)) return false;
  const found = reviews.filter(
    r => r.assetId === assetId && r.platform === platform
  );
  return found.length === 0
    ? value.prior === null
    : found.length === 1 &&
        Boolean(value.prior) &&
        found[0].result.provenance.recordId === value.prior;
}
