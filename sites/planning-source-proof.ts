import { directAnalyzerDigest } from "../contracts/analyzer-return";
import { AI_COMPLIANCE_POLICY_VERSION } from "../contracts/compliance";
import {
  PLANNING_SOURCE_PROOF,
  planningSourceProof,
  type PlanningSourceProof,
} from "../contracts/planning-source-proof";
import {
  analysisSourceKey,
  analysisSourceVersion,
  validSourceAnalysis,
  type ReviewScope,
  type SourceAnalysis,
} from "../contracts/source-analysis";
import { planningFootage } from "../contracts/planning-footage";
import { MAX_AI_MEDIA_BYTES } from "../contracts/uploads";
import {
  normalizeSourceObservations,
  sourceReviewFacts,
  type SourceReview,
} from "../contracts/source-review";
import type { SavedAnalyzerReport } from "../contracts/analyzer-report";
import { isMeasuredSourceSilence } from "../contracts/analyzer-speech";
import {
  reconcileMeasuredSpeech,
  withMeasuredSilence,
} from "../contracts/prepared-source-audio";
import type {
  Asset,
  EditProject,
  WorkspaceDocument,
} from "../contracts/workspace";

type RecordCheck = { asset: Asset; receipt: SourceAnalysis };
type OwnerRow = { bytes: number; content_type: string; created_at?: string };
type Revision = { size: number; httpEtag?: string; etag?: string };

/** The transcript is separate, editable evidence. Its presence does not
 * authorize arbitrary changes to a recorded visual or acoustic observation.
 * Accept only the original or the same refinement the editor can produce. */
function observationsMatch(
  review: SourceReview,
  report: SavedAnalyzerReport,
  project: EditProject
) {
  const claimed = JSON.stringify(
    normalizeSourceObservations(review.observations)
  );
  const observations = normalizeSourceObservations(
    report.result.insights,
    report.duration
  );
  if (claimed === JSON.stringify(observations)) return true;
  const speech = project.sourceSpeech?.find(
    s =>
      s.assetId === review.assetId &&
      s.provenance?.humanReview?.status !== "rejected"
  );
  if (!speech || !Array.isArray(speech.segments)) return false;
  const base = { ...review, observations };
  try {
    const prepared = isMeasuredSourceSilence(
      speech,
      review.assetId,
      report.duration
    )
      ? withMeasuredSilence(base)
      : reconcileMeasuredSpeech(base, speech.segments);
    return claimed === JSON.stringify(prepared.observations);
  } catch {
    // Incomplete or malformed timing is not evidence for a new observation.
    return false;
  }
}

/** Only an authenticated getWorkspace result has had its source receipts
 * reconciled against this owner's signed records. Never take a receipt,
 * owner or storage version from the proposed project itself. */
