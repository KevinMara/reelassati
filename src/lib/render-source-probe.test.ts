import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { execFileSync } from "node:child_process";
import { createRequire } from "node:module";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve, sep } from "node:path";
import type { Asset, EditProject } from "@contracts/workspace";
import { buildRenderPlan } from "./render-plan";
import { probeRenderSource, terminalVideoPadding } from "./render-source-probe";

const header = (video = 1, audio = 1.12) => ({
  streams: [
    { codec_type: "video", start_time: "0", duration: String(video) },
    { codec_type: "audio", start_time: "0", duration: String(audio) },
  ],
  format: { duration: String(audio) },
});
const lastFrame = (start = 29 / 30) => ({
  frames: [
    {
      best_effort_timestamp_time: String(start),
      pkt_duration_time: String(1 / 30),
    },
  ],
});
function fakeEngine(reports: unknown[]) {
  let current: unknown;
  return {
    ffprobe: vi.fn(async () => {
      current = reports.shift();
      return -1;
    }),
    readFile: vi.fn(async () => JSON.stringify(current)),
    deleteFile: vi.fn(async () => true),
  };
}

describe("WebM timeline origin", () => {
  const picture = { codec_type: "video", codec_name: "vp9", time_base: "1/1000", start_time: "0" };
  const audio = {
    codec_type: "audio", codec_name: "opus", sample_rate: "48000",
    time_base: "1/1000", start_time: "-0.007000", extradata_size: 19,
  };
  const format = { format_name: "matroska,webm", start_time: "-0.007000" };
  const opusHead = (skip: string) => ({
    streams: [{ codec_name: "opus", extradata:
      "\n00000000: 4f70 7573 4865 6164 0102 " + skip + " 80bb 0000  OpusHead" }],
  });
  const webm = { streams: [picture, audio], format };

  it("preserves a 47 ms first picture on a 25 fps clock with confirmed Opus pre-skip", async () => {
    const video = { ...picture, start_time: "0.047000", start_pts: 47, r_frame_rate: "25/1", avg_frame_rate: "25/1" };
    const sound = { ...audio, start_pts: -7 };
    const probe = (v = {}, a = {}, extra = opusHead("3801")) =>
      probeRenderSource(fakeEngine([{ format, streams: [{ ...video, ...v }, { ...sound, ...a }] }, extra]), "source");
    expect((await probe()).webmOpusPreroll).toBe(true);
    for (const other of [
      { start_time: "0.046", start_pts: 46 }, { start_time: "0.048", start_pts: 48 },
      { start_pts: 40 }, { r_frame_rate: "24/1" }, { avg_frame_rate: "0/0" },
    ]) expect((await probe(other)).webmOpusPreroll).toBeUndefined();
    expect((await probe({}, { start_pts: -6 })).webmOpusPreroll).toBeUndefined();
    expect((await probe({}, {}, opusHead("0000"))).webmOpusPreroll).toBeUndefined();
  });

  it("preserves the first picture at 7 ms while undoing the demuxer's global shift", async () => {
    const shifted = { ...webm, streams: [{ ...picture, start_time: "0.007000" }, audio] };
    const metadata = await probeRenderSource(fakeEngine([shifted, opusHead("3801")]), "source");
    expect(metadata.webmOpusPreroll).toBe(true);
    for (const extra of [opusHead("0000"), opusHead("8002"), { streams: [] }]) {
      expect((await probeRenderSource(fakeEngine([shifted, extra]), "source")).webmOpusPreroll).toBeUndefined();
    }
  });

  it("aligns both streams before sampling without shifting the next input or its AAC trim", async () => {
    const engine = fakeEngine([webm, opusHead("3801")]);
    const metadata = await probeRenderSource(engine, "source");
    expect(metadata.webmOpusPreroll).toBe(true);
    expect(engine.deleteFile).toHaveBeenCalledTimes(2);
    const assets = ["webm", "mp4"].map(id => ({
      id, kind: "video", status: "ready", duration: 4,
    })) as Asset[];
    const project = {
      duration: 3, aspectRatio: "9:16", transcript: [],
      clips: ["webm", "mp4", "webm"].map((assetId, start) => ({
        id: "clip-" + start, assetId, start, duration: 1, inPoint: start, speed: 1, track: "video",
      })),
    } as unknown as EditProject;
    const plan = buildRenderPlan(project, assets, new Set(["webm", "mp4"]),
      { resolution: 720, frameRate: 25, format: "mp4" }, new Map([["webm", metadata]]));
    const args = plan.args.slice(0, plan.args.indexOf("-filter_complex"));
    expect(args.slice(args.indexOf("-itsoffset"))).toEqual([
      "-itsoffset", "-0.007", "-i", "input-0",
      "-flags2:a", "+skip_manual", "-i", "input-1",
      "-itsoffset", "-0.007", "-i", "input-0",
    ]);
    const graph = plan.args[plan.args.indexOf("-filter_complex") + 1];
    expect(graph).toContain("fps=25:start_time=0:round=up");
    expect(graph).toContain("PTS-(24000000)");
    expect(graph).toContain("atrim=start=2:end=3");
  });

  it.each([
    ["no pre-skip", opusHead("0000")],
    ["different delay", opusHead("8002")],
    ["missing header", { streams: [] }],
  ])("retains a negative timestamp with %s", async (_, extra) => {
    const metadata = await probeRenderSource(fakeEngine([webm, extra]), "source");
    expect(metadata.webmOpusPreroll).toBeUndefined();
  });

  it.each([
    ["positive video offset", { ...webm, streams: [{ ...picture, start_time: "0.042" }, audio] }],
    ["unrelated rounding", { ...webm, streams: [{ ...picture, start_time: "0.008" }, audio] }],
    ["positive audio offset", { ...webm, streams: [picture, { ...audio, start_time: "0.1" }] }],
    ["another codec", { ...webm, streams: [picture, { ...audio, codec_name: "aac" }] }],
    ["already aligned", { ...webm, format: { ...format, start_time: "0" } }],
    ["missing origin", { streams: [picture, audio] }],
    ["extra tracks", { ...webm, streams: [picture, audio, audio] }],
    ["other container", { ...webm, format: { ...format, format_name: "mov,mp4" } }],
    ["unknown video clock", { ...webm, streams: [{ ...picture, time_base: "N/A" }, audio] }],
  ])("keeps the existing clock for %s", async (_, first) => {
    const engine = fakeEngine([first]);
    const metadata = await probeRenderSource(engine, "source");
    expect(metadata.webmOpusPreroll).toBeUndefined();
    expect(engine.ffprobe).toHaveBeenCalledTimes(1);
  });
});

