import { describe, it, expect, vi } from "vitest";
import { execFileSync } from "node:child_process";
import { mkdtempSync, writeFileSync, copyFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve, sep } from "node:path";
import { adjacentNativeGraphicRuns, buildRenderPlan } from "./render-plan";
import { NativeGraphicRenderer } from "./native-graphic-renderer";
import { renderNativeGraphic } from "./render-native-graphic";
import { exportFrameRates } from "@contracts/export-settings";
import { normalizeGraphic } from "@contracts/motion-graphics";
import { NATIVE_GRAPHIC_TEMPLATES } from "@contracts/native-graphics";
import type { EditProject, Asset, TimelineClip } from "@contracts/workspace";
const clip = (id: string, graphic: unknown, lane = 1): TimelineClip => ({
  id,
  label: id,
  track: "overlay",
  start: 0,
  duration: 1,
  inPoint: 0,
  outPoint: 1,
  locked: false,
  color: "#ffffff",
  lane,
  graphic: normalizeGraphic(graphic),
});
const native = clip(
  "native",
  {
    kind: "text",
    text: "REEL",
    native: { id: NATIVE_GRAPHIC_TEMPLATES[0].id },
  },
  2
);
const project: EditProject = {
  id: "layers",
  template: "blank",
  status: "editing",
  platform: "instagram",
  playhead: 0,
  createdAt: "",
  updatedAt: "",
  proposedChanges: [],
  qualitySignals: [],
  revisions: [],
  title: "Layer verification",
  duration: 1,
  aspectRatio: "16:9",
  transcript: [],
  clips: [
    clip("under", {
      kind: "rectangle",
      x: 50,
      y: 50,
      width: 90,
      height: 56.25,
      color: "#0000FF",
      animation: "none",
    }),
    native,
    clip(
      "over",
      {
        kind: "callout",
        text: "",
        x: 50,
        y: 50,
        padding: 6,
        background: "#00FF00",
        animation: "none",
      },
      3
    ),
  ],
};
function removeRenderFixture(dir: string, prefix: string) {
  if (!resolve(dir).startsWith(resolve(tmpdir()) + sep + prefix))
    throw Error("Unexpected test directory");
  rmSync(dir, { recursive: true, force: true });
}

let ffmpeg = false;
try {
  execFileSync("ffmpeg", ["-version"], { stdio: "ignore", windowsHide: true });
  ffmpeg = true;
} catch {
  /* Unit guards run on hosts without a native codec binary. */
}
describe("native graphic export integration", () => {
  it("uses one lossless input for adjacent native graphics without joining through a gap or another layer", () => {
    const adjacent = { ...native, id: "adjacent", start: 1 };
    const afterGap = { ...native, id: "gap", start: 3 };
    const result = {
      ...project,
      duration: 5,
      clips: [native, adjacent, afterGap],
    };
    expect(adjacentNativeGraphicRuns(result, 30).map(run => run.map(c => c.id)))
      .toEqual([["native", "adjacent"]]);
    expect(adjacentNativeGraphicRuns({
      ...result,
      clips: [native, { ...project.clips[2], lane: native.lane, track: native.track }, adjacent],
    }, 30)).toEqual([]);
    expect(adjacentNativeGraphicRuns({
      ...result,
      clips: [native, { ...adjacent, start: 0.991 }],
    }, 30)).toEqual([]);
    const media = {
      id: "packed",
      name: "Packed animation",
      kind: "video",
      status: "ready",
    } as Asset;
    const plan = buildRenderPlan(result, [], new Set(), 720, new Map(), new Map(),
      new Map([
        [native.id, { ...media, duration: 2, joinedClipIds: [adjacent.id] }],
        [afterGap.id, { ...media, id: "gap-input", duration: 1 }],
      ]));
    const graph = plan.args[plan.args.indexOf("-filter_complex") + 1];
    expect(plan.inputs.map(input => input.id)).toEqual(["packed", "gap-input"]);
    expect(graph).toContain("gte(round(t*30),0)*lt(round(t*30),60)");
    expect(graph).toContain("gte(round(t*30),90)*lt(round(t*30),120)");
  });

  it("never silently drops an unrendered animation", () => {
    expect(() => buildRenderPlan(project, [], new Set())).toThrow(
      "has not rendered"
    );
    expect(() =>
      buildRenderPlan(
        { ...project, clips: [{ ...native, hidden: true }] },
        [],
        new Set()
      )
    ).not.toThrow();
  });
  it.skipIf(!ffmpeg)(
    "decodes transparency and respects graphics below and above the native layer",
    () => {
      const dir = mkdtempSync(join(tmpdir(), "reel-native-order-"));
      try {
        const rgba = Buffer.alloc(1280 * 720 * 4);
        for (let y = 200; y < 520; y++)
          for (let x = 480; x < 800; x++) {
            const i = (y * 1280 + x) * 4;
            rgba[i] = 255;
            rgba[i + 3] = 255;
          }
        writeFileSync(join(dir, "rgba"), rgba);
        execFileSync(
          "ffmpeg",
          [
            "-v",
            "error",
            "-f",
            "rawvideo",
            "-pixel_format",
            "rgba",
            "-video_size",
            "1280x720",
            "-framerate",
            "30",
            "-stream_loop",
            "-1",
            "-i",
            join(dir, "rgba"),
            "-t",
            "1",
            "-c:v",
            "qtrle",
            "-pix_fmt",
            "argb",
            join(dir, "native.mov"),
          ],
          { windowsHide: true, timeout: 30000 }
        );
        const asset = {
          id: "rendered",
          name: "Rendered",
          kind: "video",
          status: "ready",
          url: "",
          contentType: "video/quicktime",
          size: 1,
          createdAt: "",
        } as Asset;
        const plan = buildRenderPlan(
          project,
          [],
          new Set(),
          720,
          new Map(),
          new Map(),
          new Map([["native", asset]])
        );
        copyFileSync(join(dir, "native.mov"), join(dir, "input-0"));
        writeFileSync(join(dir, "captions.ass"), plan.ass);
        for (const f of plan.assFiles)
          writeFileSync(join(dir, f.filename), f.data);
        execFileSync("ffmpeg", ["-v", "error", ...plan.args], {
          cwd: dir,
          windowsHide: true,
          timeout: 30000,
        });
        const pixel = (x: number) =>
          execFileSync(
            "ffmpeg",
            [
              "-v",
              "error",
              "-ss",
              "0.5",
              "-i",
              join(dir, "output.mp4"),
              "-vf",
              `crop=2:2:${x}:360,format=rgb24`,
              "-frames:v",
              "1",
              "-f",
              "rawvideo",
              "pipe:1",
            ],
            { windowsHide: true, timeout: 10000 }
          );
        const blue = pixel(200),
          red = pixel(500),
          green = pixel(640);
        expect(blue[2]).toBeGreaterThan(230);
        expect(blue[0]).toBeLessThan(20);
        expect(red[0]).toBeGreaterThan(230);
        expect(red[2]).toBeLessThan(20);
        expect(green[1]).toBeGreaterThan(230);
        expect(green[0]).toBeLessThan(20);
      } finally {
        removeRenderFixture(dir, "reel-native-order-");
      }
    },
    65000
  );
});

