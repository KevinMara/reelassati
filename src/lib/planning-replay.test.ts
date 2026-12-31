import { describe, expect, it } from "vitest";
import { encodeEditRequest, STILL_COUNT, type PlannerStill } from "@contracts/planning-footage";
import { foregroundBox } from "./foreground-box";
import { statePixels } from "./planning-state-change";
import { replayMargins, replaySamples } from "./planning-replay";

const paint = (color: (x: number, y: number) => number[]) => {
  const pixels = new Uint8Array(48 * 48 * 3);
  for (let y = 0; y < 48; y++)
    for (let x = 0; x < 48; x++) pixels.set(color(x, y), (y * 48 + x) * 3);
  return pixels;
};
const card = (width: number) => paint((x, y) => {
  const n = x > 10 && x <= 10 + width && y >= 30 && y < 35 ? 25 : 225;
  return [n, n, n];
});
const scene = (state: number, filled = false) => paint((x, y) => {
  const n = (x + y) % 2 ? 80 : 0;
  if (x >= 4 && x < 19 && y >= 6 && y < 19) {
    const t = filled ? 0 : n;
    return state === 0 ? [t, 160 + t, 80] :
      state === 1 ? [160 + t, t, 80] : [70, t, 160 + t];
  }
  return [100 + n, 140, 180 - n];
});
const a = card(13), b = card(5), setup = scene(0), shifted = scene(1), middle = scene(2);
const pictures = [
  a, a, setup, setup, shifted, shifted,
  b, b, b, setup, setup, middle, shifted, shifted, shifted, shifted, setup, setup,
];
const frames = pictures.map((_, i) => ({ sourceTime: 0.06 + i * 0.85 }));
const times = (slots: number[]) => slots.map(i => frames[i].sourceTime);

describe("sampled repeated appearances", () => {
  it("uses only the given PTS for two matching sequences and their distinct intermediate view", () => {
    const expected = { earlier: times([0, 2, 4, 5]), later: times([6, 9, 11, 12, 15, 17]) };
    expect(replaySamples(frames, pictures)).toEqual(expected);
    const inverted = pictures.map(p => p.map(n => 255 - n));
    expect(replaySamples(frames, inverted)).toEqual(expected);
    const mirrored = pictures.map(p => paint((x, y) => {
      const i = (y * 48 + 47 - x) * 3;
      return [...p.slice(i, i + 3)];
    }));
    expect(replaySamples(frames, mirrored)).toEqual(expected);
  });
  it("rejects static slides, a repeating template, flat badge, dissolve and incomplete return", () => {
    const blend = shifted.map((v, i) => (v + setup[i]) / 2);
    const replace = (before: Uint8Array, after: Uint8Array) =>
      pictures.map(p => p === before ? after : p);
    for (const frameset of [
      pictures.map(p => p === a || p === b ? p : setup),
      replace(a, b), replace(b, b.map(() => 0)),
      replace(shifted, scene(1, true)), replace(middle, blend),
      replace(middle, setup), replace(middle, shifted),
      pictures.map((p, i) => i >= 16 ? shifted : p),
      pictures.map((p, i) => i === 9 ? middle : p),
      pictures.map((p, i) => i === 4 ? middle : p),
      pictures.map((p, i) => i === 13 ? middle : p),
      pictures.map((p, i) => i === 10 ? p.map(n => 255 - n) : p),
      pictures.map((p, i) => i === 12 ? p.slice(0, -1) : p),
    ]) expect(replaySamples(frames, frameset)).toBeUndefined();
  });
  it("ignores incomplete, stalled, disordered or sparse clocks", () => {
    expect(replaySamples(frames.slice(1), pictures.slice(1))).toBeUndefined();
    for (const t of [NaN, -0.5, 0.06, 0, 2.73])
      expect(replaySamples(frames.map((f, i) => i === 1 ? { sourceTime: t } : f), pictures))
        .toBeUndefined();
  });
  it("fits after all pictures, observations and history, or leaves the prior request intact", () => {
    const replay = replaySamples(frames, pictures);
    const original: PlannerStill[] = frames.map(({ sourceTime }) => ({
      clipId: "view", sourceTime, url: "jpeg" + sourceTime,
    }));
    const stills = original.map((f, i) => i === STILL_COUNT - 1 ? { ...f, replay } : f);
    const input = {
      sourceStills: stills, sourceMode: "timed-frames", graphicRequest: "", contactPeaks: [0.2],
      command: "家", project: { revisions: [], transcript: [] },
    };
    const encode = (padding: number, sourceStills = stills) =>
      encodeEditRequest({ ...input, sourceStills, command: input.command + "x".repeat(padding) }, "id");
    const length = (s: string) => new TextEncoder().encode(s).length;
    const exact = 2_000_000 - length(encode(0));
    const full = encode(exact), body = JSON.parse(full);
    expect(length(full)).toBe(2_000_000);
    expect(body.sourceStills).toEqual(original);
    expect(body.sampledReplay).toEqual({ clipId: "view", ...replay });
    expect(body.contactPeaks).toEqual(input.contactPeaks);
    expect(encode(exact + 1) === encode(exact + 1, original)).toBe(true);
    expect(JSON.parse(encode(0, stills.slice(1))).sampledReplay).toBeUndefined();
    expect(JSON.parse(encode(0, [{ ...stills[0], clipId: "other" }, ...stills.slice(1)]))
      .sampledReplay).toBeUndefined();
    for (const patch of [{ sourceMode: undefined }, { graphicRequest: "Keep it exactly as it is" }])
      expect(JSON.parse(encodeEditRequest({ ...input, ...patch }, "id")).sampledReplay).toBeUndefined();
    expect(stills.at(-1)?.replay).toBe(replay);
  });
});

