import type { EditProject } from "@contracts/workspace";
import { captionLineWidth, captionLines, getCaptionPreset } from "@contracts/editor-presets";
import { editorFontMetrics, missingEditorFontCharacters } from "@contracts/editor-fonts";
import { normalizeVisual } from "@contracts/clip-visual";
import { projectDisplayCaptions } from "@contracts/speech-cut-boundaries";

/** Explicit choice on a fresh caption track. Preserve the whole source
 * picture throughout the take, including every gap between words. Leave
 * authored compositions, motion, existing looks and locked shots alone. */
export function fitCaptionArea(project: EditProject): EditProject | undefined {
  const [clip] = project.clips;
  if (project.clips.length !== 1 || project.aspectRatio !== "16:9" ||
      !clip.assetId || clip.track !== "video" || clip.fit !== "contain" ||
      clip.graphic || clip.hidden || clip.locked || clip.groupId ||
      clip.shotTransition || clip.transitionHandle || clip.canvasMatch ||
      clip.visual || clip.visualStart != null || clip.visualDuration != null ||
      project.trackSettings?.length || project.captionStyle || project.captionAppearance ||
      project.editStyleTemplate || project.referenceStyleBrief?.trim() ||
      !project.transcript.length || clip.start !== 0 || !Number.isFinite(clip.duration) ||
      clip.duration !== project.duration || !(clip.duration > 0)) return;

  // Use one measured, static face for these landscape presentations.
  const fontId = "roboto-bold";
  const font = editorFontMetrics(fontId);
  if (!font) return;
  const appearance = {
    fontId, size: 3.8, maxCharacters: 42, wrap: "phrase-v1" as const,
    position: "bottom" as const, margin: 5, outline: 0.14,
  };
  const formatted = { ...project, captionStyle: "classic", captionAppearance: appearance };
  const preset = getCaptionPreset(formatted.captionStyle, appearance);
  const cues = projectDisplayCaptions(formatted);
  if (!cues.length || cues.length !== project.transcript.length) return;
  let rows = 0;
  const normalize = (s: string) => s.trim().replace(/\s+/gu, " ");
  for (const [i,cue] of cues.entries()) {
    if (cue.sourceClipId !== clip.id || !cue.text.trim() || cue.captionSide ||
        cue.numberReveal || cue.emphasis || cue.id !== project.transcript[i].id ||
        !(cue.start >= 0 && cue.end > cue.start && cue.end <= project.duration) ||
        (i && cues[i - 1].end > cue.start) ||
        missingEditorFontCharacters(fontId, cue.text).length) return;
    const wrapped = captionLines(cue.text, preset);
    const lines = wrapped.split("\n");
    if (lines.length > 2 || normalize(wrapped) !== normalize(cue.text) ||
        lines.some(line => captionLineWidth(line, preset) + 2 * preset.outline > 79)) return;
    rows = Math.max(rows, lines.length);
  }

  // Type height is measured in % of width. Margin and pose use % of height.
  // Reserve two percent between picture and ink and one percent above.
  const band = Math.ceil(preset.margin + 2 +
    (rows * preset.size * Math.max(1.2, font.height) + 2 * preset.outline) * 16 / 9);
  if (band > 26) return;
  const visual = normalizeVisual({ y: (1 - band) / 2, scale: (99 - band) / 100 });
  return { ...formatted, clips: [{ ...clip, visual }] };
}