describe("native graphic samples on the exported canvas clock", () => {
  it.each(exportFrameRates)("samples visible times after a sub-frame trim and a speed change at %i fps", async rate => {
    const start = 9.85 + 0.015 / rate;
    const c = { ...native, start, duration: 0.601, inPoint: 0.2, speed: 1.5, graphicDuration: 1.8 };
    const first = Math.ceil(start * rate);
    const end = Math.ceil((start + c.duration) * rate);
    const engine = { exec: vi.fn(async () => 0), writeFile: vi.fn(async () => true),
      deleteFile: vi.fn(async () => true) };
    const render = vi.spyOn(NativeGraphicRenderer.prototype, "render").mockResolvedValue({
      width: 2, height: 2, pixels: new Uint8ClampedArray(16),
    });
    vi.stubGlobal("Worker", class { terminate() {} });
    try {
      const result = await renderNativeGraphic(engine, c, {
        width: 2, height: 2, frameRate: rate, prefix: "title",
        signal: new AbortController().signal, onProgress: () => {},
      });
      expect(render.mock.calls).toHaveLength(end - first);
      render.mock.calls.forEach(([, elapsed, duration], i) => {
        expect(elapsed).toBeCloseTo(c.inPoint + ((first + i) / rate - c.start) * c.speed, 10);
        expect(duration).toBe(c.graphicDuration);
      });
      expect(result.duration).toBeCloseTo((end - first) / rate, 10);
      const media = { id: "native-file", kind: "video", status: "ready", duration: result.duration } as Asset;
      const plan = buildRenderPlan({ ...project, duration: 11, clips: [c], frameRate: rate },
        [], new Set(), 720, new Map(), new Map(), new Map([[c.id, media]]));
      const graph = plan.args[plan.args.indexOf("-filter_complex") + 1];
      expect(graph).toContain(`trim=end_frame=${end - first},settb=1/${rate},setpts=N+${first}`);
      expect(graph).toContain(`gte(round(t*${rate}),${first})*lt(round(t*${rate}),${end})`);
    } finally {
      render.mockRestore();
      vi.unstubAllGlobals();
    }
  });

  it.skipIf(!ffmpeg)("keeps both exact frame boundaries on an edited title", () => {
    const dir = mkdtempSync(join(tmpdir(), "reel-title-clock-"));
    try {
      const c = { ...native, start: 2 / 30, duration: 3 / 30 };
      const asset = { id: "title", kind: "video", status: "ready", duration: c.duration } as Asset;
      const plan = buildRenderPlan({ ...project, duration: .3, clips: [c], frameRate: 30 },
        [], new Set(), 720, new Map(), new Map(), new Map([[c.id, asset]]));
      const run = (args: string[]) => execFileSync("ffmpeg", ["-v", "error", ...args],
        { cwd: dir, windowsHide: true, timeout: 30000 });
      run(["-f", "lavfi", "-i", "color=red:s=64x64:r=30:d=0.1", "-c:v", "qtrle",
        "-pix_fmt", "argb", "-f", "mov", "input-0"]);
      writeFileSync(join(dir, "captions.ass"), plan.ass);
      for (const f of plan.assFiles) writeFileSync(join(dir, f.filename), f.data);
      run(plan.args);
      const rgb = run(["-i", "output.mp4", "-vf", "crop=2:2:16:16,format=rgb24", "-f", "rawvideo", "pipe:1"]);
      const red = Array.from({ length: rgb.length / 12 }, (_, frame) =>
        rgb[frame * 12] > 200 && rgb[frame * 12 + 1] < 40 ? frame : -1).filter(f => f >= 0);
      expect(red).toEqual([2, 3, 4]);
    } finally {
      removeRenderFixture(dir, "reel-title-clock-");
    }
  }, 65000);
});
