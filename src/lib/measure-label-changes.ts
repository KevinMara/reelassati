import { demonstrationChanges } from "@contracts/demonstration-accents";
import type { Asset, EditProject } from "@contracts/workspace";
import {
  labelChanges,
  type MeasuredLabelChange,
} from "@contracts/picture-beats";
import {
  boundedSource,
  timelineThumbnails,
  TIMELINE_MEDIA_LIMITS,
} from "./timeline-media";

type Target = ReturnType<typeof labelChanges>[number] & { demonstration?: true };
type Patch = { time: number; pixels: Uint8ClampedArray; detail?: Patch };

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
export function isolatedChange(frames: Patch[]) {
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
    !(strongest >= 5) ||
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
  samples: Patch[]
) {
  const { before, after } = edge,
    scale = contrast(before, after);
  const interior = samples
    .filter(p => p.time > before.time && p.time < after.time)
    .sort((a, b) => a.time - b.time);
  let previous = before.time;
  let result: number | undefined;
  for (const p of [...interior, after]) {
    if (p.time < previous || p.time - previous > 0.052) return;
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

async function sample(
  asset: Asset,
  times: number[],
  targets: Target[],
  signal: AbortSignal
) {
  const frames = await timelineThumbnails(asset, times, signal);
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
      const patch = { time: frame.sourceTime, pixels };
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
  signal: AbortSignal
) {
  const out: MeasuredLabelChange[] = [];
  const grouped = new Map<string, Target[]>();
  for (const t of [...labelChanges(project), ...demonstrationChanges(project)]) {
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
  // Two label changes on one small remote recording can otherwise require
  // several independent network-backed decoders seeking the same bytes.
  const first: Target = grouped.values().next().value![0];
  const source = assets.find(a => a.id === first.clip.assetId);
  let localAsset: Asset | undefined;
  if (
    grouped.size > 1 &&
    source?.kind === "video" &&
    source.status === "ready" &&
    source.size > 0 &&
    source.size <= TIMELINE_MEDIA_LIMITS.audioBytes &&
    /^https?:/i.test(source.url) &&
    [...grouped.values()].every(g => g[0].clip.assetId === source.id)
  ) {
    try {
      const blob = await boundedSource(
        source,
        AbortSignal.any([local, AbortSignal.timeout(4000)])
      );
      local.throwIfAborted();
      if (blob.size > 0 && blob.size === source.size)
        localAsset = { ...source, url: URL.createObjectURL(blob) };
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
        const coarse = await sample(asset, times, targets, local);
        const edges = coarse.map((frames, i) =>
          targets[i].demonstration ? replacementEdge(frames) : isolatedChange(frames)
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
            local
          );
          for (const [index, j] of peers.entries()) {
            measured.add(j);
            const sourceTime = confirmedChange(edges[j]!, patches[index]);
            if (sourceTime != null && Math.abs(sourceTime - text.start) <= 0.5)
              out.push({
                clipId: clip.id,
                textId: targets[j].text.id,
                sourceTime,
              });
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
  return out.sort(
    (a, b) => a.sourceTime - b.sourceTime || a.textId.localeCompare(b.textId)
  );
}
