import { afterEach, describe, expect, it, vi } from "vitest";
import { findTakeFrames } from "./slated-picture";
import * as prompt from "./repeated-prompt";

const width = 240, height = 120, area = width * height, stride = area * 1.5;
const times = Float64Array.from({ length: 70 }, (_, i) => 1 + i / 25);
const approximate = [1.2, 2.04, 2.8];
const rect = { x: 0, y: 0, width: .25, height: .15 };
const glyphs = {
  T: "11111/00100/00100/00100/00100/00100/00100",
  A: "01110/10001/10001/11111/10001/10001/10001",
  K: "10001/10010/10100/11000/10100/10010/10001",
  E: "11111/10000/10000/11110/10000/10000/11111",
  1: "00100/01100/00100/00100/00100/00100/01110",
  2: "01110/10001/00001/00010/00100/01000/11111",
  3: "11110/00001/00001/01110/00001/00001/11110",
};
const offset = (frame: number, x: number, y: number) => frame * stride + y * width + x;

function scene(gap = true, numbers: (1 | 2 | 3)[] = [1, 2, 3]) {
  const film = new Uint8Array(times.length * stride).fill(32);
  for (let i = 8; i < times.length; i++) {
    if (i === 48 && gap) continue;
    const k = Math.min(2, Math.floor((i - 8) / 20)), phase = (i - 8) % 20;
    const letters: (keyof typeof glyphs)[] = ["T", "A", "K", "E", numbers[k]];
    for (const [j, letter] of letters.entries()) {
      glyphs[letter].split("/").forEach((row, y) => [...row].forEach((bit, x) => {
        if (bit === "1") film[offset(i, 6 + 8 * j + x, y + 5)] = 206;
      }));
    }
    // A longer first subtitle, a moving element and an unaltered final frame.
    if (phase >= 5 && phase < (k ? 14 : 15))
      film.fill(211, offset(i, 75, 96), offset(i, 140, 96));
    if (phase >= 2 && phase < 5) film[offset(i, 100 + phase, 46)] = 180;
  }
  return film;
}
const check = (film: Uint8Array, pts = times, cues = approximate) =>
  findTakeFrames(film, width, height, pts, cues, rect, 1.05);

afterEach(() => vi.restoreAllMocks());

describe("verified slate pictures", () => {
  it.each([true, false])("finds the three physical starts with a one-frame gap %s", gap => {
    const film = scene(gap);
    film[offset(27, 154, 87)] += 46; // isolated compression noise
    expect(check(film)).toEqual({ starts: [1.32, 2.12, 2.92], cutStart: 1.08 });
  });

  it("holds missing, reordered or ambiguous numerals and changes inside the digit", () => {
    for (const order of [[1, 1, 3], [2, 1, 3], [3, 2, 1]] as const)
      expect(check(scene(true, [...order]))).toBeUndefined();
    const blend = scene(), alternate = scene(true, [1, 3, 3]);
    for (let i = 28 * stride; i < 48 * stride; i++) blend[i] = (blend[i] + alternate[i]) / 2;
    expect(check(blend)).toBeUndefined();
    const mark = scene();
    mark[offset(34, 41, 6)] += 24;
    expect(check(mark)).toBeUndefined();
  });

  it("holds one-frame changes on either side, the static lead, the seam and both chroma planes", () => {
    for (const index of [
      offset(1, 87, 47), offset(4, 87, 47), offset(7, 77, 89), offset(48, 77, 89),
      offset(21, 88, 14), offset(44, 125, 19), offset(51, 115, 21),
      17 * stride + area + 4, 36 * stride + area * 1.25 + 4,
    ]) {
      const film = scene();
      film[index] += index % stride >= area ? 13 : 72;
      expect(check(film)).toBeUndefined();
    }
    const detail = scene();
    for (let y = 55; y <= 57; y++) detail.fill(54, offset(13, 30, y), offset(13, 33, y));
    expect(check(detail)).toBeUndefined();
  });

  it("holds a delayed edit, a slate flash and a repeat prompt", () => {
    const later = scene();
    later.fill(211, offset(23, 75, 96), offset(23, 140, 96));
    expect(check(later)).toBeUndefined();
    const flash = scene();
    flash.copyWithin(34 * stride, 12 * stride, 13 * stride);
    expect(check(flash)).toBeUndefined();
    vi.spyOn(prompt, "hasRepeatPrompt").mockReturnValue(true);
    expect(check(scene())).toBeUndefined();
  });

  it("requires complete data, regular presentation times and corroborating cues", () => {
    const film = scene();
    expect(check(film.subarray(0, -1))).toBeUndefined();
    expect(check(film.slice(0, 67 * stride), times.slice(0, 67))).toBeUndefined();
    for (const t of [NaN, times[9], times[10] + .02])
      expect(check(film, times.slice().fill(t, 10, 11))).toBeUndefined();
    expect(check(film, times, [1.2, 2.04])).toBeUndefined();
    expect(check(film, times, [1.2, 1.4, 2.8])).toBeUndefined();
    expect(findTakeFrames(film, width, height, times, approximate, { ...rect, width: 1 }, 1.05)).toBeUndefined();
  });
});