describe("verified short source-video tails", () => {
  it("uses opaque square-pixel geometry only when the stream has no rotation", async () => {
    const v = {
      codec_type: "video",
      width: 1920,
      height: 1080,
      pix_fmt: "yuv420p",
      sample_aspect_ratio: "1:1",
    };
    for (const [stream, eligible] of [
      [v, true],
      [{ ...v, tags: { alpha_mode: "1" } }, false],
      [{ ...v, sample_aspect_ratio: "4:3" }, false],
      [{ ...v, side_data_list: [{ rotation: -90 }] }, false],
    ] as const) {
      const result = await probeRenderSource(
        fakeEngine([{ streams: [stream] }]),
        "source"
      );
      expect(result.opaquePicture).toEqual(
        eligible ? { width: 1920, height: 1080 } : undefined
      );
    }
  });
  it("requires freshly decoded terminal frames and removes each fresh report", async () => {
    const engine = fakeEngine([header(), lastFrame()]);
    const metadata = await probeRenderSource(engine, "source");
    expect(metadata).toEqual({
      hasAudio: true,
      terminalVideo: {
        lastFrameStart: 29 / 30,
        videoEnd: 1,
        sourceEnd: 1.12,
      },
    });
    expect(engine.ffprobe).toHaveBeenCalledTimes(2);
    expect(engine.deleteFile).toHaveBeenCalledTimes(2);
    expect(engine.ffprobe.mock.calls[0]).not.toEqual(
      engine.ffprobe.mock.calls[1]
    );
    for (const speed of [0.25, 0.5, 1, 2, 4]) {
      const filter = terminalVideoPadding(
        { inPoint: 0.5, duration: 0.62 / speed, speed },
        metadata,
        30
      );
      expect(filter).toContain(`stop_duration=${(0.62 / speed).toFixed(6)}`);
      expect(filter).toContain(`trim=duration=${(0.62 / speed).toFixed(6)}`);
    }
    for (const clip of [
      { inPoint: 0, duration: 1 },
      { inPoint: 0, duration: 1.3 },
      { inPoint: 0.99, duration: 0.13 },
      { inPoint: 1, duration: 0.12 },
      { inPoint: 29 / 30, duration: 1.12 - 29 / 30 },
    ])
      expect(terminalVideoPadding(clip, metadata, 30)).toBe("");
  });

  it.each([
    ["large mismatch", header(1, 1.5), lastFrame()],
    ["zero-frame source", header(), { frames: [] }],
    ["truncated decoded tail", header(), lastFrame(0.5)],
    [
      "missing measured frame duration",
      header(),
      { frames: [{ best_effort_timestamp_time: "0.966667" }] },
    ],
    [
      "unknown stream duration",
      { ...header(), streams: [{ codec_type: "video" }, header().streams[1]] },
      lastFrame(),
    ],
    [
      "shifted clock",
      {
        ...header(),
        streams: [
          { ...header().streams[0], start_time: "0.2" },
          header().streams[1],
        ],
      },
      lastFrame(),
    ],
    [
      "container-only extension",
      { ...header(), format: { duration: "1.2" } },
      lastFrame(),
    ],
  ])("does not hold a %s", async (_name, first, tail) => {
    const result = await probeRenderSource(fakeEngine([first, tail]), "source");
    expect(result.terminalVideo).toBeUndefined();
  });

  it("rejects failed or stale probes rather than trusting asset duration", async () => {
    await expect(
      probeRenderSource(fakeEngine([{ error: { code: -1 } }]), "source")
    ).rejects.toThrow();
    await expect(
      probeRenderSource(fakeEngine([undefined]), "source")
    ).rejects.toThrow();
    const engine = fakeEngine([header(), lastFrame()]);
    engine.ffprobe.mockResolvedValue(1);
    await expect(probeRenderSource(engine, "source")).rejects.toThrow();
  });
});

