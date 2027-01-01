/** Only closed categories cross pages. Never pass CSV rows, account or
 * post identifiers, audience counts or arbitrary text to another brief. */
export type EditorialExperiment = "opening" | "payoff";

export function editorialExperiment(
  value: unknown
): EditorialExperiment | undefined {
  return value === "opening" || value === "payoff" ? value : undefined;
}

export type ResultDirection = "higher" | "lower" | "similar";
export type PostSignals = {
  reach: ResultDirection;
  nonFollowers?: ResultDirection;
  shares?: ResultDirection;
};
const comparisonPlatforms = [
  "instagram", "tiktok", "youtube", "facebook", "twitter", "linkedin",
] as const;

export function isComparisonPlatform(
  value: string
): value is (typeof comparisonPlatforms)[number] {
  return comparisonPlatforms.some(platform => platform === value);
}

export type ComparisonOutcome = PostSignals & {
  age: 24 | 168;
  platform: (typeof comparisonPlatforms)[number];
  earlierWeak?: PostSignals;
};

export function nextExperiment(signals: PostSignals): EditorialExperiment {
  const exposure = signals.nonFollowers ?? signals.reach;
  return signals.shares &&
    exposure !== "lower" &&
    (signals.shares === "lower" ||
      (exposure === "higher" && signals.shares !== "higher"))
    ? "payoff"
    : "opening";
}

export function testMetric(test: EditorialExperiment, signals?: PostSignals) {
  return test === "payoff"
    ? "Shares per 1,000 reached"
    : signals?.nonFollowers
      ? "Non-follower reach"
      : "Reach";
}

function validSignals(value: PostSignals) {
  const valid = (field: unknown) =>
    field === "higher" || field === "lower" || field === "similar";
  return (
    valid(value.reach) &&
    (value.nonFollowers === undefined || valid(value.nonFollowers)) &&
    (value.shares === undefined || valid(value.shares))
  );
}

export function matchesExperiment(
  outcome: ComparisonOutcome | undefined,
  test: EditorialExperiment,
  platform: string
): outcome is ComparisonOutcome {
  return (
    !!outcome &&
    outcome.platform === platform &&
    isComparisonPlatform(platform) &&
    (outcome.age === 24 || outcome.age === 168) &&
    validSignals(outcome) &&
    nextExperiment(outcome) === test &&
    (!outcome.earlierWeak ||
      (validSignals(outcome.earlierWeak) &&
        [
          outcome.earlierWeak.reach,
          outcome.earlierWeak.nonFollowers,
          outcome.earlierWeak.shares,
        ].includes("lower")))
  );
}

export function experimentBrief(
  value: unknown,
  outcome: ComparisonOutcome | undefined,
  platform: string
) {
  const test = editorialExperiment(value);
  if (!test) return "";
  const result = matchesExperiment(outcome, test, platform)
    ? outcome
    : undefined;
  const describe = (signals: PostSignals) =>
    "reach " +
    signals.reach +
    ", non-follower reach " +
    (signals.nonFollowers ?? "unavailable") +
    ", shares per 1,000 reached " +
    (signals.shares ?? "unavailable") +
    ".";
  const evidence = result
    ? "Prior organic post vs matched medians at " +
      result.age +
      " h (creator CSV). " +
      describe(result) +
      (result.earlierWeak
        ? " Earlier weak comparison in this group. " +
          describe(result.earlierWeak)
        : "") +
      " These differences establish neither cause nor performance for this source."
    : "Hypothesis only. No matched post comparison attached.";
  return (
    evidence +
    " Compare " +
    testMetric(test, result).toLowerCase() +
    " with the median of similar organic posts on the same platform after " +
    (result?.age ?? 24) +
    " h. Record weaker or unchanged results too."
  );
}

export function scriptExperiment(
  value: unknown,
  outcome?: ComparisonOutcome,
  platform = ""
): string {
  const context = experimentBrief(value, outcome, platform);
  switch (editorialExperiment(value)) {
    case "opening":
      return (
        "Opening test. Compare one truthful result-first hook with one curiosity-led hook for the same topic and payoff. Rank by how quickly the intended viewer can recognize a specific reason to stay. Show what can actually be filmed in the first shot. Keep the promised proof and ending fixed. Preserve the user's explicit direction. " +
        context
      );
    case "payoff":
      return (
        "Payoff test. Keep the chosen opening and premise fixed. Make the ending worth sending to a specific person by showing a useful step, a revealing contrast, or a moment of recognition supported by the brief. Resolve the opening in picture and words. Avoid generic requests for shares. Preserve the user's explicit direction. " +
        context
      );
    default:
      return "";
  }
}

// Keep whole centiseconds readable without moving a boundary into another shot.
export const sourceActionTime = (time: number) =>
  Number(time.toFixed(2)) === time ? time.toFixed(2) : String(time);

export function optimizationMoment(
  value: unknown,
  rows: readonly { start: number; end: number; role: string }[]
) {
  const test = editorialExperiment(value);
  if (!test || !rows.length) return;
  return test === "opening"
    ? rows[0]
    : ([...rows].reverse().find(item =>
        item.role === "payoff" || item.role === "proof" || item.role === "resolution"
      ) ?? rows[rows.length - 1]);
}

export function optimizationExperiment(
  value: unknown,
  rows: readonly { start: number; end: number; role: string }[]
): string {
  const row = optimizationMoment(value, rows);
  if (!row) return "";
  const direction =
    value === "opening"
      ? "Try one alternate entry into the same story. Check the first intelligible spoken thought and first legible picture. Prefer the earliest honest demonstration of the promise if it beats the current opening. Preserve necessary setup and the payoff."
      : "Keep the original promise and opening. Test whether the viewer can see and understand the payoff long enough to remember and share it. Protect the proof, meaningful reaction or closing action. Do not insert generic engagement requests.";
  return (
    "EDITORIAL TEST at " +
    sourceActionTime(row.start) +
    "–" +
    sourceActionTime(row.end) +
    "s (source time). " +
    direction +
    " Hold unrelated edits fixed for this comparison. Leave the source unchanged if the alternative lacks support. An experiment is a hypothesis. No retention, reach or shares for this recording can be inferred from other posts."
  );
}
