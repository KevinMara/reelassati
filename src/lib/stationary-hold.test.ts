import { expect, it, vi } from "vitest";
import type { Asset, EditProject } from "@contracts/workspace";
import { LOCAL_SILENCE_CHECK } from "@contracts/local-speech-model";
import {
  plannerStationaryHold,
  stationaryWindows,
} from "@contracts/stationary-hold";
import {
  encodeEditRequest,
  type PlannerStill,
} from "@contracts/planning-footage";
import { measureStationaryHold } from "./stationary-hold";

const option = { clipId: "c1", start: 2.6, end: 5 };
function scene() {
  const clips = [0, 1, 2].map(n => ({
    id: "c" + n,
    assetId: "a" + n,
    track: "video",
    inPoint: 0,
    outPoint: 2.5,
    start: n * 2.5,
    duration: 2.5,
  }));
  const project = {
    duration: 7.5,
    transcript: [],
    clips,
    sourceSpeech: clips.map(c => ({
      assetId: c.assetId,
      segments: [],
      provenance: {
        recordId: "r" + c.id,
        origin: "standard-edit",
        operation: "transcription",
        provider: "Local browser",
        model: LOCAL_SILENCE_CHECK,
      },
    })),
  } as unknown as EditProject;
  const assets = clips.map(c => ({
    id: c.assetId,
    size: 12500,
    width: 384,
    height: 216,
    duration: 2.5,
    status: "ready",
    kind: "video",
    contentType: "video/mp4",
  })) as Asset[];
  const packet = clips.map(c => ({
    assetId: c.assetId,
    input: "stills" as const,
    times: [0.08, 1.21, 2.36],
  }));
  const frames: PlannerStill[] = clips.flatMap((c, i) =>
    packet[i].times.map((sourceTime, j) => ({
      clipId: c.id,
      sourceTime,
      url: (i === 0 && !j) || (i === 2 && j === 2) ? "moving" : "held",
    }))
  );
  const placements = clips.map((c, clipIndex) => ({
    clipIndex,
    start: c.start,
    end: c.start + c.duration,
    sourceStart: 0,
    sourceEnd: c.duration,
  }));
  const read = async (value: string) => {
    const data = new Uint8ClampedArray(240 * 135 * 4);
    if (value === "moving") data.fill(96, 720, 1400);
    if (value === "blink") data[4400] = 128;
    return { width: 240, height: 135, data };
  };
  const cancel = new AbortController();
  const inspect = vi
    .fn<(asset: Asset, end: number, signal: AbortSignal) => Promise<boolean>>()
    .mockResolvedValue(true);
  const measure = () =>
    measureStationaryHold(
      project,
      assets,
      frames,
      cancel.signal,
      read,
      inspect
    );
  return {
    project,
    assets,
    packet,
    frames,
    placements,
    inspect,
    measure,
    cancel,
  };
}

it("checks intervening pictures and continuing reading time before offering one reversible comparison", async () => {
  const { project, packet, placements, measure, inspect } = scene();
  const report = await measure();
  expect(report).toEqual(option);
  expect(inspect.mock.calls.map(([a, end]) => [a.id, end])).toEqual([
    ["a1", 2.5],
    ["a2", 0.75],
  ]);
  const sent = plannerStationaryHold(project, packet, placements, {
    ...report,
    reason: "FAKE",
  });
  expect(sent?.alternative).toEqual({
    type: "silence",
    start: 2.6,
    end: 5,
    targetClipIds: ["c1"],
  });
  expect(JSON.stringify(sent)).not.toContain("FAKE");
  expect(project.duration).toBe(7.5);
});

it("preserves motion at either join, a one-pixel blink, static slides and uncertain coverage", async () => {
  for (const [at, url] of [
    [2, "moving"],
    [4, "blink"],
    [6, "moving"],
    [0, "held"],
    [8, "held"],
  ] as const) {
    const { frames, measure, inspect } = scene();
    frames[at].url = url;
    expect(await measure()).toBeUndefined();
    expect(inspect).not.toHaveBeenCalled();
  }
  const { frames, measure } = scene();
  frames[8].sourceTime = 2.1;
  expect(await measure()).toBeUndefined();
});

it("drops the suggestion when native decode fails, motion intervenes, or another shot starts too soon", async () => {
  const { inspect, measure, cancel } = scene();
  inspect.mockResolvedValueOnce(false);
  expect(await measure()).toBeUndefined();
  inspect.mockResolvedValueOnce(true).mockResolvedValueOnce(false);
  expect(await measure()).toBeUndefined();
  inspect.mockRejectedValueOnce(new Error("Cannot verify every frame"));
  expect(await measure()).toBeUndefined();
  inspect.mockImplementationOnce(async () => {
    cancel.abort();
    return false;
  });
  await expect(measure()).rejects.toMatchObject({ name: "AbortError" });
});

it("skips prior decisions, mixed media, locks, non-original clocks and missing or contradictory speech", async () => {
  for (const patch of [
    { locked: true },
    { hidden: true },
    { muted: true },
    { speed: 2 },
    { visual: { scale: 1.02 } },
    { inPoint: 1 },
    { start: 2.49 },
    { volume: 0.75 },
    { track: "overlay" },
    { assetId: "a0" },
  ]) {
    const { project } = scene();
    Object.assign(project.clips[1], patch);
    expect(stationaryWindows(project)).toEqual([]);
  }
  for (const patch of [
    { sourceReviews: [{}] },
    { trackSettings: [{}] },
    { transcript: [{}] },
    { referenceStyleBrief: "Slow" },
    { lastCommand: "Wait" },
    { proposedChanges: [{}] },
    { sourceSpeech: [] },
    { analyzerOptimization: {} },
  ]) {
    const { project } = scene();
    expect(stationaryWindows(Object.assign(project, patch))).toEqual([]);
  }
  const { project, assets, measure } = scene();
  assets[1].duration = 9;
  expect(await measure()).toBeUndefined();
  project.sourceSpeech![1].provenance!.model = "local-speech";
  expect(stationaryWindows(project)).toEqual([]);
});

it("reconstructs the exact choice from the three sampled and registered placements", () => {
  const { project, packet, placements } = scene();
  const verify = (claim: unknown) =>
    plannerStationaryHold(project, packet, placements, claim);
  for (const claim of [
    null,
    [option],
    { ...option, end: 5.2 },
    { ...option, clipId: "c2" },
  ])
    expect(verify(claim)).toBeUndefined();
  expect(
    plannerStationaryHold(project, packet, placements.slice(1), option)
  ).toBeUndefined();
  expect(
    plannerStationaryHold(project, packet.slice(0, 2), placements, option)
  ).toBeUndefined();
  packet[1].times = [0, 0.1, 0.2];
  expect(verify(option)).toBeUndefined();
});

it("preserves sampled status observations, omitting a hold if any picture cannot fit", () => {
  const { frames } = scene();
  frames[7].plate = { before: 1.17, held: 1.47, tokenHash: "a".repeat(64) };
  const encode = (sourceStills: PlannerStill[], padding = "") =>
    JSON.parse(
      encodeEditRequest({ padding, sourceStills, stationaryHold: option }, "r")
    );
  expect(encode(frames)).toMatchObject({
    sampledPlate: { clipId: "c2" },
    stationaryHold: option,
  });
  expect(encode([])).not.toHaveProperty("stationaryHold");
  const short = encode(frames, "é".repeat(999_850));
  expect(short.sourceStills.length).toBeLessThan(frames.length);
  expect(short).not.toHaveProperty("stationaryHold");
});
