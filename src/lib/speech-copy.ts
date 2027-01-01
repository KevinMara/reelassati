import {
  AI_TEXT_MARKER_PREFIX,
  AI_TEXT_MARKER_SUFFIX,
  extractTextProvenanceToken,
} from "@contracts/compliance";

/** Keep saved and copied text marked. Only words meant for speech belong
 * in the voice editor, its quote, and the synthesis request. */
export function speechCopy(value: string) {
  if (!value.includes(AI_TEXT_MARKER_PREFIX)) return value;
  return value
    .split(AI_TEXT_MARKER_PREFIX)
    .map((part, index) => {
      if (!index) return part;
      const end = part.indexOf(AI_TEXT_MARKER_SUFFIX);
      const marked = AI_TEXT_MARKER_PREFIX + part;
      return end >= 0 && extractTextProvenanceToken(marked)
        ? part.slice(end + AI_TEXT_MARKER_SUFFIX.length)
        : marked;
    })
    .join("");
}
