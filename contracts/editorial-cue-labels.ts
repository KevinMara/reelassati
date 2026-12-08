// Only short narrative functions can be supplied this way. Facts and claims
// still require source evidence or an explicit text instruction.
const englishRole = "(?:(?:first|second|last|initial|original|final|corrected|confirmed) (?:take|step|announcement|attempt|result|version)|confirmation|correction|comparison|demonstration|recap|summary|reveal|before|after)";
const italianRole = "(?:(?:prima|seconda|ultima) (?:ripresa|prova|versione)|(?:primo|secondo|ultimo) (?:tentativo|annuncio|passaggio)|conferma|correzione|confronto|riepilogo|prima|dopo)";
const relationship = [
  new RegExp(`\\b(${englishRole})\\s+(?:visual\\s+)?(?:cue|signpost|marker|label)s?\\b`, "giu"),
  new RegExp(`\\b(?:cue|signpost|marker|label)s?\\s+(?:for|at|on|to mark)\\s+(?:the\\s+)?(${englishRole})\\b`, "giu"),
  new RegExp(`\\b(?:segnal[ei]|indicatore|etichetta)(?:\\s+(?:visiv[oa]|neutr[oa]|distint[oa]|breve))?\\s+(?:di|per|alla?|al)\\s+(?:(?:il|la)\\s+)?(${italianRole})\\b`, "giu"),
];
const affirmative = /\b(?:use|add|give|mark|insert|put|show|include|create|place|usa|aggiungi|inserisci|metti|mostra|crea|segna)\b/iu;
const negated = /\b(?:no|never|not|don['’]t|without|avoid|exclude|skip|omit|non|nessun[ao]?|mai|senza|evita|ometti)\b/iu;
const audioCue = /\b(?:sound|audio|musical|sonor[oa]|musicale)\b/iu;
const prescribedCopy = /["“«]|(?:^|\s)[‘'][^’'\n]+[’']|\b(?:exact (?:text|words|copy|wording)|(?:no|without) (?:on-screen )?(?:text|words|labels)|text[- ]free|(?:audio|sound)[- ]only|(?:no|without) (?:visual|graphic) cues?|(?:don['’]t|do not|never) (?:display|label|write|show) (?:the |any )?(?:text|words|labels)|senza (?:testo|scritte)|solo (?:audio|suono))\b/iu;

/** Read the human brief alone. Return verbatim labels explicitly tied to a cue. */
export function requestedEditorialCueLabels(request: string): string[] {
  const clean = request.normalize("NFKC");
  if (prescribedCopy.test(clean)) return [];

  const labels = new Map<string, string>();
  for (const sentence of clean.split(/[.!?;\n]+/u)) {
    if (!affirmative.test(sentence) || negated.test(sentence) || audioCue.test(sentence)) continue;
    const matches = relationship.flatMap(pattern => [...sentence.matchAll(pattern)]);
    for (const match of matches.sort((a, b) => a.index - b.index)) {
      const role = match[1];
      labels.set(role.toLowerCase(), role);
    }
  }
  return [...labels.values()];
}
