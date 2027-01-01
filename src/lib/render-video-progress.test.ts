import { createHash } from "node:crypto";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { Asset, EditProject } from "@contracts/workspace";
import { renderVideo } from "./render-video";

type Log = (e: { message: string }) => void;
type Tick = (e: { time: number }) => void;
const engine = vi.hoisted(() => ({
  sourceProbe: vi.fn<(...args: unknown[]) => { hasAudio: boolean }>(() => ({ hasAudio: false })),
  decoded: [] as [number, number][],
  late: undefined as Tick | undefined,
  initialTicks: undefined as number[] | undefined,
  probe: undefined as (() => void) | undefined,
}));
vi.mock("@ffmpeg/ffmpeg", () => ({
  FFFSType: { WORKERFS: "WORKERFS" },
  FFmpeg: class {
    tick?: Tick;
    logger?: Log;
    on(type: string, fn: Tick | Log) {
      if (type === "log") this.logger = fn as Log;
      if (type === "progress") this.tick = engine.late = fn as Tick;
    }
    off(type: string) {
      if (type === "log") this.logger = undefined;
      if (type === "progress") this.tick = undefined;
    }
    async exec(args: string[]) {
      if (args.at(-1) === "-") {
        const [frames, pairs] = engine.decoded.shift() ?? [360, 576000];
        this.logger?.({ message: `frame=  ${frames} fps=0.0 q=-0.0 Lsize=N/A time=00:00:12.00` });
        this.logger?.({ message: `[Parsed_astats_0 @ 0x7] Number of samples: ${pairs}` });
      }
      for (const time of engine.initialTicks ?? []) this.tick?.({ time });
      for (const seconds of [0, 6, 6, 0, 2, NaN, 15])
        this.tick?.({ time: seconds * 1_000_000 });
      return 0;
    }
    async readFile() { return new Uint8Array([1]); }
    load() {}
    createDir() {}
    writeFile() {}
    mount() {}
    terminate() {}
  },
}));
vi.mock("./render-engine-bytes", () => ({ renderEngineBytes: () => new ArrayBuffer(1) }));
vi.mock("./render-source-asset", () => ({ loadRenderSource: () => new Blob() }));
vi.mock("./render-source-probe", () => ({ probeRenderSource: engine.sourceProbe }));
vi.mock("./editor-fonts", () => ({ renderFontIds: () => [] }));
vi.mock("./color-lut", () => ({ projectColorLuts: () => [] }));
vi.mock("./export-verification", () => ({ verifyExportContainer: vi.fn() }));
vi.mock("./export-probe", () => ({
  probeExportMetadata: async () => {
    engine.late?.({ time: 0 });
    engine.probe?.();
    return {};
  },
}));
vi.mock("./render-plan", () => ({
  adjacentNativeGraphicRuns: () => [],
  buildRenderPlan: (p: EditProject, inputs: Asset[]) => ({
    inputs, duration: p.duration, args: ["out.mp4"], extension: "mp4",
    frameRate: 30, format: "mp4", filename: "out.mp4", mimeType: "video/mp4",
    luts: [], gradeLuts: [], ass: "", assFiles: [],
  }),
}));

const inputs = ["A", "B", "C"].map(id => ({ id, name: id })) as Asset[];
const project = { title: "Test", duration: 12, clips: [], transcript: [] } as unknown as EditProject;
const capture = (controller = new AbortController()) => {
  const events: [number, string][] = [];
  const options = {
    resolution: 720 as const, signal: controller.signal,
    onProgress: (n: number, label: string) => { events.push([n, label]); },
  };
  return { events, options };
};
beforeEach(() => {
  vi.stubGlobal("location", { origin: "http://localhost" });
  vi.stubGlobal("fetch", async () => new Response(new Uint8Array([0])));
});
afterEach(() => {
  engine.decoded.length = 0;
  engine.sourceProbe.mockClear();
  engine.late = engine.probe = undefined;
  engine.initialTicks = undefined;
  vi.unstubAllGlobals();
});

