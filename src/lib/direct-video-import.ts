import type { Asset } from "@contracts/workspace";
import { readMp4VideoTimingByRange } from "@contracts/analysis-proxy";
import { getUiLocale, translateUi } from "./i18n/ui";
import {
  socialVideoSource,
  SOCIAL_VIDEO_UNAVAILABLE,
  type SocialVideoProvider,
} from "@contracts/social-video";
import {
  directVideoType,
  validateDirectVideoUrl,
  PUBLIC_VIDEO_MAX_BYTES,
  PUBLIC_VIDEO_MAX_SECONDS,
  PUBLIC_VIDEO_TIMEOUT_MS,
  DIRECT_VIDEO_HELP,
} from "@contracts/public-video";
import {
  platformApi,
  captureUploadRequestScope,
  verifyUploadRequestScope,
  type UploadRequestScope,
} from "./platform-api";

/** Only the social resolver's unavailable response offers the original-file
 * route. Authentication, cancellation and upload failures are separate. */
export class UnavailableSocialPost extends Error {
  readonly provider: SocialVideoProvider;

  constructor(provider: SocialVideoProvider) {
    super(SOCIAL_VIDEO_UNAVAILABLE);
    this.provider = provider;
  }
}

export const INVALID_VIDEO_ORIGINAL =
  "Choose a playable MP4, MOV or WebM file up to 120 seconds and 256 MB.";

export type VideoOnlyChoice = File | "keep" | undefined;
export class VideoImportCancelled extends Error {}

/** Inspect a locally owned blob; loadeddata proves a decodable picture, not just a declared MIME. */
export async function probePlayableVideo(
  blob: Blob,
  signal?: AbortSignal
): Promise<{ duration: number; width: number; height: number }> {
  signal?.throwIfAborted();
  const objectUrl = URL.createObjectURL(blob);
  const video = document.createElement("video");
  try {
    return await new Promise((resolve, reject) => {
      const cleanup = () => {
        clearTimeout(timer);
        signal?.removeEventListener("abort", abort);
        video.onloadeddata = video.onerror = null;
        video.removeAttribute("src");
        video.load();
      };
      const fail = (error: unknown) => {
        cleanup();
        reject(error);
      };
      const abort = () =>
        fail(
          signal?.reason ?? new DOMException("Import cancelled", "AbortError")
        );
      const timer = setTimeout(
        () =>
          fail(
            new Error(
              "The video did not produce a playable picture. Upload a browser-compatible original instead."
            )
          ),
        25_000
      );
      signal?.addEventListener("abort", abort, { once: true });
      video.preload = "auto";
      video.muted = true;
      video.playsInline = true;
      video.onloadeddata = () => {
        const { duration, videoWidth: width, videoHeight: height } = video;
        if (
          !Number.isFinite(duration) ||
          duration <= 0 ||
          duration > PUBLIC_VIDEO_MAX_SECONDS ||
          width <= 0 ||
          height <= 0 ||
          video.readyState < 2
        ) {
          fail(
            new Error(
              `Import a playable video up to ${PUBLIC_VIDEO_MAX_SECONDS} seconds. Upload longer originals directly to Library.`
            )
          );
          return;
        }
        cleanup();
        resolve({ duration, width, height });
      };
      video.onerror = () =>
        fail(
          new Error(
            "This file could not be decoded as video. Upload a browser-compatible original instead."
          )
        );
      video.src = objectUrl;
      video.load();
    });
  } finally {
    URL.revokeObjectURL(objectUrl);
  }
}

