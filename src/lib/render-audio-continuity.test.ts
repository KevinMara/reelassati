import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { createRequire } from "node:module";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { applyEditOperation } from "@contracts/edit-timeline";
import type { Asset, EditOperation, EditProject } from "@contracts/workspace";
import { buildRenderPlan } from "./render-plan";
import { exportAudioCheckFilter, exportAudioPeak } from "./export-audio-check";

describe("export audio source-clock continuity in the shipped WASM decoder", () => {
  let core: {
    ret: number;
    exec: (...args: string[]) => void;
    reset: () => void;
    setLogger: (logger: (data: { message: string }) => void) => void;
    FS: {
      readFile: (name: string) => Uint8Array;
      writeFile: (name: string, data: Uint8Array) => void;
    };
  };
  const run = (...args: string[]) => {
    core.exec("-y", "-v", "error", ...args);
    const code = core.ret;
    core.reset();
    expect(code).toBe(0);
  };
  const pcm = (name: string) => {
    const data = core.FS.readFile(name).slice();
    return new Float32Array(data.buffer);
  };
  beforeAll(async () => {
    vi.stubGlobal("self", { location: { href: "file:///ffmpeg-core.js" } });
    const require = createRequire(import.meta.url);
    const path = require.resolve("@ffmpeg/core");
    core = await require(path)({ wasmBinary: readFileSync(join(dirname(path), "ffmpeg-core.wasm")) });
    core.setLogger(() => {});
    // A changing signal catches displaced audio that a single sine wave misses.
    run("-f", "lavfi", "-i", "aevalsrc=0.2*sin(2*PI*(173*t+83*t*t))+0.08*sin(2*PI*911*t):s=48000:d=3.2", "-c:a", "aac", "-b:a", "192k", "source.m4a");
    core.FS.writeFile("input-0", core.FS.readFile("source.m4a"));
    run("-i", "source.m4a", "-af", "atrim=start=0:end=3.2", "-ac", "2", "-f", "f32le", "reference.pcm");
  }, 20000);
  afterAll(() => vi.unstubAllGlobals());

  it.each([0.5, 0.8, 1.125])("keeps every speech sample through a numeric grade at %s×", speed => {
    const asset = { id: "camera", name: "source", kind: "video", status: "ready" } as Asset;
    const grade: EditOperation = {
      id: "grade", type: "style", label: "Local grade", reason: "Lift the correction", status: "proposed",
      start: 0.731, end: 1.876, parameters: { brightness: 0.06 }, confidence: 1, intensity: "light",
      targetClipIds: ["picture"],
    };
    const project: EditProject = {
      id: "source-speech", template: "blank", status: "editing", platform: "instagram", frameRate: 30,
      playhead: 0, createdAt: "2026-11-11T00:00:00Z", updatedAt: "2026-11-11T00:00:00Z",
      proposedChanges: [grade], qualitySignals: [], revisions: [],
      title: "Slow motion", aspectRatio: "9:16", duration: 2.5, transcript: [],
      clips: [{ id: "picture", label: "Camera", start: 0, duration: 2.5, inPoint: 0.053,
        outPoint: 0.053 + 2.5 * speed, locked: false, color: "blue", assetId: asset.id, track: "video", speed, volume: 0.8 }],
    };
    // Supply the same decoded camera audio to each graph without encoding any pictures.
    const samples = (p: EditProject) => {
      const { args } = buildRenderPlan(p, [asset], new Set([asset.id]));
      const i = args.indexOf("-filter_complex");
      const graph = args[i + 1].split(";").filter(f => /\[(?:silence|a\d+|audio)\]$/.test(f)).join(";");
      run(...args.slice(0, i), "-filter_complex", graph, "-map", "[audio]", "-ac", "2", "-f", "f32le", "grade.pcm");
      return Buffer.from(core.FS.readFile("grade.pcm"));
    };
    const expected = samples(project);
    expect(expected.length).toBe(2.5 * 48000 * 2 * 4);
    expect(samples(applyEditOperation(project, grade)).equals(expected)).toBe(true);
  });

  it("keeps fractional cuts and deliberate gaps sample-aligned without limiter delay", () => {
    const asset = { id: "audio", name: "source", kind: "audio", status: "ready" } as Asset;
    const sections = [
      { start: 0, inPoint: 0, duration: 0.731 },
      { start: 0.731, inPoint: 0.731, duration: 1.169 },
      { start: 2.1, inPoint: 2.03, duration: 0.7 },
    ];
    const project: EditProject = {
      id: "audio-clock", template: "blank", status: "editing", platform: "instagram",
      playhead: 0, createdAt: "2026-11-11T00:00:00Z", updatedAt: "2026-11-11T00:00:00Z",
      proposedChanges: [], qualitySignals: [], revisions: [],
      title: "Audio clock", aspectRatio: "9:16", duration: 3, transcript: [],
      clips: sections.map((c, i) => ({ ...c, id: `c${i}`, label: `Section ${i}`, outPoint: c.inPoint + c.duration, locked: false, color: "blue", assetId: asset.id, track: "audio", speed: 1, volume: 1 })),
    };
    const plan = buildRenderPlan(project, [asset], new Set([asset.id]));
    const filterIndex = plan.args.indexOf("-filter_complex");
    const filters = plan.args[filterIndex + 1].split(";").filter(f => /\[(?:silence|a\d+|audio)\]$/.test(f));
    run(...plan.args.slice(0, filterIndex), "-filter_complex", filters.join(";"), "-map", "[audio]", "-ac", "2", "-f", "f32le", "result.pcm");
    const expected = pcm("reference.pcm"), actual = pcm("result.pcm");
    for (const section of sections) {
      let dot = 0, a = 0, b = 0;
      const start = Math.round(section.start * 48000) * 2;
      const source = Math.round(section.inPoint * 48000) * 2;
      const length = Math.round(section.duration * 48000) * 2;
      for (let i = 0; i < length; i++) {
        const x = expected[source + i], y = actual[start + i];
        dot += x * y; a += x * x; b += y * y;
      }
      expect(dot / Math.sqrt(a * b)).toBeGreaterThan(0.9999);
      expect(Math.sqrt(b / a)).toBeCloseTo(1, 3);
    }
    const gap = actual.slice(Math.round(1.91 * 48000) * 2, Math.round(2.09 * 48000) * 2);
    expect(Math.max(...gap.map(Math.abs))).toBeLessThan(0.00001);
  }, 20000);

  it.each([[22, 38], [23, 40]])(
    "keeps adjacent 30 fps cuts aligned at frame %i through frame %i",
    (joinFrame, endFrame) => {
      const asset = { id: "audio", name: "source", kind: "audio", status: "ready" } as Asset;
      const spans = [[0, 2, joinFrame], [joinFrame, 47, endFrame - joinFrame]];
      const project = {
        duration: endFrame / 30, aspectRatio: "9:16", transcript: [],
        clips: spans.map(([start, source, frames], index) => ({
          id: String(index), track: "audio", assetId: asset.id, start: start / 30,
          inPoint: source / 30, outPoint: (source + frames) / 30,
          duration: frames / 30, speed: 1, volume: 1,
        })),
      } as unknown as EditProject;
      const plan = buildRenderPlan(project, [asset], new Set([asset.id]));
      expect(plan.args.join(" ")).toContain("-movie_timescale 48000");
      const index = plan.args.indexOf("-filter_complex");
      const graph = plan.args[index + 1].split(";")
        .filter(f => /\[(?:silence|a\d+|audio)\]$/.test(f)).join(";");
      run(...plan.args.slice(0, index), "-filter_complex", graph, "-map", "[audio]",
        "-ac", "2", "-f", "f32le", "frame-cuts.pcm");
      const expected = pcm("reference.pcm"), actual = pcm("frame-cuts.pcm");
      expect(actual.length).toBe(endFrame * 1600 * 2);
      let maxError = 0;
      for (const [start, source, frames] of spans) {
        for (let i = 0; i < frames * 1600 * 2; i++) {
          const a = actual[start * 3200 + i], b = expected[source * 3200 + i];
          maxError = Math.max(maxError, Math.abs(a - b));
        }
      }
      expect(maxError).toBeLessThan(0.00001);
    },
    20000
  );

  it("measures sample peaks and distinguishes silence from missing measurements", () => {
    run("-i", "source.m4a", "-f", "f32le", "peak-reference.pcm");
    const logs: string[] = [];
    core.setLogger(({ message }: { message: string }) => logs.push(message));
    try {
      run(
        "-v", "info", "-nostats", "-i", "source.m4a",
        "-af", exportAudioCheckFilter, "-f", "null", "-"
      );
      const observed = exportAudioPeak(logs);
      const referencePeak = pcm("peak-reference.pcm").reduce(
        (peak, sample) => Math.max(peak, Math.abs(sample)),
        0
      );
      expect(observed).toBeCloseTo(20 * Math.log10(referencePeak), 2);

      logs.length = 0;
      run(
        "-v", "info", "-nostats", "-f", "lavfi", "-i",
        "anullsrc=r=48000:cl=stereo:d=0.1",
        "-af", exportAudioCheckFilter, "-f", "null", "-"
      );
      expect(exportAudioPeak(logs)).toBe(-Infinity);
      expect(exportAudioPeak([])).toBeUndefined();
    } finally {
      core.setLogger(() => {});
    }
  }, 20000);
});
