import { readMp4VideoTimingByRange } from "@contracts/analysis-proxy";
import { strikeTargets } from "@contracts/strike-option";
import { numberChanges } from "@contracts/number-state";
import { demonstrationChanges } from "@contracts/demonstration-accents";
import type { Asset, EditProject } from "@contracts/workspace";
import {
  labelChanges,
  type MeasuredLabelChange,
} from "@contracts/picture-beats";
import {
  boundedSource,
  timelineWaveform,
  timelineThumbnails,
  TIMELINE_MEDIA_LIMITS,
} from "./timeline-media";

type Target = ReturnType<typeof labelChanges>[number] & { demonstration?: true; reviewedAt?: string; state?: "strike" | "replace" };
type Patch = { width?: number; time: number; pixels: Uint8ClampedArray; detail?: Patch };

function contrast(a: Patch, b: Patch) {
  if (!a.pixels.length || a.pixels.length !== b.pixels.length) return NaN;
  let total = 0;
  for (let i = 0; i < a.pixels.length; i += 4)
    total +=
      Math.abs(a.pixels[i] - b.pixels[i]) +
      Math.abs(a.pixels[i + 1] - b.pixels[i + 1]) +
      Math.abs(a.pixels[i + 2] - b.pixels[i + 2]);
  return (4 * total) / (3 * a.pixels.length);
}

/** Find an isolated, lasting change in a small text box. Reject pans,
 * flashing cursors, gradual dissolves and uncertain sample clocks. */
export function isolatedChange(frames: Patch[], threshold = 5) {
  if (
    frames.length < 6 ||
    frames.some(
      (p, i) =>
        !Number.isFinite(p.time) ||
        (i &&
          (p.time < frames[i - 1].time || p.time - frames[i - 1].time > 0.23))
    )
  )
    return;
  const deltas = frames.slice(1).map((p, i) => contrast(p, frames[i]));
  const strongest = Math.max(...deltas);
  const at = deltas.indexOf(strongest) + 1;
  if (
    !(strongest >= threshold) ||
    at < 2 ||
    at + 1 >= frames.length ||
    frames[at].time === frames[at - 1].time ||
    frames[at - 1].time === frames[0].time ||
    frames[at].time === frames.at(-1)!.time ||
    deltas.some((d, i) => i !== at - 1 && d > strongest * 0.33) ||
    contrast(frames[0], frames.at(-1)!) < strongest * 0.75
  )
    return;
  return { before: frames[at - 1], after: frames[at] };
}

export function firstChangedFrame(
  edge: { before: Patch; after: Patch },
  samples: Patch[],
  frameTimes?: Float64Array
) {
  const { before, after } = edge,
    scale = contrast(before, after);
  const interior = samples
    .filter(p => p.time > before.time && p.time < after.time)
    .sort((a, b) => a.time - b.time);
  let previous = before.time;
  let result: number | undefined;
  for (const p of [...interior, after]) {
    if (p.time < previous) return;
    if (p.time - previous > 0.052) {
      // Repeated seeks can show one held frame. Only bridge a longer gap
      // when the same MP4 proves that no intervening picture was skipped.
      if (
        !frameTimes || !samples.length || p.time - previous > 0.23 ||
        samples.some(s => !(s.time >= before.time && s.time <= after.time))
      ) return;
      const tolerance = 0.000002; // WebCodecs timestamps are in microseconds.
      const i = frameTimes.findIndex(t => Math.abs(t - previous) <= tolerance);
      if (i < 0 || !(Math.abs(frameTimes[i + 1] - p.time) <= tolerance)) return;
    }
    const old = contrast(p, before),
      fresh = contrast(p, after);
    if (fresh <= 0.3 * scale && old >= 0.7 * scale) result ??= p.time;
    else if (result != null || !(old <= 0.3 * scale && fresh >= 0.7 * scale))
      return;
    previous = p.time;
  }
  return result;
}

// A field of moving items is not a static title. Require a clear, persistent
// scene cut and the same abrupt replacement inside the shared object box.
export function replacementEdge(frames: Patch[]) {
  const edge = isolatedChange(frames);
  if (!edge || contrast(edge.before, edge.after) < 15 ||
      frames.some(f => !f.detail)) return;
  const crop = frames.map(f => f.detail!);
  const delta = contrast(edge.before.detail!, edge.after.detail!);
  if (!(delta >= 24) || contrast(crop[0], crop.at(-1)!) < delta * 0.6 ||
      crop.some((f, i) => i && f !== edge.after.detail &&
        contrast(crop[i - 1], f) > delta * 0.6)) return;
  return edge;
}

