import { imageContainer } from "@contracts/image-container";
import { editableImage } from "@contracts/image-edit";
import type { Asset } from "@contracts/workspace";
import {
  captureUploadRequestScope,
  platformApi,
  verifyUploadRequestScope,
} from "./platform-api";
import type { quoteWorkspace } from "./quote-workspace";

// The preview and the edit refer to identical bytes. Never fetch a URL
// saved in a project or submit the browser's copy to the generation API.
export async function imageEditSource(
  asset: Asset,
  quotedFor: ReturnType<typeof quoteWorkspace>,
  signal: AbortSignal
) {
  if (!editableImage(asset)) throw new Error("Unsupported source image");
  const scope = await captureUploadRequestScope();
  if (
    scope.ownerEmail !== quotedFor.ownerEmail ||
    scope.brandId !== quotedFor.brandId
  )
    throw new Error("Image workspace changed");
  const blob = await platformApi.downloadAssetBlob(asset.id, signal, {
    scope,
    maxBytes: asset.size,
  });
  signal.throwIfAborted();
  if (blob.size !== asset.size || blob.type !== asset.contentType)
    throw new Error("Source image changed");
  const bytes = await blob.arrayBuffer();
  signal.throwIfAborted();
  if (imageContainer(new Uint8Array(bytes)) !== asset.contentType)
    throw new Error("Unsupported source image");
  const digest = await crypto.subtle.digest("SHA-256", bytes);
  const sourceSha256 = Array.from(new Uint8Array(digest), b =>
    b.toString(16).padStart(2, "0")
  ).join("");
  await verifyUploadRequestScope(scope);
  signal.throwIfAborted();
  const url = URL.createObjectURL(blob);
  const release = () => URL.revokeObjectURL(url);
  signal.addEventListener("abort", release, { once: true });
  try {
    const image = new Image();
    image.src = url;
    await image.decode();
    signal.throwIfAborted();
    await verifyUploadRequestScope(scope);
    signal.throwIfAborted();
  } catch (error) {
    signal.removeEventListener("abort", release);
    if (!signal.aborted) release();
    throw error;
  }
  return {
    id: asset.id,
    size: asset.size,
    createdAt: asset.createdAt,
    url,
    scope,
    sourceSha256,
  };
}
