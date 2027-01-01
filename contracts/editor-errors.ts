import { VIDEO_DELIVERY_MISMATCH } from "./video-controls";
import { VOICE_UNAVAILABLE } from "./editor-voice-review";
import { PLANNING_REVIEW_CHANGED } from "./planning-review";
import { v5 as uuidv5 } from "uuid";
import { MUTE_RANGE_ERROR, MUTE_REOPEN } from "./timed-mute";
import { exactProblems } from "./literal-command";
import { CREDIT_QUOTE_CHANGED } from "./action-tariff";
import { PICTURE_SIZE_MISMATCH } from "./image-container";
import { REVISION_CONFLICT } from "./revision-tariff";
import { missingClipSelection } from "./editor-chat-targets";
import { editDeliveryIssue } from "./analyzer-transport";
import type { EditorChatMessage, EditorChatRequest } from "./editor-chat";
import {
  isVideoReviewFailureMessage,
  videoReviewFailureMessage,
} from "./video-analysis-errors";

export function editorRateLimitRetryAt(error: unknown, now = Date.now()) {
  if (!error || typeof error !== "object") return;
  const e = error as {
    status?: number;
    reason?: string;
    retryAfterSeconds?: number;
  };
  if (e.status !== 429 || e.reason !== "provider_rate_limited") return;
  const seconds = e.retryAfterSeconds;
  return (
    now +
    (typeof seconds === "number" &&
    Number.isInteger(seconds) &&
    seconds >= 0 &&
    seconds <= 86400
      ? seconds * 1000
      : 0)
  );
}

/** A released planning failure is also cached by the server. When the response
 * was lost, keep the original identity so a manual recovery retrieves its result. */
export function editorChatRetryAt(error: unknown, now = Date.now()) {
  const rateLimit = editorRateLimitRetryAt(error, now);
  if (rateLimit !== undefined) return rateLimit;
  if (error && typeof error === "object" && "releasedEditorPlan" in error && error.releasedEditorPlan === true)
    return now;
}

/** A finished rejection is replayed forever under its original ID. Repeated clicks
 * on this particular rejected attempt must still claim a single replacement. */
export function manualEditorRetryRequest(
  request: EditorChatRequest,
  retryAt?: number,
  now = Date.now()
) {
  if (retryAt === undefined) return request;
  if (now < retryAt)
    throw Error(
      "Reel is temporarily busy. Wait before sending your request again."
    );
  return {
    ...request,
    requestId: uuidv5(
      "reelassati/editor/retry/" + request.requestId,
      uuidv5.URL
    ),
  };
}

export const REFERENCE_UNAVAILABLE =
  "A reference file is unavailable.";
export const ORIGINAL_CLIP_LOCKED =
  "Unlock the original clip to continue this edit.";

// Only a first attempt rejected before planning has no plan to recover.
// A previous attempt might still have a paid result under its original ID.
export function unplannedReference(message: EditorChatMessage) {
  return message.status === "failed" && !message.plan && !message.pendingAddition &&
    message.planningAttempted === false && message.text === REFERENCE_UNAVAILABLE &&
    message.usedCredits === 0 && message.creditReceiptsComplete === true &&
    message.creditReceipts?.length === 0 &&
    message.request?.references?.some(reference => "assetId" in reference);
}

export const EDITOR_CHAT_SAVE_LIMIT =
  "You reached the saved chat limit. Shorten your text or references, or finish pending edits.";
export const SAVED_SHOT_UNAVAILABLE =
  "The saved video couldn’t be used for this shot. To use existing footage, turn off new images and videos in Specs. A new plan may cost credits.";
export const GRADE_FRAME_OFFER =
  "The footage exceeds the review limit. Use frames from this range to adjust color.";

export const STORY_CUT_HELD =
  "Skipped a cut to protect a key moment.";
export const VISUAL_PAUSE_HELD =
  "Kept the shot to preserve on-screen text or a demonstration.";
export const PAUSE_HELD =
  "Kept the original audio because the pause could not be verified.";
export const SPEECH_TRIM_HELD =
  "Skipped a trim that could cut off speech. Select words in the transcript or specify an exact time range.";
export const EDIT_PLAN_CUT_SHORT =
  "The edit plan was cut short. No changes were applied. Try one change at a time.";

export const EDIT_WORKSPACE_CHANGED =
  "Your account or brand changed before the edit started. Reopen the intended workspace.";
export { PLANNING_REVIEW_CHANGED };
export const PLANNING_EDITOR_REFRESH =
  "Refresh to check the editor version. This won’t start an edit.";
export const PLANNING_EDITOR_REOPEN =
  "Editing options changed. Copy your brief and save your work before reopening the editor.";
