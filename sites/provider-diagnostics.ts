import { providerRetryAfterSeconds } from "./provider-failure";

/** Fixed diagnostic categories and redacted field paths only. Never retain a
 * provider's raw error, prompt, media, URL, headers or free-form message. */
const openRouterBillingLimits = [
  "openrouter_credits",
  "openrouter_key_limit",
  "openrouter_in_flight_budget",
] as const;
type OpenRouterBillingLimit = (typeof openRouterBillingLimits)[number];

export type ProviderDiagnostics = {
  upstreamRequestId?: string;
  upstreamCode?: string;
  errorType?: string;
  routeAttempt?: "none" | "one" | "multiple";
  limitKind?: "engine-overload" | "quota" | "rate";
  retryAfterSeconds?: number;
  billingLimitSource?: OpenRouterBillingLimit;
  reportedIssue?:
    | "response-schema"
    | "media-input"
    | "context-limit"
    | "output-reservation"
    | "request-cost-reservation"
    | "provider-credit-balance"
    | "provider-key-limit"
    | "provider-in-flight-budget"
    | "unsupported-parameter"
    | "rate-limit";
  reportedField?: string;
};

/** A failed SSE response has already returned HTTP 200. Preserve only the
 * allowlisted failure metadata so it follows the same recovery path as HTTP
 * errors; never retain the stream payload or an upstream free-form message. */
export class ProviderStreamFailure extends Error {
  readonly status: number;
  readonly diagnostics: ProviderDiagnostics;
  readonly retryAfterSeconds?: number;
  constructor(payload: unknown, headers: Headers) {
    super("Analysis provider stream failed");
    this.name = "ProviderStreamFailure";
    this.diagnostics = openRouterErrorDiagnostics(payload, headers);
    const statuses: Record<string, number> = {
      INVALID_ARGUMENT: 400, RESOURCE_EXHAUSTED: 429, UNAUTHENTICATED: 401,
      PERMISSION_DENIED: 403, NOT_FOUND: 404, INTERNAL: 502,
      UNAVAILABLE: 503, DEADLINE_EXCEEDED: 504, FAILED_PRECONDITION: 412,
      OUT_OF_RANGE: 422,
    };
    const outer = object(object(payload).error).code;
    // Keep an explicit credit/rate refusal; a generic 502 envelope can still
    // carry an actionable upstream RESOURCE_EXHAUSTED cause.
    const code = outer === 402 || outer === 429
      ? outer : statuses[this.diagnostics.upstreamCode ?? ""] ?? Number(this.diagnostics.upstreamCode);
    this.status = Number.isInteger(code) && code >= 400 && code <= 599 ? code : 502;
    if (this.status === 429 || (this.status === 402 && this.diagnostics.reportedIssue === "provider-in-flight-budget"))
      this.retryAfterSeconds = providerRetryAfterSeconds(headers.get("Retry-After"));
  }
}

const object = (value: unknown): Record<string, unknown> =>
  value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
/** A failed finish can precede a separate usage-only SSE event. Keep only
 * enough of the stream to account for it, without waiting on a stalled peer
 * for the full generation deadline. A failed result can never turn valid. */
export function failureReceipt(
  reader: ReadableStreamDefaultReader<Uint8Array>,
  observe?: (payload: unknown) => void
) {
  let failure: Error | undefined;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let remaining = 64 * 1024;
  return {
    get error() { return failure; },
    record(payload: unknown) {
      observe?.(payload);
      const cost = object(object(payload).usage).cost;
      if (failure && typeof cost === "number" && Number.isFinite(cost) && cost >= 0)
        throw failure;
      return !failure;
    },
    reject(cause: Error) {
      if (!observe) throw cause;
      failure = cause;
      timer = setTimeout(() => {
        void reader.cancel().catch(() => undefined);
      }, 2000);
    },
    check(bytes: number) {
      if (failure && (remaining -= bytes) < 0) throw failure;
    },
    clear() {
      if (timer !== undefined) clearTimeout(timer);
    },
  };
}

const boundedText = (value: unknown) =>
  typeof value === "string" ? value.slice(0, 8192) : "";
