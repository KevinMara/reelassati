import {
  captionLines,
  captionLineWidth,
  getCaptionPreset,
} from "./editor-presets";
import { graphicFrame, type MotionGraphic } from "./motion-graphics";
import { editorFontMetrics } from "./editor-fonts";
/** The bundled font metrics decide graphic line breaks for both CSS and ASS. */
export function graphicTextLines(text: string, size: number, fontId?: string) {
  return captionLines(
    text,
    { ...getCaptionPreset("classic"), size, fontId, maxCharacters: 1000 },
    { avoidWidows: false }
  );
}

export type GraphicPoint = [number, number];
/** Shape controls use canvas-width units. Only omitted legacy highlight height
 * follows canvas height; storing an explicit height makes it aspect independent. */
export function graphicShapeDimensions(
  g: MotionGraphic,
  canvasHeightToWidth = 1
) {
  const ratio =
    Number.isFinite(canvasHeightToWidth) && canvasHeightToWidth > 0
      ? canvasHeightToWidth
      : 1;
  return {
    width: g.width ?? (g.kind === "highlight" ? 40 : 30),
    height: g.height ?? (g.kind === "highlight" ? 15 * ratio : 12),
    strokeWidth: g.strokeWidth ?? (g.kind === "highlight" ? 0.42 : 0),
  };
}

export function graphicCardLayout(
  text: string,
  size: number,
  padding = 1.5,
  secondaryText = "",
  fontId?: string
) {
  const metrics = editorFontMetrics(fontId);
  const lineHeight = size * (metrics?.height ?? 1.2);
  const lines = graphicTextLines(text, size, fontId).split("\n");
  const secondaryLines = secondaryText
    ? graphicTextLines(secondaryText, size * 0.6, fontId).split("\n")
    : [];
  const width =
    Math.max(
      size,
      ...lines.map(
        line =>
          captionLineWidth(line, { ...getCaptionPreset(), size, fontId }) * 1.08
      ),
      ...secondaryLines.map(
        line =>
          captionLineWidth(line, {
            ...getCaptionPreset(),
            size: size * 0.6,
            fontId,
          }) * 1.08
      )
    ) +
    padding * 2;
  const secondaryLineHeight = metrics ? lineHeight * 0.6 : size * 0.72;
  const secondaryHeight = secondaryLines.length * secondaryLineHeight;
  const secondaryY = (lines.length * lineHeight + secondaryLineHeight) / 2;
  return {
    lines,
    lineHeight,
    secondaryLineHeight,
    baseline: metrics ? (size * (metrics.ascent - metrics.descent)) / 2 : 0,
    width,
    height: lines.length * lineHeight + padding * 2 + secondaryHeight,
    secondaryLines,
    secondaryHeight,
    secondaryY,
    centerY: secondaryHeight / 2,
  };
}

/** Geometry uses percentages of canvas WIDTH on both axes. The same points feed
 * SVG preview and ASS export; rotations and scale are applied once. */
