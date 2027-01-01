import { afterEach, describe, expect, it, vi } from "vitest";
import { canSampleGrade, canSampleTimeline, planningStills, sampleGradeRange } from "./planning-stills";
import { cachedTimelineThumbnails, timelineThumbnails } from "./timeline-media";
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

const clip = {
  ...project.clips[0],
  inPoint: 0,
  speed: 1,
  outPoint: 10.76,
  duration: 10.76,
};
const movie = {
  ...assets[0],
  duration: 10.76,
  size: 4220539,
  width: 1920,
  height: 1080,
};
const single = { ...project, clips: [clip], duration: clip.duration };
const jpeg = "data:image/jpeg;base64,/9j/2Q==";
const reader = async (_asset: Asset, times: readonly number[]) =>
  times.map(t => ({ sourceTime: t, url: jpeg }));

describe("ordinary planning with returning shots", () => {
  const first = { ...clip, id: "opening", lane: 1, duration: 4, outPoint: 4 };
  const last = {
    ...first, id: "answer", start: 4, inPoint: 8, outPoint: 14, speed: 2, duration: 3,
  };
  const large = { ...movie, duration: 20, size: 25 * 1024 * 1024 };
  const signal = new AbortController().signal;
  const split = { ...single, duration: 7, clips: [first, last] };
  const second = {
    ...first, id: "middle", assetId: "middle", start: 4, duration: 0.52, outPoint: 0.52,
  };
  const pair = { ...split, duration: 7.52, clips: [first, second, { ...last, start: 4.52 }] };
  const pairAssets = [
    { ...large, size: 26 * 1024 * 1024, url: "blob:local" },
    { ...large, id: second.assetId, url: "/api/other" },
  ];

  it("uses the idle worker for one return while keeping the first pictures in front", async () => {
    const calls: string[] = [];
    let release!: () => void;
    const gate = new Promise<void>(resolve => { release = resolve; });
    const pending = planningStills(pair, pairAssets, signal, async (a, times) => {
      calls.push(times[0] > 4 ? last.id : a.id);
      if (a.id === second.assetId) await gate;
      return reader(a, times);
    });
    await new Promise(resolve => setTimeout(resolve, 0));
    const before = [...calls];
    release();
    const frames = await pending;
    expect(before).toEqual([large.id, second.assetId, last.id]);
    expect(calls).toEqual(before);
    expect(frames.map(f => f.clipId)).toEqual([
      first.id, second.id, first.id, first.id, last.id, last.id, last.id,
    ]);
  });

  it("retains completed returns at the ordinary deadline and propagates owner cancellation", async () => {
    for (const ownerCancels of [false, true]) {
      const owner = new AbortController(), timer = new AbortController();
      const timeout = vi.spyOn(AbortSignal, "timeout").mockReturnValue(timer.signal);
      try {
        const pending = planningStills(pair, pairAssets, owner.signal, async (a, times, abort) => {
          if (a.id === second.assetId)
            return new Promise<never>((_, reject) =>
              abort.addEventListener("abort", () => reject(abort.reason), { once: true })
            );
          return reader(a, times);
        });
        await new Promise(resolve => setTimeout(resolve, 0));
        (ownerCancels ? owner : timer).abort();
        if (ownerCancels) await expect(pending).rejects.toMatchObject({ name: "AbortError" });
        else expect((await pending).map(f => f.clipId)).toEqual([
          first.id, first.id, first.id, last.id, last.id, last.id,
        ]);
        expect(timeout).toHaveBeenCalledExactlyOnceWith(8500);
      } finally {
        timeout.mockRestore();
      }
    }
  });

  it("does not anticipate a repeat or spend unreserved space while another strip is pending", async () => {
    for (const scenario of ["repeat", "oversize", "remote"]) {
      const repeat = scenario === "repeat";
      const calls: string[] = [];
      let release!: () => void;
      const gate = new Promise<void>(resolve => { release = resolve; });
      const run = repeat ? { ...pair, clips: [first, second, { ...first, id: last.id, start: 4.52 }] } : pair;
      const sources = scenario === "remote"
        ? [{ ...pairAssets[0], url: "/api/remote" }, pairAssets[1]] : pairAssets;
      const pending = planningStills(run, sources, signal, async (a, times) => {
        calls.push(a.id);
        if (a.id === second.assetId) await gate;
        return times.map(sourceTime => ({ sourceTime, url: scenario === "oversize" ? "a".repeat(100000) : jpeg }));
      });
      await new Promise(resolve => setTimeout(resolve, 0));
      const before = [...calls];
      release();
      const frames = await pending;
      expect(before).toEqual([large.id, second.assetId]);
      expect(calls).toHaveLength(repeat ? 2 : 3);
      expect(frames).toHaveLength(repeat ? 4 : 7);
    }
  });

  it("keeps the first strip and samples the returned source on its own clock", async () => {
    const read = vi.fn(reader);
    const frames = await planningStills(split, [large], signal, read);
    expect(frames.slice(0, 3).map(f => f.sourceTime)).toEqual([0.64, 2, 3.36]);
    const answer = frames.filter(f => f.clipId === last.id);
    expect(answer.map(f => f.sourceTime)).toEqual([8.96, 11, 13.04]);
    expect(read).toHaveBeenCalledTimes(2);
    expect(await planningStills(split, [movie], signal, read)).toEqual([]);
    expect(read).toHaveBeenCalledTimes(2);
  });

  it("keeps exact repeats, images, hidden clips and non-solo lanes out of extra work", async () => {
    const read = vi.fn(reader);
    const run = {
      ...split,
      clips: [
        first, { ...last, hidden: true }, { ...last, lane: 2, id: "other" },
        { ...first, id: "same", start: 4, duration: 2, speed: 2 },
      ],
      trackSettings: [{ kind: "video" as const, number: 1, soloPicture: true }],
    };
    const frames = await planningStills(run, [large], signal, read);
    expect(frames.map(f => f.clipId)).toEqual(["opening", "opening", "opening"]);
    expect(read).toHaveBeenCalledOnce();
    expect(await planningStills(split, [{ ...large, kind: "image" }], signal, reader))
      .toEqual([{ clipId: first.id, sourceTime: 0, url: jpeg }]);
  });

  it("deduplicates shared pictures but retains the new part of an overlapping trim", async () => {
    const overlap = { ...last, inPoint: 2, outPoint: 6, duration: 8, speed: 0.5 };
    const run = { ...split, duration: 12, clips: [first, overlap] };
    const read = async (a: Asset, times: readonly number[]) =>
      reader(a, times[0] > 2 ? [2, 4, 5.96, 6] : times);
    const frames = await planningStills(run, [large], signal, read);
    expect(frames.map(f => f.sourceTime)).toEqual([0.64, 2, 3.36, 4, 5.96]);
  });

  it("keeps the old strip under pressure and bounds returned windows and bytes", async () => {
    const visits = Array.from({ length: 28 }, (_, i) => ({
      ...first, id: String(i), inPoint: i, outPoint: i + 1, duration: 1, start: i,
    }));
    const run = { ...single, duration: visits.length, clips: visits };
    const asset = { ...large, duration: run.duration };
    const read = vi.fn(reader);
    const frames = await planningStills(run, [asset], signal, read);
    expect(frames).toHaveLength(18);
    expect(read.mock.calls.length).toBeLessThanOrEqual(18);
    expect(frames.slice(0, 3).map(f => f.clipId)).toEqual(["0", "0", "0"]);
    expect(frames.some(f => f.clipId === "27")).toBe(true);
    const full = await planningStills(run, [asset], signal,
      async (_, times) => times.map(sourceTime => ({ sourceTime, url: "j".repeat(150001) })));
    expect(full).toHaveLength(5);
    expect(full.reduce((total, f) => total + f.url.length, 0)).toBeLessThanOrEqual(900000);
  });

  it("preserves the first visit if a return fails and respects cancellation", async () => {
    const read = async (a: Asset, times: readonly number[]) => {
      if (times[0] > 4) throw Error("unavailable return");
      return reader(a, times);
    };
    expect(await planningStills(split, [large], signal, read)).toHaveLength(3);
    const cancel = new AbortController();
    await expect(planningStills(split, [large], cancel.signal, async (a, times) => {
      if (times[0] > 4) cancel.abort();
      return reader(a, times);
    })).rejects.toMatchObject({ name: "AbortError" });
  });
});