export async function fetchDirectVideo(
  value: string,
  signal?: AbortSignal,
  onProgress?: (detail: string) => void,
  scope?: UploadRequestScope
): Promise<{ file: File; duration: number }> {
  const social = socialVideoSource(value);
  const error = social ? null : validateDirectVideoUrl(value);
  if (error) throw new Error(error);
  const url = new URL(value.trim());
  url.hash = "";
  const timeout = AbortSignal.timeout(PUBLIC_VIDEO_TIMEOUT_MS);
  const boundedSignal = signal ? AbortSignal.any([signal, timeout]) : timeout;
  boundedSignal.throwIfAborted();
  let response: Response;
  try {
    response = social
      ? await platformApi.fetchSocialVideo(social.url, boundedSignal, scope)
      : await fetch(url.href, {
          mode: "cors",
          credentials: "omit",
          referrerPolicy: "no-referrer",
          redirect: "error",
          cache: "no-store",
          signal: boundedSignal,
        });
  } catch (cause) {
    boundedSignal.throwIfAborted();
    throw new Error(SOCIAL_VIDEO_UNAVAILABLE, { cause });
  }
  if (
    !response.ok ||
    response.type === "opaque" ||
    response.redirected ||
    !response.body ||
    (!social && response.url && response.url !== url.href)
  ) {
    await response.body?.cancel();
    if (social && response.status === 422)
      throw new UnavailableSocialPost(social.provider);
    throw new Error(SOCIAL_VIDEO_UNAVAILABLE);
  }
  const length = Number(response.headers.get("content-length"));
  if (Number.isFinite(length) && length > PUBLIC_VIDEO_MAX_BYTES) {
    await response.body.cancel();
    throw new Error(
      "Direct video imports are limited to 256 MB. Upload the original to Library instead."
    );
  }
  const chunks: Uint8Array<ArrayBuffer>[] = [];
  const downloadSize = new Intl.NumberFormat(getUiLocale(), {
    style: "unit",
    unit: "megabyte",
    minimumFractionDigits: 1,
    maximumFractionDigits: 1,
  });
  const reader = response.body.getReader();
  let size = 0;
  let prefix = new Uint8Array(0);
  try {
    for (;;) {
      boundedSignal.throwIfAborted();
      const item = await reader.read();
      if (item.done) break;
      size += item.value.byteLength;
      if (size > PUBLIC_VIDEO_MAX_BYTES)
        throw new Error(
          "Direct video imports are limited to 256 MB. Upload the original to Library instead."
        );
      const chunk = new Uint8Array(item.value);
      chunks.push(chunk);
      if (prefix.length < 4096) {
        const next = new Uint8Array(
          Math.min(4096, prefix.length + chunk.length)
        );
        next.set(prefix);
        next.set(chunk.subarray(0, next.length - prefix.length), prefix.length);
        prefix = next;
        if (prefix.length >= 4096 && !directVideoType(prefix))
          throw new Error(
            `The downloaded bytes are not MP4, MOV or WebM video. ${DIRECT_VIDEO_HELP}`
          );
      }
      onProgress?.(translateUi("Downloading video · {{size}}", {
        size: downloadSize.format(size / 1024 / 1024),
      }));
    }
  } finally {
    await reader.cancel().catch(() => undefined);
    reader.releaseLock();
  }
  const type = directVideoType(prefix);
  if (!size || !type)
    throw new Error(
      `The downloaded bytes are not MP4, MOV or WebM video. ${DIRECT_VIDEO_HELP}`
    );
  const extension =
    type === "video/webm" ? "webm" : type === "video/quicktime" ? "mov" : "mp4";
  // No external URL, host, signed query or fragment is persisted in asset metadata.
  const file = new File(chunks, `Imported video.${extension}`, { type });
  onProgress?.(translateUi("Checking video duration and playback…"));
  const metadata = await probePlayableVideo(file, boundedSignal);
  boundedSignal.throwIfAborted();
  return { file, duration: metadata.duration };
}

export function privateVideoSaveProgress(percent: number) {
  return translateUi("Saving private video · {{progress}}", {
    progress: (percent / 100).toLocaleString(getUiLocale(), { style: "percent" }),
  });
}

async function checkOriginal(file: File, signal?: AbortSignal) {
  signal?.throwIfAborted();
  try {
    if (!file.size || file.size > PUBLIC_VIDEO_MAX_BYTES) throw new Error();
    const type = directVideoType(
      new Uint8Array(await file.slice(0, 4096).arrayBuffer())
    );
    if (!type) throw new Error();
    const original = file.type === type
      ? file
      : new File([file], file.name, { type, lastModified: file.lastModified });
    const metadata = await probePlayableVideo(original, signal);
    return { file: original, ...metadata };
  } catch (cause) {
    signal?.throwIfAborted();
    throw new Error(INVALID_VIDEO_ORIGINAL, { cause });
  }
}

export async function importDirectVideo(
  value: string,
  options: {
    signal?: AbortSignal;
    scope?: UploadRequestScope;
    onProgress?: (detail: string) => void;
    original?: File;
    onVideoOnly?: (signal: AbortSignal) => Promise<VideoOnlyChoice>;
  } = {}
): Promise<Asset> {
  const scope = options.scope ?? (await captureUploadRequestScope());
  // The page stays in the input only. Never fetch the URL again, or attach
  // it to the private asset, when the user explicitly supplies the file.
  const original = options.original;
  if (original && !socialVideoSource(value))
    throw new Error(SOCIAL_VIDEO_UNAVAILABLE);
  if (original)
    options.onProgress?.(translateUi("Checking video duration and playback…"));
  let local = original ? await checkOriginal(original, options.signal) : undefined;
  let media = local ??
    (await fetchDirectVideo(value, options.signal, options.onProgress, scope));
  const social = !original && socialVideoSource(value);
  if (social && media.file.type === "video/mp4") {
    const file = media.file;
    const timing = await readMp4VideoTimingByRange(file.size, (offset, length) => {
      options.signal?.throwIfAborted();
      return file.slice(offset, offset + length).arrayBuffer();
    });
    options.signal?.throwIfAborted();
    // Unknown metadata is not evidence of a missing track. A confirmed
    // video-only rendition needs a decision before it reaches Library.
    if (timing?.audioDuration === null) {
      if (!options.onVideoOnly) throw new UnavailableSocialPost(social.provider);
      await verifyUploadRequestScope(scope);
      const signal = options.signal ?? new AbortController().signal;
      signal.throwIfAborted();
      const choice = await options.onVideoOnly(signal);
      signal.throwIfAborted();
      if (!choice) throw new VideoImportCancelled("Import cancelled");
      if (choice !== "keep") {
        options.onProgress?.(translateUi("Checking video duration and playback…"));
        local = await checkOriginal(choice, signal);
        media = local;
      }
    }
  }
  options.signal?.throwIfAborted();
  await verifyUploadRequestScope(scope);
  options.signal?.throwIfAborted();
  const asset = await platformApi.uploadAsset(
    media.file,
    "video",
    percent => options.onProgress?.(privateVideoSaveProgress(percent)),
    undefined,
    { scope, signal: options.signal }
  );
  options.signal?.throwIfAborted();
  await verifyUploadRequestScope(scope);
  options.signal?.throwIfAborted();
  return {
    ...asset,
    duration: media.duration,
    ...(local ? { width: local.width, height: local.height } : {}),
  };
}
