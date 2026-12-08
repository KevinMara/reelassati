import data from "./native-graphics-data.json";
import type { MotionGraphic } from "./motion-graphics";
import {
  EDITOR_FONTS,
  editorFontMetrics,
  missingEditorFontCharacters,
} from "./editor-fonts";

export interface NativeGraphicControl {
  key: string;
  type: "text" | "color" | "number";
  label: string;
  comp: number;
  layer: number;
  property: number;
  default: string | number;
  min?: number;
  max?: number;
  textSlot?: number;
  /** An authored duplicate (such as a hard shadow) follows its visible text field. */
  linkedCopy?: boolean;
  /** Explicit source mapping; legacy templates retain their original mapping. */
  colorSlot?: number;
  displayLabel?: string;
  allCaps?: boolean;
  /** One editable coordinate of a source point control. */
  component?: 0 | 1;
  vector?: [number, number];
  valueType?: "Bool" | "Enum";
  /** A control whose value appears as text in the rendered picture. */
  displayedValue?: boolean;
  options?: string[];
  part?: "left" | "right";
  font?: string;
  fontSize?: number;
}
export interface NativeGraphicTemplate {
  id: string;
  name: string;
  description: string;
  category: "title" | "social" | "notification";
  presentation?: "poster" | "lower-third";
  platform?: string;
  url: string;
  sha256: string;
  sourceSha256: string;
  design?: { layout: string; motion: string; bestFor: string; avoid: string };
  compWidth: number;
  compHeight: number;
  duration: number;
  entranceEnd: number;
  exitStart: number;
  staticHold?: boolean;
  /** Editor width in tenths of the canvas, for a tested legibility adjustment. */
  defaultEditorSize?: number;
  /** Source composition dimensions for an editable Library photo. */
  portrait?: { width: number; height: number };
  /** Source-verified independent role lettering and the opaque plate underneath it. */
  roleBadge?: { inkKey: string; plateKey: string };
  bounds: { x: number; y: number; width: number; height: number };
  fonts: { url: string; sha256: string }[];
  controls: NativeGraphicControl[];
}
export interface NativeGraphicSettings {
  id: string;
  photoAssetId?: string;
  values: Record<string, string | number>;
  enter: number;
  exit: number;
}
export const NATIVE_GRAPHIC_TEMPLATES = data as NativeGraphicTemplate[];
const catalog = new Map(NATIVE_GRAPHIC_TEMPLATES.map(t => [t.id, t]));
export const nativeGraphicTemplate = (id: string | undefined) =>
  id ? catalog.get(id) : undefined;
/** Old projects inherit the shared lettering color until the badge is edited. */
export function nativeLetteringColor(
  template: NativeGraphicTemplate,
  key: string,
  graphic: Pick<MotionGraphic, "color" | "native">
) {
  const override = graphic.native?.values[key];
  return key === template.roleBadge?.inkKey && typeof override === "string"
    ? override
    : graphic.color;
}
export const isNativePhotoAssetId = (id: unknown): id is string =>
  typeof id === "string" && /^[A-Za-z0-9][A-Za-z0-9_-]{0,199}$/.test(id);