export const REVIEW_INCOMPLETE =
  "The video review is incomplete. Please refresh before analyzing again.";

/** Public copy is deliberately separate from provider diagnostics and receipts.
 * Also accepts persisted errors, so older conversations no longer expose internals. */
export function editorFailureMessage(error: unknown, translate?: (key: string) => string): string {
  const row =
    error && typeof error === "object"
      ? (error as {
          message?: unknown;
          status?: number;
          name?: string;
          reason?: unknown;
          deliveryIssue?: unknown;
        })
      : undefined;
  const text =
    typeof error === "string"
      ? error
      : typeof row?.message === "string"
        ? row.message
        : "";
  // Messages are sanitized when saved and again when old chat history renders.
  // Keep that projection idempotent; an edit failure is not a service outage.
  const publicMessages = [
    MUTE_RANGE_ERROR, MUTE_REOPEN, missingClipSelection, EDITOR_CHAT_SAVE_LIMIT,
    CREDIT_QUOTE_CHANGED, REVISION_CONFLICT, VOICE_UNAVAILABLE, EDIT_WORKSPACE_CHANGED,
    PLANNING_REVIEW_CHANGED, REVIEW_INCOMPLETE,
    PLANNING_EDITOR_REFRESH, PLANNING_EDITOR_REOPEN,
    PICTURE_SIZE_MISMATCH, VIDEO_DELIVERY_MISMATCH,
    EDIT_PLAN_CUT_SHORT, REFERENCE_UNAVAILABLE, ORIGINAL_CLIP_LOCKED,
    ...Object.values(exactProblems),
    "This change needs an explicit timeline decision.",
    "The sampled frames did not cover this timeline. Retry with full video.",
    PAUSE_HELD,
    STORY_CUT_HELD,
    VISUAL_PAUSE_HELD,
    SAVED_SHOT_UNAVAILABLE,
    SPEECH_TRIM_HELD,
    "Please sign in again to continue.",
    "You need more credits to continue.",
    "Your edit changed. Please try again with the current timeline.",
    "Reel couldn't read the audio. Please try again.",
    "Reel couldn't finish this edit. Please try again.",
    "The edit result didn't arrive. Check your connection and reopen the project before trying again.",
    "Reel is unavailable right now. Please try again.",
    "Reel is temporarily busy. Wait before sending your request again.",
    "Reel is paused by a service billing issue. Please contact support.",
  ];
  if (row?.reason === "edit_plan_output_limit" &&
      (row.status === 422 || row.status === undefined))
    return EDIT_PLAN_CUT_SHORT;
  if (text === "A reference file is not available in this workspace.")
    return REFERENCE_UNAVAILABLE;
  if (publicMessages.includes(text) || isVideoReviewFailureMessage(text))
    return text;
  // Some browser-side guards throw the translated notice. Compare only
  // exact public strings, then persist the language-independent key.
  if (translate && text && row?.status === undefined && !row?.reason) {
    const key = publicMessages.find(message => translate(message) === text);
    if (key) return key;
  }
  const delivery = editDeliveryIssue(row?.deliveryIssue);
  if (delivery && ["fetch", "interrupted", "empty", "incomplete"].includes(delivery))
    return "The edit result didn't arrive. Check your connection and reopen the project before trying again.";
  const reviewFailure = videoReviewFailureMessage(row?.reason);
  if (reviewFailure) return reviewFailure;
  // Provider credit belongs to the service, not the customer's Reel balance.
  // Preserve the actionable category through saving and rendering chat history.
  if (
    row?.reason === "provider_billing_unavailable" ||
    /service billing issue/i.test(text)
  )
    return "Reel is paused by a service billing issue. Please contact support.";
  if (row?.status === 429 || /temporarily rate-limited/i.test(text))
    return "Reel is temporarily busy. Wait before sending your request again.";
  if (
    row?.status === 401 ||
    /sign in|session.*expired|not authenticated/i.test(text)
  )
    return "Please sign in again to continue.";
  if (
    row?.status === 402 ||
    /insufficient credits|not enough credits/i.test(text)
  )
    return "You need more credits to continue.";
  if (
    /timeline changed|project changed|workspace changed|account or brand changed/i.test(
      text
    )
  )
    return "Your edit changed. Please try again with the current timeline.";
  if (
    row?.reason === "edit_plan_invalid" ||
    /edit plan.*(?:executable timeline checks|incomplete)|AI edit needs correction/i.test(
      text
    )
  )
    return "Reel couldn't finish this edit. Please try again.";
  if (/speech|transcri|word timing|decodable audio/i.test(text))
    return "Reel couldn't read the audio. Please try again.";
  return "Reel is unavailable right now. Please try again.";
}
