import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import type { Asset, EditProject, TimelineClip } from "@contracts/workspace";
import { parseCubeLut } from "@contracts/color-lut";
import { NATIVE_GRAPHIC_TEMPLATES } from "@contracts/native-graphics";
import { normalizeGraphic } from "@contracts/motion-graphics";
import { overlayStageArguments } from "./catalog-overlay-preflight";
import { hlgDisplayInstaller } from "./render-hlg";
import { buildRenderPlan } from "./render-plan";
import { probeRenderSource } from "./render-source-probe";
import { visualLayerSourceFilter } from "./visual-layer-rendering";

const header = {
  codec_type: "video",
  codec_name: "vp9",
  profile: "Profile 2",
  disposition: { attached_pic: 0 },
  field_order: "progressive",
  width: 128,
  height: 64,
  sample_aspect_ratio: "1:1",
  pix_fmt: "yuv420p10le",
  color_range: "tv",
  color_space: "bt2020nc",
  color_transfer: "arib-std-b67",
  color_primaries: "bt2020",
  chroma_location: "left",
};
const probe = (streams: unknown[], format = "matroska,webm") =>
  probeRenderSource(
    {
      ffprobe: async () => -1,
      readFile: async () =>
        JSON.stringify({ streams, format: { format_name: format } }),
      deleteFile: async () => true,
    },
    "mounted"
  );

const media = {
  id: "capture",
  assetId: "a",
  track: "video",
  start: 0,
  duration: 1,
  inPoint: 0,
} as TimelineClip;
const assets = ["a", "b"].map(id => ({
  id,
  status: "ready",
  kind: "video",
  hlgBt2020: true,
})) as unknown as Asset[];
const canvas = { width: 128, height: 128, frameRate: 30 };

