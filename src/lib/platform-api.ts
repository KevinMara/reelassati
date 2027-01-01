import { PLANNING_SOURCE_PROOF, type PlanningSourceProof } from "@contracts/planning-source-proof";
import { IMAGE_EDIT_PATH, type ImageEditRequest } from "@contracts/image-edit";
import { acceptsEditingProfile, executionModel } from "@contracts/model-plan";
import {
  AI_CREDIT_COSTS, imageCreditCost, speechCreditCost, speechCharacterCount, videoCreditCost,
} from "@contracts/billing";
import { customTrendResearchCreditCost } from "@contracts/pricing";
import { textAttempt } from "./text-attempt";
import { quotedActionPath, CREDIT_QUOTE_CHANGED, SCRIPT_RETRY_UNAVAILABLE, UNCONFIRMED_EDITORIAL_DELIVERY } from "@contracts/action-tariff";
import { encodeEditRequest } from "@contracts/planning-footage";
import { PLAN_REVIEW, encodePlanReview, REVIEW_REQUEST_TYPE,type PlanningReview } from "@contracts/planning-review";
import { GENERATION_CHOICE } from "@contracts/auto-media-choice";
import type { LOCAL_SILENCE_CHECK } from "@contracts/local-speech-model";
import { catalogRequest } from "./catalog-request";
import {
  readCreditReceipt,
  type CreditReceipt,
} from "@contracts/credit-receipt";
import { ANALYZER_STREAM_TYPE, type EditDeliveryIssue } from "@contracts/analyzer-transport";
import { videoReviewFailureMessage } from "@contracts/video-analysis-errors";
import {
  EDIT_PLAN_CUT_SHORT, PLANNING_EDITOR_REFRESH, PLANNING_EDITOR_REOPEN, REFERENCE_UNAVAILABLE,
} from "@contracts/editor-errors";
import { AnalyzerTransportError, unwrapAnalyzerResponse } from "./analyzer-response";
import type {
  Asset,
  CapabilityState,
  EditOperation,
  EditProject,
  GenerationJob,
  PublishingAccount,
  ScheduledPost,
  ScriptDraft,
  WorkspaceDocument,
} from "@contracts/workspace";
import type {
  ComplianceStatus,
  ContentProvenance,
  ProvenanceDetectionResult,
} from "@contracts/compliance";
import type { TrendFeedResponse, TrendScope } from "@contracts/trends";
import type {
  BillingCycle,
  BillingSummary,
  CreditTopUpId,
  PlanId,
} from "@contracts/billing";
import { supabase } from "@/lib/supabase/client";
import type { Session } from "@supabase/supabase-js";
import { selectedBrand } from "@/lib/workspace-scope";
import { waitForCheckout } from "./checkout-progress";
import { platformApiUrl } from "@/lib/runtime";
import { DIRECT_UPLOAD_MAX_BYTES, UPLOAD_PART_BYTES } from "@contracts/uploads";

interface ApiErrorBody {
  creditReceipt?: unknown;
  code?: unknown;
  retryAfterSeconds?: unknown;
  error?: string;
  message?: string;
  missing?: string[];
  reference?: string;
  reason?: unknown;
  analysisIncomplete?: boolean;
  requestInProgress?: unknown;
  previousRequestFailed?: unknown;
}

export class PlatformApiError extends Error {
  deliveryIssue?: EditDeliveryIssue;
  releasedEditorPlan = false;
  generationRejected = false;
  pendingGeneration = false;
  workspaceAcknowledgementPending = false;
  releasedPlanTimeoutReceiptId?: string;
  retryAfterSeconds?: number;
  status: number;
  missing: string[];
  reference?: string;
  reason?: string;

  constructor(
    message: string,
    status: number,
    missing: string[] = [],
    reference?: string,
    reason?: string,
    retryAfterSeconds?: number
  ) {
    super(message);
    this.name = "PlatformApiError";
    this.status = status;
    this.missing = missing;
    this.reference = reference;
    this.reason = reason;
    this.retryAfterSeconds = retryAfterSeconds;
  }
}

const SESSION_REFRESH_BUFFER_MS = 60_000;
let sessionRefresh: Promise<Session | null> | null = null;

function sessionExpiresSoon(session: Session) {
  return Boolean(
    session.expires_at &&
    session.expires_at * 1000 <= Date.now() + SESSION_REFRESH_BUFFER_MS
  );
}

async function refreshRequestSession(): Promise<Session | null> {
  if (!sessionRefresh) {
    sessionRefresh = supabase.auth
      .refreshSession()
      .then(({ data, error }) => (error ? null : data.session))
      .catch(() => null)
      .finally(() => {
        sessionRefresh = null;
      });
  }
  return sessionRefresh;
}

async function requestSession(): Promise<Session | null> {
  const { data, error } = await supabase.auth.getSession();
  if (error || !data.session) return null;
  return sessionExpiresSoon(data.session)
    ? refreshRequestSession()
    : data.session;
}

async function recoverRejectedSession(
  rejectedAccessToken: string
): Promise<Session | null> {
  const { data } = await supabase.auth.getSession();
  if (
    data.session &&
    data.session.access_token !== rejectedAccessToken &&
    !sessionExpiresSoon(data.session)
  ) {
    return data.session;
  }
  return refreshRequestSession();
}

/** Capture before any long-running import/model task. Never reassign its upload to a new workspace. */
export interface UploadRequestScope {
  ownerId: string;
  ownerEmail: string;
  brandId: string;
}
export interface UploadRequestOptions {
  scope?: UploadRequestScope;
  /** Captured at display time. Never sent to or trusted by the server. */
  quotedFor?: Pick<UploadRequestScope, "ownerEmail" | "brandId">;
  signal?: AbortSignal;
  onCreditReceipt?: (receipt: CreditReceipt | undefined) => void;
}
function sessionScope(session: Session | null): UploadRequestScope {
  if (!session?.user.email || !session.access_token)
    throw new PlatformApiError("Sign in before importing media.", 401);
  return {
    ownerId: session.user.id || session.user.email.toLowerCase(),
    ownerEmail: session.user.email.toLowerCase(),
    brandId: selectedBrand(session.user.email),
  };
}
export async function captureUploadRequestScope(): Promise<UploadRequestScope> {
  return sessionScope(await requestSession());
}
function assertRequestScope(
  session: Session | null,
  scope?: UploadRequestScope
) {
  if (!scope) return;
  const current = sessionScope(session);
  if (
    current.ownerId !== scope.ownerId ||
    current.ownerEmail !== scope.ownerEmail ||
    current.brandId !== scope.brandId
  )
    throw new PlatformApiError(
      "Your account or brand changed. Start the import again in the intended workspace.",
      409
    );
}
export async function verifyUploadRequestScope(scope: UploadRequestScope) {
  assertRequestScope(await requestSession(), scope);
}

/** A single Range is CORS-safelisted. Sites exposes Content-Range and ETag
 * on its 206 responses, including the initial request for the entire asset. */
export async function requestLibraryVideoRange(
  id: string,
  first: number,
  last: number,
  signal: AbortSignal,
  scope: UploadRequestScope,
  current: () => boolean
): Promise<Response> {
  signal.throwIfAborted();
  const session = await requestSession();
  assertRequestScope(session, scope);
  signal.throwIfAborted();
  if (!current() || !session) throw new Error("Unavailable");
  return fetch(platformApiUrl(`/api/assets/${encodeURIComponent(id)}`), {
    signal,
    cache: "no-store",
    redirect: "error",
    headers: {
      "X-Reelassati-Brand": scope.brandId,
      Authorization: `Bearer ${session.access_token}`,
      Range: `bytes=${first}-${last}`,
    },
  });
}

