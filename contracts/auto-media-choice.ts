import type { EditOperation } from "./workspace";

export const GENERATION_CHOICE = "supporting-media-v1";
export const GENERATION_LABEL = "Generate new images and videos";
export const NO_GENERATION =
  "Paid image and video generation is off. Use existing assets only. For a broll operation use a verified assetId or omit it. Do not write a generation prompt.";
export const STOCK_OFF =
  "Stock search is off. Do not suggest or request a new stock search.";

// Respect unambiguous whole-brief prohibitions. Conditional requests,
// quotations, exclusions of a single format and narrow directions remain
// with the planner. The explicit switch is authoritative in every language.
export function excludesNewMedia(brief: unknown): boolean {
  if (typeof brief !== "string" || !brief) return false;
  const lines = brief
    .toLowerCase()
    .normalize("NFC")
    .replaceAll("’", "'")
    .split(/[.!?;\n]+/);
  const none =
    /^(?:no|without|avoid|never use|do not use|don't use) (?:any )?(?:(?:ai[- ]?)?generated|new|paid|synthetic) (?:media|assets|visuals|footage|images and videos|images or videos|videos or images|videos and images)$/;
  const forbid =
    /^(?:do not|don't|never) generate (?:any |new )?(?:media|assets|visuals|anything|images or videos|videos or images)$/;
  const own =
    /^(?:use |stick to )?(?:only (?:my |the )?(?:original |existing |uploaded |source )?(?:footage|clips|recordings)|(?:my |the )?(?:original |existing |uploaded |source )?(?:footage|clips|recordings) only)$/;
  const italiano =
    /^(?:(?:non generare|non creare) (?:nulla|niente|nuovi contenuti|immagini o video|video o immagini|nuove immagini o video)|(?:niente|senza|nessun|no) (?:media|contenuti|immagini e video|immagini o video) (?:a pagamento|generati|generati con (?:l')?ia)|(?:usa |utilizza )?solo (?:i |le |il )?(?:miei |mie |mio )?(?:filmati|clip|video|riprese|materiale) (?:originali|caricati|caricate|forniti|fornite|originale|caricato))$/;
  return lines.some(line => {
    const normalized = line
      .trim()
      .replace(/\s+/g, " ")
      .replace(/^(?:please|per favore),? /, "")
      .replace(/,? (?:please|per favore)$/, "");
    return [none, forbid, own, italiano].some(re => re.test(normalized));
  });
}

/** The low-level generation dispatch uses the same predicate as the quote. */
export function needsSupportingGeneration(
  operation: Pick<EditOperation, "type" | "parameters">
) {
  return (
    operation.type === "broll" &&
    !operation.parameters?.assetId &&
    typeof operation.parameters?.prompt === "string" &&
    !!operation.parameters.prompt.trim()
  );
}
