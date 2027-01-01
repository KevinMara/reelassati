import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import type { TimelineClip } from "@contracts/workspace";
import { probeRenderSource } from "./render-source-probe";
import { visualLayerSourceFilter } from "./visual-layer-rendering";

describe("contained video edges in the browser renderer", () => {
  let core: {
    exec: (...args: string[]) => void;
    ret: number;
    reset: () => void;
    setLogger: (logger: () => void) => void;
    FS: {
      writeFile: (name: string, input: Uint8Array) => void;
      readFile: (name: string) => Uint8Array;
    };
  };
  beforeAll(async () => {
    vi.stubGlobal("self", { location: { href: "file:///ffmpeg-core.js" } });
    const require = createRequire(import.meta.url);
    const path = require.resolve("@ffmpeg/core");
    core = await require(path)({
      wasmBinary: readFileSync(join(dirname(path), "ffmpeg-core.wasm")),
    });
    core.setLogger(() => {});
  }, 20000);
  afterAll(() => vi.unstubAllGlobals());

  async function probe(sample_aspect_ratio?: string) {
    const stream = { codec_type: "video", sample_aspect_ratio, width: 72, height: 64 };
    return probeRenderSource({
      async ffprobe() { return -1; },
      async readFile() { return JSON.stringify({ streams: [stream] }); },
      async deleteFile() { return true; },
    }, "source");
  }

  it("declines missing, square or invalid aspect metadata", async () => {
    for (const ratio of [undefined, "0:1", "1:0", "1:1", "4:4", "4:3x", "-1:2", "N/A"]) {
      expect((await probe(ratio)).nonSquarePixels).toBeUndefined();
    }
  });

  it.each([
    [72, 64, 96, 64, "4/3"],
    // The source header stays 4:3 when autorotation inverts the frame SAR.
    [64, 72, 64, 96, "3/4"],
  ] as const)("fits a %i×%i anamorphic frame without clipping or squeezing", async (w, h, width, height, sar) => {
    const metadata = await probe("4:3");
    expect(metadata.nonSquarePixels).toBe(true);
    expect(metadata.opaquePicture).toBeUndefined();
    const input = new Uint8Array(w * h * 3);
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const i = (y * w + x) * 3;
        if (x < 4 || x >= w - 4 || y < 4 || y >= h - 4) input.fill(255, i, i + 3);
      }
    }
    core.FS.writeFile("anamorphic.rgb", input);
    for (const fit of ["contain", "cover"] as const) {
      const clip: TimelineClip = {
        id: "clip", track: "video", assetId: "source", label: "Edge",
        duration: 1, start: 0, inPoint: 0, outPoint: 1, fit, locked: false, color: "blue",
      };
      for (const frameWindow of [undefined, { start: 0, count: 1 }]) {
        const filter = visualLayerSourceFilter(clip, { width, height, frameRate: 30 }, {
          scope: 0, still: false, metadata, frameWindow,
        });
        core.exec(
          "-y", "-v", "error", "-f", "rawvideo", "-pix_fmt", "rgb24",
          "-s", `${w}x${h}`, "-framerate", "30", "-i", "anamorphic.rgb",
          "-vf", `setsar=${sar},${filter}`, "-frames:v", "1", "-f", "rawvideo",
          "-pix_fmt", "rgba", "anamorphic.rgba"
        );
        const code = core.ret;
        core.reset();
        expect(code).toBe(0);
        const data = core.FS.readFile("anamorphic.rgba");
        expect(data.length).toBe(width * height * 4);
        const pixel = (x: number, y: number) => data[(y * width + x) * 4];
        expect(pixel(width / 2, 0)).toBeGreaterThan(220);
        expect(pixel(width / 2, height - 1)).toBeGreaterThan(220);
        expect(pixel(0, height / 2)).toBeGreaterThan(220);
        expect(pixel(width - 1, height / 2)).toBeGreaterThan(220);
        expect(pixel(width / 2, height / 2)).toBeLessThan(30);
      }
    }
  });

  it("grades a measured short border with the picture and otherwise leaves the padding transparent", () => {
    const clip: TimelineClip = {
      id: "clip", track: "video", assetId: "source", label: "Slate",
      duration: 1, start: 0, inPoint: 0, outPoint: 1,
      fit: "contain", locked: false, color: "blue",
      brightness: 0.01, contrast: 1.14, saturation: 1.08,
    };
    const input = new Uint8Array(640 * 360 * 3);
    for (let i = 0; i < input.length; i += 3) input.set([32, 41, 54], i);
    core.FS.writeFile("slate.rgb", input);
    const canvas = { width: 720, height: 1280, frameRate: 30 };
    for (const canvasColor of ["#202936", undefined, "#202936:bad"]) {
      const filter = visualLayerSourceFilter(clip, canvas, {
        scope: 0, still: false, canvasColor,
      });
      core.exec(
        "-y", "-v", "error", "-f", "rawvideo", "-pix_fmt", "rgb24",
        "-s", "640x360", "-framerate", "30", "-i", "slate.rgb",
        "-filter_complex", `[0:v]${filter},format=rgba[out]`,
        "-map", "[out]", "-frames:v", "1", "-f", "rawvideo", "slate.rgba",
      );
      const code = core.ret;
      core.reset();
      expect(code).toBe(0);
      const pixels = core.FS.readFile("slate.rgba");
      const pixel = (y: number) => {
        const i = (y * canvas.width + 4) * 4;
        return Array.from(pixels.subarray(i, i + 4));
      };
      const picture = pixel(500);
      expect(picture[3]).toBe(255);
      expect(picture[1]).toBeLessThan(41);
      for (const y of [100, 436, 842, 1100]) {
        if (canvasColor === "#202936") expect(pixel(y)).toEqual(picture);
        else expect(pixel(y)[3]).toBe(0);
      }
    }
  });

  it.each([
    // Both fitted short sides are 405 px. A 4:2:0 pad can truncate to 404.
    [640, 360, 720, 1280],
    [360, 640, 1280, 720],
  ])("keeps all four borders of %i×%i in %i×%i", (w, h, width, height) => {
    const clip: TimelineClip = {
      id: "clip",
      track: "video",
      assetId: "source",
      label: "Border",
      duration: 1,
      start: 0,
      inPoint: 0,
      outPoint: 1,
      fit: "contain",
      locked: false,
      color: "blue",
    };
    const filter = visualLayerSourceFilter(
      clip,
      { width, height, frameRate: 30 },
      { scope: 0, still: false },
    );
    // A one-pixel white frame on black, tested after the actual YUV overlay.
    const input = new Uint8Array(w * h * 3);
    for (let y = 0; y < h; y++) {
      const row = y * w * 3;
      input.fill(255, row, row + (y === 0 || y === h - 1 ? w * 3 : 3));
      input.fill(255, row + w * 3 - 3, row + w * 3);
    }
    core.FS.writeFile("edge.rgb", input);
    core.exec(
      "-y",
      "-v",
      "error",
      "-f",
      "rawvideo",
      "-pix_fmt",
      "rgb24",
      "-s",
      `${w}x${h}`,
      "-framerate",
      "30",
      "-i",
      "edge.rgb",
      "-filter_complex",
      `color=c=black:s=${width}x${height}:r=30:d=1[base];` +
        `[0:v]${filter}[picture];` +
        "[base][picture]overlay=eof_action=pass:repeatlast=0[out]",
      "-map",
      "[out]",
      "-frames:v",
      "1",
      "-f",
      "rawvideo",
      "-pix_fmt",
      "yuv420p",
      "edge.yuv",
    );
    const code = core.ret;
    core.reset();
    expect(code).toBe(0);
    const pixels = core.FS.readFile("edge.yuv");
    const scale = Math.min(width / w, height / h);
    const x = Math.floor((width - w * scale) / 2);
    const y = Math.floor((height - h * scale) / 2);
    const luma = (col: number, row: number) => pixels[row * width + col];
    expect(luma(x + w * scale - 1, height / 2)).toBeGreaterThan(180);
    expect(luma(width / 2, y + h * scale - 1)).toBeGreaterThan(180);
    expect(luma(x, height / 2)).toBeGreaterThan(180);
    expect(luma(width / 2, y)).toBeGreaterThan(180);
    expect(luma(width / 2, height / 2)).toBeLessThan(32);
  });
});
