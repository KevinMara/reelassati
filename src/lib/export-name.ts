/** Keep the visible title intact in the project. Limit this one filename
 * segment by UTF-8 bytes as well as length, leaving room for the extension
 * and the browser's duplicate suffix. */
export function exportName(title: string, extension: "mp4" | "webm") {
  const clean = Array.from(title, ch => (ch.charCodeAt(0) < 32 ? "-" : ch))
    .join("")
    .normalize("NFC")
    .replace(/[\\/<>:"|?*\u007f\u202a-\u202e\u2066-\u2069]/gu, "-")
    .replace(/^[.\s]+|[.\s]+$/gu, "")
    .replace(/(?:\.(?:mp4|webm|mov|m4v))+$/iu, "");
  const encoder = new TextEncoder();
  const segments =
    typeof Intl.Segmenter === "function"
      ? new Intl.Segmenter().segment(clean)
      : Array.from(clean, segment => ({ segment }));
  let name = "",
    bytes = 0;
  for (const { segment } of segments) {
    bytes += encoder.encode(segment).length;
    if (bytes > 228 || name.length + segment.length > 140) break;
    name += segment;
  }
  name = name.replace(/[.\s]+$/gu, "") || "My video";
  if (/^(?:con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/iu.test(name))
    name = "_" + name;
  return name + "." + extension;
}
