import type { Asset } from "@contracts/workspace";
import { verifyExportContainer } from "./export-verification";
import type { UploadRequestScope } from "./platform-api";
import { downloadLibraryVideo } from "./library-video-transfer";

const mime = (type: string) => type.split(";")[0].trim().toLowerCase();

export function libraryVideoFormat(asset: Asset) {
  if (
    asset.status !== "ready" ||
    (asset.kind !== "video" && asset.kind !== "export") ||
    !Number.isSafeInteger(asset.size) ||
    asset.size <= 0
  )
    return;
  switch (mime(asset.contentType)) {
    case "video/mp4":
      return "mp4";
    case "video/webm":
      return "webm";
  }
}

function filename(name: string, format: "mp4" | "webm") {
  const stem = name
    .replace(/[<>:"/\\|?*\p{Cc}\u202a-\u202e\u2066-\u2069]/gu, "_")
    .trim()
    .replace(/\.(?:mp4|mov|webm|m4v)$/i, "")
    .replace(/^[.\s]+|[.\s]+$/g, "");
  const safe =
    !stem || /^(?:con|prn|aux|nul|com\d|lpt\d)(?:\.|$)/i.test(stem)
      ? "REELASSATI"
      : stem;
  return safe + "." + format;
}

/** Re-read finalized bytes using the signed-in workspace. The preview URL can
 * expire and the original local render may lack server-applied markings. */
export async function prepareLibraryVideoDownload(
  asset: Asset,
  scope: UploadRequestScope,
  signal: AbortSignal,
  current: () => boolean,
  onProgress?: (percent: number) => void
) {
  const format = libraryVideoFormat(asset);
  signal.throwIfAborted();
  if (!format || !current()) throw new Error("Unavailable");
  const blob = await downloadLibraryVideo(asset, signal, scope, current, onProgress);
  signal.throwIfAborted();
  if (blob.size !== asset.size || mime(blob.type) !== mime(asset.contentType))
    throw new Error("Unavailable");
  // Only copy the header, even for long, high-resolution videos.
  const header = new Uint8Array(await blob.slice(0, 65536).arrayBuffer());
  verifyExportContainer(header, format);
  signal.throwIfAborted();
  if (!current()) throw new Error("Unavailable");
  const url = URL.createObjectURL(blob);
  signal.addEventListener("abort", () => URL.revokeObjectURL(url), {
    once: true,
  });
  return { url, name: filename(asset.name, format), format };
}
