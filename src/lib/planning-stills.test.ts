import { expect, it, vi } from "vitest";
import { planningStills } from "./planning-stills";
import type { EditProject, Asset } from "@contracts/workspace";
const project = {
  clips: Array.from({ length: 7 }, (_, i) => ({
    id: String(i),
    assetId: String(i),
    start: i * 3,
    inPoint: 2,
    duration: 3,
    speed: 2,
    track: "video",
  })),
} as EditProject;
const assets = project.clips.map(c => ({
  id: c.id,
  size: 3000,
  status: "ready",
  kind: "video",
  contentType: "video/mp4",
})) as Asset[];
it("spends filmstrip work only on uncovered sources and preserves actual times", async () => {
  const read = vi.fn(async (a: Asset, ts: readonly number[]) =>
    ts.map(t => ({ sourceTime: t + 0.01, url: "jpeg" + a.id }))
  );
  const samples = await planningStills(
    project,
    assets,
    new AbortController().signal,
    read
  );
  expect(read).toHaveBeenCalledTimes(3);
  expect(new Set(samples.slice(0, 3).map(s => s.clipId)).size).toBe(3);
  expect(samples[0].sourceTime).toBeCloseTo(2.97);
});
it("isolates a corrupt asset and propagates cancellation", async () => {
  const abort = new AbortController();
  const read = vi.fn(async (a: Asset) => {
    if (a.id === "0") throw Error("bad");
    return [{ url: "jpeg", sourceTime: 3 }];
  });
  const r = await planningStills(
    project,
    assets.map(a => ({ ...a, size: 32 * 1024 * 1024 })),
    abort.signal,
    read
  );
  expect(r).toHaveLength(6);
  abort.abort();
  await expect(
    planningStills(project, assets, abort.signal, read)
  ).rejects.toThrow();
});
