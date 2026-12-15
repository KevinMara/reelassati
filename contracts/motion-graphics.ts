import { EDITOR_FONTS, missingEditorFontCharacters } from "./editor-fonts";
import {
  normalizeNativeGraphic,
  nativeGraphicTemplate,
  type NativeGraphicSettings,
} from "./native-graphics";

/** First presentation at or after a time. Use this for both edges of a
 * half-open interval so export and sound placement use the same frames. */
export function graphicFrameBoundary(seconds: number, fps: number) {
  const n = seconds * fps;
  return Math.ceil(n - Number.EPSILON * 4 * Math.max(1, Math.abs(n)));
}

export const GRAPHIC_KINDS = [
  "text",
  "callout",
  "counter",
  "countdown",
  "arrow",
  "highlight",
  "rectangle",
  "ellipse",
  "star",
  "line",
  "spatial-title",
  "spatial-cube",
  "spatial-orbit",
] as const;
export type GraphicKind = (typeof GRAPHIC_KINDS)[number];
export const GRAPHIC_EASINGS = [
  "linear",
  "ease-in",
  "ease-out",
  "ease-in-out",
  "hold",
] as const;
export type GraphicEasing = (typeof GRAPHIC_EASINGS)[number];

/** A bounded curve shared by preview, exported frames and control previews. */
export function graphicEasingProgress(
  progress: number,
  easing: GraphicEasing = "linear"
): number {
  const t = Math.max(0, Math.min(1, Number.isFinite(progress) ? progress : 0));
  if (t === 0 || t === 1) return t;
  if (easing === "ease-in") return t * t * t;
  if (easing === "ease-out") return 1 - Math.pow(1 - t, 3);
  if (easing === "ease-in-out")
    return t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2;
  if (easing === "hold") return 0;
  return t;
}

export interface GraphicKeyframe {
  at: number;
  x: number;
  y: number;
  scale: number;
  rotation: number;
  opacity?: number;
  /** Interpolation from this keyframe to the next. Existing paths remain linear. */
  easing?: GraphicEasing;
}
/** Only faces with a bundled open license and checked static glyph metrics
 * are eligible for authored, non-native titles. Native templates retain their
 * own font bindings. Never pass an arbitrary family name to SVG or libass. */
export const GRAPHIC_FONTS = EDITOR_FONTS.filter(face =>
  /-(?:OFL|LICENSE)\.txt$/.test(face.license)
);
const graphicIds = new Set(GRAPHIC_FONTS.map(face => face.id));

export interface MotionGraphic {
  native?: NativeGraphicSettings;
  fontId?: string;
  kind: GraphicKind;
  text: string;
  color: string;
  background: string;
  x: number;
  y: number;
  size: number;
  animation: "none" | "fade" | "pop" | "slide";
  from: number;
  to: number;
  prefix: string;
  suffix: string;
  rotation?: number;
  secondaryText?: string;
  composition?:
    "plain" | "lower-third" | "chapter" | "quote" | "statistic" | "progress";
  padding?: number;
  cornerRadius?: number;
  width?: number;
  height?: number;
  strokeWidth?: number;
  accent?: string;
  motion?: GraphicKeyframe[];
  spatial?: {
    pitch: number;
    yaw: number;
    depth: number;
    turns: number;
    perspective: number;
  };
}
export function graphicFontSupports(id: string, g: MotionGraphic) {
  if (
    !graphicIds.has(id) ||
    g.native ||
    !["text", "callout", "counter", "countdown"].includes(g.kind)
  )
    return false;
  // Include all possible counter frames even if the current digit works.
  const text =
    g.kind === "countdown" || g.kind === "counter"
      ? g.prefix +
        "0123456789" +
        (g.kind === "counter" && Math.min(g.from, g.to) < 0 ? "-" : "") +
        g.suffix
      : g.text;
  return !missingEditorFontCharacters(id, text + (g.secondaryText ?? "")).length;
}

const bounded = (v: unknown, fallback: number, min: number, max: number) =>
  typeof v === "number" && Number.isFinite(v)
    ? Math.min(max, Math.max(min, v))
    : fallback;
