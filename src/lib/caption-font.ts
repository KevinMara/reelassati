import { getCaptionPreset, type CaptionAppearance } from "@contracts/editor-presets";
import { editorFont, missingEditorFontCharacters } from "@contracts/editor-fonts";
import type { TranscriptSegment } from "@contracts/workspace";

/** Editor Sans cannot draw Devanagari in the export worker. Resolve the
 * same single bundled face for the preview, font packet and subtitle track.
 * Never substitute for a named face or change the saved appearance. */
export function captionTypeface(
  segments: readonly TranscriptSegment[],
  presetId?: string,
  appearance?: CaptionAppearance
) {
  const face = "notosansdevanagari-semibold";
  if ((appearance?.fontId && appearance.fontId !== "default") ||
      !segments.some(s => /\p{Script=Devanagari}/u.test(s.text))) return appearance;
  const preset = getCaptionPreset(presetId, appearance);
  if (preset.fontId || !editorFont(face) ||
      segments.some(s => missingEditorFontCharacters(face, preset.uppercase ? s.text.toUpperCase() : s.text).length))
    return appearance;
  return { ...appearance, fontId: face };
}
