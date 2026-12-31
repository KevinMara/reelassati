import { describe, expect, it } from "vitest";
import { execFileSync } from "node:child_process";
import { mkdtempSync, writeFileSync, copyFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Asset, EditProject } from "@contracts/workspace";
import { buildRenderPlan } from "./render-plan";
import { renderFontIds } from "./editor-fonts";
import { captionTypeface } from "./caption-font";

const assets = [
  {
    id: "video",
    name: "Clip",
    kind: "video",
    status: "ready",
    size: 100,
    contentType: "video/mp4",
  },
  {
    id: "voice",
    name: "Voice",
    kind: "audio",
    status: "ready",
    size: 100,
    contentType: "audio/wav",
  },
] as Asset[];
const project = {
  title: "Render test",
  duration: 4,
  aspectRatio: "9:16",
  transcript: [{ start: 0, end: 2, text: "A real caption" }],
  clips: [
    {
      assetId: "video",
      track: "video",
      start: 0,
      inPoint: 0,
      duration: 2,
      speed: 1,
      muted: true,
    },
    {
      assetId: "video",
      track: "video",
      start: 3,
      inPoint: 0,
      duration: 1,
      speed: 2,
    },
    {
      assetId: "voice",
      track: "audio",
      start: 1,
      inPoint: 0,
      duration: 2,
      volume: 0.5,
    },
  ],
} as EditProject;