it("reports the start of picture work and ignores unset or negative encoder timestamps", async () => {
  engine.initialTicks = [2 ** 63, -(2 ** 63), Number.POSITIVE_INFINITY, -16_000, 3_000_000];
  const { events, options } = capture();
  await renderVideo(project, inputs, options);
  expect(events.filter(([, label]) => label === "Rendering your video").slice(0, 4))
    .toEqual([15, 35, 35, 55].map(n => [n, "Rendering your video"]));
});

it("keeps labels through source loading, repeated encoder ranges and final checks", async () => {
  const { events, options } = capture();
  await renderVideo(project, inputs, options);
  engine.late?.({ time: 1 });
  expect(events.slice(3, 7)).toEqual([
    [3, "Loading caption styles"], [3, "Loading A"], [7, "Loading B"], [11, "Loading C"],
  ]);
  expect(events.map(([percent]) => percent)).toEqual([
    0, 1, 2, 3, 3, 7, 11, 15, 15, 55, 55, 55, 55, 95, 96, 98,
  ]);
  expect(events.slice(-2)).toEqual([
    [96, "Checking duration, picture, frame rate and format"],
    [98, "Checking video and audio playback"],
  ]);
});

it("measures only the selected source from the same bytes mounted for rendering", async () => {
  const loadAsset = vi.fn(async (id: string) => new TextEncoder().encode("movie " + id));
  const { options } = capture();
  const measured = await renderVideo(project, inputs, { ...options, analyzerSourceId: "B", loadAsset });
  expect(measured.analyzerSourceSha256).toBe(createHash("sha256").update("movie B").digest("hex"));
  expect(loadAsset.mock.calls.map(args => args[0])).toEqual(["A", "B", "C"]);
  const ordinary = await renderVideo(project, inputs, { ...options, loadAsset });
  expect(ordinary).not.toHaveProperty("analyzerSourceSha256");
  expect(loadAsset).toHaveBeenCalledTimes(6);
});

it("requests packet timing only for an audible, normal-speed zero-start clip", async () => {
  const { options } = capture();
  const clips = [
    { assetId: "A", inPoint: 1 }, { assetId: "A" },
    { assetId: "B", muted: true }, { assetId: "B", volume: 0 },
    { assetId: "C", speed: 0.5 }, { assetId: "C", inPoint: 1 },
  ].map((clip, start) => ({
    id: String(start), track: "video", start, duration: 1, inPoint: 0, ...clip,
  })) as EditProject["clips"];
  await renderVideo({ ...project, clips }, inputs, options);
  expect(engine.sourceProbe.mock.calls.map(args => args[3])).toEqual([true, false, false]);
});

it("limits terminal probes to that source's visible video cuts and the actual canvas rate", async () => {
  const { options } = capture();
  const assets = inputs.map((v, i) => ({ ...v, kind: i === 2 ? "audio" as const : "video" as const }));
  const clips = [
    { assetId: "A", start: 0, track: "video", speed: 0.5 },
    { assetId: "A", start: 1, track: "audio" },
    { assetId: "A", start: 2, track: "video", hidden: true },
    { assetId: "B", start: 3, track: "video", muted: true },
    { assetId: "C", start: 4, track: "audio" },
  ].map(c => ({ id: String(c.start), inPoint: 0, duration: 1, ...c })) as EditProject["clips"];
  await renderVideo({ ...project, clips }, assets, options);
  expect(engine.sourceProbe.mock.calls.map(args => args[4])).toEqual([
    { frameRate: 30, clips: [expect.objectContaining(clips[0])] },
    { frameRate: 30, clips: [expect.objectContaining(clips[3])] },
    undefined,
  ]);
});

