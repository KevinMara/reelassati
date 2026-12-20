import {
  getCaptionPreset,
  type CaptionPreset,
  type CaptionAppearance,
} from "@contracts/editor-presets";
import type { TranscriptSegment } from "@contracts/workspace";
import { assTime, escapeAss } from "./graphic-ass";
import { sideCaptionLayout } from "@contracts/caption-side";
import { numberRevealAt } from "@contracts/number-reveal";
import { captionRuns, captionMotion } from "@contracts/caption-runs";
import { normalizeTranscriptWords } from "@contracts/transcript-timing";
import { captionMotionFrame } from "@contracts/caption-motion";
import { hasCaptionRtl } from "@contracts/caption-bidi";
import {
  editorFont,
  editorFontCssFamily,
  editorFontMetrics,
  missingEditorFontCharacters,
} from "@contracts/editor-fonts";

const assColor = (hex: string) =>
  `&H00${hex.slice(5, 7)}${hex.slice(3, 5)}${hex.slice(1, 3)}`;

/** Settled letters should cost one ASS event, rather than one per video frame. */
function mergeSettledMotionEvents(events: string[]) {
  const rows: string[][] = [];
  const previous = new Map<string, string[]>();
  for (const line of events.join("\n").split("\n")) {
    if (!line) continue;
    const row = line.split(",");
    const key = [row[0], ...row.slice(3)].join(",");
    const last = previous.get(key);
    if (last && last[2] === row[1]) last[2] = row[2];
    else {
      rows.push(row);
      previous.set(key, row);
    }
  }
  return rows.map(row => row.join(","));
}

export function captionAssStyle(
  presetId: string | undefined,
  width: number,
  height: number,
  appearance?: CaptionAppearance
) {
  const p = getCaptionPreset(presetId, appearance);
  const face = editorFont(p.fontId);
  const border = p.background ?? p.outlineColor;
  // libass sizes OS/2 Win ascent + descent, while CSS sizes the em.
  // https://github.com/libass/libass/blob/master/libass/ass_font.c#set_font_metrics
  // DejaVu's legacy compensation remains unchanged for existing projects.
  const fontHeight = face
    ? editorFontMetrics(face.id)!.height
    : p.animation === "motion"
      ? 2384 / 2048
      : 1;
  const vertical =
    p.motion?.verticalAnchor && p.motion.verticalAnchor !== "auto"
      ? p.motion.verticalAnchor
      : p.position;
  const alignment =
    p.animation === "motion"
      ? (vertical === "top" ? 7 : vertical === "center" ? 4 : 1) +
        (p.motion?.anchor === "left" ? 0 : p.motion?.anchor === "right" ? 2 : 1)
      : p.position === "top"
        ? 8
        : 2;
  const fields = `${face?.family ?? "DejaVu Sans"},${((width * p.size * fontHeight) / 100).toFixed(2)},${assColor(p.color)},${assColor(p.color)},${assColor(border)},${assColor(border)},${face ? (face.bold ? -1 : 0) : p.bold ? -1 : 0},${face?.italic ? -1 : 0},0,0,100,100,0,0,${p.background ? 3 : 1},${((width * p.outline) / 100).toFixed(2)},0,${alignment},${Math.round(width * 0.08)},${Math.round(width * 0.08)},${Math.round((height * p.margin) / 100)}`;
  // Encoding -1 enables automatic paragraph direction and whole-text shaping in libass.
  return `Style: Caption,${fields},1\nStyle: CaptionBidi,${fields},-1`;
}

/** Arithmetic on a moved cue can put an exact edge a few floating-point
 * increments past the frame. Only project those near-equalities for display.
 * Retain measured sub-frame times and the original transcript for editing. */
export function captionFrameTime(time: number, fps: number) {
  const edge = Math.round(time * fps) / fps;
  return Math.abs(time - edge) <= Number.EPSILON * 4 * Math.max(1, Math.abs(time))
    ? edge
    : time;
}

