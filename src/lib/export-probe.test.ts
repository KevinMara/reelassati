import { visualRenderFilter } from "./visual-rendering";
import { normalizeVisual } from "@contracts/clip-visual";
import type { TimelineClip } from "@contracts/workspace";
import {
  afterAll,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";
import { createRequire } from "node:module";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { probeExportMetadata } from "./export-probe";
import { decodedExportMatches, exportAudioCheckFilter, exportAudioPeak } from "./export-audio-check";
import { buildRenderPlan } from "./render-plan";
import { verifyExportContainer } from "./export-verification";
import type { EditProject, Asset } from "@contracts/workspace";

type WasmCore = {
  ret: number;
  exec: (...args: string[]) => void;
  ffprobe: (...args: string[]) => void;
  reset: () => void;
  setLogger: (
    logger: (data: { type: string; message: string }) => void
  ) => void;
  FS: {
    readFile: (
      path: string,
      options?: { encoding: "utf8" }
    ) => string | Uint8Array;
    writeFile: (path: string, bytes: Uint8Array) => void;
    unlink: (path: string) => void;
    readdir: (path: string) => string[];
  };
};

describe("the installed browser WASM export verifier", () => {
  let core: WasmCore;
  let makeCore: () => Promise<WasmCore>;
  let validMp4: Uint8Array;
  let lastProbeCode: number;
  const expected = { width: 64, height: 64, duration: 0.5 };
  const engine = {
    async ffprobe(args: string[]) {
      core.ffprobe(...args);
      lastProbeCode = core.ret;
      core.reset();
      return lastProbeCode;
    },
    async readFile(path: string, encoding: "utf8") {
      return core.FS.readFile(path, { encoding });
    },
    async deleteFile(path: string) {
      core.FS.unlink(path);
      return true;
    },
  };

  beforeAll(async () => {
    // The exact browser core runs without a browser when given its WASM bytes.
    // Only the worker location used during boot needs an environment shim.
    vi.stubGlobal("self", { location: { href: "file:///ffmpeg-core.js" } });
    const require = createRequire(import.meta.url);
    const corePath = require.resolve("@ffmpeg/core");
    const createCore = require(corePath) as (options: {
      wasmBinary: Uint8Array;
    }) => Promise<WasmCore>;
    const wasmBinary = readFileSync(
      join(dirname(corePath), "ffmpeg-core.wasm")
    );
    makeCore = () => createCore({ wasmBinary });
    core = await makeCore();
    core.setLogger(() => {});
    core.exec(
      "-v",
      "error",
      "-f",
      "lavfi",
      "-i",
      "color=red:s=64x64:d=0.5:r=10",
      "-c:v",
      "libx264",
      "-pix_fmt",
      "yuv420p",
      "output.mp4"
    );
    expect(core.ret).toBe(0);
    core.reset();
    const bytes = core.FS.readFile("output.mp4");
    if (typeof bytes === "string") throw new Error("Expected encoded bytes");
    validMp4 = bytes.slice();
  }, 15000);

  it("renders transformed alpha and the maximum keyframe path in the installed browser engine", () => {
    const base = {
      id: "visual",
      start: 0,
      duration: 1,
      inPoint: 0,
      outPoint: 1,
      visual: normalizeVisual({ flipX: true }),
    } as TimelineClip;
    for (const [name, clip] of [
      ["flip", base],
      [
        "animated",
        {
          ...base,
          visual: normalizeVisual({
            mask: "rounded",
            keyframes: Array.from({ length: 24 }, (_, i) => ({
              at: i / 23,
              x: i - 12,
              y: 12 - i,
              scale: 0.5 + i / 24,
              rotation: i * 4,
              opacity: 0.5 + i / 48,
            })),
            entrance: { kind: "zoom", duration: 0.2 },
            exit: { kind: "slide-right", duration: 0.2 },
          }),
        },
      ],
    ] as const) {
      const filter = visualRenderFilter(clip);
      expect(filter.length).toBeLessThan(120000);
      core.exec(
        "-v",
        "error",
        "-f",
        "lavfi",
        "-i",
        "color=red:s=8x8:d=1:r=2,format=rgba",
        "-vf",
        filter,
        "-frames:v",
        "2",
        "-f",
        "rawvideo",
        `${name}.rgba`
      );
      expect(core.ret).toBe(0);
      core.reset();
      const bytes = core.FS.readFile(`${name}.rgba`) as Uint8Array;
      expect(bytes.length).toBe(512);
      if (name === "flip")
        expect(
          [...bytes].filter((_, i) => i % 4 === 3).every(alpha => alpha === 255)
        ).toBe(true);
    }
  });

  beforeEach(() => {
    core.FS.writeFile("output.mp4", validMp4);
  });
  afterAll(() => vi.unstubAllGlobals());

  it("accepts a real valid probe despite its unset return code, and the MP4 fully decodes", async () => {
    await expect(probeExportMetadata(engine, expected)).resolves.toEqual(
      expected
    );
    expect(lastProbeCode).toBe(-1);
    core.exec(
      "-v",
      "error",
      "-xerror",
      "-i",
      "output.mp4",
      "-map",
      "0:v:0",
      "-map",
      "0:a?",
      "-f",
      "null",
      "-"
    );
    expect(core.ret).toBe(0);
    core.reset();
    expect(
      core.FS.readdir("/").filter(name => name.startsWith("export-probe-"))
    ).toEqual([]);
  });

  it("rejects corrupt media even though the same core also returns -1 on failure", async () => {
    core.FS.writeFile("output.mp4", new Uint8Array([1, 2, 3]));
    await expect(probeExportMetadata(engine, expected)).rejects.toThrow(
      "did not pass"
    );
    expect(lastProbeCode).toBe(-1);
  });

  it("the shipped WASM core exports and fully decodes every FPS and real 4K in both containers", async () => {
    const originalCore = core;
    try {
      const assets = [
        { id: "source", kind: "video", status: "ready" },
      ] as Asset[];
      for (const resolution of [720, 2160] as const)
        for (const format of ["mp4", "webm"] as const)
          for (const frameRate of resolution === 2160
            ? ([24] as const)
            : ([24, 25, 30, 50, 60] as const)) {
            // renderVideo creates and terminates a fresh core for each export.
            core = await makeCore();
            core.setLogger(() => {});
            core.FS.writeFile("input-0", validMp4);
            const duration = resolution === 2160 ? 2 / 24 : 0.2;
            const project: EditProject = {
              id: "wasm-export-project",
              title: "WASM export fixture",
              template: "blank",
              status: "editing",
              platform: "youtube",
              playhead: 0,
              createdAt: "2026-10-07T00:00:00.000Z",
              updatedAt: "2026-10-07T00:00:00.000Z",
              proposedChanges: [],
              qualitySignals: [],
              revisions: [],
              aspectRatio: "16:9",
              duration,
              frameRate,
              transcript: [],
              clips: [
                {
                  id: "clip",
                  label: "Source shot",
                  color: "#4f46e5",
                  assetId: "source",
                  track: "video",
                  start: 0,
                  duration,
                  inPoint: 0,
                  outPoint: duration,
                  fit: "cover",
                  locked: false,
                },
              ],
            };
            const plan = buildRenderPlan(project, assets, new Set(), {
              resolution,
              format,
            });
            try {
              core.exec(...plan.args);
            } catch (error) {
              throw new Error(
                `WASM ${resolution}p ${format} ${frameRate}fps failed`,
                { cause: error }
              );
            }
            expect(core.ret).toBe(0);
            core.reset();
            await expect(
              probeExportMetadata(engine, { ...plan, requireMix: true })
            ).resolves.toMatchObject({
              width: plan.width,
              height: plan.height,
            });
            verifyExportContainer(
              core.FS.readFile(plan.filename) as Uint8Array,
              format
            );
            const stats: string[] = [];
            core.setLogger(({ message }) => stats.push(message));
            core.exec(
              "-v",
              "info",
              "-nostats",
              "-xerror",
              "-i",
              plan.filename,
              "-map",
              "0:v:0",
              "-map",
              "0:a:0",
              "-af",
              exportAudioCheckFilter,
              "-f",
              "null",
              "-"
            );
            expect(core.ret).toBe(0);
            expect(decodedExportMatches(stats, plan), `${resolution}p ${format} ${frameRate}fps`).toBe(true);
            expect(exportAudioPeak(stats)).toBe(-Infinity);
            core.reset();
            core.FS.unlink(plan.filename);
            if (resolution === 720 && format === "webm" && frameRate === 50) {
              // No input stream drives the filter graph when every shot
              // is hidden and muted. Titles may still use the full canvas.
              core = await makeCore();
              stats.length = 0;
              core.setLogger(({ message }) => stats.push(message));
              core.FS.writeFile("input-0", validMp4);
              const hidden = { ...project, clips: project.clips.map(c => ({ ...c, hidden: true, muted: true })) };
              const silent = buildRenderPlan(hidden, assets, new Set(), { resolution, format });
              core.exec(...silent.args);
              expect(core.ret, stats.slice(-4).join("\n")).toBe(0);
              core.reset();
              stats.length = 0;
              core.exec("-v", "info", "-nostats", "-xerror", "-i", silent.filename,
                "-map", "0:v:0", "-map", "0:a:0", "-af", exportAudioCheckFilter, "-f", "null", "-");
              expect(core.ret).toBe(0);
              expect(decodedExportMatches(stats, silent)).toBe(true);
              expect(exportAudioPeak(stats)).toBe(-Infinity);
              core.reset();
            }
          }
    } finally {
      core = originalCore;
    }
  }, 45000);

  it("exports moving source gain, pan and track gain in MP4 and WebM using the shipped audio filters", async () => {
    const originalCore = core;
    const logs: string[] = [];
    const runCore = (phase: string, args: string[]) => {
      try {
        core.exec(...args);
      } catch (cause) {
        throw new Error(
          `Shipped audio regression failed during ${phase}: ${logs.join("\n")}`,
          {
            cause,
          }
        );
      }
      expect(core.ret).toBe(0);
      core.reset();
    };
    runCore("tone generation", [
      "-v",
      "error",
      "-f",
      "lavfi",
      "-i",
      "sine=frequency=880:sample_rate=48000:duration=0.6",
      "-c:a",
      "pcm_s16le",
      "tone.wav",
    ]);
    const tone = (core.FS.readFile("tone.wav") as Uint8Array).slice();
    const assets = [
      { id: "source", kind: "video", status: "ready" },
      { id: "tone", kind: "audio", status: "ready" },
    ] as Asset[];
    const project: EditProject = {
      id: "wasm-audio-project",
      title: "Moving audio export fixture",
      template: "blank",
      status: "editing",
      platform: "youtube",
      playhead: 0,
      createdAt: "2026-10-07T00:00:00.000Z",
      updatedAt: "2026-10-07T00:00:00.000Z",
      proposedChanges: [],
      qualitySignals: [],
      revisions: [],
      aspectRatio: "16:9",
      duration: 0.5,
      frameRate: 25,
      transcript: [],
      trackSettings: [{ kind: "audio", number: 1, gain: 0.5 }],
      clips: [
        {
          id: "picture",
          label: "Source picture",
          color: "#4f46e5",
          assetId: "source",
          track: "video",
          start: 0,
          duration: 0.5,
          inPoint: 0,
          outPoint: 0.5,
          fit: "cover",
          locked: false,
        },
        {
          id: "sound",
          label: "Moving source gain",
          color: "#157D98",
          assetId: "tone",
          track: "audio",
          start: 0.05,
          duration: 0.4,
          inPoint: 0.1,
          outPoint: 0.5,
          volume: 0.8,
          fadeIn: 0.02,
          fadeOut: 0.03,
          audioMix: {
            pan: 0.6,
            gainKeys: [
              { at: 0.1, gain: 0.1 },
              { at: 0.4, gain: 1 },
            ],
          },
          locked: false,
        },
      ],
    };
    try {
      for (const format of ["mp4", "webm"] as const) {
        core = await makeCore();
        core.setLogger(({ message }) => {
          logs.push(message);
          if (logs.length > 12) logs.shift();
        });
        const plan = buildRenderPlan(project, assets, new Set(["tone"]), {
          format,
        });
        plan.inputs.forEach((asset, index) =>
          core.FS.writeFile(
            `input-${index}`,
            asset.id === "tone" ? tone : validMp4
          )
        );
        runCore(`${format} render`, plan.args);
        await expect(probeExportMetadata(engine, plan)).resolves.toMatchObject({
          width: 1280,
          height: 720,
        });
        verifyExportContainer(
          core.FS.readFile(plan.filename) as Uint8Array,
          format
        );
        runCore(`${format} PCM decode`, [
          "-v",
          "error",
          "-xerror",
          "-i",
          plan.filename,
          "-map",
          "0:a:0",
          "-ac",
          "2",
          "-ar",
          "48000",
          "-f",
          "f32le",
          "decoded.f32",
        ]);
        const bytes = core.FS.readFile("decoded.f32") as Uint8Array;
        const pcm = new DataView(
          bytes.buffer,
          bytes.byteOffset,
          bytes.byteLength
        );
        const energy = (from: number, to: number, channel: 0 | 1) => {
          let total = 0;
          const start = Math.round(from * 48000),
            end = Math.round(to * 48000);
          for (let sample = start; sample < end; sample++) {
            const value = pcm.getFloat32((sample * 2 + channel) * 4, true);
            total += value * value;
          }
          return total / (end - start);
        };
        const earlyRight = energy(0.13, 0.19, 1),
          lateRight = energy(0.32, 0.38, 1),
          lateLeft = energy(0.32, 0.38, 0);
        expect(lateRight).toBeGreaterThan(earlyRight * 3);
        expect(lateRight).toBeGreaterThan(lateLeft * 4);
        // The sine amplitude is 1/8; volume 0.8 and track gain 0.5 keep
        // the late right-channel RMS near 0.034.
        expect(Math.sqrt(lateRight)).toBeGreaterThan(0.027);
        expect(Math.sqrt(lateRight)).toBeLessThan(0.044);
        runCore(`${format} full decode`, [
          "-v",
          "info",
          "-nostats",
          "-xerror",
          "-i",
          plan.filename,
          "-map",
          "0:v:0",
          "-map",
          "0:a?",
          "-af",
          exportAudioCheckFilter,
          "-f",
          "null",
          "-",
        ]);
        expect(decodedExportMatches(logs, plan)).toBe(true);
        const peak = exportAudioPeak(logs);
        expect(peak).toBeGreaterThan(-35);
        expect(peak).toBeLessThan(-15);
      }
    } finally {
      core = originalCore;
    }
  }, 15000);

  it("still rejects incorrect encoded dimensions and duration", async () => {
    await expect(
      probeExportMetadata(engine, { ...expected, width: 128 })
    ).rejects.toThrow("did not pass");
    await expect(
      probeExportMetadata(engine, { ...expected, duration: 5 })
    ).rejects.toThrow("did not pass");
  });

  it("rejects explicit command errors rather than treating valid-looking data as success", async () => {
    const failedEngine = { ...engine, ffprobe: async () => 1 };
    await expect(probeExportMetadata(failedEngine, expected)).rejects.toThrow(
      "did not pass"
    );
  });

  it("does not accept an older report when a subsequent probe cannot write its output", async () => {
    await probeExportMetadata(engine, expected);
    const interruptedEngine = { ...engine, ffprobe: async () => -1 };
    await expect(
      probeExportMetadata(interruptedEngine, expected)
    ).rejects.toThrow("did not pass");
  });
});
