import type { Asset, EditProject, TimelineClip } from "@contracts/workspace";
import { isPrimaryFootage } from "@contracts/timeline-layers";
import type { GradeOnlyRange } from "@contracts/grade-only";
import { gradePictures } from "@contracts/grade-frames";
import { MAX_AI_MEDIA_BYTES } from "@contracts/uploads";
import {
  planningFootage,
  STILL_COUNT,
  STILL_MAX,
  STILL_PACKET,
  type PlannerStill,
} from "@contracts/planning-footage";
import {
  cachedTimelineThumbnails, timelineThumbnails, TIMELINE_MEDIA_LIMITS,
} from "./timeline-media";
import type { PlanningCopy } from "./planning-copies";

interface Placement {
  clip: TimelineClip;
  asset: Asset;
  span: number;
  end: number;
  count: number;
  minimum: number;
  grade?: GradeOnlyRange;
}

// One of the existing slots must cover this placement's part of the grade.
// Near a shot boundary reuse the edge itself to avoid seeking the same frame
// twice in a three-slot shot. Keep both whole-shot coverage thresholds intact.
function pinGrade(p: Placement, times: number[]) {
  const { grade, clip, asset, end, span } = p;
  if (!grade || asset.kind === "image") return times;
  const source = (t: number) =>
    clip.inPoint + (t - clip.start) * (clip.speed ?? 1);
  const from = source(grade.start);
  const to = Math.min(end, source(grade.end));
  if (!(from < to)) return [];
  // Paused seeks decode the picture at or before the seek. On very short
  // spans aim at the last available millisecond so a late PTS can still land.
  const last = (Math.ceil(to * 1000) - 1) / 1000;
  const target =
    Math.round((to - from) * 1000) <= 100 &&
    typeof VideoFrame === "function" &&
    last >= from
      ? last
      : (from + to) / 2;
  let slot = 0;
  if (times.length >= 3) {
    slot = 1;
    for (let i = 0; i < times.length; i++) {
      if (i === 0 && target > clip.inPoint + span * 0.35) continue;
      if (i === times.length - 1 && target < clip.inPoint + span * 0.65)
        continue;
      if (Math.abs(times[i] - target) < Math.abs(times[slot] - target))
        slot = i;
    }
  }
  times[slot] = target;
  return times.sort((a, b) => a - b);
}

function sampleTimes(p: Placement, project: EditProject) {
  const { clip, asset, end, count } = p;
  if (asset.kind === "image") return [0];
  const start = clip.inPoint,
    span = end - start;
  if (count === 1) return [start + span / 2];

  // Leave the decoder a few frames to present after its last seek. Pin
  // both edges and use local evidence to refine interior samples only.
  const first = start + Math.min(0.08, span * 0.1);
  const last = end - Math.min(0.14, span * 0.14);
  const step = (last - first) / (count - 1);
  const review = project.sourceReviews
    ?.filter(r => r.assetId === asset.id)
    .sort((a, b) => b.reviewedAt.localeCompare(a.reviewedAt))[0];
  const evidence = [
    ...(review?.visualProtection?.regions ?? []).filter(
      r => r.kind === "demonstration" && r.confidence >= 0.65
    ),
    ...(review?.visualProtection?.observedText ?? []).filter(
      r => r.confidence >= 0.65
    ),
    ...(review?.observations ?? []).filter(
      r => r.visualEvidence && (r.confidence ?? 1) >= 0.5
    ),
    ...(review?.moments ?? []),
  ]
    .filter(r => r.start < end && r.end > start && r.end > r.start)
    .map(r => (Math.max(start, r.start) + Math.min(end, r.end)) / 2);
  return Array.from({ length: count }, (_, i) => {
    const target = first + i * step;
    if (i === 0 || i === count - 1) return target;
    return evidence.find(t => Math.abs(t - target) <= step * 0.4) ?? target;
  });
}