export function normalizeGraphic(value: unknown): MotionGraphic | undefined {
  if (!value || typeof value !== "object") return undefined;
  const v = value as Record<string, unknown>;
  if (!GRAPHIC_KINDS.includes(v.kind as GraphicKind)) return undefined;
  const native = normalizeNativeGraphic(v.native);
  if (v.native && (!native || v.kind !== "text")) return undefined;
  // Model-facing native fields are keyed by the authored control. Preview,
  // text editing and export share the canonical primary and secondary fields.
  const copy = [v.text, v.secondaryText];
  if (native) {
    const raw = (v.native as { values?: Record<string, unknown> }).values;
    for (const control of nativeGraphicTemplate(native.id)!.controls) {
      const slot = control.textSlot ?? 0;
      const binding = raw?.[control.key];
      if (control.type !== "text" || slot > 1 || typeof binding !== "string" || !binding.trim()) continue;
      const previous = copy[slot];
      if (typeof previous === "string" && previous.trim() && previous !== binding) return undefined;
      copy[slot] = binding;
    }
  }
  const color = (c: unknown, fallback: string) =>
    typeof c === "string" && /^#[a-f\d]{6}$/i.test(c) ? c : fallback;
  const text = (t: unknown, max: number, multiline = false) =>
    typeof t === "string"
      ? // Strip uploaded control bytes before rendering the graphic.
        t
          .replace(/\r\n?/g, "\n")
          .replace(
            // eslint-disable-next-line no-control-regex
            multiline ? /[\u0000-\u0009\u000b-\u001f]/g : /[\u0000-\u001f]/g,
            " "
          )
          .slice(0, max)
      : "";
  const motion = new Map<number, GraphicKeyframe>();
  if (Array.isArray(v.motion))
    for (const raw of v.motion.slice(0, 120)) {
      if (
        !raw ||
        typeof raw !== "object" ||
        typeof raw.at !== "number" ||
        !Number.isFinite(raw.at)
      )
        continue;
      const at = bounded(raw.at, 0, 0, 1);
      motion.set(at, {
        at,
        x: bounded(raw.x, bounded(v.x, 50, 0, 100), 0, 100),
        y: bounded(raw.y, bounded(v.y, 30, 0, 100), 0, 100),
        scale: bounded(raw.scale, 1, 0.1, 4),
        rotation: bounded(raw.rotation, 0, -720, 720),
        ...(typeof raw.opacity === "number"
          ? { opacity: bounded(raw.opacity, 1, 0, 1) }
          : {}),
        ...(GRAPHIC_EASINGS.includes(raw.easing as GraphicEasing)
          ? { easing: raw.easing as GraphicEasing }
          : {}),
      });
    }
  const graphic: MotionGraphic = {
    ...(native ? { native } : {}),
    kind: v.kind as GraphicKind,
    text: text(copy[0], native ? 500 : 180, !!native),
    color: color(v.color, "#FFFFFF"),
    background: color(v.background, "#6F5AD8"),
    x: bounded(v.x, 50, 0, 100),
    y: bounded(v.y, 30, 0, 100),
    size: bounded(v.size, 7, 2, 16),
    animation: ["none", "fade", "pop", "slide"].includes(String(v.animation))
      ? (v.animation as MotionGraphic["animation"])
      : "pop",
    from: bounded(v.from, 0, -1e9, 1e9),
    to: bounded(v.to, 100, -1e9, 1e9),
    prefix: text(v.prefix, 12),
    suffix: text(v.suffix, 12),
    rotation: bounded(v.rotation, 0, -720, 720),
    ...(typeof copy[1] === "string"
      ? { secondaryText: text(copy[1], native ? 500 : 120, !!native) }
      : {}),
    ...([
      "plain",
      "lower-third",
      "chapter",
      "quote",
      "statistic",
      "progress",
    ].includes(String(v.composition))
      ? { composition: v.composition as MotionGraphic["composition"] }
      : {}),
    ...(typeof v.padding === "number"
      ? { padding: bounded(v.padding, 1.5, 0, 6) }
      : {}),
    ...(typeof v.cornerRadius === "number"
      ? { cornerRadius: bounded(v.cornerRadius, 0, 0, 6) }
      : {}),
    ...(typeof v.width === "number"
      ? { width: bounded(v.width, 30, 1, 90) }
      : {}),
    ...(typeof v.height === "number"
      ? { height: bounded(v.height, 12, 0.2, 60) }
      : {}),
    ...(typeof v.strokeWidth === "number"
      ? { strokeWidth: bounded(v.strokeWidth, 0, 0, 4) }
      : {}),
    ...(typeof v.accent === "string"
      ? { accent: color(v.accent, "#7AF5CF") }
      : {}),
    ...(String(v.kind).startsWith("spatial-")
      ? {
          spatial: (() => {
            const s =
              v.spatial && typeof v.spatial === "object"
                ? (v.spatial as Record<string, unknown>)
                : {};
            return {
              pitch: bounded(s.pitch, -18, -70, 70),
              yaw: bounded(s.yaw, -25, -70, 70),
              depth: bounded(s.depth, 0.2, 0.02, 0.65),
              turns: bounded(
                s.turns,
                v.kind === "spatial-title" ? 0 : 0.4,
                -3,
                3
              ),
              perspective: bounded(s.perspective, 5, 3, 12),
            };
          })(),
        }
      : {}),
    ...(motion.size
      ? { motion: [...motion.values()].sort((a, b) => a.at - b.at) }
      : {}),
  };
  if (typeof v.fontId === "string" && graphicFontSupports(v.fontId, graphic))
    graphic.fontId = v.fontId;
  return graphic;
}
/** Same frame clock for scrubbed preview and exported counters. */
export function graphicText(
  g: MotionGraphic,
  elapsed: number,
  duration: number
): string {
  const t = Math.floor(Math.max(0, elapsed) * 30) / 30;
  if (g.kind === "counter") {
    const p = Math.min(1, t / Math.max(1 / 30, duration * 0.75));
    return `${g.prefix}${Math.round(g.from + (g.to - g.from) * (1 - Math.pow(1 - p, 3)))}${g.suffix}`;
  }
  if (g.kind === "countdown")
    return `${g.prefix}${Math.max(0, Math.ceil(duration - t))}${g.suffix}`;
  return g.text;
}
export function graphicFrame(
  g: MotionGraphic,
  elapsed: number,
  duration: number,
  quantize = true
) {
  const t = quantize
    ? Math.floor(Math.max(0, elapsed) * 30) / 30
    : Math.max(0, elapsed);
  const enter = Math.min(1, t / 0.2),
    leave = Math.min(1, Math.max(0, duration - t) / 0.15);
  const points = g.motion;
  let pose: Omit<GraphicKeyframe, "at"> = {
    x: g.x,
    y: g.y,
    scale: 1,
    rotation: g.rotation ?? 0,
    opacity: 1,
  };
  if (points?.length) {
    const progress = Math.min(1, t / Math.max(1 / 30, duration - 1 / 30));
    const right = points.findIndex(point => point.at >= progress);
    if (right === 0) pose = points[0];
    else if (right < 0) pose = points[points.length - 1];
    else {
      const a = points[right - 1],
        b = points[right];
      const fraction = graphicEasingProgress(
        (progress - a.at) / (b.at - a.at),
        a.easing
      );
      const mix = (from: number, to: number) => from + (to - from) * fraction;
      pose = {
        x: mix(a.x, b.x),
        y: mix(a.y, b.y),
        scale: mix(a.scale, b.scale),
        rotation: mix(a.rotation, b.rotation),
        opacity: mix(a.opacity ?? 1, b.opacity ?? 1),
      };
    }
  }
  return {
    text: graphicText(g, t, duration),
    opacity:
      (pose.opacity ?? 1) *
      (g.animation === "none" ? 1 : Math.min(enter, leave)),
    scale: pose.scale * (g.animation === "pop" ? 0.8 + 0.2 * enter : 1),
    x: pose.x,
    rotation: pose.rotation,
    y: pose.y + (g.animation === "slide" ? (1 - enter) * 6 : 0),
  };
}