describe("separate picture evidence when a setup is missing", () => {
  const end = setup.map((n, k) => {
    const i = Math.floor(k / 3);
    return i % 48 >= 30 && i % 48 < 39 && i > 24 * 48 && i < 32 * 48 ? 255 - n : n;
  });
  const third = card(19);
  const fragments = [
    a, setup, end, b, b, shifted, shifted,
    third, third, setup, setup, middle, shifted, shifted, shifted, shifted, end, end,
  ];
  it("reports a distinct first pair without inventing a lead-in for the middle view", () => {
    expect(replaySamples(frames, fragments)).toEqual({
      earlier: times([0, 1, 2, 3, 5, 6]), later: times([7, 9, 11, 12, 15, 17]),
    });
  });
  it("needs both end matches and three distinct cards", () => {
    for (const [index, replacement] of [[0, third], [0, b], [1, shifted], [2, setup],
      [2, middle], [5, setup], [6, middle], [17, setup]] as const) {
      expect(replaySamples(frames, fragments.map((p, i) => i === index ? replacement : p)))
        .toBeUndefined();
    }
  });
});

describe("a changed marking over a returning scene", () => {
  const returning = paint((x, y) => {
    const i = (y * 48 + x) * 3;
    if (x >= 4 && x < 19 && y >= 6 && y < 19)
      return [setup[i], 100, 180];
    return [...setup.slice(i, i + 3)];
  });
  function sample(p: Uint8Array, mark: number, bottom = false) {
    const w = 144, h = 144;
    const data = new Uint8ClampedArray(w * h * 4);
    for (let y = 0; y < h; y++)
      for (let x = 0; x < w; x++) {
        const i = (Math.floor(y / 3) * 48 + Math.floor(x / 3)) * 3;
        const row = bottom ? h - 1 - y : y;
        const offset = (y * w + x) * 4;
        if (row >= 15) data.set(p.subarray(i, i + 3), offset);
        else if (row >= 4 && row < 8 && x >= mark && x < mark + 18)
          data.set([220, 100, 90], offset);
        data[offset + 3] = 255;
      }
    const ctx = { canvas: { width: w, height: h } } as CanvasRenderingContext2D;
    const image = { data } as ImageData;
    // Sharing a readback must work without any additional canvas calls.
    foregroundBox(ctx, image);
    return { rgb: statePixels(ctx, image), margin: replayMargins(w, h, data)! };
  }
  function labelled(bottom = false) {
    const left = sample(setup, 23, bottom), right = sample(setup, 85, bottom);
    const step = sample(middle, 85, bottom), result = sample(shifted, 85, bottom);
    const back = sample(returning, 85, bottom);
    return [left, left, left, sample(shifted, 23, bottom),
      right, right, right, step, result, result, result, result, result, back, right, right, right, right];
  }
  const check = (set: ReturnType<typeof labelled>) =>
    replaySamples(frames, set.map(f => f.rgb), set.map(f => f.margin));
  it("reports the observed similarity to each distinct phase with a top or bottom marking", () => {
    for (const bottom of [true, false]) {
      const strip = labelled(bottom);
      for (const index of [7, 8, 13]) {
        const moved = strip.map((f, i) => i === 3 ? { ...f, rgb: strip[index].rgb } : f);
        expect(check(moved)).toEqual({
          earlier: times([0, 3]), later: times([4, 7, 8, 12, 13, 17]),
          resembles: frames[index].sourceTime,
        });
      }
    }
  });
  it("rejects static graphics, repeating or conflicting marks and ambiguous phase matches", () => {
    const strip = labelled();
    const [left] = strip, right = strip[4];
    for (const set of [
      strip.map(f => ({ ...f, rgb: left.rgb })),
      strip.map(f => ({ ...f, margin: right.margin })),
      strip.map((f, i) => i === 9 ? { ...f, margin: left.margin } : f),
      strip.map((f, i) => i === 3 ? left : f),
      strip.map((f, i) => i === 7 ? right : f),
      strip.map((f, i) => i === 13 ? right : f),
      strip.map((f, i) => i === 13 || i === 7 ? { ...f, rgb: strip[3].rgb } : f),
      strip.map((f, i) => i >= 13 ? strip[8] : f),
      strip.slice().reverse(),
    ]) expect(check(set)).toBeUndefined();
    expect(replaySamples(frames, strip.map(f => f.rgb))).toBeUndefined();
    expect(replayMargins(180, 120, new Uint8ClampedArray(180 * 120 * 4))).toBeUndefined();
  });
});