// A manual retry sends no native video. Budget for every visible placement
// before adding detail to the longest remaining gaps. Never send partial takes.
function framePlacements(
  project: EditProject,
  assets: Asset[],
  gradeRange?: GradeOnlyRange,
  hasCopy?: (asset: Asset) => boolean
): Placement[] {
  const range = { start: 0, end: project.duration ?? Infinity };
  if (
    gradeRange &&
    (!Number.isFinite(gradeRange.start) ||
      !Number.isFinite(gradeRange.end) ||
      gradeRange.start < 0 ||
      gradeRange.start >= gradeRange.end ||
      gradeRange.end > range.end)
  )
    return [];
  const { clips } = planningFootage(project, [], range);
  const byId = new Map(assets.map(a => [a.id, a]));
  const placements: Placement[] = [];
  let remaining = STILL_COUNT;
  for (const clip of clips) {
    const asset = byId.get(clip.assetId!);
    if (
      !asset ||
      asset.status !== "ready" ||
      !["video", "image", "export"].includes(asset.kind) ||
      !Number.isFinite(clip.start) ||
      clip.start < 0 ||
      placements.some(p => p.clip.id === clip.id)
    )
      return [];
    const image = asset.kind === "image";
    if (
      !Number.isSafeInteger(asset.size) ||
      asset.size <= 0 ||
      (image
        ? asset.size > TIMELINE_MEDIA_LIMITS.imageBytes
        : asset.size > TIMELINE_MEDIA_LIMITS.videoBytes && !hasCopy?.(asset)) ||
      (asset.width ?? 0) * (asset.height ?? 0) >
        TIMELINE_MEDIA_LIMITS.sourcePixels ||
      (!image &&
        (!asset.duration ||
          asset.duration > TIMELINE_MEDIA_LIMITS.videoSeconds))
    )
      return [];
    const speed = clip.speed ?? 1;
    const span = clip.duration * speed;
    const end = Math.min(
      clip.inPoint + span,
      clip.inPoint + (range.end - clip.start) * speed,
      clip.outPoint ?? Infinity,
      asset.duration ?? Infinity
    );
    if (
      !image &&
      (!Number.isFinite(span) ||
        !Number.isFinite(end) ||
        !Number.isFinite(clip.inPoint) ||
        clip.inPoint < 0 ||
        end <= clip.inPoint)
    )
      return [];
    const minimum = !image && Math.max(span, clip.duration) >= 1 ? 3 : 1;
    if (minimum === 3 && end <= clip.inPoint + 0.65 * span) return [];
    remaining -= minimum;
    if (remaining < 0) return [];
    const grade = gradeRange && {
      start: Math.max(gradeRange.start, clip.start),
      end: Math.min(gradeRange.end, clip.start + clip.duration),
    };
    placements.push({
      asset,
      clip,
      span,
      end,
      minimum,
      count: minimum,
      grade: grade && grade.start < grade.end ? grade : undefined,
    });
  }
  if (!placements.some(p => p.asset.kind !== "image")) return [];
  if (gradeRange) {
    let covered = gradeRange.start;
    const windows = placements.flatMap(p => p.grade ?? []);
    for (const window of windows.sort((a, b) => a.start - b.start)) {
      if (window.start > covered + 1e-8) return [];
      covered = Math.max(covered, window.end);
    }
    if (covered < gradeRange.end) return [];
  }
  while (remaining > 0) {
    let pick: Placement | undefined;
    let widest = 0;
    for (const p of placements) {
      if (p.minimum === 1 || p.count >= Math.ceil(p.clip.duration * 1.75) + 1)
        continue;
      const gap = p.clip.duration / (p.count - 1);
      if (gap > widest) {
        widest = gap;
        pick = p;
      }
    }
    if (!pick) break;
    pick.count++;
    remaining--;
  }

  return placements;
}

