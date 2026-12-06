import roots from "./native-transition-data.json";
import expanded from "./native-fusion-expanded.json";
import shutterGraphs from "./native-fusion-shutter.json";
import gainGraphs from "./native-fusion-gain.json";
import zoomGraphs from "./native-fusion-zoom.json";
import directionalGraphs from "./native-fusion-directional.json";
import maskGraphs from "./native-fusion-masks.json";
import lumaWipeGraphs from "./native-fusion-luma-wipes.json";
import refractionGraphs from "./native-fusion-refraction.json";
import splitWhips from "./native-fusion-split-whips.json";
import { isNativePixelId, pixelIds, pixelProgram, type NativePixelId } from "./native-pixel-transitions";
import { shutterDefinitions, shutterIds, type NativeShutterId } from "./native-shutter-transitions";
import motionRoots from "./native-motion-data.json";
import { isNativeMatteId, matteDefinition, nativeMattes, type NativeMatteId } from "./native-motion-mattes";
import { compileMotionCropProgram } from "../scripts/lib/motion-curves.mjs";
import { compileFusionFrameProgram } from "../scripts/lib/fusion-frame-program.mjs";
import {
  readNativeFrameProgram,
  type NativeFrameProgram,
} from "./native-frame-program";

export type NativeTransitionId =
  | NativePixelId
  | NativeMatteId
  | NativeShutterId
  | keyof typeof gainGraphs
  | keyof typeof zoomGraphs
  | keyof typeof directionalGraphs
  | keyof typeof maskGraphs
  | keyof typeof lumaWipeGraphs
  | keyof typeof refractionGraphs
  | keyof typeof splitWhips
  | keyof typeof expanded
  | "stretch"
  | "slide"
  | "zoom"
  | "grid"
  | "push-left"
  | "push-right"
  | "push-up"
  | "push-down"
  | "box-from-right"
  | "box-from-left"
  | "scale-exchange"
  | "motion-wipe-up"
  | "motion-wipe-down";