const capture = (
  p: EditProject = single,
  source: Asset[] = [movie],
  read: typeof timelineThumbnails = reader,
  signal = new AbortController().signal
) => planningStills(p, source, signal, read, "timed-frames");

describe("explicit timed-frame recovery", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  const twelve = {
    ...single,
    duration: 12,
    clips: [{ ...clip, duration: 12, outPoint: 12 }],
  };
  const longMovie = { ...movie, duration: 12 };
  const grade = (
    start: number,
    end: number,
    read: typeof timelineThumbnails = reader,
    run: EditProject = twelve
  ) =>
    planningStills(
      run,
      [longMovie],
      new AbortController().signal,
      read,
      "timed-frames",
      { start, end }
    );

  it.each([
    [7, 10],
    [7.25, 7.35],
    [0, 0.1],
    [11.9, 12],
  ])(
    "reserves verified pictures in [%s, %s) within the same full-shot budget",
    async (start, end) => {
      const read = vi.fn(async (_: Asset, times: readonly number[]) =>
        times.map(t => ({ sourceTime: Math.floor(t * 25) / 25, url: jpeg }))
      );
      const result = await grade(start, end, read);
      expect(read).toHaveBeenCalledOnce();
      const requested = read.mock.calls[0][1];
      expect(requested).toHaveLength(18);
      expect(requested.some(t => t >= start && t < end)).toBe(true);
      const times = result.map(f => f.sourceTime);
      expect(times).toEqual(requested.map(t => Math.floor(t * 25) / 25));
      expect(times.some(t => t >= start && t < end)).toBe(true);
      expect(times[0]).toBeLessThan(0.13);
      expect(times.at(-1)).toBeGreaterThan(11.8);
    }
  );

  it("uses each placement's source clock even when a short grade straddles a repeated take", async () => {
    const run = {
      ...twelve,
      clips: [
        {
          ...clip,
          id: "fast",
          speed: 2,
          duration: 4,
          inPoint: 2,
          outPoint: 10,
        },
        {
          ...clip,
          id: "slow",
          speed: 0.5,
          start: 4,
          duration: 8,
          inPoint: 1,
          outPoint: 5,
        },
      ],
    };
    vi.stubGlobal("VideoFrame", class {});
    const read = vi.fn(async (_: Asset, times: readonly number[]) =>
      times.map(t => ({ sourceTime: Math.floor(t * 25) / 25, url: jpeg }))
    );
    const result = await grade(3.95, 4.05, read, run);
    expect(read).toHaveBeenCalledOnce();
    expect(result).toHaveLength(18);
    expect(
      result.some(
        f => f.clipId === "fast" && f.sourceTime >= 9.9 && f.sourceTime < 10
      )
    ).toBe(true);
    expect(result.some(f => f.clipId === "slow" && f.sourceTime === 1)).toBe(
      true
    );
    expect(
      await grade(
        3.95,
        4.05,
        async (asset, times) =>
          (await reader(asset, times)).map(f =>
            f.sourceTime < 1.025 ? { ...f, sourceTime: 1.04 } : f
          ),
        run
      )
    ).toEqual([]);
  });

  it("finds the only available picture late in a 100 ms window at 10 fps", async () => {
    vi.stubGlobal("VideoFrame", class {});
    const result = await grade(7.21, 7.31, async (_, times) =>
      times.map(t => ({ sourceTime: Math.floor(t * 10) / 10, url: jpeg }))
    );
    expect(result).toContainEqual({
      clipId: clip.id,
      sourceTime: 7.3,
      url: jpeg,
    });
  });

  it("retains all six shots at the budget limit, including an edge probe and a late PTS in slow motion", async () => {
    vi.stubGlobal("VideoFrame", class {});
    const run = {
      ...twelve,
      clips: Array.from({ length: 6 }, (_, i) => ({
        ...clip,
        id: String(i),
        start: i * 2,
        duration: 2,
        speed: 0.25,
        inPoint: 0,
        outPoint: 0.5,
      })),
    };
    // At 25 fps the only picture in [0.02, 0.045) starts at 0.04.
    const result = await grade(
      6.08,
      6.18,
      async (_, times) =>
        times.map(t => ({ sourceTime: Math.floor(t * 25) / 25, url: jpeg })),
      run
    );
    expect(result).toHaveLength(18);
    expect(result).toContainEqual({ clipId: "3", sourceTime: 0.04, url: jpeg });
    for (const c of run.clips) {
      const times = result
        .filter(f => f.clipId === c.id)
        .map(f => f.sourceTime);
      expect(new Set(times).size).toBe(3);
      expect(Math.min(...times)).toBeLessThanOrEqual(0.175);
      expect(Math.max(...times)).toBeGreaterThanOrEqual(0.325);
    }
  });

  it("fails closed when the requested picture is absent, invalid or just outside the half-open window", async () => {
    for (const bad of [7.24, 7.35, NaN]) {
      expect(
        await grade(7.25, 7.35, async (_, times) =>
          times.map(t => ({
            sourceTime: t >= 7.25 && t < 7.35 ? bad : t,
            url: jpeg,
          }))
        )
      ).toEqual([]);
    }
    expect(
      await grade(7.25, 7.35, async (asset, times) =>
        (await reader(asset, times)).map(f =>
          f.sourceTime >= 7.25 && f.sourceTime < 7.35 ? { ...f, url: "" } : f
        )
      )
    ).toEqual([]);
    const read = vi.fn(reader);
    for (const [start, end] of [
      [-1, 0.5],
      [2, 2],
      [4, 3],
      [NaN, 1],
      [8, 13],
    ]) {
      expect(await grade(start, end, read)).toEqual([]);
    }
    expect(
      await grade(6, 8, read, {
        ...twelve,
        clips: [
          { ...clip, duration: 6.5 },
          { ...clip, id: "b", start: 7, duration: 5 },
        ],
      })
    ).toEqual([]);
    expect(read).not.toHaveBeenCalled();
  });

  it("uses high-quality samples for an otherwise covered video and preserves actual presentation times", async () => {
    const read = vi.fn(async (_: Asset, times: readonly number[]) =>
      times.map(t => ({ sourceTime: Math.ceil(t * 25) / 25, url: jpeg }))
    );
    expect(canSampleTimeline(single, [movie])).toBe(true);
    expect(
      await planningStills(single, [movie], new AbortController().signal, read)
    ).toEqual([]);
    expect(read).not.toHaveBeenCalled();
    const frames = await capture(single, [movie], read);
    expect(read).toHaveBeenCalledWith(
      movie,
      expect.any(Array),
      expect.any(AbortSignal),
      "timed-frames",
      "state-change"
    );
    expect(new Set(frames.map(f => f.sourceTime)).size).toBe(18);
    expect(frames[0].sourceTime).toBe(0.08);
    expect(frames.at(-1)?.sourceTime).toBe(10.64);
    expect(frames[1].sourceTime).toBe(0.72);
    expect(frames[1].sourceTime).not.toEqual(read.mock.calls[0][1][1]);
  });

  it("reserves each repeated take and photo, includes current evidence and omits hidden sources", async () => {
    const photo = {
      ...movie,
      id: "photo",
      kind: "image" as const,
      contentType: "image/jpeg",
    };
    const run = {
      ...single,
      clips: [
        { ...clip, id: "long", duration: 7.5, outPoint: 7.5 },
        {
          ...clip,
          id: "tail",
          start: 7.5,
          duration: 1,
          inPoint: 8,
          outPoint: 10,
          speed: 2,
        },
        {
          ...clip,
          id: "insert",
          start: 3,
          duration: 0.4,
          inPoint: 2,
          outPoint: 2.4,
          track: "overlay" as const,
        },
        { ...clip, id: "frozen", assetId: "photo", start: 1, duration: 4 },
        { ...clip, id: "other", assetId: "missing", hidden: true },
        { ...clip, id: "handle", assetId: "missing", transitionHandle: true },
        { ...clip, id: "sound", assetId: "missing", track: "audio" as const },
        { ...clip, id: "outside", assetId: "missing", start: 11 },
      ],
      sourceReviews: [
        {
          assetId: movie.id,
          reviewedAt: "2026-03-08",
          moments: [
            { start: 7.6, end: 7.8, note: "trimmed out" },
            { start: 8.7, end: 8.9, note: "in take" },
          ],
        },
      ],
    } as EditProject;
    const read = vi.fn(reader);
    const frames = await capture(run, [movie, photo], read);
    expect(read).toHaveBeenCalledTimes(2);
    expect(frames).toHaveLength(18);
    const at = (id: string) =>
      frames.filter(f => f.clipId === id).map(f => f.sourceTime);
    expect(at("tail")).toHaveLength(3);
    expect(at("tail")).toContain(8.8);
    expect(at("tail").every(t => t >= 8 && t < 10)).toBe(true);
    expect(at("long")).toHaveLength(13);
    expect(at("long").every(t => t < 7.5)).toBe(true);
    expect(at("insert")).toEqual([2.2]);
    expect(at("frozen")).toEqual([0]);
  });

  it("matches the backend minimum on either clock and honors picture solo", async () => {
    const run = {
      ...single,
      trackSettings: [{ kind: "video" as const, number: 1, soloPicture: true }],
      clips: [
        { ...clip, id: "a", duration: 1, speed: 0.5 },
        { ...clip, id: "b", duration: 0.5, start: 1, speed: 2 },
        { ...clip, id: "c", assetId: "absent", lane: 2 },
      ],
    };
    const frames = await capture(run);
    expect(frames.filter(f => f.clipId === "a")).toHaveLength(3);
    expect(frames.filter(f => f.clipId === "b")).toHaveLength(3);
    expect(frames.filter(f => f.clipId === "c")).toHaveLength(0);
  });

  it("refuses absent, oversized and over-budget sources before starting work", async () => {
    const read = vi.fn(reader);
    for (const input of [
      [],
      [{ ...movie, status: "failed" as const }],
      [{ ...movie, size: 80 * 1024 * 1024 }],
      [{ ...movie, kind: "image" as const }],
    ]) {
      expect(canSampleTimeline(single, input)).toBe(false);
      expect(await capture(single, input, read)).toEqual([]);
    }
    const many = {
      ...single,
      clips: Array.from({ length: 7 }, (_, i) => ({
        ...clip,
        id: String(i),
        start: i,
        duration: 1,
      })),
    };
    expect(canSampleTimeline(many, [movie])).toBe(false);
    expect(await capture(many, [movie], read)).toEqual([]);
    expect(read).not.toHaveBeenCalled();
  });

  it("rejects unseen takes, stale or duplicate frames and invalid payloads", async () => {
    const run = {
      ...single,
      clips: [
        { ...clip, duration: 1 },
        { ...clip, id: "next", assetId: "1", start: 1, duration: 1 },
      ],
    };
    const inputs = [movie, { ...movie, id: "1" }];
    for (const bad of [
      () => [],
      () => {
        throw Error("corrupt");
      },
      () => [0.08, 0.08, 0.86].map(sourceTime => ({ sourceTime, url: jpeg })),
      () => [0.36, 0.51, 0.93].map(sourceTime => ({ sourceTime, url: jpeg })),
      () => [0.09, 0.27, 0.64].map(sourceTime => ({ sourceTime, url: jpeg })),
      () => [0.1, 0.5, 1].map(sourceTime => ({ sourceTime, url: jpeg })),
      () =>
        [0.1, 0.5, 0.8].map(sourceTime => ({
          sourceTime,
          url: "https://example.test/no",
        })),
      () =>
        [0.1, 0.5, 0.8].map(sourceTime => ({
          sourceTime,
          url: jpeg + "0".repeat(160000),
        })),
    ]) {
      const result = await capture(run, inputs, async (asset, times) =>
        asset.id === movie.id ? bad() : reader(asset, times)
      );
      expect(result).toEqual([]);
    }
  });

  it("enforces the full packet limit even on individually small enough frames", async () => {
    expect(
      await capture(single, [movie], async (_, times) =>
        times.map(sourceTime => ({ sourceTime, url: jpeg + "0".repeat(51000) }))
      )
    ).toEqual([]);
  });

  it("uses the same decoder with separate planning limits, quality, cache and cleanup", async () => {
    const remove = vi.fn();
    class FakeVideo extends EventTarget {
      style = {};
      videoWidth = 1920;
      videoHeight = 1080;
      duration = 10.76;
      setAttribute() {}
      removeAttribute() {}
      pause() {}
      load() {}
      remove = remove;
      set src(_src: string) {
        queueMicrotask(() => this.dispatchEvent(new Event("loadedmetadata")));
      }
      position = 0;
      get currentTime() {
        return this.position;
      }
      set currentTime(t: number) {
        this.position = t;
        queueMicrotask(() => this.dispatchEvent(new Event("seeked")));
      }
      requestVideoFrameCallback(report: VideoFrameRequestCallback) {
        queueMicrotask(() =>
          report(0, {
            mediaTime: this.position + 0.002,
          } as VideoFrameCallbackMetadata)
        );
        return 1;
      }
      cancelVideoFrameCallback() {}
      async play() {}
    }
    const context = { imageSmoothingQuality: "low", drawImage: vi.fn() };
    const canvas = {
      width: 0,
      height: 0,
      getContext: () => context,
      toDataURL: vi.fn(
        (_type: string, quality: number) =>
          jpeg + (quality === 0.9 ? "A".repeat(51000) : "")
      ),
    };
    vi.stubGlobal("HTMLVideoElement", FakeVideo);
    vi.stubGlobal("document", {
      body: { appendChild: vi.fn() },
      createElement: (tag: string) =>
        tag === "video" ? new FakeVideo() : canvas,
    });
    const asset = { ...movie, id: "retry-media", url: "blob:offline" };
    const run = { ...single, clips: [{ ...clip, assetId: asset.id }] };
    const signal = new AbortController().signal;
    const sampled = await planningStills(
      run,
      [asset],
      signal,
      undefined,
      "timed-frames"
    );
    expect(sampled).toHaveLength(18);
    expect(sampled[0].sourceTime).toBeCloseTo(0.082);
    expect(canvas.width).toBe(240);
    expect(canvas.height).toBe(135);
    expect(context.imageSmoothingQuality).toBe("high");
    expect(canvas.toDataURL).toHaveBeenNthCalledWith(1, "image/jpeg", 0.9);
    expect(canvas.toDataURL).toHaveBeenNthCalledWith(2, "image/jpeg", 0.8);
    expect(sampled.every(f => f.url === jpeg)).toBe(true);
    const times = sampled.map(f => f.sourceTime - 0.002);
    expect(cachedTimelineThumbnails(asset, times)).toBeUndefined();
    const normal = await timelineThumbnails(asset, times, signal);
    expect(normal).toHaveLength(12);
    expect(cachedTimelineThumbnails(asset, times)).toBe(normal);
    expect(cachedTimelineThumbnails({ ...asset, url: "/api/new" }, times)).toBeUndefined();
    expect(cachedTimelineThumbnails(asset, times.slice(1))).toBeUndefined();
    expect(canvas.toDataURL).toHaveBeenLastCalledWith("image/jpeg", 0.6);
    await timelineThumbnails(asset, times.slice(0, 12), signal, "timed-frames");
    expect(canvas.toDataURL).toHaveBeenLastCalledWith("image/jpeg", 0.8);
    expect(remove).toHaveBeenCalledTimes(3);

    // The full-size grade source cannot leak into ordinary thumbnail
    // fetches, a retry, a later account or a different timeline.
    const huge = { ...asset, id:"big", size:113200292 };
    const interval={start:4.2,end:6.7};
    const target={...run, clips:[
      {...clip,id:"early",assetId:"not-in-scope",duration:3,outPoint:3},
      {...clip,id:"active",assetId:huge.id,start:3,duration:5,inPoint:1,outPoint:8.5,speed:1.5},
    ]};
    const url = vi.spyOn(URL, "createObjectURL").mockReturnValue("blob:fresh");
    const revoke = vi.spyOn(URL, "revokeObjectURL").mockImplementation(()=>{});
    const download = vi.fn(async () => ({ size:huge.size, type:"video/mp4" }) as Blob);
    expect(canSampleGrade(target,[huge],interval)).toBe(true);
    expect(canSampleGrade(target,[huge],{start:2,end:4})).toBe(false);
    expect(canSampleTimeline(target,[huge])).toBe(false);
    const frames = await sampleGradeRange(target,[huge],signal,interval,download);
    expect(frames.length).toBeGreaterThanOrEqual(3);
    expect(frames.every(f=> f.clipId==="active" && f.sourceTime>=2.8 && f.sourceTime<6.55)).toBe(true);
    expect(download).toHaveBeenCalledWith(huge,expect.any(AbortSignal));
    expect(revoke).toHaveBeenCalledWith("blob:fresh");
    await expect(timelineThumbnails(huge,[2.8],signal)).rejects.toThrow("size limit");
    for (const fail of [
      async () => ({ size:huge.size-1, type:"video/mp4" }) as Blob,
      async () => ({ size:huge.size, type:"text/html" }) as Blob,
      async () => { throw Error("Account changed."); },
    ]) expect(await sampleGradeRange(target,[huge],signal,interval,fail)).toEqual([]);
    expect(url).toHaveBeenCalledTimes(1);
    const closed=new AbortController();
    closed.abort();
    await expect(sampleGradeRange(target,[huge],closed.signal,interval,download)).rejects.toMatchObject({name:"AbortError"});
    expect(download).toHaveBeenCalledTimes(1);
  });

  it("bounds a stalled decoder and propagates user cancellation", async () => {
    const timer = new AbortController();
    vi.spyOn(AbortSignal, "timeout").mockReturnValue(timer.signal);
    const stall = () => new Promise<never>(() => {});
    const pending = capture(single, [movie], stall);
    timer.abort();
    expect(await pending).toEqual([]);
    vi.restoreAllMocks();
    const owner = new AbortController();
    const waiting = capture(single, [movie], stall, owner.signal);
    owner.abort();
    await expect(waiting).rejects.toMatchObject({ name: "AbortError" });
  });
});
