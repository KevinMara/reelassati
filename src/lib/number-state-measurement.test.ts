import { expect, it } from "vitest";
import { firstChangedFrame, quietWindow, strokeEdge } from "./measure-label-changes";
import { pcmWaveform } from "./timeline-media";

function frame(time: number, kind = "line") {
  const width = 90, height = 60;
  const pixels = new Uint8ClampedArray(width * height * 4);
  const y0 = kind === "border" ? 0 : 34;
  const rows = kind === "block" ? 25 : 4;
  for (let y = y0; y < y0 + rows; y++) {
    for (let x = 14; x < (kind === "dash" ? 27 : 74); x++) {
      if (kind !== "clear") pixels[4 * (y * width + x)] = 235;
    }
  }
  return { time, pixels, width };
}

function samples(kind = "line") {
  return Array.from({ length: 12 }, (_, i) =>
    frame(i / 10, i < 6 || (kind === "flash" && i > 6) ? "clear" : kind));
}

it("brackets a persistent thin horizontal change and finds its first source frame", () => {
  const edge = strokeEdge(samples())!;
  expect([edge.before.time, edge.after.time]).toEqual([.5, .6]);
  expect(firstChangedFrame(edge, [frame(.54, "clear"), frame(.58)])).toBe(.58);
  expect(firstChangedFrame(edge, [frame(.53), frame(.56, "clear")])).toBeUndefined();
});

it.each(["block", "dash", "border", "flash", "clear"])(
  "rejects %s as evidence of a crossed-out field", kind => {
    expect(strokeEdge(samples(kind))).toBeUndefined();
  }
);

it("rejects mismatched geometry and incomplete sampling", () => {
  const frames = samples();
  frames[6].width++;
  expect(strokeEdge(frames)).toBeUndefined();
  expect(strokeEdge(samples().slice(4, 9))).toBeUndefined();
  const gap = samples();
  gap[8].time += .3;
  expect(strokeEdge(gap)).toBeUndefined();
});

it("measures a bounded quiet interval and stops at either channel's first sound", () => {
  const left = new Float32Array(24000), right = left.slice();
  left[12000] = .2;
  right[12000] = -.2;
  const wave = pcmWaveform([left, right], 8000);
  expect(quietWindow(wave, 1, 3)).toBeCloseTo(1.5, 6);
  expect(quietWindow(wave, 1, 1.3)).toBe(1.3);
  expect(quietWindow(wave, 1.5, 3)).toBeUndefined();
  expect(quietWindow(wave, 1.53, 3)).toBeUndefined();
  expect(quietWindow(wave, 1.8, 3)).toBeCloseTo(2.8, 6);
});

it("withholds evidence for a short gap, coarse clocks or invalid peaks", () => {
  const peaks = new Float32Array(180);
  for (const amplitude of [.02, NaN, -1, Infinity]) {
    peaks[63] = amplitude;
    expect(quietWindow({ duration: 3, peaks }, 1, 3)).toBeUndefined();
  }
  expect(quietWindow({ duration: 3, peaks: new Float32Array(80) }, 1, 3)).toBeUndefined();
  expect(quietWindow({ duration: 3, peaks: new Float32Array(0) }, 1, 3)).toBeUndefined();
  expect(quietWindow({ duration: 3, peaks }, 1, 4)).toBeUndefined();
});