describe("verified VP9 HLG display conversion", () => {
  it("uses only the current single opaque HLG stream with known color and geometry", async () => {
    const source = await probe([
      header,
      { codec_type: "audio", codec_name: "vorbis" },
    ]);
    expect(source.hlgBt2020).toBe(true);
    expect(source.bt709Sdr).toBeUndefined();
    expect((await probe([header, header])).hlgBt2020).toBeUndefined();
    expect((await probe([header], "mov,mp4")).hlgBt2020).toBeUndefined();
    for (const change of [
      { pix_fmt: "yuv420p" },
      { codec_name: "av1" },
      { codec_name: "hevc" },
      { profile: "Profile 0" },
      { profile: undefined },
      { color_space: "bt2020c" },
      { color_range: "pc" },
      { color_range: undefined },
      { color_transfer: "smpte2084" },
      { color_transfer: "bt709" },
      { color_transfer: undefined },
      { color_primaries: "bt709" },
      { color_space: undefined },
      { field_order: "tt" },
      { chroma_location: "center" },
      { sample_aspect_ratio: "4:3" },
      { width: 0 },
      { height: 63 },
      { tags: { alpha_mode: "1" } },
      { disposition: { attached_pic: 1 } },
      { side_data_list: [{ rotation: 90 }] },
      { tags: { rotate: 90 } },
      { tags: { ALPHA_MODE: "1" } },
      { tags: { ROTATE: "-90" } },
      { disposition: undefined },
      { sample_aspect_ratio: "N/A" },
    ]) {
      expect(
        (await probe([{ ...header, ...change }])).hlgBt2020
      ).toBeUndefined();
    }
  });

  it("converts only the HLG layer, before padding, grading, titles and mixed SDR", async () => {
    const source = await probe([header]);
    const clip = { ...media, brightness: 0.1 };
    const graphic = normalizeGraphic({
      kind: "rectangle",
      animation: "none",
      color: "#23ABEB",
    });
    const project = {
      duration: 2,
      aspectRatio: "9:16",
      transcript: [{ id: "s", start: 0, end: 1, text: "Title" }],
      clips: [
        clip,
        { ...media, id: "other", start: 1, assetId: "b" },
        { id: "title", track: "overlay", start: 0, duration: 2, graphic },
      ],
    } as unknown as EditProject;
    const plan = buildRenderPlan(
      project,
      assets,
      new Set(),
      720,
      new Map([["a", source]])
    );
    const graph = plan.args[plan.args.indexOf("-filter_complex") + 1];
    expect(graph.match(/source-hlg-to-sdr\.cube/g)).toHaveLength(1);
    expect(graph).toMatch(
      /fps=30:.*scale=.*format=rgb48le,lut3d=.*pad=.*lutrgb=.*overlay=.*subtitles=/
    );
    expect(plan.args.join(" ")).not.toContain("arib-std-b67");
    expect(plan.args).not.toContain("-color_trc");
    expect(
      buildRenderPlan(project, assets, new Set()).args.join(" ")
    ).not.toContain("source-hlg");
    const stage = overlayStageArguments(
      clip,
      assets[0],
      "in",
      "out",
      canvas,
      source
    );
    expect(stage[stage.indexOf("-vf") + 1]).toContain("source-hlg-to-sdr.cube");
    const still = visualLayerSourceFilter(clip, canvas, {
      scope: 0,
      still: true,
      metadata: source,
    });
    expect(still).not.toContain("source-hlg");
  });

  it("uses a single 709 output pass only when every movie layer is verified", async () => {
    const source = await probe([header]);
    const tagged = { hasAudio: false, bt709Sdr: true as const };
    const clips = [media, { ...media, id: "next", start: 1, assetId: "b" }];
    const project = {
      duration: 2,
      aspectRatio: "9:16",
      transcript: [{ id: "s", start: 0, end: 1, text: "Title" }],
      clips,
    } as unknown as EditProject;
    const metadata = new Map([
      ["a", source],
      ["b", tagged],
    ]);
    const plan = buildRenderPlan(project, assets, new Set(), 720, metadata);
    const graph = plan.args[plan.args.indexOf("-filter_complex") + 1];
    expect(graph.match(/in_color_matrix=bt2020/g)).toHaveLength(1);
    expect(graph.match(/in_color_matrix=bt709/g)).toHaveLength(1);
    expect(graph.match(/out_color_matrix=bt709/g)).toHaveLength(1);
    expect(graph).toMatch(
      /source-hlg-to-sdr.*overlay=format=rgb.*subtitles=.*out_color_matrix=bt709/
    );
    expect(plan.args[plan.args.indexOf("-color_trc") + 1]).toBe("bt709");
    expect(plan.ass).toBe(buildRenderPlan(project, assets, new Set()).ass);

    const graphic = normalizeGraphic({
      kind: "text",
      text: "Title",
      native: { id: NATIVE_GRAPHIC_TEMPLATES[0].id },
    });
    const native = {
      id: "title",
      track: "overlay",
      start: 0,
      duration: 1,
      graphic,
    } as TimelineClip;
    const onlyHlg = { ...project, clips: [media] };
    expect(
      buildRenderPlan(onlyHlg, assets, new Set(), 720, metadata).args
    ).toContain("-colorspace");
    const withNative = { ...project, clips: [media, native] };
    for (const [timeline, options] of [
      [onlyHlg, { videoOnly: true }],
      [onlyHlg, { format: "webm" }],
      [withNative, {}],
    ] as const) {
      const result = buildRenderPlan(
        timeline,
        assets,
        new Set(),
        options,
        metadata,
        new Map(),
        new Map(),
        true
      );
      expect(result.args.join(" ")).toContain("source-hlg");
      expect(result.args).not.toContain("-colorspace");
    }
  });

  it("retains the source conversion before a saved look and the clip grade", async () => {
    const sha256 = "a".repeat(64);
    const colorLut = {
      id: "stock-" + sha256.slice(0, 24),
      sha256,
      amount: 0.6,
      name: "Look",
    };
    const look = parseCubeLut(
      "LUT_3D_SIZE 2\n0 0 0\n1 0 0\n0 1 0\n1 1 0\n0 0 1\n1 0 1\n0 1 1\n1 1 1"
    );
    const graph = visualLayerSourceFilter(
      { ...media, colorLut, brightness: 0.1 },
      canvas,
      {
        scope: 0,
        still: false,
        metadata: await probe([header]),
        colorLuts: new Map([[sha256, look]]),
      }
    );
    expect(graph).toMatch(/source-hlg-to-sdr.*pad=.*lut3d=file=look-.*lutrgb=/);
  });

  it("stages one generated lookup per engine, and propagates failed writes", async () => {
    const writeFile = vi.fn<(name: string, value: string) => Promise<boolean>>(
      async () => true
    );
    const install = hlgDisplayInstaller({ writeFile });
    await install();
    await install();
    expect(writeFile).toHaveBeenCalledTimes(1);
    const [path, cube] = writeFile.mock.calls[0];
    expect(path).toBe("tmp/source-hlg-to-sdr.cube");
    expect(cube).toMatch(/^LUT_3D_SIZE 25\n/);
    expect(cube.length).toBeLessThan(800_000);
    const rejected = hlgDisplayInstaller({ writeFile: async () => false });
    await expect(rejected()).rejects.toThrow("color conversion");
    const failed = hlgDisplayInstaller({
      writeFile: async () => {
        throw Error("offline");
      },
    });
    await expect(failed()).rejects.toThrow("offline");
  });

  it("maps 10-bit gray, warm, cool and magenta chips while keeping padding transparent in the bundled engine", async () => {
    vi.stubGlobal("self", { location: { href: "file:///ffmpeg-core.js" } });
    try {
      const require = createRequire(import.meta.url);
      const path = require.resolve("@ffmpeg/core");
      const core = await require(path)({
        wasmBinary: readFileSync(join(dirname(path), "ffmpeg-core.wasm")),
      });
      core.setLogger(() => {});
      await hlgDisplayInstaller({
        writeFile: async (name, value) => core.FS.writeFile(name, value),
      })();
      // Y, Cb, Cr for limited BT.2020. The white ramp includes diffuse
      // white (code 721) and the peak. Keep highlight separation.
      const chips = [
        [64, 512, 512],
        [152, 512, 512],
        [502, 512, 512],
        [721, 512, 512],
        [940, 512, 512],
        [469, 381, 687],
        [653, 573, 468],
        [522, 596, 680],
      ];
      const area = 128 * 64;
      const frame = new Uint16Array(area * 1.5);
      for (let i = 0; i < frame.length; i++) {
        const channel = i < area ? 0 : i < area * 1.25 ? 1 : 2;
        frame[i] =
          chips[Math.floor((i % (channel ? 64 : 128)) / (channel ? 8 : 16))][
            channel
          ];
      }
      core.FS.writeFile("chip.yuv", new Uint8Array(frame.buffer));
      const filter = visualLayerSourceFilter(media, canvas, {
        scope: 0,
        still: false,
        metadata: await probe([header]),
      });
      core.exec(
        "-v",
        "error",
        "-f",
        "rawvideo",
        "-pix_fmt",
        "yuv420p10le",
        "-s",
        "128x64",
        "-framerate",
        "30",
        "-i",
        "chip.yuv",
        "-vf",
        filter,
        "-frames:v",
        "1",
        "-f",
        "rawvideo",
        "-pix_fmt",
        "rgba",
        "out.rgba"
      );
      expect(core.ret).toBe(0);
      const output = core.FS.readFile("out.rgba") as Uint8Array;
      expect(output).toHaveLength(128 * 128 * 4);
      expect(output[3]).toBe(0);
      const expected = [
        [0, 0, 0],
        [13, 13, 13],
        [91, 91, 91],
        [180, 180, 180],
        [255, 255, 255],
        [206, 45, 19],
        [88, 148, 198],
        [233, 41, 151],
      ];
      for (const [i, rgb] of expected.entries()) {
        const index = (64 * 128 + i * 16 + 8) * 4;
        for (const [j, value] of rgb.entries())
          expect(Math.abs(output[index + j] - value)).toBeLessThanOrEqual(4);
        expect(output[index + 3]).toBe(255);
      }
    } finally {
      vi.unstubAllGlobals();
    }
  });
});
