import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import type { Asset, EditProject } from "@contracts/workspace";
import { normalizeGraphic } from "@contracts/motion-graphics";
import { NATIVE_GRAPHIC_TEMPLATES } from "@contracts/native-graphics";
import { buildRenderPlan } from "./render-plan";
import { probeRenderSource } from "./render-source-probe";

const header = {
  codec_type: "video", codec_name: "h264", width: 64, height: 64,
  pix_fmt: "yuv420p", color_range: "tv", color_space: "bt709",
  color_transfer: "bt709", color_primaries: "bt709",
};
const project = {
  aspectRatio: "1:1", duration: 0.1, transcript: [],
  clips: [{
    assetId: "a", track: "video", start: 0, inPoint: 0,
    duration: 0.1, fadeIn: 2 / 30,
  }],
} as unknown as EditProject;
const assets = ["a", "b"].map(id => ({
  id, status: "ready", kind: "video",
})) as Asset[];

describe("verified limited-range BT.709 export", () => {
  it("uses only explicit, unambiguous source metadata from this probe", async () => {
    const probe = (streams: unknown[]) => probeRenderSource({
      ffprobe: async () => 0,
      readFile: async () => JSON.stringify({ streams }),
      deleteFile: async () => true,
    }, "source");
    expect((await probe([header])).bt709Sdr).toBe(true);
    expect((await probe([header, header])).bt709Sdr).toBeUndefined();
    for (const change of [
      { pix_fmt: "yuv420p10le" }, { codec_name: "vp9" },
      { color_space: "smpte170m" }, { color_primaries: "bt2020" },
      { color_range: "pc" }, { color_range: undefined },
      { color_transfer: "smpte2084" }, { color_transfer: "arib-std-b67" },
      { color_primaries: "unknown" }, { color_space: undefined },
      { tags: { alpha_mode: "1" } }, { disposition: { attached_pic: 1 } },
      { side_data_list: [{ rotation: 90 }] },
    ]) {
      const result = await probe([{ ...header, ...change }]);
      expect(result.bt709Sdr).toBeUndefined();
    }
  });

  it("keeps the previous graph for mixed pictures and independent stock slices", () => {
    const metadata = new Map([["a", { hasAudio: false, bt709Sdr: true as const }]]);
    const shot = project.clips[0];
    const mixed = { ...project, clips: [shot, { ...shot, assetId: "b" }] };
    const alpha = [{ ...assets[0], catalog: { alpha: true } }] as Asset[];
    for (const [timeline, inputs, options] of [
      [mixed, assets, {}],
      [project, alpha, {}],
      [project, assets, { videoOnly: true }],
      [project, assets, { format: "webm" }],
    ] as const) {
      const baseline = buildRenderPlan(timeline, inputs, new Set(), options);
      const actual = buildRenderPlan(timeline, inputs, new Set(), options, metadata);
      expect(actual.args).toEqual(baseline.args);
      expect(actual.args).not.toContain("-colorspace");
    }
    const captioned = {
      ...project, transcript: [{ id: "s", start: 0, end: 0.1, text: "Title" }],
    };
    const plan = buildRenderPlan(captioned, assets, new Set(), 720, metadata);
    const graph = plan.args[plan.args.indexOf("-filter_complex") + 1];
    expect(graph).toContain("overlay=format=rgb:");
    expect(graph).toMatch(/subtitles=captions\.ass.*out_color_matrix=bt709/);
    expect(graph).toContain("setparams=range=limited:color_primaries=bt709:color_trc=bt709:colorspace=bt709");
    expect(plan.ass).toBe(buildRenderPlan(captioned, assets, new Set()).ass);
  });

  it("keeps native overlay inputs on their independent compositing path", () => {
    const graphic = normalizeGraphic({
      kind: "text", text: "Hello", native: { id: NATIVE_GRAPHIC_TEMPLATES[0].id },
    });
    expect(graphic?.native).toBeTruthy();
    const clip = { id: "n", track: "overlay", start: 0, duration: 0.1, graphic } as EditProject["clips"][number];
    const plan = buildRenderPlan(
      { ...project, clips: [...project.clips, clip] }, assets, new Set(), 720,
      new Map([["a", { hasAudio: false, bt709Sdr: true }]]), new Map(), new Map(), true
    );
    expect(plan.args).not.toContain("-colorspace");
  });

  it("unpacks each verified source before fitting, and opts out for a mixed plan", () => {
    const first = { ...project.clips[0], id: "lower", fit: "contain" as const };
    const upper = { ...first, id: "upper", assetId: "b", lane: 2, fit: "cover" as const };
    const timeline = { ...project, clips: [first, upper] };
    const tagged = { hasAudio: false, bt709Sdr: true as const };
    const graph = (second: typeof tagged | { hasAudio: boolean }) => {
      const plan = buildRenderPlan(
        timeline, assets, new Set(), 720, new Map([["a", tagged], ["b", second]])
      );
      return plan.args[plan.args.indexOf("-filter_complex") + 1];
    };
    const both = graph(tagged);
    expect(both).toMatch(/flags=neighbor\+full_chroma_int\+accurate_rnd,format=rgba,scale=720:720:force_original_aspect_ratio=decrease/);
    expect(both).toMatch(/flags=neighbor\+full_chroma_int\+accurate_rnd,format=rgba,scale=720:720:force_original_aspect_ratio=increase/);
    expect(both.match(/out_color_matrix=bt709/g)).toHaveLength(1);
    expect(graph({ hasAudio: false })).not.toContain("in_color_matrix=bt709");
  });

  it("round-trips red, sky blue and an alpha fade in the shipped WASM core", async () => {
    vi.stubGlobal("self", { location: { href: "file:///ffmpeg-core.js" } });
    try {
      const require = createRequire(import.meta.url);
      const path = require.resolve("@ffmpeg/core");
      const core = await require(path)({
        wasmBinary: readFileSync(join(dirname(path), "ffmpeg-core.wasm")),
      });
      core.setLogger(() => {});
      const run = (...args: string[]) => {
        core.exec(...args);
        const code = core.ret;
        core.reset();
        expect(code).toBe(0);
      };
      const engine = {
        async ffprobe(args: string[]) {
          core.ffprobe(...args);
          const code = core.ret;
          core.reset();
          return code;
        },
        async readFile(name: string) {
          return core.FS.readFile(name, { encoding: "utf8" });
        },
        async deleteFile(name: string) {
          core.FS.unlink(name);
          return true;
        },
      };
      // Red in limited-range 709. A tags-only patch leaves Y near 93 at
      // full opacity because the default compositor converted it to 601.
      const area = 64 * 64;
      const chip = new Uint8Array(area * 1.5)
        .fill(78, 0, area).fill(100, area, area * 1.25).fill(216, area * 1.25);
      // Blue on the lower half. Default conversion loses two luma codes.
      chip.fill(121, area / 2, area)
        .fill(154, area * 1.125, area * 1.25)
        .fill(109, area * 1.375, area * 1.5);
      const source = new Uint8Array(chip.length * 3);
      for (let i = 0; i < 3; i++) source.set(chip, chip.length * i);
      core.FS.writeFile("chip.yuv", source);
      run(
        "-f", "rawvideo", "-pix_fmt", "yuv420p", "-s", "64x64",
        "-framerate", "30", "-i", "chip.yuv", "-c:v", "libx264", "-crf", "0",
        "-colorspace", "bt709", "-color_range", "tv",
        "-color_primaries", "bt709", "-color_trc", "bt709",
        "-f", "mp4", "input-0"
      );
      const metadata = await probeRenderSource(engine, "input-0");
      expect(metadata.bt709Sdr).toBe(true);
      const plan = buildRenderPlan(
        project, assets, new Set(), 720, new Map([["a", metadata]])
      );
      run(...plan.args);
      expect((await probeRenderSource(engine, plan.filename)).bt709Sdr).toBe(true);
      run("-i", plan.filename, "-an", "-f", "rawvideo", "frames.yuv");
      const frames = core.FS.readFile("frames.yuv") as Uint8Array;
      const pixels = plan.width * plan.height;
      expect(frames.length).toBe(3 * pixels * 1.5);
      for (const [i, expected] of [[16, 128, 128], [47, 114, 172], [78, 100, 216]].entries()) {
        const first = i * pixels * 1.5;
        for (const [channel, offset] of [0, pixels, pixels * 1.25].entries())
          expect(Math.abs(frames[first + offset] - expected[channel])).toBeLessThan(5);
      }
      const last = 3 * pixels;
      const blue = pixels * 0.75 + plan.width / 2;
      const chroma = pixels * 0.75 / 4 + plan.width / 4;
      expect([
        frames[last + blue],
        frames[last + pixels + chroma],
        frames[last + pixels * 1.25 + chroma],
      ]).toEqual([121, 154, 109]);

      // A late editable plate cannot change the earlier source or the
      // uncovered pixels. Exercise the real libass composition and encoder.
      const plate = {
        id: "late", track: "overlay", start: 2 / 30, duration: 1 / 30,
        graphic: normalizeGraphic({
          kind: "rectangle", color: "#FFFFFF", x: 50, y: 50,
          width: 30, height: 30, animation: "none",
        }),
      } as EditProject["clips"][number];
      const marked = buildRenderPlan(
        { ...project, clips: [...project.clips, plate] }, assets, new Set(),
        720, new Map([["a", metadata]])
      );
      core.FS.writeFile("DejaVuSans.ttf", readFileSync(join(process.cwd(), "public/fonts/DejaVuSans.ttf")));
      core.FS.writeFile("captions.ass", new TextEncoder().encode(marked.ass));
      run(...marked.args);
      expect((await probeRenderSource(engine, marked.filename)).bt709Sdr).toBe(true);
      run("-i", marked.filename, "-an", "-f", "rawvideo", "late.yuv");
      const markedFrames = core.FS.readFile("late.yuv") as Uint8Array;
      expect(markedFrames.slice(0, last).every((v, i) => frames[i] === v)).toBe(true);
      expect(markedFrames[last]).toBe(frames[last]);
      expect(markedFrames[last + blue]).toBe(frames[last + blue]);
      expect(markedFrames[last + pixels / 2 + plan.width / 2]).toBeGreaterThan(225);
    } finally {
      vi.unstubAllGlobals();
    }
  }, 15000);
});
