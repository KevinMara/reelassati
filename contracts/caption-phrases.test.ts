import { describe, expect, it } from "vitest";
import { captionRuns } from "./caption-runs";
import {
  captionLines,
  captionLineWidth,
  getCaptionPreset,
  type CaptionPreset,
} from "./editor-presets";
import type { TranscriptSegment } from "./workspace";

const preset = getCaptionPreset("classic", {
  wrap: "phrase-v1",
  fontId: "roboto-bold", size: 6.2, margin: 17, maxCharacters: 38,
  position: "top", outline: 0.14,
});

function show(text: string, style: CaptionPreset = preset, extra: Partial<TranscriptSegment> = {}) {
  const cue = { id: "speech", text, start: 0, end: 3, ...extra };
  const saved = structuredClone(cue);
  const wrapped = captionRuns(cue, style, 0.5).map(r => r.text).join("");
  expect(cue).toEqual(saved);
  return wrapped;
}

describe("conservative two-line phrase wrapping", () => {
  it("does not reflow an existing project or guess a future format", () => {
    const text = "Yo nací en los Estados Unidos,";
    for (const wrap of [undefined, "unknown" as never]) {
      const style = getCaptionPreset("classic", { ...preset, wrap });
      expect(show(text, style)).toBe(captionLines(text, style));
      expect(show(text, style)).not.toBe(show(text));
    }
  });
  it.each([
    ["Yo nací en los Estados Unidos,", "Yo nací en\nlos Estados Unidos,"],
    ["pero mi madre es boliviana,", "pero mi madre\nes boliviana,"],
    ["cuando hay dos idiomas en la familia", "cuando hay dos idiomas\nen la familia"],
    ["los hijos aprender el idioma de", "los hijos aprender\nel idioma de"],
    ["We drove to New York City today", "We drove to\nNew York City today"],
    ["La nostra cucina è importante", "La nostra cucina\nè importante"],
  ])("moves whole words only for %s", (text, expected) => {
    const words = text.split(" ").map((word,i) => ({
      text: word, start: i / 4, end: (i+1) / 4,
    }));
    expect(show(text, preset, { words })).toBe(expected);
    const width = (t: string) => Math.max(...t.split("\n").map(line => captionLineWidth(line, preset)));
    expect(width(expected)).toBeLessThan(width(captionLines(text, preset)));
    expect(expected.replace("\n", " ")).toBe(text);
  });

  it("preserves authored breaks, script changes, punctuation and timing controls", () => {
    for (const text of [
      "Yo nací en los Estados\nUnidos,",
      "Siempre hemos tenido español\nhablado en la casa",
      "Yo nací en los Estados Unidos,\nantes de eso",
      "Yo nací en los Estados\r\nUnidos,",
      "Yo nací en los Estados\u00a0Unidos,",
      "I live in 日本 New York City", "私はأحبك هنا", "العربية هنا و هناك",
      "Città di Ελληνικά oggi", "The workers from St. Louis",
      "I was born in 🇺🇸 today", "The day is 2026-03-24", "Ana María de la Cruz",
    ]) expect(show(text)).toBe(captionLines(text, preset));
    const text = "Yo nací en los Estados Unidos,";
    for (const extra of [
      { captionSide: "left" as const }, { emphasis: true },
      { numberReveal: { text: "Unidos", phase: 0.65 } },
    ]) expect(show(text, preset, extra)).toBe(captionLines(text, preset));
    for (const style of [
      { ...preset, background: "#111111" }, { ...preset, uppercase: true },
      { ...preset, animation: "active-word" as const },
    ]) expect(show(text, style)).toBe(captionLines(text, style));
  });

  it("keeps all shorter character limits, widths and cue contents", () => {
    for (const text of [
      "Los visitantes de San Francisco", "We saw her in New York City",
      "The longest sign in Lower Manhattan", "La nostra cucina è importante",
    ]) {
      for (const maxCharacters of [12, 14, 16, 20, 38]) {
        const style = { ...preset, maxCharacters };
        const before = captionLines(text, style).split("\n");
        const after = show(text, style).split("\n");
        expect(after).toHaveLength(before.length);
        expect(after.join(" ")).toBe(before.join(" "));
        for (const line of after) {
          expect(Array.from(line).length).toBeLessThanOrEqual(maxCharacters);
          expect(captionLineWidth(line, style)).toBeLessThanOrEqual(76);
        }
      }
    }
  });
});
