import sequences from "./bundled-sequences-data.json";
import { normalizeVisual } from "./clip-visual";
import { exportFrameRates } from "./export-settings";
import type { Asset, EditProject, TimelineClip } from "./workspace";

export const bundledSequences = sequences;
export type BundledSequence = (typeof sequences)[number];

/** Resolve immutable stock identities into the current brand's editable project. */
export function instantiateBundledSequence(
  base: EditProject,
  sequence: BundledSequence,
  assets: ReadonlyMap<string, Asset>
): EditProject {
  const frameRate = exportFrameRates.find(rate => rate === sequence.frameRate);
  if (!frameRate) throw new Error("Unsupported sequence frame rate.");
  const clips: TimelineClip[] = sequence.clips.map((placement, index) => {
    const asset = assets.get(placement.catalogId);
    if (asset?.catalog?.id !== placement.catalogId || asset.status !== "ready")
      throw new Error("A stock clip is missing from the sequence.");
    if (
      !asset.duration ||
      placement.outPoint > asset.duration + 0.001 ||
      placement.inPoint < 0 ||
      placement.outPoint <= placement.inPoint ||
      placement.speed < 0.25 ||
      placement.speed > 4
    )
      throw new Error("A stock clip has incompatible source timing.");
    return {
      id: `${base.id}-clip-${index + 1}`,
      assetId: asset.id,
      label: asset.name,
      track: "video",
      lane: placement.lane,
      primaryFootage: placement.lane === 1,
      inPoint: placement.inPoint,
      outPoint: placement.outPoint,
      start: placement.start,
      duration: placement.duration,
      speed: placement.speed,
      locked: false,
      muted: true,
      color: placement.lane === 1 ? "#6F5AD8" : "#38757E",
      fit: "contain",
      ...("grade" in placement ? placement.grade : {}),
      visual: normalizeVisual({
        scale: "scale" in placement ? placement.scale : 1,
        flipX: placement.flipX,
        blendMode: placement.blendMode,
      }),
    };
  });
  return {
    ...base,
    clips,
    frameRate,
    aspectRatio: "16:9",
    platform: "youtube",
    title: sequence.name,
    template: sequence.id,
    duration: Math.max(...clips.map(clip => clip.start + clip.duration)),
  };
}
