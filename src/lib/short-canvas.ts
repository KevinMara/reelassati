import type { Asset, EditProject, TimelineClip } from "@contracts/workspace";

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

// Saved on the source clip so ordinary history, Undo and ripple cuts carry
// the choice. Never paint a different project, a new angle or a partial gap.
export function shortCanvas(project: EditProject, assets: Asset[]) {
  if (
    !project.clips.some(c => c.canvasMatch) ||
    project.aspectRatio !== "9:16" ||
    project.template !== "blank" ||
    project.editStyleTemplate ||
    !project.transcript.length ||
    project.clips.some(c => c.track === "overlay")
  )
    return;
  const shots = project.clips
    .filter(c => c.track === "video")
    .sort((a, b) => a.start - b.start);
  const match = shots[0]?.canvasMatch;
  if (
    !match ||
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
  if (match.prepared) {
    if (
      asset.projectId !== project.id ||
      !asset.parentAssetId ||
      asset.parentAssetId !== match.prepared.parentId ||
      shots[0].id !== match.prepared.clipId ||
      !/^project-auto-short-[0-9a-f]{40}$/.test(project.id) ||
      !/^clip-project-short-[0-9a-f]{32}$/.test(shots[0].id)
    )
      return;
  } else if (shots[0].id !== "clip-" + project.id) return;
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
      clip.exposure ||
      clip.temperature ||
      clip.tint ||
      clip.highlights ||
      clip.shadows ||
      clip.whites ||
      clip.blacks ||
      clip.brightness ||
      clip.contrast ||
      clip.saturation ||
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
