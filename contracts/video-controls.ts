export const VIDEO_DELIVERY_MISMATCH =
  "We couldn’t verify the requested video format, length and audio. No video was saved.";

/** The public URL is passed to the generator. Do not fetch it on behalf of
 * the caller. A provider can still reject an expired or inaccessible URL. */
export function frameUrlError(value: string) {
  if (!value.trim()) return null;
  try {
    const url = new URL(value.trim());
    if (url.protocol !== "https:") return "Reference frames must use HTTPS.";
    const host = url.hostname.replace(/\.+$/, "");
    if (
      url.username ||
      url.password ||
      !host.includes(".") ||
      host.includes(":") ||
      /\.(?:localhost|local|internal|home|lan|test|invalid)$/.test(host) ||
      /^(?:0|10|127|169\.254|192\.168|172\.(?:1[6-9]|2\d|3[01])|100\.(?:6[4-9]|[7-9]\d|1[01]\d|12[0-7])|22[4-9]|23\d|24\d|25[0-5])\./.test(
        host
      )
    )
      return "Use a public HTTPS image URL, not a local or private address.";
    return null;
  } catch {
    return "Enter a valid public HTTPS image URL.";
  }
}

/** Keep the new-scene draft intact when changing modes. Its frame URLs
 * must never replace a saved video's reference on a continuation. */
export function clipControls(
  mode: "new" | "continue",
  seconds: number,
  frames: { firstFrameUrl: string; lastFrameUrl: string },
  capabilities: { videoGeneration: boolean; videoContinuation?: boolean }
) {
  const continuing = mode === "continue";
  const minimum = continuing ? 4 : 3;
  return {
    minimum,
    duration: Math.max(minimum, seconds),
    firstFrameUrl: continuing ? "" : frames.firstFrameUrl.trim(),
    lastFrameUrl: continuing ? "" : frames.lastFrameUrl.trim(),
    videoReady: continuing
      ? (capabilities.videoContinuation ?? capabilities.videoGeneration)
      : capabilities.videoGeneration,
  };
}
