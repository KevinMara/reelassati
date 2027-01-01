import { sha256 } from "@noble/hashes/sha2.js";
import { bytesToHex, utf8ToBytes } from "@noble/hashes/utils.js";
import type { BrandKit, EditProject } from "./workspace";

export const PLANNING_SOURCE_PROOF = "review-inputs-v1";
export type ReviewInput = { assetId: string; recordId: string };
export type PlanningSourceProof = {
  version: typeof PLANNING_SOURCE_PROOF;
  clock: string;
  records: ReviewInput[];
  copy?: string;
};

/** Private transport field, never model input or proof of ownership.
 * Bind the saved timeline before local tail/retake preparation, not the
 * generated timeline. Keep prompt and Style choices free to change. */
export function planningSourceProof(
  project: EditProject,
  brand: BrandKit,
  inputs: ReviewInput[],
  copy?: string
): PlanningSourceProof {
  const sources = new Map(inputs.map(r => [r.assetId, r.recordId]));
  const ordered = new Set<string>();
  const placements = [];
  for (const clip of project.clips) {
    if (clip.assetId && sources.has(clip.assetId)) ordered.add(clip.assetId);
    placements.push([
      clip.id,
      clip.assetId,
      clip.track,
      clip.lane ?? 1,
      clip.start,
      clip.duration,
      clip.inPoint,
      clip.outPoint,
      clip.speed ?? 1,
      clip.volume ?? 1,
      !!clip.hidden,
      !!clip.muted,
      !!clip.locked,
    ]);
  }
  const clock = bytesToHex(
    sha256(
      utf8ToBytes(
        JSON.stringify([
          PLANNING_SOURCE_PROOF,
          project.id,
          project.platform,
          project.aspectRatio,
          project.duration,
          placements,
          (project.trackSettings ?? []).map(t => [
            t.kind,
            t.number,
            t.gain ?? 1,
            !!t.soloPicture,
            !!t.soloSound,
          ]),
          brand.name,
          brand.voice,
          brand.audience,
          brand.font,
          brand.primaryColor,
          brand.accentColor,
          brand.captionPreset,
          brand.safeZone,
          brand.audioDucking,
        ])
      )
    )
  );
  return {
    version: PLANNING_SOURCE_PROOF,
    clock,
    records: Array.from(ordered, assetId => ({
      assetId,
      recordId: sources.get(assetId)!,
    })),
    ...(copy ? { copy } : {}),
  };
}