export const nativeTransitionIds: readonly NativeTransitionId[] = [
  ...pixelIds,
  "stretch",
  "slide",
  "zoom",
  "grid",
  "push-left",
  "push-right",
  "push-up",
  "push-down",
  "box-from-right",
  "box-from-left",
  "scale-exchange",
  "motion-wipe-up",
  "motion-wipe-down",
  ...(Object.keys(expanded) as (keyof typeof expanded)[]),
  ...shutterIds,
  ...(Object.keys(gainGraphs) as (keyof typeof gainGraphs)[]),
  ...(Object.keys(zoomGraphs) as (keyof typeof zoomGraphs)[]),
  ...(Object.keys(directionalGraphs) as (keyof typeof directionalGraphs)[]),
  ...(Object.keys(maskGraphs) as (keyof typeof maskGraphs)[]),
  ...(Object.keys(lumaWipeGraphs) as (keyof typeof lumaWipeGraphs)[]),
  ...(Object.keys(refractionGraphs) as (keyof typeof refractionGraphs)[]),
  ...(Object.keys(splitWhips) as (keyof typeof splitWhips)[]),
  ...(Object.keys(nativeMattes) as NativeMatteId[]),
];
export const nativeTransitionDefinitions = {
  "diagonal-wipe-up": {
    name: "Diagonal wipe up", inputOrder: ["outgoing", "incoming"], intentionalEmptyMidpoint: false,
    description: "A diagonal edge sweeps upward across two fixed shots. Use to reveal a second angle or comparison without moving or scaling the footage.",
  },
  "diagonal-wipe-down": {
    name: "Diagonal wipe down", inputOrder: ["incoming", "outgoing"], intentionalEmptyMidpoint: false,
    description: "A diagonal edge sweeps downward, replacing the first shot while preserving the framing of both shots.",
  },
  "circle-draw-wipe": {
    name: "Drawn circle wipe", inputOrder: ["incoming", "outgoing"], intentionalEmptyMidpoint: false,
    description: "A curved stroke draws a circle, then expands around the center to reveal the next shot. Use with a subject near the center and room for the visible stroke.",
  },
  "radial-rings-wipe": {
    name: "Radial rings wipe", inputOrder: ["incoming", "outgoing"], intentionalEmptyMidpoint: false,
    description: "Expanding curved bands reveal sections of the next shot around the center. Use for an intentional graphic reveal with room around the main subject.",
  },
  "before-after-divider-wipe": {
    name: "Before/after divider wipe", inputOrder: ["incoming", "outgoing"], intentionalEmptyMidpoint: false,
    description: "A moving white divider reveals the second picture while both shots stay fixed. Use with aligned footage for a before-and-after comparison.",
  },
  "split-panel-wipe": {
    name: "Split panel wipe", inputOrder: ["outgoing", "incoming"], intentionalEmptyMidpoint: false,
    description: "Three vertical panels reveal the next shot in succession. The outer panels move sideways and the center panel drops from the top.",
  },
  "vertical-columns-wipe": {
    name: "Alternating vertical columns", inputOrder: ["incoming", "outgoing"], intentionalEmptyMidpoint: false,
    description: "Six columns reveal the next shot from alternating top and bottom edges while both pictures stay fixed.",
  },
  "luma-wipe-from-left": {
    name: "Luma wipe from left", inputOrder: ["outgoing", "incoming"], intentionalEmptyMidpoint: false,
    description: "The next shot fades in at the left edge, then sweeps across the frame while both shots stay fixed.",
  },
  "luma-wipe-from-right": {
    name: "Luma wipe from right", inputOrder: ["outgoing", "incoming"], intentionalEmptyMidpoint: false,
    description: "The next shot enters from the right and sweeps left while both shots stay fixed.",
  },
  "luma-wipe-from-top": {
    name: "Luma wipe from top", inputOrder: ["outgoing", "incoming"], intentionalEmptyMidpoint: false,
    description: "The next shot enters from the top and sweeps down while both shots stay fixed.",
  },
  "luma-wipe-from-bottom": {
    name: "Luma wipe from bottom", inputOrder: ["outgoing", "incoming"], intentionalEmptyMidpoint: false,
    description: "The next shot enters from the bottom and sweeps up while both shots stay fixed.",
  },
  "luma-blinds-left-to-right": {
    name: "Left-to-right blinds", inputOrder: ["outgoing", "incoming"], intentionalEmptyMidpoint: false,
    description: "Vertical bands fill from left to right with a short blended finish. Use for an intentional segmented reveal.",
    defaultDuration: 0.8,
  },
  "luma-blinds-bottom-to-top": {
    name: "Bottom-to-top blinds", inputOrder: ["outgoing", "incoming"], intentionalEmptyMidpoint: false,
    description: "Horizontal bands open in succession from the bottom and blend into the next shot.",
    defaultDuration: 0.8,
  },
  "luma-blinds-opening": {
    name: "Opening blinds", inputOrder: ["outgoing", "incoming"], intentionalEmptyMidpoint: false,
    description: "Eight narrow openings widen in parallel to reveal the next shot across the frame.",
    defaultDuration: 0.8,
  },
  "glass-dissolve": {
    name: "Glass dissolve", inputOrder: ["outgoing", "incoming"], intentionalEmptyMidpoint: false,
    description: "Moving bands of refraction bend both pictures as the first shot dissolves into the next.",
    defaultDuration: 0.8,
  },
  "layered-panel-reveal": {
    name: "Layered panel reveal", inputOrder: ["outgoing", "incoming"], intentionalEmptyMidpoint: false,
    description: "Dark and light panels sweep over the cut and clear to reveal the next shot. Use for a deliberate graphic change of scene.",
    defaultDuration: 1.2,
  },
  "split-diagonal-whip": {
    name: "Split diagonal whip left", inputOrder: ["outgoing", "incoming"], intentionalEmptyMidpoint: false,
    description: "The picture whips left on a diagonal through the cut. The center panel follows a separate wrap path with motion blur.",
  },
  "split-diagonal-whip-reverse": {
    name: "Split diagonal whip right", inputOrder: ["outgoing", "incoming"], intentionalEmptyMidpoint: false,
    description: "The picture whips right on a diagonal through the cut. The center panel follows a separate wrap path with motion blur.",
  },
  "mosaic-cut-fast": {
    name: "Quick mosaic cut", inputOrder: ["outgoing", "incoming"], intentionalEmptyMidpoint: false,
    description: "A short burst of square pixels conceals a hard cut. The outgoing shot coarsens for eight source frames and the incoming picture resolves in six. Use for a quick digital accent.",
  },
  "mosaic-cut-normal": {
    name: "Mosaic cut", inputOrder: ["outgoing", "incoming"], intentionalEmptyMidpoint: false,
    description: "The outgoing picture breaks into a square grid over fourteen source frames. The second shot comes into focus over eleven. Use at a deliberate change of subject.",
  },
  "mosaic-cut-slow": {
    name: "Slow mosaic cut", inputOrder: ["outgoing", "incoming"], intentionalEmptyMidpoint: false,
    description: "A gradual square mosaic obscures the cut and clears over thirteen source frames. Use when the interruption can occupy a full beat; keep text outside the effect.",
  },
  "streak-pan-down-diagonal": {
    name: "Diagonal pan · down", inputOrder: ["outgoing", "incoming"], intentionalEmptyMidpoint: false,
    description: "A tiled picture travels diagonally up and right as the shots blend. A brief angled streak carries the movement. Use to follow a diagonal camera pan.",
  },
  "streak-pan-up-diagonal": {
    name: "Diagonal pan · up", inputOrder: ["outgoing", "incoming"], intentionalEmptyMidpoint: false,
    description: "The shots blend during a diagonal down-right move with wrapped picture edges and a short angled streak. Use when the camera or subject already moves on that diagonal.",
  },
  "streak-whip-down": {
    name: "Streak whip · down", inputOrder: ["incoming", "outgoing"], intentionalEmptyMidpoint: false,
    description: "The picture rushes upward through mirrored repeats as the shots cross. Use for a fast downward camera move between shots with matching framing.",
  },
  "streak-whip-up": {
    name: "Streak whip · up", inputOrder: ["incoming", "outgoing"], intentionalEmptyMidpoint: false,
    description: "The picture sweeps downward through reflected repeats and resolves on the second shot. Use to continue a fast upward camera movement.",
  },
  "streak-whip-left": {
    name: "Streak whip · left", inputOrder: ["incoming", "outgoing"], intentionalEmptyMidpoint: false,
    description: "A fast rightward image sweep with mirrored edges, a horizontal streak and a dissolve. Use across a leftward whip-pan cut.",
  },
  "streak-whip-right": {
    name: "Streak whip · right", inputOrder: ["incoming", "outgoing"], intentionalEmptyMidpoint: false,
    description: "A fast leftward image sweep with mirrored edges, a horizontal streak and a dissolve. Use across a rightward whip-pan cut.",
  },
  "focus-rush-in": {
    name: "Focus rush in", inputOrder: ["incoming", "outgoing"], intentionalEmptyMidpoint: false,
    description: "The outgoing picture enlarges behind a rapidly growing incoming frame. A short centered radial streak emphasizes the arrival. Use to move from a wide shot to a matching detail.",
  },
  "focus-rush-out": {
    name: "Focus rush out", inputOrder: ["outgoing", "incoming"], intentionalEmptyMidpoint: false,
    description: "The outgoing picture shrinks over an enlarged incoming shot that settles to full frame. Use to reveal the surroundings of a centered subject.",
  },
  "focus-slide": {
    name: "Sliding focus exchange", inputOrder: ["incoming", "outgoing"], intentionalEmptyMidpoint: false,
    description: "Both shots travel laterally at changing scales. The picture trails radially as the incoming shot takes over. Use across a moving subject or a directional scene change.",
  },
  "focus-spin": {
    name: "Spinning focus dissolve", inputOrder: ["outgoing", "incoming"], intentionalEmptyMidpoint: false,
    description: "The two pictures dissolve while the frame rotates, zooms and briefly streaks around the center. Use on a motivated turn or an explicitly requested energetic change.",
  },
  "vertical-card-exchange": {
    name: "Rising card exchange",
    inputOrder: ["incoming", "outgoing"],
    intentionalEmptyMidpoint: false,
    description: "The incoming shot rises from below as a smaller card over the receding outgoing picture, then expands. A sliver of the incoming shot is visible from the start. Use for a deliberate card reveal where a framed edge suits the footage.",
  },
  "zoom-out-return": {
    name: "Pullback and return",
    inputOrder: ["incoming", "outgoing"],
    intentionalEmptyMidpoint: false,
    description: "Both pictures ease back from full scale as they dissolve. The incoming picture returns to full size. Use for a gentle change of subject with space around the center.",
  },
  "deep-zoom-dissolve": {
    name: "Deep zoom dissolve",
    inputOrder: ["incoming", "outgoing"],
    intentionalEmptyMidpoint: false,
    description: "The outgoing frame pushes toward a threefold enlargement. The incoming frame pulls back from the same enlargement through a centered dissolve. Use on center-matched subjects and keep small text outside the transition.",
  },
  ...shutterDefinitions,
  ...Object.fromEntries(Object.keys(gainGraphs).map(id => {
    const pivot = id.slice("mirror-flash-".length).replaceAll("-", " ");
    return [id, {
      name: "Mirror flash · " + pivot,
      inputOrder: ["outgoing", "incoming"] as const,
      intentionalEmptyMidpoint: false,
      description: "Both shots shrink into a mirrored grid around the " + pivot + " pivot. The image brightens across the cut and returns to normal. Use for an explicitly requested flash or energetic tiled transition.",
    }];
  })) as Record<keyof typeof gainGraphs, { name: string; inputOrder: readonly ["outgoing","incoming"]; intentionalEmptyMidpoint: false; description: string }>,
  ...(Object.fromEntries((Object.keys(nativeMattes) as NativeMatteId[]).map(id => [id, matteDefinition(id)])) as Record<NativeMatteId, ReturnType<typeof matteDefinition>>),
  "stretch-wide": { name: "Wide stretch dissolve", inputOrder: ["outgoing", "incoming"], intentionalEmptyMidpoint: false, description: "The full picture stretches horizontally to six times its width at the cut while the shots blend. Use a clear center subject and avoid stretching faces or readable text." },
  "rotate-pull": { name: "Turning pullback", inputOrder: ["outgoing", "incoming"], intentionalEmptyMidpoint: false, description: "The outgoing shot turns through half a rotation and pulls back, exposing a border, as the incoming shot settles upright. Use for an intentional rotating reveal." },
  "rotate-push": { name: "Turning push-in", inputOrder: ["outgoing", "incoming"], intentionalEmptyMidpoint: false, description: "A fast half-turn and roughly threefold push-in fill the frame before settling on the upright incoming shot. Reserve for a requested spin or matching camera rotation." },
  "fold-y": { name: "Horizontal mirror bands", inputOrder: ["outgoing", "incoming"], intentionalEmptyMidpoint: false, description: "The two shots compress vertically into thin mirrored horizontal bands through the dissolve, then unfold. Use for an explicit graphic interruption." },
  "fold-x": { name: "Vertical mirror bands", inputOrder: ["outgoing", "incoming"], intentionalEmptyMidpoint: false, description: "Both shots compress horizontally into mirrored vertical strips at the center of the dissolve, then expand. Keep away from dialogue and small type." },
  "fold-left": { name: "Left-anchored mirror bands", inputOrder: ["outgoing", "incoming"], intentionalEmptyMidpoint: false, description: "Mirrored vertical strips fold around a left-hand pivot through the cut. Use when a graphic fold deliberately follows leftward composition." },
  "fold-right": { name: "Right-anchored mirror bands", inputOrder: ["outgoing", "incoming"], intentionalEmptyMidpoint: false, description: "Mirrored vertical strips fold around a right-hand pivot through the cut. Use when a graphic fold deliberately follows rightward composition." },
  "tile-right": { name: "Mirrored drift right", inputOrder: ["outgoing", "incoming"], intentionalEmptyMidpoint: false, description: "Both pictures pull back to one fifth scale in mirrored tiles and travel right through the dissolve. Use only for an intentional moving mosaic with clear subjects." },
  "tile-left": { name: "Mirrored drift left", inputOrder: ["outgoing", "incoming"], intentionalEmptyMidpoint: false, description: "Both pictures pull back to one fifth scale in mirrored tiles and travel left through the dissolve. Use only for an intentional moving mosaic with clear subjects." },
  "tile-up": { name: "Mirrored drift up", inputOrder: ["outgoing", "incoming"], intentionalEmptyMidpoint: false, description: "Both pictures pull back to one fifth scale in mirrored tiles and travel up through the dissolve. Use only for an intentional moving mosaic with clear subjects." },
  "tile-down": { name: "Mirrored drift down", inputOrder: ["outgoing", "incoming"], intentionalEmptyMidpoint: false, description: "Both pictures pull back to one fifth scale in mirrored tiles and travel down through the dissolve. Use only for an intentional moving mosaic with clear subjects." },
  "motion-wipe-up": {
    name: "Eased wipe up",
    inputOrder: ["outgoing", "incoming"],
    intentionalEmptyMidpoint: false,
    description:
      "The next shot is revealed from bottom to top while both pictures stay fixed. Preserves the source crop curves, including their acceleration and slowdown. Use for an intentional upward reveal or before/after comparison; no black interval.",
  },
  "motion-wipe-down": {
    name: "Eased wipe down",
    inputOrder: ["outgoing", "incoming"],
    intentionalEmptyMidpoint: false,
    description:
      "The next shot is revealed from top to bottom while both pictures stay fixed. Preserves the source crop curve, including its acceleration and slowdown. Use for an intentional downward reveal or before/after comparison; no black interval.",
  },
  stretch: {
    name: "Elastic stretch",
    inputOrder: ["outgoing", "incoming"],
    description:
      "Both shots stretch horizontally around the center while the picture dissolves. Keeps a full picture throughout.",
    intentionalEmptyMidpoint: false,
  },
  slide: {
    name: "Slide through black",
    inputOrder: ["incoming", "outgoing"],
    description:
      "Both shots slide right out of frame, switch during an intentional black midpoint, and return. Avoid when continuous picture is required.",
    intentionalEmptyMidpoint: true,
  },
  zoom: {
    name: "Measured zoom dissolve",
    inputOrder: ["incoming", "outgoing"],
    description:
      "A small accelerating push on the outgoing shot blends into the incoming shot as it settles from a slight tiled zoom-out. Use for a motivated forward movement, not a hard whip.",
    intentionalEmptyMidpoint: false,
  },
  grid: {
    name: "Mirrored grid dissolve",
    inputOrder: ["incoming", "outgoing"],
    description:
      "Both shots pull back into mirrored image tiles and dissolve before returning to full frame. A pronounced graphic effect; use only when repeated reflected picture suits the content.",
    intentionalEmptyMidpoint: false,
  },
  "push-left": {
    name: "Accelerated push left",
    inputOrder: ["outgoing", "incoming"],
    description:
      "The outgoing shot moves left as the incoming shot enters from the right, accelerating through the cut and easing to rest. Use for a motivated leftward continuation; preserves the authored curves and source compositing.",
    intentionalEmptyMidpoint: false,
  },
  "push-right": {
    name: "Accelerated push right",
    inputOrder: ["incoming", "outgoing"],
    description:
      "The outgoing shot moves right as the incoming shot enters from the left, accelerating through the cut and easing to rest. Use for a motivated rightward continuation; preserves the authored curves and source compositing.",
    intentionalEmptyMidpoint: false,
  },
  "push-up": {
    name: "Accelerated push up",
    inputOrder: ["outgoing", "incoming"],
    description:
      "The outgoing shot moves upward as the incoming shot enters from below, accelerating through the cut and easing to rest. Use for a motivated upward continuation, not a default transition quota.",
    intentionalEmptyMidpoint: false,
  },
  "push-down": {
    name: "Accelerated push down",
    inputOrder: ["incoming", "outgoing"],
    description:
      "The outgoing shot moves downward as the incoming shot enters from above, accelerating through the cut and easing to rest. Use for a motivated downward continuation, not a default transition quota.",
    intentionalEmptyMidpoint: false,
  },
  "box-from-right": {
    name: "Picture reveal from right",
    inputOrder: ["incoming", "outgoing"],
    description:
      "The next shot enters from the right as a small centered picture over the outgoing shot, then expands to fill the frame. Use to introduce a distinct example or result; do not cover important detail or add unrelated text during the reveal.",
    intentionalEmptyMidpoint: false,
  },
  "box-from-left": {
    name: "Picture reveal from left",
    inputOrder: ["incoming", "outgoing"],
    description:
      "The next shot enters from the left as a small centered picture over the outgoing shot, then expands to fill the frame. Use to introduce a distinct example or result; do not cover important detail or add unrelated text during the reveal.",
    intentionalEmptyMidpoint: false,
  },
  "scale-exchange": {
    name: "Centered picture exchange",
    inputOrder: ["incoming", "outgoing"],
    description:
      "The outgoing shot shrinks while the next shot grows from the center over it. The authored composition reveals a black border around the shrinking pictures. Use only when that deliberate framed look fits the brief, never when uninterrupted full-frame picture is required.",
    intentionalEmptyMidpoint: false,
  },
} as const;
const cache = new Map<string, NativeFrameProgram>();
const fusionSources = { ...roots, ...expanded, ...shutterGraphs, ...gainGraphs, ...zoomGraphs, ...directionalGraphs, ...maskGraphs, ...lumaWipeGraphs, ...refractionGraphs, ...splitWhips };
/** Re-evaluate the authored native curves on the actual effect clock. Do not
 * scale a fixed list of poses or substitute a generic animation. */
