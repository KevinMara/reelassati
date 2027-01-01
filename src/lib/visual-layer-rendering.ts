import type { TimelineClip } from "@contracts/workspace";
import { normalizeClipColorLut, type CubeLut } from "@contracts/color-lut";
import { hlgDisplayFilter } from "./render-hlg";
import { colorGradeFilter } from "./color-grade";
import { colorLutFilter } from "./color-lut";
import { visualRenderFilter } from "./visual-rendering";
import { twoViewPanelHeight } from "./two-view-panel";
import {
  terminalVideoPadding,
  type RenderSourceMetadata,
} from "./render-source-probe";

const number = (value: number) => Number(value.toFixed(4));

/** The exact export source chain, before layer compositing. Pixel preflight
 * consumes this same RGBA output; it must not approximate crop, pose or alpha. */
export function visualLayerSourceFilter(
  clip: TimelineClip,
  canvas: { width: number; height: number; frameRate: number },
  options: {
    scope: number;
    registerMatrix?: (matrix: number[]) => string;
    still: boolean;
    /** Verified source swatch for a contained, graded short. */
    canvasColor?: string;
    metadata?: RenderSourceMetadata;
    /** True only when all visible sources can share the SDR BT.709 output. */
    bt709?: boolean;
    colorLuts?: ReadonlyMap<string, CubeLut>;
    /** Select from one continuous FPS clock before expensive visual treatment.
     * PTS is retained so motion curves keep their original phase. */
    frameWindow?: { start: number; count: number };
  }
) {
  const { width, height, frameRate } = canvas;
  const window = options.frameWindow;
  if (
    window &&
    (!Number.isSafeInteger(window.start) ||
      window.start < 0 ||
      !Number.isSafeInteger(window.count) ||
      window.count < 1)
  )
    throw new Error("Invalid source frame window");
  const speed = clip.speed ?? 1;
  const frameAt = (time: number) => Math.ceil(time * frameRate - 1e-7);
  const firstFrame = frameAt(clip.start);
  const frameCount = frameAt(clip.start + clip.duration) - firstFrame;
  // Sample the source on the canvas clock. A sub-frame trim can have no
  // decoded frame *starting* inside it while a source frame still covers it.
  const firstSample =
    clip.inPoint + (firstFrame / frameRate - clip.start) * speed;
  // Native batches retain absolute source PTS (including decoder preroll).
  // FPS chooses frames on one source-relative clock, then frame indexes bound
  // the effect. Resetting STARTPTS or trimming each input batch loses phase at
  // fractional seeks and slow motion, and can omit valid terminal frames.
  // A microsecond clock rounds 2/30 s to 66,667 µs. With round=up that
  // pushes an exactly aligned frame to the next tick and repeats its
  // predecessor. Twelve million ticks/s divides evenly across all export
  // rates (24/25/30/50/60), including their common fractional speed steps.
  // Round the source offset before subtraction so a trim on a frame
  // boundary stays there. Keep round=up for genuine sub-frame starts.
  const sourceTicks = 12_000_000;
  const offsetTicks = Math.round(firstSample * sourceTicks);
  const sample = `settb=1/${sourceTicks},setpts=round((PTS-(${offsetTicks}))/${speed}),fps=${frameRate}:start_time=0:round=up:eof_action=pass`;
  const native = options.metadata?.nativeTransition;
  // Generated transition batches use a millisecond Matroska clock. For
  // example the third frame at 30 fps lands at 67 ms. Rounding up again
  // would play its predecessor twice, even though we have every frame.
  if (native && (window || native.clipId !== clip.id || !clip.transitionHandle ||
      clip.inPoint !== 0 || speed !== 1 || native.frameRate !== frameRate ||
      !Number.isSafeInteger(native.frames) || native.frames < frameCount))
    throw new Error("The native transition no longer matches this timeline.");
  const clock = window
    ? `${sample},trim=start_frame=${window.start}:end_frame=${window.start + window.count}`
    : native
      ? `trim=end_frame=${frameCount},settb=1/${frameRate},setpts=N`
      : `${sample},trim=end_frame=${frameCount}`;
  const grade = colorGradeFilter(clip, options.scope, options.registerMatrix);
  // Pad before the grade so the border and the video pass through exactly
  // the same transform. Untreated intervals keep the original canvas.
  const padColor =
    grade !== "null" && options.canvasColor && /^#[0-9a-f]{6}$/.test(options.canvasColor)
      ? "0x" + options.canvasColor.slice(1)
      : "black@0";
  // A two-view mask is drawn on the browser's displayed picture. FFmpeg's
  // force_original_aspect_ratio uses coded dimensions before setsar=1, so a
  // 1440x1080 / 4:3 SAR picture otherwise loses its top and bottom rows.
  const panel = !options.still && width * 16 === height * 9
    ? twoViewPanelHeight(clip, width, options.metadata?.opaquePicture)
    : undefined;
  // Chrome fits the displayed picture. A camera rotation can invert the
  // pixel ratio, so use the frame's aspect after decoder autorotation.
  const anamorphic = !options.still && options.metadata?.nonSquarePixels;
  const hlg = !options.still && options.metadata?.hlgBt2020;
  const expand = hlg ? hlgDisplayFilter : "";
  const fitHeight = panel ?? (anamorphic ? height : undefined);
  const contain = fitHeight
    ? `scale=w='max(1,min(${width},round(${fitHeight}*dar)))':h='max(1,min(${fitHeight},round(${width}/dar)))'`
    : `scale=${width}:${height}:force_original_aspect_ratio=decrease`;
  // Crop at source size before scaling so an extreme pixel ratio cannot
  // allocate an oversized intermediate image.
  const cover = anamorphic || hlg
    ? `crop=w='max(1,min(iw,round(ih*${width}/${height}/sar)))':h='max(1,min(ih,round(iw*${height}/${width}*sar)))',scale=${width}:${height}${expand}`
    : `scale=${width}:${height}:force_original_aspect_ratio=increase,crop=${width}:${height}`;
  const fit =
    clip.fit === "cover"
      ? cover
      // Pad on the full pixel grid. Subsampled output can round an odd
      // scaled side down, dropping the last row or column of the image.
      : `${contain}${expand},format=rgba,pad=${width}:${height}:(ow-iw)/2:(oh-ih)/2:color=${padColor}`;
  const look = normalizeClipColorLut(clip.colorLut);
  let lut = "";
  if (look && look.amount > 0) {
    const cube = options.colorLuts?.get(look.sha256);
    if (!cube)
      throw new Error(
        "A color look has not loaded. Resolve it before exporting."
      );
    lut = colorLutFilter(look, cube, options.scope) + ",";
  }
  const padding = options.still
    ? ""
    : terminalVideoPadding(clip, options.metadata, frameRate);
  const transform = visualRenderFilter(clip, { width, height }, {
    frameRate,
    firstSample,
  });
  const boundedFade = (value: number) =>
    Math.min(
      clip.duration,
      Math.max(0, Math.min(5, Number.isFinite(value) ? value : 0))
    );
  const fades = [
    clip.fadeIn
      ? `fade=t=in:st=0:d=${number(boundedFade(clip.fadeIn))}:alpha=1`
      : "",
    clip.fadeOut
      ? `fade=t=out:st=${number(Math.max(0, clip.duration - Math.max(0, Math.min(5, Number.isFinite(clip.fadeOut) ? clip.fadeOut : 0))))}:d=${number(boundedFade(clip.fadeOut))}:alpha=1`
      : "",
  ]
    .filter(Boolean)
    .join(",");
  const placement = window
    ? `setpts=PTS+${number(clip.start)}/TB`
    : `settb=1/${frameRate},setpts=PTS+${firstFrame}`;
  // The default 4:2:0 to RGBA path in the shipped core darkens even a
  // constant field. Expand chroma within its 2x2 block at source size.
  // Keep the fit and any later geometric resampling independent.
  const unpack = hlg ? "" : options.bt709 && options.metadata?.bt709Sdr && !options.still
    ? "scale=in_color_matrix=bt709:in_range=tv:out_range=full:flags=neighbor+full_chroma_int+accurate_rnd,format=rgba,"
    : "format=rgba,";
  // When the verified AV1 stream ends between output ticks, fps can discard
  // its last picture. Retain the endpoint before sampling, then bound the
  // result to the original half-open edit as usual.
  const endpoint = padding && options.metadata?.av1Picture && !window
    ? "tpad=stop_mode=clone:stop_duration=1," : "";
  return `${endpoint}${clock},${unpack}${fit},setsar=1,${padding}${lut}${grade}${transform ? `,${transform}` : ""}${fades ? `,${fades}` : ""},${placement}`;
}
