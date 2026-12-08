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

// A finished editorial status may be named directly in the cue's timing clause.
// Only the modifier itself is portable. Other sentences, claims, names and
// conditional or negated events do not supply alternate display wording.
const eventModifier = /^\s+(?:when (?:the )?(corrected|updated|revised|confirmed|final|original) (?:details|announcements?|takes?|versions?|schedules?|steps?) (?:is|are) (?:shown|spoken|displayed|heard)|quando (?:vengono mostrati|viene mostrata|si sentono) (?:i dettagli|la versione|i passaggi) (corrett[ai]|aggiornat[ai]|confermat[ai]|final[ei]|original[ei]))\s*$/iu;
const lockedWording = /\b(?:exact(?:ly)?|literal(?:ly)?|verbatim|as (?:written|provided|given)|word for word|unchanged|(?:do not|don['’]t|never) (?:shorten|abbreviate|reword|paraphrase)|(?:call|label|title|name) (?:it|them)|(?:write|display|spell|use) (?:the )?(?:word|wording|phrase)|(?:title|label|cue) (?:must |should )?(?:say|read)s?|esattamente|testualmente|invariat[oa]|alla lettera|chiamal[oi])\b/iu;

/** Read the human brief alone. Preserve the role and any directly scoped alternate. */
export function requestedEditorialCueCopy(request: string): Map<string, string[]> {
  const clean = request.normalize("NFKC");
  const labels = new Map<string, string[]>();
  if (prescribedCopy.test(clean)) return labels;
  const locked = lockedWording.test(clean);

  for (const sentence of clean.split(/[.!?;\n]+/u)) {
    if (!affirmative.test(sentence) || negated.test(sentence) || audioCue.test(sentence)) continue;
    const matches = relationship.flatMap(pattern => [...sentence.matchAll(pattern)]);
    for (const match of matches.sort((a, b) => a.index - b.index)) {
      const role = match[1];
      const event = locked ? undefined : eventModifier.exec(sentence.slice(match.index + match[0].length));
      const modifier = event?.[1] ?? event?.[2];
      const key = role.toLowerCase();
      labels.set(key, modifier && !labels.has(key) ? [role, modifier] : [role]);
    }
  }
  const allCopy = [...labels.values()].flat().map(text => text.toLowerCase());
  for (const [key, [role, alternate]] of labels)
    if (alternate && allCopy.filter(text => text === alternate.toLowerCase()).length > 1)
      labels.set(key, [role]);
  return labels;
}

export function requestedEditorialCueLabels(request: string): string[] {
  return [...requestedEditorialCueCopy(request).values()].map(([role]) => role);
}