const knownCodes = new Set([
  "INVALID_ARGUMENT",
  "RESOURCE_EXHAUSTED",
  "UNAUTHENTICATED",
  "PERMISSION_DENIED",
  "NOT_FOUND",
  "INTERNAL",
  "UNAVAILABLE",
  "DEADLINE_EXCEEDED",
  "FAILED_PRECONDITION",
  "OUT_OF_RANGE",
]);
// OpenRouter's documented canonical categories. Never retain an arbitrary
// provider code or message: those fields can contain user input or credentials.
const errorTypes = new Set([
  "context_length_exceeded", "max_tokens_exceeded", "token_limit_exceeded",
  "string_too_long", "authentication", "permission_denied", "payment_required",
  "rate_limit_exceeded", "provider_overloaded", "provider_unavailable",
  "invalid_request", "invalid_prompt", "not_found", "precondition_failed",
  "payload_too_large", "unprocessable", "content_policy_violation", "refusal",
  "invalid_image", "image_too_large", "image_too_small", "unsupported_image_format",
  "image_not_found", "image_download_failed", "server", "timeout", "unmapped",
]);
const fieldNames = new Set([
  "generation_config",
  "generationConfig",
  "response_schema",
  "responseSchema",
  "response_json_schema",
  "responseJsonSchema",
  "response_format",
  "responseFormat",
  "json_schema",
  "schema",
  "properties",
  "items",
  "enum",
  "type",
  "anyOf",
  "required",
  "nullable",
  "additionalProperties",
  "minimum",
  "maximum",
  "minItems",
  "maxItems",
  "changes",
  "parameters",
  "fit",
  "graphic",
  "ending",
  "insights",
  "review",
  "contents",
  "messages",
  "parts",
  "content",
  "inline_data",
  "inlineData",
  "mime_type",
  "mimeType",
  "data",
  "video_url",
  "image_url",
  "input_audio",
]);

