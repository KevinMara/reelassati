import { afterEach, expect, it, vi } from "vitest";
import { createRequire } from "node:module";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import type { FFmpeg } from "@ffmpeg/ffmpeg";
import type { Asset, EditProject, TimelineClip } from "@contracts/workspace";
import { prepareAv1Picture } from "./render-av1";
import {
  probeRenderSource,
  type RenderSourceMetadata,
} from "./render-source-probe";
import { buildRenderPlan } from "./render-plan";
import { visualLayerSourceFilter } from "./visual-layer-rendering";
import { av1ExportAdvice } from "./i18n/locales/ui-export-recovery";
import { INTERFACE_LANGUAGE_CODES } from "@contracts/interface-language";
import { loadUiLocale } from "./i18n/load-ui-locale";
import { uiLocales } from "./i18n/locales/ui";

vi.mock("@ffmpeg/ffmpeg", () => ({ FFFSType: { WORKERFS: "WORKERFS" } }));
afterEach(() => vi.unstubAllGlobals());

const video = {
  codec_type: "video",
  codec_name: "av1",
  profile: "Main",
  level: 9,
  width: 16,
  height: 16,
  coded_width: 16,
  coded_height: 16,
  start_time: "0",
  start_pts: 0,
  time_base: "1/1000",
  sample_aspect_ratio: "1:1",
  field_order: "progressive",
  color_space: "bt709",
  color_range: "tv",
  color_transfer: "bt709",
  color_primaries: "bt709",
  extradata_size: 20,
  tags: { DURATION: "00:00:00.484000000" },
};
const audio = {
  codec_type: "audio",
  codec_name: "opus",
  start_time: "-0.007",
  start_pts: -7,
  time_base: "1/1000",
  extradata_size: 19,
  sample_rate: "48000",
  tags: { DURATION: "00:00:00.541000000" },
};
const format = {
  format_name: "matroska,webm",
  size: "30000",
  start_time: "-0.007",
  duration: ".541",
};
const head = {
  streams: [
    {
      codec_name: "opus",
      extradata: "00000000: 4f70 7573 4865 6164 0101 3801 80bb",
    },
  ],
};
const timing = {
  packets: Array.from({ length: 27 }, (_, i) => ({
    pts: i ? 20 * i - 6 : -7,
    duration: 20,
    ...(i === 26
      ? { side_data_list: [{ skip_samples: 0, discard_padding: 957 }] }
      : {}),
  })),
};
const clip = {
  id: "c",
  assetId: "a",
  track: "video",
  start: 0,
  inPoint: 0,
  duration: 0.541,
  outPoint: 0.541,
} as TimelineClip;
const base: RenderSourceMetadata = {
  hasAudio: true,
  webmOpusPreroll: true,
  webmOpusClockThrough: 0.541,
  av1: {
    width: 16,
    height: 16,
    ticks: 1000,
    level: 9,
    videoEnd: 484,
    sourceEnd: 0.541,
    webm: true,
  },
};
const packets = Array.from({ length: 29 }, (_, i) => {
  const pts = Math.round((i * 1001) / 60);
  return { pts, dts: pts, duration: 16, size: "1", flags: i ? "__" : "K_" };
});

it("checks actual AV1 headers and the Opus clock without trusting a file extension", async () => {
  const probe = (picture = {}, sound = {}, container = {}, opus = head) => {
    const reports = [
      {
        streams: [
          { ...video, ...picture },
          { ...audio, ...sound },
        ],
        format: { ...format, ...container },
      },
      opus,
      timing,
    ];
    return probeRenderSource(
      {
        ffprobe: async () => -1,
        readFile: async () => JSON.stringify(reports.shift()),
        deleteFile: async () => true,
      },
      "input"
    );
  };
  expect(await probe()).toEqual(base);
  for (const invalid of [
    { pix_fmt: "yuv420p10le" },
    { color_transfer: "smpte2084" },
    { color_range: "pc" },
    { side_data_list: [{ rotation: 90 }] },
    { sample_aspect_ratio: "4:3" },
    { start_pts: 7 },
    { width: 3840, coded_width: 3840, height: 2160, coded_height: 2160 },
    { tags: { ...video.tags, alpha_mode: "1" } },
    { field_order: "tt" },
  ])
    expect((await probe(invalid)).av1).toBe(false);
  expect((await probe({}, {}, { size: 2 ** 29 })).av1).toBe(false);
  expect(
    (await probe({}, {}, {}, { streams: [] })).webmOpusPreroll
  ).toBeUndefined();
  expect(await probe({ codec_name: "vp9" })).not.toHaveProperty("av1");
  const mp4 = await probe(
    { time_base: "1/60000", duration_ts: 30030, nb_frames: "30" },
    { codec_name: "aac", start_time: "0", duration: ".541" },
    { format_name: "mov,mp4,m4a,3gp,3g2,mj2", start_time: "0" }
  );
  expect(mp4.av1).toMatchObject({
    ticks: 60000,
    count: 30,
    videoEnd: 30030,
    webm: false,
  });
});

