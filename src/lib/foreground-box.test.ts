import { expect, it } from "vitest";
import { edgeWindow } from "@contracts/edge-passage";
import { foregroundBox } from "./foreground-box";

// Independent moving, expanding patterned patches on a neutral field.
function read(x: number, w: number, h: number, color: number[], mirror = false, solid = false) {
  const width = 240,
    height = 135,
    data = new Uint8ClampedArray(width * height * 4).fill(85);
  for (let j = 40; j < 40 + h; j++)
    for (let i = x; i < x + w; i++) {
      if (!solid && (i + j) % 5 < 2) continue;
      data.set(color, (j * width + (mirror ? width - 1 - i : i)) * 4);
    }
  return foregroundBox({
    canvas: { width, height },
    getImageData: () => ({ data }),
  } as unknown as CanvasRenderingContext2D);
}
const shape = [
  [108, 86, 33],
  [78, 112, 38],
  [26, 142, 42],
  [8, 138, 46],
  [0, 98, 52],
];
const sample = (positions: number[][], color: number[], mirror = false, solid = false) => [
  { sourceTime: 1 },
  { sourceTime: 2 },
  { sourceTime: 3 },
  ...positions.map(([x, w, h], i) => ({ sourceTime: i + 4, box: read(x, w, h, color, mirror, solid) })),
];
it("follows a growing foreground on either side under all six dominant channel contrasts", () => {
  for (const color of [
    [215, 30, 30],
    [25, 195, 25],
    [30, 30, 210],
    [210, 207, 30],
    [20, 205, 202],
    [207, 30, 204],
  ])
    for (const mirror of [true, false]) {
      const track = sample(shape, color, mirror);
      expect(edgeWindow(track)?.length).toBe(5);
    }
});
it("abstains for a fixed-size pan, center hold, static sign, fade, reversal or flat title", () => {
  const c = [200, 30, 40];
  for (const frames of [
    shape.map(([x]) => [x, 94, 50]),
    shape.map(([, w, h]) => [120 - Math.round(w / 2), w, h]),
    shape.map(() => shape[1]),
    [...shape].reverse(),
    [...shape.slice(0, 4), shape[1]],
  ])
    expect(edgeWindow(sample(frames, c))).toBeUndefined();
  expect(edgeWindow(sample(shape, c, false, true))).toBeUndefined();
  expect(edgeWindow(sample(shape, [88, 75, 78]))).toBeUndefined();
  expect(edgeWindow(sample(shape, [190, 190, 190]))).toBeUndefined();
});