export function planningReviewChecks(
  proof: PlanningSourceProof | undefined,
  workspace: Pick<WorkspaceDocument, "assets" | "analyzerReports" | "brandKit">,
  saved: EditProject | undefined,
  project: EditProject,
  scope: ReviewScope,
  attachment?: { assetId: string; recordId: string },
  fullFootage = false
) {
  const checks = new Map<string, RecordCheck>();
  if (
    proof !== undefined &&
    (!proof ||
      proof.version !== PLANNING_SOURCE_PROOF ||
      !Array.isArray(proof.records) ||
      !proof.records.length ||
      proof.copy !== attachment?.recordId)
  )
    return;
  const inputs = new Set(project.clips.map(c => c.assetId));
  for (const review of project.sourceReviews ?? []) {
    const id = review.assetId;
    if (!inputs.has(id)) continue;
    const matches =
      workspace.analyzerReports?.filter(
        r =>
          r.assetId === id &&
          r.platform === project.platform &&
          r.result.sourceAnalysis !== undefined
      ) ?? [];
    // Pre-upgrade clients have no private field. When an authenticated
    // receipt exists, still check the actual object before any dispatch.
    if (!matches.length) continue;
    const report = matches[0],
      receipt = report.result.sourceAnalysis;
    const asset = workspace.assets.find(a => a.id === id);
    if (
      matches.length !== 1 ||
      checks.has(id) ||
      !receipt ||
      !asset ||
      asset.kind !== "video" ||
      asset.status !== "ready" ||
      !asset.duration ||
      asset.duration !== report.duration ||
      !validSourceAnalysis(report) ||
      report.result.provenance.policyVersion !== AI_COMPLIANCE_POLICY_VERSION ||
      report.result.provenance.humanReview?.status === "rejected" ||
      receipt.sourceKey !== analysisSourceKey(scope, asset, project.platform) ||
      (proof && !observationsMatch(review, report, project))
    )
      return;
    checks.set(id, { asset, receipt });
  }
  if (proof) {
    // A normal single-source plan with a verified analysis movie may
    // not silently downgrade to observations by dropping both copy fields.
    if (fullFootage && !attachment && !project.analyzerOptimization) {
      const { ordered } = planningFootage(project);
      const only = ordered.length === 1 && checks.get(ordered[0].assetId!);
      if (
        only &&
        only.asset.size > MAX_AI_MEDIA_BYTES &&
        only.receipt.transport !== "original"
      )
        return;
    }
    if (
      !saved ||
      saved.id !== project.id ||
      saved.platform !== project.platform ||
      checks.size !== proof.records.length
    )
      return;
    const expected = planningSourceProof(
      saved,
      workspace.brandKit,
      Array.from(checks, ([assetId, { receipt }]) => ({
        assetId,
        recordId: receipt.provenanceRecordId,
      }))
    );
    if (
      expected.clock !== proof.clock ||
      expected.records.length !== checks.size ||
      expected.records.some(
        (r, i) =>
          r.assetId !== proof.records[i]?.assetId ||
          r.recordId !== proof.records[i]?.recordId
      )
    )
      return;
  }
  if (
    attachment &&
    proof &&
    checks.get(attachment.assetId)?.receipt.provenanceRecordId !==
      attachment.recordId
  )
    return;
  return checks;
}

/** Whole originals are checked on the actual read, including the bytes
 * about to leave the Worker. Only an observed copy uses a different digest. */
export function matchesReviewedObject(
  check: RecordCheck,
  row: OwnerRow | null,
  current: Revision | null,
  bytes?: ArrayBuffer
) {
  const { asset, receipt } = check;
  return (
    !!row &&
    !!current &&
    row.content_type === asset.contentType &&
    row.created_at === asset.createdAt &&
    current.size === asset.size &&
    row.bytes === asset.size &&
    analysisSourceVersion(current.httpEtag || current.etag) ===
      receipt.sourceVersion &&
    (!bytes ||
      receipt.transport !== "original" ||
      (bytes.byteLength === asset.size &&
        directAnalyzerDigest(bytes) === receipt.reviewedSha256))
  );
}

/** A pre-upgrade Auto-edit carries both projections built by
 * sourceReviewFacts, without the receipt ID. If this prepared observation
 * has no corresponding report in the active workspace, ask for a refresh.
 * Neither a match nor an old annotation authenticates a receipt. */
export function unfiledReview(
  project: EditProject,
  reports: readonly SavedAnalyzerReport[] | undefined
) {
  return (
    project.sourceReviews?.some(review => {
      if (
        !review.observations?.length ||
        !review.moments?.length ||
        !project.clips.some(c => c.assetId === review.assetId) ||
        reports?.some(
          r => r.assetId === review.assetId && r.platform === project.platform
        )
      )
        return false;
      const { moments } = sourceReviewFacts(review);
      return (
        moments.length === review.moments.length &&
        moments.every((m, i) => {
          const row = review.moments[i];
          return (
            row?.start === m.start && row.end === m.end && row.note === m.note
          );
        })
      );
    }) ?? false
  );
}
