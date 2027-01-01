import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import type { Asset, EditProject, TimelineClip } from "@contracts/workspace";
import { buildRenderPlan } from "./render-plan";

describe("time-stretched audio respects its own timeline edges", () => {
  let core: {
    exec(...args: string[]): void;
    ret: number;
    reset(): void;
    setLogger(callback: () => void): void;
    FS: {
      writeFile(name: string, input: Uint8Array): void;
      readFile(name: string): Uint8Array;
    };
  };
  beforeAll(async () => {
    vi.stubGlobal("self", { location: { href: "file:///ffmpeg-core.js" } });
    const load = createRequire(import.meta.url),
      path = load.resolve("@ffmpeg/core");
    core = await load(path)({
      wasmBinary: readFileSync(join(dirname(path), "ffmpeg-core.wasm")),
    });
    core.setLogger(() => {});
    const raw = new Float32Array(4 * 48000 * 2);
    // Broadband room signal avoids the ambiguous overlap of a pure tone.
    let seed = 375;
    for (let i = 0; i < raw.length; i++) {
      seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
      raw[i] = (seed / 4294967296 - 0.5) / 8;
    }
    core.FS.writeFile("room.pcm", new Uint8Array(raw.buffer));
  }, 20000);
  afterAll(() => vi.unstubAllGlobals());

  function branch(speed: number) {
    const source: TimelineClip = {
      id: "room",
      assetId: "a",
      label: "Room",
      track: "audio",
      color: "blue",
      locked: false,
      start: 0.013763,
      duration: 0.79145,
      inPoint: 0.21,
      outPoint: 0.21 + 0.79145 * speed,
      speed,
      volume: 0.8,
      fadeIn: 0.02,
    };
    const next = {
      ...source,
      id: "next",
      start: 0.5,
      lane: 2,
      speed: 1,
      outPoint: 1.00145,
    };
    const asset = {
      id: "a",
      kind: "audio",
      status: "ready",
      duration: 4,
    } as Asset;
    const project = {
      duration: 1.6,
      aspectRatio: "16:9",
      clips: [source, next],
      transcript: [],
      proposedChanges: [],
    } as unknown as EditProject;
    const plan = buildRenderPlan(project, [asset], new Set(["a"]));
    const graph = plan.args[plan.args.indexOf("-filter_complex") + 1];
    const filter = graph.split(";").find(s => s.startsWith("[0:a]"))!;
    const start = Math.round(source.start * 48000);
    const end = Math.round((source.start + source.duration) * 48000);
    return { start, end, filter, next: Math.round(next.start * 48000) };
  }

  function run(chain: string) {
    core.exec(
      "-y",
      "-v",
      "error",
      "-f",
      "f32le",
      "-ar",
      "48000",
      "-ac",
      "2",
      "-i",
      "room.pcm",
      "-filter_complex",
      chain,
      "-map",
      "[a0]",
      "-f",
      "f32le",
      "mix.pcm"
    );
    const result = core.ret;
    core.reset();
    expect(result).toBe(0);
    return Buffer.from(core.FS.readFile("mix.pcm"));
  }

  it.each([0.25, 0.5, 0.95, 1, 1.25, 2, 4])(
    "bounds %sx playback after the final tempo stage",
    speed => {
      const { start, end, filter, next } = branch(speed);
      const rendered = run(filter);
      const uncapped = run(filter.replace(/atrim=end_sample=\d+,/, ""));
      expect(rendered.length).toBeLessThanOrEqual(end * 8);
      expect(rendered.equals(uncapped.subarray(0, end * 8))).toBe(true);
      expect(rendered.subarray(0, start * 8).some(Boolean)).toBe(false);
      expect(rendered.subarray(next * 8).some(Boolean)).toBe(true);
      const cap = filter.indexOf(`atrim=end_sample=${end - start},`);
      expect(cap).toBeGreaterThan(filter.lastIndexOf("atempo="));
      if (speed === 1) expect(filter).not.toContain("atempo=");
    }
  );
});
