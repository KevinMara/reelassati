import { sha256 } from "@noble/hashes/sha2.js";
import { bytesToHex, utf8ToBytes } from "@noble/hashes/utils.js";
import type { BillingEnvironment } from "./billing";

// Read only the authenticated operator's own physical requests. Do not fetch
// prompt bodies, ledger metadata, asset references or raw upstream handles.
const select = `
SELECT u.id, u.invocation_id, u.started_at, u.stage, u.state, u.http_status,
 u.elapsed_ms, u.upstream, u.prompt_tokens, u.completion_tokens,
 u.cache_read_tokens, u.cache_write_tokens, u.reasoning_tokens,
 u.model_match, u.generation_sha256, u.generation_conflict, u.cost_usd,
 i.model, i.status AS outcome,
 CASE WHEN u.reservation_id IS NULL THEN 0 ELSE 1 END AS claimed,
 c.id AS ledger_id, c.status AS settlement, c.category, c.amount,
 c.applied, c.included_amount, c.topup_amount,
 CASE WHEN json_valid(c.metadata_json) THEN
   CASE WHEN json_extract(c.metadata_json,'$.workspaceSha256') = ? THEN 'current'
        WHEN length(json_extract(c.metadata_json,'$.workspaceSha256')) = 64
          AND json_extract(c.metadata_json,'$.workspaceSha256') NOT GLOB '*[^a-f0-9]*' THEN 'other'
   END
 END AS workspace
FROM ai_provider_usage u
JOIN ai_invocations i ON i.id = u.invocation_id AND i.provider = 'OpenRouter'
LEFT JOIN credit_ledger c ON c.id = u.reservation_id AND c.owner_email = i.owner_email
WHERE i.owner_email = ? AND u.started_at >= ? AND u.started_at < ?
ORDER BY u.started_at DESC, u.id DESC LIMIT ?`;

const ref = (id: string) => bytesToHex(sha256(utf8ToBytes(id)));
const number = (v: unknown) =>
  typeof v === "number" && Number.isFinite(v) && v >= 0 ? v : null;
const debit = (v: unknown) =>
  typeof v === "number" && Number.isSafeInteger(v) && v <= 0 ? -v : null;
const roundUsd = (value: number) => Math.round(value * 1e12) / 1e12;
const code = (v: unknown) =>
  typeof v === "string" && /^[a-z0-9][a-z0-9._:/ -]{0,95}$/i.test(v) ? v : null;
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
    category: code(row.category),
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
    .bind(workspaceDigest, email, since, until, limit + 1)
    .all<Row>();
  if (snapshot.success === false || !Array.isArray(snapshot.results))
    throw new Error("Usage unavailable");
  const rows = snapshot.results.slice(0, limit);
  const paid = new Map<string, ReturnType<typeof ledger>>();
  const calls = rows.map(r => {
    if (r.ledger_id && !paid.has(r.ledger_id)) paid.set(r.ledger_id, ledger(r));
    return {
      callSha256: ref(r.id),
      invocationSha256: ref(r.invocation_id),
      utc: r.started_at,
      stage: code(r.stage),
      delivery: code(r.state),
      http: number(r.http_status),
      elapsedMs: number(r.elapsed_ms),
      invocationState: code(r.outcome),
      requestedModel: code(r.model),
      upstream: code(r.upstream),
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
    truncated: snapshot.results.length > limit,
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
      "USD is a subtotal of reported inference costs, excluding conflicting invoices and funding fees. A missing cost is unknown.",
      "Credits are counted once per linked receipt in this file. Overlapping time windows or late updates can repeat a receipt.",
      "Released reservations do not imply free inference. Receipt status and invocation status do not prove a delivered edit.",
    ],
    receipts,
    calls,
  };
}
