import type { FFmpeg } from "@ffmpeg/ffmpeg";
import type { Asset } from "@contracts/workspace";
import type { CubeLut } from "@contracts/color-lut";
import type { ExportFrameRate } from "@contracts/export-settings";
import {
  nativeTransitionInput,
  type NativeTransitionRecipe,
} from "@contracts/native-transitions";
import {
  nativeTransitionDefinitions,
  nativeTransitionProgram,
} from "@contracts/native-transition-program";
import { encodeNativeFrameProgram } from "./native-frame-encoding";
import { nativeGraphicClock } from "./native-graphic-clock";
import { visualLayerSourceFilter } from "./visual-layer-rendering";
import { visualRenderFilter } from "./visual-rendering";
import { sourceClockArguments, type RenderSourceMetadata } from "./render-source-probe";

type FrameSize = { width: number; height: number };

// Animate inside a shared fitted picture. Baking the surrounding canvas into
// both inputs would move the letterbox bars across the other shot during a zoom.
export function fittedTransitionSize(
  recipe: NativeTransitionRecipe,
  canvas: FrameSize,
  metadata: ReadonlyMap<string, RenderSourceMetadata>
): FrameSize {
  const pictures = (["outgoing", "incoming"] as const).map(role => {
    const clip = nativeTransitionInput(recipe, role);
    if (
      clip.fit === "cover" ||
      !clip.assetId ||
      visualRenderFilter(clip, canvas)
    )
      return;
    return metadata.get(clip.assetId)?.opaquePicture;
  });
  const [a, b] = pictures;
  if (!a || !b || a.width * b.height !== b.width * a.height) return canvas;
  const scale = Math.min(canvas.width / a.width, canvas.height / a.height);
  return {
    width: Math.max(1, Math.round(a.width * scale)),
    height: Math.max(1, Math.round(a.height * scale)),
  };
}

/** Decode the same composed input treatment used by ordinary export, then
 * execute the authored two-input graph. Source clocks and original audio stay
 * on the original clips; the generated intermediate is silent picture only. */
export async function renderNativeTransition(
  ffmpeg: FFmpeg,
  recipe: NativeTransitionRecipe,
  options: {
    assets: Asset[];
    filenames: ReadonlyMap<string, string>;
    sourceMetadata: ReadonlyMap<string, RenderSourceMetadata>;
    colorLuts: ReadonlyMap<string, CubeLut>;
    width: number;
    height: number;
    frameRate: ExportFrameRate;
    prefix: string;
    signal: AbortSignal;
    onProgress?: (frame: number, total: number) => void;
  }
) {
  const { signal, frameRate: fps } = options;
  const { width, height } = fittedTransitionSize(
    recipe,
    options,
    options.sourceMetadata
  );
  const frames = Math.max(2, Math.ceil(recipe.duration * fps - 1e-8));
  // Cover exactly the source samples visible on the half-open canvas.
  // A fractional start can leave an extra local frame for the preview
  // encoder. It must not read beyond the authorized source handles.
  const visible = nativeGraphicClock(recipe.start, recipe.duration, fps).frames;
  const program = nativeTransitionProgram(recipe.reference.id, frames, fps);
  const roles = nativeTransitionDefinitions[recipe.reference.id].inputOrder;
  const frameBytes = width * height * 4,
    batchSize = Math.max(1, Math.min(12, Math.floor(16_000_000 / frameBytes)));
  const cache = new Map<
    string,
    { start: number; count: number; bytes: Uint8Array }
  >();
  const temporary = new Set<string>();
  async function load(role: "outgoing" | "incoming", frame: number) {
    frame = Math.min(frame, visible - 1);
    let batch = cache.get(role);
    if (!batch || frame < batch.start || frame >= batch.start + batch.count) {
      signal.throwIfAborted();
      const span = nativeTransitionInput(recipe, role),
        asset = options.assets.find(a => a.id === span.assetId);
      const path = span.assetId && options.filenames.get(span.assetId);
      if (!asset || !path || asset.kind !== "video" || asset.status !== "ready")
        throw new Error("A native transition source is unavailable");
      const count = Math.min(batchSize, visible - frame);
      const file = `${options.prefix}-${role}.rgba`;
      temporary.add(file);
      const source = options.sourceMetadata.get(asset.id);
      const filter = visualLayerSourceFilter(
        { ...span, start: recipe.start },
        { width, height, frameRate: fps },
        {
          scope: role === "outgoing" ? 9001 : 9002,
          still: false,
          // Match the displayed picture without changing batch timing.
          metadata: source?.nonSquarePixels || source?.hlgBt2020
            ? { hasAudio: source.hasAudio, nonSquarePixels: source.nonSquarePixels, hlgBt2020: source.hlgBt2020 }
            : undefined,
          colorLuts: options.colorLuts,
          frameWindow: { start: frame, count },
        }
      );
      const args = [
        "-v",
        "error",
        "-y",
        "-copyts",
        "-start_at_zero",
        "-noaccurate_seek",
        "-ss",
        String(span.inPoint),
      ];
      if (asset.catalog?.alpha === true) args.push("-c:v", "libvpx-vp9");
      args.push(
        ...(source?.av1Picture ? [] : sourceClockArguments(source)),
        "-i",
        source?.av1Picture ?? path,
        "-an",
        "-vf",
        `${filter},setpts=PTS-STARTPTS`,
        "-frames:v",
        String(count),
        "-pix_fmt",
        "rgba",
        "-f",
        "rawvideo",
        file
      );
      const code = await ffmpeg.exec(args);
      signal.throwIfAborted();
      if (code !== 0)
        throw new Error(
          "A native transition source frame could not be decoded"
        );
      const bytes = await ffmpeg.readFile(file);
      await ffmpeg.deleteFile(file);
      temporary.delete(file);
      if (typeof bytes === "string" || bytes.length !== count * frameBytes)
        throw new Error("Native transition source handles are incomplete");
      batch = { start: frame, count, bytes };
      cache.set(role, batch);
    }
    const offset = (frame - batch.start) * frameBytes,
      pixels = new Float32Array(frameBytes);
    for (let p = 0; p < width * height; p++) {
      const at = offset + p * 4,
        alpha = batch.bytes[at + 3] / 255;
      // Each shot is flattened over its own canvas. Shared fitted margins are
      // restored only after the two shots have been composed.
      pixels[p * 4] = (batch.bytes[at] / 255) * alpha;
      pixels[p * 4 + 1] = (batch.bytes[at + 1] / 255) * alpha;
      pixels[p * 4 + 2] = (batch.bytes[at + 2] / 255) * alpha;
      pixels[p * 4 + 3] = 1;
    }
    return { width, height, pixels };
  }
  try {
    return await encodeNativeFrameProgram(
      ffmpeg,
      program,
      { width, height },
      {
        prefix: options.prefix,
        outputSize: { width: options.width, height: options.height },
        signal,
        onProgress: options.onProgress,
        loadInputs: async frame => [
          await load(roles[0], frame),
          await load(roles[1], frame),
        ],
      }
    );
  } finally {
    cache.clear();
    for (const file of temporary)
      await ffmpeg.deleteFile(file).catch(() => false);
  }
}