// Simulate the platform decoder only. The real shipped encoder, concat demuxer,
// source filters and export frame clock below must preserve every sample.
function browser(bad = "") {
  const close = vi.fn(),
    closed = vi.fn();
  vi.stubGlobal(
    "EncodedVideoChunk",
    class {
      constructor(init: object) {
        Object.assign(this, init);
      }
    }
  );
  vi.stubGlobal(
    "VideoDecoder",
    class {
      static isConfigSupported = async () => ({
        supported: bad !== "unsupported",
      });
      configure() {}
      close = close;
      flush = async () => {};
      output: VideoDecoderInit["output"];
      constructor(init: VideoDecoderInit) {
        this.output = init.output;
      }
      decode(chunk: EncodedVideoChunk) {
        if (bad === "lost") return;
        this.output({
          timestamp: chunk.timestamp + Number(bad === "clock"),
          displayWidth: 16,
          displayHeight: 16,
          format: bad === "planes" ? "NV12" : "I420",
          visibleRect: { x: 0, y: 0, width: 16, height: 16 },
          colorSpace: {
            fullRange: false,
            matrix: "bt709",
            primaries: "bt709",
            transfer: "bt709",
          },
          allocationSize: () => 384,
          close: closed,
          copyTo: async (bytes: Uint8Array) => {
            bytes.fill(128);
            bytes.fill(chunk.timestamp >= 467000 ? 220 : 40, 0, 256);
            return [
              { offset: 0, stride: 16 },
              { offset: 256, stride: 8 },
              { offset: 320, stride: 8 },
            ];
          },
        } as unknown as VideoFrame);
      }
    }
  );
  return { close, closed };
}

it("keeps irregular packet times, the final picture and original sound across lossless parts", async () => {
  vi.stubGlobal("self", { location: { href: "file:///ffmpeg-core.js" } });
  const require = createRequire(import.meta.url),
    path = require.resolve("@ffmpeg/core");
  const core = await require(path)({
    wasmBinary: readFileSync(join(dirname(path), "ffmpeg-core.wasm")),
  });
  const { close, closed } = browser();
  const run = (method: string, args: string[]) => {
    core[method](...args);
    const result = core.ret;
    core.reset();
    return result;
  };
  const exec = vi.fn(async (args: string[]) =>
    args.at(-1) === "source.av1" ? 0 : run("exec", args)
  );
  const engine = {
    ffprobe: async (args: string[]) => {
      if (!args.includes("/sources/input-0")) return run("ffprobe", args);
      core.FS.writeFile(args.at(-1), JSON.stringify({ packets }));
      return -1;
    },
    readFile: async (path: string, encoding: string) =>
      path === "source.av1"
        ? new Uint8Array(packets.length)
        : core.FS.readFile(path, { encoding }),
    writeFile: async (path: string, data: Uint8Array) =>
      core.FS.writeFile(path, data),
    deleteFile: async (path: string) => core.FS.unlink(path),
    createDir: async (path: string) => core.FS.mkdir(path),
    mount: async (
      _: string,
      options: { blobs: { name: string; data: Blob }[] },
      dir: string
    ) => {
      for (const item of options.blobs)
        core.FS.writeFile(
          dir + "/" + item.name,
          new Uint8Array(await item.data.arrayBuffer())
        );
      return true;
    },
    exec,
  } as unknown as FFmpeg;
  const metadata = await prepareAv1Picture(
    engine,
    0,
    base,
    new AbortController().signal,
    { bytes: 0, pixels: 0 },
    () => {}
  );
  expect(close).toHaveBeenCalledOnce();
  expect(closed).toHaveBeenCalledTimes(29);
  expect(exec.mock.calls.flat(2)).not.toContain("-copyts");
  expect(exec.mock.calls.flat(2)).not.toContain("-vsync");
  expect(metadata.terminalVideo).toEqual({
    lastFrameStart: 0.467,
    videoEnd: 0.484,
    sourceEnd: 0.541,
  });
  const file = metadata.av1Picture!;
  for (const frameRate of [24, 25, 30, 50, 60]) {
    const graph = visualLayerSourceFilter(
      clip,
      { width: 16, height: 16, frameRate },
      { scope: 0, metadata, still: false }
    );
    expect(
      run("exec", [
        "-y",
        "-v",
        "error",
        "-i",
        file,
        "-vf",
        graph + ",format=gray",
        "-fps_mode",
        "passthrough",
        "-f",
        "rawvideo",
        "frames.gray",
      ])
    ).toBe(0);
    const raw = core.FS.readFile("frames.gray");
    expect(raw.length).toBe(Math.ceil(0.541 * frameRate) * 256);
    for (let i = 0; i < raw.length / 256; i++)
      expect(raw[256 * i] > 170, `${frameRate} fps, frame ${i}`).toBe(
        i / frameRate >= 0.467
      );
  }
  const clips = [
    clip,
    { ...clip, id: "later", start: 0.541, inPoint: 0.1, duration: 0.25 },
  ];
  const project = {
    clips,
    duration: 0.791,
    aspectRatio: "9:16",
    transcript: [],
  } as unknown as EditProject;
  const asset = { id: "a", kind: "video", status: "ready" } as Asset;
  const { args, aacTrial } = buildRenderPlan(
    project,
    [asset],
    new Set(["a"]),
    720,
    new Map([["a", metadata]])
  );
  expect(args.filter(a => a === file)).toHaveLength(2);
  expect(aacTrial?.encode).not.toContain(file);
  expect(aacTrial?.encode.filter(a => a === "-0.007")).toHaveLength(2);
  expect(aacTrial?.reuse).toContain("4:a:0");
  const filters = args[args.indexOf("-filter_complex") + 1];
  expect(filters).toContain("[0:a]asettb=1/48000");
  expect(filters).toContain("[2:v]tpad=");
  expect(filters).toContain("[3:v]settb=");
  expect(filters).not.toContain("[0:v]");
});

