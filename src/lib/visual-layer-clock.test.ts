import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import type { TimelineClip } from "@contracts/workspace";
import { visualLayerSourceFilter } from "./visual-layer-rendering";

describe("export frame identity in the browser renderer", () => {
  let core: {
    exec: (...args: string[]) => void;
    ret: number;
    reset: () => void;
    setLogger: (logger: () => void) => void;
    FS: { readFile: (name: string) => Uint8Array };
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

  it.each([
    // Source fps, canvas fps, source in, timeline start, playback speed.
    [30, 30, 0, 0, 1],
    [24, 24, 0, 0, 1],
    [25, 25, 0, 0, 1],
    [50, 50, 0, 0, 1],
    [60, 60, 0, 0, 1],
    [30000 / 1001, 30, 0, 0, 1],
    [30, 30, 1 / 30, 0, 1],
    [30, 24, 0.017, 0.003, 0.5],
    [30, 60, 0.143, 0.021, 1.5],
    [30, 30, 0, 0, 2],
  ])(
    "samples %f → %i fps, in %f, start %f, speed %f",
    (fps, frameRate, inPoint, start, speed) => {
      const clip: TimelineClip = {
        id: "clip",
        track: "video",
        assetId: "source",
        label: "Index",
        duration: 1,
        start,
        inPoint,
        outPoint: inPoint + speed,
        speed,
        locked: false,
        color: "blue",
      };
      const filter = visualLayerSourceFilter(
        clip,
        { width: 16, height: 16, frameRate },
        { scope: 0, still: false }
      );
      // Lossless red = source frame number. Pass through timestamps so the
      // output muxer cannot conceal a missed sample with another duplicate.
      const sourceRate = fps === 30000 / 1001 ? "30000/1001" : fps;
      core.exec(
        "-y",
        "-v",
        "error",
        "-f",
        "lavfi",
        "-i",
        `nullsrc=s=16x16:r=${sourceRate}:d=3,format=gbrap,geq=r=N:g=0:b=0:a=255,format=rgba`,
        "-vf",
        filter,
        "-vsync",
        "0",
        "-f",
        "rawvideo",
        "-pix_fmt",
        "rgba",
        "out.rgba"
      );
      const code = core.ret;
      core.reset();
      expect(code).toBe(0);
      const pixels = core.FS.readFile("out.rgba");
      const stride = 16 * 16 * 4;
      expect(pixels.length).toBe(frameRate * stride);
      const first = Math.ceil(start * frameRate);
      for (let i = 0; i < frameRate; i++) {
        const elapsed = (first + i) / frameRate - start;
        const expected = Math.floor((inPoint + elapsed * speed) * fps + 1e-8);
        expect(pixels[i * stride], `canvas frame ${first + i}`).toBe(expected);
      }
    }
  );
});
