import { captionLines, getCaptionPreset } from "@contracts/editor-presets";
import { editorFontMetrics, missingEditorFontCharacters } from "@contracts/editor-fonts";
import type { Asset, EditProject } from "@contracts/workspace";

/**
 * Only at short creation. Use the clear upper band of a contained landscape
 * frame. No rewriting the SRT, guessing phrase clocks or adding a graphic.
 */
export function freshShortCaptionLayout(project: EditProject, asset: Asset, importedSubtitles = false) {
  const { clips, transcript } = project;
  const [clip] = clips;
  const multiline = transcript.some(cue => /[\r\n]/.test(cue.text));
  const { width, height } = asset;
  if (
    !width || !height || !Number.isFinite(width) || !Number.isFinite(height) ||
    height <= 0 || width / height < 1.6 || project.aspectRatio !== "9:16" ||
    clips.length !== 1 || clip.assetId !== asset.id || clip.track !== "video" ||
    clip.fit !== "contain" || clip.locked || clip.hidden || clip.visual ||
    project.captionStyle || project.captionAppearance || project.editStyleTemplate ||
    project.revisions.length || project.proposedChanges.length ||
    !transcript.length || transcript.length > 200 || (multiline && !importedSubtitles) ||
    transcript.some((cue, i) =>
      cue.sourceClipId !== clip.id ||
      !(cue.start >= 0 && cue.end > cue.start && cue.end <= project.duration) ||
      (i > 0 && cue.start < transcript[i - 1].end) ||
      !cue.text.trim() || cue.text.length > 120 ||
      (multiline && (cue.words || cue.emphasis || cue.captionSide || cue.numberReveal)) ||
      missingEditorFontCharacters("roboto-bold", cue.text).length > 0
    )
  ) return;

  // Prefer one or two readable lines. A long imported cue without finer
  // timings must stay intact. Limit its footprint rather than shrinking it
  // into two condensed lines or spreading it over the source picture.
  for (const [size, maxLines] of [[6.2, 2], [5.6, 2], [5.2, 2], [4.8, 3]]) {
    const appearance = {
      wrap: "phrase-v1" as const,
      fontId: "roboto-bold", size, margin: 17, maxCharacters: 38,
      position: "top" as const, outline: 0.14,
    };
    const preset = getCaptionPreset("classic", appearance);
    if (transcript.every(cue => {
      const wrapped = captionLines(cue.text, preset);
      // Preserve every authored line. Do not trade a larger face for an extra row.
      if (multiline && /[\r\n]/.test(cue.text) && wrapped !== cue.text) return false;
      return wrapped.split("\n").length <= (multiline ? 2 : maxLines) &&
        wrapped.replace(/\s+/gu, " ") === cue.text.trim().replace(/\s+/gu, " ");
    })) {
      if (multiline) {
        // Both preview and ASS use the bundled face's measured line height.
        // Leave at least 2.5% of the portrait height above the picture.
        const band = 50 * (1 - (9 / 16) * (height / width));
        const rows = 2 * size * (9 / 16) * editorFontMetrics(appearance.fontId)!.height;
        appearance.margin = Math.min(40, Math.floor(band - rows - 2.5));
      }
      return { captionStyle: preset.id, captionAppearance: appearance };
    }
  }
}
