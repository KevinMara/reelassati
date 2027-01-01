import { pendingVoice, type VoicePrice } from "./editor-voice-review";
import type { ContentProvenance } from "./compliance";
import type { EditOperation } from "./workspace";
import type { StoryBeat } from "./story-beats";
import type { EditorTaskPresetId } from "./editor-chat-presets";

export const EDITOR_ASSISTANT_NAME = "Reel";
export const EDITOR_CHAT_PROMPT_LIMIT = 6000;
export const EDITOR_CHAT_CLIP_LIMIT = 20;
export const EDITOR_CHAT_CLIP_HINT =
  "Select up to {{limit}} clips or choose a time range.";
export const AUTO_EDIT_DETAIL_LIMIT = 12000;
export function isSupportingVideoJob(id: unknown): id is string {
  return typeof id === "string" && /^aev1-[a-f0-9]{64}-[a-f0-9]{24}$/.test(id);
}
export function isSupportingImageRequest(id: unknown): id is string {
  // Paid image request identifiers occupy at most 80 characters on the Worker.
  return typeof id === "string" && /^aei1-[a-f0-9]{48}-[a-f0-9]{24}$/.test(id);
}
export function isSupportingMediaRequest(id: unknown): id is string {
  return isSupportingVideoJob(id) || isSupportingImageRequest(id);
}
export const EDITOR_INPUT_LIMIT_HINT =
  "Shorten “{{field}}” to {{limit}} characters or fewer.";

export function oversizedAutoEditField(brief: string, reference: string) {
  if (brief.trim().length > AUTO_EDIT_DETAIL_LIMIT)
    return "Describe the style and outcome";
  if (reference.length > AUTO_EDIT_DETAIL_LIMIT) return "Reference";
}
export const EDITOR_PLANNING_PLACEHOLDER = "Reading your project and planning the requested changes…";
export type EditorChatMode = "ask" | "auto";
export type EditorChatScope = "requested" | "necessary" | "extra";
export type EditorChatActionStatus =
  | "pending"
  | "awaiting-approval"
  | "running"
  | "completed"
  | "skipped"
  | "failed"
  | "blocked"
  | "interrupted";

export type EditorChatReference =
  { assetId: string } | { name: string; text: string } | { url: string };

export interface EditorChatRequest {
  requestId: string;
  projectId: string;
  prompt: string;
  mode: EditorChatMode;
  executionMode?: "plan" | "execute";
  effort?: import("./edit-model").EditEffort;
  taskPreset?: EditorTaskPresetId;
  /** Marker-only workflow; never executes timeline edits. */
  task?: "story-sections";
  /** The reviewed price of this planning call. Server authorization is independent. */
  acceptedCredits?: number;
  /** Scope of an unstarted, zero-credit local command. Never an AI authorization. */
  localEditBinding?: string;
  /** Supports explicit, priced voice selection. This is never proof of consent. */
  voiceReview?: true;
  /** Whole-run ceiling, including this planning invocation. Never an automatic debit. */
  maxCredits: number;
  selectedClipIds?: string[];
  /** Optional local waveform observations anchored to saved source words. */
  speechCutBoundaries?: import("./speech-cut-boundaries").SpeechCutBoundary[];
  range?: { start: number; end: number };
  ranges?: { start: number; end: number }[];
  references?: EditorChatReference[];
  history?: Array<{ role: "user" | "assistant"; text: string }>;
}

export interface EditorChatActionBase {
  id: string;
  label: string;
  reason: string;
  scope: EditorChatScope;
  /** Literal supporting excerpt from the latest user prompt. Empty for extras. */
  requestExcerpt: string;
  credits: number;
  status: EditorChatActionStatus;
  dependsOn: string[];
  error?: string;
  runtime?: {
    detail?: string;
    generationId?: string;
    jobId?: string;
    assetId?: string;
    approved?: boolean;
    result?: string;
    startedAt?: string;
    request?: EditorChatRequest;
  };
}

export type EditorChatAction = EditorChatActionBase &
  (
    | { kind: "edit"; operation: EditOperation }
    | {
        kind: "speech-zoom";
        targetClipIds: string[];
        amount: number;
        replacePath: boolean;
      }
    | {
        kind: "beat-cuts";
        sourceClipId: string;
        targetClipIds: string[];
        every: number;
        minimumGap: number;
        sensitivity: number;
      }
    | {
        kind: "adjacent-transition";
        outgoingId: string;
        incomingId: string;
        transition: import("./shot-transition").ShotTransitionKind;
        duration: number;
      }
    | {
        kind: "transcribe";
        assetIds: string[];
        language?: string;
        replace: boolean;
      }
    | { kind: "analyze"; assetId?: string; publicUrl?: string; focus: string }
    | {
        kind: "generate";
        media: "image" | "video" | "speech" | "music" | "sfx";
        prompt: string;
        name: string;
        seconds?: number;
        voice?: string;
        /** Unresolved choices cannot execute, even in automatic mode. */
        voiceChoices?: VoicePrice[];
        language?: string;
        /** Absent means save to Library only. */
        insert?: { start: number; duration?: number };
      }
    | {
        kind: "catalog-audio";
        catalogId: string;
        insert?: import("./editor-catalog-audio").CatalogAudioPlacement;
      }
    | {
        kind: "catalog-effect";
        catalogId: string;
        insert?: { start: number; duration: number };
      }
    | {
        kind: "shared-media";
        catalogId: string;
        catalog: import("./shared-media-catalog").SharedMediaCatalogItem;
        insert?: import("./shared-media-catalog").SharedCatalogPlacement;
      }
    | {
        kind: "insert";
        assetId: string;
        start: number;
        duration?: number;
        volume?: number;
        graphicCue?: import("./graphic-sound-cues").GraphicSoundCue;
      }
    | {
        kind: "settings";
        aspectRatio?: "9:16" | "16:9" | "1:1";
        frameRate?: import("./export-settings").ExportFrameRate;
        duration?: number;
        captionStyle?: string;
        captionAppearance?: import("./editor-presets").CaptionAppearance;
      }
    | { kind: "history"; direction: "undo" | "redo" }
    | { kind: "seek"; time: number }
    | { kind: "replan"; prompt: string }
    | { kind: "story-beats"; beats: StoryBeat[]; splitClips?: boolean }
  );