export function nativeTransitionProgram(
  id: NativeTransitionId,
  frames: number,
  fps: number
) {
  if (!Object.hasOwn(nativeTransitionDefinitions, id))
    throw new Error("Unknown native transition");
  const key = `${id}:${frames}:${fps}`;
  let program = cache.get(key);
  if (!program) {
    if (!Number.isInteger(frames) || frames < 2 || frames > 18000)
      throw new Error("Invalid native transition clock");
    program = readNativeFrameProgram(
      isNativePixelId(id) ? pixelProgram(id, frames, fps) : isNativeMatteId(id)
        ? {
            schema: "reel-native-frame-program-v1", frames, fps, inputs: ["input-0", "input-1"],
            output: "node-0", admission: "requires-renderer-and-native-parity",
            nodes: [{ id: "node-0", kind: "matte", a: "input-0", b: "input-1", matteId: id,
              samples: Array.from({ length: frames }, (_, i) => ({ mix: i / (frames - 1) })) }],
          }
        : id === "motion-wipe-up" || id === "motion-wipe-down"
        ? compileMotionCropProgram(motionRoots[id], { frames, fps })
        : compileFusionFrameProgram(fusionSources[id], {
          frames,
          fps,
          // Resolve confirms the remaining 315 reference frames contain only
          // the settled incoming shot. Preserve the active authored motion.
          sourceClock: id === "layered-panel-reveal" ? { frames: 378, lastFrame: 62 } : undefined,
        })
    );
    if (cache.size >= 32) cache.delete(cache.keys().next().value!);
    cache.set(key, program);
  }
  return program;
}