export function captionOnFrameGrid(segment: TranscriptSegment, fps: number) {
  const start = captionFrameTime(segment.start, fps);
  const end = captionFrameTime(segment.end, fps);
  const words = normalizeTranscriptWords(segment.text, segment.words);
  if (!words) return { ...segment, start, end };
  return {
    ...segment, start, end,
    words: words.map(w => ({
      ...w,
      start: captionFrameTime(w.start, fps),
      end: captionFrameTime(w.end, fps),
    })),
  };
}

export function captionAssEvents(
  segments: readonly TranscriptSegment[],
  presetId: string | undefined,
  duration: number,
  appearance?: CaptionAppearance,
  options: { width?: number; height?: number; frameRate?: number } = {}
) {
  const preset = getCaptionPreset(presetId, appearance);
  const visibleSegments = segments.filter(
    s =>
      Number.isFinite(s.start) &&
      Number.isFinite(s.end) &&
      s.text.trim() &&
      s.end > Math.max(0, s.start) &&
      s.start < duration
  );
  if (
    visibleSegments.some(
      s =>
        missingEditorFontCharacters(
          preset.fontId,
          preset.uppercase ? s.text.toUpperCase() : s.text
        ).length
    )
  )
    throw new Error(
      "This font does not support all caption characters. Choose another font."
    );
  const fps = options.frameRate ?? 30;
  // Timeline preview samples at frame / fps. Exact boundaries can round up
  // on multiplication, so compare on the same clock before advancing.
  const frameAt = (t: number) => {
    const n = Math.floor(t * fps);
    return n / fps < t ? n + 1 : n;
  };
  // ASS accepts centiseconds. At the supported rates, a mark strictly
  // between adjacent frames avoids both nearest-tick drift and millisecond
  // truncation in libass. Keep free-time ASS output for callers with no fps.
  const onGrid = options.frameRate !== undefined && fps > 0 && fps < 100;
  const stamp = (mark: number) =>
    onGrid ? Math.max(0, Math.ceil((mark * 100) / fps) - 1) / 100 : mark;
  return visibleSegments
    .flatMap(segment => {
      const s = onGrid ? captionOnFrameGrid(segment, fps) : segment;
      const layout = options.width && options.height
        ? sideCaptionLayout(segment, preset, visibleSegments) : undefined;
      const style = hasCaptionRtl(s.text) ? "CaptionBidi" : "Caption";
      const start = Math.max(0, s.start),
        end = Math.min(duration, s.end);
      const words =
        preset.animation !== "none"
          ? normalizeTranscriptWords(s.text, s.words)
          : undefined;
      const first = frameAt(start);
      const last = frameAt(end);
      const forcesFrames = words && [
        "word-pulse", "word-pop", "word-slide", "word-fade", "word-type", "motion",
      ].includes(preset.animation);
      const boundaries = [start, end, ...(words
        ?.flatMap(w => [w.start, w.end])
        .filter(t => t > start && t < end) ?? [])];
      const reveal = numberRevealAt(s);
      if (reveal != null && reveal > start && reveal < end) boundaries.push(reveal);
      const marks = new Set(boundaries.map(t =>
        onGrid ? frameAt(t) : Math.round(t * 100) / 100
      ));
      if (forcesFrames) {
        for (let n = first; n < last; n++)
          marks.add(onGrid ? n : Math.floor((n / fps) * 100 + 1e-7) / 100);
      }
      const points = [...marks].sort((a, b) => a - b);
      const events = points.slice(0, -1).map((mark, i) => {
        const a = stamp(mark), b = stamp(points[i + 1]);
        const time = onGrid ? mark / fps : (a + b) / 2;
        const frame = captionMotionFrame(s, preset, time, fps);
        if (frame && options.width && options.height) {
          const width = options.width,
            height = options.height;
          const anchor =
            width *
            (frame.anchor === "left"
              ? 0.08
              : frame.anchor === "right"
                ? 0.92
                : 0.5);
          const top =
            frame.verticalAnchor === "center"
              ? height / 2 - (frame.height * width) / 200
              : frame.verticalAnchor === "top"
                ? (height * preset.margin) / 100
                : height * (1 - preset.margin / 100) -
                  (frame.height * width) / 100;
          return frame.units
            .filter(unit => unit.opacity > 0)
            .map(unit => {
              const alpha = Math.round((1 - unit.opacity) * 255)
                .toString(16)
                .padStart(2, "0");
              const scale = (unit.scale * 100).toFixed(3);
              const position = `\\an4\\pos(${(anchor + (unit.x * width) / 100).toFixed(2)},${(top + (unit.y * width) / 100).toFixed(2)})`;
              const tags = `${position}\\fscx${scale}\\fscy${scale}\\alpha&H${alpha}&`;
              const text = escapeAss(unit.text);
              const glow =
                unit.glow > 0
                  ? `Dialogue: 99999,${assTime(a)},${assTime(b)},${style},,0,0,0,,{${tags}\\c${assColor(preset.activeColor)}&\\3c${assColor(preset.activeColor)}&\\bord${((unit.glow * width) / 200).toFixed(2)}\\blur${((unit.glow * width) / 100).toFixed(2)}}${text}\n`
                  : "";
              return `${glow}Dialogue: 100000,${assTime(a)},${assTime(b)},${style},,0,0,0,,{${tags}\\c${assColor(unit.color)}&\\blur${((unit.blur * width) / 100).toFixed(2)}}${text}`;
            })
            .join("\n");
        }
        const text = layout ? escapeAss(layout.text) : captionRuns(s, preset, time)
          .map(run =>
            run.hidden
              ? `{\\alpha&HFF&}${escapeAss(run.text)}{\\alpha&H00&}`
              : run.active
                ? `{\\c${assColor(preset.activeColor)}&}${escapeAss(run.text)}{\\c${assColor(preset.color)}&}`
                : escapeAss(run.text)
          )
          .join("");
        const motion = captionMotion(s, preset, time, fps);
        const scale = (motion.scale * 100).toFixed(3);
        const alpha = Math.round((1 - motion.opacity) * 255)
          .toString(16)
          .padStart(2, "0");
        const position = layout && options.width && options.height
          ? `\\an${layout.side === "left" ? 4 : 6}\\q2\\pos(${(options.width * (layout.side === "left" ? layout.inset : 100 - layout.inset) / 100).toFixed(2)},${(options.height * layout.center / 100).toFixed(2)})`
          : options.width && options.height && preset.animation === "word-slide"
            ? `\\pos(${(options.width / 2).toFixed(2)},${(options.height * (preset.position === "top" ? preset.margin / 100 : 1 - preset.margin / 100) + (motion.y * options.width) / 100).toFixed(2)})`
            : "";
        return text
          ? `Dialogue: 100000,${assTime(a)},${assTime(b)},${style},,0,0,0,,{\\fscx${scale}\\fscy${scale}\\alpha&H${alpha}&${position}}${text}`
          : "";
      });
      return preset.animation === "motion"
        ? mergeSettledMotionEvents(events)
        : events;
    })
    .join("\n");
}

/** Percentage units refer to the video canvas, not the application viewport. */
export function captionTextCss(p: CaptionPreset) {
  const face = editorFont(p.fontId);
  return {
    color: p.color,
    fontFamily: face
      ? `"${editorFontCssFamily(face.id)}"`
      : '"Editor Sans", "DejaVu Sans", sans-serif',
    fontSize: `${p.size}cqw`,
    fontWeight: face ? 400 : p.bold ? 700 : 400,
    fontSynthesis: face ? "none" : undefined,
    fontKerning: face ? ("none" as const) : undefined,
    // libass retains standard/contextual shaping. Disabling it only in CSS
    // changes script-face outlines and widths (for example Great Vibes).
    fontVariantLigatures: face ? "normal" : undefined,
    fontFeatureSettings: face ? "normal" : undefined,
    letterSpacing: face ? "normal" : undefined,
    lineHeight: face ? editorFontMetrics(face.id)!.height : 1.2,
    background: p.background,
    padding: p.background ? `${p.outline}cqw` : undefined,
    WebkitTextStroke: p.background
      ? undefined
      : `${p.outline}cqw ${p.outlineColor}`,
    paintOrder: "stroke fill" as const,
    whiteSpace: "pre" as const,
  };
}
