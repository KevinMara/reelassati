/** Each event represents one physical upstream inference request. An
 * invocation can contain several audio parts or independent searches. A
 * single user action may also span multiple invocations. Joining both IDs
 * avoids counting those as separate purchases. No prompt, response body,
 * account address, media, provider trace, API key or user text is retained. */
import { meterRoute } from "./provider-usage-route";
import type { SpecialistRole } from "./model-policy";
import type { BillingEnvironment } from "./billing";
import { ROUTE_MODELS } from "../contracts/model-plan";

type DB = BillingEnvironment["DB"];

export const USAGE_TABLE = `CREATE TABLE IF NOT EXISTS ai_provider_usage (
  id TEXT PRIMARY KEY NOT NULL,
  invocation_id TEXT NOT NULL,
  reservation_id TEXT,
  stage TEXT NOT NULL,
  started_at TEXT NOT NULL,
  elapsed_ms INTEGER NOT NULL,
  http_status INTEGER,
  state TEXT NOT NULL,
  prompt_tokens INTEGER,
  completion_tokens INTEGER,
  reasoning_tokens INTEGER,
  cache_read_tokens INTEGER,
  cache_write_tokens INTEGER,
  cost_usd REAL,
  upstream TEXT,
  model_match INTEGER,
  generation_sha256 TEXT,
  generation_conflict INTEGER,
  route_json TEXT
)`;

export type ProviderStage =
  | SpecialistRole
  | "legacy"
  | "image"
  | "video"
  | "transcribe"
  | "speak"
  | "voice-preview"
  | "effects"
  | "music"
  | "trend-search"
  | "trend-synthesis"
  | "repair";

export type UsageContext = {
  id: string;
  model: string;
  provider: string;
};

const record = (value: unknown): Record<string, unknown> =>
  value !== null && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
const tokens = (n: unknown) =>
  typeof n === "number" && Number.isSafeInteger(n) && n >= 0 ? n : null;
const dollars = (n: unknown) =>
  typeof n === "number" && Number.isFinite(n) && n >= 0 ? n : null;

/** Null is unreported, never a free call. Do not add reasoning to
 * completion or usage.cost_details to usage.cost. They overlap. */
export function providerUsage(payload: unknown) {
  const usage = record(record(payload).usage);
  const input = record(
    usage.prompt_tokens_details ?? usage.input_tokens_details
  );
  const output = record(
    usage.completion_tokens_details ?? usage.output_tokens_details
  );
  return {
    input: tokens(usage.prompt_tokens ?? usage.input_tokens),
    output: tokens(usage.completion_tokens ?? usage.output_tokens),
    reasoning: tokens(output.reasoning_tokens),
    read: tokens(input.cached_tokens),
    written: tokens(input.cache_write_tokens),
    cost: dollars(usage.cost),
  };
}

const upstreamNames = new Set([
  "alibaba",
  "google",
  "google ai studio",
  "google vertex",
  "moonshot ai",
  "moonshotai",
  "mistral",
  "meta",
  "elevenlabs",
  "minimax",
  "bytedance",
  "bytedance seed",
  "volcengine",
  "seed",
  "digitalocean",
  "modal",
]);

export const meteredUpstream = (v: unknown) =>
  typeof v === "string" && upstreamNames.has(v) ? v : null;

const pinned = new Set<string>(Object.values(ROUTE_MODELS));
/** OpenRouter can return the model ID or its dated canonical slug.
 * A neighbouring family, product variant or alias is not an allowed swap. */
export function matchesProviderModel(
  requested: string,
  actual: string
): boolean {
  if (actual === requested) return true;
  const suffix = actual.slice(requested.length);
  return (
    actual.startsWith(requested) &&
    /^-20\d{2}(?:0[1-9]|1[0-2])(?:0[1-9]|[12]\d|3[01])$/.test(suffix)
  );
}

const isGeneration = (value: unknown): value is string =>
  typeof value === "string" &&
  /^gen-(?:tts-|stt-|img-|vid-)?[0-9]{10}-[A-Za-z0-9]{20}$/.test(value);
async function generationDigest(value: string) {
  const bytes = await crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode(value)
  );
  return Array.from(new Uint8Array(bytes), x =>
    x.toString(16).padStart(2, "0")
  ).join("");
}

/** Use a callback on streamed JSON frames, including a final usage-only
 * frame. Inspect normal JSON after decoding it once. Binary endpoints can
 * omit pricing entirely. A late invoice can update a video separately. */