it("rejects unsupported, misplaced, incomplete and oversized input before launching the edit", async () => {
  const run = (
    m: RenderSourceMetadata,
    signal = new AbortController().signal,
    pixels = 0
  ) =>
    prepareAv1Picture(
      {
        exec: async () => 0,
        ffprobe: async () => -1,
        readFile: async (path: string) =>
          path === "source.av1"
            ? new Uint8Array(packets.length)
            : JSON.stringify({ packets }),
        deleteFile: async () => true,
      } as unknown as FFmpeg,
      0,
      m,
      signal,
      { bytes: 0, pixels },
      () => {}
    );
  vi.stubGlobal("VideoDecoder", undefined);
  await expect(run(base)).rejects.toThrow(av1ExportAdvice);
  for (const bad of ["unsupported", "clock", "planes"]) {
    const { close, closed } = browser(bad);
    await expect(run(base)).rejects.toThrow(av1ExportAdvice);
    if (bad !== "unsupported") {
      expect(close).toHaveBeenCalledOnce();
      expect(closed).toHaveBeenCalledTimes(8);
    }
  }
  const { close } = browser();
  await expect(run({ ...base, av1: false })).rejects.toThrow(av1ExportAdvice);
  await expect(run({ ...base, webmOpusClockThrough: 0.4 })).rejects.toThrow(
    av1ExportAdvice
  );
  await expect(run(base, undefined, 2_000_000_000)).rejects.toThrow(
    av1ExportAdvice
  );
  await expect(run(base, AbortSignal.abort())).rejects.toMatchObject({
    name: "AbortError",
  });
  expect(close).not.toHaveBeenCalled();
});

it("rejects a stalled decoder, a duplicated source time and a shifted part boundary", async () => {
  const run = (rows = packets) => {
    let count = 0;
    const shifted = packets.map((p, i) => ({
      ...p,
      pts: p.pts + Number(i === 24),
    }));
    const mount = vi.fn(async () => true);
    const engine = {
      exec: async () => 0,
      ffprobe: async () => -1,
      readFile: async (path: string) => {
        if (path === "source.av1") return new Uint8Array(rows.length);
        if (path === "part.mp4") return new Uint8Array(10);
        return JSON.stringify(
          !count++
            ? { packets: rows }
            : {
                streams: [{ ...video, codec_name: "h264", pix_fmt: "yuv420p" }],
                packets: shifted,
              }
        );
      },
      writeFile: async () => true,
      mount,
      createDir: async () => true,
      deleteFile: async () => true,
    } as unknown as FFmpeg;
    return {
      mount,
      result: prepareAv1Picture(
        engine,
        0,
        base,
        new AbortController().signal,
        { pixels: 0, bytes: 0 },
        () => {}
      ),
    };
  };
  browser();
  const invalid = run([
    ...packets.slice(0, 5),
    packets[4],
    ...packets.slice(6),
  ]);
  await expect(invalid.result).rejects.toThrow(av1ExportAdvice);
  expect(invalid.mount).not.toHaveBeenCalled();
  const wrongJoin = run();
  await expect(wrongJoin.result).rejects.toThrow(av1ExportAdvice);
  expect(wrongJoin.mount).toHaveBeenCalledOnce();
  const { close } = browser("lost");
  vi.useFakeTimers();
  try {
    const stalled = run();
    const failure = expect(stalled.result).rejects.toThrow(av1ExportAdvice);
    await vi.advanceTimersByTimeAsync(10001);
    await failure;
    expect(close).toHaveBeenCalledOnce();
    expect(stalled.mount).not.toHaveBeenCalled();
  } finally {
    vi.useRealTimers();
  }
});

it("keeps conversion guidance in the lazy and static language catalogs", async () => {
  for (const code of INTERFACE_LANGUAGE_CODES) {
    if (code === "en") continue;
    const translated = (await loadUiLocale(code))[av1ExportAdvice];
    expect(translated).toBe(uiLocales[code][av1ExportAdvice]);
    expect(translated).toContain("H.264");
    expect(translated).not.toBe(av1ExportAdvice);
  }
});