export function confirmedChange(
  edge: { before: Patch; after: Patch }, frames: Patch[]
) {
  const first = firstChangedFrame(edge, frames);
  if (edge.before.detail && first != null) {
    if (!edge.after.detail || frames.some(f => !f.detail) ||
        firstChangedFrame({ before: edge.before.detail, after: edge.after.detail },
          frames.map(f => f.detail!)) !== first) return;
  }
  return first;
}

// A stroke can cover very little of its review box. Require a persistent,
// narrow horizontal change. An isolated caption swap alone is insufficient.
export function strokeEdge(frames: Patch[]) {
  const edge = isolatedChange(frames.slice(1,-1), 1.5);
  const w = edge?.before.width;
  if (!edge || !w || edge.after.width !== w) return;
  const { before, after } = edge;
  const h = before.pixels.length / (4*w);
  if (!Number.isInteger(h) || h < 12 || w < 24) return;
  let total = 0, inside = 0, first = h, last = -1;
  for (let y = 0; y < h; y++) {
    let count = 0;
    for (let x = 0; x < w; x++) {
      const i = 4*(y*w+x);
      if (Math.max(...[0,1,2].map(c => Math.abs(before.pixels[i+c]-after.pixels[i+c]))) > 55) count++;
    }
    total += count;
    if (count >= .35*w) { inside += count; first = Math.min(first,y); last = y; }
  }
  if (last < first || !first || last + 1 >= h || last - first + 1 > .15*h ||
      inside < .75*total) return;
  return edge;
}

// Compare the struck state on both sides of the hold. A red underline or
// progress rule is insufficient: require ink on both sides of the stroke
// and actual changes to that ink in separated parts of the field.
type Edge = { before: Patch; after: Patch };
export function crossedDigits(strike: Edge, replacement: Edge) {
  const {before,after} = strike, w = before.width;
  if (!w || ![after,replacement.before,replacement.after].every(p =>
      p.width === w && p.pixels.length === before.pixels.length) ||
      !(contrast(after,replacement.before) <= 2)) return false;
  const h = before.pixels.length / (4*w);
  const red = (a: Uint8ClampedArray, i: number) =>
    a[i] > 145 && a[i] - Math.max(a[i+1],a[i+2]) >= 85;
  const change = (a: Patch, b: Patch, i: number) =>
    Math.max(...[0,1,2].map(c => Math.abs(a.pixels[i+c]-b.pixels[i+c])));
  // Estimate the panel color from the left/right margins, away from digits.
  const background = [0,1,2].map(c => {
    const values: number[] = [];
    for (let y = 0; y < h; y++)
      for (const x of [0,w-1]) values.push(before.pixels[4*(y*w+x)+c]);
    return values.sort((a,b) => a-b)[Math.floor(values.length/2)];
  });
  const ink = (x: number,y: number) => y >= 0 && y < h &&
    background.some((v,c) => Math.abs(before.pixels[4*(y*w+x)+c]-v) >= 92);
  let columns = 0, crossed = 0, left = w, right = 0, replacementPixels = 0;
  for (let x = 0; x < w; x++) {
    let top = h, bottom = -1, covered = false;
    for (let y = 0; y < h; y++) {
      const i = 4*(y*w+x);
      if (red(after.pixels,i) && !red(before.pixels,i) && change(before,after,i) >= 45 &&
          red(replacement.before.pixels,i) && !red(replacement.after.pixels,i)) {
        top = Math.min(top,y);
        bottom = y;
        covered ||= ink(x,y);
      } else if (change(before,replacement.after,i) >= 70) replacementPixels++;
    }
    if (bottom < 0) continue;
    columns++;
    if (covered && ink(x,top-1) && ink(x,top-2) && ink(x,bottom+1)) {
      crossed++;
      left = Math.min(left,x);
      right = x;
    }
  }
  return columns >= w*.55 && crossed >= w*.18 && right-left >= w*.45 &&
    replacementPixels >= w*h*.04;
}

