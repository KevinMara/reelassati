import { sha256 } from "@noble/hashes/sha2.js";
import { bytesToHex, utf8ToBytes } from "@noble/hashes/utils.js";
import {
  meteredModel,
  meteredRoles,
  readMeterRoute,
} from "./provider-usage-route";
import { meteredUpstream, type ProviderStage } from "./provider-usage";
import type { AiOperation } from "../contracts/compliance";
import type { BillingEnvironment } from "./billing";
import { usageEfficiency } from "./usage-efficiency";

// Read only the authenticated operator's own physical requests. Do not fetch
// prompt bodies, ledger metadata, asset references or raw upstream handles.
// Match the AI categories in the billing history. Other ledger events such
// as allowance adjustments, purchased packs and renewals are not inference.
const categories = [
  "analysis",
  "edit-plan",
  "script",
  "image",
  "video",
  "audio",
  "speech",
  "transcription",
  "trend-research",
];
const linkedCall = `
  SELECT 1 FROM ai_provider_usage a
  JOIN ai_invocations b ON b.id=a.invocation_id AND b.provider='OpenRouter'
  WHERE a.reservation_id=c.id AND b.owner_email=c.owner_email`;

// Read both bounded windows in one statement. The existence probes use the
// reservation index over all retained calls, independently of the call cap.
const select = `
WITH recent_calls AS (
  SELECT u.id AS call_key, NULL AS debit_key, u.started_at AS stamp
  FROM ai_provider_usage u
  JOIN ai_invocations i ON i.id = u.invocation_id AND i.provider = 'OpenRouter'
  WHERE i.owner_email = ? AND u.started_at >= ? AND u.started_at < ?
  ORDER BY u.started_at DESC, u.id DESC LIMIT ?
), recent_debits AS (
  SELECT NULL AS call_key, id AS debit_key, created_at AS stamp
  FROM credit_ledger
  WHERE owner_email = ? AND created_at >= ? AND created_at < ?
    AND amount < 0 AND category IN (${categories.map(() => "?").join(",")})
  ORDER BY created_at DESC, id DESC LIMIT ?
), entries AS (
  SELECT * FROM recent_calls UNION ALL SELECT * FROM recent_debits
)
SELECT e.debit_key,
 CASE WHEN e.debit_key IS NULL THEN NULL
      WHEN EXISTS(${linkedCall} AND a.started_at >= ? AND a.started_at < ?) THEN 'in-window'
      WHEN EXISTS(${linkedCall}) THEN 'outside-window'
      ELSE 'absent'
 END AS linkage,
 u.id, u.invocation_id, u.started_at, u.stage, u.state, u.http_status,
 u.elapsed_ms, u.upstream, u.prompt_tokens, u.completion_tokens,
 u.cache_read_tokens, u.cache_write_tokens, u.reasoning_tokens,
 u.model_match, u.generation_sha256, u.generation_conflict, u.cost_usd,
 CASE WHEN length(u.route_json) <= 1536 THEN u.route_json END AS route_json,
 i.model, i.purpose, i.status AS outcome,
 CASE WHEN length(i.input_sha256)=64 THEN i.input_sha256 END AS local_digest,
 CASE WHEN length(i.policy_version)<=128 THEN i.policy_version END AS local_policy,
 CASE WHEN u.reservation_id IS NULL THEN 0 ELSE 1 END AS claimed,
 c.id AS ledger_id, c.status AS settlement, c.category, c.amount,
 c.applied, c.included_amount, c.topup_amount,
 CASE WHEN json_valid(c.metadata_json) THEN
   CASE WHEN json_extract(c.metadata_json,'$.workspaceSha256') = ? THEN 'current'
        WHEN length(json_extract(c.metadata_json,'$.workspaceSha256')) = 64
          AND json_extract(c.metadata_json,'$.workspaceSha256') NOT GLOB '*[^a-f0-9]*' THEN 'other'
   END
 END AS workspace
FROM entries e
LEFT JOIN ai_provider_usage u ON u.id = e.call_key
LEFT JOIN ai_invocations i ON i.id = u.invocation_id
LEFT JOIN credit_ledger c ON c.id = COALESCE(e.debit_key,u.reservation_id) AND c.owner_email = ?
ORDER BY e.stamp DESC, e.call_key DESC, e.debit_key DESC`;

const ref = (id: string) => bytesToHex(sha256(utf8ToBytes(id)));
const number = (v: unknown) =>
  typeof v === "number" && Number.isFinite(v) && v >= 0 ? v : null;
const debit = (v: unknown) =>
  typeof v === "number" && Number.isSafeInteger(v) && v <= 0 ? -v : null;
const roundUsd = (value: number) => Math.round(value * 1e12) / 1e12;
const code = (v: unknown, values: readonly string[]) =>
  typeof v === "string" && values.includes(v) ? v : null;