describe("timeline rendering", () => {
  it("uses the same bundled Devanagari fallback in the preview and default export, preserving named choices", () => {
    const mixed = { ...project, transcript: [
      { id: "hi", start: 0, end: 2, text: "अब मैं कहती हूँ" },
      { id: "en", start: 2, end: 3, text: "Thank you." },
    ] };
    const original = JSON.stringify(mixed);
    const appearance = captionTypeface(mixed.transcript);
    expect(appearance?.fontId).toBe("notosansdevanagari-semibold");
    expect(renderFontIds(mixed)).toEqual([appearance?.fontId]);
    const { ass, args } = buildRenderPlan(mixed, assets, new Set(["video"]), 720);
    expect(args.join(" ")).toContain("ass=captions.ass:fontsdir=.:shaping=complex");
    const ordinary = buildRenderPlan(project, assets, new Set(["video"]), 720);
    expect(ordinary.args.join(" ")).toContain("subtitles=captions.ass:fontsdir=.");
    expect(ordinary.args.join(" ")).not.toContain("shaping=complex");
    expect(ass).toContain("Style: Caption,Noto Sans Devanagari SemiBold,");
    expect(ass).toContain("अब मैं कहती हूँ");
    expect(ass).toContain("Thank you.");
    expect(JSON.stringify(mixed)).toBe(original);
    const explicit = { fontId: "roboto-bold", size: 5 };
    expect(captionTypeface(mixed.transcript, "classic", explicit)).toBe(explicit);
    expect(captionTypeface(mixed.transcript, "classic", {fontId:"default", size: 6}))
      .toEqual({fontId:appearance?.fontId, size:6});
    expect(captionTypeface(project.transcript)).toBeUndefined();
    expect(captionTypeface([...mixed.transcript, { id: "ja", start: 3, end: 4, text: "私" }])).toBeUndefined();
  });
  it("uses the sample clock before trimming only a verified primed WebM", () => {
    function planFor(inPoint: number, confirmed: boolean, through?: number, speed = 1) {
      const clip = { ...project.clips[0], inPoint, muted: false, speed };
      const plan = buildRenderPlan(
        { ...project, duration: 2, clips: [clip] }, assets, new Set(["video"]), 720,
        new Map([["video", { hasAudio: true, webmOpusPreroll: confirmed ? true : undefined, webmOpusClockThrough: through }]])
      );
      return plan.args[plan.args.indexOf("-filter_complex") + 1];
    }
    const align = "aresample=48000:async=1:first_pts=0";
    const cut = planFor(6.68, true);
    // At 48 kHz, the first 648 Opus samples end at 13.5 ms. The next
    // packet starts at 14 ms, or 94 ms across an intentional 80 ms gap.
    // Keep that gap before selecting a range with a positive in-point.
    expect(cut).toContain(
      `[0:a]asettb=1/48000,asetpts='PTS-mod(N,48)',${align}:min_hard_comp=0.0005:min_comp=0.0005,atrim=`
    );
    expect(cut.split(align)).toHaveLength(3);
    expect(planFor(6.68, true, 9)).toBe(cut);
    // At source zero, enforce the source endpoint before the resampler
    // fills timestamp gaps. Keep the final 48 kHz span limit as well.
    const fromZero = planFor(0, true, 2);
    expect(fromZero).toContain(
      "[0:a]asettb=1/48000,asetpts='PTS-mod(N,48)',atrim=start=0:end=2,asetpts=PTS-round(0/TB)," +
      align + ":min_hard_comp=0.0005:min_comp=0.0005,atrim=end_sample=96000,"
    );
    for (const other of [
      planFor(0, true), planFor(0, true, 1.999), planFor(0, false, 2),
      planFor(0, true, 4, 0.75), planFor(0, true, 4, 1.5), planFor(6.68, false),
    ]) {
      expect(other).toContain("[0:a]atrim=");
      expect(other.split(align)).toHaveLength(2);
    }
  });
  it("selects the alpha-preserving VP9 input decoder only for catalog alpha media", () => {
    const alphaAssets = assets.map(asset =>
      asset.id === "video"
        ? ({
            ...asset,
            contentType: "video/webm",
            catalog: { alpha: true },
          } as Asset)
        : asset
    );
    const plan = buildRenderPlan(project, alphaAssets, new Set());
    expect(plan.args.slice(3, 7)).toEqual([
      "-c:v",
      "libvpx-vp9",
      "-i",
      "input-0",
    ]);
    expect(plan.args.filter(value => value === "libvpx-vp9")).toHaveLength(2);
    expect(buildRenderPlan(project, assets, new Set()).args).not.toContain(
      "libvpx-vp9"
    );
  });
  it("rejects missing media and unsafe timelines instead of silently omitting clips", () => {
    expect(() => buildRenderPlan(project, [], new Set())).toThrow("missing");
    expect(() =>
      buildRenderPlan({ ...project, duration: -1 }, assets, new Set())
    ).toThrow("positive");
    expect(() =>
      buildRenderPlan(
        { ...project, clips: [{ ...project.clips[0], speed: 0 }] },
        assets,
        new Set()
      )
    ).toThrow("invalid");
  });
  it("escapes subtitle override commands and handles silent video", () => {
    const plan = buildRenderPlan(
      {
        ...project,
        transcript: [
          { id: "x", start: 0, end: 2, text: "{\\pos(1,1)}Caption\nNext" },
        ],
      },
      assets,
      new Set(["voice"])
    );
    expect(plan.ass).not.toContain("{\\pos");
    expect(plan.ass).toContain("Caption\\NNext");
    expect(plan.args.join(" ")).not.toContain("[0:a]");
    expect(plan.args.join(" ")).toContain("[2:a]");
  });
  let nativeAvailable = false;
  try {
    execFileSync("ffmpeg", ["-version"], { stdio: "ignore" });
    nativeAvailable = true;
  } catch {
    /* optional native integration check */
  }
  it.skipIf(!nativeAvailable)(
    "produces a decodable MP4 with cuts, a gap, mixed audio, speed changes and burned captions",
    () => {
      const dir = mkdtempSync(join(tmpdir(), "reelassati-render-"));
      try {
        execFileSync("ffmpeg", [
          "-v",
          "error",
          "-f",
          "lavfi",
          "-i",
          "color=red:s=160x90:d=2:r=30",
          "-c:v",
          "libx264",
          join(dir, "input-0") + ".mp4",
        ]);
        copyFileSync(join(dir, "input-0.mp4"), join(dir, "input-0"));
        execFileSync("ffmpeg", [
          "-v",
          "error",
          "-f",
          "lavfi",
          "-i",
          "sine=frequency=440:duration=2",
          join(dir, "input-1.wav"),
        ]);
        copyFileSync(join(dir, "input-1.wav"), join(dir, "input-1"));
        copyFileSync(
          "public/fonts/DejaVuSans.ttf",
          join(dir, "DejaVuSans.ttf")
        );
        const plan = buildRenderPlan(project, assets, new Set(["voice"]));
        writeFileSync(join(dir, "captions.ass"), plan.ass);
        execFileSync("ffmpeg", ["-v", "error", ...plan.args], {
          cwd: dir,
          timeout: 60000,
        });
        const result = JSON.parse(
          execFileSync(
            "ffprobe",
            [
              "-v",
              "error",
              "-show_streams",
              "-show_format",
              "-of",
              "json",
              join(dir, "output.mp4"),
            ],
            { encoding: "utf8" }
          )
        );
        expect(
          result.streams.find(
            (s: { codec_type: string }) => s.codec_type === "video"
          )
        ).toMatchObject({ codec_name: "h264", width: 720, height: 1280 });
        expect(
          result.streams.some(
            (s: { codec_type: string }) => s.codec_type === "audio"
          )
        ).toBe(true);
        expect(Number(result.format.duration)).toBeCloseTo(4, 1);
        execFileSync(
          "ffmpeg",
          ["-v", "error", "-i", join(dir, "output.mp4"), "-f", "null", "-"],
          { timeout: 30000 }
        );
      } finally {
        rmSync(dir, { recursive: true, force: true });
      }
    },
    65000
  );
  it.skipIf(!nativeAvailable)(
    "composites numbered image/video lanes in order and keeps uncovered lower pixels visible",
    () => {
      const dir = mkdtempSync(join(tmpdir(), "reelassati-layers-"));
      try {
        execFileSync("ffmpeg", [
          "-v",
          "error",
          "-f",
          "lavfi",
          "-i",
          "color=red:s=160x90:d=1:r=30",
          "-c:v",
          "libx264",
          join(dir, "red.mp4"),
        ]);
        execFileSync("ffmpeg", [
          "-v",
          "error",
          "-f",
          "lavfi",
          "-i",
          "color=blue:s=40x40",
          "-frames:v",
          "1",
          "-threads",
          "1",
          join(dir, "blue.png"),
        ]);
        const layerAssets = [
          { ...assets[0], id: "red" },
          { ...assets[0], id: "blue", kind: "image", contentType: "image/png" },
        ] as Asset[];
        const layered = {
          ...project,
          aspectRatio: "16:9",
          duration: 1,
          transcript: [],
          clips: [
            {
              id: "top",
              assetId: "blue",
              track: "video",
              lane: 3,
              start: 0.25,
              inPoint: 0,
              outPoint: 0.5,
              duration: 0.5,
              fit: "contain",
              fadeIn: 0.2,
            },
            {
              id: "base",
              assetId: "red",
              track: "video",
              lane: 1,
              start: 0,
              inPoint: 0,
              outPoint: 1,
              duration: 1,
              fit: "cover",
            },
          ],
        } as unknown as EditProject;
        const plan = buildRenderPlan(layered, layerAssets, new Set());
        for (const [index, asset] of plan.inputs.entries())
          copyFileSync(
            join(dir, asset.id === "red" ? "red.mp4" : "blue.png"),
            join(dir, `input-${index}`)
          );
        writeFileSync(join(dir, "captions.ass"), plan.ass);
        execFileSync("ffmpeg", ["-v", "error", ...plan.args], {
          cwd: dir,
          timeout: 30000,
        });
        const pixel = (t: string, x: number) =>
          execFileSync("ffmpeg", [
            "-v",
            "error",
            "-ss",
            t,
            "-i",
            join(dir, "output.mp4"),
            "-vf",
            `crop=2:2:${x}:360,format=rgb24`,
            "-frames:v",
            "1",
            "-f",
            "rawvideo",
            "pipe:1",
          ]);
        const before = pixel("0.1", 640),
          during = pixel("0.6", 640),
          fading = pixel("0.35", 640),
          edge = pixel("0.4", 100),
          after = pixel("0.9", 640);
        expect(before[0]).toBeGreaterThan(200);
        expect(during[2]).toBeGreaterThan(200);
        expect(during[0]).toBeLessThan(30);
        expect(fading[0]).toBeGreaterThan(40);
        expect(fading[2]).toBeGreaterThan(40);
        expect(edge[0]).toBeGreaterThan(200);
        expect(after[0]).toBeGreaterThan(200);
      } finally {
        rmSync(dir, { recursive: true, force: true });
      }
    },
    40000
  );
});
