import type { SavedAnalyzerReport } from "@contracts/analyzer-report";
import { analyzerInput } from "@contracts/analyzer-return";
import { analysisSourceKey, validSourceAnalysis, type ReviewScope } from "@contracts/source-analysis";
import { normalizeReview } from "@contracts/source-review";
import type { Asset } from "@contracts/workspace";
import { MAX_AI_MEDIA_BYTES } from "@contracts/uploads";

export type AnalyzerSpeechEvidence = {
  assetId: string; duration: number; originalSha256: string;
  counts: CountEvidence[];
};
export type CountEvidence = {
  start: number; join: number; end: number;
  low: number; high: number; before: string; after: string;
};

/** Only a current review of the original file can support numeric ambiguity.
 * The decoder also checks the actual bytes before using these observations. */
export function analyzerSpeechEvidence(
  reports: readonly SavedAnalyzerReport[] | undefined, asset: Asset,
  scope: ReviewScope, platform: string, recordId?: string
): AnalyzerSpeechEvidence | undefined {
  const matches = reports?.filter(r => r.assetId === asset.id && r.platform === platform);
  if (!scope.ownerEmail || !scope.brandId || !recordId ||
      matches?.length !== 1 || asset.status !== "ready" || !Number.isSafeInteger(asset.size) ||
      asset.kind !== "video" || !asset.duration || asset.duration <= 0 || asset.duration > 30 ||
      !(asset.size > 0 && asset.size <= MAX_AI_MEDIA_BYTES)) return;
  const report = matches[0], receipt = report.result.sourceAnalysis;
  const { provenance: p, directInput } = report.result;
  if (!receipt || receipt.transport !== "original" || report.duration !== asset.duration ||
      p.recordId !== recordId || p.marking?.status !== "verified" ||
      p.humanReview?.status === "rejected" || !validSourceAnalysis(report) ||
      receipt.sourceKey !== analysisSourceKey(scope, asset, platform) ||
      !directInput || directInput.sha256 !== receipt.reviewedSha256 ||
      directInput.key !== analyzerInput(scope, asset, platform, recordId, receipt.reviewedSha256).key) return;
  const review = normalizeReview(report.result.review, asset.duration);
  if (review.captions !== "present" || review.audio !== "present" ||
      review.visualProtection?.coverage !== "complete" ||
      review.visualProtection.sourceDuration !== asset.duration) return;
  return {
    assetId: asset.id, duration: asset.duration, originalSha256: receipt.reviewedSha256,
    counts: observedCounts(review.visualProtection),
  };
}

/** A matching number on a separate prop and two sequential caption lines.
 * This only permits a further acoustic check. No observed string, number
 * or visual timestamp supplies the decoder prompt or transcript. */
function observedCounts(view: NonNullable<ReturnType<typeof normalizeReview>["visualProtection"]>): CountEvidence[] {
  const lines = view.observedText;
  const eligible = (t: typeof lines[number], kind: "text" | "demonstration") =>
    t.confidence >= .88 && t.end > t.start && t.end - t.start <= 4 && t.text.length <= 100 &&
    view.regions.some(r => r.id === t.regionId && r.confidence >= .85 && r.kind === kind &&
      r.start <= t.start && r.end >= t.end);
  return lines.flatMap(first => {
    const low = /(?:^|\s)(\p{L}+) da ([1-9]\d?)$/u.exec(first.text.trim().toLowerCase());
    if (!low || !eligible(first, "text")) return [];
    const others = lines.filter(t => t !== first && t.regionId === first.regionId &&
      Math.abs(t.start - first.end) < .001 && eligible(t, "text"));
    if (others.length !== 1) return [];
    const second = others[0];
    const high = /^a ([1-9]\d?)[,;:.!?]? (\p{L}+)(?:\s|$)/u.exec(second.text.trim().toLowerCase());
    if (!high || Number(high[1]) <= Number(low[2]) ||
        /\b(non|mai|meno|senza|nessun[oa]?|virgola|punto)\b/i.test(first.text + " " + second.text)) return [];
    const extra = lines.filter(t => t !== first && t !== second && t.start < second.end && t.end > first.start);
    if (extra.length !== 1 || !eligible(extra[0], "demonstration") || extra[0].regionId === first.regionId ||
        extra[0].text.trim().replace(/\s*[-–]\s*/, "-") !== low[2] + "-" + high[1]) return [];
    if (extra[0].start >= first.end || extra[0].end <= second.start) return [];
    return [{
      start: Math.max(first.start, extra[0].start), join: first.end, end: Math.min(second.end, extra[0].end),
      low: Number(low[2]), high: Number(high[1]), before: low[1], after: high[2],
    }];
  });
}