const stages = [
  ...meteredRoles,
  "legacy",
  "image",
  "video",
  "transcribe",
  "speak",
  "voice-preview",
  "effects",
  "music",
  "trend-search",
  "trend-synthesis",
  "repair",
] satisfies ProviderStage[];
const operations = [
  "script-generation",
  "edit-planning",
  "video-analysis",
  "transcription",
  "speech-synthesis",
  "audio-generation",
  "image-generation",
  "video-generation",
  "trend-research",
  "support-assistance",
  "publication-marking",
  "timeline-render",
] satisfies AiOperation[];
const digest = (v: unknown) =>
  typeof v === "string" && /^[a-f0-9]{64}$/.test(v) ? v : null;
const limit = 2000;
type Row = Record<string, unknown> & {
  id: string;
  invocation_id: string;
  started_at: string;
  ledger_id: string | null;
};

function ledger(row: Row) {
  const included = debit(row.included_amount),
    topUp = debit(row.topup_amount),
    amount = debit(row.amount);
  const state =
    row.applied === 1 &&
    amount !== null &&
    included !== null &&
    topUp !== null &&
    included + topUp === amount &&
    (row.settlement === "settled" ||
      row.settlement === "reserved" ||
      row.settlement === "released")
      ? row.settlement
      : "unconfirmed";
  return {
    receiptSha256: ref(row.ledger_id!),
    category: code(row.category, categories),
    workspace:
      row.workspace === "current" || row.workspace === "other"
        ? row.workspace
        : "unknown",
    state,
    credits: state === "unconfirmed" ? null : amount,
    included: state === "unconfirmed" ? null : included,
    topUp: state === "unconfirmed" ? null : topUp,
  };
}

// These are reservations *created* during the interval and their current
// states. A released hold is not a debit. Only settled, applied, internally
// consistent splits count. Never assign a model or cost to an absent call.
function ledgerWindow(rows: Row[]) {
  const clipped = rows.length > limit;
  const entries = rows.slice(0, limit).map(row => ({
    ...ledger(row),
    linkage: row.linkage,
  }));
  const settled = entries.filter(r => r.state === "settled");
  const withoutCall = settled.filter(r => r.linkage === "absent");
  const summary = (s: typeof entries) => ({
    count: s.length,
    credits: s.reduce((sum, r) => sum + (r.credits ?? 0), 0),
  });
  return {
    basis: "ai-reservations-created-utc",
    maximumReservations: limit,
    truncated: clipped,
    totals: clipped
      ? null
      : {
          settled: {
            ...summary(settled),
            included: settled.reduce((sum, r) => sum + (r.included ?? 0), 0),
            topUp: settled.reduce((sum, r) => sum + (r.topUp ?? 0), 0),
          },
          settledWithCallInWindow: summary(
            settled.filter(r => r.linkage === "in-window")
          ),
          settledWithCallOutsideOnly: summary(
            settled.filter(r => r.linkage === "outside-window")
          ),
          settledWithoutRecordedCall: summary(withoutCall),
          held: summary(entries.filter(r => r.state === "reserved")),
          releasedCount: entries.filter(r => r.state === "released").length,
          unconfirmedCount: entries.filter(r => r.state === "unconfirmed")
            .length,
        },
    unlinkedSettlements: clipped
      ? null
      : withoutCall.map(({ receiptSha256, category, workspace, credits }) => ({
          receiptSha256,
          category,
          workspace,
          credits,
        })),
  };
}

/** One SQL snapshot for the window. Several physical requests can belong to
 * a single reservation. Customer debits and provider spend stay separate.
 * This intentionally makes no claims about delivery, acceptance or profit. */