async function requestJson<T>(
  path: string,
  init?: RequestInit,
  direct = false,
  scope?: UploadRequestScope,
  onCreditReceipt?: UploadRequestOptions["onCreditReceipt"],
  quote?: { quotedFor?: UploadRequestOptions["quotedFor"]; discounted?: boolean }
): Promise<T> {
  let receiptReported = false;
  try {
    const session = await requestSession();
    if (quote?.quotedFor) {
      scope ??= sessionScope(session);
      if (scope.ownerEmail !== quote.quotedFor.ownerEmail || scope.brandId !== quote.quotedFor.brandId)
        throw new PlatformApiError(CREDIT_QUOTE_CHANGED, 409);
    }
    const route = quote?.discounted ? quotedActionPath(path) : path;
    const send = (activeSession: Session | null) => {
      init?.signal?.throwIfAborted();
      assertRequestScope(activeSession, scope);
      return fetch(direct ? path : platformApiUrl(route), {
        ...init,
        headers: {
          ...(init?.body instanceof FormData
            ? {}
            : { "Content-Type": "application/json" }),
          ...(activeSession?.access_token
            ? { Authorization: `Bearer ${activeSession.access_token}` }
            : {}),
          "X-Reelassati-Brand":
            scope?.brandId ?? selectedBrand(activeSession?.user.email),
          ...init?.headers,
        },
      }).catch((cause: unknown) => {
        if (path === "/api/ai/edit-plan" && cause instanceof TypeError && !init?.signal?.aborted)
          throw new AnalyzerTransportError("fetch");
        throw cause;
      });
    };

    let response = await unwrapAnalyzerResponse(
      await send(session),
      init?.signal ?? undefined
    );
    if (response.status === 401 && session?.access_token) {
      const recovered = await recoverRejectedSession(session.access_token);
      if (recovered?.access_token) {
        response = await unwrapAnalyzerResponse(
          await send(recovered),
          init?.signal ?? undefined
        );
      }
    }
    init?.signal?.throwIfAborted();
    const verifyResponseOwner = async (owner: UploadRequestScope) => {
      try {
        await verifyUploadRequestScope(owner);
      } catch (cause) {
        // A successful workspace PUT may already have advanced the revision.
        // Keep only the existing exact-write recovery path. Never expose a
        // response whose owner is unverified, or replay a provider call.
        if (path === "/api/workspace" && init?.method === "PUT" &&
            response.ok && cause instanceof PlatformApiError && cause.status === 401)
          cause.workspaceAcknowledgementPending = true;
        throw cause;
      }
    };
    if (scope) await verifyResponseOwner(scope);

    const contentType =
      response.headers.get("content-type")?.toLowerCase() ?? "";
    const responseText = await response.text();
    init?.signal?.throwIfAborted();
    if (scope) await verifyResponseOwner(scope);
    const isJson = contentType.includes("json");
    let parsed: unknown;
    if (isJson && responseText) {
      try {
        parsed = JSON.parse(responseText);
      } catch {
        parsed = undefined;
      }
    }

    if (onCreditReceipt) {
      receiptReported = true;
      onCreditReceipt(
        readCreditReceipt(
          (parsed as { creditReceipt?: unknown } | undefined)?.creditReceipt
        )
      );
    }
    if (!response.ok) {
      const body = (parsed ?? {}) as ApiErrorBody;
      const receipt = readCreditReceipt(body.creditReceipt);
      // The toolbar may have read the balance during a reservation. Even
      // a failed request can carry a final, account-changing receipt.
      if (
        typeof window !== "undefined" &&
        init?.method === "POST" && /^\/api\/(ai|trends|video)/.test(path) &&
        (receipt?.status === "released" || receipt?.status === "settled")
      )
        window.dispatchEvent(new Event("reelassati:credits-changed"));
      const missingReference = path === "/api/ai/editor-chat" && response.status === 404 &&
        body.reason === "editor_reference_unavailable" && body.creditReceipt === undefined &&
        body.requestInProgress !== true;
      const planCutShort =
        (path === "/api/ai/edit-plan" || path === "/api/ai/editor-chat") &&
        response.status === 422 && body.reason === "edit_plan_output_limit";
      const failure = new PlatformApiError(
        missingReference ? REFERENCE_UNAVAILABLE :
          planCutShort ? EDIT_PLAN_CUT_SHORT : body.error || body.message || `Request failed (${response.status})`,
        response.status,
        body.missing,
        typeof body.reference === "string" &&
          /^[\w-]{1,100}$/.test(body.reference)
          ? body.reference
          : undefined,
        response.status === 429 && body.code === "provider_rate_limited"
          ? "provider_rate_limited"
          : body.reason === "provider_billing_unavailable" &&
          response.status === 503
          ? body.reason
          : missingReference
          ? "editor_reference_unavailable"
          : planCutShort
          ? "edit_plan_output_limit"
          : path === "/api/ai/export-check" && response.status === 409 && body.reason === "stale_export_review"
          ? body.reason
          : path === "/api/ai/edit-plan" && response.status === 422 && body.reason === "edit_plan_invalid"
          ? body.reason
          : path === "/api/ai/analyze" &&
              response.status === 422 &&
              body.analysisIncomplete === true &&
              typeof body.reason === "string" &&
              videoReviewFailureMessage(body.reason)
            ? body.reason
            : undefined,
        response.status === 429 && body.code === "provider_rate_limited" &&
          typeof body.retryAfterSeconds === "number" && Number.isInteger(body.retryAfterSeconds) &&
          body.retryAfterSeconds >= 0 && body.retryAfterSeconds <= 86400
          ? body.retryAfterSeconds : undefined
      );
      // Only a definitive rejection can retire a saved text request. An
      // interrupted response or an unknown 5xx must keep its original ID.
      failure.pendingGeneration = body.requestInProgress === true;
      failure.generationRejected =
        body.previousRequestFailed === true || receipt?.status === "released" ||
        (response.status >= 400 && response.status < 500 && response.status !== 401 &&
          body.requestInProgress !== true && receipt?.status !== "reserved" && receipt?.status !== "settled");
      failure.releasedEditorPlan =
        path === "/api/ai/editor-chat" &&
        [422, 502, 503, 504].includes(response.status) &&
        receipt?.status === "released";
      // Transport deadlines can precede ledger cleanup. A 504 without this
      // request's own final receipt is never evidence that credits were released.
      if (path === "/api/ai/edit-plan" && response.status === 504) {
        if (receipt?.status === "released") failure.releasedPlanTimeoutReceiptId = receipt.id;
      }
      throw failure;
    }

    if (!isJson || parsed === undefined) {
      throw new PlatformApiError(
        "The server returned an unexpected response. Reload the page and try again.",
        response.status
      );
    }

    // Media URLs use the API host even when the frontend is on a custom domain.
    const resolveMedia = (value: unknown): unknown => {
      if (Array.isArray(value)) return value.map(resolveMedia);
      if (!value || typeof value !== "object") return value;
      return Object.fromEntries(
        Object.entries(value).map(([key, item]) => [
          key,
          key === "url" &&
          typeof item === "string" &&
          item.startsWith("/api/media/")
            ? platformApiUrl(item)
            : resolveMedia(item),
        ])
      );
    };
    if (
      typeof window !== "undefined" &&
      ((init?.method === "POST" && /^\/api\/(ai|trends|video)/.test(path)) ||
        (parsed as { job?: { status?: string } }).job?.status === "completed" ||
        // A poll can release an earlier hold after the toolbar read it.
        (init?.method === undefined && /^\/api\/video\/jobs\/[^/]+$/.test(path) &&
          (parsed as { job?: { status?: string } }).job?.status === "failed" &&
          readCreditReceipt((parsed as { creditReceipt?: unknown }).creditReceipt)?.status === "released"))
    )
      window.dispatchEvent(new Event("reelassati:credits-changed"));
    return resolveMedia(parsed) as T;
  } finally {
    if (onCreditReceipt && !receiptReported) onCreditReceipt(undefined);
  }
}

interface ScriptDeliveryOptions extends UploadRequestOptions {
  /** Keep the existing opaque request ID until the draft is durably saved. */
  onScriptDelivery?: (finish: () => Promise<void>) => void;
}

async function requestText<T>(
  path: "/api/ai/script" | "/api/ai/publication-copy" | "/api/trends" | "/api/ai/transcribe",
  input: {
    requestId?: string; acceptedCredits?: number; scope?: TrendScope;
    assetId?: string; language?: string; projectId?: string;
    audioAssetIds?: string[]; partHashes?: string[];
  },
  options?: ScriptDeliveryOptions
): Promise<T> {
  const scope = options?.scope ?? await captureUploadRequestScope();
  if (options?.quotedFor && (scope.ownerEmail !== options.quotedFor.ownerEmail ||
      scope.brandId !== options.quotedFor.brandId))
    throw new PlatformApiError(CREDIT_QUOTE_CHANGED, 409);
  const price = input.acceptedCredits;
  // Preparation recreates transient WAV assets. Match on the ordered audio
  // digests, source, project and language. Still send the current IDs to read.
  const identity = path === "/api/ai/transcribe" && input.partHashes?.length
    ? { ...input, audioAssetIds: undefined } : input;
  const attempt = price !== undefined && !input.requestId
    ? await textAttempt(path, scope, identity, price) : undefined;
  const delivery = path === "/api/ai/script" && options?.onScriptDelivery;
  if (delivery && attempt && !attempt.savedInTab) {
    // Don't start an unrecoverable new purchase. Keep an older lease intact.
    if (!attempt.retry) await attempt.finish();
    throw new PlatformApiError(SCRIPT_RETRY_UNAVAILABLE, 409);
  }
  const payload = attempt ? { ...input, ...attempt.fields } : input;
  try {
    options?.signal?.throwIfAborted();
    const result = await requestJson<T>(path, {
      method: "POST",
      body: JSON.stringify(payload),
      signal: options?.signal,
    }, false, scope, options?.onCreditReceipt, {
      quotedFor: options?.quotedFor,
      // Never replay on a previous worker that ignores request IDs.
      discounted: path === "/api/trends" || (path === "/api/ai/transcribe" && price !== undefined) ||
        attempt?.shared || attempt?.retry || input.requestId !== undefined ||
        (price !== undefined && price < AI_CREDIT_COSTS.script),
    });
    if (delivery && attempt) delivery(attempt.finish);
    else await attempt?.finish();
    return result;
  } catch (cause) {
    if (cause instanceof PlatformApiError && cause.generationRejected)
      await attempt?.finish();
    else if (attempt && (cause instanceof TypeError ||
      (cause instanceof PlatformApiError && cause.message !== CREDIT_QUOTE_CHANGED &&
        (cause.status >= 500 || cause.pendingGeneration || cause.status === 200))))
      cause.message = UNCONFIRMED_EDITORIAL_DELIVERY;
    throw cause;
  }
}