it("keeps stock section progress below delivery", async () => {
  const { events, options } = capture();
  const clips = Array.from({ length: 12 }, (_, start) => ({
    id: String(start), track: "video" as const, assetId: "A", muted: true,
    start, duration: 1, inPoint: 0,
  })) as EditProject["clips"];
  await renderVideo({ ...project, clips }, inputs, options);
  const values = events.map(([n]) => n);
  expect(events.filter(([, label]) => label === "Rendering your video")).toHaveLength(12);
  expect(values).toEqual([...values].sort((a, b) => a - b));
  expect(values.slice(-3)).toEqual([95, 96, 98]);
});

it("rebuilds one failed final verification locally, validating the origin first", async()=>{
  const {events,options}=capture();
  const beforeRebuild=vi.fn(async()=>{});
  const firstProbe=vi.fn(()=>{ throw new Error("Missing encoded mix"); });
  engine.probe=()=>{engine.probe=undefined; firstProbe();};
  const result=await renderVideo(project,inputs,{...options,beforeRebuild});
  expect(result.rebuilt).toBe(true);
  expect(beforeRebuild).toHaveBeenCalledTimes(1);
  expect(firstProbe).toHaveBeenCalledTimes(1);
  expect(events.at(-1)).toEqual([98,"Rebuilding export · Checking video and audio playback"]);
  expect(engine.sourceProbe).toHaveBeenCalledTimes(inputs.length*2);
});

it.each([[342, 576000], [360, 547328]])(
  "rebuilds a decodable middle gap at %i frames and %i samples once",
  async (frames, pairs) => {
    const { options } = capture();
    const beforeRebuild = vi.fn(async () => {});
    engine.decoded.push([frames, pairs]);
    const result = await renderVideo(project, inputs, { ...options, beforeRebuild });
    expect(result.rebuilt).toBe(true);
    expect(beforeRebuild).toHaveBeenCalledTimes(1);
    expect(engine.sourceProbe).toHaveBeenCalledTimes(2 * inputs.length);
  }
);

it("does not deliver another gap or rebuild again if the new decode is short", async () => {
  const { options } = capture();
  const beforeRebuild = vi.fn(async () => {});
  engine.decoded.push([360, 547328], [340, 576000]);
  await expect(renderVideo(project, inputs, { ...options, beforeRebuild })).rejects.toThrow("playback error");
  expect(beforeRebuild).toHaveBeenCalledTimes(1);
  expect(engine.sourceProbe).toHaveBeenCalledTimes(2 * inputs.length);
});

it("keeps a second invalid movie unavailable and never loops",async()=>{
  const {options}=capture();
  const count=engine.probe=vi.fn(()=>{throw new Error("Partial audio");});
  await expect(renderVideo(project,inputs,options)).rejects.toThrow("Partial audio");
  expect(count).toHaveBeenCalledTimes(2);
});

it("stops a rebuild on a different account or timeline",async()=>{
  const {options}=capture();
  const count=engine.probe=vi.fn(()=>{throw new Error("Partial audio");});
  await expect(renderVideo(project,inputs,{...options,beforeRebuild:async()=>{throw new Error("Changed");}})).rejects.toThrow("Changed");
  expect(count).toHaveBeenCalledTimes(1);
});

it("stops reporting on cancellation and starts a retry at zero", async () => {
  const cancel = new AbortController();
  const first = capture(cancel);
  engine.probe = () => cancel.abort();
  await expect(renderVideo(project, inputs, first.options)).rejects.toMatchObject({ name: "AbortError" });
  expect(first.events.at(-1)?.[0]).toBe(96);
  const count = first.events.length;
  const late = engine.late;
  engine.probe = undefined;
  const retry = capture();
  await renderVideo(project, inputs, retry.options);
  late?.({ time: 0 });
  expect(first.events).toHaveLength(count);
  expect(retry.events[0]).toEqual([0, "Preparing export"]);
  expect(retry.events.at(-1)?.[0]).toBe(98);
});
