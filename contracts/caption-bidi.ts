import bidiFactory from "bidi-js";

const bidi = bidiFactory();

/** Only bidirectional cues need the extra shaping and positioning work. */
export function hasCaptionRtl(text: string) {
  for (const char of text) {
    if (/^(?:R|AL|AN|RLE|RLO|RLI|FSI)$/u.test(bidi.getBidiCharTypeName(char)))
      return true;
  }
  return false;
}

/** Place whole units in visual order, but keep the result indexed by speech
 * order. The browser and libass still shape the glyphs inside each unit. */
export function captionBidiPositions(
  line: string,
  parts: readonly string[],
  widths: readonly number[]
) {
  const levels = bidi.getEmbeddingLevels(line);
  const unitAt = new Array<number>(line.length);
  let offset = 0;
  const positions = parts.map((part, index) => {
    const level =
      parts.length === 1 ? levels.paragraphs[0].level : levels.levels[offset];
    unitAt.fill(index, offset, offset + part.length);
    offset += part.length;
    const direction: "rtl" | "ltr" = level % 2 ? "rtl" : "ltr";
    return { direction, x: 0 };
  });
  const visual = bidi.getReorderedIndices(line, levels);
  let x = 0;
  for (const index of new Set(visual.map(i => unitAt[i]))) {
    positions[index].x = x;
    x += widths[index];
  }
  return positions;
}
