import { afterEach, describe, expect, it, vi } from "vitest";
import type { Asset, EditProject } from "@contracts/workspace";
import { encodeEditRequest, STILL_COUNT, STILL_MAX, STILL_PACKET, type PlannerStill } from "@contracts/planning-footage";
import { planningStills } from "./planning-stills";
import { closingStatePair } from "./planning-state-change";

const row = (sourceTime: number) => ({ sourceTime, url: "jpeg-" + sourceTime });
const before = new Uint8Array(48 * 48 * 3);
const after = before.slice();
for (let x = 25; x < 33; x++)
  for (let y = 8; y < 16; y++) after[(y * 48 + x) * 3] = 192;

it("uses decoded times on either side of a compact step with at most eight seeks", async () => {
  const probe = vi.fn(async (t: number) => {
    const actual = Math.floor(t * 25) / 25;
    return { sourceTime: actual, pixels: actual >= 5.32 ? after : before, encode: () => row(actual).url };
  });
  const frames = [1, 4, 6].map(row);
  expect(await closingStatePair(frames, [before, before, after], probe))
    .toEqual([row(5.28), row(5.32)]);
  expect(probe.mock.calls.length).toBeLessThanOrEqual(8);
  expect(frames).toEqual([1, 4, 6].map(row));
});

it("skips static or wide changes and abandons fades, transients and stalled pictures", async () => {
  const frames = [1, 4, 6].map(row);
  const probe = vi.fn(async (t: number) => ({ sourceTime: t, pixels: after, encode: () => "unused" }));
  for (const p of [before, new Uint8Array(1), after.map(() => 180)])
    expect(await closingStatePair(frames, [before, before, p], probe)).toBeUndefined();
  for (const times of [[1, 4, 4], [4, 4, 6], [1, 4, 4.3], [1, 4, 9], [1, 4, NaN]])
    expect(await closingStatePair(times.map(row), [before, before, after], probe)).toBeUndefined();
  expect(probe).not.toHaveBeenCalled();
  for (const mid of [after.map(n => n / 2), before, after]) {
    const seek = async (t: number) => ({
      sourceTime: mid === after ? 4 : t,
      pixels: mid === before || t < 5 ? before : t > 5 ? after : mid,
      encode: () => "unused",
    });
    expect(await closingStatePair(frames, [before, before, after], seek)).toBeUndefined();
  }
});

