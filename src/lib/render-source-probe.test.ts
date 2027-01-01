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
    ffprobe: vi.fn<(args: string[]) => Promise<number>>(async () => {
      current = reports.shift();
      return -1;
    }),
    readFile: vi.fn(async () => JSON.stringify(current)),
    deleteFile: vi.fn(async () => true),
  };
}

describe("WebM with a Vorbis lead packet", () => {
  const picture = {
    codec_type: "video", codec_name: "vp8", width: 640, height: 480,
    pix_fmt: "yuv420p", time_base: "1/1000", start_time: "0", start_pts: 0,
  };
  const audio = {
    codec_type: "audio", codec_name: "vorbis", sample_rate: "44100",
    time_base: "1/1000", start_time: "-0.002", start_pts: -2,
  };
  const format = { format_name: "matroska,webm", start_time: "-0.002" };
  const webm = { streams: [picture, audio], format };
  const lead = { type: "packet", pts: -2, duration: 2, flags: "K_" };
  const next = { type: "packet", pts: 0, duration: 13, flags: "K_" };
  const frame = { type: "frame", pts: 0, nb_samples: 576 };

  it("uses the empty packet as preroll once per cut, before sampling audio and video", async () => {
    const engine = fakeEngine([webm, { packets_and_frames: [lead, next, frame] }]);
    const metadata = await probeRenderSource(engine, "source");
    expect(metadata.webmVorbisPreroll).toBe(true);
    expect(metadata.webmOpusPreroll).toBeUndefined();
    expect(engine.ffprobe.mock.calls[1][0]).toEqual(expect.arrayContaining([
      "-select_streams", "a:0", "-read_intervals", "%+#2",
    ]));
    expect(engine.deleteFile).toHaveBeenCalledTimes(2);
    const assets = ["webm", "mp4"].map(id => ({
      id, kind: "video", status: "ready", duration: 4,
    })) as Asset[];
    const project = {
      duration: 3, aspectRatio: "16:9", transcript: [],
      clips: ["webm", "mp4", "webm"].map((assetId, start) => ({
        id: "clip-" + start, assetId, start, duration: 1, inPoint: start, speed: 1, track: "video",
      })),
    } as unknown as EditProject;
    const plan = buildRenderPlan(project, assets, new Set(["webm", "mp4"]),
      { resolution: 720, frameRate: 24, format: "mp4" }, new Map([["webm", metadata]]));
    const args = plan.args.slice(0, plan.args.indexOf("-filter_complex"));
    expect(args.slice(args.indexOf("-flags2:a"))).toEqual([
      "-flags2:a", "+skip_manual", "-itsoffset", "-0.002", "-i", "input-0",
      "-flags2:a", "+skip_manual", "-i", "input-1",
      "-flags2:a", "+skip_manual", "-itsoffset", "-0.002", "-i", "input-0",
    ]);
    const graph = plan.args[plan.args.indexOf("-filter_complex") + 1];
    expect(graph).toContain("fps=24:start_time=0:round=up");
    expect(graph).toContain("atrim=start=2:end=3");
    expect(graph).toContain("PTS-(24000000)");
  });

  it("leaves positive, unknown and conflicting stream origins alone", async () => {
    for (const header of [
      { ...webm, streams: [picture, audio, audio] },
      { ...webm, format: { ...format, start_time: "0" } },
      { ...webm, format: { ...format, format_name: "mov,mp4" } },
      ...[
        { start_pts: 3, start_time: "0.003" }, { start_time: "0.002" },
        { codec_name: "vp9" }, { time_base: "1/48000" }, { tags: { alpha_mode: "1" } },
      ].map(v => ({ ...webm, streams: [{ ...picture, ...v }, audio] })),
      ...[
        { start_pts: -1 }, { start_time: "0" }, { sample_rate: "48000" },
        { codec_name: "opus" }, { time_base: "1/44100" },
      ].map(a => ({ ...webm, streams: [picture, { ...audio, ...a }] })),
    ]) {
      const engine = fakeEngine([header]);
      expect((await probeRenderSource(engine, "source")).webmVorbisPreroll).toBeUndefined();
      expect(engine.ffprobe).toHaveBeenCalledTimes(1);
    }
  });

  it("requires decoded proof and keeps any real negative audio, delay or padding untouched", async () => {
    for (const rows of [
      [], [lead, next], [lead, frame, next], [lead, frame, next, frame],
      [{ ...lead, pts: -1 }, next, frame], [lead, { ...next, pts: 1 }, frame],
      [lead, next, { ...frame, pts: -2 }], [lead, next, { ...frame, pts: 2 }],
      [lead, next, { ...frame, nb_samples: 0 }], [{ ...lead, flags: "KD" }, next, frame],
      [lead, { ...next, side_data_list: [{ skip_samples: 50 }] }, frame],
    ]) {
      const engine = fakeEngine([webm, { packets_and_frames: rows }]);
      expect((await probeRenderSource(engine, "source")).webmVorbisPreroll).toBeUndefined();
    }
    const failed = fakeEngine([webm, { error: "truncated" }]);
    expect((await probeRenderSource(failed, "source")).webmVorbisPreroll).toBeUndefined();
    expect(failed.deleteFile).toHaveBeenCalledTimes(2);
  });
});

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

  const sized = { ...webm, format: { ...format, duration: "2.008", size: "32000" } };
  const packets = (step = 20) => Array.from({ length: 10 }, (_, i) =>
    ({ pts: i === 0 ? -7 : step * i - 6, duration: step }));

  it.each([10, 20, 40, 60])("checks the entire %i ms packet clock for a zero start", async step => {
    const engine = fakeEngine([sized, opusHead("3801"), { packets: packets(step) }]);
    const metadata = await probeRenderSource(engine, "source", undefined, true);
    expect(metadata.webmOpusClockThrough).toBeCloseTo((step * 10 - 6.5) / 1000, 7);
    expect(engine.ffprobe.mock.calls[2][0]).toEqual(expect.arrayContaining([
      "-select_streams", "a:0", "packet=pts,duration:packet_side_data=discard_padding,skip_samples",
      "-read_intervals", "%+#16384",
    ]));
    expect(engine.ffprobe.mock.calls[2][0]).not.toContain("-show_data");
    expect(engine.deleteFile).toHaveBeenCalledTimes(3);
  });

  it("allows measured gaps and overlaps but never guesses rounding from an initial quartet", async () => {
    const check = (rows: unknown[]) => probeRenderSource(
      fakeEngine([sized, opusHead("3801"), { packets: rows }]), "source", undefined, true
    );
    const shift = (at: number, by: number) =>
      packets().map((p, i) => ({ ...p, pts: p.pts + (i >= at ? by : 0) }));
    expect((await check(shift(5, 80))).webmOpusClockThrough).toBe(0.2735);
    expect((await check(shift(7, -11))).webmOpusClockThrough).toBe(0.1825);
    for (const rows of [
      [], packets().slice(0, 2), shift(1, -1), shift(5, -1), shift(9, 1),
      shift(6, -20), shift(7, 1200), shift(8, 0.5), shift(4, NaN),
      [...packets(), { pts: 194, duration: 10 }],
      [...packets(), { pts: 194, duration: 20, side_data_list: [{ skip_samples: 312 }] }],
      Array(16384).fill({ pts: 0, duration: 20 }),
    ]) expect((await check(rows)).webmOpusClockThrough).toBeUndefined();
  });

  it("only requests an extra packet report on bounded, verified, zero-start media", async () => {
    for (const [source, skip, requested, calls] of [
      [sized, "3801", false, 2], [sized, "0000", true, 2], [webm, "3801", true, 2],
      [{ ...sized, format: { ...sized.format, size: "67108865" } }, "3801", true, 2],
      [sized, "3801", true, 3],
    ] as const) {
      const engine = fakeEngine([source, opusHead(skip), { error: { code: -1 } }]);
      const metadata = await probeRenderSource(engine, "source", undefined, requested);
      expect(metadata.webmOpusClockThrough).toBeUndefined();
      expect(metadata.webmOpusPreroll).toBe(skip === "3801" ? true : undefined);
      expect(engine.ffprobe).toHaveBeenCalledTimes(calls);
      expect(engine.deleteFile).toHaveBeenCalledTimes(calls);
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

describe("short WebM picture deficit on the export clock", () => {
  const format = { format_name: "matroska,webm", duration: "1.128", start_time: "-0.007", size: "32000" };
  const video = {
    codec_type: "video", codec_name: "vp9", time_base: "1/1000", start_time: "0", start_pts: 0,
    width: 320, height: 180, pix_fmt: "yuv420p", tags: { DURATION: "00:00:01.000000000" },
  };
  const sound = {
    codec_type: "audio", codec_name: "opus", time_base: "1/1000", start_time: "-0.007", start_pts: -7,
    sample_rate: "48000", extradata_size: 19, tags: { DURATION: "00:00:01.128000000" },
  };
  const head = { streams: [{ codec_name: "opus", extradata: "00000000: 4f70 7573 4865 6164 0102 3801 80bb" }] };
  const finalPicture = { codec_type: "video", pts: 960, duration: 40, flags: "K_" };
  const prior = { codec_type: "audio", pts: 1094, duration: 20, flags: "K_" };
  const finalSound = { ...prior, pts: 1114, side_data_list: [{ skip_samples: 0, discard_padding: 648 }] };
  const packets = { packets: [finalPicture, prior, finalSound] };
  const image = { media_type: "video", best_effort_timestamp_time: "0.960", pkt_duration_time: "0.040" };
  const audio = { media_type: "audio", best_effort_timestamp_time: "1.114", pkt_duration_time: "0.007", nb_samples: 312 };
  const decoded = { frames: [image, audio] };
  const clip = { inPoint: 0.4, duration: 0.728, start: 0, speed: 1 };
  const inspect = (v = {}, a = {}, f = {}, p: unknown = packets, d: unknown = decoded, c = clip) => {
    const engine = fakeEngine([{ streams: [{ ...video, ...v }, { ...sound, ...a }], format: { ...format, ...f } }, head, p, d]);
    const result = probeRenderSource(engine, "source", undefined, false, { clips: [c], frameRate: 30 });
    return { engine, result };
  };

  it("uses the last decoded picture only after the video and Opus clocks agree", async () => {
    const { engine, result } = inspect();
    const meta = await result;
    expect(meta.webmOpusPreroll).toBe(true);
    expect(meta.terminalVideo).toEqual({ lastFrameStart: .96, videoEnd: 1, sourceEnd: 1.128 });
    expect(terminalVideoPadding(clip, meta, 30)).toContain("stop_mode=clone");
    expect(terminalVideoPadding({ ...clip, duration: .7282 }, meta, 30)).toBe("");
    expect(terminalVideoPadding({ ...clip, duration: .6 }, meta, 30)).toBe("");
    expect(engine.ffprobe).toHaveBeenCalledTimes(4);
    expect(engine.deleteFile).toHaveBeenCalledTimes(4);
    expect(engine.ffprobe.mock.calls[3][0]).not.toContain("-show_frames");
    for (const frameRate of [24, 25, 30, 50, 60]) {
      const confirmed = await probeRenderSource(
        fakeEngine([{ streams: [video, sound], format }, head, packets, decoded]),
        "source", undefined, false, { clips: [clip], frameRate }
      );
      expect(confirmed.terminalVideo).toEqual(meta.terminalVideo);
    }
    const zeroBased = await inspect({ start_time: ".007", start_pts: 7 },
      { start_time: "0", start_pts: 0 }, { start_time: "0" }).result;
    expect(zeroBased.webmOpusPreroll).toBeUndefined();
    expect(zeroBased.terminalVideo).toEqual(meta.terminalVideo);
  });

  it("verifies fractional VP8 packet durations against the whole decoded end group", async () => {
    const vp8 = { codec_name: "vp8", r_frame_rate: "60/1", avg_frame_rate: "60/1" };
    const pictures = [950, 967, 983].map((pts, i) =>
      ({ ...finalPicture, pts, duration: 16, flags: i === 0 ? "K_" : "__" }));
    const proof = { packets: [...pictures, prior, finalSound] };
    const last = { ...image, best_effort_timestamp_time: ".983", pkt_duration_time: ".016" };
    const frames = { frames: [last, audio] };
    const meta = await inspect(vp8, {}, {}, proof, frames).result;
    expect(meta.webmOpusPreroll).toBe(true);
    expect(meta.terminalVideo).toEqual({ lastFrameStart: .983, videoEnd: 1, sourceEnd: 1.128 });
    expect(terminalVideoPadding(clip, meta, 60)).toContain("stop_mode=clone");
    expect(terminalVideoPadding({ ...clip, duration: .6 }, meta, 60)).toBe("");
    const native = await inspect(vp8, { start_pts: 0, start_time: "0" },
      { start_time: "0" }, proof, frames).result;
    expect(native.terminalVideo).toEqual(meta.terminalVideo);
    expect(native.webmOpusPreroll).toBeUndefined();

    for (const mismatch of [
      inspect({ ...vp8, codec_name: "vp9" }, {}, {}, proof, frames),
      inspect({ ...vp8, avg_frame_rate: "24/1" }, {}, {}, proof, frames),
      inspect({ ...vp8, r_frame_rate: "0/0", avg_frame_rate: "0/0" }, {}, {}, proof, frames),
      inspect({ ...vp8, tags: { DURATION: "00:00:01.001000000" } }, {}, {}, proof, frames),
      inspect(vp8, {}, {}, { packets: proof.packets.slice(1) }, frames),
      inspect(vp8, {}, {}, { packets: [pictures[0], { ...pictures[1], pts: 969 },
        pictures[2], prior, finalSound] }, frames),
      inspect(vp8, {}, {}, proof, { frames: [{ ...last, pkt_duration_time: ".017" }, audio] }),
      inspect(vp8, {}, {}, proof, { frames: [last, { ...audio, nb_samples: 311 }] }),
    ]) expect((await mismatch.result).terminalVideo).toBeUndefined();
  });

  it("keeps positive and ambiguous VP8 origins out of Opus time compensation", async () => {
    const vp8 = { ...video, codec_name: "vp8" };
    for (const [v, a, info] of [
      [vp8, { ...sound, start_pts: 48, start_time: ".048" }, head],
      [{ ...vp8, start_pts: 8, start_time: ".008" }, sound, head],
      [{ ...vp8, start_pts: 7 }, sound, head],
      [{ ...vp8, tags: { alpha_mode: "1" } }, sound, head],
      [vp8, sound, { streams: [] }],
    ]) {
      const current = await probeRenderSource(fakeEngine([{ streams: [v, a], format }, info]), "source");
      expect(current.webmOpusPreroll).toBeUndefined();
    }
  });

  it("avoids tail seeks for interior cuts, shifted ticks, missing tags and incompatible clocks", async () => {
    for (const proof of [
      inspect({}, {}, {}, packets, decoded, { ...clip, duration: .6 }),
      inspect({}, {}, {}, packets, decoded, { ...clip, duration: .615, start: .008 }),
      inspect({}, {}, {}, packets, decoded, { ...clip, duration: .729 }),
      inspect({ start_time: ".035", start_pts: 35 }), inspect({ tags: {} }),
      inspect({ tags: { DURATION: "00:00:00.800000000" } }),
      inspect({ tags: { DURATION: "00:00:01.000000000 extra" } }),
      inspect({ tags: { ...video.tags, alpha_mode: "1" } }), inspect({ duration: "0.5" }),
      inspect({}, { start_pts: -6 }), inspect({}, {}, { size: "999999999" }),
      inspect({}, {}, { duration: "1.13" }), inspect({}, { tags: { DURATION: "00:00:01.125000000" } }),
    ]) {
      expect((await proof.result).terminalVideo).toBeUndefined();
      expect(proof.engine.ffprobe.mock.calls.some(([args]) => args.includes("-read_intervals"))).toBe(false);
    }
  });

  it("checks a full HD keyframe group and declines a seek beyond the bounded pixel work", async () => {
    const fullHD = { width: 1920, height: 1080 };
    const withGroup = (count: number) => ({
      packets: [...Array.from({ length: count }, (_, i) => ({
        ...finalPicture, pts: 960 - (count - i - 1) * 10, duration: i === count - 1 ? 40 : 10,
        flags: i ? "__" : "K_",
      })), prior, finalSound],
    });
    for (const count of [44, 64]) {
      const { engine, result } = inspect(fullHD, {}, {}, withGroup(count));
      expect((await result).terminalVideo).toEqual({ lastFrameStart: .96, videoEnd: 1, sourceEnd: 1.128 });
      expect(engine.ffprobe).toHaveBeenCalledTimes(4);
    }
    const refused = inspect(fullHD, {}, {}, withGroup(65));
    expect((await refused.result).terminalVideo).toBeUndefined();
    expect(refused.engine.ffprobe).toHaveBeenCalledTimes(3);
    const wrong = { frames: [image, { ...audio, nb_samples: 92 }] };
    expect((await inspect(fullHD, {}, {}, withGroup(44), wrong).result).terminalVideo).toBeUndefined();
  });

  it("rejects incomplete or oversized packet evidence before decoding", async () => {
    for (const p of [
      [], [finalPicture, prior], [{ ...finalPicture, pts: 945 }, prior, finalSound],
      [finalPicture, prior, { ...finalSound, side_data_list: [] }],
      [finalPicture, prior, { ...finalSound, pts: 1104 }],
      [finalPicture, prior, { ...finalSound, side_data_list: [{ skip_samples: 0, discard_padding: 90 }] }],
      [...Array(1022).fill(finalPicture), prior, finalSound],
    ]) {
      const { result, engine } = inspect({}, {}, {}, { packets: p });
      expect((await result).terminalVideo).toBeUndefined();
      expect(engine.ffprobe).toHaveBeenCalledTimes(3);
    }
  });

  it("requires the actual terminal frame and the decoded final sound on both clocks", async () => {
    for (const frames of [
      [], [image], [audio], [{ ...image, best_effort_timestamp_time: ".75" }, audio],
      [{ ...image, pkt_duration_time: ".06" }, audio],
      [image, { ...audio, nb_samples: 120 }], [image, { ...audio, best_effort_timestamp_time: "1.094" }],
    ]) expect((await inspect({}, {}, {}, packets, { frames }).result).terminalVideo).toBeUndefined();
    expect((await inspect({}, {}, {}, packets, { error: "corrupt" }).result).terminalVideo).toBeUndefined();
  });
});

let nativeAvailable = false;
let webmAvailable = false;
let vp8Available = false;
try {
  execFileSync("ffmpeg", ["-version"], { stdio: "ignore" });
  execFileSync("ffprobe", ["-version"], { stdio: "ignore" });
  nativeAvailable = true;
  const encoders = execFileSync("ffmpeg", ["-hide_banner", "-encoders"], { encoding: "utf8" });
  webmAvailable = encoders.includes("libvpx-vp9") && encoders.includes("libopus");
  vp8Available = /\blibvpx\s/.test(encoders);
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

    async function wasmSource(filename: string) {
      const require = createRequire(import.meta.url);
      const corePath = require.resolve("@ffmpeg/core");
      const createCore = require(corePath);
      const core = await createCore({
        wasmBinary: readFileSync(join(dirname(corePath), "ffmpeg-core.wasm")),
      });
      core.setLogger(() => {});
      core.FS.writeFile("input-0", readFileSync(join(dir, filename)));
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
      return { core, engine };
    }

    it.skipIf(!webmAvailable).each([
      ["blue", "libvpx-vp9"], ["black", "libvpx-vp9"],
      ...(vp8Available ? [["blue", "libvpx"], ["black", "libvpx"]] : []),
    ])(
      "holds the decoded %s terminal picture from %s without affecting the next WASM probe",
      async (color, encoder) => {
        const name = "short-picture-" + color + "-" + encoder + ".webm";
        execFileSync("ffmpeg", [
          "-v", "error", "-f", "lavfi", "-i",
          "color=red:s=64x64:r=25:d=1,drawbox=c=" + color + ":t=fill:enable='gte(t,0.87)'",
          "-f", "lavfi", "-i", "sine=frequency=440:sample_rate=48000:duration=1.12",
          "-c:v", encoder, "-threads", "2", "-c:a", "libopus", "-pix_fmt", "yuv420p", name,
        ], { cwd: dir, timeout: 15000 });
        const duration = Number(execFileSync("ffprobe", [
          "-v", "error", "-show_entries", "format=duration", "-of", "csv=p=0", name,
        ], { cwd: dir, encoding: "utf8" }));
        const clip = { inPoint: 0, duration, start: 0 };
        const request = { clips: [clip], frameRate: 30 };
        vi.stubGlobal("self", { location: { href: "file:///ffmpeg-core.js" } });
        try {
          const { core, engine } = await wasmSource(name);
          const native = await probeRenderSource(nativeEngine, name, undefined, true, request);
          const metadata = await probeRenderSource(engine, "input-0", undefined, true, request);
          expect(metadata.terminalVideo?.sourceEnd).toBe(duration);
          expect(metadata.terminalVideo).toEqual(native.terminalVideo);
          expect(metadata.webmOpusPreroll).toBe(true);
          const pad = terminalVideoPadding(clip, metadata, 30);
          expect(pad).toContain("stop_mode=clone");
          core.exec(
            "-v", "error", "-itsoffset", "-0.007", "-i", "input-0",
            "-vf", "fps=30:round=up:eof_action=pass," + pad + "format=rgb24",
            "-an", "-f", "rawvideo", "frames.rgb"
          );
          expect(core.ret).toBe(0);
          core.reset();
          const bytes = core.FS.readFile("frames.rgb") as Uint8Array;
          expect(bytes.length).toBe(Math.ceil(duration * 30) * 64 * 64 * 3);
          expect(bytes.at(-3)).toBeLessThan(30);
          expect(Number(bytes.at(-1)) > 200).toBe(color === "blue");
          await engine.ffprobe(["-v", "error", "-show_streams", "-of", "json", "input-0", "-o", "meta.json"]);
          const next = JSON.parse(await engine.readFile("meta.json"));
          expect(next.streams).toHaveLength(2);
          expect(next.frames).toBeUndefined();
          expect(next.packets).toBeUndefined();
        } finally {
          vi.unstubAllGlobals();
        }
      }, 20000
    );

    it.skipIf(!webmAvailable).each([0, 80])(
      "keeps every sample up to a zero-start cut with a %i ms Opus gap",
      async gap => {
        // Encode a chirp locally. Decode both the reference and the production
        // filter graph with the bundled core, which rounds the second PTS up.
        execFileSync("ffmpeg", [
          "-v", "error", "-f", "lavfi", "-i", "color=s=64x64:r=25:d=2.2",
          "-f", "lavfi", "-i", "aevalsrc=0.2*sin(2*PI*(173*t+83*t*t)):s=48000:d=2.2",
          "-af", `asetnsamples=n=960,asetpts='PTS+if(gte(N,48000),${gap / 1000}/TB,0)'`,
          "-ac", "2", "-c:a", "libopus", "-c:v", "libvpx-vp9", "-y", "chirp.webm",
        ], { cwd: dir, timeout: 10000 });
        vi.stubGlobal("self", { location: { href: "file:///ffmpeg-core.js" } });
        try {
          const { core, engine } = await wasmSource("chirp.webm");
          const metadata = await probeRenderSource(engine, "input-0", undefined, true);
          expect(metadata.webmOpusClockThrough).toBeGreaterThan(2.2 + gap / 1000);
          const asset = { id: "s", kind: "video", status: "ready" } as Asset;
          const project = {
            duration: 2, aspectRatio: "9:16", transcript: [],
            clips: [{ id: "c", assetId: "s", track: "video", start: 0, inPoint: 0, duration: 2 }],
          } as unknown as EditProject;
          const plan = buildRenderPlan(project, [asset], new Set(["s"]), 720, new Map([["s", metadata]]));
          const index = plan.args.indexOf("-filter_complex");
          const graph = plan.args[index + 1].split(";")
            .filter(f => /\[(?:silence|a\d+|audio)\]$/.test(f)).join(";");
          const decode = (file: string, ...args: string[]) => {
            core.exec("-v", "error", ...args, "-f", "f32le", file);
            expect(core.ret).toBe(0);
            core.reset();
            return Buffer.from(core.FS.readFile(file));
          };
          const raw = decode("raw.pcm", "-i", "input-0", "-map", "0:a");
          const mix = decode("mix.pcm", ...plan.args.slice(0, index), "-filter_complex", graph, "-map", "[audio]");
          // The 51st full packet ends at 1.0135 s after 312 pre-skip samples.
          const cut = (51 * 960 - 312) * 8;
          const expected = Buffer.concat([
            raw.subarray(0, cut), Buffer.alloc(gap * 48 * 8), raw.subarray(cut),
          ]).subarray(0, 96000 * 8);
          expect(mix.equals(expected)).toBe(true);
        } finally {
          vi.unstubAllGlobals();
        }
      }, 20000
    );

    it("probes and pads with the exact shipped browser WASM core", async () => {
      vi.stubGlobal("self", { location: { href: "file:///ffmpeg-core.js" } });
      try {
        const { core, engine } = await wasmSource("input-0");
        const metadata = await probeRenderSource(engine, "input-0");
        expect(metadata.terminalVideo).toMatchObject({
          videoEnd: 1,
          sourceEnd: 1.12,
        });
        // A terminal seek must not leave the browser core decoding all
        // frames when the next source asks only for stream headers.
        await engine.ffprobe(["-v", "error", "-show_streams", "-of", "json", "input-0", "-o", "header.json"]);
        const next = JSON.parse(await engine.readFile("header.json"));
        expect(next.streams).toHaveLength(2);
        expect(next.frames).toBeUndefined();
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
