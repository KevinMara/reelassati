import {
  analysisSourceVersion,
  type SourceAnalysis,
} from "@contracts/source-analysis";
import type { Asset } from "@contracts/workspace";
import { translateUi } from "./i18n/ui";
import {
  requestLibraryVideoRange,
  type UploadRequestScope,
} from "./platform-api";

/** Check on an explicit run only. A stale/free quote must fail closed instead
 * of buying another review. Never download the recording to validate a tag. */
export async function assertReviewRevision(
  asset: Asset,
  receipt: SourceAnalysis,
  scope: UploadRequestScope,
  signal: AbortSignal,
  checkpoint: () => void
) {
  const check = () => {
    signal.throwIfAborted();
    checkpoint();
    return true;
  };
  check();
  const response = await requestLibraryVideoRange(
    asset.id,
    0,
    0,
    signal,
    scope,
    check
  );
  try {
    check();
    const headers = response.headers;
    if (
      response.status !== 206 ||
      headers.get("Content-Range") !== "bytes 0-0/" + asset.size ||
      (headers.has("Content-Length") &&
        headers.get("Content-Length") !== "1") ||
      headers.get("Content-Type") !== asset.contentType ||
      analysisSourceVersion(headers.get("ETag")) !== receipt.sourceVersion
    )
      throw new Error(
        translateUi(
          "Your edit changed. Please try again with the current timeline."
        )
      );
  } finally {
    await response.body?.cancel();
  }
  check();
}
