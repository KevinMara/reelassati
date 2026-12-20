import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { Asset, EditProject } from "@contracts/workspace";
import { renderVideo } from "./render-video";

type Tick = (e: { time: number }) => void;
const engine = vi.hoisted(() => ({
  late: undefined as Tick | undefined,
  probe: undefined as (() => void) | undefined,
}));
vi.mock("@ffmpeg/ffmpeg", () => ({
  FFFSType: { WORKERFS: "WORKERFS" },
  FFmpeg: class {
    tick?: Tick;
    on(type: string, fn: Tick) {
      if (type === "progress") this.tick = engine.late = fn;
    }
    off() { this.tick = undefined; }
    async exec() {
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
vi.mock("./render-source-probe", () => ({ probeRenderSource: () => ({ hasAudio: false }) }));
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
  engine.late = engine.probe = undefined;
  vi.unstubAllGlobals();
});

it("keeps labels through source loading, repeated encoder ranges and final checks", async () => {
  const { events, options } = capture();
  await renderVideo(project, inputs, options);
  engine.late?.({ time: 1 });
  expect(events.slice(3, 7)).toEqual([
    [3, "Loading caption styles"], [3, "Loading A"], [7, "Loading B"], [11, "Loading C"],
  ]);
  expect(events.map(([percent]) => percent)).toEqual([
    0, 1, 2, 3, 3, 7, 11, 15, 55, 55, 55, 55, 55, 95, 96, 98,
  ]);
  expect(events.slice(-2)).toEqual([
    [96, "Checking duration, picture, frame rate and format"],
    [98, "Checking video and audio playback"],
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
