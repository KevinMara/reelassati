import { describe, expect, it, vi } from "vitest";
import type { Asset, EditProject } from "@contracts/workspace";
import { buildRenderPlan } from "./render-plan";
import { probeRenderSource, type RenderSourceMetadata } from "./render-source-probe";

const assets = [{ id: "s", kind: "video", status: "ready" }] as Asset[];
function project() {
  return {
    aspectRatio: "9:16", duration: 4, transcript: [],
    clips: [26.07, 43 + 11 / 300].map((inPoint, i) => ({
      id: String(i), assetId: "s", track: "video", inPoint, outPoint: inPoint + 2,
      start: i * 2, duration: 2, speed: 1,
    })),
  } as unknown as EditProject;
}

const plan = (p: EditProject, metadata?: RenderSourceMetadata, fps: 30 | 25 = 30) =>
  buildRenderPlan(p, assets, new Set(["s"]),
    { frameRate: fps, resolution: 720, format: "mp4" },
    metadata ? new Map([["s", metadata]]) : undefined);

function fixture(first = 7) {
  const video = {
    codec_type: "video", codec_name: "vp9", time_base: "1/1000",
    start_time: String(first / 1000), width: 854, height: 480,
    pix_fmt: "yuv420p", profile: "Profile 0", r_frame_rate: "24/1", avg_frame_rate: "24/1",
  };
  const audio = {
    codec_type: "audio", codec_name: "opus", sample_rate: "48000",
    time_base: "1/1000", start_time: "-0.007000", extradata_size: 19,
  };
  const format = {
    format_name: "matroska,webm", start_time: "-0.007000", duration: "48.01", size: "3200000",
  };
  const header = { streams: [{ codec_name: "opus", extradata: "00000000: 4f70 7573 4865 6164 0102 3801 80bb" }] };
  const packets = Array.from({ length: 48 * 24 }, (_, i) => ({
    pts: first + Math.round(i * 1000 / 24), flags: i % 128 === 0 ? "K_" : "__",
  }));
  const landed = [{ ...packets[512] }, { ...packets[896] }];
  const reports = [{ streams: [video, audio], format }, header, { packets }, { packets: landed }];
  let current: unknown;
  const engine = {
    ffprobe: vi.fn<(args: string[]) => Promise<number>>(async () => {
      current = reports.shift();
      return -1;
    }),
    readFile: async () => JSON.stringify(current),
    deleteFile: vi.fn(async () => true),
  };
  return { engine, video, format, header, packets, landed };
}

describe("late, separate cuts from one WebM", () => {
  it.each([0, 7])("retains the original audio and 12 MHz sampling clock with a %i ms video origin", async first => {
    const { engine } = fixture(first);
    const p = project();
    const request = plan(p).seekRequest;
    expect(request).toEqual([25, 42]);
    const metadata = await probeRenderSource(engine, "mounted", request);
    expect(engine.ffprobe.mock.calls[2][0]).toContain("%+#4096");
    expect(engine.ffprobe.mock.calls[3][0]).toContain("25%+#1,42%+#1");
    expect(engine.deleteFile).toHaveBeenCalledTimes(4);
    const before = plan(p, { ...metadata, webmVideoSeeks: undefined }).args;
    const after = plan(p, metadata).args;
    const pos = before.indexOf("-filter_complex");
    expect(after.slice(0, pos)).toEqual(before.slice(0, pos));
    expect(after.slice(pos, after.indexOf("-filter_complex"))).toEqual([
      "-ss", "25", "-noaccurate_seek", "-itsoffset", "24.993", "-an", "-i", "input-0",
      "-ss", "42", "-noaccurate_seek", "-itsoffset", "41.993", "-an", "-i", "input-0",
    ]);
    const graph = after[after.indexOf("-filter_complex") + 1];
    expect(graph).toBe(before[pos + 1].replace("[0:v]", "[2:v]").replace("[1:v]", "[3:v]"));
    expect(after.slice(after.indexOf("-filter_complex") + 2)).toEqual(before.slice(pos + 2));
  });

  it("retains the original plan on uncertain timestamps, missing cues or failed reads", async () => {
    for (const change of [
      (f: ReturnType<typeof fixture>) => { f.video.avg_frame_rate = "24000/1001"; },
      (f: ReturnType<typeof fixture>) => { f.format.duration = ""; },
      (f: ReturnType<typeof fixture>) => { f.format.size = "90000000"; },
      (f: ReturnType<typeof fixture>) => { f.header.streams[0].extradata = ""; },
      (f: ReturnType<typeof fixture>) => { f.packets.splice(477, 1); },
      (f: ReturnType<typeof fixture>) => { f.packets[522].pts += 20; },
      (f: ReturnType<typeof fixture>) => { f.packets[2].flags = "_D"; },
      (f: ReturnType<typeof fixture>) => { f.landed[0].flags = "__"; },
      (f: ReturnType<typeof fixture>) => { f.landed[1].pts += 1; },
      (f: ReturnType<typeof fixture>) => { f.landed.pop(); },
      (f: ReturnType<typeof fixture>) => { f.landed.splice(0, 2); },
    ]) {
      const f = fixture();
      change(f);
      const metadata = await probeRenderSource(f.engine, "mounted", [25, 42]);
      expect(metadata.webmVideoSeeks).toBeUndefined();
      expect(plan(project(), metadata).args).not.toContain("-ss");
    }
    const { engine } = fixture();
    const run = engine.ffprobe.getMockImplementation()!;
    engine.ffprobe.mockImplementation(async args => {
      if (args.includes("-read_intervals")) throw new Error("unseekable");
      return run(args);
    });
    const data = await probeRenderSource(engine, "mounted", [25, 42]);
    expect(data.webmOpusPreroll).toBe(true);
    expect(data.webmVideoSeeks).toBeUndefined();
    expect(engine.deleteFile).toHaveBeenCalledTimes(3);
  });

  it("keeps all other cuts on their original inputs and rejects stale proof", async () => {
    const { engine } = fixture();
    const metadata = await probeRenderSource(engine, "mounted", [25, 42]);
    expect(metadata.webmVideoSeeks).toBeDefined();
    for (const change of [
      (p: EditProject) => { p.clips.pop(); },
      (p: EditProject) => { p.clips.reverse(); },
      (p: EditProject) => { p.clips[0].hidden = true; },
      (p: EditProject) => { p.clips[1].muted = true; },
      (p: EditProject) => { p.clips[0].speed = 2; },
      (p: EditProject) => { p.clips[1].start = 1; },
      (p: EditProject) => { p.clips[0].inPoint = 5; },
      (p: EditProject) => { p.clips[1].inPoint += 1; },
      (p: EditProject) => { p.clips[0].fadeIn = 1; },
      (p: EditProject) => { p.clips[1].exposure = 0.1; },
      (p: EditProject) => { p.clips[1].duration = 9; },
      (p: EditProject) => { p.clips[1].inPoint = p.clips[0].inPoint; },
    ]) {
      const p = project();
      change(p);
      expect(plan(p, metadata).args).not.toContain("-ss");
    }
    expect(plan(project(), metadata, 25).args).not.toContain("-ss");
    const noRequest = fixture();
    await probeRenderSource(noRequest.engine, "mounted");
    expect(noRequest.engine.ffprobe).toHaveBeenCalledTimes(2);
  });
});
