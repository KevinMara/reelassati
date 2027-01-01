import { sha256 } from "@noble/hashes/sha2.js";
import { bytesToHex, utf8ToBytes } from "@noble/hashes/utils.js";
import { normalizeReview } from "./source-review";
import {
  normalizeVideoInsights,
  normalizeVideoStructure,
} from "./video-analysis";
import type { SavedAnalyzerReport } from "./analyzer-report";
import type { Asset } from "./workspace";

export type ReviewScope = { ownerEmail: string; brandId: string };
type Source = Pick<
  Asset,
  "id" | "createdAt" | "size" | "contentType" | "duration"
>;
type Evidence = Pick<
  SavedAnalyzerReport["result"],
  "summary" | "review" | "insights" | "structure" | "coverage"
>;
const fingerprint = (values: unknown[]) =>
  bytesToHex(sha256(utf8ToBytes(JSON.stringify(values))));
export const isAnalysisDigest = (value: unknown): value is string =>
  typeof value === "string" && /^[a-f0-9]{64}$/.test(value);

/** Only an opaque, strong HTTP validator identifies the current stored revision.
 * A storage ETag is not a digest of a rendered derivative. */
export function analysisSourceVersion(tag?: string | null) {
  if (tag && tag.length <= 512 && /^"[\x21\x23-\x7e\x80-\xff]+"$/.test(tag))
    return fingerprint(["source-version-v1", tag]);
}

/** Compare the source and the actual submitted bytes separately. The second
 * and third paths describe clocks checked, never picture or sound identity. */
export type SourceAnalysis = {
  version: 1;
  provenanceRecordId: string;
  transport: "original" | "server-compared-clocks" | "client-reported-clocks";
  sourceVersion: string;
  reviewedSha256: string;
  language: string;
  sourceKey: string;
  evidenceKey: string;
};

export function analysisSourceKey(
  scope: ReviewScope,
  source: Source,
  platform: string
) {
  return fingerprint([
    "review-source-v1",
    scope.ownerEmail.toLowerCase(),
    scope.brandId,
    source.id,
    source.createdAt,
    source.size,
    source.contentType,
    source.duration,
    platform,
  ]);
}

export function analysisEvidenceKey(result: Evidence, duration: number) {
  const insights = normalizeVideoInsights(result.insights, duration);
  const coverage = result.coverage;
  return fingerprint([
    "review-evidence-v1",
    duration,
    result.summary,
    insights,
    normalizeVideoStructure(result.structure, insights),
    normalizeReview(result.review, duration),
    coverage?.input,
    coverage?.durationSeconds,
    coverage?.proxyFramesPerSecond,
    coverage?.providerFrameSampling,
  ]);
}

export function analysisReceiptKey(
  receipt: Omit<SourceAnalysis, "provenanceRecordId">
) {
  return fingerprint([
    "review-receipt-v1",
    receipt.version,
    receipt.sourceVersion,
    receipt.reviewedSha256,
    receipt.sourceKey,
    receipt.evidenceKey,
    receipt.transport,
    receipt.language,
  ]);
}

/** Detect damaged checkpoints even before the next server reconciliation.
 * A failed receipt stays explicitly unusable through saves and reopens. */
export function validSourceAnalysis(report: SavedAnalyzerReport) {
  const { result, duration } = report;
  const receipt = result.sourceAnalysis;
  const coverage = result.coverage;
  return (
    !!receipt &&
    receipt.version === 1 &&
    result.provenance.operation === "video-analysis" &&
    !!result.provenance.recordId &&
    receipt.provenanceRecordId === result.provenance.recordId &&
    typeof receipt.language === "string" &&
    /^[a-z]{2}$/.test(receipt.language) &&
    [receipt.sourceKey, receipt.sourceVersion, receipt.reviewedSha256].every(
      isAnalysisDigest
    ) &&
    ["original", "client-reported-clocks", "server-compared-clocks"].includes(
      receipt.transport
    ) &&
    coverage?.input ===
      (receipt.transport === "original"
        ? "full-duration-original"
        : "full-duration-proxy") &&
    coverage.durationSeconds === duration &&
    coverage.providerFrameSampling === "provider-controlled" &&
    receipt.evidenceKey === analysisEvidenceKey(result, duration)
  );
}
