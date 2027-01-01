import type { Asset } from "@contracts/workspace";
import { analysisSourceVersion } from "@contracts/source-analysis";
import {
  requestLibraryVideoRange,
  type UploadRequestScope,
} from "./platform-api";
import { reviewWebmPictures } from "./review-webm-index";
import { TIMELINE_MEDIA_LIMITS } from "./timeline-media";
import { translateUi } from "./i18n/ui";

type Pictures = Awaited<ReturnType<typeof reviewWebmPictures>>;
type Sample = { sourceTime: number; url: string };
export type ReviewStrip = (
  asset: Asset,
  times: readonly number[],
  signal: AbortSignal
) => Promise<Sample[]>;

async function decode(
  { width, height, frames }: Pictures,
  signal: AbortSignal
) {
  const scale = Math.min(
    1,
    TIMELINE_MEDIA_LIMITS.thumbnailSide / Math.max(width, height)
  );
  const canvas = document.createElement("canvas");
  canvas.width = Math.round(width * scale);
  canvas.height = Math.round(height * scale);
  const context = canvas.getContext("2d", { alpha: false });
  if (!context || !canvas.width || !canvas.height) return [];
  let failed = false;
  const samples: Sample[] = [];
  const decoder = new VideoDecoder({
    error: () => {
      failed = true;
    },
    output: frame => {
      try {
        if (
          failed ||
          signal.aborted ||
          frame.timestamp !== frames[samples.length]?.time * 1000 ||
          frame.displayWidth !== width ||
          frame.displayHeight !== height
        ) {
          failed = true;
          return;
        }
        context.drawImage(frame, 0, 0, canvas.width, canvas.height);
        const url = canvas.toDataURL("image/jpeg", 0.78);
        if (!url.startsWith("data:image/jpeg;base64,")) failed = true;
        samples.push({ sourceTime: frame.timestamp / 1e6, url });
      } catch {
        failed = true;
      } finally {
        frame.close();
      }
    },
  });
  const close = () => {
    if (decoder.state !== "closed") decoder.close();
  };
  signal.addEventListener("abort", close, { once: true });
  try {
    signal.throwIfAborted();
    decoder.configure({ codec: "vp8", codedWidth: width, codedHeight: height });
    for (const { time, data } of frames) {
      decoder.decode(
        new EncodedVideoChunk({ type: "key", timestamp: time * 1000, data })
      );
    }
    await decoder.flush();
    signal.throwIfAborted();
    return failed || samples.length !== frames.length ? [] : samples;
  } finally {
    signal.removeEventListener("abort", close);
    close();
  }
}

/** Only after the matched review and one-byte revision preflight. No cache,
 * no full-file fallback. The planner still receives untrusted, sparse pictures. */
export function createReviewStrip(
  source: { id: string; version: string },
  scope: UploadRequestScope,
  checkpoint: () => void
) {
  let used = false;
  let rangeUnverified = false;
  const read: ReviewStrip = async (asset, times, signal) => {
    if (
      used ||
      asset.id !== source.id ||
      asset.kind !== "video" ||
      asset.status !== "ready" ||
      asset.contentType !== "video/webm" ||
      asset.size <= TIMELINE_MEDIA_LIMITS.videoBytes ||
      typeof document === "undefined" ||
      typeof VideoDecoder !== "function" ||
      typeof EncodedVideoChunk !== "function"
    )
      return [];
    used = true;
    const current = () => {
      signal.throwIfAborted();
      checkpoint();
      return true;
    };
    let remaining = 2 * 65536 + 3 * 262144;
    const images = await reviewWebmPictures(
      asset,
      times,
      async (offset, length) => {
        current();
        const last = offset + length - 1;
        if (
          !Number.isSafeInteger(last) ||
          offset < 0 ||
          last >= asset.size ||
          length <= 0 ||
          length > 262144 ||
          (remaining -= length) < 0
        )
          throw Error("Unavailable");
        // Decoder failures may omit stills. Once a range is requested its full
        // response must match this revision, even if the request itself rejects.
        rangeUnverified = true;
        const response = await requestLibraryVideoRange(
          asset.id,
          offset,
          last,
          signal,
          scope,
          current
        );
        const h = response.headers;
        const body = response.body;
        const range = "bytes " + offset + "-" + last + "/" + asset.size;
        if (
          response.status !== 206 ||
          !body ||
          h.get("Content-Length") !== String(length) ||
          h.get("Content-Range") !== range ||
          h.get("Content-Type") !== asset.contentType ||
          analysisSourceVersion(h.get("ETag")) !== source.version
        ) {
          await body?.cancel().catch(() => undefined);
          throw Error("Unavailable");
        }
        const reader = body.getReader();
        const bytes = new Uint8Array(length);
        let received = 0;
        try {
          while (true) {
            current();
            const item = await reader.read();
            if (item.done) break;
            bytes.set(item.value, received);
            received += item.value.byteLength;
          }
        } finally {
          await reader.cancel().catch(() => undefined);
          reader.releaseLock();
        }
        current();
        if (received !== length) throw Error("Incomplete range");
        rangeUnverified = false;
        return bytes;
      }
    );
    current();
    return decode(images, signal);
  };
  return {
    read,
    // Optional decoder failures keep the existing gap. A changed revision
    // invalidates the previously checked review before the paid request.
    assertCurrent() {
      checkpoint();
      if (rangeUnverified)
        throw Error(
          translateUi(
            "Your edit changed. Please try again with the current timeline."
          )
        );
    },
  };
}
