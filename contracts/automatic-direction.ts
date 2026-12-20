export const OPEN_DURATION = "No requested duration constraint. Choose the finished length from the available footage, brief, genre and story; do not impose a hidden exact target or derive one from the source or timeline duration.";
export const DETECT_ENDING = "Detect the last meaningful ending from source evidence and finish on a complete thought, action or payoff.";

/** Editing direction only. A complete, unqualified delegation can use the
 * same footage measurements as a blank Auto-edit. Never strip qualifiers
 * or use this as consent for media purchases. Keep the actual user text. */
const delegations = new Set([
  "automatic", "auto", "auto edit", "auto-edit", "edit it", "edit the video",
  "edit this video", "make it better", "improve this video", "improve it",
  "make it great", "make it look great",
  "make it look good", "make it professional", "make it look professional",
  "make it perfect", "do your best", "you decide", "your choice",
  "do what you think is best", "use your judgment", "use your judgement",
  "automatico", "montaggio automatico", "monta il video", "montalo",
  "fai tu", "decidi tu", "fai del tuo meglio", "miglioralo", "rendilo perfetto",
  "rendilo professionale", "fai un montaggio professionale",
  "tú decides", "hazlo profesional", "haz lo que creas mejor",
  "à toi de choisir", "fais de ton mieux", "mach es professionell", "entscheide du",
  "você decide", "faz o teu melhor", "jij beslist", "doe je best",
  "zdecyduj sam", "tu decizi", "sen karar ver", "вирішуй сам",
  "решай сам", "решай сама", "أنت تقرر", "तुम तय करो", "आप तय करें",
  "おまかせ", "お任せします", "알아서 해줘", "你决定", "你看着办", "bạn quyết định",
  "du bestemmer", "du bestämmer", "päätä sinä", "rozhodni ty", "dönts te",
  "αποφάσισε εσύ", "תחליט אתה", "kamu yang tentukan", "คุณตัดสินใจเลย",
]);

/** Mixed or generated Analyzer copy cannot grant an exception to source
 * protection. Keep the actual request for every edit-scope decision. */
export function canAuthorizeGraphics(
  project: { analyzerOptimization?: unknown },
  request: string
): boolean {
  return !project.analyzerOptimization && !/\banalyzer\s+optimization\s+brief\b/iu.test(request);
}

export function delegatesEditChoices(request: unknown): boolean {
  if (typeof request !== "string") return false;
  if (!request.trim()) return true;
  if (request.length > 120) return false;
  const direction = request.trim().normalize("NFC").toLowerCase()
    .replace(/[.!！。…]+$/u, "").replace(/\s+/gu, " ").trim()
    .replace(/^(?:please|per favore),? /u, "")
    .replace(/,? (?:please|per favore)$/u, "");
  return delegations.has(direction);
}

/** A whole-request delegation such as "auto" shouldn't inject automotive
 * stock hints. Preserve the resolved command when the request is absent. */
export function automaticCatalogQuery(request: unknown, resolvedDirection: string): string {
  return delegatesEditChoices(request) ? "" : resolvedDirection;
}
