import type { EditOperation, EditProject } from "@contracts/workspace";
import { automaticCaptionProtection } from "@contracts/automatic-caption-protection";
import { savedStyleCaptionTreatment } from "@contracts/edit-style-template";
import { captionLines, captionLineWidth, getCaptionPreset, type CaptionAppearance, type CaptionPreset } from "@contracts/editor-presets";
import { editorFontMetrics, missingEditorFontCharacters } from "@contracts/editor-fonts";
import editorSans from "@contracts/caption-font-metrics.json";
import { captionTypeface } from "./caption-font";

export type StyleCaptionAdjustment = "adapted" | "held";
type Prepared = { project: EditProject; adjustment?: StyleCaptionAdjustment };

function supports(preset: CaptionPreset, text: string) {
  const display = preset.uppercase ? text.toUpperCase() : text;
  if (preset.fontId)
    return !!editorFontMetrics(preset.fontId) &&
      !missingEditorFontCharacters(preset.fontId, display).length;
  // missingEditorFontCharacters intentionally has no metrics for Editor Sans.
  return Array.from(display).every(c => /\s/u.test(c) || Object.hasOwn(editorSans, c));
}

function fits(preset: CaptionPreset, text: string, aspect: string) {
  const rows = captionLines(text, preset).split("\n");
  const [width, height] = aspect.split(":").map(Number);
  const lineHeight = editorFontMetrics(preset.fontId)?.height ?? 2384 / 2048;
  const block = (rows.length * preset.size * lineHeight + 2 * preset.outline) * width / height;
  // Do not move a reflowed line onto the picture or split a word to fit.
  const normalize = (s: string) => s.trim().replace(/\s+/gu, " ");
  return Number.isFinite(block) && block + preset.margin < 50 &&
    rows.every(line => captionLineWidth(line, preset) + 2 * preset.outline <= 84) &&
    normalize(rows.join(" ")) === normalize(preset.uppercase ? text.toUpperCase() : text);
}

/** Apply only a permitted saved treatment. A named face from another film
 * need not contain the new language. Never edit the original Style or change
 * authored caption text, word clocks, ownership or manual font selection. */
export function prepareStyleCaptions(
  project: EditProject,
  direction: string,
  unverifiedPictures: readonly string[] = [],
  changes: readonly EditOperation[] = []
): Prepared {
  const donor = savedStyleCaptionTreatment(project.editStyleTemplate, direction, project);
  if (!donor) return { project };
  const protection = automaticCaptionProtection(project, unverifiedPictures);
  if (project.transcript.length ? project.transcript.some(protection.overlaps) : protection.active)
    return { project };

  const added = changes.flatMap(op =>
    op.type === "caption" && typeof op.parameters?.text === "string" &&
    op.parameters.text.trim() && op.end > op.start && !protection.overlaps(op)
      ? [{ id: op.id, text: op.parameters.text, start: op.start, end: op.end }]
      : []
  );
  const cues = [...project.transcript, ...added];
  if (!cues.length) return { project };
  const requested = getCaptionPreset(donor.preset, donor.appearance);
  const apply = (captionStyle: string, captionAppearance: CaptionAppearance) =>
    ({ ...project, captionStyle, captionAppearance: structuredClone(captionAppearance) });
  if (cues.every(cue => supports(requested, cue.text)))
    return { project: apply(donor.preset, donor.appearance) };

  // Prefer the destination's checked line breaks and placement. If the
  // default typeface needs a script-specific font, resolve it exactly as
  // preview and export do. Never apply a partial font fallback per glyph.
  const appearance = captionTypeface(cues, project.captionStyle, project.captionAppearance);
  const current = getCaptionPreset(project.captionStyle, appearance);
  if (!cues.every(cue => supports(current, cue.text) && fits(current, cue.text, project.aspectRatio)))
    return { project, adjustment: "held" };

  // A transfer can keep the requested palette without moving the text or
  // replacing the destination's timing, emphasis, wrapping or animation.
  const palette: CaptionAppearance = {};
  if (current.color !== requested.color) palette.color = requested.color;
  if (current.outlineColor !== requested.outlineColor) palette.outlineColor = requested.outlineColor;
  if (current.activeColor !== requested.activeColor) palette.activeColor = requested.activeColor;
  if (current.background !== requested.background) palette.background = requested.background ?? null;
  const unchanged = appearance === project.captionAppearance && !Object.keys(palette).length;
  return {
    project: unchanged ? project : apply(current.id, { ...appearance, ...palette }),
    adjustment: "adapted",
  };
}
