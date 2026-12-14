import { describe, expect, it, vi } from "vitest";
import { refineStateChange, statePixels } from "./planning-state-change";
import { planningStills } from "./planning-stills";
import type { Asset, EditProject } from "@contracts/workspace";

function patch(x = 0, y = 0, level = 0) {
  const data = new Uint8ClampedArray(48 * 48 * 4);
  for (let row = y; row < y + 7; row++)
    for (let col = x; col < x + 9; col++)
      data[(row * 48 + col) * 4 + 2] = level;
  return statePixels({
    canvas: { width: 48, height: 48 },
    getImageData: () => ({ data }),
  } as unknown as CanvasRenderingContext2D);
}
const dark = patch(),
  light = patch(2, 34, 205);
const samples = [dark, dark, light, light];
const times = [0.08, 0.93, 1.81, 2.7];
const frames = times.map((t, i) => ({
  sourceTime: Math.floor(t * 25) / 25,
  url: String(i),
}));
const seen = (t: number, pixels: Uint8Array) => ({
  sourceTime: t,
  pixels,
  encode: () => "real-" + t,
});

describe("persistent state changes on a quiet background", () => {
  it("uses a real presentation time and its pixels with at most four additional local probes", async () => {
    const probe = vi.fn(async (t: number) => {
      const actual = Math.floor(t * 25) / 25;
      return seen(actual, actual >= 1.48 ? light : dark);
    });
    const result = await refineStateChange(frames, samples, times, probe);
    expect(result).toEqual({
      index: 2,
      frame: { sourceTime: 1.48, url: "real-1.48" },
    });
    expect(probe.mock.calls.length).toBeLessThanOrEqual(4);
    expect(frames.map(f => f.url)).toEqual(["0", "1", "2", "3"]);
  });
  it("leaves a moving subject, cut, transient, ambiguous changes and a static frame alone", async () => {
    const probe = vi.fn(async (t: number) => seen(t, light));
    for (const input of [
      [dark, dark, dark, dark],
      [dark, dark, light, dark],
      [dark, light, light, light],
      [dark, dark, light, light, dark, dark],
      [
        dark,
        dark,
        new Uint8Array(dark.length).fill(200),
        new Uint8Array(dark.length).fill(200),
      ],
      [2, 13, 24, 35].map(x => patch(x, 10, 180)),
    ]) {
      const poses = input.map((_, i) => ({ sourceTime: i, url: String(i) }));
      expect(
        await refineStateChange(
          poses,
          input,
          poses.map(p => p.sourceTime),
          probe
        )
      ).toBeUndefined();
    }
    expect(probe).not.toHaveBeenCalled();
  });
  it("abandons fades, stalled seeks and out-of-tolerance replacements", async () => {
    for (const probe of [
      async (t: number) => seen(t, patch(2, 34, 100)),
      async () => seen(frames[1].sourceTime, dark),
      async () => seen(NaN, light),
      async (t: number) => seen(t, light),
    ])
      expect(
        await refineStateChange(frames, samples, times, probe)
      ).toBeUndefined();
  });
});

it("keeps all 18 slots and excludes grade, repeated placements and source evidence from visual refinement", async () => {
  const assets = Array.from({ length: 5 }, (_, i) => ({
    id: String(i),
    kind: "video",
    status: "ready",
    size: 5000,
    width: 384,
    height: 216,
    duration: i === 4 ? 4 : 2.5,
  })) as Asset[];
  const run = {
    duration: 14,
    clips: assets.map((a, i) => ({
      id: a.id,
      assetId: a.id,
      track: "video",
      start: i * 2.5,
      duration: a.duration,
      inPoint: 0,
      outPoint: a.duration,
    })),
  } as EditProject;
  const requests: string[] = [];
  const sample = (
    project: EditProject,
    grade?: { start: number; end: number }
  ) =>
    planningStills(
      project,
      assets,
      new AbortController().signal,
      async (a, ts, _signal, _mode, refine) => {
        if (refine) requests.push(a.id);
        return ts.map(t => ({
          sourceTime: Math.floor(t * 24) / 24,
          url: "data:image/jpeg;base64,/9j/2Q==",
        }));
      },
      "timed-frames",
      grade
    );
  expect(await sample(run)).toHaveLength(18);
  expect(requests).toEqual(["0", "4"]);
  requests.length = 0;
  const single = {
    ...run,
    duration: 11.52,
    clips: [{ ...run.clips[0], duration: 11.52, outPoint: 11.52 }],
  };
  const longer = [{ ...assets[0], duration: 11.52 }];
  const full = await planningStills(
    single, longer, new AbortController().signal,
    async (a, ts, _signal, _mode, refine) => {
      if (refine) requests.push(a.id);
      return ts.map(t => ({
        sourceTime: Math.floor(t * 25) / 25,
        url: "data:image/jpeg;base64,/9j/2Q==",
      }));
    },
    "timed-frames"
  );
  expect(full).toHaveLength(18);
  expect(requests).toEqual(["0"]);
  requests.length = 0;
  const graded = await sample(run, { start: 12.75, end: 12.85 });
  expect(graded).toHaveLength(18);
  expect(
    graded.some(
      f => f.clipId === "4" && f.sourceTime >= 2.75 && f.sourceTime < 2.85
    )
  ).toBe(true);
  expect(requests).toEqual([]);
  expect(
    await sample({
      ...run,
      sourceReviews: [{ assetId: "4", reviewedAt: "2026-01-01" } as never],
      clips: run.clips.map(c => (c.id === "1" ? { ...c, assetId: "0" } : c)),
    })
  ).toHaveLength(18);
  expect(requests).toEqual([]);
});
