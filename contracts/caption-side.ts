import { captionLineWidth, captionLines, type CaptionPreset } from "./editor-presets";
import type { TranscriptSegment } from "./workspace";

export type CaptionSide = "left" | "right";

/** One opt-in, physical side. Leave the transcript, word clocks, SRT and
 * global caption preset untouched. Reserve the middle of the picture. */
export function sideCaptionLayout(
  row: TranscriptSegment,
  preset: CaptionPreset,
  cues: readonly TranscriptSegment[],
  side = row.captionSide
) {
  if ((side !== "left" && side !== "right") || !row.id || !row.text.trim() ||
      row.text.length > 150 || row.numberReveal || preset.animation !== "none" ||
      preset.fontId || preset.background || preset.size > 5.5 || preset.outline > 0.65 ||
      cues.some(other => other.id !== row.id && other.start < row.end &&
        row.start < other.end && other.text.trim())) return;
  const source = captionLines(row.text, preset);
  // Never split a word merely to force a side placement. Preserve line breaks.
  if (source.replace(/\s+/gu, " ").trim() !== (preset.uppercase ? row.text.toUpperCase() : row.text).replace(/\s+/gu, " ").trim()) return;
  for (const limit of [30, 35]) {
    const lines: string[] = [];
    let tooWide = false;
    for (const paragraph of source.split("\n")) {
      let line = "";
      for (const word of paragraph.split(/\s+/u)) {
        const next = line ? line + " " + word : word;
        if (captionLineWidth(next, preset) > limit) {
          if (captionLineWidth(word, preset) > limit) {
            tooWide = true;
            break;
          }
          if (line) lines.push(line);
          line = word;
        } else line = next;
      }
      if (tooWide) break;
      if (line) lines.push(line);
    }
    if (!tooWide && lines.length && lines.length <= 3) {
      return {
        side, text: lines.join("\n"), inset: 8.6, center: 58,
        width: Math.max(...lines.map(line => captionLineWidth(line, preset))),
        height: lines.length * 1.2 * preset.size,
      };
    }
  }
}

/** Reserve the entire reflowed block, outline and one percent of the
 * picture width for font differences between preview and the movie. */
export function sideCaptionBounds(
  layout: NonNullable<ReturnType<typeof sideCaptionLayout>>,
  preset: CaptionPreset,
  canvas: { width: number; height: number }
) {
  const unit = canvas.width / 100;
  const pad = (preset.outline + 1) * unit;
  const width = layout.width * unit;
  const height = layout.height * unit;
  const x = layout.side === "left" ? layout.inset * unit
    : canvas.width - layout.inset * unit - width;
  const y = canvas.height * layout.center / 100 - height / 2;
  return { x: x - pad, y: y - pad, width: width + 2 * pad, height: height + 2 * pad };
}

/** Restore presentation only on an unambiguous canonical match. Omitted
 * values reset the row. This field is outside speech provenance hashes. */
export function withCaptionSides(rows: TranscriptSegment[], supplied: unknown) {
  if (!Array.isArray(supplied)) return rows;
  const unique = new Map<string, TranscriptSegment | undefined>();
  for (const value of supplied) {
    if (typeof value?.id !== "string") continue;
    unique.set(value.id, unique.has(value.id) ? undefined : value);
  }
  return rows.map(row => {
    const hint = unique.get(row.id);
    if (!hint || (hint.captionSide !== "left" && hint.captionSide !== "right") ||
        hint.text !== row.text || hint.start !== row.start || hint.end !== row.end ||
        hint.sourceClipId !== row.sourceClipId) return row;
    return { ...row, captionSide: hint.captionSide };
  });
}
