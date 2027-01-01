import { getUiLocale, translateUi } from "./i18n/ui";
import { analysisSourceVersion } from "@contracts/source-analysis";
import { AI_CREDIT_COSTS, timedCreditCost } from "@contracts/billing";
import { directAnalyzerDigest } from "@contracts/analyzer-return";
import type { AnalysisProxyDescriptor } from "@contracts/analysis-proxy";
import { renderEngineBytes } from "./render-engine-bytes";
import { FFmpeg, FFFSType } from "@ffmpeg/ffmpeg";
import { VIDEO_ANALYSIS_SCHEMA_VERSION } from "@contracts/video-analysis";
import type { Asset } from "@contracts/workspace";
import {
  PlatformApiError,
  platformApi,
  captureUploadRequestScope,
  type UploadRequestScope,
} from "./platform-api";
import {
  ANALYSIS_DIRECT_BYTES,
  ANALYSIS_PROXY_BYTES,
  analysisProxyArguments,
  analysisProxyVideoBitrate,
  probeAnalysisVideo,
  verifyAnalysisProxy,
} from "./analysis-proxy";

/** Review prose follows the interface. Script writing and transcription have
 * their own language choices. Never translate words quoted from the source. */
export function analyzeReference(
  asset: Asset,
  aspects: readonly string[],
  purpose: "edit" | "script",
  progress: (stage: string) => void,
  signal: AbortSignal,
  scope: UploadRequestScope
) {
  const language = getUiLocale();
  return analyzeMedia(
    asset,
    "instagram",
    `Create an evidence-focused reference brief for ONLY these aspects: ${aspects.join(", ")}. Write the summary, review notes and interval descriptions in ${language}. Preserve quoted source words exactly in their original language. Describe observed shot/action changes and relevant style or sound with source timestamps. Keep summary, visualEvidence, audioEvidence, captionNote and audioNote factual. Put score bands, editorial estimates and suggestions only in their dedicated assessment fields. Distinguish observations from unknowns. Exact font, color values, camera settings, sound identity and audio levels remain unknown unless measured. Do not copy dialogue, melody or copyrighted assets. If the video cannot be inspected, say so; never invent a style.`,
    progress,
    signal,
    scope,
    language,
    purpose === "edit"
  );
}

/** Caller has selected an owned source and accepted its measured analysis cost. */
export async function analyzeMedia(
  asset: Asset,
  platform: string,
  focus?: string,
  onProgress?: (stage: string) => void,
  signal?: AbortSignal,
  requestScope?: UploadRequestScope,
  language = getUiLocale(),
  extractStyle = false,
  onCreditReceipt?: import("./platform-api").UploadRequestOptions["onCreditReceipt"],
  onVerifiedCopy?: (file: Blob, duration: number) => void,
  reviewPurpose?: "analyzer" | "shortlist",
  checkpoint?: import("@contracts/analyzer-checkpoint").AnalysisCheckpoint,
  onOriginal?: (asset: Asset, source: Blob, version: string) => void
) {
  const scope = requestScope ?? (await captureUploadRequestScope());
  const input = {
    schemaVersion: VIDEO_ANALYSIS_SCHEMA_VERSION,
    acceptedCredits: timedCreditCost(asset.duration, AI_CREDIT_COSTS.videoAnalysisPerMinute),
    language,
    extractStyle,
    ...(reviewPurpose ? { reviewPurpose } : {}),
    ...(checkpoint ? { checkpoint } : {}),
    assetId: asset.id,
    platform,
    focus,
    // Legacy backends use this compatibility field for submission under the
    // accepted platform terms. The current backend records the Analyze action,
    // not a separate checkbox declaration or proof of ownership.
    sourceRightsConfirmed: true,
  };
  signal?.throwIfAborted();
  if (asset.size <= ANALYSIS_DIRECT_BYTES) {
    onProgress?.(translateUi("Analyzing {{name}}…", { name: asset.name }));
    let directReceipt:
      import("@contracts/credit-receipt").CreditReceipt | undefined;
    try {
      const result = await platformApi.analyzeVideo(
        input,
        signal,
        scope,
        receipt => {
          directReceipt = receipt;
        }
      );
      onCreditReceipt?.(directReceipt);
      return result;
    } catch (error) {
      // A rejected-size request has not purchased an analysis. Never repeat other paid failures.
      if (!(error instanceof PlatformApiError) || error.status !== 413 || directReceipt) {
        onCreditReceipt?.(directReceipt);
        throw error;
      }
    }
  }

  let temporaryAssetId: string | undefined;
  try {
    let sourceVersion: string | undefined;
    const analysisProxy: AnalysisProxyDescriptor = { version: "full-frame-v1" };
    const { file, sourceSize, duration, hasAudio: sourceAudio } = await makeFullReviewCopy(asset, async () => {
      const source = await platformApi.downloadAssetBlob(asset.id, signal, {
        scope, onVersion: tag => { sourceVersion = analysisSourceVersion(tag); },
      });
      if (source.size !== asset.size)
        throw new Error(translateUi("A source file could not be downloaded. Reload your Library and try again."));
      if (sourceVersion && !signal?.aborted) onOriginal?.(asset, source, sourceVersion);
      return source;
    }, signal, onProgress, (bytes, videoFrames, hasAudio) => {
      if (!sourceVersion || extractStyle) return;
      const reviewedSha256 = directAnalyzerDigest(bytes);
      if (reviewedSha256) analysisProxy.lineage = { sourceVersion, reviewedSha256, videoFrames, hasAudio };
    });
    signal?.throwIfAborted();
    onProgress?.(translateUi("Uploading the temporary private analysis copy…"));
    // Upload is intentionally not inserted into the client workspace or timeline.
    // If Cancel occurs during upload, wait for its ID so the server file can still be deleted.
    const uploaded = await platformApi.uploadAsset(
      file,
      "video",
      undefined,
      undefined,
      { scope, signal }
    );
    temporaryAssetId = uploaded.id;
    signal?.throwIfAborted();
    // Keep the already-verified local bytes available to this Auto-edit only.
    // An interrupted or mismatched download cannot establish source identity.
    if (sourceSize === asset.size) onVerifiedCopy?.(file, duration);
    onProgress?.(
      sourceAudio
        ? translateUi("Analyzing {{name}} · source frame cadence and complete audio…", { name: asset.name })
        : translateUi("Analyzing {{name}}…", { name: asset.name }) + " · " + translateUi("No audio track")
    );
    return await platformApi.analyzeVideo(
      {
        ...input,
        analysisAssetId: uploaded.id,
        analysisProxy,
      },
      signal,
      scope,
      onCreditReceipt
    );
  } finally {
    if (temporaryAssetId)
      await platformApi
        .deleteAsset(temporaryAssetId, scope)
        .catch(() => undefined);
  }
}

