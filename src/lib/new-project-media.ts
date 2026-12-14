import type { Asset, EditProject } from "@contracts/workspace";
import { resolveVideoMetadata } from "./media-metadata";

type Picture = Pick<Asset, "width" | "height" | "duration">;
type Source = Asset | File;

export interface ImportMeasurements {
  aspectRatio?: EditProject["aspectRatio"];
  metadata: Map<Source, Picture>;
}

function shape({
  width,
  height,
}: Picture): EditProject["aspectRatio"] | undefined {
  if (
    !width ||
    !height ||
    !Number.isSafeInteger(width) ||
    !Number.isSafeInteger(height) ||
    width < 1 ||
    height < 1
  )
    return;
  return width === height ? "1:1" : width > height ? "16:9" : "9:16";
}

function imageSize(url: string, signal: AbortSignal): Promise<Picture> {
  return new Promise((resolve, reject) => {
    const image = new Image();
    const stop = () => {
      image.onload = image.onerror = null;
      signal.removeEventListener("abort", cancel);
      image.removeAttribute("src");
    };
    const cancel = () => {
      stop();
      reject(signal.reason ?? new Error("Image dimensions unavailable"));
    };
    image.onload = () => {
      const width = image.naturalWidth,
        height = image.naturalHeight;
      stop();
      resolve({ width, height });
    };
    image.onerror = cancel;
    signal.addEventListener("abort", cancel, { once: true });
    image.src = url;
  });
}

/** Read the displayed size. A phone video can store landscape pixels with a
 * portrait display matrix. The browser has already applied that orientation.
 * Avoid rotating its reported dimensions a second time. */
async function measure(source: Source, signal: AbortSignal): Promise<Picture> {
  const local = !("kind" in source);
  const url = local ? URL.createObjectURL(source) : source.url;
  try {
    signal.throwIfAborted();
    if (local ? source.type.startsWith("image/") : source.kind === "image")
      return await imageSize(url, signal);
    const video = await resolveVideoMetadata(
      {
        id: "",
        name: source.name,
        kind: "video",
        status: "ready",
        size: source.size,
        url,
        createdAt: "",
        contentType: local ? source.type : source.contentType,
      },
      signal
    );
    return {
      width: video.width,
      height: video.height,
      duration:
        !local &&
        source.duration &&
        source.duration > 0 &&
        Number.isFinite(source.duration)
          ? source.duration
          : video.duration,
    };
  } finally {
    if (local) URL.revokeObjectURL(url);
  }
}

/** Only a fresh media handoff may supply a canvas hint. Mixed or unknown
 * pictures retain the editor's existing default. Audio carries no canvas.
 * Probe one source at a time and bound the whole batch, including stills. */
export async function measureNewProjectMedia(
  sources: readonly Source[],
  template: string,
  intent: URLSearchParams,
  signal: AbortSignal
): Promise<ImportMeasurements> {
  const metadata = new Map<Source, Picture>();
  if (
    template !== "blank" ||
    ["platform", "aspectRatio", "format", "template", "savedStyle"].some(key =>
      intent.has(key)
    )
  )
    return { metadata };
  if (typeof AbortSignal.any !== "function" || typeof AbortSignal.timeout !== "function")
    return { metadata };
  const probing = AbortSignal.any([signal, AbortSignal.timeout(6500)]);
  const shapes = new Set<ImportMeasurements["aspectRatio"]>();
  for (const source of sources) {
    signal.throwIfAborted();
    const library = "kind" in source;
    if (
      library
        ? !["image", "video", "export"].includes(source.kind)
        : source.type.startsWith("audio/")
    )
      continue;
    let size: Picture = {};
    try {
      probing.throwIfAborted();
      size = await measure(source, probing);
      if (shape(size)) metadata.set(source, size);
    } catch {
      signal.throwIfAborted();
      // A stale preview URL must not break a previously usable Library item.
      // Existing records contain display dimensions, never raw rotation tags.
      if (library) size = source;
    }
    shapes.add(shape(size));
  }
  signal.throwIfAborted();
  return {
    aspectRatio: shapes.size === 1 ? [...shapes][0] : undefined,
    metadata,
  };
}