let nativeAvailable = false;
try {
  execFileSync("ffmpeg", ["-version"], { stdio: "ignore" });
  execFileSync("ffprobe", ["-version"], { stdio: "ignore" });
  nativeAvailable = true;
} catch {
  /* optional native integration check */
}

describe.skipIf(!nativeAvailable)(
  "actual source metadata and rendered terminal frames",
  () => {
    let dir: string;
    const nativeEngine = {
      async ffprobe(args: string[]) {
        execFileSync("ffprobe", args, { cwd: dir, timeout: 15000 });
        return 0;
      },
      async readFile(path: string) {
        return readFileSync(join(dir, path), "utf8");
      },
      async deleteFile(path: string) {
        rmSync(join(dir, path));
        return true;
      },
    };
    beforeAll(() => {
      dir = mkdtempSync(join(tmpdir(), "reelassati-source-tail-"));
      execFileSync(
        "ffmpeg",
        [
          "-v",
          "error",
          "-f",
          "lavfi",
          "-i",
          "color=red:s=64x64:r=30:d=1,drawbox=c=blue:t=fill:enable='gte(t,0.9)'",
          "-f",
          "lavfi",
          "-i",
          "sine=frequency=440:sample_rate=48000:duration=1.12",
          "-c:v",
          "libx264",
          "-c:a",
          "aac",
          "-pix_fmt",
          "yuv420p",
          "-f",
          "mp4",
          "input-0",
        ],
        { cwd: dir, timeout: 15000 }
      );
    }, 20000);
    afterAll(() => {
      // Only delete the checked, task-created temporary fixture directory.
      const absolute = resolve(dir);
      if (
        absolute.startsWith(resolve(tmpdir()) + sep) &&
        absolute.includes("reelassati-source-tail-")
      )
        rmSync(absolute, { recursive: true, force: true });
    });

    it("preserves the final blue frame and audio, respects speed/fades, and leaves gaps black", async () => {
      const metadata = await probeRenderSource(nativeEngine, "input-0");
      expect(metadata.terminalVideo?.sourceEnd).toBeCloseTo(1.12, 3);
      const asset = { id: "source", kind: "video", status: "ready" } as Asset;
      const project = {
        title: "Short terminal source mismatch",
        duration: 5,
        aspectRatio: "16:9",
        transcript: [],
        clips: [
          {
            id: "normal",
            assetId: "source",
            track: "video",
            start: 0.2,
            inPoint: 0,
            duration: 1.12,
            speed: 1,
          },
          {
            id: "fast",
            assetId: "source",
            track: "video",
            start: 1.5,
            inPoint: 0,
            duration: 0.56,
            speed: 2,
            fadeOut: 0.3,
          },
          {
            id: "slow",
            assetId: "source",
            track: "video",
            start: 2.4,
            inPoint: 0,
            duration: 2.24,
            speed: 0.5,
          },
        ],
      } as unknown as EditProject;
      const plan = buildRenderPlan(
        project,
        [asset],
        new Set([asset.id]),
        720,
        new Map([[asset.id, metadata]])
      );
      const filter = plan.args[plan.args.indexOf("-filter_complex") + 1];
      expect(filter).toContain("eof_action=pass:repeatlast=0");
      expect(filter).not.toContain("repeatlast=1");
      expect(plan.duration).toBe(5);
      execFileSync("ffmpeg", ["-v", "error", ...plan.args], {
        cwd: dir,
        timeout: 30000,
      });
      const pixel = (at: number) =>
        execFileSync(
          "ffmpeg",
          [
            "-v",
            "error",
            "-ss",
            String(at),
            "-i",
            "output.mp4",
            "-vf",
            "crop=2:2:640:360,format=rgb24",
            "-frames:v",
            "1",
            "-f",
            "rawvideo",
            "pipe:1",
          ],
          { cwd: dir, timeout: 10000 }
        );
      for (const at of [1.27, 4.55]) {
        const rgb = pixel(at);
        expect(rgb[2]).toBeGreaterThan(200);
        expect(rgb[0]).toBeLessThan(30);
      }
      const faded = pixel(2.0);
      expect(faded[2]).toBeGreaterThan(15);
      expect(faded[2]).toBeLessThan(130);
      for (const at of [0.1, 1.4, 2.2, 4.8])
        expect(Math.max(...pixel(at))).toBeLessThan(10);
      const pcm = execFileSync(
        "ffmpeg",
        [
          "-v",
          "error",
          "-ss",
          "1.22",
          "-t",
          "0.07",
          "-i",
          "output.mp4",
          "-map",
          "0:a:0",
          "-ac",
          "1",
          "-f",
          "f32le",
          "pipe:1",
        ],
        { cwd: dir, timeout: 10000 }
      );
      const view = new DataView(pcm.buffer, pcm.byteOffset, pcm.byteLength);
      let energy = 0;
      for (let i = 0; i < pcm.length; i += 4)
        energy += view.getFloat32(i, true) ** 2;
      expect(Math.sqrt(energy / (pcm.length / 4))).toBeGreaterThan(0.03);
      const output = JSON.parse(
        execFileSync(
          "ffprobe",
          ["-v", "error", "-show_format", "-of", "json", "output.mp4"],
          { cwd: dir, encoding: "utf8" }
        )
      );
      expect(Number(output.format.duration)).toBeCloseTo(5, 2);
    }, 45000);

    it("probes and pads with the exact shipped browser WASM core", async () => {
      vi.stubGlobal("self", { location: { href: "file:///ffmpeg-core.js" } });
      try {
        const require = createRequire(import.meta.url);
        const corePath = require.resolve("@ffmpeg/core");
        const createCore = require(corePath);
        const core = await createCore({
          wasmBinary: readFileSync(join(dirname(corePath), "ffmpeg-core.wasm")),
        });
        core.setLogger(() => {});
        core.FS.writeFile("input-0", readFileSync(join(dir, "input-0")));
        const engine = {
          async ffprobe(args: string[]) {
            core.ffprobe(...args);
            const code = core.ret;
            core.reset();
            return code;
          },
          async readFile(path: string) {
            return core.FS.readFile(path, { encoding: "utf8" });
          },
          async deleteFile(path: string) {
            core.FS.unlink(path);
            return true;
          },
        };
        const metadata = await probeRenderSource(engine, "input-0");
        expect(metadata.terminalVideo).toMatchObject({
          videoEnd: 1,
          sourceEnd: 1.12,
        });
        const pad = terminalVideoPadding(
          { inPoint: 0, duration: 1.12 },
          metadata,
          30
        );
        core.exec(
          "-v",
          "error",
          "-i",
          "input-0",
          "-vf",
          `fps=30,${pad}format=rgb24`,
          "-an",
          "-f",
          "rawvideo",
          "frames.rgb"
        );
        expect(core.ret).toBe(0);
        core.reset();
        const bytes = core.FS.readFile("frames.rgb") as Uint8Array;
        expect(bytes.length / (64 * 64 * 3)).toBe(34);
        expect(bytes.at(-1)).toBeGreaterThan(200);
        expect(bytes.at(-3)).toBeLessThan(30);
        // STARTPTS normalization removes the fractional input-frame offset.
        // Even at 0.25x, terminal coverage must reach the exact declared clip end.
        const slow = {
          inPoint: 0.01,
          duration: (1.12 - 0.01) / 0.25,
          speed: 0.25,
        };
        const slowPad = terminalVideoPadding(slow, metadata, 30);
        core.exec(
          "-v",
          "error",
          "-i",
          "input-0",
          "-vf",
          `trim=start=0.01:end=1.12,setpts=(PTS-STARTPTS)/0.25,fps=30,${slowPad}format=rgb24`,
          "-an",
          "-f",
          "rawvideo",
          "slow.rgb"
        );
        expect(core.ret).toBe(0);
        core.reset();
        const slowBytes = core.FS.readFile("slow.rgb") as Uint8Array;
        expect(slowBytes.length / (64 * 64 * 3)).toBe(
          Math.ceil(slow.duration * 30)
        );
        expect(slowBytes.at(-1)).toBeGreaterThan(200);
      } finally {
        vi.unstubAllGlobals();
      }
    }, 15000);
  }
);
