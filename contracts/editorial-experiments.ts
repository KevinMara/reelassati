/** Only a closed set of experiment directions crosses pages. No imported
 * captions, account identifiers, audience counts or arbitrary prompt text. */
export type EditorialExperiment = "opening" | "payoff";

export function editorialExperiment(
  value: unknown
): EditorialExperiment | undefined {
  return value === "opening" || value === "payoff" ? value : undefined;
}

export function scriptExperiment(value: unknown): string {
  switch (editorialExperiment(value)) {
    case "opening":
      return "Opening test. Compare one truthful result-first hook with one curiosity-led hook for the same topic and payoff. Rank by how quickly the intended viewer can recognize a specific reason to stay. Show what can actually be filmed in the first shot. Keep the promised proof and ending fixed. Preserve the user's explicit direction.";
    case "payoff":
      return "Payoff test. Keep the chosen opening and premise fixed. Make the ending worth sending to a specific person by showing a useful step, a revealing contrast, or a moment of recognition supported by the brief. Resolve the opening in picture and words. Avoid generic requests for shares. Preserve the user's explicit direction.";
    default:
      return "";
  }
}

export function optimizationExperiment(
  value: unknown,
  rows: readonly { start: number; end: number; role: string }[]
): string {
  const test = editorialExperiment(value);
  if (!test || !rows.length) return "";
  const row =
    test === "opening"
      ? rows[0]
      : ([...rows]
          .reverse()
          .find(
            item =>
              item.role === "payoff" ||
              item.role === "proof" ||
              item.role === "resolution"
          ) ?? rows[rows.length - 1]);
  const direction =
    test === "opening"
      ? "Try one alternate entry into the same story. Check the first intelligible spoken thought and first legible picture. Prefer the earliest honest demonstration of the promise if it beats the current opening. Preserve necessary setup and the payoff."
      : "Keep the original promise and opening. Test whether the viewer can see and understand the payoff long enough to remember and share it. Protect the proof, meaningful reaction or closing action. Do not insert generic engagement requests.";
  return (
    "EDITORIAL TEST at " +
    row.start.toFixed(2) +
    "–" +
    row.end.toFixed(2) +
    "s (source time). " +
    direction +
    " Hold unrelated edits fixed for this comparison. Leave the source unchanged if the alternative lacks support. An experiment is a hypothesis. No retention, reach or shares for this recording can be inferred from other posts."
  );
}
