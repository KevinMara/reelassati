/** Older workers ignore price fields and some replay keys. Use a distinct
 * endpoint when the old worker could repeat or overcharge a purchase.
 * The alias conveys no authority. The worker always computes its own tariff. */
const actions = [
  "/api/trends",
  "/api/ai/script",
  "/api/ai/transcribe",
  "/api/ai/speech",
  "/api/ai/publication-copy",
  "/api/ai/image",
  "/api/video/jobs",
  "/api/ai/editor-chat",
  "/api/ai/edit-plan",
];

export const CREDIT_QUOTE_CHANGED =
  "The credit quote changed. Review the current cost before generating.";

export function quotedActionPath(path: string) {
  return actions.includes(path) ? path.replace("/api/", "/api/quoted/") : path;
}

export function canonicalActionPath(path: string) {
  const match = actions.find(action => quotedActionPath(action) === path);
  return match ?? path;
}

export function acceptsActionPrice(
  supplied: unknown,
  expected: number,
  previous: number,
  requireExplicit = false
) {
  return (
    Number.isSafeInteger(expected) &&
    expected > 0 &&
    (supplied === expected ||
      (!requireExplicit && supplied === undefined && expected === previous))
  );
}

export const INCOMPLETE_EDITORIAL_TEXT =
  "No usable text came back. No credits were used.";
export const SCRIPT_COPY_CONFLICT =
  "The generated narration differs from the script. No credits were used.";
export const SCRIPT_RETRY_UNAVAILABLE =
  "This tab couldn't save a retry ID. Allow browser storage before generating. No request was sent.";
export const UNCONFIRMED_EDITORIAL_DELIVERY =
  "Delivery is uncertain. Retry unchanged in this tab. A new request may cost credits.";

export function isEditorialNotice(value: string) {
  return (
    value === CREDIT_QUOTE_CHANGED ||
    value === INCOMPLETE_EDITORIAL_TEXT ||
    value === SCRIPT_COPY_CONFLICT ||
    value === SCRIPT_RETRY_UNAVAILABLE ||
    value === UNCONFIRMED_EDITORIAL_DELIVERY
  );
}
