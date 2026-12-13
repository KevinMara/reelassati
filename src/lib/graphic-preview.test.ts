import { describe, expect, it } from "vitest";
import { graphicFrame, normalizeGraphic } from "@contracts/motion-graphics";
import { graphicPreviewClock, insertedGraphicKey } from "./graphic-preview";

const source = { inPoint: 1, outPoint: 3, graphicDuration: 4 + 1 / 30 };
const title = normalizeGraphic({
  kind: "text",
  animation: "none",
  text: "TIMING",
  motion: [
    { at: 0, x: 10, y: 30, easing: "hold" },
    { at: 0.5, x: 60, y: 35, scale: 1.5, opacity: 0.4, rotation: 20 },
    { at: 1, x: 90, y: 40 },
  ],
})!;

describe("graphic inspector source clock", () => {
  it("uses the original path for a trimmed graphic and exposes the correct local key times", () => {
    const clock = graphicPreviewClock(2, source);
    expect(clock.clipped).toBe(true);
    expect(clock.sourceTime(0)).toBe(1);
    expect(clock.sourcePosition(0)).toBe(0.25);
    expect(clock.sourceTime(1)).toBeCloseTo(3 - 1 / 30);
    expect(clock.localTime(0.5)).toBe(1);
    expect(clock.sourcePosition(clock.localPosition(0.5))).toBeCloseTo(0.5);
    expect([0, 0.5, 1].filter(clock.includes)).toEqual([0.5]);
    const full = graphicPreviewClock(clock.clip.graphicDuration);
    expect(full.clipped).toBe(false);
    expect([0, 0.5, 1].filter(full.includes)).toEqual([0, 0.5, 1]);
  });

  it("honors retiming, source fallbacks and single-frame clips", () => {
    const clock = graphicPreviewClock(1, { ...source, speed: 2 });
    expect(clock.localTime(0.5)).toBe(0.5);
    expect(clock.sourceTime(1)).toBeCloseTo(3 - 2 / 30);
    expect(
      graphicPreviewClock(2, { inPoint: 1, outPoint: 3 }).clip.graphicDuration
    ).toBe(3);
    const single = graphicPreviewClock(1 / 30, source);
    expect(single.localPosition(0.25)).toBe(0);
    expect(single.sourceTime(1)).toBe(1);
  });

  it("inserts into the original path without changing a hold or interpolated poses", () => {
    const clock = graphicPreviewClock(2, source);
    for (const pos of [0.2, 0.727]) {
      const key = insertedGraphicKey(title, clock, pos);
      expect(key.at).toBeCloseTo((1 + pos * (2 - 1 / 30)) / 4);
      if (pos < 0.5) expect(key.easing).toBe("hold");
      const next = normalizeGraphic({
        ...title,
        motion: [...title.motion!, key],
      })!;
      for (let i = 0; i < 121; i++) {
        const before = graphicFrame(title, i / 30, source.graphicDuration);
        const after = graphicFrame(next, i / 30, source.graphicDuration);
        for (const field of [
          "x",
          "y",
          "scale",
          "rotation",
          "opacity",
        ] as const) {
          expect(after[field]).toBeCloseTo(before[field], 8);
        }
      }
    }
  });
});