export function quietWindow(wave: { duration: number; peaks: Float32Array }, at: number, end: number) {
  const d = wave.duration / wave.peaks.length;
  if (!(d > 0 && d <= .018 && at >= .05 && end <= wave.duration+.02)) return;
  let i = Math.floor((at-.05)/d);
  while (i < wave.peaks.length && i*d < at+1 &&
      wave.peaks[i] >= 0 && wave.peaks[i] <= .001) i++;
  if (i*d > at+.1) return Math.min(end, i*d, at+1);
}

async function sample(
  asset: Asset,
  times: number[],
  targets: Target[],
  signal: AbortSignal,
  thumbnails = timelineThumbnails
) {
  const frames = await thumbnails(asset, times, signal);
  const canvas = document.createElement("canvas");
  const ctx = canvas.getContext("2d", { willReadFrequently: true });
  if (!ctx) throw new Error("No canvas available");
  const groups = targets.map(() => [] as Patch[]);
  for (const frame of frames) {
    signal.throwIfAborted();
    const image = new Image();
    image.src = frame.url;
    await image.decode();
    canvas.width = image.naturalWidth;
    canvas.height = image.naturalHeight;
    ctx.drawImage(image, 0, 0);
    targets.forEach(({ rect: r, demonstration }, i) => {
      const w = Math.ceil(canvas.width * r.width),
        h = Math.ceil(canvas.height * r.height);
      if (w < 12 || h < 5 || (!demonstration && w * h > canvas.width * canvas.height * 0.2)) return;
      const pixels = ctx.getImageData(
        Math.floor(canvas.width * r.x),
        Math.floor(canvas.height * r.y),
        w,
        h
      ).data;
      const patch = { time: frame.sourceTime, pixels, width: w };
      groups[i].push(demonstration ? {
        time: patch.time,
        pixels: ctx.getImageData(0, 0, canvas.width, canvas.height).data,
        detail: patch,
      } : patch);
    });
  }
  return groups;
}

/** Optional local evidence. No frame or additional media goes to the planner.
 * Share each decode across regions and stop if it would delay the edit. */