export async function providerExchange<T>(
  db: DB,
  invocation: UsageContext,
  stage: ProviderStage,
  reservationId: string | undefined,
  run: (
    send: typeof fetch,
    observe: (payload: unknown) => void,
    meter: <Body extends object>(body: Body, role?: SpecialistRole) => Body
  ) => Promise<T>
): Promise<T> {
  const started = Date.now();
  const route = meterRoute();
  let called = false;
  let status: number | null = null;
  let state = "failed";
  let upstream: string | null = null;
  let modelMatch: number | null = null;
  const fields = providerUsage(null);
  // Match a row in the authorized activity export without retaining a raw
  // generation handle. Use the actual provider envelope, never a choice or
  // generated message. Conflicting IDs must not bind an unrelated invoice.
  let generation: string | null = null;
  let conflicting = false;
  const observeGeneration = (value: unknown) => {
    if (value == null) return;
    if (!isGeneration(value)) {
      if (stage === "video") conflicting = true;
      return;
    }
    if (generation !== null && generation !== value) conflicting = true;
    generation = value;
  };
  const observe = (payload: unknown) => {
    const row = record(payload);
    route.observe(row);
    // VideoGenerationResponse.id identifies the job even when it looks
    // like a generation ID. Only generation_id or its header is evidence.
    observeGeneration(stage === "video" ? row.generation_id : row.id);
    if (
      typeof row.provider === "string" &&
      upstreamNames.has(row.provider.toLowerCase())
    )
      upstream = row.provider.toLowerCase();
    if (typeof row.model === "string") {
      const match = matchesProviderModel(invocation.model, row.model);
      modelMatch = modelMatch === 0 || !match ? 0 : 1;
    }
    if (!row.usage) return;
    const next = providerUsage(row);
    for (const key of Object.keys(next) as (keyof typeof fields)[]) {
      if (next[key] !== null) fields[key] = next[key];
    }
  };
  const send: typeof fetch = async (target, options) => {
    if (called)
      throw new Error("One provider exchange cannot include a retry.");
    called = true;
    route.sent(target);
    const response = await fetch(target, options);
    status = response.status;
    observeGeneration(response.headers?.get?.("x-generation-id"));
    return response;
  };
  try {
    const result = await run(send, observe, route.body);
    observe(result);
    if (
      modelMatch === 0 &&
      invocation.provider === "OpenRouter" &&
      pinned.has(invocation.model)
    )
      throw new Error("The returned model did not match the requested route.");
    state =
      status !== null && status >= 200 && status < 300 ? "received" : "failed";
    return result;
  } finally {
    if (called && invocation.provider === "OpenRouter") {
      try {
        const saved = await db
          .prepare(
            `INSERT INTO ai_provider_usage
          (id,invocation_id,reservation_id,stage,started_at,elapsed_ms,http_status,
           state,prompt_tokens,completion_tokens,reasoning_tokens,cache_read_tokens,
           cache_write_tokens,cost_usd,upstream,model_match,generation_sha256,generation_conflict,route_json)
          VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`
          )
          .bind(
            crypto.randomUUID(),
            invocation.id,
            reservationId ?? null,
            stage,
            new Date(started).toISOString(),
            Math.max(0, Date.now() - started),
            status,
            state,
            fields.input,
            fields.output,
            fields.reasoning,
            fields.read,
            fields.written,
            fields.cost,
            upstream,
            modelMatch,
            !conflicting && generation
              ? await generationDigest(generation).catch(() => null)
              : null,
            conflicting ? 1 : null,
            route.json()
          )
          .run();
        if (saved.success === false)
          console.warn("REELassati usage receipt unavailable", {
            stage,
            id: invocation.id,
          });
      } catch {
        // Charging or replaying a completed request because measurement
        // failed would compound the incident. Expose a content-free alarm.
        console.warn("REELassati usage receipt unavailable", {
          stage,
          id: invocation.id,
        });
      }
    }
  }
}

/** Video jobs usually provide a bill at completion, not submission.
 * Repeated webhook and poll responses update the same request at most once.
 * The terminal total takes precedence over an initial zero estimate. */
export async function settleVideoUsage(
  db: DB,
  invocationId: string,
  payload: unknown
) {
  const cost = providerUsage(payload).cost;
  const id = record(payload).generation_id;
  if (!invocationId || (cost === null && id == null)) return;
  try {
    // A final invoice and an exact ID can arrive independently. Keep the
    // first terminal charge. Quarantine conflicting IDs across concurrent
    // callbacks and never infer a bill from the video job identifier.
    const fingerprint = isGeneration(id)
      ? await generationDigest(id).catch(() => null)
      : null;
    const mismatch = `(generation_conflict=1 OR ?=1 OR
      (generation_sha256 IS NOT NULL AND ? IS NOT NULL AND generation_sha256<>?))`;
    const compare = [
      id != null && !fingerprint ? 1 : 0,
      fingerprint,
      fingerprint,
    ];
    await db
      .prepare(
        `UPDATE ai_provider_usage SET
      generation_conflict=CASE WHEN ${mismatch} THEN 1 ELSE NULL END,
      generation_sha256=CASE WHEN ${mismatch} THEN NULL ELSE COALESCE(generation_sha256,?) END,
      cost_usd=CASE WHEN state='received' AND ? IS NOT NULL THEN ? ELSE cost_usd END,
      state=CASE WHEN ? IS NOT NULL THEN 'invoiced' ELSE state END
      WHERE invocation_id=? AND stage='video' AND state IN ('received','invoiced')`
      )
      .bind(...compare, ...compare, fingerprint, cost, cost, cost, invocationId)
      .run();
  } catch {
    console.warn("REELassati video receipt unavailable", { id: invocationId });
  }
}