export function canSampleTimeline(
  project: EditProject, assets: Asset[], hasCopy?: (asset: Asset) => boolean
) {
  return (
    typeof AbortSignal.any === "function" &&
    typeof AbortSignal.timeout === "function" &&
    (typeof HTMLVideoElement === "undefined" ||
      typeof VideoFrame === "function" ||
      typeof HTMLVideoElement.prototype.requestVideoFrameCallback ===
        "function") &&
    framePlacements(project, assets, undefined, hasCopy).length > 0
  );
}

export function canSampleGrade(project: EditProject, assets: Asset[], range: GradeOnlyRange) {
  const view = gradePictures(project,range);
  return canSampleTimeline(view,assets,()=>true) &&
    framePlacements(view,assets,range,()=>true).length > 0;
}

/** A color-only request can sample an original larger than the planning
 * upload limit. Fetch fresh bytes in the original account's scope inside
 * each decoder slot. Never advertise these pictures as a whole-film review. */
export async function sampleGradeRange(
  project: EditProject, assets: Asset[], signal: AbortSignal, range: GradeOnlyRange,
  download: (asset: Asset, signal: AbortSignal) => Promise<Blob>
) {
  signal.throwIfAborted();
  if (!canSampleGrade(project, assets, range)) return [];
  return timedFrames(gradePictures(project, range), assets, signal,
    (asset, times, abort) => timelineThumbnails(
      asset,times,abort,"timed-frames",undefined, scoped => download(asset,scoped)
    ), range, undefined, true);
}

async function timedFrames(
  project: EditProject,
  assets: Asset[],
  signal: AbortSignal,
  read: typeof timelineThumbnails,
  gradeRange?: GradeOnlyRange,
  copy?: PlanningCopy,
  scopedOriginal = false
): Promise<PlannerStill[]> {
  const placements = framePlacements(project, assets, gradeRange, a => scopedOriginal || Boolean(copy?.(a)));
  if (!placements.length) return [];

  // Group split takes to reuse one decoder, preserving clip IDs for overlapping visits.
  const requests = new Map<Asset, Set<number>>();
  const groups = placements.map(p => {
    const times = pinGrade(p, sampleTimes(p, project));
    const all = requests.get(p.asset) ?? new Set<number>();
    for (const t of times) all.add(t);
    requests.set(p.asset, all);
    return { ...p, times };
  });
  if (groups.some(g => !g.times.length)) return [];
  const stop = new AbortController();
  // Every unique source must pass through the bounded decoder pool. Preserve
  // the single-wave deadline and cap the complete job at three waves.
  const waves = Math.ceil(requests.size / TIMELINE_MEDIA_LIMITS.decoders);
  const local = AbortSignal.any([
    signal,
    stop.signal,
    AbortSignal.timeout(30_000 * Math.min(3, waves)),
  ]);
  try {
    local.throwIfAborted();
    const cancelled = new Promise<null>(resolve =>
      local.addEventListener("abort", () => resolve(null), { once: true })
    );
    const decoded = await Promise.race([
      Promise.all(
        [...requests].map(async ([asset, requests]) => {
          const times = [...requests].sort((a, b) => a - b);
          // A grade probe, reviewed moment or repeated visit already has a
          // specific source clock. Never let a visual heuristic displace it.
          const refine =
            !gradeRange &&
            times.length >= 4 &&
            times.length <= 18 &&
            groups.filter(g => g.asset === asset).length === 1 &&
            !project.sourceReviews?.some(r => r.assetId === asset.id);
          const frames = refine
            ? await read(asset, times, local, "timed-frames", "state-change")
            : await read(asset, times, local, "timed-frames");
          return [
            asset,
            new Map(times.map((time, i) => [time, frames[i]])),
          ] as const;
        })
      ),
      cancelled,
    ]);
    if (!decoded || local.aborted) {
      signal.throwIfAborted();
      return [];
    }
    const lookup = new Map(decoded);
    const result: PlannerStill[] = [];
    let total = 0;
    for (const { clip, asset, times, end, minimum, span, grade } of groups) {
      const actual = new Set<number>();
      let gradeSeen = !grade;
      for (const time of times) {
        const frame = lookup.get(asset)?.get(time);
        if (!frame) continue;
        const { sourceTime, url } = frame;
        if (
          !Number.isFinite(sourceTime) ||
          Math.abs(sourceTime - time) > 0.5 ||
          actual.has(sourceTime) ||
          url.length > STILL_MAX ||
          !url.startsWith("data:image/jpeg;base64,/9j/") ||
          (asset.kind === "image"
            ? sourceTime !== 0
            : sourceTime < clip.inPoint || sourceTime >= end)
        )
          continue;
        actual.add(sourceTime);
        if (grade) {
          const at =
            clip.start + (sourceTime - clip.inPoint) / (clip.speed ?? 1);
          if (asset.kind === "image" || (at >= grade.start && at < grade.end))
            gradeSeen = true;
        }
        total += url.length;
        if (total > STILL_PACKET) return [];
        result.push({
          clipId: clip.id, sourceTime, url,
          ...(frame.plate && !grade ? { plate: frame.plate } : {}),
          ...(frame.box && !grade && groups.length === 1 ? { box: frame.box } : {}),
          ...(frame.replay && !grade && groups.length === 1 && !project.sourceReviews?.length &&
              !project.transcript?.length && !project.editStyleTemplate && !project.referenceStyleBrief &&
              !project.analyzerOptimization ? { replay: frame.replay } : {}),
        });
      }
      if (
        !gradeSeen ||
        actual.size < minimum ||
        (minimum === 3 &&
          (Math.min(...actual) > clip.inPoint + span * 0.35 ||
            Math.max(...actual) < clip.inPoint + span * 0.65))
      )
        return [];
    }
    return result;
  } catch {
    signal.throwIfAborted();
    return [];
  } finally {
    stop.abort();
  }
}