export async function operatorUsageReport(
  db: BillingEnvironment["DB"],
  email: string,
  workspaceDigest: string,
  now = new Date()
) {
  const until = now.toISOString(),
    since = new Date(now.getTime() - 7 * 86400000).toISOString();
  const snapshot = await db
    .prepare(select)
    .bind(
      email,
      since,
      until,
      limit + 1,
      email,
      since,
      until,
      ...categories,
      limit + 1,
      since,
      until,
      workspaceDigest,
      email
    )
    .all<Row>();
  if (snapshot.success === false || !Array.isArray(snapshot.results))
    throw new Error("Usage unavailable");
  const attempts = snapshot.results.filter(row => row.debit_key === null);
  const debits = snapshot.results.filter(row => row.debit_key !== null);
  const rows = attempts.slice(0, limit);
  const paid = new Map<string, ReturnType<typeof ledger>>();
  const calls = rows.map(r => {
    if (r.ledger_id && !paid.has(r.ledger_id)) paid.set(r.ledger_id, ledger(r));
    return {
      callSha256: ref(r.id),
      invocationSha256: ref(r.invocation_id),
      utc: /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(r.started_at)
        ? r.started_at
        : null,
      operation: code(r.purpose, operations),
      stage: code(r.stage, stages),
      routing: readMeterRoute(r.route_json),
      delivery: code(r.state, ["failed", "received", "invoiced"]),
      http: number(r.http_status),
      elapsedMs: number(r.elapsed_ms),
      invocationState: code(r.outcome, ["in_progress", "completed", "failed"]),
      requestedModel: meteredModel(r.model),
      upstream: meteredUpstream(r.upstream),
      modelMatched:
        r.model_match === 1 ? true : r.model_match === 0 ? false : null,
      reportedUsd: number(r.cost_usd),
      generationSha256:
        r.generation_conflict === 1 ? null : digest(r.generation_sha256),
      conflictingGeneration: r.generation_conflict === 1,
      receiptSha256: r.ledger_id ? paid.get(r.ledger_id)!.receiptSha256 : null,
      missingReservation: r.claimed === 1 && !r.ledger_id,
      tokens: {
        input: number(r.prompt_tokens),
        output: number(r.completion_tokens),
        reasoning: number(r.reasoning_tokens),
        cacheRead: number(r.cache_read_tokens),
        cacheWrite: number(r.cache_write_tokens),
      },
    };
  });
  const receipts = [...paid.values()];
  const sum = (
    state: string,
    field: "credits" | "included" | "topUp" = "credits"
  ) =>
    receipts
      .filter(x => x.state === state)
      .reduce((n, x) => n + (x[field] ?? 0), 0);
  // Identical provider generation references may recover an earlier response.
  // Keep both transport records and exclude the group if the invoices disagree.
  const groups = new Map<string, Set<number>>();
  for (const call of calls) {
    const key = call.generationSha256
      ? "gen:" + call.generationSha256
      : "call:" + call.callSha256;
    const costs = groups.get(key) ?? new Set<number>();
    if (call.reportedUsd !== null) costs.add(call.reportedUsd);
    groups.set(key, costs);
  }
  const amounts = [...groups.values()];
  const reported = amounts.filter(group => group.size === 1);
  return {
    format: "reel-operator-costs-v1",
    scope: "operator-account-only",
    since,
    untilExclusive: until,
    maximumCalls: limit,
    truncated: attempts.length > limit,
    efficiency: usageEfficiency(calls, i => ({
      policy: rows[i].local_policy,
      digest: rows[i].local_digest,
    })),
    ledgerWindow: ledgerWindow(debits),
    totals: {
      physicalRequests: calls.length,
      distinctInvocations: new Set(calls.map(c => c.invocationSha256)).size,
      reportedSubtotalUsd: reported.length
        ? roundUsd(reported.reduce((v, group) => v + [...group][0], 0))
        : null,
      callsWithoutReportedCost: calls.filter(c => c.reportedUsd === null)
        .length,
      conflictingCostGroups: amounts.filter(group => group.size > 1).length,
      repeatedGenerationLinks: calls.length - groups.size,
      unresolvedReservationLinks: calls.filter(c => c.missingReservation)
        .length,
      unconfirmedReceipts: receipts.filter(x => x.state === "unconfirmed")
        .length,
      settledCredits: sum("settled"),
      settledIncluded: sum("settled", "included"),
      settledTopUp: sum("settled", "topUp"),
      heldCredits: sum("reserved"),
      releasedCredits: sum("released"),
    },
    interpretation: [
      "Most recent recorded OpenRouter calls in this interval across the operator's own account. Missing records cannot be counted.",
      "requestedModel identifies the invocation. routing.role identifies the chat dispatch, including repairs. routing.request records selected fields sent to the endpoint. routing.reported is response metadata. A request does not prove which settings a provider honored. Null means missing or unverified.",
      "ledgerWindow covers AI debit reservations created in the interval, by current status. It is an independent check. Do not add these credits to the call-linked totals. Its totals are unavailable if its own window is clipped.",
      "A settlement without a recorded call has no retained OpenRouter request linked to this account and receipt at any date. This alone cannot establish missing inference, provider cost or an incorrect charge.",
      "USD is a subtotal of reported inference costs, excluding conflicting invoices and funding fees. A missing cost is unknown.",
      "Credits are counted once per linked receipt in this file. Overlapping time windows or late updates can repeat a receipt.",
      "Released reservations do not imply free inference. Receipt status and invocation status do not prove a delivered edit.",
      "efficiency.cache covers chat requests with a recorded role and matching requested model. Only calls reporting both valid input and cache reads enter the token totals. No cost saving is inferred.",
      "efficiency.repeatInputs lists distinct invocations with the same recorded input, policy, task, stage and visible request settings, grouped within five minutes of the first call. Compare the call references against retries, failures and receipts. Other instructions may differ. These are inspection leads, not duplicate charges.",
    ],
    receipts,
    calls,
  };
}