export const MOTION_CHOREOGRAPHIES = [
  { id: "rise", name: "Rise & settle" },
  { id: "slide", name: "Slide & hold" },
  { id: "focus", name: "Soft focus" },
  { id: "punch", name: "Punch in" },
  { id: "drift", name: "Slow drift" },
  { id: "fade", name: "Editorial fade" },
] as const;
export function choreographGraphic(
  g: MotionGraphic,
  id: (typeof MOTION_CHOREOGRAPHIES)[number]["id"]
): MotionGraphic {
  const pose = {
    x: g.x,
    y: g.y,
    scale: 1,
    rotation: g.rotation ?? 0,
    opacity: 1,
  };
  const intro =
    id === "rise"
      ? { y: Math.min(100, g.y + 10) }
      : id === "slide"
        ? { x: Math.max(0, g.x - 15) }
        : id === "focus"
          ? { scale: 0.88 }
          : id === "punch"
            ? { scale: 1.2 }
            : id === "drift"
              ? { x: Math.max(0, g.x - 5) }
              : {};
  const hold = id === "drift" ? { x: Math.min(100, g.x + 5) } : {};
  return normalizeGraphic({
    ...g,
    animation: "none",
    motion: [
      { at: 0, ...pose, ...intro, opacity: 0, easing: "ease-out" },
      { at: 0.18, ...pose, easing: id === "drift" ? "linear" : "hold" },
      { at: 0.82, ...pose, ...hold, easing: "ease-in" },
      {
        at: 1,
        ...pose,
        ...hold,
        ...(id === "rise" ? { y: Math.max(0, g.y - 4) } : {}),
        opacity: 0,
      },
    ],
  })!;
}
