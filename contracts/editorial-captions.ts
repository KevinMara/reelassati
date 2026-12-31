import {
  CAPTION_PRESETS,
  getCaptionPreset,
  type CaptionAppearance,
} from "./editor-presets";
import { normalizeTranscriptWords } from "./transcript-timing";
import { automaticCaptionProtection } from "./automatic-caption-protection";
import { EditPlanValidationError } from "./edit-plan-validation";
import {
  normalizeEditorSavedStyles,
  type EditorSavedStyle,
} from "./editor-style-library";
import type { EditProject } from "./workspace";
import { projectWithActiveStyle } from "./edit-style-scope";
import {
  editorFontDirection,
  missingEditorFontCharacters,
} from "./editor-fonts";

export interface AutonomousCaptionTreatment {
  preset: string;
  appearance: CaptionAppearance;
}

const record = (value: unknown) =>
  value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : undefined;

/** Some plans put the project-wide presentation on a caption operation.
 * Consume only this alias. Text, targets, timing and original indexes still
 * go through the ordinary compiler, including its missing-word checks. */
export function resolveCaptionPresetAliases(
  changes: unknown,
  styles: EditorSavedStyle[] = []
) {
  let treatment: AutonomousCaptionTreatment | undefined;
  let selected: string | undefined;
  if (!Array.isArray(changes)) return { changes, treatment };
  const resolved = changes.map((item, index) => {
    const operation = record(item);
    const params = record(operation?.parameters);
    if (operation?.type !== "caption" || !params || !("presetId" in params))
      return item;
    const { presetId, ...parameters } = params;
    const clean = { ...operation, parameters };
    if (presetId == null || (typeof presetId === "string" && !presetId.trim()))
      return clean;
    if (presetId === selected) return clean;
    const saved = normalizeEditorSavedStyles(styles).find(s => s.id === presetId);
    const builtin = CAPTION_PRESETS.find(p => p.id === presetId);
    if ((!saved && !builtin) || (saved && saved.type !== "captions"))
      throw new EditPlanValidationError(
        "preset_unavailable",
        "Choose an available caption preset.",
        index,
        "caption"
      );
    if (selected)
      throw new EditPlanValidationError(
        "reference_conflict",
        "The edit supports one caption treatment.",
        index,
        "caption"
      );
    treatment = saved
      ? { preset: saved.captionStyle, appearance: saved.captionAppearance }
      : { preset: builtin!.id, appearance: {} };
    selected = presetId as string;
    return clean;
  });
  return { changes: resolved, treatment };
}

export function canStyleAutonomousCaptions(
  project: EditProject,
  enabled: boolean,
  addedWords: boolean | { start: number; end: number }[] = false
) {
  const protection = automaticCaptionProtection(project);
  const additions = Array.isArray(addedWords)
    ? addedWords.some(cue => !protection.overlaps(cue))
    : addedWords && !protection.active;
  const style = projectWithActiveStyle(project).editStyleTemplate;
  // A native profile owns the decision to transfer captions or leave them
  // alone. Do not let a second model choice undo either decision. A general
  // reference observation can still guide a new design.
  const preserve = style && (style.source === "edit" || style.blueprint || style.profile?.captionTreatment ||
    style.profile?.disabledTreatments?.includes("captions") ||
    style.profile?.traits?.captions === "unknown" || style.profile?.traits?.captions === "none");
  // One preset affects every existing cue. Never restyle an overlapping
  // manual layer just because a different sentence can be styled safely.
  return (
    enabled &&
    (project.transcript.length > 0 || additions) &&
    !project.transcript.some(protection.overlaps) &&
    !preserve
  );
}

