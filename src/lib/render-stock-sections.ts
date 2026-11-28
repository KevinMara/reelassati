import type { EditProject } from "@contracts/workspace";
import { effectiveTimelineClips } from "@contracts/timeline-mixer";

/** Give all cuts a single audio clock. Per-section AAC priming can shift the
 * first frame by 21 ms and truncate the last video frame at 50 fps. */
export function joinStockSectionsArgs(
  duration: number,
  filename: string
): string[] {
  return [
    "-y",
    "-f",
    "concat",
    "-safe",
    "0",
    "-i",
    "sections.txt",
    "-f",
    "lavfi",
    "-t",
    String(duration),
    "-i",
    "anullsrc=r=48000:cl=stereo",
    "-map",
    "0:v:0",
    "-map",
    "1:a:0",
    "-c:v",
    "copy",
    "-c:a",
    "aac",
    "-movflags",
    "+faststart",
    filename,
  ];
}

/** Prevent long stock assemblies from keeping every 4K decoder open at once.
 * Restrict slicing to silent, frame-aligned cuts with static visual treatment. */
export function stockRenderSections(
  project: EditProject,
  fps: number
): EditProject[] {
  const clips = effectiveTimelineClips(project);
  const total = Math.round(project.duration * fps);
  const integerFrame = (time: number) =>
    Math.abs(time * fps - Math.round(time * fps)) < 1e-5;
  if (
    clips.length < 12 ||
    project.transcript.length ||
    !integerFrame(project.duration) ||
    clips.some(
      c =>
        c.track !== "video" ||
        !c.assetId ||
        c.hidden ||
        !c.muted ||
        c.graphic ||
        c.shotTransition ||
        c.fadeIn ||
        c.fadeOut ||
        c.visual?.keyframes.length ||
        (c.visual &&
          (c.visual.entrance.kind !== "none" ||
            c.visual.exit.kind !== "none")) ||
        !integerFrame(c.start) ||
        !integerFrame(c.start + c.duration)
    )
  )
    return [];
  const boundaries = [
    ...new Set([
      0,
      total,
      ...clips.flatMap(c => [
        Math.round(c.start * fps),
        Math.round((c.start + c.duration) * fps),
      ]),
    ]),
  ]
    .filter(n => n >= 0 && n <= total)
    .sort((a, b) => a - b);
  const result: EditProject[] = [];
  for (let i = 1; i < boundaries.length; i++) {
    const from = boundaries[i - 1] / fps,
      to = boundaries[i] / fps;
    const active = clips.filter(
      c => c.start < to - 1e-6 && c.start + c.duration > from + 1e-6
    );
    if (!active.length) return [];
    result.push({
      ...project,
      trackSettings: [],
      duration: to - from,
      clips: active.map(c => {
        const speed = c.speed ?? 1;
        const inPoint = c.inPoint + (from - c.start) * speed;
        return {
          ...c,
          start: 0,
          duration: to - from,
          inPoint,
          outPoint: inPoint + (to - from) * speed,
        };
      }),
    });
  }
  return result;
}
