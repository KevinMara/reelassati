import type {
  Asset,
  EditProject,
  WorkspaceDocument,
} from "../contracts/workspace";
import { planningReviewMatchesHandoff } from "../contracts/planning-review";
import type {
  SubmittedReview,
  PlanningReviewFact,
} from "../contracts/planning-review";
import {
  analysisSourceKey,
  analysisSourceVersion,
  validSourceAnalysis,
  type ReviewScope,
} from "../contracts/source-analysis";
import { directAnalyzerDigest } from "../contracts/analyzer-return";
import { readMp4VideoTiming } from "../contracts/analysis-proxy";
import { validateAnalysisProxyDuration } from "./analysis-media";
import { planningFootage } from "../contracts/planning-footage";
import { trimObservedEnding } from "../contracts/observed-ending";
import { normalizeReview } from "../contracts/source-review";
import { MAX_AI_MEDIA_BYTES } from "../contracts/uploads";
import { mediaURL } from "./inline-media";

export type ReviewedMovie = {
  assetId: string;
  bytes: Uint8Array<ArrayBuffer>;
  fact: PlanningReviewFact;
};
type StoredVersion = { size: number; httpEtag?: string; etag?: string } | null;
type Scope = Pick<WorkspaceDocument, "analyzerReports" | "assets">;
type Match = Pick<
  Asset,
  "id" | "size" | "duration" | "createdAt" | "contentType"
>;

function sameFootage(project: EditProject, source: Match) {
  const { ordered, clips } = planningFootage(project);
  if (
    ordered.length !== 1 ||
    ordered[0].assetId !== source.id ||
    !source.duration
  )
    return;
  if (
    clips.some(
      c =>
        !(
          c.start >= 0 &&
          c.inPoint >= 0 &&
          c.duration > 0 &&
          c.start + c.duration <= project.duration + 0.15 &&
          c.inPoint + c.duration * (c.speed ?? 1) <= source.duration! + 0.15
        )
    )
  )
    return;
  return JSON.stringify(
    clips.map(c => [
      c.id,
      c.track,
      c.assetId,
      c.start,
      c.duration,
      c.inPoint,
      c.outPoint,
      c.speed ?? 1,
    ])
  );
}

/** Only an authenticated getWorkspace result has had its analysis receipt
 * reconciled against the owner's signed record. Never use a report from
 * the submitted planning JSON. No Library entry or new analysis is created. */
export async function verifiedPlanningMovie(
  copy: SubmittedReview,
  scope: ReviewScope,
  workspace: Scope,
  saved: EditProject | undefined,
  project: EditProject,
  version: (id: string) => Promise<StoredVersion>,
  signal: AbortSignal
): Promise<ReviewedMovie | undefined> {
  signal.throwIfAborted();
  const original = workspace.assets.find(asset => asset.id === copy.assetId);
  if (
    !saved ||
    saved.id !== project.id ||
    saved.platform !== project.platform ||
    !original ||
    original.status !== "ready" ||
    original.kind !== "video" ||
    original.size <= MAX_AI_MEDIA_BYTES ||
    !original.duration ||
    !original.createdAt ||
    JSON.stringify(saved.analyzerOptimization) !== JSON.stringify(project.analyzerOptimization) ||
    !planningReviewMatchesHandoff(project, original, copy.recordId)
  )
    return;
  const placements = sameFootage(project, original);
  const savedPlacements = sameFootage(saved, original);
  if (!placements || !savedPlacements) return;
  const report = workspace.analyzerReports?.find(
    r =>
      r.assetId === original.id &&
      r.platform === project.platform &&
      r.duration === original.duration &&
      r.result.provenance.recordId === copy.recordId
  );
  const proof = report?.result.sourceAnalysis;
  if (
    !report ||
    !proof ||
    proof.transport === "original" ||
    !validSourceAnalysis(report) ||
    report.result.provenance.humanReview?.status === "rejected" ||
    proof.sourceKey !== analysisSourceKey(scope, original, project.platform)
  )
    return;
  if (placements !== savedPlacements) {
    // Auto-edit can remove a verified empty tail before requesting a plan.
    // Reproduce that cut using only the signed report and saved timeline.
    // A caller's own claimed ending never grants permission to trim.
    if (proof.transport !== "server-compared-clocks") return;
    const review = normalizeReview(report.result.review, original.duration);
    if (!review.ending) return;
    try {
      const prepared = trimObservedEnding({
        ...saved,
        sourceReviews: [{
          ...review,
          assetId: original.id,
          reviewedAt: report.createdAt,
          moments: [],
          summary: "",
        }],
      }, [original]);
      if (prepared.duration !== project.duration ||
          placements !== sameFootage(prepared, original)) return;
    } catch {
      // Locked or linked layers can make an otherwise plausible trim invalid.
      return;
    }
  }
  const current = await version(original.id);
  signal.throwIfAborted();
  if (
    !current ||
    current.size !== original.size ||
    analysisSourceVersion(current.httpEtag || current.etag) !==
      proof.sourceVersion
  )
    return;
  const bytes =
    copy.bytes.byteOffset === 0 &&
    copy.bytes.byteLength === copy.bytes.buffer.byteLength
      ? copy.bytes.buffer
      : copy.bytes.slice().buffer;
  if (directAnalyzerDigest(bytes) !== proof.reviewedSha256) return;
  const timing = readMp4VideoTiming(bytes, true);
  if (!timing) return;
  try {
    validateAnalysisProxyDuration(original.duration, bytes);
  } catch {
    return;
  }
  return {
    assetId: original.id,
    bytes: new Uint8Array(bytes),
    fact: {
      clocks:
        proof.transport === "server-compared-clocks" ? "server" : "browser",
      fps:
        Math.round((timing.frameTimes.length / timing.videoDuration) * 1000) /
        1000,
      audio: timing.audioDuration !== null,
    },
  };
}

export function planningReviewUrl(file: Uint8Array) {
  return mediaURL("video/mp4", file);
}