function diagnosticField(value: unknown): string | undefined {
  if (typeof value !== "string" || value.length > 240) return;
  if (
    !/^(?:generation_config|generationConfig|response_schema|responseSchema|response_json_schema|responseJsonSchema|response_format|responseFormat|contents|messages)(?:\.|\[)/.test(
      value
    )
  )
    return;
  const tokens =
    value.match(/[A-Za-z_][A-Za-z0-9_]*|\[\d{1,4}\]|[.[\]'"]/g) ?? [];
  if (tokens.join("") !== value) return;
  return tokens
    .map(token =>
      /^[A-Za-z_]/.test(token) && !fieldNames.has(token) ? "*" : token
    )
    .join("");
}

// Only fixed categories from OpenRouter's routing metadata and Kimi's
// documented 429 types may reach internal logs. Missing routing metadata
// is common at the API edge and does not establish zero attempts.
function rateDiagnostics(
  attempt: unknown,
  providerCode: unknown,
  rawType: unknown,
  headers: Headers
): ProviderDiagnostics {
  const result: ProviderDiagnostics = {};
  if (typeof attempt === "number" && Number.isSafeInteger(attempt) && attempt >= 0)
    result.routeAttempt = attempt === 0 ? "none" : attempt === 1 ? "one" : "multiple";
  const category = (value: unknown) =>
    value === "engine_overloaded_error" ? "engine-overload" as const :
    value === "exceeded_current_quota_error" ? "quota" as const :
    value === "rate_limit_reached_error" ? "rate" as const : undefined;
  const code = category(providerCode), raw = category(rawType);
  if (result.routeAttempt !== "none" && !(code && raw && code !== raw) && (code || raw))
    result.limitKind = code ?? raw;
  const seconds = providerRetryAfterSeconds(headers.get("Retry-After"));
  if (seconds !== undefined) result.retryAfterSeconds = seconds;
  return result;
}

export function openRouterErrorDiagnostics(
  payload: unknown,
  headers: Headers,
  httpStatus?: number
): ProviderDiagnostics {
  const root = object(payload),
    error = object(root.error),
    metadata = object(error.metadata);
  const errorType = typeof metadata.error_type === "string" && errorTypes.has(metadata.error_type)
    ? metadata.error_type : undefined;
  const rawText =
    typeof metadata.raw === "string" && metadata.raw.length <= 32768
      ? metadata.raw
      : "";
  let raw: Record<string, unknown> = {};
  try {
    raw = object(JSON.parse(rawText));
  } catch {
    /* Non-JSON errors are classified without retention. */
  }
  const upstream = object(raw.error ?? raw);
  const details = Array.isArray(upstream.details)
    ? upstream.details.slice(0, 8)
    : [];
  const violations = details.flatMap(detail => {
    const fields = object(detail).fieldViolations;
    return Array.isArray(fields) ? fields.slice(0, 8).map(object) : [];
  });
  const message = [
    error.message,
    upstream.message,
    ...violations.map(field => field.description),
    rawText,
  ]
    .map(boundedText)
    .join(" ")
    .slice(0, 16384);
  // Distinguish a refused token reservation from an exhausted service
  // balance without retaining amounts, account IDs or the provider message.
  let billingIssue: ProviderDiagnostics["reportedIssue"];
  let billingLimitSource: OpenRouterBillingLimit | undefined;
  if ((httpStatus ?? Number(error.code)) === 402) {
    billingLimitSource = openRouterBillingLimits.find(source => source === metadata.limit_source);
    if (billingLimitSource === "openrouter_in_flight_budget" ||
        (metadata.limit_source === undefined && metadata.reason === "in_flight_budget_exhausted"))
      billingIssue = "provider-in-flight-budget";
    else if (billingLimitSource === "openrouter_key_limit")
      billingIssue = "provider-key-limit";
    else if (billingLimitSource === "openrouter_credits" && metadata.reason === "weight_exceeds_budget")
      billingIssue = "request-cost-reservation";
    else if (/can (?:only afford|afford only)\s+\d|fewer\s+max_tokens/i.test(message))
      billingIssue = "output-reservation";
    else if (billingLimitSource === "openrouter_credits" ||
        /insufficient (?:funds|credits|balance)|(?:credits|balance) (?:are |is )?(?:exhausted|insufficient)|negative (?:credit )?balance/i.test(message))
      billingIssue = "provider-credit-balance";
  }
  const isRateLimit = (httpStatus ?? Number(error.code)) === 429;
  const reportedIssue = billingIssue ?? (
    /rate[ _-]?limit|too many requests|RESOURCE_EXHAUSTED/i.test(message) ||
    isRateLimit
      ? "rate-limit"
      : /response[_ .-]?(?:schema|format)|json[_ .-]?schema/i.test(message)
        ? "response-schema"
        : /(?:context|token).{0,60}(?:limit|exceed|maximum|too (?:large|long))/i.test(
              message
            )
          ? "context-limit"
          : /(?:invalid|unsupported|decode|failed|unrecognized).{0,80}(?:video|audio|image|mime|inline_data)|(?:video|audio|image|mime|inline_data).{0,80}(?:invalid|unsupported|decode|failed|unrecognized)/i.test(
                message
              )
            ? "media-input"
            : /unsupported.{0,40}parameter|parameter.{0,40}(?:unsupported|not supported)/i.test(
                  message
                )
              ? "unsupported-parameter"
              : undefined);
  const reportedField =
    violations.map(field => diagnosticField(field.field)).find(Boolean) ??
    diagnosticField(
      /(?:at|field) ['"]([^'"\n]{1,240})['"]/i.exec(message)?.[1]
    );
  const upstreamCode = [upstream.status, upstream.code, metadata.provider_code, error.code].find(
    value =>
      typeof value === "string"
        ? knownCodes.has(value)
        : typeof value === "number" &&
          Number.isInteger(value) &&
          value >= 400 &&
          value <= 599
  );
  const upstreamRequestId = [
    root.id,
    metadata.request_id,
    headers.get("x-generation-id"),
    headers.get("x-request-id"),
  ].find(
    value =>
      typeof value === "string" &&
      /^gen-\d{8,16}-[A-Za-z0-9]{8,64}$/.test(value)
  );
  return {
    ...(isRateLimit ? rateDiagnostics(
      object(root.openrouter_metadata).attempt, metadata.provider_code, upstream.type, headers
    ) : {}),
    ...(errorType ? { errorType } : {}),
    ...(billingLimitSource ? { billingLimitSource } : {}),
    ...(upstreamRequestId
      ? { upstreamRequestId: String(upstreamRequestId) }
      : {}),
    ...(upstreamCode !== undefined
      ? { upstreamCode: String(upstreamCode) }
      : {}),
    ...(reportedIssue ? { reportedIssue } : {}),
    ...(reportedField ? { reportedField } : {}),
  };
}