/** Share the existing, time-verified filmstrip decoder. The server verifies
 * scope again. This array is transient, independent of signed edits and saves. */
export async function planningStills(
  project: EditProject,
  assets: Asset[],
  signal: AbortSignal,
  read = timelineThumbnails,
  mode?: "timed-frames",
  gradeRange?: GradeOnlyRange,
  copy?: PlanningCopy,
  inspectClosing = true,
  reviewStrip?: import("./review-strip").ReviewStrip
): Promise<PlannerStill[]> {
  signal.throwIfAborted();
  if (
    typeof AbortSignal.any !== "function" ||
    typeof AbortSignal.timeout !== "function"
  )
    return [];
  // Keep the original size, ID and placement clocks for request budgeting.
  // Only the local decoder sees the smaller copy. Lossy analysis frames
  // cannot establish pixel-level evidence of a stationary hold or contact.
  const decode: typeof timelineThumbnails = async (asset, times, abort, mode, refine) => {
    if (asset.kind !== "video" || asset.size <= TIMELINE_MEDIA_LIMITS.videoBytes)
      return read(asset, times, abort, mode, refine);
    const blob = copy?.(asset);
    if (!blob) return !mode && !gradeRange && times.length === 3 && reviewStrip
      ? reviewStrip(asset, times, abort) : [];
    abort.throwIfAborted();
    const url = URL.createObjectURL(blob);
    try {
      const local = { ...asset, url, contentType: blob.type, size: blob.size };
      const edges = typeof refine === "object" && "boundaryBefore" in refine ? refine : undefined;
      const frames = await read(local, times, abort, mode, edges, true);
      abort.throwIfAborted();
      return frames.map(({ url, sourceTime, boundaryFrames }) => ({
        url, sourceTime, ...(edges && boundaryFrames ? { boundaryFrames } : {}),
      }));
    } finally {
      URL.revokeObjectURL(url);
    }
  };
  if (mode === "timed-frames")
    return timedFrames(project, assets, signal, decode, gradeRange, copy);
  const { clips, ordered } = planningFootage(project);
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
  const timeout = 8500;
  const closingBefore = performance.now() + timeout;
  const abort = AbortSignal.any([signal, AbortSignal.timeout(timeout)]);
  const ending = clips.filter(isPrimaryFootage).reduce<TimelineClip | undefined>(
    (last, c) => !last || c.start + c.duration > last.start + last.duration ? c : last,
    undefined
  );
  const slots: PlannerStill[][] = [];
  const sourceEnd = (clip: TimelineClip, asset: Asset) =>
    Math.min(
      clip.inPoint + clip.duration * (clip.speed ?? 1),
      clip.outPoint ?? Infinity,
      asset.duration ?? Infinity
    );
  // Distribute picture evidence across the unsent sequence, including the end.
  const work =
    queue.length <= STILL_COUNT
      ? queue
      : Array.from(
          { length: STILL_COUNT },
          (_, i) =>
            queue[Math.round((i * (queue.length - 1)) / (STILL_COUNT - 1))]
        );
  const firstPass = work.length;
  let readyReturn: ReturnType<typeof cachedTimelineThumbnails>;
  const timesFor = (clip: TimelineClip, a: Asset) => {
    if (a.kind === "image") return [0];
    const span = sourceEnd(clip, a) - clip.inPoint;
    if (!(Number.isFinite(span) && span > 0)) return [];
    return span < 0.6
      ? [clip.inPoint + span / 2]
      : [0.16, 0.5, 0.84].map(f => clip.inPoint + span * f);
  };
  let next = 0;
  const worker = async () => {
    while (!abort.aborted && next < work.length) {
      const index = next++,
        { clip, a } = work[index],
        times = timesFor(clip, a);
      if (!times.length) continue;
      try {
        // Consider the actual last placement, including a return to a source
        // used earlier. Never trade away an existing strip to inspect its end.
        const inspect = inspectClosing && !gradeRange && clip === ending &&
          a.kind === "video" && times.length === 3 && (work.length <= 2 || next === work.length) &&
          times[2] - times[1] >= 0.8 && times[2] - times[1] <= 3 &&
          work.reduce((n, item) => n + timesFor(item.clip, item.a).length, 2) <= STILL_COUNT;
        const ends = inspectClosing && !gradeRange && copy && clip === ending &&
          a.kind === "video" && a.size > TIMELINE_MEDIA_LIMITS.videoBytes &&
          project.clips.length === 1 && !project.editStyleTemplate && !project.referenceStyleBrief?.trim() &&
          !project.analyzerOptimization && !project.trackSettings?.length &&
          !clip.hidden && !clip.locked && !clip.graphic && clip.start === 0 && clip.inPoint === 0 &&
          (clip.speed ?? 1) === 1 && clip.duration >= 20 && clip.duration === project.duration &&
          clip.outPoint === a.duration && clip.duration === a.duration;
        const frames = (index === firstPass ? readyReturn : undefined) ??
          await decode(a, times, abort, undefined, inspect ? { closingBefore }
            : ends ? { boundaryBefore: closingBefore } : undefined);
        slots[index] = frames
          .filter(
            f =>
              Number.isFinite(f.sourceTime) &&
              f.url.length <= STILL_MAX &&
              (a.kind === "image"
                ? f.sourceTime === 0
                : f.sourceTime >= clip.inPoint &&
                  f.sourceTime < sourceEnd(clip, a))
          )
          .map(f => ({
            clipId: clip.id,
            sourceTime: f.sourceTime,
            url: f.url,
            ...(ends && f === frames[2] && f.boundaryFrames?.length === 4 &&
              f.boundaryFrames.every(p => p.sourceTime >= clip.inPoint && p.sourceTime < sourceEnd(clip, a))
              ? { boundaryFrames: f.boundaryFrames } : {}),
            ...(inspect && f === frames[2] && f.neighbors &&
              f.neighbors[0].sourceTime > frames[1].sourceTime &&
              f.neighbors[1].sourceTime < f.sourceTime
              ? { neighbors: f.neighbors } : {}),
          }));
      } catch {
        signal.throwIfAborted();
        continue;
      }
      // When both first reads have started and there is exactly one return,
      // the freed worker can read it without waiting for the slower source.
      // Reserve the worst-case space for both outstanding strips first.
      if (
        firstPass !== 2 || next !== firstPass || work.length !== firstPass ||
        clips.length !== ordered.length + 1 || !slots[index].length ||
        a.kind === "image" || abort.aborted
      ) continue;
      const visit = clips.find(c => c.assetId === a.id && c !== clip);
      if (!visit || (visit.inPoint === clip.inPoint && sourceEnd(visit, a) === sourceEnd(clip, a)))
        continue;
      const other = work[1 - index];
      const returnTimes = timesFor(visit, a);
      if (!returnTimes.length) continue;
      const remaining = timesFor(other.clip, other.a).length + returnTimes.length;
      const used = slots[index].reduce((n, f) => n + f.url.length, 0);
      if (slots[index].length + remaining > STILL_COUNT || used + remaining * STILL_MAX > STILL_PACKET)
        continue;
      // Avoid competing with the remaining transfer. A large local copy
      // cannot fall back to a remote read. Neither can a blob above the
      // bounded fallback limit. Otherwise only use a completed cache hit.
      const local = a.kind === "video" && (
        a.size > TIMELINE_MEDIA_LIMITS.videoBytes ||
        (a.size > TIMELINE_MEDIA_LIMITS.audioBytes && /^(?:blob|data):/.test(a.url))
      );
      if (!local && read === timelineThumbnails)
        readyReturn = cachedTimelineThumbnails(a, returnTimes);
      if (local || readyReturn) work.push({ clip: visit, a });
    }
  };
  const out: PlannerStill[] = [];
  let total = 0;
  const sampled = new Map<string, Set<number>>();
  const collect = (from: number, to: number) => {
    signal.throwIfAborted();
    for (const index of [0, 1, 2])
      for (let i = from; i < to; i++) {
        const frame = slots[i]?.[index];
        if (!frame || out.length >= STILL_COUNT || total + frame.url.length > STILL_PACKET)
          continue;
        const assetId = work[i].a.id;
        const seen = sampled.get(assetId) ?? new Set<number>();
        if (seen.has(frame.sourceTime)) continue;
        seen.add(frame.sourceTime);
        sampled.set(assetId, seen);
        out.push(frame);
        total += frame.url.length;
      }
  };
  await Promise.all([worker(), worker()]);
  collect(0, firstPass);
  // Originals cover every visit. A strip only covers its own source times.
  // Preserve the first pass under all packet limits, then spend spare slots
  // on distinct returning windows, starting with the ending.
  if (
    !abort.aborted && work.length === firstPass && work.length < STILL_COUNT &&
    out.length < STILL_COUNT && total < STILL_PACKET
  ) {
    const windows = new Set<string>();
    const key = (clip: TimelineClip, a: Asset) =>
      JSON.stringify([a.id, clip.inPoint, sourceEnd(clip, a)]);
    const omitted = new Map(work.map(({ clip, a }) => {
      windows.add(key(clip, a));
      return [a.id, a];
    }));
    const limit = Math.min(STILL_COUNT, work.length + STILL_COUNT - out.length);
    for (let i = clips.length - 1; i >= 0 && work.length < limit; i--) {
      const clip = clips[i], a = omitted.get(clip.assetId!);
      if (!a || a.kind === "image" || windows.has(key(clip, a))) continue;
      windows.add(key(clip, a));
      work.push({ clip, a });
    }
    if (next < work.length) await Promise.all([worker(), worker()]);
  }
  if (work.length > firstPass) collect(firstPass, work.length);
  // Overlapping placements can already show one side of the change.
  if (ending?.assetId) {
    const seen = sampled.get(ending.assetId);
    const tail = out.find(f => f.clipId === ending.id && f.neighbors);
    if (tail?.neighbors?.some(f => seen?.has(f.sourceTime))) delete tail.neighbors;
  }
  return out;
}
