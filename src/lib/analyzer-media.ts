import { sha256 } from "@noble/hashes/sha2.js";
import { bytesToHex } from "@noble/hashes/utils.js";
import { ANALYSIS_DIRECT_BYTES } from "./analysis-proxy";

/** Optional Optimize comparison only. Hash in bounded chunks without
 * loading another movie, making a request or blocking export on failure. */
export async function analyzerMediaDigest(file: Blob, signal: AbortSignal) {
  if (!file.size || file.size > ANALYSIS_DIRECT_BYTES) return;
  return exportFileDigest(file, signal);
}

/** The renderer already has this file. Keep its exact identity even when a
 * full-length preview is needed for review. */
export async function exportFileDigest(file: Blob, signal: AbortSignal) {
  if (!file.size) return;
  const chunk = 512 * 1024;
  try {
    const hash = sha256.create();
    for (let at = 0; at < file.size; at += chunk) {
      if (signal.aborted) return;
      hash.update(new Uint8Array(await file.slice(at, at + chunk).arrayBuffer()));
    }
    if (!signal.aborted) return bytesToHex(hash.digest());
  } catch {
    return;
  }
}
