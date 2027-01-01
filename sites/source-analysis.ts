import {
  readMp4VideoTiming,
  type AnalysisProxyDescriptor,
} from "../contracts/analysis-proxy";
import { directAnalyzerDigest } from "../contracts/analyzer-return";
import type { SavedAnalyzerReport } from "../contracts/analyzer-report";
import {
  analysisReceiptKey,
  analysisSourceVersion,
  isAnalysisDigest,
  validSourceAnalysis,
  type SourceAnalysis,
} from "../contracts/source-analysis";

type Revision = { size: number; httpEtag: string; etag: string };
type Submission = Pick<
  SourceAnalysis,
  "sourceVersion" | "reviewedSha256" | "transport"
> & {
  copyAudioTrack?: boolean;
};

export function unverifiedCopyGuidance(audioTrack?: boolean) {
  const limits =
    "Use observed features only. Set ending to null, keep unreadable captions unknown and never claim full visual coverage.";
  if (audioTrack === undefined)
    return (
      "The input is an unverified or legacy analysis copy. Original frame coverage and audio continuity are unknown. " +
      limits
    );
  return (
    "The browser reports matching frame times for this full-duration review copy. The original clock and content were not independently compared. " +
    (audioTrack
      ? "The submitted copy has an audio track. Assess only what is audible, including any gaps. "
      : "The submitted copy has no audio track. Original sound is unknown. Do not infer silence, music, speech or its absence. ") +
    limits
  );
}

/** A browser-checked copy can identify a completed submission for reuse without
 * becoming independent proof of the original's pictures, speech or ending. */
export async function reviewSubmission(
  analysis: ArrayBuffer,
  original: Revision | (() => Promise<Revision | null>),
  size: number,
  descriptor: unknown,
  comparedClocks: boolean
): Promise<Submission | undefined> {
  const copy = typeof original === "function";
  const proxy = descriptor as AnalysisProxyDescriptor | undefined;
  if (copy && proxy?.lineage === undefined) return; // Prior client, no receipt.
  const current = copy ? await original() : original;
  const sourceVersion =
    current && analysisSourceVersion(current.httpEtag || current.etag);
  const reviewedSha256 = directAnalyzerDigest(analysis);
  if (!copy) {
    return sourceVersion && reviewedSha256 && analysis.byteLength === size
      ? { sourceVersion, reviewedSha256, transport: "original" }
      : undefined;
  }
  const lineage = proxy?.lineage;
  if (
    !current ||
    current.size !== size ||
    !sourceVersion ||
    !reviewedSha256 ||
    proxy?.version !== "full-frame-v1" ||
    !lineage ||
    lineage.sourceVersion !== sourceVersion ||
    lineage.reviewedSha256 !== reviewedSha256
  )
    throw new Error(
      "The video or analysis copy changed. Refresh your Library and try again."
    );
  // Check real media data and compare the copy's declared source track count.
  // Duration alone would allow a missing track or a shorter sequence held on screen.
  const movie = readMp4VideoTiming(analysis, true);
  if (
    !movie ||
    lineage.videoFrames !== movie.frameTimes.length ||
    lineage.hasAudio !== (movie.audioDuration !== null)
  )
    throw new Error("The analysis copy is incomplete.");
  return {
    sourceVersion,
    reviewedSha256,
    copyAudioTrack: movie.audioDuration !== null,
    transport: comparedClocks
      ? "server-compared-clocks"
      : "client-reported-clocks",
  };
}

/** Called only after verification of the signed record for the current owner.
 * Keep historical reviews, ratings, annotation links and paid actions intact. */
export function reconcileSourceAnalyses(
  reports: SavedAnalyzerReport[] | undefined,
  records: ReadonlyMap<
    string,
    { entity_type: string; operation: string; metadata_json: string; policy_version: string }
  >
) {
  for (const report of reports ?? []) {
    const { result } = report;
    const row = records.get(result.provenance.recordId);
    let sealed: unknown;
    if (row?.entity_type === "analysis" && row.operation === "video-analysis") {
      try {
        sealed = JSON.parse(row.metadata_json)?.sourceAnalysisKey;
      } catch {
        /* No seal */
      }
    }
    if (sealed === undefined && result.sourceAnalysis === undefined) continue;
    // Keep an older review for its history. Eligibility for a new plan
    // uses the authenticated policy, never a browser-edited display field.
    if (row && isAnalysisDigest(sealed))
      result.provenance = { ...result.provenance, policyVersion: row.policy_version };
    if (
      !isAnalysisDigest(sealed) ||
      !result.sourceAnalysis ||
      sealed !== analysisReceiptKey(result.sourceAnalysis) ||
      !validSourceAnalysis(report)
    )
      result.sourceAnalysis = false;
  }
}
