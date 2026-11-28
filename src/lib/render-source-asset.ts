import type { Asset } from "@contracts/workspace";
import { sharedCatalogMediaPath } from "@contracts/shared-media-catalog";
import { platformApi } from "./platform-api";
import {
  recoverCatalogRequest,
  verifyCatalogFile,
} from "./shared-catalog-import";
import { platformApiUrl } from "./runtime";

/** Load the immutable catalog source in bounded transfers. Private uploads
 * retain their normal owner-scoped route. Never mount a partial stock file. */
export async function loadRenderSource(
  asset: Asset,
  signal: AbortSignal
): Promise<Blob> {
  signal.throwIfAborted();
  const item = asset.catalog;
  if (
    !item ||
    asset.provenance ||
    asset.variantGroupId !== `shared-catalog:${item.id}`
  )
    return platformApi.downloadAssetBlob(asset.id, signal);
  const media = item.media;
  if (
    item.id !== `stock-${media.sha256.slice(0, 24)}` ||
    !Number.isSafeInteger(media.bytes) ||
    media.bytes <= 0
  )
    throw new Error("The saved stock source has invalid metadata.");
  const chunkSize = 4 * 1024 * 1024;
  const parts: Blob[] = [];
  for (let start = 0; start < media.bytes; start += chunkSize) {
    const end = Math.min(start + chunkSize, media.bytes) - 1;
    const part = await recoverCatalogRequest(async () => {
      const response = await fetch(
        platformApiUrl(sharedCatalogMediaPath(item.id)) +
          `?part=${start}-${end}`,
        {
          headers: { Range: `bytes=${start}-${end}` },
          credentials: "omit",
          signal,
        }
      );
      if (!response.ok)
        throw Object.assign(
          new Error("The stock source could not be loaded."),
          { status: response.status }
        );
      const expected = response.status === 200 ? media.bytes : end - start + 1;
      if (
        (response.status !== 206 && response.status !== 200) ||
        (response.status === 200 && start > 0)
      )
        throw new Error("The stock source returned an unexpected range.");
      const blob = await response.blob();
      if (blob.size !== expected)
        throw Object.assign(new Error("The stock transfer was interrupted."), {
          status: 502,
        });
      return blob;
    }, signal);
    parts.push(part);
    if (part.size === media.bytes) break;
  }
  const blob = new Blob(parts, { type: media.contentType });
  try {
    await verifyCatalogFile(blob, media, signal);
  } catch (error) {
    signal.throwIfAborted();
    throw new Error(
      "The downloaded stock footage did not match its saved source.",
      { cause: error }
    );
  }
  return blob;
}
