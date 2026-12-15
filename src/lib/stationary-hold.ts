import type { Asset, EditProject } from "@contracts/workspace";
import {
  STILL_COUNT,
  STILL_MAX,
  type PlannerStill,
} from "@contracts/planning-footage";
import { sampledAcross, stationaryWindows } from "@contracts/stationary-hold";

type Pixels = { width: number; height: number; data: Uint8ClampedArray };

async function decode(url: string): Promise<Pixels> {
  const prefix = "data:image/jpeg;base64,";
  if (url.length > STILL_MAX || !url.startsWith(prefix + "/9j/"))
    throw new Error("Missing sampled JPEG");
  const bytes = Uint8Array.from(atob(url.slice(prefix.length)), c =>
    c.charCodeAt(0)
  );
  const bitmap = await createImageBitmap(
    new Blob([bytes], { type: "image/jpeg" })
  );
  try {
    const { width, height } = bitmap;
    if (Math.max(width, height) > 240 || Math.min(width, height) < 80)
      throw new Error("Unexpected preview size");
    const context = new OffscreenCanvas(width, height).getContext("2d")!;
    context.drawImage(bitmap, 0, 0);
    return context.getImageData(0, 0, width, height);
  } finally {
    bitmap.close();
  }
}

function compare(a: Pixels, b: Pixels) {
  const count = a.width * a.height;
  if (
    a.width !== b.width ||
    a.height !== b.height ||
    !count ||
    a.data.length !== count * 4 ||
    b.data.length !== a.data.length
  )
    return;
  let changed = 0,
    peak = 0,
    sum = 0;
  for (let i = 0; i < a.data.length; i += 4) {
    const r = Math.abs(a.data[i] - b.data[i]);
    const g = Math.abs(a.data[i + 1] - b.data[i + 1]);
    const blue = Math.abs(a.data[i + 2] - b.data[i + 2]);
    const delta = Math.max(r, g, blue);
    peak = Math.max(peak, delta);
    if (delta > 24) changed++;
    sum += r + g + blue;
  }
  if (sum / (count * 3) <= 1.4 && peak <= 55 && changed <= count * 0.001)
    return "same";
  if (changed >= count * 0.002 && peak > 55) return "different";
}

async function checkFrames(asset: Asset, end: number, signal: AbortSignal) {
  const { repeatedPictureStable } = await import("./repeated-picture");
  return repeatedPictureStable(asset, [0, end], signal);
}

// Compare existing sampled pictures first. Only one plausible repeated shot
// may spend decode time. A transient between samples must veto the option.
export async function measureStationaryHold(
  project: EditProject,
  assets: Asset[],
  frames: PlannerStill[],
  signal: AbortSignal,
  read = decode,
  inspect = checkFrames
) {
  signal.throwIfAborted();
  try {
    const windows = stationaryWindows(project);
    if (!windows.length || !frames.length || frames.length > STILL_COUNT)
      return;
    const budget = AbortSignal.any([signal, AbortSignal.timeout(16_000)]);
    const cache = new Map<PlannerStill, Pixels>();
    async function pixels(frame: PlannerStill) {
      budget.throwIfAborted();
      const p = cache.get(frame) ?? (await read(frame.url));
      budget.throwIfAborted();
      cache.set(frame, p);
      return p;
    }
    const candidates = [];
    for (const { index, hold } of windows) {
      const trio = project.clips.slice(index - 1, index + 2);
      const group = trio.map(c =>
        frames
          .filter(f => f.clipId === c.id)
          .sort((a, b) => a.sourceTime - b.sourceTime)
      );
      if (
        group.some(
          (samples, i) =>
            !sampledAcross(
              samples.map(f => f.sourceTime),
              trio[i].duration
            )
        )
      )
        continue;
      const sources = trio.map(c => assets.find(a => a.id === c.assetId));
      if (
        sources.some(
          (a, i) =>
            !a ||
            a.status !== "ready" ||
            a.kind !== "video" ||
            a.contentType !== "video/mp4" ||
            !Number.isSafeInteger(a.size) ||
            a.size <= 0 ||
            a.size > 16 * 1024 * 1024 ||
            a.duration !== trio[i].duration ||
            !a.width ||
            !a.height ||
            a.width !== sources[0]?.width ||
            a.height !== sources[0]?.height
        )
      )
        continue;
      const [before, shot, after] = group;
      const reference = await pixels(shot[0]);
      const comparisons = await Promise.all(
        [
          before.at(-1)!,
          ...shot.slice(1),
          after[0],
          before[0],
          after.at(-1)!,
        ].map(async f => compare(reference, await pixels(f)))
      );
      if (
        comparisons.slice(0, -2).every(v => v === "same") &&
        comparisons.slice(-2).every(v => v === "different")
      )
        candidates.push({ hold, shot: sources[1]!, next: sources[2]! });
    }
    if (candidates.length !== 1) return;
    const { shot, next, hold } = candidates[0];
    const stable =
      (await inspect(shot, shot.duration!, budget)) &&
      (await inspect(next, 0.75, budget));
    budget.throwIfAborted();
    if (stable) return hold;
  } catch {
    signal.throwIfAborted();
    // Optional evidence never blocks a normal edit.
  }
}
