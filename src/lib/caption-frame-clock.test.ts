import { describe, expect, it } from "vitest";
import { captionMotion, captionRuns } from "@contracts/caption-runs";
import { getCaptionPreset } from "@contracts/editor-presets";
import { exportFrameRates } from "@contracts/export-settings";
import { captionAssEvents } from "./caption-rendering";

function milliseconds(stamp: string) {
  const [hours, minutes, seconds, cs] = stamp.split(/[:.]/).map(Number);
  return ((hours * 60 + minutes) * 60 + seconds) * 1000 + cs * 10;
}

function rendered(ass: string, rate: number) {
  const lines = ass.split("\n").filter(Boolean).map(line => {
    const [, from, to] = line.split(",");
    const start = milliseconds(from), end = milliseconds(to);
    if (end <= start) throw Error("Empty caption event");
    return { start, end, line };
  });
  return (frame: number) => {
    // The shipped renderer can truncate fractional milliseconds.
    const ms = Math.floor(frame * (1 / rate) * 1000);
    return lines.filter(event => event.start <= ms && ms < event.end)
      .map(event => event.line);
  };
}

describe.each(exportFrameRates)("caption export at %i fps", rate => {
  const canvas = { width: 640, height: 360, frameRate: rate };

  it("uses the first eligible frame at both ends, including exact, off-grid and sub-frame events", () => {
    const cues = Array.from({ length: 11 * rate }, (_, n) => ({
      id: String(n), text: "Frame " + n, start: n / rate, end: (n + 1) / rate,
    })).filter((_, n) => n % 2 === 1);
    const saved = structuredClone(cues);
    const display = rendered(captionAssEvents(cues, "classic", 11, undefined, canvas), rate);
    for (let n = 0; n < 11 * rate; n++) {
      const expected = n % 2 ? ["Frame " + n] : [];
      expect(display(n).map(line => line.split("}").at(-1))).toEqual(expected);
    }
    expect(cues).toEqual(saved);
    const narrow = rendered(captionAssEvents([
      { id: "a", start: 0.1 / rate, end: 0.9 / rate, text: "Never" },
      { id: "b", start: 1.99 / rate, end: 2.01 / rate, text: "Brief" },
      { id: "c", start: 3.01 / rate, end: 5 / rate, text: "After" },
    ], "classic", 1, undefined, canvas), rate);
    expect([0, 1, 2, 3, 4, 5].map(n => narrow(n).map(line => line.split("}").at(-1))))
      .toEqual([[], [], ["Brief"], [], ["After"], []]);
  });

  it("keeps moved frame edges stable without rounding a real sub-frame offset", () => {
    const text = "One two";
    const start = 2 + Number.EPSILON * 2;
    const edge = 3 + Number.EPSILON * 2;
    const end = 4 + Number.EPSILON * 4;
    const cue = {
      id: "moved", text, start, end,
      words: [{ text: "One", start, end: edge }, { text: "two", start: edge, end }],
    };
    const saved = structuredClone(cue);
    const still = rendered(captionAssEvents([cue], "classic", 5, undefined, canvas), rate);
    const words = rendered(captionAssEvents([cue], "classic", 5, { animation: "word-only" }, canvas), rate);
    expect(still(2 * rate)[0]).toContain(text);
    expect(words(2 * rate)[0]).toContain("One");
    expect(words(3 * rate)[0]).toContain("two");
    expect(still(4 * rate)).toEqual([]);
    expect(words(4 * rate)).toEqual([]);
    expect(cue).toEqual(saved);
    const late = rendered(captionAssEvents([
      { id: "late", text, start: 2 + 1e-9, end: 4 + 1e-9 },
    ], "classic", 5, undefined, canvas), rate);
    expect(late(2 * rate)).toEqual([]);
    expect(late(2 * rate + 1)[0]).toContain(text);
    expect(late(4 * rate)[0]).toContain(text);
    expect(late(4 * rate + 1)).toEqual([]);
  });

  it("reads words and animated glyphs at preview time without changing measured speech", () => {
    const cue = {
      id: "cue", start: 0, end: 1, text: "One two",
      words: [
        { text: "One", start: 3 / rate, end: 6 / rate },
        { text: "two", start: 7.01 / rate, end: 14 / rate },
      ],
    };
    const saved = structuredClone(cue);
    for (const animation of ["word-only", "word-fade", "word-type"] as const) {
      const preset = getCaptionPreset("classic", { animation });
      const display = rendered(captionAssEvents([cue], "classic", 1, { animation }, canvas), rate);
      for (let n = 0; n <= 14; n++) {
        const time = n / rate;
        const expected = captionRuns(cue, preset, time).map(r => r.text).join("");
        const lines = display(n);
        expect(lines.length).toBe(expected ? 1 : 0);
        if (!expected) continue;
        expect(lines[0].split(",,0,0,0,,")[1].replace(/\{[^}]*\}/g, "")).toBe(expected);
        const { opacity } = captionMotion(cue, preset, time, rate);
        const alpha = Math.round((1 - opacity) * 255).toString(16).padStart(2, "0");
        expect(lines[0]).toContain("\\alpha&H" + alpha + "&");
      }
    }
    expect(cue).toEqual(saved);
  });
});