/** A single bounded presentation choice, never new text or estimated word timing. */
export function normalizeAutonomousCaptionTreatment(
  project: EditProject,
  value: unknown,
  changes?: unknown
): AutonomousCaptionTreatment | undefined {
  // Newly supplied text has no measured word clocks. Repeated prepared
  // captions keep their original clocks and do not create a second layer.
  const additions: { text: string; start: number; end: number }[] = [];
  const protection = automaticCaptionProtection(project);
  if (Array.isArray(changes)) {
    for (const change of changes) {
      if (change?.type !== "caption") continue;
      const text = change.parameters?.text;
      if (typeof text !== "string" || !text.trim()) continue;
      if (!Number.isFinite(change.start) || !Number.isFinite(change.end) ||
          change.end <= change.start || protection.overlaps(change)) continue;
      if (!project.transcript.some(s =>
        s.text === text && s.start <= change.start + 0.001 && s.end >= change.end - 0.001
      )) additions.push({ text, start: change.start, end: change.end });
    }
  }
  if (
    !canStyleAutonomousCaptions(project, true, additions) ||
    !value ||
    typeof value !== "object" ||
    Array.isArray(value)
  )
    return;
  const row = value as Record<string, unknown>;
  if (
    typeof row.preset !== "string" ||
    !CAPTION_PRESETS.some(preset => preset.id === row.preset)
  )
    return;
  const appearance =
    row.appearance &&
    typeof row.appearance === "object" &&
    !Array.isArray(row.appearance)
      ? (row.appearance as CaptionAppearance)
      : undefined;
  // A move within the current preset is relative to the existing track.
  // Empty aliases, new presets and explicit restyles keep preset defaults.
  const keys = Object.keys(appearance ?? {});
  const placementOnly =
    project.transcript.length > 0 &&
    project.captionStyle === row.preset &&
    !!project.captionAppearance &&
    keys.length > 0 &&
    keys.every(key => key === "position" || key === "margin");
  if (placementOnly && appearance) {
    const { position, margin } = appearance;
    if (
      ("position" in appearance && position !== "top" && position !== "bottom") ||
      ("margin" in appearance &&
        (typeof margin !== "number" || !Number.isFinite(margin) || margin < 2 || margin > 40))
    ) return;
  }
  const p = getCaptionPreset(
    row.preset,
    placementOnly ? { ...project.captionAppearance, ...appearance } : appearance
  );
  if (
    [...project.transcript, ...additions].map(s => s.text).some(
      text =>
        missingEditorFontCharacters(
          p.fontId,
          p.uppercase ? text.toUpperCase() : text
        ).length
    )
  )
    return;
  const timed = !additions.length && project.transcript.every(segment => {
    const words = normalizeTranscriptWords(segment.text, segment.words);
    return Boolean(
      words?.length &&
      words.every(
        word =>
          word.start >= segment.start - 0.001 && word.end <= segment.end + 0.001
      )
    );
  });
  // An untimed move cannot silently disable existing word animation.
  if (placementOnly && !timed && p.animation !== "none") return;
  return {
    preset: p.id,
    appearance: {
      ...(p.wrap ? { wrap: p.wrap } : {}),
      ...(p.fontId ? { fontId: p.fontId } : {}),
      color: p.color,
      outlineColor: p.outlineColor,
      activeColor: p.activeColor,
      background: p.background ?? null,
      size: p.size,
      bold: p.bold,
      uppercase: p.uppercase,
      outline: p.outline,
      position: p.position,
      margin: p.margin,
      maxCharacters: p.maxCharacters,
      animation: timed ? p.animation : "none",
      ...(p.motion ? { motion: { ...p.motion } } : {}),
    },
  };
}

export function applyAutonomousCaptionTreatment(
  project: EditProject,
  value: unknown,
  changes?: unknown
): EditProject {
  const treatment = normalizeAutonomousCaptionTreatment(project, value, changes);
  return treatment
    ? {
        ...project,
        captionStyle: treatment.preset,
        captionAppearance: treatment.appearance,
      }
    : project;
}

export function autonomousCaptionDirection(
  project: EditProject,
  enabled: boolean
) {
  const operations = "Never put presetId or styling on a caption operation. It requires exact supplied parameters.text and timing. Do not repeat prepared captions or change their measured words. ";
  if (!canStyleAutonomousCaptions(project, enabled))
    return operations + "Do not return captionTreatment. Preserve the explicit template and prepared caption treatment; never add or restyle burned-in source captions.";
  return (
    operations +
    (project.captionStyle && project.captionAppearance
      ? "To move existing captions without restyling them, use the current project.captionStyle as captionTreatment.preset and include only the changed position or margin in appearance. "
      : "") +
    editorFontDirection(project.transcript.map(s => s.text).join(" ")) +
    ` You may return one optional top-level captionTreatment:{preset,appearance} for the prepared editable captions. Choose its typography and rhythm from this content and any specific user style request; do not default every source to word-pop or giant uppercase text. This styles existing transcript words only. Choose preset by exact id from project.presetCatalog.captions. Appearance supports color/outlineColor/activeColor:#RRGGBB,background:#RRGGBB|null,size:2..12,bold:boolean,uppercase:boolean,outline:0..2,position:top|bottom,margin:2..40,maxCharacters:12..64,animation:none|active-word|word-reveal|word-only|word-pulse|word-pop|word-slide|word-fade|word-type|motion. For animation:motion, optional motion:{recipe:rise|pop|drift|focus|bounce|sweep,unit:letter|word|line,direction:up|down|left|right,duration:0.08..1.5,delay:0..0.5,stagger:0..0.12,amount:0..2,easing:smooth|snappy|bounce|linear,blur:0..1.2,glow:0..1.2,anchor:left|center|right,verticalAnchor:auto|top|center|bottom}. Durations, delay and stagger are visual seconds bounded to each measured word interval and never alter transcript clocks. Use motion only with complete measured word clocks; otherwise use none. Keep short readable lines, sufficient outline or a contrasting surface, and observed space around faces, demonstrations and other text. Preserve any explicit template treatment. Omit captionTreatment when the existing treatment already suits the content.`
  );
}
