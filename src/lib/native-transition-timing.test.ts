import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { renderNativeTransition } from "./render-native-transition";
import * as encoding from "./native-frame-encoding";
import type { Asset, TimelineClip } from "@contracts/workspace";
import type { RenderSourceMetadata } from "./render-source-probe";
import { visualLayerSourceFilter } from "./visual-layer-rendering";

const clip: TimelineClip = {
  id: "native-cut",
  assetId: "render",
  track: "overlay",
  label: "Shot transition",
  start: 2.1,
  duration: 0.6,
  inPoint: 0,
  outPoint: 0.6,
  transitionHandle: true,
  locked: true,
  muted: true,
  color: "#FFFFFF",
};
const size = { width: 8, height: 8 };
const ordinal: RenderSourceMetadata = {
  hasAudio: false,
  nativeTransition: { clipId: clip.id, frames: 18, frameRate: 30 },
};

describe("native transitions on the project clock", () => {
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
  }, 20000);
  afterAll(() => vi.unstubAllGlobals());

  // Mark each decoded frame by its red channel. Use the actual browser
  // core with a millisecond stream clock, independent of host FFmpeg.
  function decode(filter: string, rate: number, count: number) {
    const stride = size.width * size.height * 3;
    const raw = new Uint8Array(count * stride);
    for (let n = 0; n < count; n++)
      raw.fill(n + 50, n * stride, (n + 1) * stride);
    core.FS.writeFile("numbered.rgb", raw);
    core.exec(
      "-y",
      "-v",
      "error",
      "-f",
      "rawvideo",
      "-pixel_format",
      "rgb24",
      "-s",
      "8x8",
      "-framerate",
      String(rate),
      "-i",
      "numbered.rgb",
      "-vf",
      `settb=1/1000,setpts=round(N*1000/${rate}),${filter},setpts=PTS-STARTPTS`,
      "-vsync",
      "0",
      "-f",
      "rawvideo",
      "-pix_fmt",
      "rgba",
      "frames.rgba"
    );
    const result = core.ret;
    core.reset();
    expect(result).toBe(0);
    const bytes = core.FS.readFile("frames.rgba");
    return Array.from(
      { length: bytes.length / 256 },
      (_, i) => bytes[256 * i] - 50
    );
  }

  it("uses each generated frame once and keeps real input timestamps for an identically named upload", () => {
    const filter = (metadata?: RenderSourceMetadata) =>
      visualLayerSourceFilter(
        clip,
        { ...size, frameRate: 30 },
        { scope: 0, still: false, metadata }
      );
    expect(decode(filter(ordinal), 30, 18)).toEqual(
      Array.from({ length: 18 }, (_, i) => i)
    );
    // The uploaded third picture starts at 67 ms, later than 2/30 s.
    expect(decode(filter(), 30, 18).slice(0, 6)).toEqual([0, 1, 1, 3, 4, 4]);
  });

  it("refuses a stale or incomplete native intermediate", () => {
    for (const change of [
      { clipId: "other" },
      { frames: 17 },
      { frameRate: 24 },
    ]) {
      const metadata = {
        ...ordinal,
        nativeTransition: { ...ordinal.nativeTransition!, ...change },
      };
      expect(() =>
        visualLayerSourceFilter(
          clip,
          { ...size, frameRate: 30 },
          {
            scope: 0,
            still: false,
            metadata,
          }
        )
      ).toThrow(/transition/);
    }
  });

  it.each([24, 25, 30, 50, 60])(
    "takes only frames covering the absolute canvas samples at %i fps",
    frameRate => {
      const sourceRate = 60;
      const times = Array.from(
        { length: 100 },
        (_, i) => Math.round((i * 1000) / sourceRate) / 1000
      );
      const start = 2.1375,
        duration = 0.544,
        inPoint = 0.257;
      const first = Math.ceil(start * frameRate);
      const length = Math.ceil((start + duration) * frameRate) - first;
      for (const speed of [0.5, 1, 1.25, 2]) {
        const shot = {
          ...clip,
          start,
          duration,
          inPoint,
          speed,
          outPoint: inPoint + duration * speed,
        };
        const expected = Array.from({ length }, (_, i) => {
          const sample = inPoint + ((first + i) / frameRate - start) * speed;
          return times.filter(t => t <= sample + 1e-8).length - 1;
        });
        const run = (frameWindow?: { start: number; count: number }) =>
          decode(
            visualLayerSourceFilter(
              shot,
              { ...size, frameRate },
              { scope: 0, still: false, frameWindow }
            ),
            sourceRate,
            times.length
          );
        expect(run()).toEqual(expected);
        expect([
          ...run({ start: 0, count: 4 }),
          ...run({ start: 4, count: length - 4 }),
        ]).toEqual(expected);
      }
    }
  );

  it("uses the last visible source picture for the extra local preview frame", async () => {
    const requests: number[][] = [];
    // Only the GPU compositor and file transport are stand-ins. Feed
    // both source filters through the shipped CPU decoder on numbered RGB.
    const engine = {
      async exec(args: string[]) {
        const ids = decode(args[args.indexOf("-vf") + 1], 60, 60);
        requests.push(ids);
        return 0;
      },
      async readFile() {
        return core.FS.readFile("frames.rgba");
      },
      async deleteFile() {
        return true;
      },
    } as unknown as Parameters<typeof renderNativeTransition>[0];
    const encode = vi
      .spyOn(encoding, "encodeNativeFrameProgram")
      .mockImplementation(async (_engine, program, canvas, options) => {
        for (let frame = 0; frame < program.frames; frame++)
          await options.loadInputs(frame, options.signal);
        return {
          ...canvas,
          filename: "wipe.mkv",
          frames: program.frames,
          fps: program.fps,
          duration: program.frames / program.fps,
        };
      });
    try {
      const shot = {
        ...clip,
        track: "video" as const,
        transitionHandle: false,
      };
      const rendered = await renderNativeTransition(
        engine,
        {
          key: "wipe",
          reference: {
            version: 1,
            id: "diagonal-wipe-down",
            duration: 0.544,
            frameRate: 24,
          },
          start: 2.1375,
          duration: 0.544,
          outgoing: {
            ...shot,
            assetId: "a",
            start: 2,
            duration: 0.4095,
            inPoint: 0.1195,
            outPoint: 0.529,
          },
          incoming: {
            ...shot,
            assetId: "b",
            start: 2.4095,
            duration: 0.4,
            inPoint: 0.529,
            outPoint: 0.929,
          },
        },
        {
          ...size,
          frameRate: 24,
          prefix: "wipe",
          signal: new AbortController().signal,
          assets: ["a", "b"].map(
            id => ({ id, kind: "video", status: "ready", duration: 1 }) as Asset
          ),
          filenames: new Map([
            ["a", "a.mp4"],
            ["b", "b.mp4"],
          ]),
          sourceMetadata: new Map(),
          colorLuts: new Map(),
        }
      );
      // Only project frames 52 through 64 fall inside the half-open effect.
      // Local frame 13 must reuse 12, since a new read would be past 0.801 s.
      expect(rendered.frames).toBe(14);
      expect(requests.map(batch => batch.length)).toEqual([12, 12, 1, 1]);
      expect(requests[0][0]).toBe(17);
      expect(requests[2]).toEqual([47]);
    } finally {
      encode.mockRestore();
    }
  });
});
