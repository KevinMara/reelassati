import { sha256 } from "@noble/hashes/sha2.js";
import { bytesToHex, utf8ToBytes } from "@noble/hashes/utils.js";
import { analyzerOperationKey } from "./analyzer-credit-recovery";
import type { BillingEnvironment } from "./billing";

/** Operator-only, read-only analysis on a previously authorized local
 * snapshot. No HTTP entry point, credential, prompt or analytics event.
 * Never derive this authority from a browser rating or public media. */
const categories = {
  analysis: "analysis",
  "edit-plan": "edit-plan",
  "editor-chat": "edit-plan",
  image: "image",
  "image-edit": "image",
  script: "script",
  "publication-copy": "script",
  "trend-research": "trend-research",
  speech: "speech",
  video: "video",
} as const;
type Route = keyof typeof categories;
type DB = BillingEnvironment["DB"];

export type MeasuredOperation = Readonly<{
  route: Route;
  receiptId: string;
  requestId: string;
  /** Exact project on editing routes, exact asset for analysis. */
  referenceId?: string;
  /** From the independent transport trace, never the number of DB rows. */
  dispatched?: number;
}>;
export type LocalReadPermission = Readonly<{
  ownerEmail: string;
  brandId: string;
  allowed: (receipt: MeasuredOperation) => boolean;
}>;
type Row = {
  amount: number;
  status: "settled" | "reserved" | "released";
  reference_id: string | null;
  exchange: string | null;
  called: string | null;
  invocation: string | null;
  state: string | null;
  invocationStatus: string | null;
  stage: string | null;
  elapsed_ms: number | null;
  cost_usd: number | null;
  model_match: number | null;
};
function key(scope: LocalReadPermission, op: MeasuredOperation) {
  const { ownerEmail, brandId } = scope;
  if (op.route === "analysis" || op.route === "edit-plan")
    return analyzerOperationKey(ownerEmail, brandId, op.requestId, op.route);
  if (op.route === "video") return "video:" + op.requestId;
  const owner =
    brandId === "default" ? ownerEmail : ownerEmail + "::brand:" + brandId;
  const claim = bytesToHex(sha256(utf8ToBytes(owner + ":" + op.requestId)));
  return (
    (op.route === "editor-chat"
      ? "editor-chat:"
      : "paid-media:" + op.route + ":") + claim
  );
}
const finite = (x: unknown): x is number =>
  typeof x === "number" && Number.isFinite(x) && x >= 0;
const digest = (s: string) => /^[a-f0-9]{64}$/.test(s);
const rounded = (n: number) => Math.round(n * 1e12) / 1e12;

/** A reservation may contain many calls. A release only establishes the
 * customer outcome. The provider can still charge for attempted work. */
