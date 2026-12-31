import { captionLineWidth, captionLines, type CaptionPreset } from "./editor-presets";
import { editorFontMetrics, missingEditorFontCharacters } from "./editor-fonts";
import { shortReplyInside } from "./short-reply";
import type { TranscriptSegment } from "./workspace";

type ReplySlot = { lines: number; height: number; offset: number };

/** A fully contained reply has its own clock and line. Reserve that line
 * throughout the question so its appearance doesn't shift the question.
 * The preview and the subtitle writer both use canvas-width units. */
export function captionReplySlots(segments: readonly TranscriptSegment[], p: CaptionPreset) {
  const slots = new Map<string, ReplySlot>();
  const font = editorFontMetrics(p.fontId);
  const still = p.animation === "none" && !p.motion;
  const centered = p.animation === "motion" && p.motion?.unit === "line" &&
    p.motion.amount === 0 && p.motion.verticalAnchor === "center" &&
    p.motion.anchor === "center" && !p.motion.glow && !p.motion.blur;
  if (!font || p.id !== "classic" || p.wrap !== "phrase-v1" || p.uppercase ||
    p.position !== "top" || p.background || (!still && !centered) ||
    segments.length < 2 || segments.length > 200) return slots;

  // Require exactly two overlapping, ordered, editable phrases. A longer
  // interruption or a third concurrent cue needs its own placement review.
  const ids = new Set<string>();
  for (const [i, cue] of segments.entries()) {
    if (!cue.id || ids.has(cue.id) || !Number.isFinite(cue.end) ||
      !(cue.start >= 0 && cue.end > cue.start) ||
      (i > 0 && cue.start < segments[i - 1].start)) return slots;
    ids.add(cue.id);
  }
  let end = -Infinity;
  for (let i = 0; i + 1 < segments.length; i++) {
    const outer = segments[i], reply = segments[i + 1];
    const previousEnd = end;
    end = Math.max(end, outer.end);
    if (reply.start >= outer.end || previousEnd > outer.start ||
      segments[i + 2]?.start < outer.end || !outer.sourceClipId || outer.sourceClipId !== reply.sourceClipId ||
      !shortReplyInside(outer, reply)) continue;
    if ([outer, reply].some(cue => cue.words || cue.emphasis || cue.captionSide ||
      cue.numberReveal || cue.text.length > 120 || /[\r\n]/u.test(cue.text) ||
      missingEditorFontCharacters(p.fontId, cue.text).length)) continue;
    const question = captionLines(outer.text, p).split("\n");
    if (question.length > 2 || captionLines(reply.text, p) !== reply.text ||
      [...question, reply.text].some(line => captionLineWidth(line, p) > 84)) continue;
    const lines = question.length + 1;
    const height = lines * font.height * p.size;
    if (height + 2 * p.outline > 31.5) continue;
    slots.set(outer.id, { lines, height, offset: 0 });
    slots.set(reply.id, { lines, height, offset: question.length * font.height * p.size });
  }
  return slots;
}
