const invalidTimestamps = "The review returned invalid video timestamps.";
const missingInformation = "The review omitted required information.";
const videoReviewFailures: Record<string, string> = {
  "review-output-limit":
    "The video review is incomplete. Please refresh before analyzing again.",
  "incomplete-coverage": "The review did not cover the full video.",
  "invalid-intervals": invalidTimestamps,
  "invalid-ranges": invalidTimestamps,
  "missing-intervals": invalidTimestamps,
  "missing-channels":
    "The review could not establish every required editorial signal.",
  "missing-evidence": "The review omitted evidence for one or more moments.",
  "missing-story-assessment":
    "The review returned an inconsistent story structure.",
  "missing-source-review":
    "The review omitted required caption, audio or pacing notes.",
  "invalid-recommendations":
    "The review returned incomplete improvement advice.",
  "invalid-edit-plan":
    "The review proposed edits that could not be safely prepared.",
  "unsupported-schema": missingInformation,
  "missing-summary": missingInformation,
  "missing-editing-style": missingInformation,
  "unexplained-empty-plan": missingInformation,
};
const videoReviewMessages = new Set(Object.values(videoReviewFailures));

/** Fixed, safe explanations only. Never reflect arbitrary provider text. */
export function videoReviewFailureMessage(reason: unknown): string | undefined {
  if (typeof reason === "string" && Object.hasOwn(videoReviewFailures, reason))
    return videoReviewFailures[reason];
}

export function isVideoReviewFailureMessage(message: string): boolean {
  return videoReviewMessages.has(message);
}
