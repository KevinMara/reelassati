import { describe, expect, it, vi } from "vitest";
import type { Asset, EditProject } from "@contracts/workspace";
import {
  lightSample,
  lightStep,
  lightBoundary,
  measureShotLight,
} from "./shot-light";

const asset = {
  kind: "video",
  status: "ready",
  id: "input",
  duration: 15,
  size: 800000,
} as Asset;
const project = {
  duration: 6,
  clips: [
    {
      id: "picture",
      track: "video",
      start: 0,
      inPoint: 4,
      outPoint: 10,
      duration: 6,
      assetId: asset.id,
      speed: 1,
    },
  ],
} as EditProject;
const dark = { low: 8, mid: 26, high: 55, nearBlack: 0, nearWhite: 0 };
const day = { low: 16, mid: 87, high: 189, nearBlack: 1, nearWhite: 0 };
const bright = { low: 180, mid: 223, high: 248, nearBlack: 0, nearWhite: 2 };
const sequence = (...items: (typeof day)[]) =>
  items.map((p, time) => ({ ...p, time }));
const signal = new AbortController().signal;
const sample = async (_asset: Asset, times: number[]) =>
  times.map(n => {
    const time = Math.floor(n * 25) / 25;
    return { time, ...(time < 7 ? dark : day) };
  });

describe("blank build lighting evidence", () => {
  it("measures both tails without using alpha or a single maximum", () => {
    const pixels = Array.from({ length: 100 }, (_, i) =>
      i < 10 ? 3 : i === 99 ? 252 : 50
    );
    expect(
      lightSample(1, new Uint8ClampedArray(pixels.flatMap(x => [x, x, x, 255])))
    ).toEqual({
      time: 1,
      low: 3,
      mid: 50,
      high: 50,
      nearBlack: 10,
      nearWhite: 1,
      warm: 0,
      magenta: 0,
    });
  });
  it("maps a trimmed original and leaves the normally exposed range alone", async () => {
    const message = await measureShotLight(project, [asset], signal, sample);
    const ranges = JSON.parse(message.match(/\[.*\]/)![0]);
    expect(ranges).toHaveLength(2);
    expect(ranges[0]).toMatchObject({ start: 0, end: 3, p50: 26 });
    expect(ranges[0].optionalExposureEV).toBeGreaterThan(1);
    expect(ranges[1]).toMatchObject({ start: 3, end: 6, p50: 87 });
    expect(ranges[1]).not.toHaveProperty("optionalExposureEV");
  });
  it("suggests balance only for a consistent highlight bias", async () => {
    const read = (variable: boolean) => async (_: Asset, times: number[]) =>
      times.map((time, i) => ({
        ...dark,
        time,
        warm: variable && i % 2 ? -0.15 : 0.15,
        magenta: 0,
      }));
    expect(
      await measureShotLight(project, [asset], signal, read(false))
    ).toContain('"optionalTemperature":0.45');
    expect(
      await measureShotLight(project, [asset], signal, read(true))
    ).not.toContain("optionalTemperature");
  });
  it("reduces rather than lifts an extreme bright range", async () => {
    expect(
      await measureShotLight(project, [asset], signal, async (_, times) =>
        times.map(time => ({ ...bright, time }))
      )
    ).toContain('"optionalExposureEV":-');
  });
  it("declines flat frames, title flashes, fades, decoder jumps, and already clear clips", () => {
    const solid = { ...dark, low: 26, high: 26 };
    for (const rows of [
      [day, day, day, day, day, day],
      [dark, dark, solid, day, day, day],
      [dark, dark, dark, day, day, dark, dark, dark],
      [day, day, day, day, bright, day],
      [dark, dark, dark, { ...day, high: 93 }, day, day, day],
    ])
      expect(lightStep(sequence(...rows))).toBeUndefined();
    const before = { ...dark, time: 1 },
      after = { ...day, time: 1.2 };
    expect(lightBoundary(before, after, [])).toBeUndefined();
    expect(
      lightBoundary(before, after, [
        { ...day, time: 1.04 },
        { ...dark, time: 1.08 },
      ])
    ).toBeUndefined();
    expect(
      lightBoundary(before, after, [
        { ...dark, time: 1.08 },
        { ...day, time: 1.12 },
      ])
    ).toBe(1.12);
  });
  it("keeps locked, hidden, multi-clip, saved-style and graded work intact", async () => {
    const read = vi.fn(sample);
    const c = project.clips[0];
    for (const change of [
      { locked: true },
      { hidden: true },
      { speed: 2 },
      { contrast: 1.1 },
      { exposure: -0.6 },
      { shadows: 0.1 },
    ]) {
      expect(
        await measureShotLight(
          { ...project, clips: [{ ...c, ...change }] },
          [asset],
          signal,
          read
        )
      ).toBe("");
    }
    await measureShotLight(
      { ...project, clips: [c, c] },
      [asset],
      signal,
      read
    );
    await measureShotLight(
      { ...project, referenceStyleBrief: "noir" },
      [asset],
      signal,
      read
    );
    await measureShotLight(
      { ...project, editStyleTemplate: {} as EditProject["editStyleTemplate"] },
      [asset],
      signal,
      read
    );
    expect(read).not.toHaveBeenCalled();
  });
  it("keeps a decoder failure optional and honors a user cancellation", async () => {
    const controller = new AbortController();
    const failed = async () => {
      throw new Error("decoder");
    };
    expect(await measureShotLight(project, [asset], signal, failed)).toBe("");
    await expect(
      measureShotLight(project, [asset], controller.signal, async () => {
        controller.abort();
        return failed();
      })
    ).rejects.toMatchObject({ name: "AbortError" });
  });
});