describe("closing pictures on the actual omitted placement", () => {
  const asset = {
    id: "omitted", url: "blob:local", size: 25 * 1024 * 1024, status: "ready",
    kind: "video", contentType: "video/mp4", duration: 20,
  } as Asset;
  const opening = {
    id: "start", assetId: asset.id, track: "video", start: 0, inPoint: 0, duration: 3, outPoint: 3,
  };
  const returning = {
    ...opening, id: "return", inPoint: 8, start: 3, duration: 3, speed: 2, outPoint: 14,
  };
  const project = {
    clips: [opening, returning, { ...opening, id: "hidden", hidden: true, start: 6 }],
    duration: 6,
    sourceReviews: [{ assetId: asset.id, reviewedAt: "2026-01-01", observations: [] }],
  } as unknown as EditProject;
  it("keeps all initial pictures, ignores hidden tails and makes the scope explicit", async () => {
    for (const enabled of [true, false]) {
      const reads: number[] = [];
      const samples = await planningStills(project, [asset], new AbortController().signal,
        async (_, times, _signal, mode, refine) => {
          expect(mode).toBeUndefined();
          if (refine) reads.push(times[1]);
          return times.map(t => ({ ...row(t), neighbors: [row(12.12), row(12.16)] }));
        }, undefined, undefined, undefined, enabled);
      expect(reads).toEqual(enabled ? [11] : []);
      expect(samples).toHaveLength(6);
      expect(samples.filter(s => s.neighbors).map(s => s.clipId)).toEqual(enabled ? ["return"] : []);
      const sent = JSON.parse(encodeEditRequest({ sourceStills: samples }, "id")).sourceStills;
      expect(sent).toHaveLength(enabled ? 8 : 6);
      if (enabled)
        expect(sent.slice(-2)).toEqual([12.12, 12.16].map(t => ({ ...row(t), clipId: "return" })));
    }
  });

  it("avoids a second copy of an earlier presentation time in overlapping visits", async () => {
    const start = { ...project.clips[0], inPoint: 10.5, outPoint: 13.5 };
    const frames = await planningStills({ ...project, clips: [start, project.clips[1]] },
      [asset], new AbortController().signal, async (_a, times) =>
        times.map(t => ({ ...row(t), neighbors: [row(12), row(12.04)] })));
    expect(frames.some(f => f.sourceTime === 12)).toBe(true);
    expect(frames.some(f => f.neighbors)).toBe(false);
  });

  it("skips probes when regular pictures already occupy the 18 slots", async () => {
    const assets = Array.from({ length: 6 }, (_, i) => ({ ...asset, id: "omitted-" + i }));
    const clips = assets.map((a, i) => ({
      ...project.clips[0], id: a.id, assetId: a.id, start: 3 * i,
    }));
    const scopes: unknown[] = [];
    const frames = await planningStills({ ...project, clips, duration: 18 }, assets,
      new AbortController().signal, async (_a, times, _signal, _mode, refine) => {
        scopes.push(refine);
        return times.map(row);
      });
    expect(frames).toHaveLength(18);
    expect(scopes.filter(Boolean)).toEqual([]);
  });

  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
    vi.useRealTimers();
  });
  it.each(["local", "buffered", "partial", "stale", "slow", "failed", "cancelled"])(
    "preserves the ordinary filmstrip through the paused decoder with %s footage", async mode => {
      vi.useFakeTimers();
      vi.spyOn(AbortSignal, "timeout").mockImplementation(ms => {
        const c = new AbortController();
        setTimeout(() => c.abort(), ms);
        return c.signal;
      });
      const controller = new AbortController(), requested: number[] = [];
      const fetch = vi.fn();
      vi.stubGlobal("fetch", fetch);
      let active = 0;
      class Video extends EventTarget {
        videoWidth = 48;
        videoHeight = 48;
        duration = 20;
        style = {};
        time = 0;
        buffered = {
          length: 1, start: () => 0,
          end: () => mode === "partial" || (mode === "stale" && requested.length > 3) ? 10 : 20,
        };
        setAttribute() {}
        removeAttribute() {}
        load() {}
        pause() {}
        remove() { active--; }
        set src(_value: string) {
          active++;
          this.dispatchEvent(new Event("loadedmetadata"));
        }
        set currentTime(t: number) {
          requested.push(t);
          this.time = Math.floor(t * 25 + 1e-8) / 25;
          if (requested.length > 3 && mode === "cancelled") controller.abort();
          if (requested.length > 3 && mode === "slow") return;
          const fail = mode === "failed" && requested.length > 3;
          this.dispatchEvent(new Event(fail ? "error" : "seeked"));
        }
      }
      let at = 0;
      vi.stubGlobal("HTMLVideoElement", Video);
      vi.stubGlobal("VideoFrame", class {
        timestamp: number;
        constructor(video: Video) { this.timestamp = video.time * 1e6; }
        close() {}
      });
      vi.stubGlobal("document", {
        body: { appendChild() {} },
        createElement: (tag: string) => tag === "video" ? new Video() : {
          getContext: () => ({
            canvas: { width: 48, height: 48 },
            drawImage(frame: VideoFrame) { at = frame.timestamp / 1e6; },
            getImageData() {
              const data = new Uint8ClampedArray(48 * 48 * 4);
              const rgb = at >= 12.28 ? after : before;
              rgb.forEach((v, i) => { if (i % 3 === 0) data[i / 3 * 4] = v; });
              return { data };
            },
          }),
          toDataURL: () => row(at).url,
        },
      });
      const source = { ...asset, url: mode === "local" ? "blob:local" : "/api/local/" + mode };
      const run = (active: boolean) => planningStills({ ...project, clips: [project.clips[1]] },
        [source], controller.signal, undefined, undefined, undefined, undefined, active);
      const job = run(true);
      const cancelled = mode === "cancelled" ? expect(job).rejects.toThrow() : undefined;
      await vi.advanceTimersByTimeAsync(900);
      if (cancelled) await cancelled;
      else {
        const stills = await job;
        expect(stills.map(f => f.url)).toEqual([8.96, 11, 13.04].map(t => row(t).url));
        const recovered = mode === "local" || mode === "buffered";
        expect(stills[2].neighbors).toEqual(recovered ? [row(12.24), row(12.28)] : undefined);
        expect(requested.length).toBeLessThanOrEqual(11);
        if (!recovered) expect(requested).toHaveLength(mode === "partial" ? 3 : 4);
        const seeks = requested.length;
        expect((await run(false)).some(f => f.neighbors)).toBe(false);
        expect(await run(true)).toEqual(stills);
        expect(requested).toHaveLength(seeks);
      }
      expect(fetch).not.toHaveBeenCalled();
      expect(active).toBe(0);
    }
  );
});

describe("closing pair packet priority", () => {
  const sample = (sourceTime: number) => ({ ...row(sourceTime), clipId: "last" });
  const make = (): PlannerStill[] => [
    sample(1), sample(3), { ...sample(5), neighbors: [row(4.44), row(4.48)] },
  ];
  const send = (sourceStills: PlannerStill[], padding = "") => {
    const input = { sourceStills, contactPeaks: [0.2], padding: "色" + padding };
    const previous = JSON.stringify(input);
    const wire = encodeEditRequest(input, "id");
    expect(JSON.stringify(input) === previous).toBe(true);
    expect(wire.includes("neighbors")).toBe(false);
    const body = JSON.parse(wire);
    expect(body.contactPeaks).toEqual(input.contactPeaks);
    return { pictures: body.sourceStills, bytes: new TextEncoder().encode(wire).length };
  };
  it("includes both at the exact UTF-8 limit, then drops both while retaining the measurements", () => {
    const frames = make();
    const pad = "x".repeat(2_000_000 - send(frames).bytes);
    const exact = send(frames, pad);
    expect(exact.bytes).toBe(2_000_000);
    expect(exact.pictures).toEqual([1, 3, 5, 4.44, 4.48].map(sample));
    expect(send(frames, pad + "x").pictures).toEqual([1, 3, 5].map(sample));
  });
  it("respects total, count and individual budgets, rejecting bad or duplicate PTS", () => {
    const extras = Array.from({ length: STILL_COUNT - 4 }, (_, i) => sample(6 + i));
    expect(send([...make(), ...extras]).pictures).toHaveLength(STILL_COUNT - 1);
    const padding = Array.from({ length: 6 }, (_, i) => ({ ...sample(6 + i), url: "a".repeat(145000) }));
    const almost = [...make(), ...padding];
    const occupied = almost.reduce((n, f) => n + f.url.length, 0);
    almost[0].url += "a".repeat(STILL_PACKET - occupied);
    expect(send(almost).pictures).toHaveLength(almost.length);
    for (const invalid of [row(3), row(4), row(5), row(NaN), { ...row(4.44), url: "x".repeat(STILL_MAX + 1) }]) {
      const frames = make();
      frames[2].neighbors![0] = invalid;
      expect(send(frames).pictures).toEqual([1, 3, 5].map(sample));
    }
  });
});
