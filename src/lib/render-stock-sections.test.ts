import { describe, expect, it } from "vitest";
import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  bundledSequences,
  instantiateBundledSequence,
} from "@contracts/bundled-sequences";
import type { Asset, EditProject } from "@contracts/workspace";
import { normalizeEditBlueprint } from "@contracts/edit-template-blueprint";
import {
  joinStockSectionsArgs,
  stockRenderSections,
} from "./render-stock-sections";
import { buildRenderPlan } from "./render-plan";

function load(index: number) {
  const sequence = bundledSequences[index];
  const assets = new Map(
    sequence.clips.map(c => [
      c.catalogId,
      {
        id: "owned-" + c.catalogId,
        catalog: { id: c.catalogId },
        status: "ready",
        duration: 200,
        name: c.catalogId,
      } as Asset,
    ])
  );
  return instantiateBundledSequence(
    { id: "test", transcript: [] } as unknown as EditProject,
    sequence,
    assets
  );
}

describe("bundled timeline sources", () => {
  it("keeps all available source placements, including the second sequence", () => {
    const projects = bundledSequences.map((_, i) => load(i));
    expect(projects.map(p => p.clips.length)).toEqual([1, 1, 1, 1, 1, 43, 42]);
    expect(projects[6].frameRate).toBe(50);
    const saved = JSON.parse(JSON.stringify(projects[6]));
    expect(normalizeEditBlueprint({ version: 1, ...saved })?.clips.length).toBe(
      42
    );
    expect(projects[2].clips[0].saturation).toBe(0);
    expect(projects[2].clips[0].colorLut?.sha256).toHaveLength(64);
  });
  it("keeps moving footage beneath every film gate, including the first reel change", () => {
    const project = load(5);
    let end = 0;
    const footage = project.clips.filter(c => c.primaryFootage).sort((a, b) => a.start - b.start);
    for (const c of footage) {
      expect(c.start).toBeCloseTo(end, 7);
      expect(c.inPoint + c.duration * c.speed!).toBeCloseTo(c.outPoint!, 7);
      end = c.start + c.duration;
    }
    expect(end).toBeCloseTo(project.duration, 7);
  });
  it.each([5, 6])(
    "preserves source time and active layers across export cuts in sequence %i",
    i => {
      const p = load(i);
      const sections = stockRenderSections(p, p.frameRate!);
      expect(sections.length).toBeGreaterThan(30);
      let position = 0;
      for (const section of sections) {
        const center = position + section.duration / 2;
        const active = p.clips.filter(
          c => c.start <= center && center < c.start + c.duration
        );
        expect(section.clips.map(c => c.id)).toEqual(active.map(c => c.id));
        section.clips.forEach((c, n) => {
          expect(c.inPoint + (section.duration / 2) * c.speed!).toBeCloseTo(
            active[n].inPoint + (center - active[n].start) * active[n].speed!,
            7
          );
        });
        position += section.duration;
      }
      expect(position).toBeCloseTo(p.duration, 7);
    }
  );
  it("keeps the ordinary export path when users add audible material", () => {
    const p = load(6);
    p.clips[0].muted = false;
    expect(stockRenderSections(p, 50)).toEqual([]);
  });
  it("joins 50 fps sections with every picture frame and one full-length audio track", () => {
    const dir = mkdtempSync(join(tmpdir(), "reel-section-clock-"));
    const run = (args: string[]) =>
      execFileSync("ffmpeg", ["-v", "error", ...args], { cwd: dir });
    try {
      run([
        "-f",
        "lavfi",
        "-i",
        "testsrc2=s=64x36:r=50:d=0.12",
        "-c:v",
        "libx264",
        "-pix_fmt",
        "yuv420p",
        "-f",
        "mp4",
        "input-0",
      ]);
      const base = load(6);
      const clip = {
        ...base.clips[0],
        assetId: "source",
        inPoint: 0,
        outPoint: 0.06,
        speed: 1,
        duration: 0.06,
        start: 0,
        colorLut: undefined,
        visual: undefined,
      };
      const asset = {
        id: "source",
        status: "ready",
        kind: "video",
        duration: 0.12,
      } as Asset;
      const plan = buildRenderPlan(
        { ...base, clips: [clip], duration: 0.06 },
        [asset],
        new Set(),
        { resolution: 720, frameRate: 50, format: "mp4", videoOnly: true }
      );
      run(plan.args);
      writeFileSync(
        join(dir, "sections.txt"),
        `file '${plan.filename}'\nduration 0.06\nfile '${plan.filename}'\nduration 0.06`
      );
      run(joinStockSectionsArgs(0.12, "joined.mp4"));
      const report = JSON.parse(
        execFileSync(
          "ffprobe",
          [
            "-v",
            "error",
            "-count_frames",
            "-show_streams",
            "-of",
            "json",
            "joined.mp4",
          ],
          { cwd: dir, encoding: "utf8" }
        )
      );
      expect(
        report.streams.map((s: { codec_name: string }) => s.codec_name)
      ).toEqual(["h264", "aac"]);
      expect(Number(report.streams[0].nb_read_frames)).toBe(6);
      for (const s of report.streams) {
        expect(Number(s.start_time)).toBe(0);
        expect(Number(s.duration)).toBeCloseTo(0.12, 5);
      }
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }, 45000);
});