export interface EditorChatResponse {
  assistant: "Reel";
  requestId: string;
  projectId: string;
  message: string;
  /** Editorial rationale/questions, not execution receipts or video copy. */
  styleExampleUse?: import("./edit-style-template").StyleExampleUse[];
  editorialNotes?: import("./editorial-notes").EditorialNote[];
  planCredits: number;
  totalCredits: number;
  maxCredits: number;
  budgetExceeded: boolean;
  actions: EditorChatAction[];
  /** Timed edits in this plan refer to the timeline shown when it was requested. */
  editTimeBasis?: "original-timeline";
  blockedReasons: string[];
  provenance?: ContentProvenance;
  /** Identifies the server-owned snapshot the proposal was planned against. */
  projectUpdatedAt: string;
}

export interface EditorChatMessage {
  /** The user's submitted settings; separate from model output and live controls. */
  inputDetails?: Array<{ label: string; value: string }>;
  id: string;
  role: "user" | "assistant";
  text: string;
  createdAt: string;
  requestId?: string;
  /** Earliest explicit retry after a confirmed provider rejection. */
  rateLimitRetryAt?: number;
  /** Cooldowns apply to every rate limit. Only source review and planning can use frames. */
  rateLimitAction?: "source-review" | "planning" | "other";
  /** Parent Build with a released receipt. A local speech or frame failure carries no consent. */
  sampledRetryOf?: string;
  /** Receipt returned by this Auto-edit planner's own 504. Never a cooldown. */
  releasedPlanTimeoutReceiptId?: string;
  references?: EditorChatReference[];
  plan?: EditorChatResponse;
  status?:
    | "planning"
    | "ready"
    | "running"
    | "completed"
    | "partial"
    | "failed"
    | "stopped";
  mode?: EditorChatMode;
  maxCredits?: number;
  usedCredits?: number;
  /** Budget reservations above are distinct from actual ledger receipts. */
  creditReceipts?: import("./credit-receipt").CreditReceipt[];
  creditReceiptsComplete?: boolean;
  activity?: {
    kind: "auto-edit";
    steps: string[];
    /** Opaque issued media request IDs for an interrupted Auto-edit. No signed URLs or prompts. */
    supportingMediaRequests?: string[];
    /** A lost media response was the only unresolved receipt for this attempt. */
    missingMediaReceipt?: string;
    /** Completed execution categories, including saved preparation; never proposals. */
    appliedTypes?: EditOperation["type"][];
    /** Original planning rationale, shown only in expandable details. */
    planSummary?: string;
    /** Deterministic execution omissions/limitations, visible beside the receipt. */
    notices?: string[];
    styleExampleUse?: import("./edit-style-template").StyleExampleUse[];
    editorialNotes?: import("./editorial-notes").EditorialNote[];
    editorialCoverage?: import("./editorial-coverage").EditorialCoverageReview;
    decisionEvidence?: import("./edit-decision-evidence").EditDecisionEvidence;
  };
  range?: { start: number; end: number };
  ranges?: { start: number; end: number }[];
  selectedClipIds?: string[];
  request?: EditorChatRequest;
  /** Separate from optional-extra approvals: a plan must be explicitly applied. */
  planApproved?: boolean;
  /** Saved user addition, never an authorization to resume after leaving the editor. */
  pendingAddition?: boolean;
  /** False proves a queued request has never been submitted; absent is legacy/unknown. */
  planningAttempted?: boolean;
}

export interface EditorChatState {
  mode: EditorChatMode;
  maxCredits: number;
  messages: EditorChatMessage[];
  preferencesVersion?: number;
}

export function editorChatRunStatus(
  actions: EditorChatAction[],
  blockedReasons: string[],
  stopped = false
): EditorChatMessage["status"] {
  if (stopped) return "stopped";
  if (
    actions.some(a =>
      ["pending", "awaiting-approval", "interrupted", "running"].includes(
        a.status
      )
    )
  )
    return "ready";
  return blockedReasons.length ||
    actions.some(a => ["failed", "blocked"].includes(a.status))
    ? "failed"
    : "completed";
}

export function editorChatCanExecute(
  message: Pick<EditorChatMessage, "request" | "planApproved">
): boolean {
  return (
    message.request?.executionMode !== "plan" || message.planApproved === true
  );
}

/** Approval of scope is separate from authority to spend credits. */
export function editorChatNeedsApproval(
  action: EditorChatAction,
  mode: EditorChatMode
) {
  return pendingVoice(action) || (action.scope === "extra" && mode === "ask");
}
