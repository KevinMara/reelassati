import { normalizeTranscriptWords } from "./transcript-timing";
import type { TranscriptSegment } from "./workspace";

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
