import type { Asset } from "./workspace";

export const IMAGE_EDIT_MAX_BYTES = 8 * 1024 * 1024;
export const IMAGE_EDIT_PATH = "/api/ai/image-edit";

export function editableImage(asset: Asset) {
  return (
    asset.kind === "image" &&
    asset.status === "ready" &&
    !asset.catalog &&
    !asset.stock &&
    asset.size > 0 &&
    asset.size <= IMAGE_EDIT_MAX_BYTES &&
    (asset.contentType === "image/png" || asset.contentType === "image/jpeg")
  );
}

export interface ImageEditRequest {
  recoverOnly?: true;
  requestId: string;
  sourceAssetId: string;
  sourceSha256: string;
  editConfirmed: true;
  acceptedCredits: number;
  prompt: string;
  assetName: string;
  resolution: "1K" | "2K";
  aspectRatio: "1:1" | "4:3" | "3:4" | "16:9" | "9:16";
  rightsConfirmed: true;
  referenceContainsRealPerson: boolean;
  realPersonConsentConfirmed: boolean;
}
