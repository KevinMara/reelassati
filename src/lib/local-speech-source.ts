import type { Asset } from "@contracts/workspace";
import {
  platformApi,
  verifyUploadRequestScope,
  type UploadRequestScope,
} from "./platform-api";
import { platformApiUrl } from "./runtime";
import { signedMediaIdentity } from "./workspace-media-links";
import { LocalSpeechUnavailable } from "./local-speech-cache";

const RANGE_BYTES = 1024 * 1024;
const incomplete = () =>
  new LocalSpeechUnavailable(
    "The full source could not be read. Refresh your Library and try local transcription again.",
    undefined, "source"
  );

/** Retry an interrupted full response through the same signed file the player
 * uses. Never transfer an account credential to that URL. */
export async function localSpeechSource(
  asset: Asset,
  signal: AbortSignal,
  scope: UploadRequestScope
): Promise<Blob> {
  const sizeKnown = Number.isSafeInteger(asset.size) && asset.size > 0;
  try {
    const blob = await platformApi.downloadAssetBlob(asset.id, signal, {
      scope,
    });
    if (blob.size && (!sizeKnown || blob.size === asset.size)) return blob;
  } catch (error) {
    signal.throwIfAborted();
    if (!(error instanceof TypeError)) throw error;
  }
  signal.throwIfAborted();
  const api = new URL(platformApiUrl("/"), window.location.origin);
  const identity = signedMediaIdentity(asset.url);
  if (
    !sizeKnown ||
    !identity ||
    identity.path !== `/api/media/${encodeURIComponent(asset.id)}` ||
    identity.expires <= Date.now()
  )
    throw incomplete();
  const url = new URL(asset.url, api);
  if (
    url.origin !== api.origin ||
    url.username ||
    url.password ||
    !url.searchParams.get("token")
  )
    throw incomplete();

  const pieces: Blob[] = [];
  let version: string | null = null;
  for (let start = 0; start < asset.size; start += RANGE_BYTES) {
    signal.throwIfAborted();
    await verifyUploadRequestScope(scope);
    const end = Math.min(start + RANGE_BYTES, asset.size) - 1;
    const readFailure = () => {
      signal.throwIfAborted();
      throw incomplete();
    };
    const response = await fetch(url, {
      method: "GET",
      credentials: "omit",
      redirect: "error",
      cache: "no-store",
      headers: { Range: `bytes=${start}-${end}` },
      signal,
    }).catch(readFailure);
    const etag = response.headers.get("etag");
    if (
      response.status !== 206 ||
      response.headers.get("content-range") !==
        `bytes ${start}-${end}/${asset.size}` ||
      !etag ||
      (version !== null && etag !== version)
    ) {
      await response.body?.cancel();
      throw incomplete();
    }
    version = etag;
    const part = await response.blob().catch(readFailure);
    if (part.size !== end - start + 1) throw incomplete();
    pieces.push(part);
  }
  signal.throwIfAborted();
  await verifyUploadRequestScope(scope);
  const complete = new Blob(pieces, { type: asset.contentType });
  if (complete.size !== asset.size) throw incomplete();
  return complete;
}