export async function costOfEditOperation(
  db: DB,
  scope: LocalReadPermission,
  requested: MeasuredOperation
) {
  const op = Object.freeze({ ...requested });
  const email = scope.ownerEmail,
    brand = scope.brandId;
  if (
    !email.trim() ||
    !brand.trim() ||
    !Object.hasOwn(categories, op.route) ||
    !/^[a-zA-Z0-9-]{16,80}$/.test(op.requestId) ||
    !op.receiptId.trim() ||
    (["analysis", "edit-plan", "editor-chat"].includes(op.route) &&
      !op.referenceId?.trim()) ||
    scope.allowed(op) !== true
  )
    return;
  try {
    const job = op.route === "video";
    const category = categories[op.route];
    const query = await db
      .prepare(
        "SELECT l.amount,l.status,l.reference_id,u.id exchange,u.invocation_id called," +
          " i.id invocation,i.status invocationStatus,u.stage,u.elapsed_ms,u.state,u.cost_usd,u.model_match" +
          " FROM credit_ledger l LEFT JOIN ai_provider_usage u ON u.reservation_id=l.id" +
          " LEFT JOIN ai_invocations i ON i.id=u.invocation_id AND i.owner_email=l.owner_email" +
          " WHERE l.owner_email=? AND l.id=? AND l.operation_key=? AND l.category=? AND l.applied=1" +
          (job
            ? " AND EXISTS (SELECT 1 FROM generation_jobs j WHERE j.id=l.reference_id" +
              " AND j.owner_email=l.owner_email AND j.brand_id=?)"
            : "") +
          " ORDER BY u.id LIMIT 513"
      )
      .bind(
        email,
        op.receiptId,
        key(scope, op),
        category,
        ...(job ? [brand] : [])
      )
      .all<Row>();
    if (
      email !== scope.ownerEmail ||
      brand !== scope.brandId ||
      scope.allowed(op) !== true ||
      !query.success ||
      !query.results.length ||
      query.results.length > 512
    )
      return;
    const [bill] = query.results;
    if (
      !Number.isSafeInteger(bill.amount) ||
      bill.amount >= 0 ||
      !["settled", "reserved", "released"].includes(bill.status) ||
      (op.referenceId !== undefined && op.referenceId !== bill.reference_id) ||
      (job && bill.reference_id !== op.requestId)
    )
      return;
    const physical = new Map<string, Row>();
    for (const row of query.results) {
      if (row.exchange === null) continue;
      if (!row.invocation || row.invocation !== row.called || !row.exchange)
        return;
      const previous = physical.get(row.exchange);
      if (previous && JSON.stringify(previous) !== JSON.stringify(row)) return;
      physical.set(row.exchange, row);
    }
    const rows = [...physical.values()];
    const costs = rows.flatMap(row =>
      finite(row.cost_usd) &&
      (row.stage !== "video" || row.state === "invoiced")
        ? [row.cost_usd]
        : []
    );
    const known = costs.length
      ? rounded(costs.reduce((sum, c) => sum + c, 0))
      : null;
    const terminal = rows.every(
      r =>
        ["completed", "failed"].includes(r.invocationStatus ?? "") &&
        ["invoiced", "received", "failed"].includes(r.state ?? "")
    );
    const complete =
      rows.length > 0 &&
      rows.length === op.dispatched &&
      rows.length === costs.length &&
      terminal &&
      bill.status !== "reserved";
    return {
      route: op.route,
      disposition: bill.status,
      settledCredits: bill.status === "settled" ? -bill.amount : 0,
      heldCredits: bill.status === "reserved" ? -bill.amount : 0,
      releasedCredits: bill.status === "released" ? -bill.amount : 0,
      invocations: new Set(rows.map(r => r.invocation)).size,
      exchanges: rows.length,
      priced: costs.length,
      failed: rows.filter(r => r.state === "failed").length,
      repairs: rows.filter(r => r.stage === "repair").length,
      totalRequestMs:
        rows.length && rows.every(r => finite(r.elapsed_ms))
          ? rows.reduce((ms, r) => ms + r.elapsed_ms!, 0)
          : null,
      knownSubtotalUsd: known,
      completeUsd: complete ? known : null,
      modelsConfirmed: rows.length > 0 && rows.every(r => r.model_match === 1),
    };
  } catch {
    return;
  }
}

type Arm = {
  operation: MeasuredOperation;
  /** Independently frozen hashes. Intent includes options, requested result
   * and authorized source range. A named configuration is only a label. */
  sourceSha: string;
  intentSha: string;
  configurationSha: string;
};

/** The result is a cost comparison only. Equivalence of editorial outcomes,
 * audience preferences and actual permissions require separate evidence. */
export async function compareEditExpense(
  db: DB,
  permission: LocalReadPermission,
  a: Arm,
  b: Arm
) {
  if (
    ![a.sourceSha, a.intentSha, a.configurationSha, b.configurationSha].every(
      digest
    ) ||
    a.sourceSha !== b.sourceSha ||
    a.intentSha !== b.intentSha ||
    a.configurationSha === b.configurationSha ||
    a.operation.route !== b.operation.route ||
    a.operation.receiptId === b.operation.receiptId ||
    a.operation.requestId === b.operation.requestId ||
    permission.allowed(a.operation) !== true ||
    permission.allowed(b.operation) !== true
  )
    return;
  const first = Object.freeze({ ...a.operation }),
    second = Object.freeze({ ...b.operation });
  const owner = permission.ownerEmail,
    brand = permission.brandId;
  const [left, right] = await Promise.all([
    costOfEditOperation(db, permission, first),
    costOfEditOperation(db, permission, second),
  ]);
  if (
    !left ||
    !right ||
    permission.ownerEmail !== owner ||
    permission.brandId !== brand ||
    permission.allowed(first) !== true ||
    permission.allowed(second) !== true
  )
    return;
  return {
    left,
    right,
    deltaUsd:
      left.modelsConfirmed &&
      right.modelsConfirmed &&
      left.disposition === "settled" &&
      right.disposition === "settled" &&
      left.completeUsd !== null &&
      right.completeUsd !== null
        ? rounded(right.completeUsd - left.completeUsd)
        : null,
  };
}