/** Use a single checked path for source analysis and a rendered export.
 * Never sample stills or drop the end to make the byte budget. */
export async function makeFullReviewCopy(
  asset: Pick<Asset,"name">, media: () => Promise<Blob>, signal?: AbortSignal,
  onProgress?: (stage:string)=>void,
  checked?: (bytes: ArrayBuffer, videoFrames: number, hasAudio: boolean) => void
) {
  const ffmpeg = new FFmpeg();
  let wasmUrl = "";
  const cancel = () => ffmpeg.terminate();
  signal?.addEventListener("abort", cancel, { once: true });
  try {
    signal?.throwIfAborted();
    onProgress?.(translateUi("Preparing a full-length analysis copy of {{name}}…", { name: asset.name }));
    const wasm = await renderEngineBytes(signal);
    wasmUrl = URL.createObjectURL(
      new Blob([wasm], { type: "application/wasm" })
    );
    await ffmpeg.load({
      classWorkerURL: new URL("/vendor/render/worker.js", location.origin).href,
      coreURL: new URL("/vendor/render/core.js", location.origin).href,
      wasmURL: wasmUrl,
    });
    signal?.throwIfAborted();
    const source = await media();
    await ffmpeg.createDir("/source");
    await ffmpeg.mount(
      FFFSType.WORKERFS,
      { blobs: [{ name: "media", data: source }] },
      "/source"
    );
    const metadata = await probeAnalysisVideo(ffmpeg, "/source/media");
    let videoBitrate = analysisProxyVideoBitrate(metadata);
    let output: Uint8Array | undefined;
    const progress = ({ time }: { time: number }) => {
      const fraction = Math.max(
        0,
        Math.min(99, Math.floor((time / 1_000_000 / metadata.duration) * 100))
      );
      onProgress?.(
        metadata.hasAudio
          ? translateUi("Preparing full-length analysis · {{percent}}% · source frame cadence, complete audio", { percent: fraction })
          : translateUi("Preparing a full-length analysis copy of {{name}}…", { name: asset.name }) +
            " " + fraction + "% · " + translateUi("No audio track")
      );
    };
    ffmpeg.on("progress", progress);
    try {
      for (let attempt = 0; attempt < 2; attempt++) {
        signal?.throwIfAborted();
        const code = await ffmpeg.exec(
          analysisProxyArguments(metadata, videoBitrate)
        );
        if (code !== 0)
          throw new Error(
            "The full-length analysis copy could not be prepared. Your original file is unchanged."
          );
        const bytes = await ffmpeg.readFile("output.mp4");
        if (typeof bytes === "string" || bytes.length === 0)
          throw new Error("The analysis copy is empty.");
        if (bytes.byteLength <= ANALYSIS_PROXY_BYTES) {
          output = new Uint8Array(bytes);
          break;
        }
        videoBitrate = Math.floor(
          videoBitrate * (ANALYSIS_PROXY_BYTES / bytes.byteLength) * 0.8
        );
      }
    } finally {
      ffmpeg.off("progress", progress);
    }
    if (!output)
      throw new Error(
        "The complete video could not fit the provider's analysis size limit. No section was discarded."
      );
    signal?.throwIfAborted();
    onProgress?.(
      translateUi("Checking every source frame, presentation cadence and full duration…")
    );
    verifyAnalysisProxy(
      metadata,
      await probeAnalysisVideo(ffmpeg, "output.mp4")
    );
    const decoded = await ffmpeg.exec([
      "-v",
      "error",
      "-xerror",
      "-i",
      "output.mp4",
      "-map",
      "0:v:0",
      "-map",
      "0:a?",
      "-f",
      "null",
      "-",
    ]);
    if (decoded !== 0)
      throw new Error(
        "The analysis copy failed its playback check. Your original file is unchanged."
      );
    signal?.throwIfAborted();
    checked?.(output.buffer as ArrayBuffer, metadata.frameTimes.length, metadata.hasAudio);
    const file = new File(
      [output.buffer as ArrayBuffer],
      `Temporary analysis · ${asset.name.replace(/\.[^.]+$/, "")}.mp4`,
      { type: "video/mp4" }
    );
    return {file, duration:metadata.duration, sourceSize:source.size, hasAudio:metadata.hasAudio};
  } finally {
    signal?.removeEventListener("abort", cancel);
    ffmpeg.terminate();
    if (wasmUrl) URL.revokeObjectURL(wasmUrl);
  }
}
