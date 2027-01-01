import { directAnalyzerDigest } from "@contracts/analyzer-return";
import { PLANNING_REVIEW_CHANGED } from "@contracts/planning-review";
import { analysisSourceVersion } from "@contracts/source-analysis";
import { makeFullReviewCopy } from "./analyze-media";
import { withFfmpegLease } from "./ffmpeg-lease";
import { translateUi } from "./i18n/ui";
import type { planningReviewTarget } from "./planning-review";
import {
  platformApi,
  verifyUploadRequestScope,
  type UploadRequestScope,
} from "./platform-api";
import { assertReviewRevision } from "./review-revision";

type Target = NonNullable<ReturnType<typeof planningReviewTarget>>;

function changed() {
  return new Error(translateUi(PLANNING_REVIEW_CHANGED));
}

/** Only an explicit planning request can restore an evicted review. Recreate
 * its exact bytes locally. This path has no analysis, upload or settlement. */
export async function rebuildPlanningReview(
  { asset, proof }: Target,
  scope: UploadRequestScope,
  signal: AbortSignal,
  checkpoint: () => void,
  progress: (stage: string) => void,
  onOriginal?: (asset: Target["asset"], source: Blob, version: string) => void
) {
  function check() {
    signal.throwIfAborted();
    checkpoint();
  }
  check();
  const copy = await withFfmpegLease(signal, async () => {
    check();
    let digest: string | undefined;
    const result = await makeFullReviewCopy(
      asset,
      async () => {
        check();
        let version: string | undefined;
        const original = await platformApi.downloadAssetBlob(asset.id, signal, {
          scope,
          expectedBytes: asset.size,
          onVersion: tag => {
            version = analysisSourceVersion(tag);
          },
        });
        check();
        if (
          version !== proof.sourceVersion ||
          !version ||
          original.type !== asset.contentType ||
          original.size !== asset.size
        )
          throw changed();
        onOriginal?.(asset, original, version);
        return original;
      },
      signal,
      progress,
      bytes => {
        digest = directAnalyzerDigest(bytes);
      }
    );
    check();
    if (
      !digest ||
      digest !== proof.reviewedSha256 ||
      result.sourceSize !== asset.size ||
      !asset.duration ||
      !Number.isFinite(result.duration) ||
      Math.abs(result.duration - asset.duration) > 0.15
    )
      throw changed();
    return result;
  });
  // An owner, timeline or Library replacement during the encode invalidates it.
  check();
  await verifyUploadRequestScope(scope);
  await assertReviewRevision(asset, proof, scope, signal, check);
  check();
  return copy;
}
