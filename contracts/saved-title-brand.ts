import { solidColorContrast } from "./graphic-readability";
import type { BrandKit, TimelineClip } from "./workspace";

type Palette = Pick<BrandKit, "primaryColor" | "accentColor">;
const swatch = (value: unknown) =>
  typeof value === "string" && /^#[\da-f]{6}$/iu.test(value) ? value.toUpperCase() : undefined;

/** A saved design normally carries its exact colors. Only the creator's
 * separate, unambiguous title direction can override them for this use. */
export function requestedTitlePalette(request: string, kit?: Palette): Palette | undefined {
  const primaryColor = swatch(kit?.primaryColor), accentColor = swatch(kit?.accentColor);
  if (!primaryColor || !accentColor || primaryColor === accentColor) return;
  // Keep the words in quoted copy together, even across a sentence break.
  const clauses = request.toLowerCase().replace(
    /"[^"]*"|“[^”]*”|«[^»]*»|‘[^’]*’|(?:^|\s)'[^']*'|\x60[^\x60]*\x60/gu,
    quote => quote.replace(/[.!;\n]+/gu, " ")
  ).replace(/’/gu, "'")
    .split(/[.!;\n]+/u).map(line => line.trim().replace(/\s+/gu, " ")).filter(Boolean);
  const wants = (line: string) =>
    /^(?:please,? )?(?:use|apply) (?:(?:my|our|the) )?brand(?: kit)?(?:'s)? (?:colou?rs|palette) (?:for|on|to) (?:the |this |my )?(?:title|headline|title card)$/u.test(line) ||
    /^(?:per favore,? )?(?:usa|applica) (?:i colori|la palette) del (?:mio |nostro )?brand(?: kit)? (?:per il|al|sul) titolo$/u.test(line);
  if (clauses.filter(wants).length !== 1) return;
  for (const clause of clauses) {
    if (wants(clause)) continue;
    if (/^(?:keep|preserve|leave) (?:the |my )?(?:original )?(?:video|footage|shot) colou?rs(?: unchanged)?$/u.test(clause)) continue;
    if (/#[\da-f]|\b(?:colou?rs?|palette|foreground|background|brand|ink|color[ei]|sfondo|marchio)\b/u.test(clause)) return;
    if (/\b(?:titles?|headline|design|graphics?|lettering|panel|card|titol[oi]|grafic[ah]e?|testo)\b/u.test(clause) &&
        /\b(?:lock(?:ed)?|unchanged|exact(?:ly)?|as is|intact|untouched|retain|keep|preserve|leave|not|never|don't|identic[oa]|bloccat[oa]|invariat[oa]|mantieni|conserva|lascia|non|red|green|blue|white|black|yellow|pink|gold|orange|purple|navy|ross[oa]|verde|blu|bianc[oa]|ner[oa]|giall[oa])\b/u.test(clause)) return;
  }
  return { primaryColor, accentColor };
}

/** Only simple, newly placed labels have known ink and plate controls.
 * A model can select their roles but cannot supply another palette. */
export function titleSwatches(
  clip: TimelineClip,
  content: Record<string, unknown>,
  palette: Palette
) {
  const saved = clip.graphic;
  if (!saved || saved.native || clip.locked || saved.secondaryText || content.secondaryText ||
      typeof content.text !== "string" || !content.text.trim() || !swatch(saved.color) ||
      (saved.kind !== "text" && saved.kind !== "callout")) return;
  const { primaryColor, accentColor } = palette;
  const ink = swatch(content.color);
  const supplied = ink === primaryColor || ink === accentColor;
  if (saved.kind === "text") return supplied ? { color: ink } : undefined;
  if (!swatch(saved.background) || solidColorContrast(primaryColor, accentColor) < 4.5) return;
  const brighter = (a: string, b: string) =>
    solidColorContrast(a, "#000000") > solidColorContrast(b, "#000000");
  // For an omitted assignment keep the saved light-on-dark or dark-on-light
  // relationship. Change neither the archived layer nor its geometry.
  const primaryInk = supplied ? ink === primaryColor
    : brighter(saved.color, saved.background) === brighter(primaryColor, accentColor);
  return primaryInk
    ? { color: primaryColor, background: accentColor }
    : { color: accentColor, background: primaryColor };
}
