import { createRequire } from "node:module";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { expect, it, vi } from "vitest";
import type { Asset, EditProject } from "@contracts/workspace";
import { buildRenderPlan } from "./render-plan";
import { renderWithMeasuredAac } from "./render-aac";
import { exportAudioCheckFilter, exportAudioPeak } from "./export-audio-check";

const sampleRate = 48000;
const duration = 2;
const clip = {
  id: "recording", assetId: "a", track: "audio", label: "Location sound",
  start: 0, inPoint: 0, outPoint: duration, duration, volume: 1, speed: 1,
};
const project = {
  duration, aspectRatio: "16:9", frameRate: 30, clips: [clip], transcript: [],
} as unknown as EditProject;
const asset = { id: "a", name: "Original", kind: "audio", status: "ready", duration } as Asset;

// Non-musical stereo calibration signal. A reproducible low-level noise
// floor and irregular, loud broadband transients with a decaying body.
function samples(hot: boolean) {
  let state = 17;
  const noise = () => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return state / 2147483648 - 1;
  };
  const input = new Float32Array(sampleRate * duration * 2);
  for (let i = 0; i < input.length; i++) input[i] = noise() * .025;
  input.fill(0, 36000 * 2, 41000 * 2);
  if (hot) {
    for (const at of [17000, 23642, 50007, 72563]) {
      for (let t = 0; t < 3200; t++) {
        const gain = Math.exp(-t / 810);
        input[2 * (at + t)] = noise() * gain;
        input[2 * (at + t) + 1] = noise() * gain;
      }
    }
  }
  return input;
}

it("leaves room for AAC transients in the shipped encoder, preserving quiet PCM, gaps and timing", async () => {
  vi.stubGlobal("self", { location: { href: "file:///ffmpeg-core.js" } });
  try {
    const require = createRequire(import.meta.url);
    const path = require.resolve("@ffmpeg/core");
    const core = await require(path)({ wasmBinary: readFileSync(join(dirname(path), "ffmpeg-core.wasm")) });
    const logs: string[] = [];
    core.setLogger(({ message }: { message: string }) => logs.push(message));
    const run = (...args: string[]) => {
      logs.length = 0;
      core.exec("-y", "-v", "error", ...args);
      const code = core.ret;
      core.reset();
      expect(code, logs.slice(-4).join("\n")).toBe(0);
    };
    const plan = buildRenderPlan(project, [asset], new Set(["a"]));
    const filter = plan.args.indexOf("-filter_complex");
    const graph = plan.args[filter + 1].split(";")
      .filter(f => /\[(?:silence|a\d+|audio)\]$/.test(f)).join(";");
    const playback = [...plan.args.slice(0, filter), "-filter_complex", graph, "-map", "[audio]"];
    const previous = playback.map(token => token.replace(/alimiter=limit=[.\d]+:/, "alimiter=limit=0.95:"));
    const output = [...plan.args.slice(plan.args.indexOf("-c:a"), -1), "output.m4a"];
    const load = (data: Float32Array) => {
      core.FS.writeFile("original.f32", new Uint8Array(data.buffer));
      run("-f", "f32le", "-ar", "48000", "-ac", "2", "-i", "original.f32", "-c:a", "pcm_f32le", "original.wav");
      core.FS.writeFile("input-0", core.FS.readFile("original.wav"));
    };
    load(samples(false));
    run(...previous, ...output);
    const quiet = core.FS.readFile("output.m4a").slice();
    run(...playback, ...output);
    expect(Buffer.from(core.FS.readFile("output.m4a")).equals(quiet)).toBe(true);
    // Exercise the same encoder, EBU meter and stream-copy path as an
    // export. A clean calibration tone above .60 should survive byte for
    // byte, while an overshooting transient needs the guarded mix.
    const listeners = new Set<(event: { message: string }) => void>();
    core.setLogger((event: { message: string }) => {
      logs.push(event.message);
      for (const listener of listeners) listener(event);
    });
    const check = (reuse: boolean) => renderWithMeasuredAac({
      exec: async args => { run(...args); return 0; },
      deleteFile: async path => { core.FS.unlink(path); return true; },
      on: (_, listener) => { listeners.add(listener); },
      off: (_, listener) => { listeners.delete(listener); },
    }, new AbortController().signal, plan.aacTrial!.encode, async measured => {
      expect(measured).toBe(reuse);
      run(...(measured ? plan.aacTrial!.reuse : plan.args));
      return 0;
    });
    const tone = Float32Array.from({ length: duration * sampleRate * 2 },
      (_, i) => .79 * Math.sin(2 * Math.PI * 997 * Math.floor(i / 2) / sampleRate));
    load(tone);
    run(...plan.args.map(token => token.replace("alimiter=limit=0.6:", "alimiter=limit=0.95:")));
    const clean = core.FS.readFile(plan.filename).slice();
    await check(true);
    expect(Buffer.from(core.FS.readFile(plan.filename)).equals(clean)).toBe(true);
    expect(listeners.size).toBe(0);
    const input = samples(true);
    load(input);
    await check(false);
    run(...playback, "-f", "f32le", "mixed.pcm");
    const mixed = new Float32Array(core.FS.readFile("mixed.pcm").slice().buffer);
    expect(mixed.length).toBe(input.length);
    expect(mixed.reduce((max, value) => Math.max(max, Math.abs(value)), 0)).toBeCloseTo(.6, 5);
    // Compare every quiet sample before, between and after attacks,
    // including the deliberate gap. A global pad would fail this check.
    for (const [from, to] of [[0, 14000], [33000, 47000], [84000, 96000]]) {
      const expected = new Uint8Array(input.buffer, from * 8, (to - from) * 8);
      expect(Buffer.from(mixed.buffer, from * 8, expected.length).equals(expected)).toBe(true);
    }
    run(...playback, ...output);
    run("-v", "info", "-nostats", "-i", "output.m4a", "-af", exportAudioCheckFilter, "-f", "null", "-");
    expect(exportAudioPeak(logs)).toBeLessThan(0);
    const webm = buildRenderPlan(project, [asset], new Set(["a"]), { format: "webm" });
    expect(webm.aacTrial).toBeUndefined();
    expect(buildRenderPlan(project, [asset], new Set()).aacTrial).toBeUndefined();
    expect(buildRenderPlan(project, [asset], new Set(["a"]), { videoOnly: true }).aacTrial).toBeUndefined();
    expect(webm.args.join(" ")).toContain("alimiter=limit=0.95:level=0:latency=1");
  } finally {
    vi.unstubAllGlobals();
  }
}, 20000);
