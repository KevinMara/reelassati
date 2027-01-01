import type { PlanningReviewFact } from "@contracts/planning-review";

export function planningReviewNote(
  fact: PlanningReviewFact,
  ui: (key: string, values?: Record<string, string | number>) => string
) {
  return [
    ui("Full-duration video copy · {{fps}} fps", { fps: fact.fps }),
    ...(!fact.audio ? [ui("No audio track")] : []),
    ui("The provider controls internal frame sampling."),
  ].join(" · ");
}