export function normalizeNativeGraphic(
  value: unknown
): NativeGraphicSettings | undefined {
  if (!value || typeof value !== "object") return undefined;
  const input = value as Record<string, unknown>,
    template = nativeGraphicTemplate(String(input.id));
  if (!template) return undefined;
  const raw =
    input.values && typeof input.values === "object"
      ? (input.values as Record<string, unknown>)
      : {};
  const values: NativeGraphicSettings["values"] = {};
  for (const c of template.controls) {
    const v = raw[c.key];
    if (c.type === "color" && typeof v === "string" && /^#[a-f\d]{6}$/i.test(v))
      values[c.key] = v.toUpperCase();
    if (c.type === "number" && typeof v === "number" && Number.isFinite(v))
      values[c.key] = Math.max(
        c.min ?? -500,
        Math.min(c.max ?? 500, c.valueType ? Math.round(v) : v)
      );
    if (c.type === "text" && (c.textSlot ?? 0) >= 2 && typeof v === "string")
      // Extra fields have the same bounded, plain-text contract as primary copy.
      // eslint-disable-next-line no-control-regex
      values[c.key] = Array.from(
        v.replace(/\r\n?/g, "\n").replace(/[\u0000-\u0009\u000b-\u001f]/g, " ")
      )
        .slice(0, 500)
        .join("");
  }
  const seconds = (v: unknown, fallback: number) =>
    typeof v === "number" && Number.isFinite(v)
      ? Math.max(0.1, Math.min(3, v))
      : fallback;
  return {
    id: template.id,
    ...(template.portrait && isNativePhotoAssetId(input.photoAssetId)
      ? { photoAssetId: input.photoAssetId }
      : {}),
    values,
    enter: seconds(input.enter, 0.65),
    exit: seconds(input.exit, 0.45),
  };
}
/** Preserve the source's entrance/hold/exit regions when a user trims a title.
 * This is an explicit timing adaptation, not a whole-clip speed change. */
export function nativeGraphicSourceTime(
  template: NativeGraphicTemplate,
  settings: NativeGraphicSettings,
  elapsed: number,
  duration: number
) {
  const d = Math.max(1 / 30, duration),
    t = Math.max(0, Math.min(d, elapsed));
  const enter = template.entranceEnd > 0 ? Math.min(settings.enter, d * 0.3) : 0,
    exit = template.exitStart < template.duration ? Math.min(settings.exit, d * 0.3) : 0;
  if (t < enter) return (t / enter) * template.entranceEnd;
  if (t > d - exit)
    return (
      template.exitStart +
      ((t - (d - exit)) / exit) * (template.duration - template.exitStart)
    );
  return template.staticHold
    ? template.entranceEnd
    : template.entranceEnd +
        ((t - enter) / (d - enter - exit)) *
          (template.exitStart - template.entranceEnd);
}
export function nativeGraphicBox(
  g: MotionGraphic,
  width: number,
  height: number
) {
  const template = nativeGraphicTemplate(g.native?.id);
  if (!template) return undefined;
  const w = (width * g.size) / 10;
  const h =
    (w * (template.bounds.height * template.compHeight)) /
    (template.bounds.width * template.compWidth);
  return {
    x: (width * g.x) / 100 - w / 2,
    y: (height * g.y) / 100 - h / 2,
    width: w,
    height: h,
  };
}
export function nativeTextValue(
  control: NativeGraphicControl,
  g: Pick<MotionGraphic, "text" | "secondaryText" | "native">
) {
  const value = (
    (control.textSlot ?? 0) >= 2
      ? String(g.native?.values[control.key] ?? "")
      : control.textSlot === 1
        ? (g.secondaryText ?? "")
        : g.text
  ).trim();
  if (!control.part) return value;
  const chars = Array.from(value),
    middle = Math.ceil(chars.length / 2);
  return (
    control.part === "left" ? chars.slice(0, middle) : chars.slice(middle)
  ).join("");
}

/** Every displayed extra field participates in copy/reading-time checks. */
export function nativeGraphicExtraCopy(
  g: Pick<MotionGraphic, "text" | "secondaryText" | "native">
) {
  return (nativeGraphicTemplate(g.native?.id)?.controls ?? []).flatMap(c => {
    if (c.type === "text" && !c.linkedCopy && (c.textSlot ?? 0) >= 2)
      return [nativeTextValue(c, g)];
    if (!c.displayedValue) return [];
    const n = Number(g.native?.values[c.key] ?? c.default);
    return [
      c.options
        ? (c.options[n] ?? "").slice(0, 3).toUpperCase()
        : String(Math.round(n)),
    ];
  });
}

const nativeTextTooSmall =
  "The text is too small for mobile delivery. Shorten the copy or increase the graphic size.";

function nativeControlFit(control: NativeGraphicControl, displayed: string, allCaps: boolean) {
  const metrics = editorFontMetrics(control.font);
  if (!metrics) return undefined;
  const measure = (s: string) => Math.max(...s.split(/\r?\n/u).map(line =>
    Array.from(line).reduce((width, character) => width + (metrics.advances[character] ?? 1), 0)
  ));
  const original = allCaps ? String(control.default).toUpperCase() : String(control.default);
  return Math.min(1, measure(original) / Math.max(0.01, measure(displayed)),
    original.split(/\r?\n/u).length / displayed.split(/\r?\n/u).length);
}

/** Match the most constrained primary text part, including authored splits. */
export function nativePrimaryCopyFit(graphic: MotionGraphic, text: string) {
  const template = nativeGraphicTemplate(graphic.native?.id);
  if (!template || !text.trim()) return undefined;
  const primary = template.controls.filter(c => c.type === "text" && (c.textSlot ?? 0) === 0);
  let fit = 1;
  for (const control of primary) {
    const value = nativeTextValue(control, { ...graphic, text });
    const allCaps = control.allCaps ?? template.category === "title";
    const displayed = allCaps ? value.toUpperCase() : value;
    const measured = nativeControlFit(control, displayed, allCaps);
    if (measured === undefined || missingEditorFontCharacters(control.font, displayed).length) return undefined;
    fit = Math.min(fit, measured);
  }
  return primary.length ? fit : undefined;
}

/** Conservative checks from the exact bundled font metrics. The renderer still
 * measures and fits the actual glyph layout before producing any pixels. */
export function nativeGraphicTextProblems(
  g: MotionGraphic,
  aspectRatio = "9:16"
) {
  const template = nativeGraphicTemplate(g.native?.id);
  if (!template) return [];
  const issues: string[] = [],
    shortEdge = aspectRatio === "16:9" ? 56.25 : 100;
  if (template.portrait && !g.native?.photoAssetId)
    issues.push("Choose a Library photo for this graphic.");
  const measurements: { control: NativeGraphicControl; fit: number }[] = [];
  for (const c of template.controls.filter(c => c.type === "text")) {
    const text = nativeTextValue(c, g),
      font = EDITOR_FONTS.find(f => f.postscript === c.font);
    if (!text) {
      // Lower thirds can introduce a subject without inventing a role or badge.
      if (template.presentation === "lower-third" && c.textSlot === 1 && g.text.trim()) continue;
      issues.push("Complete every text field for this animation.");
      continue;
    }
    const allCaps = c.allCaps ?? template.category === "title";
    const displayed = allCaps ? text.toUpperCase() : text;
    if (font && missingEditorFontCharacters(font.id, displayed).length) {
      issues.push(
        "The template font does not contain these characters. Choose a different text style."
      );
      continue;
    }
    const fit = font ? nativeControlFit(c, displayed, allCaps) : undefined;
    if (fit !== undefined) measurements.push({ control: c, fit });
  }
  for (const { control: c, fit } of measurements) {
    // The renderer fits both halves to the smaller scale so one word cannot
    // contain mismatched letter sizes. The admission check must do the same.
    const sharedFit = c.part
      ? Math.min(
          ...measurements
            .filter(m => m.control.part && m.control.textSlot === c.textSlot)
            .map(m => m.fit)
        )
      : fit;
    const scaleControl = template.controls.find(
      s => s.label === c.label + " Control · Scale"
    );
    const authoredScale = scaleControl
      ? Number(g.native?.values[scaleControl.key] ?? scaleControl.default) / 100
      : 1;
    const pixels =
      ((c.fontSize ?? 0) / template.compWidth / template.bounds.width) *
      (g.size * 10) *
      sharedFit *
      authoredScale;
    if (pixels < shortEdge / 30)
      issues.push(nativeTextTooSmall);
  }
  return [...new Set(issues)];
}

/** Fit a revised label only when the creator has left its scale open.
 * The words inside a quoted label give no directions about its design. */
export function allowsNativeTitleFit(prompt: string, hasDesignDirection = false) {
  const direction = prompt.replace(/"[^"]*"|“[^”]*”|«[^»]*»|‘[^’]*’/gu, " ");
  const sizeDirection = /\b(?:sizes?|sizing|sized|(?:re)?scale|resiz\w*|dimensions?|width|height|pixels?|px|pt|dimension[ei]|larghezza|altezza|scala|ridimension\w*)\b|\d\s*(?:px|pt|%)/iu;
  const copyOnly = /\b(?:only|just|solo|soltanto)\s+(?:(?:change|edit|replace|update|cambia|modifica|sostituisci)\s+)?(?:(?:the|its|their|visible|primary|secondary|il|le|la)\s+)*(?:text|copy|words?|wording|labels?|testo|parole|scritte)\b|\b(?:text|copy|words?|wording|labels?)\s+only\b/iu;
  const preserve = /\b(?:everything else|anything else|nothing else|all (?:other )?(?:properties|styling|formatting)|tutto il resto|nient'altro)\b|\b(?:same|original|unchanged|exact)\s+(?:formatting|styling|dimensions)\b|\b(?:keep|preserve|leave)\s+(?:the |its )?(?:formatting|styling|appearance)\b/iu;
  const noGrowth = /\b(?:no (?:bigger|larger)|(?:do not|don['’]t|never|non)\s+(?:enlarge|grow|ingrandire|ingrandirlo)|without enlarging|senza ingrandire|(?:not|never)\s+(?:get|become|make it)\s+(?:any )?(?:bigger|larger))\b/iu;
  if (copyOnly.test(direction) || preserve.test(direction) || noGrowth.test(direction)) return false;
  if (sizeDirection.test(direction)) {
    // A numeric or protected size takes precedence over delegated fitting.
    const fixed = /\d\s*(?:px|pt|%)|\b(?:size|scale|dimensione)\s*(?:at|of|to|[:=])?\s*\d|\b(?:keep|preserve|lock|mantieni)\s+(?:(?:the|its|current|original|same|la)\s+)*(?:size|scale|width|dimensione|scala)\b|\b(?:size|scale|width|dimensione)\s+(?:fixed|locked|unchanged|fissa)\b/iu;
    const delegated = /\b(?:auto[- ]?fit|resize to fit|increase (?:the |its )?size (?:as needed|to fit)|aumenta la dimensione (?:se necessario|per adattar\w*))\b/iu;
    return delegated.test(direction) && !fixed.test(direction);
  }
  return hasDesignDirection || /\b(?:titles?|text|words?|wording|labels?|copy|readable|legible|titolo|titoli|testo|parole|etichett[ae]|leggibil[ei])\b/iu.test(direction);
}

/** A native size of 10 fills the canvas width. Keep the existing design and
 * copy, and choose the first passing 0.05 step within that width. */
export function fitNativeGraphicText(
  graphic: MotionGraphic,
  aspectRatio: string,
  checkpoint?: () => void
): MotionGraphic | undefined {
  const issues = nativeGraphicTextProblems(graphic, aspectRatio);
  if (!issues.length) return graphic;
  if (issues.some(issue => issue !== nativeTextTooSmall)) return;
  for (let step = Math.floor(graphic.size * 20) + 1; step <= 200; step++) {
    checkpoint?.();
    const candidate = { ...graphic, size: step / 20 };
    if (!nativeGraphicTextProblems(candidate, aspectRatio).length)
      return candidate;
  }
}
