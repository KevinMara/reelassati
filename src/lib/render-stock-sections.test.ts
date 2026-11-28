import { describe, expect, it } from "vitest";
import {
  bundledSequences,
  instantiateBundledSequence,
} from "@contracts/bundled-sequences";
import type { Asset, EditProject } from "@contracts/workspace";
import { normalizeEditBlueprint } from "@contracts/edit-template-blueprint";
import { stockRenderSections } from "./render-stock-sections";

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
});
