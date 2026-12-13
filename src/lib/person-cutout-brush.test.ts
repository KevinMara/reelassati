import { describe, expect, it } from "vitest";
import {
  personCutoutPixels,
  type StillImageInference,
} from "./still-image-rendering";
import {
  paintCutoutSegment,
  refinedCutoutPixels,
  type CutoutStroke,
} from "./person-cutout-brush";

function fixture(): StillImageInference {
  const size = 21 * 23;
  return {
    width: 21,
    height: 23,
    rgba: new Uint8ClampedArray(size * 4).fill(255),
    values: new Uint8Array(size).fill(255),
  };
}
const stroke: CutoutStroke = {
  mode: "erase",
  radius: 3,
  points: [
    { x: 3.5, y: 5.5 },
    { x: 17.5, y: 5.5 },
  ],
};
const index = (x: number, y: number) => (y * 21 + x) * 4 + 3;

describe("local person mask corrections", () => {
  it("preserves the unedited result and never writes to the inference buffer", () => {
    const source = fixture();
    source.values[6] = 128;
    const before = structuredClone(source);
    expect(refinedCutoutPixels(source, 0.5, 0.15)).toEqual(
      personCutoutPixels(source, 0.5, 0.15)
    );
    refinedCutoutPixels(source, 0.5, 0.15, [stroke]);
    expect(source).toEqual(before);
  });
  it("bridges sparse pointer events and leaves unrelated details unchanged", () => {
    const source = fixture();
    const out = refinedCutoutPixels(source, 0.5, 0.15, [stroke]);
    for (let i = 3; i <= 17; i++) expect(out[index(i, 5)]).toBe(0);
    for (let i = 0; i < out.length; i++) {
      if (i % 4 !== 3 || Math.floor(i / 4 / 21) >= 9)
        expect(out[i]).toBe(source.rgba[i]);
    }
  });
  it("restores only original alpha, including translucent edges and existing holes", () => {
    const source = fixture();
    source.values.fill(0);
    source.rgba[index(11, 5)] = 69;
    source.rgba[index(12, 5)] = 0;
    const out = refinedCutoutPixels(source, 0.5, 0.15, [
      { ...stroke, mode: "restore" },
    ]);
    expect([10, 11, 12].map(i => out[index(i, 5)])).toEqual([255, 69, 0]);
    expect(out[index(11, 14)]).toBe(0);
  });
  it("replays in order after changing sliders, undoing, or restoring", () => {
    const source = fixture();
    source.values.fill(140);
    const dab: CutoutStroke = {
      mode: "restore",
      radius: 2,
      points: [{ x: 10.5, y: 5.5 }],
    };
    for (const threshold of [0.2, 0.8]) {
      const out = refinedCutoutPixels(source, threshold, 0.1, [stroke, dab]);
      expect(out[index(10, 5)]).toBe(255);
      expect(out[index(4, 5)]).toBe(0);
      expect(out[index(10, 18)]).toBe(threshold < 0.5 ? 255 : 0);
      expect(
        refinedCutoutPixels(source, threshold, 0.1, [stroke])[index(10, 5)]
      ).toBe(0);
    }
  });
  it("matches the incremental canvas at boundaries and gives a stable feather", () => {
    const source = fixture();
    const point = { x: 0, y: 0 };
    const edge = { ...stroke, points: [point] };
    const preview = personCutoutPixels(source, 0.5, 0);
    const box = paintCutoutSegment(source, preview, edge, point, point);
    expect(box).toEqual({ x: 0, y: 0, width: 3, height: 3 });
    expect(preview[index(2, 0)]).toBeGreaterThan(0);
    expect(preview[index(2, 0)]).toBeLessThan(255);
    paintCutoutSegment(source, preview, edge, point, point);
    expect(preview).toEqual(refinedCutoutPixels(source, 0.5, 0, [edge]));
  });
});