export async function measureLabelChanges(
  project: EditProject,
  assets: Asset[],
  signal: AbortSignal,
  checkNumbers = false,
  onMeasuredWaveform?: (assetId: string, wave: Awaited<ReturnType<typeof timelineWaveform>>) => void,
  thumbnails?: typeof timelineThumbnails
) {
  const out: MeasuredLabelChange[] = [];
  const grouped = new Map<string, Target[]>();
  const labels = labelChanges(project);
  const numbers = checkNumbers ? [...numberChanges(project), ...strikeTargets(project)] : [];
  const capture = new Map<string, { before: Patch; after: Patch; target: Target; sourceTime: number; quietUntil?: number }>();
  for (const t of [...labels, ...demonstrationChanges(project), ...numbers]) {
    const k = JSON.stringify([t.clip.id, t.text.start]);
    const g = grouped.get(k) ?? [];
    g.push(t);
    grouped.set(k, g);
  }
  if (
    !grouped.size ||
    typeof document === "undefined" ||
    typeof AbortSignal.any !== "function" ||
    typeof AbortSignal.timeout !== "function"
  )
    return out;
  const timeout = AbortSignal.timeout(18000);
  const local = AbortSignal.any([signal, timeout]);
  // Use one bounded copy for both the sample table and all pixel reads.
  // Never apply one recording's timing to another recording's frames.
  const first: Target = grouped.values().next().value![0];
  const source = assets.find(a => a.id === first.clip.assetId);
  let localAsset: Asset | undefined;
  let frameTimes: Float64Array | undefined;
  if (
    source?.kind === "video" &&
    source.status === "ready" &&
    source.size > 0 &&
    source.size <= TIMELINE_MEDIA_LIMITS.audioBytes &&
    ((grouped.size > 1 && /^https?:/i.test(source.url)) ||
      ((labels.length || numbers.length) && source.contentType === "video/mp4" &&
        /^(?:https?:|blob:|\/api\/)/i.test(source.url))) &&
    [...grouped.values()].every(g => g[0].clip.assetId === source.id)
  ) {
    try {
      const blob = await boundedSource(
        source,
        AbortSignal.any([local, AbortSignal.timeout(4000)])
      );
      local.throwIfAborted();
      if (blob.size > 0 && blob.size === source.size) {
        localAsset = { ...source, url: URL.createObjectURL(blob) };
        if (labels.length || numbers.length) {
          const timing = await readMp4VideoTimingByRange(blob.size, (offset, length) =>
            blob.slice(offset, offset + length).arrayBuffer()
          );
          frameTimes = timing?.frameTimes;
        }
      }
    } catch {
      // Partial downloads and slow links retain the ordinary seek path.
      signal.throwIfAborted();
    }
  }
  const pending = grouped.values();
  const readNext = async () => {
    while (!local.aborted) {
      const targets = pending.next().value;
      if (!targets) break;
      const { clip, text } = targets[0];
      const asset = localAsset ?? assets.find(a => a.id === clip.assetId);
      if (!asset || asset.kind !== "video" || asset.status !== "ready")
        continue;
      try {
        const times = Array.from(
          { length: 12 },
          (_, i) => text.start + (i - 5.5) * 0.11
        );
        const coarse = await sample(asset, times, targets, local, thumbnails);
        const edges = coarse.map((frames, i) =>
          targets[i].demonstration ? replacementEdge(frames) :
            targets[i].state === "strike" ? strokeEdge(frames) : isolatedChange(frames)
        );
        const measured = new Set<number>();
        for (const [i, edge] of edges.entries()) {
          if (!edge || measured.has(i)) continue;
          // Decode a shared transition only once. Test each label against its
          // own before/after pixels even when the expected times coincide.
          const peers = edges.flatMap((e, j) =>
            e &&
            e.before.time === edge.before.time &&
            e.after.time === edge.after.time
              ? [j]
              : []
          );
          const span = edge.after.time - edge.before.time;
          const dense = Array.from(
            { length: 6 },
            (_, j) => edge.before.time + (span * (j + 1)) / 7
          );
          const patches = await sample(
            asset,
            dense,
            peers.map(j => targets[j]),
            local,
            thumbnails
          );
          for (const [index, j] of peers.entries()) {
            measured.add(j);
            const sourceTime = targets[j].demonstration
              ? confirmedChange(edges[j]!, patches[index])
              : firstChangedFrame(edges[j]!, patches[index], frameTimes);
            if (sourceTime == null || Math.abs(sourceTime - text.start) > 0.5) continue;
            const row = { clipId: clip.id, textId: targets[j].text.id, sourceTime };
            const state = targets[j].state;
            if (!state) { out.push(row); continue; }
            if (!localAsset || !frameTimes) continue;
            const frame = frameTimes.findIndex(t => Math.abs(t-sourceTime) < .000002);
            if (frame < 1 || ![edges[j]!.before, ...patches[index]].some(
              f => Math.abs(f.time - frameTimes![frame-1]) < .000002)) continue;
            const target = targets[j];
            if (target.reviewedAt) {
              // Keep both decoded visual events. Speech over one event or
              // an unavailable waveform cannot erase the other event.
              capture.set(state, { ...edges[j]!, target, sourceTime });
            }
            const wave = await timelineWaveform(localAsset, local);
            if (!localAsset.duration || Math.abs(wave.duration-localAsset.duration) > .02) continue;
            if (target.reviewedAt) onMeasuredWaveform?.(localAsset.id, wave);
            const quietUntil = quietWindow(wave, sourceTime, clip.outPoint);
            if (quietUntil != null) {
              if (target.reviewedAt) {
                capture.set(state, { ...edges[j]!, target, sourceTime, quietUntil });
                continue;
              }
              const evidence = { ...row, state, quietUntil };
              out.push(evidence);
            }
          }
        }
      } catch {
        signal.throwIfAborted();
        if (local.aborted) break;
      }
    }
  };
  // timelineThumbnails shares at most two active decoders with the timeline.
  try {
    await Promise.all([readNext(), readNext()]);
  } finally {
    if (localAsset) URL.revokeObjectURL(localAsset.url);
  }
  signal.throwIfAborted();
  const strike = capture.get("strike"), replacement = capture.get("replace");
  if (strike && replacement && crossedDigits(strike, replacement)) {
    for (const { target, sourceTime, quietUntil } of [strike,replacement]) {
      const fact = { clipId: target.clip.id, assetId: target.clip.assetId, textId: target.text.id,
        state: target.state, reviewedAt: target.reviewedAt, crossedInk: true, sourceTime, quietUntil };
      out.push(fact);
    }
  }
  return out.sort(
    (a, b) => a.sourceTime - b.sourceTime || a.textId.localeCompare(b.textId)
  );
}