export function graphicShapes(
  g: MotionGraphic,
  elapsed: number,
  duration: number,
  canvasHeightToWidth = 1
) {
  const f = graphicFrame(g, elapsed, duration);
  const shapes: Array<{ points: GraphicPoint[]; color: string }> = [];
  const rect = (
    x: number,
    y: number,
    w: number,
    h: number,
    color: string,
    radius = 0
  ) => {
    const r = Math.min(radius, w / 2, h / 2);
    const points: GraphicPoint[] = [];
    for (const [cx, cy, start] of [
      [x + w / 2 - r, y + h / 2 - r, 0],
      [x - w / 2 + r, y + h / 2 - r, 90],
      [x - w / 2 + r, y - h / 2 + r, 180],
      [x + w / 2 - r, y - h / 2 + r, 270],
    ])
      for (let i = 0; i <= 4; i++) {
        const a = ((start + i * 22.5) * Math.PI) / 180;
        points.push([cx + r * Math.cos(a), cy + r * Math.sin(a)]);
      }
    shapes.push({ points, color });
  };
  const {
    width: w,
    height: h,
    strokeWidth: border,
  } = graphicShapeDimensions(g, canvasHeightToWidth);
  // A new face can move the lower line or widen a quote past the legacy
  // accent. Keep those rules clear of the actual rendered copy.
  const customRule =
    g.fontId && (g.composition === "quote" || g.composition === "progress");
  const card =
    g.kind === "callout" || customRule
      ? graphicCardLayout(
          f.text,
          g.size,
          g.kind === "callout" ? g.padding : 0,
          g.secondaryText,
          g.fontId
        )
      : undefined;
  if (g.kind === "callout" && card) {
    rect(
      0,
      card.centerY,
      card.width,
      card.height,
      g.background,
      g.cornerRadius ?? 0
    );
    if (g.composition === "lower-third")
      rect(
        -card.width / 2 + 0.35,
        card.centerY,
        0.7,
        card.height,
        g.accent ?? g.color
      );
    if (g.composition === "chapter")
      rect(
        0,
        card.centerY - card.height / 2,
        card.width,
        0.6,
        g.accent ?? g.color
      );
  }
  if (g.kind === "rectangle") {
    if (!border) rect(0, 0, w, h, g.color, g.cornerRadius ?? 0);
    else {
      rect(0, -h / 2 + border / 2, w, border, g.color);
      rect(0, h / 2 - border / 2, w, border, g.color);
      rect(-w / 2 + border / 2, 0, border, h, g.color);
      rect(w / 2 - border / 2, 0, border, h, g.color);
    }
  }
  if (g.kind === "highlight") {
    // Explicit dimensions use canvas-width units like other shapes. Older
    // highlights had a 40vw x 15vh outline, with a centered 0.42vw stroke.
    if (border > 0) {
      rect(0, -h / 2, w + border, border, g.color);
      rect(0, h / 2, w + border, border, g.color);
      rect(-w / 2, 0, border, h, g.color);
      rect(w / 2, 0, border, h, g.color);
    }
  }
  if (g.kind === "line") rect(0, 0, w, Math.max(0.2, border || 0.4), g.color);
  if (g.kind === "ellipse" || g.kind === "star") {
    const count = g.kind === "star" ? 10 : 64;
    const points: GraphicPoint[] = Array.from({ length: count }, (_, i) => {
      const a = (i / count) * Math.PI * 2 - Math.PI / 2;
      const r = g.kind === "star" && i % 2 ? 0.45 : 1;
      return [((Math.cos(a) * w) / 2) * r, ((Math.sin(a) * h) / 2) * r];
    });
    shapes.push({ points, color: g.color });
  }
  if (g.composition === "quote") {
    if (customRule && card)
      rect(
        -card.width / 2 - 0.85,
        card.centerY,
        0.6,
        card.height,
        g.accent ?? g.color
      );
    else rect(-35, 0, 0.6, g.size * 3, g.accent ?? g.color);
  }
  if (g.composition === "progress") {
    const p = Math.max(0, Math.min(1, elapsed / Math.max(1 / 30, duration)));
    const y =
      customRule && card
        ? Math.max(g.size * 1.4, card.centerY + card.height / 2 + 0.85)
        : g.size * 1.4;
    rect(0, y, w, 0.8, g.background);
    if (p > 0) rect(-w / 2 + (w * p) / 2, y, w * p, 0.8, g.accent ?? g.color);
  }
  return shapes;
}

export function graphicShapePixels(
  points: GraphicPoint[],
  frame: ReturnType<typeof graphicFrame>,
  width: number,
  height: number
): GraphicPoint[] {
  const a = (frame.rotation * Math.PI) / 180,
    c = Math.cos(a),
    s = Math.sin(a);
  return points.map(([x, y]) => [
    (frame.x * width) / 100 + ((x * c - y * s) * frame.scale * width) / 100,
    (frame.y * height) / 100 + ((x * s + y * c) * frame.scale * width) / 100,
  ]);
}
