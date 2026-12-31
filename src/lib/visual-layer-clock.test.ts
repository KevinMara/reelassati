import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { normalizeVisual, visualFrame } from "@contracts/clip-visual";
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

  it.each([24, 25, 30, 50, 60])(
    "steps out of a held zoom on the same frame as preview at %i fps",
    frameRate => {
      const duration = 15.935;
      const frame = Math.round(1.2 * frameRate);
      const sourceRate = frameRate === 24 ? "24000/1001" : frameRate;
      for (const [phase, start, inPoint, speed] of [
        [0, 0, 0, 1],
        [0.000002, 0, 0, 1], // A genuine sub-frame delay must survive.
        [0, 0.014, 0.205, 0.5],
      ]) {
        const at = (inPoint + (frame / frameRate + phase - start) * speed) / duration;
        const outPoint = inPoint + duration * speed;
        const clip: TimelineClip = {
          id: "clip", track: "video", assetId: "source", label: "Held zoom",
          start, duration, inPoint, outPoint, speed, locked: false, color: "blue",
          visualStart: 0, visualDuration: duration,
          visual: normalizeVisual({
            keyframes: [
              { at: 0, scale: 2, easing: "hold" },
              { at, scale: 1 },
            ],
          }),
        };
        // Short video tails put the transform on a microsecond time base.
        const filter = visualLayerSourceFilter(clip, { width: 16, height: 16, frameRate }, {
          scope: 0, still: false, metadata: {
            hasAudio: true,
            terminalVideo: {
              lastFrameStart: outPoint - 0.055, videoEnd: outPoint - 0.015, sourceEnd: outPoint,
            },
          },
        });
        // The left pixel sees the red ramp's inner quarter only while zoomed.
        core.exec(
          "-y", "-v", "error", "-f", "lavfi", "-i",
          `nullsrc=s=16x16:r=${sourceRate}:d=3,format=gbrap,geq=r=X*16:g=0:b=0:a=255,format=rgba`,
          "-vf", filter, "-vsync", "0", "-frames:v", String(frame + 2),
          "-f", "rawvideo", "-pix_fmt", "rgba", "hold.rgba"
        );
        const code = core.ret;
        core.reset();
        expect(code).toBe(0);
        const pixels = core.FS.readFile("hold.rgba");
        for (const n of [frame - 1, frame, frame + 1]) {
          const index = n - Math.ceil(start * frameRate);
          const red = pixels[index * 16 * 16 * 4];
          expect(red).toBeDefined();
          expect(red > 32, `frame ${n}, phase ${phase}, start ${start}`).toBe(
            visualFrame(clip, n / frameRate).scale > 1
          );
        }
      }
    }
  );
});