async function uploadForm<T>(
  path: string,
  form: FormData,
  onProgress?: (percent: number) => void,
  options?: UploadRequestOptions
): Promise<T> {
  const session = await requestSession();
  options?.signal?.throwIfAborted();
  assertRequestScope(session, options?.scope);
  return new Promise((resolve, reject) => {
    const request = new XMLHttpRequest();
    request.open("POST", platformApiUrl(path));
    if (session?.access_token) {
      request.setRequestHeader(
        "Authorization",
        `Bearer ${session.access_token}`
      );
    }
    request.setRequestHeader(
      "X-Reelassati-Brand",
      options?.scope?.brandId ?? selectedBrand(session?.user.email)
    );
    request.responseType = "text";
    const abort = () => request.abort();
    const cleanup = () => options?.signal?.removeEventListener("abort", abort);
    options?.signal?.addEventListener("abort", abort, { once: true });
    onProgress?.(0);

    request.upload.onprogress = event => {
      if (!event.lengthComputable || event.total <= 0) return;
      onProgress?.(
        Math.max(
          0,
          Math.min(99, Math.round((event.loaded / event.total) * 100))
        )
      );
    };

    request.onerror = () => {
      cleanup();
      reject(
        new PlatformApiError(
          "The upload could not reach the server. Check your connection and try again.",
          0
        )
      );
    };
    request.onabort = () => {
      cleanup();
      reject(new PlatformApiError("The upload was cancelled.", 0));
    };
    request.onload = () => {
      cleanup();
      const contentType =
        request.getResponseHeader("content-type")?.toLowerCase() ?? "";
      let body: unknown;
      if (contentType.includes("json") && request.responseText) {
        try {
          body = JSON.parse(request.responseText);
        } catch {
          body = undefined;
        }
      }
      if (request.status < 200 || request.status >= 300) {
        const errorBody = (body ?? {}) as ApiErrorBody;
        reject(
          new PlatformApiError(
            errorBody.error ||
              errorBody.message ||
              `Upload failed (${request.status || "network error"})`,
            request.status,
            errorBody.missing
          )
        );
        return;
      }
      if (body === undefined) {
        reject(
          new PlatformApiError(
            "The server returned an unexpected upload response. Reload the page and try again.",
            request.status
          )
        );
        return;
      }
      void (async () => {
        options?.signal?.throwIfAborted();
        if (options?.scope) await verifyUploadRequestScope(options.scope);
        onProgress?.(100);
        resolve(body as T);
      })().catch(reject);
    };
    request.send(form);
  });
}

export interface SessionResponse {
  user: {
    id: string;
    email: string;
    name: string;
    role: "member";
  };
  capabilities: CapabilityState;
}

export interface ReferralClaim {
  id: string;
  referredDisplay: string;
  status: "pending" | "verified";
  creditsAwarded: number;
  dollarValue: string;
  qualifiedAt: string | null;
  planId: string | null;
  createdAt: string;
}

export interface ReferralStats {
  code: string;
  shareUrl: string;
  completedReferrals: number;
  pendingReferrals: number;
  creditsEarned: number;
  dollarValue: string;
  rewardCredits: number;
  rewardDollarValue: string;
  billingVerificationConfigured: boolean;
  referrals: ReferralClaim[];
}

export interface ProvenanceDetectionInput {
  text?: string;
  file?: File;
  token?: string;
  sha256?: string;
}

export interface SupportMessage {
  role: "user" | "assistant";
  content: string;
}

export interface SupportTicketDraft {
  category: string;
  priority: string;
  subject: string;
  description: string;
}

export interface SupportTicketResult {
  id: string;
  emailStatus: "sent" | "failed" | "configuration_required" | string;
  supportEmail: string;
}

export interface SupportAction {
  label: string;
  message: string;
}

export interface SupportChatResponse {
  reply: string;
  resolved: boolean;
  needsHuman: boolean;
  suggestedActions: SupportAction[];
  ticketDraft: SupportTicketDraft | null;
  ticket: SupportTicketResult | null;
  supportEmail: string;
}

export type FeedbackStatus =
  "open" | "in_progress" | "planned" | "resolved" | "closed";

export interface FeedbackRecord {
  id: string;
  requesterUserId: string | null;
  requesterEmail: string;
  requesterName: string;
  type: "bug" | "feedback";
  priority: "low" | "normal" | "high" | "urgent";
  subject: string;
  description: string;
  status: FeedbackStatus;
  emailStatus: string;
  createdAt: string;
  updatedAt: string;
}

function supportRequestJson<T>(
  action: "chat" | "ticket" | "feedback_list" | "feedback_update",
  input: object
): Promise<T> {
  return requestJson<T>(
    "/api/support",
    {
      method: "POST",
      body: JSON.stringify({ action, ...input }),
    },
    true
  );
}

let acceptsCompressedWorkspace = false;

export interface StylePreview {
  status: "missing" | "queued" | "rendering" | "saving" | "ready" | "failed";
  jobId?: string;
  percent?: number;
  asset?: Asset;
}

