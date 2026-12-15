import type { Asset, EditProject, TimelineClip } from "@contracts/workspace";
import { isNumericGrade } from "@contracts/grade-only";
import { effectiveTimelineClips } from "@contracts/timeline-mixer";

export type CanvasMatch = NonNullable<TimelineClip["canvasMatch"]>;

export function shortSource(asset: Asset) {
  const { id, status, kind, createdAt, width, height, size, duration } = asset;
  if (
    status !== "ready" ||
    kind !== "video" ||
    !id ||
    !createdAt ||
    !width ||
    !height ||
    !duration ||
    width / height < 1.6 ||
    ![width, height, size, duration].every(n => Number.isFinite(n) && n > 0)
  )
    return;
  return JSON.stringify([id, createdAt, size, width, height, duration]);
}

export function darkNeutral(rgb: number[]) {
  const min = Math.min(...rgb),
    max = Math.max(...rgb);
  return min >= 12 && max <= 90 && max - min <= 40;
}

function validGrade(clip: TimelineClip, match: CanvasMatch) {
  const controls = {
    brightness: clip.brightness ?? 0,
    contrast: clip.contrast ?? 1,
    saturation: clip.saturation ?? 1,
    exposure: clip.exposure ?? 0,
    temperature: clip.temperature ?? 0,
    tint: clip.tint ?? 0,
    highlights: clip.highlights ?? 0,
    shadows: clip.shadows ?? 0,
    whites: clip.whites ?? 0,
    blacks: clip.blacks ?? 0,
  };
  // Only Auto-edit's measured derivative can carry a grade. Keep the
  // original short's untouched-source requirement during preparation.
  return match.prepared
    ? isNumericGrade(controls)
    : Object.entries(controls).every(
        ([key, n]) => n === (key === "contrast" || key === "saturation" ? 1 : 0)
      );
}

// Saved on the source clip so ordinary history, Undo and ripple cuts carry
// the choice. Never paint a different project, a new angle or a partial gap.
export function shortCanvas(project: EditProject, assets: Asset[]) {
  if (
    !project.clips.some(c => c.canvasMatch) ||
    project.aspectRatio !== "9:16" ||
    project.template !== "blank" ||
    project.editStyleTemplate ||
    !project.transcript.length
  )
    return;
  const shots = effectiveTimelineClips(project)
    .filter(c => c.track === "video")
    .sort((a, b) => a.start - b.start);
  const match = shots[0]?.canvasMatch;
  if (
    !match ||
    project.clips.some(
      c => c.track === "overlay" && (!match.prepared || !c.graphic || c.assetId)
    ) ||
    match.projectId !== project.id ||
    typeof match.enabled !== "boolean" ||
    !Number.isFinite(match.from) ||
    !Number.isFinite(match.to) ||
    typeof match.color !== "string" ||
    !/^#[0-9a-f]{6}$/.test(match.color) ||
    !darkNeutral(
      [1, 3, 5].map(i => parseInt(match.color.slice(i, i + 2), 16))
    ) ||
    match.from !== shots[0].inPoint ||
    match.to !== shots.at(-1)?.outPoint
  )
    return;
  const asset = assets.find(a => a.id === shots[0].assetId);
  if (
    !asset ||
    !match.source ||
    shortSource(asset) !== match.source ||
    !(match.from >= 0 && match.to <= asset.duration!)
  )
    return;
  const origin = match.sourceProjectId ?? project.id;
  if (
    match.sourceProjectId !== undefined &&
    (typeof match.sourceProjectId !== "string" ||
      !/^project-[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(project.id) ||
      (!match.prepared && !/^project-short-[0-9a-f]{32}$/.test(origin)))
  )
    return;
  if (match.prepared) {
    // An interval-only adjustment keeps the original ID on the adjusted
    // piece and adds a "-before" piece. Require that original to survive.
    const anchor = match.prepared.clipId;
    if (
      asset.projectId !== origin ||
      !asset.parentAssetId ||
      asset.parentAssetId !== match.prepared.parentId ||
      !shots.some(c => c.id === anchor) ||
      typeof shots[0].id !== "string" ||
      (shots[0].id !== anchor &&
        !(
          shots[0].id.startsWith(anchor + "-") &&
          shots[0].id.endsWith("-before")
        )) ||
      !/^project-auto-short-[0-9a-f]{40}$/.test(origin) ||
      !/^clip-project-short-[0-9a-f]{32}$/.test(anchor)
    )
      return;
  } else if (shots[0].id !== "clip-" + origin) return;
  let time = 0,
    sourceTime = match.from;
  for (const clip of shots) {
    if (
      clip.assetId !== asset.id ||
      clip.fit !== "contain" ||
      clip.hidden ||
      clip.visual ||
      clip.graphic ||
      clip.fadeIn ||
      clip.fadeOut ||
      clip.shotTransition ||
      clip.transitionHandle ||
      clip.colorLut ||
      (clip.speed ?? 1) !== 1 ||
      !validGrade(clip, match) ||
      JSON.stringify(clip.canvasMatch) !== JSON.stringify(match) ||
      ![clip.duration, clip.inPoint, clip.outPoint, clip.start].every(
        Number.isFinite
      ) ||
      !(
        clip.duration > 0 &&
        clip.inPoint >= sourceTime &&
        Math.abs(clip.start - time) < 1e-6 &&
        Math.abs(clip.outPoint - clip.inPoint - clip.duration) < 1e-6
      )
    )
      return;
    time += clip.duration;
    sourceTime = clip.outPoint;
  }
  return Math.abs(time - project.duration) < 1e-6 ? match : undefined;
}

export function shortCanvasColor(project: EditProject, assets: Asset[]) {
  const match = shortCanvas(project, assets);
  return match?.enabled ? match.color : undefined;
}

export function setShortCanvas(
  project: EditProject,
  assets: Asset[],
  expected: CanvasMatch,
  enabled: boolean
) {
  if (
    JSON.stringify(shortCanvas(project, assets)) !== JSON.stringify(expected) ||
    project.clips.some(c => c.track === "video" && c.locked)
  )
    return;
  return {
    ...project,
    clips: project.clips.map(c =>
      c.track === "video" ? { ...c, canvasMatch: { ...expected, enabled } } : c
    ),
  };
}
