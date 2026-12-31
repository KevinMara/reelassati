import type { Asset } from "@contracts/workspace";
import {
  requestLibraryVideoRange,
  verifyUploadRequestScope,
  type UploadRequestScope,
} from "./platform-api";

const mime = (type: string) => type.split(";")[0].trim().toLowerCase();
const strong = (tag: string | null): tag is string =>
  tag !== null && /^"[\x21\x23-\x7e\x80-\xff]+"$/.test(tag);

function readFailure(error: unknown) {
  return error instanceof TypeError ||
    (error instanceof DOMException && error.name === "NetworkError");
}

/** Memory-only recovery of a previously finalized Library movie. No upload,
 * generation, persistent partial files or retries of authorization failures. */
export async function downloadLibraryVideo(
  asset: Pick<Asset, "id" | "size" | "contentType">,
  signal: AbortSignal,
  scope: UploadRequestScope,
  current: () => boolean,
  onProgress?: (percent: number) => void
): Promise<Blob> {
  const { id, size, contentType } = asset;
  const check = () => {
    signal.throwIfAborted();
    if (!current()) throw new Error("Unavailable");
  };
  if (!Number.isSafeInteger(size) || size < 1) throw new Error("Unavailable");
  const chunks: Uint8Array<ArrayBuffer>[] = [];
  let received = 0;
  let reported = 0;
  let version: string | undefined;
  for (let attempt = 0; attempt < 2; attempt++) {
    check();
    const response = await requestLibraryVideoRange(
      id, received, size - 1, signal, scope, current
    );
    const headers = response.headers;
    const tag = headers.get("etag");
    const length = headers.get("content-length");
    const range = headers.get("content-range");
    const partial = response.status === 206;
    // A server ignoring Range can still return a complete original file.
    // Never combine that response with a prefix. A suffix must match the
    // original strong ETag and the entire remaining interval, byte for byte.
    const expected = `bytes ${received}-${size - 1}/${size}`;
    if (
      signal.aborted || !current() || !response.body ||
      mime(headers.get("content-type") ?? "") !== mime(contentType) ||
      (partial || length !== null) && length !== String(size - received) ||
      (partial ? range !== expected : response.status !== 200 || range !== null) ||
      (attempt > 0 && (!partial || !strong(tag) || tag !== version))
    ) {
      await response.body?.cancel().catch(() => undefined);
      check();
      throw new Error("Unavailable");
    }
    const reader = response.body.getReader();
    try {
      for (;;) {
        signal.throwIfAborted();
        let part: ReadableStreamReadResult<Uint8Array>;
        try {
          part = await reader.read();
        } catch (error) {
          check();
          if (
            attempt || !readFailure(error) || !partial || !strong(tag) ||
            !received || received >= size
          ) throw error;
          version = tag;
          break;
        }
        if (part.done) {
          if (received !== size) throw new Error("Unavailable");
          check();
          await verifyUploadRequestScope(scope);
          check();
          return new Blob(chunks, { type: contentType });
        }
        received += part.value.byteLength;
        if (received > size) throw new Error("Unavailable");
        chunks.push(new Uint8Array(part.value));
        // A resumed request covers only the suffix. Keep one counter across
        // both responses and leave completion to the verified download link.
        const percent = Math.min(99, Math.floor(100 * received / size));
        if (onProgress && percent > reported) {
          check();
          reported = percent;
          onProgress(percent);
        }
      }
    } finally {
      await reader.cancel().catch(() => undefined);
      reader.releaseLock();
    }
  }
  throw new Error("Unavailable");
}
