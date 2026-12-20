import { normalizeTranscriptWords } from "./transcript-timing";
import type { TranscriptSegment } from "./workspace";

/** The phase travels with the final word through editorial cuts. Keep the
 * source transcript, word times and all preceding caption text unchanged. */
export function numberRevealAt(segment: TranscriptSegment) {
  const hint = segment.numberReveal;
  if (!hint || !segment.id?.startsWith("chat-caption-") || !segment.sourceClipId ||
      hint.text !== segment.text || !Number.isFinite(hint.phase) ||
      hint.phase < 0 || hint.phase > .4 || !/\s\d{1,3}$/.test(segment.text)) return;
  const words = normalizeTranscriptWords(segment.text, segment.words);
  const last = words?.at(-1);
  if (!last || !/^\d{1,3}$/.test(last.text) || !segment.text.endsWith(" " + last.text) ||
      last.start <= segment.start || last.end > segment.end + .001 ||
      last.end - last.start < .18 || last.end - last.start > 1) return;
  return last.start + hint.phase * (last.end - last.start);
}

/** Restore only bounded display information on a matching reconciled row.
 * This intentionally remains outside canonical source transcription hashes. */
export function withNumberReveals(rows: TranscriptSegment[], supplied: unknown) {
  if (!Array.isArray(supplied)) return rows;
  const marked = new Map<string, TranscriptSegment["numberReveal"]>();
  for (const row of supplied) {
    if (typeof row?.id !== "string" || !row.numberReveal) continue;
    const { text, phase, confirmationAt } = row.numberReveal;
    marked.set(row.id, marked.has(row.id) ? undefined : {
      text, phase,
      ...(Number.isFinite(confirmationAt) && confirmationAt > 0 && confirmationAt <= 86400
        ? { confirmationAt } : {}),
    });
  }
  if (!marked.size) return rows;
  return rows.map(row => {
    const numberReveal = marked.get(row.id);
    if (!numberReveal) return row;
    const candidate = { ...row, numberReveal };
    return numberRevealAt(candidate) == null ? row : candidate;
  });
}
