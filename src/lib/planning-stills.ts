import type { Asset, EditProject } from "@contracts/workspace";
import { MAX_AI_MEDIA_BYTES } from "@contracts/uploads";
import {
  planningFootage,
  STILL_COUNT,
  STILL_MAX,
  STILL_PACKET,
  type PlannerStill,
} from "@contracts/planning-footage";
import { timelineThumbnails } from "./timeline-media";

/** Share the existing, time-verified filmstrip decoder. The server verifies
 * scope again. This array is transient, independent of signed edits and saves. */
export async function planningStills(
  project: EditProject,
  assets: Asset[],
  signal: AbortSignal,
  read = timelineThumbnails
): Promise<PlannerStill[]> {
  signal.throwIfAborted();
  if (
    typeof AbortSignal.any !== "function" ||
    typeof AbortSignal.timeout !== "function"
  )
    return [];
  const { ordered } = planningFootage(project);
  const byId = new Map(assets.map(a => [a.id, a]));
  let bytes = MAX_AI_MEDIA_BYTES,
    originals = 0;
  const queue = ordered.flatMap(clip => {
    const a = byId.get(clip.assetId!);
    if (
      !a ||
      a.status !== "ready" ||
      !["video", "image", "export"].includes(a.kind)
    )
      return [];
    if (
      originals < 4 &&
      a.size > 0 &&
      a.size <= bytes &&
      /^(video\/(mp4|mpeg|quicktime|mov|webm)|image\/(webp|jpeg|png))$/i.test(
        a.contentType
      )
    ) {
      originals++;
      bytes -= a.size;
      return [];
    }
    return [{ clip, a }];
  });
  if (!queue.length) return [];
  const abort = AbortSignal.any([signal, AbortSignal.timeout(8500)]);
  const slots: PlannerStill[][] = [];
  // Distribute picture evidence across the unsent sequence, including the end.
  const work =
    queue.length <= STILL_COUNT
      ? queue
      : Array.from(
          { length: STILL_COUNT },
          (_, i) =>
            queue[Math.round((i * (queue.length - 1)) / (STILL_COUNT - 1))]
        );
  let next = 0;
  const worker = async () => {
    while (!abort.aborted && next < work.length) {
      const index = next++,
        { clip, a } = work[index],
        span = clip.duration * (clip.speed ?? 1);
      const times =
        a.kind === "image"
          ? [0]
          : span < 0.6
            ? [clip.inPoint + span / 2]
            : [0.16, 0.5, 0.84].map(f => clip.inPoint + span * f);
      try {
        const frames = await read(a, times, abort);
        slots[index] = frames
          .filter(
            f =>
              Number.isFinite(f.sourceTime) &&
              f.url.length <= STILL_MAX &&
              (a.kind === "image"
                ? f.sourceTime === 0
                : f.sourceTime >= clip.inPoint &&
                  f.sourceTime < clip.inPoint + span)
          )
          .map(f => ({
            clipId: clip.id,
            sourceTime: f.sourceTime,
            url: f.url,
          }));
      } catch {
        signal.throwIfAborted();
      }
    }
  };
  await Promise.all([worker(), worker()]);
  signal.throwIfAborted();
  const out: PlannerStill[] = [];
  let total = 0;
  for (const index of [0, 1, 2])
    for (const candidates of slots) {
      const frame = candidates?.[index];
      if (
        frame &&
        out.length < STILL_COUNT &&
        total + frame.url.length <= STILL_PACKET &&
        !out.some(
          x => x.clipId === frame.clipId && x.sourceTime === frame.sourceTime
        )
      ) {
        out.push(frame);
        total += frame.url.length;
      }
    }
  return out;
}
