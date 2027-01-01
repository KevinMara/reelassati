/** A shortcut is safe only when the latest turn is about exactly one
 * published price topic. Unknown words, another language or mixed issues
 * stay with the support assistant along with the actual price facts. */
const planQuestion =
  /\b(?:pricing|prices?|plans?|sales|contract|month(?:ly)?|annual(?:ly)?|yearly|prezz[io]|pian[io]|vendite|contratto|mensil[ei]|annual[ei]|creator|pro|studio)\b/iu;
const addCredits =
  /\b(?:top[ -]?ups?|ricaric(?:a|he)|(?:buy|purchase|add|get|comprare|acquistare|aggiungere) (?:more |extra |altri )?(?:credits?|crediti))\b/iu;
const english = new Set(
  "a an and are at all annual annually billing brand brands buy can charge compare comparison connected contract conversation cost costs creator credit credits contact does each every for full get have help how human i in include included includes is it manage many me month monthly more much my need of one or per person plan plans please prefer price prices pricing pro purchase sales show single small social account accounts solo studio team tell the their to top up ups topup topups what which with year yearly your add extra want talk am m agency client clients portfolio usd us reelassati do about".split(
    " "
  )
);
const italian = new Set(
  "a acquisto acquistare aggiungere altri annuale annuali anno annuo ai al alla alle brand che collegati collegato come comprare con confronto confronta completo contratto costa costano costi costo creator crediti del della di e è extra fatturazione fino gestione gestisco ho i il in include inclusi include la le mensile mensili mese mi mostra mostrami pago per persona piani piano piccolo preferisco prezzi prezzo pro qual quale quali quanti quanto ricarica ricariche servono si singolo social sono studio team tra un una vendite vorrei parlare supporto account agenzia clienti portfolio euro usd reelassati ci nel degli l grazie favore".split(
    " "
  )
);

export function guidedPriceTopic(
  latest: string,
  locale: string,
  prior: boolean
) {
  const language = locale.toLowerCase().split(/[-_]/u)[0];
  // Continue an existing sales conversation into a draft only. Explicit
  // confirmation must not depend on the provider being available. Keep
  // unrelated billing or account issues on the general support path.
  if (
    prior &&
    ((language === "en" &&
      /^(?:please )?(?:confirm and )?(?:route|send|forward) (?:it|this|the ticket) to (?:the )?(?:billing|sales) team[.!]?$/iu.test(
        latest.trim()
      )) ||
      (language === "it" &&
        /^(?:per favore )?(?:conferma e )?(?:invia|inoltra) (?:il ticket |questo )?al team (?:vendite|fatturazione)[.!]?$/iu.test(
          latest.trim()
        )))
  )
    return "plan";
  const vocabulary =
    language === "it" ? italian : language === "en" ? english : null;
  const words = latest.toLowerCase().match(/[\p{L}\p{N}\p{M}]+/gu);
  if (
    !vocabulary ||
    !words ||
    words.length > 24 ||
    words.some(word => !vocabulary.has(word) && !/^(?:1|3|5|10)$/u.test(word))
  )
    return;
  if (addCredits.test(latest))
    return planQuestion.test(latest) ? undefined : "topup";
  if (
    /\b(?:credits?|crediti)\b/iu.test(latest) &&
    !/\b(?:plans?|pian[io]|creator|pro|studio|monthly|mensil[ei])\b/iu.test(
      latest
    )
  )
    return;
  if (
    planQuestion.test(latest) ||
    (prior && /\b(?:agency|agenzia|team|account|brand|brands)\b/iu.test(latest))
  )
    return "plan";
}

/** Remove common support secrets from the provider copy only. Ticket
 * ownership and the customer's visible message remain independent. */
export function supportExcerpt(content: string) {
  return content
    .replace(/https?:\/\/[^\s]+[?#]\S+/giu, "[link]")
    .replace(/\b[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}\b/giu, "[email]")
    .replace(/\bbearer\s+\S+/giu, "[token]")
    .replace(
      /\b(password|passcode|reset code|otp|api[ _-]?key|secret|token|codice di verifica)\s*(?:is|è|[:=])\s*\S+/giu,
      "$1 [private]"
    )
    .replace(/\b(?:\d[ -]?){13,19}\b/gu, "[private]");
}

export const SUPPORT_DIRECTION = [
  "Answer every part of the latest question. A mention of credits, an error, a charge or missing balance is not a request to buy more. Follow the user's latest topic even after a pricing discussion.",
  "Reply in the explicitly requested language, otherwise use the supplied locale. Translate proposed answers, labels and any draft as well. Never convert USD by changing the symbol.",
  "You cannot inspect the user's ledger or perform account actions. Do not infer settlement, release, ability to publish or support escalation from a message. Ask for the receipt status or displayed reference without sensitive details.",
  "For an interrupted script, copy or custom research request, explain that an unchanged retry in the same tab, account and brand can recover the same attempt. An edited brief or a new request after completion can incur a new charge. Do not promise a refund or a free retry.",
].join(" ");
