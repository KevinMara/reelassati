import type { Asset, EditProject } from "@contracts/workspace";
import { afterEach, expect, it, vi } from "vitest";
import { planningStills } from "./planning-stills";
import { timelineThumbnails, TIMELINE_MEDIA_LIMITS } from "./timeline-media";

const download = vi.hoisted(() => vi.fn());
vi.mock("./platform-api", () => ({ platformApi: { downloadAssetBlob: download } }));

const url = "data:image/jpeg;base64,/9j/2Q==";
const source = (id: string) => ({
  id, url: "blob:" + id, kind: "video", status: "ready",
  duration: 4, size: 600, contentType: "video/mp4", width: 320, height: 180,
}) as Asset;
let sequence = 0;
function fixture(count: number, slow: number) {
  vi.useFakeTimers();
  vi.spyOn(AbortSignal, "timeout").mockImplementation(ms => {
    const controller = new AbortController();
    setTimeout(() => controller.abort(), ms);
    return controller.signal;
  });
  const starts: string[] = [];
  let active = 0, peak = 0, failures = 0;
  class Video extends EventTarget {
    videoWidth = 320;
    videoHeight = 180;
    style = {};
    duration = 4;
    time = 0;
    setAttribute() {}
    removeAttribute() {}
    pause() {}
    load() {}
    remove() { active--; }
    set src(value: string) {
      starts.push(value);
      peak = Math.max(peak, ++active);
      Promise.resolve().then(() => this.dispatchEvent(new Event("loadedmetadata")));
    }
    set currentTime(t: number) {
      this.time = t;
      const fail = failures > 0;
      if (fail) failures--;
      setTimeout(() => this.dispatchEvent(new Event(fail ? "error" : "seeked")), slow);
    }
  }
  vi.stubGlobal("HTMLVideoElement", Video);
  vi.stubGlobal("VideoFrame", class {
    timestamp: number;
    constructor(media: Video) { this.timestamp = (media.time - 0.002) * 1e6; }
    close() {}
  });
  vi.stubGlobal("document", {
    body: { appendChild() {} },
    createElement: (tag: string) => tag === "video" ? new Video() : {
      getContext: () => ({ drawImage() {} }),
      toDataURL: () => url,
    },
  });
  const assets = Array.from({ length: count }, () => source("contention-" + ++sequence));
  const project = {
    duration: 3 * count,
    clips: assets.map(({ id }, i) => ({
      id, assetId: id, track: "video", start: i * 3, duration: 3, inPoint: 0, outPoint: 3,
    })),
  } as EditProject;
  const controller = new AbortController();
  return {
    starts, assets, project, controller,
    failOnce: () => { failures = 1; },
    usage: () => ({ active, peak }),
    build: () => planningStills(project, assets, controller.signal, undefined, "timed-frames"),
  };
}
afterEach(() => {
  download.mockReset();
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

it("reads each confirmation afresh while retaining bounded owner recovery for an expired preview", async () => {
  const x = fixture(1, 0);
  vi.useRealTimers();
  const asset = { ...x.assets[0], url: "https://preview.example.invalid/expired" }, signal = x.controller.signal;
  const get = vi.fn(async () => new Response(null, { status: 403 }));
  vi.stubGlobal("fetch", get);
  download.mockResolvedValue(new Blob(["mocked"], { type: asset.contentType }));
  const src = vi.spyOn(HTMLVideoElement.prototype, "src", "set");
  const expire = () => src.mockImplementationOnce(function(this: HTMLVideoElement) {
    this.dispatchEvent(new Event("error"));
  });
  const first = await timelineThumbnails(asset, [.2], signal);
  for (let i = 1; i <= 2; i++) {
    expire();
    expect(await timelineThumbnails(asset, [.2], signal, "confirm-label")).toEqual(first);
    expect(get).toHaveBeenCalledTimes(i);
    expect(download).toHaveBeenCalledTimes(i);
    expect(download).toHaveBeenLastCalledWith(asset.id, expect.any(AbortSignal), {
      maxBytes: TIMELINE_MEDIA_LIMITS.audioBytes,
    });
  }
  expect(await timelineThumbnails(asset, [.2], signal)).toBe(first);
  expect(x.starts).toHaveLength(3);
});

it.each(["timed-frames", "confirm-label"] as const)(
  "never retrieves an original for a local-only %s request", async mode => {
    const x = fixture(1, 0);
    vi.useRealTimers();
    const get = vi.fn();
    vi.stubGlobal("fetch", get);
    vi.spyOn(HTMLVideoElement.prototype, "src", "set").mockImplementationOnce(function(this: HTMLVideoElement) {
      this.dispatchEvent(new Event("error"));
    });
    await expect(timelineThumbnails(x.assets[0], [.2], x.controller.signal, mode, undefined, true))
      .rejects.toThrow("could not load");
    expect(get).not.toHaveBeenCalled();
    expect(download).not.toHaveBeenCalled();
  }
);

it("lets five sources complete in three waves without replacing, omitting or inventing samples", async () => {
  const x = fixture(5, 4000);
  const pending = x.build();
  await vi.advanceTimersByTimeAsync(48_000);
  const frames = await pending;
  expect(x.starts).toHaveLength(5);
  expect(x.usage()).toEqual({ active: 0, peak: 2 });
  expect(frames).toHaveLength(18);
  expect(frames.every(f => f.url === url)).toBe(true);
  for (const asset of x.assets) {
    const local = frames.filter(f => f.clipId === asset.id);
    expect(local.length).toBeGreaterThanOrEqual(3);
    expect(local[0].sourceTime).toBeCloseTo(.078, 5);
    expect(local.at(-1)?.sourceTime).toBeCloseTo(2.858, 5);
  }
  const reuse = x.build();
  await vi.advanceTimersByTimeAsync(1);
  expect(await reuse).toEqual(frames);
  expect(x.starts).toHaveLength(5);
});

it("allows a slow confirmed seek while keeping the normal preview deadline", async () => {
  const x = fixture(1, 15000);
  const signal = x.controller.signal;
  const preview = expect(timelineThumbnails(x.assets[0], [.2], signal)).rejects.toThrow();
  const required = timelineThumbnails(x.assets[0], [.2], signal, "timed-frames");
  await vi.advanceTimersByTimeAsync(15001);
  await preview;
  expect((await required)[0].sourceTime).toBeCloseTo(.198, 5);
  expect(x.usage().active).toBe(0);
});

it("joins in-flight requests and never retries on its own or caches a failed explicit Build against another", async () => {
  const x = fixture(1, 100);
  x.failOnce();
  const first = x.build(), joined = x.build();
  await vi.advanceTimersByTimeAsync(5000);
  expect(await first).toEqual([]);
  expect(await joined).toEqual([]);
  expect(x.starts).toHaveLength(1);
  const manual = x.build();
  await vi.advanceTimersByTimeAsync(5000);
  expect((await manual).length).toBeGreaterThanOrEqual(3);
  expect(x.starts).toHaveLength(2);
});

it("reserves the next free slot for a required picture and preserves queued work", async () => {
  const x = fixture(1, 1000);
  const signal = x.controller.signal;
  const decor = ["dec1", "dec2", "dec3"].map(id => timelineThumbnails(source(id), [1], signal));
  await vi.advanceTimersByTimeAsync(1);
  const job = x.build();
  await vi.advanceTimersByTimeAsync(11000);
  expect((await job).length).toBeGreaterThanOrEqual(3);
  expect((await Promise.all(decor)).length).toBe(3);
  expect(x.starts).toEqual(["blob:dec1", "blob:dec2", x.assets[0].url, "blob:dec3"]);
  expect(x.usage()).toEqual({ active: 0, peak: 2 });
});

it("caps the entire job at 90 seconds and still stops a stalled source after 35", async () => {
  const x = fixture(6, 10500);
  const pending = x.build();
  await vi.advanceTimersByTimeAsync(90001);
  expect(await pending).toEqual([]);
  expect(x.starts).toHaveLength(6);
  expect(x.usage().active).toBe(0);
  const other = source("one-stalled");
  const stall = expect(timelineThumbnails(other, [.2, .5, 1, 1.5], x.controller.signal, "timed-frames")).rejects.toThrow();
  await vi.advanceTimersByTimeAsync(35001);
  await stall;
  expect(x.usage().active).toBe(0);
});

it("clears queued, active and prospective reads when the user stops", async () => {
  const x = fixture(5, 4000);
  const aborted = expect(x.build()).rejects.toMatchObject({ name: "AbortError" });
  await vi.advanceTimersByTimeAsync(2000);
  x.controller.abort();
  await vi.advanceTimersByTimeAsync(100000);
  await aborted;
  expect(x.starts).toHaveLength(2);
  expect(x.usage().active).toBe(0);
});