export const platformApi = {
  stylePreview: async (
    id: string,
    options: UploadRequestOptions,
    start = false
  ): Promise<StylePreview> => {
    const path = `/api/styles/${encodeURIComponent(id)}/preview`;
    const scope = options.scope ?? await captureUploadRequestScope();
    const { dispatch, recovery, ...result } = await requestJson<StylePreview & {
      dispatch?: { id: string; ticket: string };
      recovery?: string;
    }>(path, { method: start ? "POST" : "GET", signal: options.signal }, false, scope);
    if (!dispatch) return result;
    try {
      const accepted = await fetch("https://www.reelassati.app/api/style-preview", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(dispatch),
        credentials: "omit",
        keepalive: true,
        redirect: "error",
        signal: options.signal,
      });
      if (accepted.status !== 202) throw new Error("The style preview could not start.");
      return { ...result, status: "rendering", jobId: dispatch.id };
    } catch (error) {
      const confirmed = await requestJson<{
        status: "released" | "rendering" | "saving" | "ready";
        jobId?: string;
        asset?: Asset;
      }>(path, { method: "DELETE", body: JSON.stringify({ ...dispatch, recovery }) }, false, scope)
        .catch(() => undefined);
      if (recovery && !options.signal?.aborted && confirmed?.jobId === dispatch.id) {
        if (confirmed.status === "rendering" || confirmed.status === "saving")
          return { status: confirmed.status, jobId: dispatch.id };
        if (confirmed.status === "ready" && confirmed.asset?.id === dispatch.id)
          return { status: confirmed.status, jobId: dispatch.id, asset: confirmed.asset };
      }
      throw error;
    }
  },
  catalogEvidenceStatus: (ids: string[], options: UploadRequestOptions) =>
    requestJson<{
      items: {
        id: string;
        ready: boolean;
        soundReviewed: boolean;
        visualReviewed: boolean;
      }[];
    }>(
      `/api/catalog/admin/evidence-status?ids=${encodeURIComponent(ids.join(","))}`,
      { signal: options.signal },
      false,
      options.scope
    ),
  catalogEvidenceUpload: (
    items: import("@contracts/catalog-evidence").CatalogEvidence[],
    options: UploadRequestOptions
  ) =>
    requestJson<{ saved: string[] }>(
      "/api/catalog/admin/evidence",
      { method: "POST", body: JSON.stringify(items), signal: options.signal },
      false,
      options.scope
    ),
  catalogReviewSounds: (ids: string[], options: UploadRequestOptions) =>
    requestJson<{ reviewed: string[]; skipped: string[] }>(
      "/api/catalog/admin/review-sounds",
      {
        method: "POST",
        headers: { Accept: ANALYZER_STREAM_TYPE },
        body: JSON.stringify({ ids }),
        signal: options.signal,
      },
      false,
      options.scope
    ),
  catalogReviewVisuals: (ids: string[], options: UploadRequestOptions) =>
    requestJson<{ reviewed: string[]; skipped: string[] }>(
      "/api/catalog/admin/review-visuals",
      {
        method: "POST",
        headers: { Accept: ANALYZER_STREAM_TYPE },
        body: JSON.stringify({ ids }),
        signal: options.signal,
      },
      false,
      options.scope
    ),
  catalogImportStatus: (ids: string[], options?: UploadRequestOptions) =>
    catalogRequest(
      signal =>
        requestJson<import("./shared-catalog-import").CatalogAdminStatus>(
          `/api/catalog/admin/status?ids=${encodeURIComponent(ids.join(","))}`,
          { signal },
          false,
          options?.scope
        ),
      options?.signal
    ),
  catalogImportManifest: (
    manifest: import("@contracts/shared-media-catalog").SharedMediaCatalogManifest,
    options?: UploadRequestOptions
  ) =>
    catalogRequest(
      signal =>
        requestJson<{ accepted: number }>(
          "/api/catalog/admin/manifest",
          {
            method: "POST",
            body: JSON.stringify(manifest),
            signal,
          },
          false,
          options?.scope
        ),
      options?.signal
    ),
  catalogImportObject: async (
    id: string,
    role: "media" | "poster",
    file: File,
    contentType: string,
    options?: UploadRequestOptions
  ) => {
    const { CATALOG_SINGLE_REQUEST_MAX_BYTES, CATALOG_CHUNK_BYTES } =
      await import("@contracts/shared-media-catalog");
    const path = `/api/catalog/admin/object/${encodeURIComponent(id)}/${role}`;
    if (file.size > CATALOG_SINGLE_REQUEST_MAX_BYTES) {
      for (let offset = 0; offset < file.size; offset += CATALOG_CHUNK_BYTES) {
        options?.signal?.throwIfAborted();
        const chunk = file.slice(offset, offset + CATALOG_CHUNK_BYTES);
        await catalogRequest(
          signal =>
            requestJson(
              `${path}/chunks/${offset / CATALOG_CHUNK_BYTES}`,
              {
                method: "PUT",
                headers: { "Content-Type": "application/octet-stream" },
                body: chunk,
                signal,
              },
              false,
              options?.scope
            ),
          options?.signal,
          chunk.size
        );
      }
      return catalogRequest(
        signal =>
          requestJson<{ id: string; role: "media" | "poster"; verified: true }>(
            `${path}/complete`,
            {
              method: "POST",
              signal,
            },
            false,
            options?.scope
          ),
        options?.signal,
        file.size
      );
    }
    return catalogRequest(
      signal =>
        requestJson<{ id: string; role: "media" | "poster"; verified: true }>(
          path,
          {
            method: "PUT",
            headers: { "Content-Type": contentType },
            body: file,
            signal,
          },
          false,
          options?.scope
        ),
      options?.signal,
      file.size
    );
  },
  serviceDiagnostics: (options?: UploadRequestOptions) =>
    requestJson<import("@contracts/service-diagnostics").ServiceDiagnostics>(
      "/api/operations/services",
      { method: "POST", signal: options?.signal },
      false,
      options?.scope
    ),
  operations: () =>
    requestJson<import("@contracts/operations").OperationsStatus>(
      "/api/operations"
    ),
  myAiCosts: (scope: UploadRequestScope, signal: AbortSignal) =>
    requestJson<{ format: string; calls: unknown[]; receipts: unknown[]; truncated: boolean }>(
      "/api/operations/my-ai-costs", { signal }, false, scope
    ),
  accountData: () => requestJson<Record<string, unknown>>("/api/account/data"),
  requestAccountDeletion: () =>
    requestJson<{ requestId: string }>("/api/account/data", {
      method: "POST",
      body: JSON.stringify({ confirmation: "DELETE MY ACCOUNT" }),
    }),
  voicePreview: (voice: string) =>
    requestJson<{ url: string }>("/api/voice-preview", {
      method: "POST",
      body: JSON.stringify({ voice }),
    }),
  session: () => requestJson<SessionResponse>("/api/session"),

  // This is a read of the current service, never a request to change
  // the quoted profile, refresh the document or start paid work.
  verifyPlanningService: async (
    scope: UploadRequestScope, signal: AbortSignal, specialist: boolean
  ) => {
    const { capabilities } = await requestJson<{ capabilities: CapabilityState }>(
      "/api/capabilities", { signal, cache: "no-store" }, false, scope
    );
    signal.throwIfAborted();
    if (capabilities?.editingModel !== executionModel(specialist) ||
        !acceptsEditingProfile(capabilities))
      throw new PlatformApiError(PLANNING_EDITOR_REOPEN, 409);
    if (!capabilities.ai || capabilities.editPlanTransportVersion !== "foreground-v1" ||
        (specialist && capabilities.planningSourceProofVersion !== PLANNING_SOURCE_PROOF))
      throw new PlatformApiError(PLANNING_EDITOR_REFRESH, 409);
  },
  capabilities: () =>
    requestJson<{ capabilities: CapabilityState }>("/api/capabilities"),

  trendFeed: () => requestJson<TrendFeedResponse>("/api/trends"),

  researchTrends: (scope: TrendScope, options?: UploadRequestOptions) =>
    requestText<TrendFeedResponse>("/api/trends", {
      scope,
      acceptedCredits: customTrendResearchCreditCost(scope.platform),
    }, options),

  complianceStatus: () =>
    requestJson<{ status: ComplianceStatus }>("/api/compliance/status"),

  saveOperatorCompliance: (input: {
    legalName: string;
    entityType: "individual" | "company" | "other";
    releaseStatus: "public";
    firstEuAvailabilityDate: string;
    creativeScopeConfirmed: true;
  }) =>
    requestJson<{ status: ComplianceStatus }>("/api/compliance/operator", {
      method: "PUT",
      body: JSON.stringify(input),
    }),

  acknowledgeAiLiteracy: () =>
    requestJson<{ status: ComplianceStatus }>("/api/compliance/ai-literacy", {
      method: "POST",
      body: JSON.stringify({ acknowledged: true }),
    }),

  supportChat: (messages: SupportMessage[], locale?: string) =>
    typeof window !== "undefined" &&
    !window.location.hostname.endsWith(".chatgpt.site") &&
    window.location.hostname !== "localhost" &&
    window.location.hostname !== "127.0.0.1" &&
    window.location.hostname !== "terminal.local"
      ? supportRequestJson<SupportChatResponse>("chat", { messages, locale })
      : requestJson<SupportChatResponse>("/api/support/chat", {
          method: "POST",
          body: JSON.stringify({ messages, locale }),
        }),

  createSupportTicket: (
    input: SupportTicketDraft & {
      email?: string;
      name?: string;
      conversation?: SupportMessage[];
    }
  ) =>
    typeof window !== "undefined" &&
    !window.location.hostname.endsWith(".chatgpt.site") &&
    window.location.hostname !== "localhost" &&
    window.location.hostname !== "127.0.0.1" &&
    window.location.hostname !== "terminal.local"
      ? supportRequestJson<{ ticket: SupportTicketResult }>("ticket", input)
      : requestJson<{ ticket: SupportTicketResult }>("/api/support/tickets", {
          method: "POST",
          body: JSON.stringify(input),
        }),

  feedbackInbox: () =>
    supportRequestJson<{ owner: true; feedback: FeedbackRecord[] }>(
      "feedback_list",
      {}
    ),

  updateFeedback: (input: {
    id: string;
    status: FeedbackStatus;
    priority: FeedbackRecord["priority"];
  }) =>
    supportRequestJson<{ feedback: FeedbackRecord }>("feedback_update", input),

  detectProvenance: (input: ProvenanceDetectionInput) => {
    if (input.file) {
      const form = new FormData();
      form.append("file", input.file);
      return requestJson<ProvenanceDetectionResult>("/api/provenance/detect", {
        method: "POST",
        body: form,
      });
    }
    return requestJson<ProvenanceDetectionResult>("/api/provenance/detect", {
      method: "POST",
      body: JSON.stringify({
        ...(input.text ? { text: input.text } : {}),
        ...(input.token ? { token: input.token } : {}),
        ...(input.sha256 ? { sha256: input.sha256 } : {}),
      }),
    });
  },

  workspace: async (scope?: UploadRequestScope) => {
    const result = await requestJson<{
      workspace: WorkspaceDocument;
      capabilities: CapabilityState;
      workspaceSaveGzip?: boolean;
    }>("/api/workspace", undefined, false, scope);
    acceptsCompressedWorkspace = result.workspaceSaveGzip === true;
    return result;
  },

  saveWorkspace: async (
    workspace: WorkspaceDocument,
    scope?: UploadRequestScope,
    writeId: string = crypto.randomUUID()
  ) => {
    const json = JSON.stringify({ workspace, writeId });
    let body: BodyInit = json;
    if (acceptsCompressedWorkspace && json.length >= 128 * 1024 && typeof CompressionStream === "function") {
      try {
        const source = new Blob([json]);
        const gzip = await new Response(source.stream().pipeThrough(new CompressionStream("gzip"))).blob();
        if (gzip.size < source.size) body = gzip;
      } catch {
        // A browser that cannot encode can still use the standard JSON save.
      }
    }
    const send = () =>
      requestJson<{ workspace: WorkspaceDocument }>(
        "/api/workspace",
        { method: "PUT", body, ...(body instanceof Blob ? { headers: { "Content-Type": "application/gzip" } } : {}) },
        false,
        scope
      );
    try {
      return await send();
    } catch (cause) {
      // An older backend may have been restored since the workspace was opened.
      if (body instanceof Blob && cause instanceof PlatformApiError &&
          cause.status === 400 && cause.message === "Request body is not valid JSON") {
        acceptsCompressedWorkspace = false;
        body = json;
        return send();
      }
      // Exactly one immediate retry for this idempotent storage write only.
      // AI/provider calls never pass through this recovery path.
      if (
        !(cause instanceof TypeError) &&
        !(
          cause instanceof PlatformApiError &&
          [502, 503, 504].includes(cause.status)
        )
      )
        throw cause;
      return send();
    }
  },

  editBrief: (projectId: string, options?: Pick<UploadRequestOptions, "scope" | "signal">) =>
    requestJson<{ filename: string; brief: Record<string, unknown> }>(
      `/api/projects/${encodeURIComponent(projectId)}/edit-brief`,
      { cache: "no-store", signal: options?.signal },
      false,
      options?.scope
    ),

  referralStats: () => requestJson<ReferralStats>("/api/referrals"),

  claimReferral: (code: string) =>
    requestJson<{
      success: true;
      alreadyClaimed: boolean;
      status: "pending" | "verified";
      creditsAwarded: number;
      dollarValue: string;
    }>("/api/referrals/claim", {
      method: "POST",
      body: JSON.stringify({ code }),
    }),

  socialAnalytics: (sync = false) =>
    requestJson<import("@contracts/social-analytics").SocialAnalyticsResponse>(
      "/api/analytics/social",
      { method: sync ? "POST" : "GET" }
    ),
  brands: () =>
    requestJson<{
      brands: Array<{ id: string; name: string }>;
      limit: number;
      activeId: string;
    }>("/api/brands"),
  createBrand: (name: string) =>
    requestJson<{ id: string; name: string }>("/api/brands", {
      method: "POST",
      body: JSON.stringify({ name }),
    }),

  billingSummary: () =>
    requestJson<{ billing: BillingSummary }>("/api/billing/summary", { cache: "no-store" }),
  claimOwnerRefill: () =>
    requestJson<{
      billing: BillingSummary;
      receipt: { id: string; credits: number; reference: string };
    }>("/api/billing/owner-refill", { method: "POST" }),

  checkoutStatus: (sessionId: string) =>
    requestJson<{ status: "pending" | "processing" | "complete" | "expired" }>(
      `/api/billing/checkout-status?session_id=${encodeURIComponent(sessionId)}`
    ),

  createSubscriptionCheckout: (planId: PlanId, billingCycle: BillingCycle) =>
    waitForCheckout(() =>
      requestJson("/api/billing/checkout", {
        method: "POST",
        body: JSON.stringify({ planId, billingCycle }),
      })
    ),

  createTopUpCheckout: (topUpId: CreditTopUpId) =>
    waitForCheckout(() =>
      requestJson("/api/billing/topup-checkout", {
        method: "POST",
        body: JSON.stringify({ topUpId }),
      })
    ),

  createBillingPortal: () =>
    requestJson<{ portalUrl: string }>("/api/billing/portal", {
      method: "POST",
      body: JSON.stringify({}),
    }),

  searchSharedCatalog: (query: URLSearchParams, signal?: AbortSignal) =>
    requestJson<
      import("@contracts/shared-media-catalog").SharedMediaCatalogPage
    >(`/api/catalog/search?${query}`, { signal }),
  importSharedCatalog: (
    id: string,
    options?: { signal?: AbortSignal; scope?: UploadRequestScope }
  ) =>
    requestJson<Asset>(
      "/api/catalog/import",
      { method: "POST", body: JSON.stringify({ id }), signal: options?.signal },
      false,
      options?.scope
    ),
  searchStock: (
    kind: import("@contracts/stock-media").StockKind,
    query: string,
    signal?: AbortSignal,
    options: import("@contracts/stock-media").StockSearchOptions = {}
  ) =>
    requestJson<import("@contracts/stock-media").StockSearchPage>(
      `/api/stock/search?${new URLSearchParams({ kind, q: query, page: String(options.page ?? 1), category: options.category ?? "all" })}`,
      { signal }
    ),
  importStock: (
    item: import("@contracts/stock-media").StockMedia,
    signal?: AbortSignal,
    scope?: UploadRequestScope
  ) =>
    requestJson<Asset>(
      "/api/stock/import",
      {
        method: "POST",
        body: JSON.stringify({
          provider: item.provider,
          id: item.id,
          kind: item.kind,
        }),
        signal,
      },
      false,
      scope
    ),

  uploadAsset: async (
    file: File,
    kind?: Asset["kind"],
    onProgress?: (percent: number) => void,
    projectId?: string,
    options?: UploadRequestOptions
  ): Promise<Asset> => {
    const scope = options?.scope ?? (await captureUploadRequestScope());
    const signal = options?.signal;
    signal?.throwIfAborted();
    if (file.size > DIRECT_UPLOAD_MAX_BYTES || projectId) {
      const initiated = await requestJson<{
        assetId: string;
        partSize: number;
      }>(
        "/api/assets/uploads",
        {
          method: "POST",
          body: JSON.stringify({
            name: file.name,
            size: file.size,
            type: file.type || "application/octet-stream",
            kind,
          }),
          signal,
        },
        false,
        scope
      );
      const partSize = Math.min(
        Math.max(initiated.partSize || UPLOAD_PART_BYTES, 5 * 1024 * 1024),
        UPLOAD_PART_BYTES
      );
      const completedParts: Array<{ partNumber: number; etag: string }> = [];
      try {
        for (
          let offset = 0, partNumber = 1;
          offset < file.size;
          offset += partSize, partNumber += 1
        ) {
          signal?.throwIfAborted();
          const end = Math.min(offset + partSize, file.size);
          const bytes = file.slice(offset, end);
          const url = platformApiUrl(
            `/api/assets/uploads/${encodeURIComponent(initiated.assetId)}/parts/${partNumber}`
          );
          // Replacing a numbered part with identical bytes is idempotent.
          // Never replay initiation, completion, or an AI request here.
          const putPart = async (mayRetry: boolean): Promise<Response> => {
            const session = await requestSession();
            signal?.throwIfAborted();
            assertRequestScope(session, scope);
            let response: Response;
            try {
              response = await fetch(url, {
                method: "PUT",
                signal,
                headers: {
                  "Content-Type": "application/octet-stream",
                  "X-Reelassati-Brand": scope.brandId,
                  Authorization: `Bearer ${session!.access_token}`,
                },
                body: bytes,
              });
            } catch (error) {
              signal?.throwIfAborted();
              if (!mayRetry || !(error instanceof TypeError)) throw error;
              return putPart(false);
            }
            if (
              mayRetry &&
              [408, 500, 502, 503, 504].includes(response.status) &&
              !response.headers.has("Retry-After")
            ) {
              await response.body?.cancel().catch(() => undefined);
              return putPart(false);
            }
            return response;
          };
          const response = await putPart(true);
          signal?.throwIfAborted();
          await verifyUploadRequestScope(scope);
          const payload = (await response.json().catch(() => ({}))) as {
            error?: string;
            etag?: string;
            partNumber?: number;
          };
          if (!response.ok || !payload.etag) {
            throw new PlatformApiError(
              payload.error || `Upload failed (${response.status})`,
              response.status
            );
          }
          completedParts.push({
            partNumber: payload.partNumber || partNumber,
            etag: payload.etag,
          });
          onProgress?.(Math.min(99, Math.round((end / file.size) * 100)));
        }
        const completed = await requestJson<{ asset: Asset }>(
          `/api/assets/uploads/${encodeURIComponent(initiated.assetId)}/complete`,
          {
            method: "POST",
            body: JSON.stringify({ parts: completedParts, projectId }),
            signal,
          },
          false,
          scope
        );
        onProgress?.(100);
        return completed.asset;
      } catch (cause) {
        await requestJson<{ ok: true }>(
          `/api/assets/uploads/${encodeURIComponent(initiated.assetId)}`,
          { method: "DELETE" },
          false,
          scope
        ).catch(() => undefined);
        throw cause;
      }
    }
    const form = new FormData();
    form.append("file", file);
    if (kind) form.append("kind", kind);
    if (projectId) form.append("render_project_id", projectId);
    const response = await uploadForm<{ asset: Asset }>(
      "/api/assets",
      form,
      onProgress,
      { scope, signal }
    );
    return {
      ...response.asset,
      url: response.asset.url.startsWith("/api/")
        ? platformApiUrl(response.asset.url)
        : response.asset.url,
    };
  },

  fetchSocialVideo: async (
    url: string,
    signal?: AbortSignal,
    scope?: UploadRequestScope
  ): Promise<Response> => {
    signal?.throwIfAborted();
    const session = await requestSession();
    assertRequestScope(session, scope);
    return fetch(platformApiUrl("/api/imports/social-video"), {
      method: "POST",
      signal,
      headers: {
        "Content-Type": "application/json",
        "X-Reelassati-Brand":
          scope?.brandId ?? selectedBrand(session?.user.email),
        ...(session?.access_token
          ? { Authorization: `Bearer ${session.access_token}` }
          : {}),
      },
      body: JSON.stringify({ url }),
    });
  },
  downloadAssetBlob: async (
    id: string,
    signal?: AbortSignal,
    options?: { scope?: UploadRequestScope; maxBytes?: number; expectedBytes?: number; onVersion?: (tag: string | null) => void }
  ): Promise<Blob> => {
    signal?.throwIfAborted();
    const session = await requestSession();
    assertRequestScope(session, options?.scope);
    const response = await fetch(
      platformApiUrl(`/api/assets/${encodeURIComponent(id)}`),
      {
        signal,
        ...(options?.onVersion || options?.expectedBytes !== undefined ? { cache: "no-store" as const, redirect: "error" as const } : {}),
        headers: {
          "X-Reelassati-Brand":
            options?.scope?.brandId ?? selectedBrand(session?.user.email),
          ...(session?.access_token
            ? { Authorization: `Bearer ${session.access_token}` }
            : {}),
        },
      }
    );
    if (!response.ok)
      throw new Error(
        "A source file could not be downloaded. Reload your Library and try again."
      );
    const maxBytes = options?.maxBytes;
    const declared = Number(response.headers.get("content-length"));
    if (options?.expectedBytes !== undefined &&
        (!Number.isSafeInteger(options.expectedBytes) || options.expectedBytes <= 0 ||
         (response.headers.has("content-length") && declared !== options.expectedBytes))) {
      await response.body?.cancel();
      throw new Error("The selected source has changed.");
    }
    if (
      maxBytes !== undefined &&
      (!Number.isFinite(maxBytes) || maxBytes <= 0 || declared > maxBytes)
    ) {
      await response.body?.cancel();
      throw new Error(
        "This source exceeds the supported download size. Use a smaller source image."
      );
    }
    let blob: Blob;
    if (maxBytes !== undefined) {
      if (!response.body) throw new Error("The source bytes are unavailable.");
      const reader = response.body.getReader();
      const chunks: Uint8Array<ArrayBuffer>[] = [];
      let bytes = 0;
      try {
        for (;;) {
          signal?.throwIfAborted();
          const part = await reader.read();
          if (part.done) break;
          bytes += part.value.byteLength;
          if (bytes > maxBytes)
            throw new Error(
              "This source exceeds the supported download size. Use a smaller source image."
            );
          chunks.push(new Uint8Array(part.value));
        }
      } finally {
        await reader.cancel().catch(() => undefined);
        reader.releaseLock();
      }
      blob = new Blob(chunks, {
        type:
          response.headers.get("content-type") || "application/octet-stream",
      });
    } else blob = await response.blob();
    signal?.throwIfAborted();
    if (options?.scope) await verifyUploadRequestScope(options.scope);
    if (options?.expectedBytes !== undefined && blob.size !== options.expectedBytes)
      throw new Error("The selected source has changed.");
    options?.onVersion?.(response.headers.get("ETag"));
    return blob;
  },
  downloadAsset: async (
    id: string,
    signal?: AbortSignal
  ): Promise<Uint8Array> => {
    const { data } = await supabase.auth.getSession();
    const response = await fetch(
      platformApiUrl(`/api/assets/${encodeURIComponent(id)}`),
      {
        signal,
        headers: {
          "X-Reelassati-Brand": selectedBrand(data.session?.user.email),
          ...(data.session?.access_token
            ? { Authorization: `Bearer ${data.session.access_token}` }
            : {}),
        },
      }
    );
    if (!response.ok)
      throw new Error(
        "A source file could not be downloaded. Reload your Library and try again."
      );
    return new Uint8Array(await response.arrayBuffer());
  },

  deleteAsset: (id: string, scope?: UploadRequestScope) =>
    requestJson<{ ok: true }>(
      `/api/assets/${encodeURIComponent(id)}`,
      {
        method: "DELETE",
      },
      false,
      scope
    ),

  renameAsset: (id: string, name: string) =>
    requestJson<{ asset: Asset }>(`/api/assets/${encodeURIComponent(id)}`, {
      method: "PATCH",
      body: JSON.stringify({ name }),
    }),

  generateScript: (
    input: {
      acceptedCredits?: number;
      requestId?: string;
      topic: string;
      platform: string;
      tone: string;
      duration: number;
      language: string;
      brandVoice?: string;
    },
    options?: ScriptDeliveryOptions
  ) =>
    requestText<{ script: ScriptDraft }>("/api/ai/script", input, options),

  generatePublicationCopy: (
    input: {
      acceptedCredits?: number;
      requestId?: string;
      brief: string;
      caption: string;
      hashtags: string[];
      platforms: string[];
      language: string;
      fields: Array<"caption" | "hashtags">;
    },
    options?: UploadRequestOptions
  ) =>
    requestText<{ caption: string; hashtags: string[] }>("/api/ai/publication-copy", input, options),

  editorChat: (
    input: import("@contracts/editor-chat").EditorChatRequest,
    options?: UploadRequestOptions
  ) =>
    requestJson<import("@contracts/editor-chat").EditorChatResponse>(
      "/api/ai/editor-chat",
      {
        method: "POST",
        headers: { Accept: ANALYZER_STREAM_TYPE },
        body: JSON.stringify(input),
        signal: options?.signal,
      },
      false,
      options?.scope,
      options?.onCreditReceipt,
      {
        quotedFor: options?.quotedFor,
        discounted: input.acceptedCredits !== undefined && input.acceptedCredits < AI_CREDIT_COSTS.editPlan,
      }
    ),

  findStorySections: (
    projectId: string,
    requestId: string,
    options?: UploadRequestOptions
  ) =>
    requestJson<import("@contracts/editor-chat").EditorChatResponse>(
      "/api/ai/editor-chat",
      {
        method: "POST",
        headers: { Accept: ANALYZER_STREAM_TYPE },
        signal: options?.signal,
        body: JSON.stringify({
          projectId,
          requestId,
          prompt: "Find story sections as timeline reference markers only.",
          mode: "ask",
          executionMode: "plan",
          maxCredits: 5,
          task: "story-sections",
        }),
      },
      false,
      options?.scope,
      options?.onCreditReceipt
    ),

  narrowGrade: (
    input: { projectId: string; buildId: string; changes: EditOperation[] },
    options: { scope: UploadRequestScope; signal: AbortSignal }
  ) => requestJson<{ changes: EditOperation[] }>(
    "/api/projects/narrow-grade",
    { method: "POST", body: JSON.stringify(input), signal: options.signal },
    false, options.scope
  ),

  generateEditPlan: async (
    input: {
      acceptedCredits?: number;
      sourceReviewInputs?: PlanningSourceProof;
      project: EditProject;
      command: string;
      selectedClipIds: string[];
      range?: { start: number; end: number };
      localOnly?: boolean;
      model?: import("@contracts/edit-model").EditModel;
      effort?: import("@contracts/edit-model").EditEffort;
      stock?: boolean;
      catalogMedia?: boolean;
      generateMedia?: boolean;
      captionStyling?: boolean;
      contentReview?: boolean;
      graphicRequest?: string;
      titleSurfaces?: import("@contracts/title-surface").TitleSurfaces;
      sourceStills?: import("@contracts/planning-footage").PlannerStill[];
      sourceMode?: "timed-frames" | "grade-frames";
      measuredLabelChanges?: import("@contracts/picture-beats").MeasuredLabelChange[];
      contactPeaks?: import("@contracts/source-contact").ContactPeak[];
      recordedRhythm?: import("@contracts/source-rhythm").RecordedRhythm;
      recordedDetails?: import("@contracts/source-rhythm").RecordedDetails;
      speechRestarts?: import("@contracts/planning-speech").SpeechRestart[];
      answerHold?: import("@contracts/answer-hold").AnswerHold[];
      listeningPair?: import("@contracts/speech-listening").ListeningPair;
      stationaryHold?: import("@contracts/stationary-hold").StationaryHold;
      reviewedDialogue?: import("@contracts/reviewed-dialogue").ReviewedDialogue;
      transitionPlanning?: boolean;
    },
    options?: UploadRequestOptions,
    planningReview?: PlanningReview
  ) => {
    options?.signal?.throwIfAborted();
    const scope = options?.scope ?? (await captureUploadRequestScope());
    // Check the deployed backend before buying a plan during a mixed rollout.
    const { capabilities } = await requestJson<{
      capabilities: CapabilityState;
    }>("/api/capabilities", { signal: options?.signal }, false, scope);
    if (input.contentReview && (input.model === executionModel(true) || input.model === executionModel(false)) &&
        (input.model !== capabilities.editingModel || !acceptsEditingProfile(capabilities)))
      throw new PlatformApiError(PLANNING_EDITOR_REOPEN, 409);
    if (input.sourceReviewInputs && (!capabilities.specialistModels ||
        capabilities.planningSourceProofVersion !== PLANNING_SOURCE_PROOF))
      throw new PlatformApiError(PLANNING_EDITOR_REFRESH, 409);
    if (
      capabilities.editPlanTransportVersion !== "foreground-v1" ||
      (input.generateMedia === false && capabilities.generationChoiceVersion !== GENERATION_CHOICE) ||
      (planningReview && (capabilities.planningReviewVersion!==PLAN_REVIEW || !capabilities.specialistModels)) ||
      (input.sourceMode === "timed-frames" && capabilities.timedFramePlanningVersion !== "frames-v1") ||
      (input.sourceMode === "grade-frames" && (!capabilities.specialistModels || capabilities.gradeFrameVersion !== "range-v1")) ||
      (input.reviewedDialogue !== undefined && capabilities.reviewedDialogueVersion !== "text-v1") ||
      !acceptsEditingProfile(capabilities) ||
      (input.model !== undefined && input.model !== "moonshotai/kimi-k3.1-pro" &&
        capabilities.editingModel !== input.model)
    )
      throw new PlatformApiError(
        "Refresh the Studio before requesting an edit plan.",
        409
      );
    const requestId = crypto.randomUUID();
    const document = encodeEditRequest(input, requestId);
    const planBody = planningReview?encodePlanReview(document, planningReview):document;
    if(!planBody) throw new PlatformApiError("The analysis copy is incomplete.",422);
    const local = new AbortController();
    let cancellation: Promise<void> | undefined;
    const cancelOnce = () =>
      (cancellation ??= requestJson(
        "/api/ai/edit-plan/cancel",
        {
          method: "POST",
          body: JSON.stringify({ requestId }),
          keepalive: true,
          signal: AbortSignal.timeout(10_000),
        },
        false,
        scope
      ).then(
        () => undefined,
        () => undefined
      ));
    const canceled = () => {
      local.abort();
      void cancelOnce();
    };
    options?.signal?.addEventListener("abort", canceled, { once: true });
    if (typeof window !== "undefined")
      window.addEventListener("pagehide", canceled, { once: true });
    try {
      options?.signal?.throwIfAborted();
      return await requestJson<{
        changes: EditOperation[];
        stockMedia?: import("@contracts/stock-media").StockMedia[];
        sharedCatalog?: import("@contracts/shared-media-catalog").SharedMediaCatalogItem[];
        captionTreatment?: import("@contracts/editorial-captions").AutonomousCaptionTreatment;
        qualityReview?: import("@contracts/edit-plan-quality").EditPlanQualityReview;
        decisionEvidence?: import("@contracts/edit-decision-evidence").EditDecisionEvidence;
        styleExampleUse?: import("@contracts/edit-style-template").StyleExampleUse[];
        editorialNotes?: import("@contracts/editorial-notes").EditorialNote[];
        editorialCoverage?: import("@contracts/editorial-coverage").EditorialCoverageReview;
        stockReview?: import("@contracts/editorial-stock").EditorialStockReview;
        summary: string;
        provenance: ContentProvenance;
      }>(
        "/api/ai/edit-plan",
        {
          method: "POST",
          headers: { Accept: ANALYZER_STREAM_TYPE, ...(planningReview ? {"Content-Type":REVIEW_REQUEST_TYPE}:{}) },
          body: planBody,
          signal: local.signal,
        },
        false,
        scope,
        options?.onCreditReceipt,
        {
          quotedFor: options?.quotedFor,
          discounted: input.acceptedCredits !== undefined && input.acceptedCredits < AI_CREDIT_COSTS.editPlan,
        }
      );
    } catch (cause) {
      if (!(cause instanceof PlatformApiError)) {
        await cancelOnce();
        if (!local.signal.aborted) {
          const failure = new PlatformApiError(
            "The edit plan is incomplete. No edit was applied.",
            502,
            undefined,
            requestId
          );
          if (cause instanceof AnalyzerTransportError) failure.deliveryIssue = cause.code;
          throw failure;
        }
      }
      throw cause;
    } finally {
      options?.signal?.removeEventListener("abort", canceled);
      if (typeof window !== "undefined")
        window.removeEventListener("pagehide", canceled);
    }
  },

  exportCheckAvailable: (projectId:string, revision:string, signal:AbortSignal, scope:UploadRequestScope) =>
    requestJson<import("@contracts/export-review").ExportReviewOffer>("/api/ai/export-check/available",{
      method:"POST",body:JSON.stringify({projectId,revision}),signal
    },false,scope),
  reviewExport: (body:Blob, signal:AbortSignal, scope:UploadRequestScope) =>
    requestJson<import("@contracts/export-review").MovieReview>("/api/ai/export-check",{
      method:"POST",headers:{Accept:ANALYZER_STREAM_TYPE,"Content-Type":"application/octet-stream"},
      body,signal
    },false,scope),
  analyzeVideo: async (
    input: {
      acceptedCredits?: number;
      checkpoint?: import("@contracts/analyzer-checkpoint").AnalysisCheckpoint;
      reviewPurpose?: "analyzer" | "shortlist";
      extractStyle?: boolean;
      schemaVersion?: typeof import("@contracts/video-analysis").VIDEO_ANALYSIS_SCHEMA_VERSION;
      language?: string;
      assetId?: string;
      analysisAssetId?: string;
      analysisFramesPerSecond?: number;
      analysisProxy?: import("@contracts/analysis-proxy").AnalysisProxyDescriptor;
      publicUrl?: string;
      platform: string;
      sourceRightsConfirmed?: boolean;
      focus?: string;
    },
    signal?: AbortSignal,
    scope?: UploadRequestScope,
    onCreditReceipt?: UploadRequestOptions["onCreditReceipt"]
  ) => {
    signal?.throwIfAborted();
    const requestId = crypto.randomUUID();
    const local = new AbortController();
    const layoutSubmission = scope && input.checkpoint?.layout && onCreditReceipt &&
      input.acceptedCredits === input.checkpoint.acceptedCredits
      ? input.checkpoint.submission : undefined;
    let delivered: CreditReceipt | undefined;
    let recovered: CreditReceipt | undefined;
    let cancellation: Promise<void> | undefined;
    const cancelOnce = () =>
      (cancellation ??= requestJson<{
        requestId?: string;
        layoutSubmission?: string;
        creditReceipt?: unknown;
      }>(
        "/api/ai/analyze/cancel",
        {
          method: "POST",
          body: JSON.stringify({ requestId, layoutSubmission }),
          keepalive: true,
          signal: AbortSignal.timeout(10_000),
        },
        false,
        scope
      ).then(
        reply => {
          if (!layoutSubmission || reply?.requestId !== requestId ||
              reply.layoutSubmission !== layoutSubmission) return;
          const receipt = readCreditReceipt(reply.creditReceipt);
          if (receipt?.status === "settled" && receipt.credits === input.acceptedCredits)
            recovered = receipt;
        },
        () => undefined
      ));
    const canceled = () => {
      local.abort();
      void cancelOnce();
    };
    signal?.addEventListener("abort", canceled, { once: true });
    if (typeof window !== "undefined")
      window.addEventListener("pagehide", canceled, { once: true });
    try {
      return await requestJson<{
        schemaVersion?: typeof import("@contracts/video-analysis").VIDEO_ANALYSIS_SCHEMA_VERSION;
        filedAnalysis?: string;
        scoreScope?: "audiovisual-editorial-only";
        editorialDirection?: import("@contracts/editorial-direction").EditorialDirection;
        preparation?: import("@contracts/analyzer-report").AutonomousReviewOrigin;
        sourceAnalysis?: import("@contracts/source-analysis").SourceAnalysis | false;
        directInput?: import("@contracts/analyzer-return").AnalyzerInput;
        summary: string;
        editingStyle?: import("@contracts/edit-style-template").EditStyleProfile;
        hook: { score: number | null; note: string };
        pacing: { score: number | null; note: string };
        insights?: import("@contracts/video-analysis").VideoInsight[];
        overall?: import("@contracts/video-analysis").VideoEditorialScore;
        structure?: import("@contracts/video-analysis").VideoStoryAssessment[];
        recommendations?: import("@contracts/video-analysis").VideoEditorialRecommendation[];
        noChangesReason?: string;
        coverage?: {
          input: "full-duration-original" | "full-duration-proxy";
          durationSeconds: number;
          proxyFramesPerSecond: number | null;
          providerFrameSampling: "provider-controlled";
        };
        review?: ReturnType<
          typeof import("@contracts/source-review").normalizeReview
        >;
        retention: Array<{
          start: number;
          end: number;
          score: number;
          note: string;
        }>;
        changes: EditOperation[];
        provenance: ContentProvenance;
      }>(
        "/api/ai/analyze",
        {
          method: "POST",
          headers: { Accept: ANALYZER_STREAM_TYPE },
          signal: local.signal,
          body: JSON.stringify({ ...input, requestId }),
        },
        false,
        scope,
        layoutSubmission ? value => { delivered = value; } : onCreditReceipt
      );
    } catch (cause) {
      if (!(cause instanceof PlatformApiError)) {
        await cancelOnce();
        if (!local.signal.aborted)
          throw new PlatformApiError(
            "The video review is incomplete. Please refresh before analyzing again.",
            502,
            undefined,
            requestId
          );
      }
      throw cause;
    } finally {
      signal?.removeEventListener("abort", canceled);
      if (typeof window !== "undefined")
        window.removeEventListener("pagehide", canceled);
      // Wait for the bounded cancellation POST before the caller reconciles
      // an aborted submission against the server's committed report.
      if (cancellation) await cancellation;
      // Deliver at most one receipt, even if Stop crossed a valid response.
      if (layoutSubmission) onCreditReceipt?.(delivered ?? recovered);
    }
  },

  registerLocalTranscript: (
    input: {
      assetId: string;
      projectId?: string;
      segments: EditProject["transcript"];
      method?: typeof LOCAL_SILENCE_CHECK;
    },
    options: UploadRequestOptions
  ) =>
    requestJson<{
      transcript: string;
      segments: EditProject["transcript"];
      provenance: ContentProvenance;
    }>(
      "/api/transcripts/local",
      { method: "POST", body: JSON.stringify(input), signal: options.signal },
      false,
      options.scope
    ),
  transcribe: (
    assetId: string,
    language?: string,
    projectId?: string,
    audioAssetIds?: string[],
    options?: UploadRequestOptions & {
      acceptedCredits?: number;
      partHashes?: string[];
      requestId?: string;
    }
  ) =>
    requestText<{
      transcript: string;
      segments: EditProject["transcript"];
      provenance: ContentProvenance;
    }>(
      "/api/ai/transcribe",
      {
        assetId, language, projectId, audioAssetIds,
        acceptedCredits: options?.acceptedCredits,
        partHashes: options?.partHashes,
        requestId: options?.requestId,
      },
      options
    ),

  quoteAudio: (kind: "music" | "sfx", seconds: number) =>
    requestJson<{ credits: number }>("/api/ai/audio/quote", {
      method: "POST",
      body: JSON.stringify({ kind, seconds }),
    }),
  generateAudio: async (
    input: {
      kind: "music" | "sfx";
      seconds: number;
      text: string;
      acceptedCredits: number;
      requestId: string;
      rightsConfirmed: true;
      projectId: string;
      assetName?: string;
    },
    options?: UploadRequestOptions
  ): Promise<Asset> => {
    const result = await requestJson<{ asset: Asset }>(
      "/api/ai/audio",
      {
        method: "POST",
        body: JSON.stringify(input),
        signal: options?.signal,
      },
      false,
      options?.scope,
      options?.onCreditReceipt
    );
    return result.asset;
  },
  synthesizeSpeech: async (
    input: {
      requestId?: string;
      acceptedCredits?: number;
      recoverOnly?: boolean;
      text: string;
      voice: string;
      assetName?: string;
      projectId?: string;
      rightsConfirmed: true;
    },
    options?: UploadRequestOptions
  ): Promise<Asset> => {
    const result = await requestJson<{ asset: Asset }>(
      "/api/ai/speech",
      {
        method: "POST",
        body: JSON.stringify({
          ...input,
          acceptedCredits:
            input.acceptedCredits ??
            speechCreditCost(speechCharacterCount(input.text), input.voice),
        }),
        signal: options?.signal,
      },
      false,
      options?.scope,
      options?.onCreditReceipt,
      {
        quotedFor: options?.quotedFor,
        discounted: input.recoverOnly === true,
      }
    );
    return result.asset;
  },

  generateImage: async (
    input: {
      recoverOnly?: true;
      acceptedCredits?: number;
      requestId?: string;
      prompt: string;
      assetName: string;
      aspectRatio: "1:1" | "4:3" | "3:4" | "16:9" | "9:16";
      resolution: "1K" | "2K";
      rightsConfirmed: true;
      referenceContainsRealPerson: boolean;
      realPersonConsentConfirmed: boolean;
    },
    options?: UploadRequestOptions
  ): Promise<Asset> => {
    const result = await requestJson<{ asset: Asset }>(
      "/api/ai/image",
      {
        method: "POST",
        body: JSON.stringify(input),
        signal: options?.signal,
      },
      false,
      options?.scope,
      options?.onCreditReceipt,
      {
        quotedFor: options?.quotedFor,
        discounted: input.recoverOnly || (input.acceptedCredits !== undefined &&
          (Boolean(input.requestId) || input.acceptedCredits < imageCreditCost(input.resolution))),
      }
    );
    return result.asset;
  },

  editImage: async (
    input: ImageEditRequest,
    options: UploadRequestOptions & { scope: UploadRequestScope; quotedFor: NonNullable<UploadRequestOptions["quotedFor"]> }
  ): Promise<Asset> => {
    // Older workers have no such action. Never fall back to generating a
    // different image at a coincidentally identical price.
    const result = await requestJson<{ asset: Asset }>(
      IMAGE_EDIT_PATH,
      { method: "POST", body: JSON.stringify(input), signal: options.signal },
      false,
      options.scope,
      options.onCreditReceipt,
      { quotedFor: options.quotedFor }
    );
    return result.asset;
  },

  createVideo: (
    input: {
      acceptedCredits?: number;
      requestId: string;
      assetName: string;
      prompt: string;
      duration: number;
      aspectRatio: "9:16" | "16:9" | "1:1";
      resolution: "720p" | "1080p";
      generateAudio: boolean;
      firstFrameUrl?: string;
      lastFrameUrl?: string;
      continuitySourceJobId?: string;
      projectId?: string;
      rightsConfirmed: true;
      referenceContainsRealPerson: boolean;
      realPersonConsentConfirmed: boolean;
    },
    options?: UploadRequestOptions
  ) =>
    requestJson<{ job: GenerationJob }>(
      "/api/video/jobs",
      {
        method: "POST",
        body: JSON.stringify(input),
        signal: options?.signal,
      },
      false,
      options?.scope,
      options?.onCreditReceipt,
      {
        quotedFor: options?.quotedFor,
        discounted: input.acceptedCredits !== undefined && input.acceptedCredits < videoCreditCost({ ...input, continuation: Boolean(input.continuitySourceJobId) }),
      }
    ),

  videoJob: (id: string, options?: UploadRequestOptions) =>
    requestJson<{ job: GenerationJob; asset?: Asset }>(
      `/api/video/jobs/${encodeURIComponent(id)}`,
      { signal: options?.signal },
      false,
      options?.scope,
      options?.onCreditReceipt
    ),

  /** Retrieve an existing provider output; this endpoint never starts a new generation. */
  recoverVideoJob: (id: string, options?: UploadRequestOptions) =>
    requestJson<{ job: GenerationJob; asset?: Asset }>(
      `/api/video/jobs/${encodeURIComponent(id)}/recover`,
      { method: "POST", signal: options?.signal },
      false,
      options?.scope,
      options?.onCreditReceipt
    ),

  publishingAccounts: () =>
    requestJson<{ accounts: PublishingAccount[]; configured: boolean }>(
      "/api/publishing/accounts"
    ),

  connectPublishingAccount: (platform: string) =>
    requestJson<{ authUrl: string }>("/api/publishing/connect", {
      method: "POST",
      body: JSON.stringify({ platform }),
    }),

  disconnectPublishingAccount: (accountId: string) =>
    requestJson<{ ok: true }>(
      `/api/publishing/accounts/${encodeURIComponent(accountId)}`,
      { method: "DELETE" }
    ),

  publish: (post: ScheduledPost, publishNow: boolean) =>
    requestJson<{
      post: ScheduledPost;
      workspace?: WorkspaceDocument;
      warning?: string;
    }>("/api/publishing/posts", {
      method: "POST",
      body: JSON.stringify({ post, publishNow }),
    }),

  reconcilePublishingStatuses: () =>
    requestJson<{
      workspace: WorkspaceDocument;
      checked: number;
      changed: number;
      warning?: string;
    }>("/api/publishing/posts/reconcile", {
      method: "POST",
      body: JSON.stringify({}),
    }),
};
