import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { Asset, EditProject } from "@contracts/workspace";
import { copyInputsCurrent, createPlanningCopies } from "./planning-copies";
import { canSampleTimeline, planningStills } from "./planning-stills";
import { pausedPicture, TIMELINE_MEDIA_LIMITS } from "./timeline-media";
import { ANALYSIS_PROXY_BYTES } from "./analysis-proxy";
import { encodeEditRequest, STILL_MAX } from "@contracts/planning-footage";

const scope = {
  projectId: "p",
  ownerId: "o",
  ownerEmail: "a@test.invalid",
  brandId: "b",
};
const asset: Asset = {
  id: "original",
  status: "ready",
  kind: "video",
  createdAt: "first",
  contentType: "video/mp4",
  size: 85_838_496,
  duration: 148.04,
  width: 1280,
  height: 720,
  name: "Original",
  url: "private",
};
const project = {
  id: "p",
  duration: 148.04,
  clips: [
    {
      id: "a",
      assetId: asset.id,
      track: "video",
      start: 0,
      speed: 1,
      inPoint: 0,
      duration: 148.04,
      outPoint: 148.04,
    },
  ],
} as EditProject;
const file = new Blob(["copy"], { type: "video/mp4" });
const image = "data:image/jpeg;base64,/9j/2Q==";
beforeEach(() => {
  vi.useFakeTimers();
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

it("keeps an active retry stable across expiry without authorizing another read", () => {
  const cache = createPlanningCopies();
  cache.remember(asset, scope, file, 148.04);
  const active = cache.reader(scope, true);
  const other = cache.reader({ ...scope, ownerId: "other" }, true);
  vi.advanceTimersByTime(600_001);
  expect(cache.has(asset, scope)).toBe(false);
  expect(cache.reader(scope, true)(asset)).toBeUndefined();
  expect(active(asset)).toBe(file);
  expect(other(asset)).toBeUndefined();
  expect(active({ ...asset, createdAt: "replaced" })).toBeUndefined();
});

it("keeps an intermediate-size film only for full planning and never across owners", () => {
  const cache = createPlanningCopies();
  const film = { ...asset, size: 32 * 1024 * 1024 };
  cache.remember(film, scope, file, 148.04);
  expect(cache.reader(scope)(film)).toBeUndefined();
  cache.remember(film, scope, file, 148.04, true);
  expect(cache.reader(scope)(film)).toBe(file);
  expect(cache.reader({ ...scope, ownerId: "other" })(film)).toBeUndefined();
  expect(cache.reader({ ...scope, brandId: "other" })(film)).toBeUndefined();
  expect(cache.reader({ ...scope, projectId: "other" })(film)).toBeUndefined();
  vi.advanceTimersByTime(600_001);
  expect(cache.reader(scope)(film)).toBeUndefined();
});

it("allows metadata refresh but refuses a changed placement or missing source", () => {
  expect(
    copyInputsCurrent(project, [asset], project, [
      { ...asset, url: "fresh", name: "new" },
    ])
  ).toBe(true);
  expect(copyInputsCurrent(project, [asset], project, [])).toBe(false);
  expect(
    copyInputsCurrent(project, [asset], project, [
      { ...asset, createdAt: "later" },
    ])
  ).toBe(false);
  expect(
    copyInputsCurrent(
      project,
      [asset],
      {
        ...project,
        clips: [{ ...project.clips[0], inPoint: 1 }],
      },
      [asset]
    )
  ).toBe(false);
});

it("retries a transient paused frame without inventing timestamps, masking errors or ignoring Stop", async () => {
  const video = {} as HTMLVideoElement;
  const owner = new AbortController();
  let attempts = 0;
  vi.stubGlobal(
    "VideoFrame",
    class {
      timestamp = 320_000;
      constructor() {
        attempts++;
        if (attempts < 3)
          throw new DOMException("surface", "InvalidStateError");
      }
    }
  );
  const frame = pausedPicture(video, owner.signal);
  await vi.advanceTimersByTimeAsync(80);
  expect((await frame).timestamp).toBe(320_000);
  expect(attempts).toBe(3);
  attempts = 0;
  const pending = pausedPicture(video, owner.signal);
  owner.abort();
  await expect(pending).rejects.toMatchObject({ name: "AbortError" });
  expect(attempts).toBe(1);
  expect(vi.getTimerCount()).toBe(0);
  vi.stubGlobal(
    "VideoFrame",
    class {
      constructor() {
        throw new DOMException("unreadable", "SecurityError");
      }
    }
  );
  await expect(
    pausedPicture(video, new AbortController().signal)
  ).rejects.toMatchObject({ name: "SecurityError" });
});

it("binds the local review copy to the project, account, brand, and immutable upload", () => {
  const cache = createPlanningCopies();
  const copy = cache.reader(scope);
  cache.remember(asset, scope, file, 148.04);
  expect(copy({ ...asset, url: "renewed", name: "renamed" })).toBe(file);
  for (const change of [
    { ownerId: "x" },
    { ownerEmail: "b@test.invalid" },
    { brandId: "x" },
    { projectId: "q" },
  ])
    expect(cache.reader({ ...scope, ...change })(asset)).toBeUndefined();
  for (const change of [
    { id: "other" },
    { duration: 148 },
    { width: 700 },
    { size: asset.size + 1 },
    { createdAt: "later" },
    { kind: "export" as const },
    { status: "failed" as const },
  ])
    expect(copy({ ...asset, ...change })).toBeUndefined();
  cache.clear();
  expect(copy(asset)).toBeUndefined();
  expect(vi.getTimerCount()).toBe(0);
});

it("refuses mismatched, small, empty and over-budget copies and evicts old files", () => {
  const cache = createPlanningCopies();
  const copy = cache.reader(scope);
  const max = new Blob([new Uint8Array(ANALYSIS_PROXY_BYTES)], {
    type: file.type,
  });
  const small = { ...asset, size: TIMELINE_MEDIA_LIMITS.videoBytes };
  for (const blob of [
    new Blob([], { type: file.type }),
    new Blob([file]),
    new Blob([max, file], { type: file.type }),
  ])
    cache.remember(asset, scope, blob, 148.04);
  cache.remember(asset, scope, file, 149);
  cache.remember(small, scope, file, 148.04);
  expect(copy(asset)).toBeUndefined();
  expect(copy(small)).toBeUndefined();
  cache.remember(asset, scope, file, 148.04);
  const other = { ...asset, id: "other" };
  cache.remember(other, scope, max, 148.04);
  expect(copy(asset)).toBeUndefined();
  expect(copy(other)).toBe(max);
  vi.advanceTimersByTime(600_000);
  expect(copy(other)).toBeUndefined();
  expect(vi.getTimerCount()).toBe(0);
});

it("preserves original budgets and clip IDs, suppresses pixel inferences, and leaves no object URL", async () => {
  const cache = createPlanningCopies();
  const copy = cache.reader(scope);
  const can = () =>
    canSampleTimeline(project, [asset], a => cache.has(a, scope));
  expect(can()).toBe(false);
  cache.remember(asset, scope, file, 148.04);
  expect(can()).toBe(true);
  const abort = new AbortController();
  const revoke = vi.spyOn(URL, "revokeObjectURL");
  const read = vi.fn(async (local: Asset, times: readonly number[]) =>
    times.map(sourceTime => ({
      sourceTime,
      url: image,
      plate: undefined,
      box: undefined,
      local,
    }))
  );
  const normal = await planningStills(
    project,
    [asset],
    abort.signal,
    read,
    undefined,
    undefined,
    copy
  );
  expect(normal).toHaveLength(3);
  const timed = await planningStills(
    project,
    [asset],
    abort.signal,
    read,
    "timed-frames",
    { start: 139, end: 140 },
    copy
  );
  expect(timed).toHaveLength(18);
  expect(timed.some(x => x.sourceTime >= 139 && x.sourceTime < 140)).toBe(true);
  expect(
    timed.every(
      x => x.clipId === "a" && !("plate" in x || "box" in x || "local" in x)
    )
  ).toBe(true);
  for (const [decoder] of read.mock.calls) {
    expect(decoder.url.startsWith("blob:")).toBe(true);
    expect(decoder.size).toBe(file.size);
    expect(revoke).toHaveBeenCalledWith(decoder.url);
  }
  expect(asset.url).toBe("private");
  expect(asset.size).toBe(85_838_496);
  expect(revoke).toHaveBeenCalledTimes(2);
  cache.clear();
  expect(
    await planningStills(
      project,
      [asset],
      abort.signal,
      read,
      "timed-frames",
      undefined,
      copy
    )
  ).toEqual([]);
  expect(read).toHaveBeenCalledTimes(2);
});

it("keeps the original strip, adding two pairs from the same clock only when all fit", async () => {
  const cache = createPlanningCopies(),
    revoke = vi.spyOn(URL, "revokeObjectURL");
  cache.remember(asset, scope, file, 148.04);
  const copy = cache.reader(scope),
    signal = new AbortController().signal;
  const samples = [0.16, 1.99, 146.06, 147.83].map(sourceTime => ({
    sourceTime,
    url: image,
  }));
  const read = vi.fn(async (_: Asset, times: readonly number[]) =>
    times.map((sourceTime, i) => ({
      sourceTime,
      url: image,
      boundaryFrames: i === 2 ? samples : undefined,
    }))
  );
  const normal = await planningStills(
    project,
    [asset],
    signal,
    read,
    undefined,
    undefined,
    copy
  );
  expect(read).toHaveBeenCalledOnce();
  expect(revoke).toHaveBeenCalledOnce();
  expect(normal).toHaveLength(3);
  expect(normal[2].boundaryFrames).toEqual(samples);
  const body = (graphicRequest = "", extra = {}) =>
    encodeEditRequest(
      {
        project,
        sourceStills: normal,
        graphicRequest,
        ...extra,
      },
      "test"
    );
  const pair = JSON.parse(
    body("Fai tu!", { speechRestarts: [{ sourceTime: 9 }] })
  );
  expect(
    pair.sourceStills.map((s: { sourceTime: number }) => s.sourceTime)
  ).toEqual([0.16, 1.99, ...normal.map(f => f.sourceTime), 146.06, 147.83]);
  expect(pair.speechRestarts).toEqual([{ sourceTime: 9 }]);
  expect(body()).not.toContain("boundaryFrames");
  expect(
    JSON.parse(body("Do not touch the opening")).sourceStills
  ).toHaveLength(3);
  expect(
    JSON.parse(body("", { sourceMode: "timed-frames" })).sourceStills
  ).toHaveLength(3);
  const size = new TextEncoder().encode(body("", { padding: "" })).length;
  const tight = { padding: "z".repeat(2_000_001 - size) };
  expect(JSON.parse(body("", tight)).sourceStills).toHaveLength(3);
  for (const [i, value] of [
    [0, 3],
    [1, NaN],
    [3, 145],
  ] as const) {
    const saved = samples[i].sourceTime;
    samples[i].sourceTime = value;
    expect(JSON.parse(body()).sourceStills).toHaveLength(3);
    samples[i].sourceTime = saved;
  }
  samples[1].url = image.padEnd(STILL_MAX + 1, "x");
  expect(JSON.parse(body()).sourceStills).toHaveLength(3);
  samples[1].url = image;
  for (const edit of [
    { referenceStyleBrief: "Close" },
    { clips: [{ ...project.clips[0], inPoint: 1 }] },
    { clips: [{ ...project.clips[0], locked: true }] },
  ]) {
    const frames = await planningStills(
      { ...project, ...edit },
      [asset],
      signal,
      read,
      undefined,
      undefined,
      copy
    );
    expect(frames).toHaveLength(3);
    expect(frames[2].boundaryFrames).toBeUndefined();
  }
  const ordinary = await planningStills(
    project,
    [asset],
    signal,
    read,
    undefined,
    undefined,
    copy,
    false
  );
  expect(ordinary[2].boundaryFrames).toBeUndefined();
  cache.clear();
});

it("cleans up a broken local decode or cancellation without a second source read", async () => {
  const cache = createPlanningCopies();
  const copy = cache.reader(scope);
  cache.remember(asset, scope, file, 148.04);
  const revoke = vi.spyOn(URL, "revokeObjectURL");
  for (const cancel of [false, true]) {
    const owner = new AbortController();
    const read = vi.fn(async () => {
      if (cancel) owner.abort();
      throw Error("cannot decode");
    });
    const run = planningStills(
      project,
      [asset],
      owner.signal,
      read,
      "timed-frames",
      undefined,
      copy
    );
    if (cancel) await expect(run).rejects.toMatchObject({ name: "AbortError" });
    else expect(await run).toEqual([]);
    expect(read).toHaveBeenCalledOnce();
    expect(read.mock.calls[0].at(-1)).toBe(true);
  }
  expect(revoke).toHaveBeenCalledTimes(2);
  cache.clear();
});
