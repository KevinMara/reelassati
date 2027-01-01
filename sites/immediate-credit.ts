import { EDIT_PLAN_DEADLINE_MS } from "../contracts/analyzer-transport";
import type { BillingEnvironment, CreditReservation } from "./billing";

type DB = BillingEnvironment["DB"];

// An included balance is replaced on a subscription reset. An upgrade
// proration only adds units and is deliberately absent. Store a stable
// reset ID at debit time in the same INSERT that takes the credits.
const reset = `category='subscription' AND applied=1 AND status='settled' AND
  (operation_key GLOB 'annual-credit:*' OR operation_key GLOB 'stripe-plan-credits:*'
    OR operation_key GLOB 'subscription-ended:*')`;

export const ALLOWANCE_INDEX = `CREATE INDEX IF NOT EXISTS credit_ledger_allowance_reset
  ON credit_ledger(owner_email) WHERE ${reset}`;

function latestReset(
  owner: "credit_accounts.owner_email" | "credit_ledger.owner_email"
) {
  return `COALESCE((SELECT cycle.id FROM credit_ledger cycle WHERE cycle.owner_email=${owner}
    AND ${reset} ORDER BY cycle.rowid DESC LIMIT 1), '')`;
}
export const STAMP_ALLOWANCE = `json_set(?, '$.allowanceAtHold', ${latestReset("credit_accounts.owner_email")})`;

/** Call only where the outer table is credit_ledger. Older holds without
 * the stamp keep their existing treatment. Topups survive a period reset. */
export const SAME_ALLOWANCE = `CASE WHEN json_valid(metadata_json)
  THEN COALESCE(json_extract(metadata_json,'$.allowanceAtHold') = ${latestReset("credit_ledger.owner_email")}, 1)
  ELSE 1 END`;
export const RETURNABLE_INCLUDED = `CASE WHEN ${SAME_ALLOWANCE} THEN included_amount ELSE 0 END`;

// Only synchronous text actions whose result is returned after finalization
// can use this contract. Never assume a persistent media job has failed.
export function immediateTextDeadline(
  category: string,
  key: string,
  foregroundDeadline?: number
) {
  if (
    category === "script" ||
    (category === "edit-plan" && key.startsWith("editor-chat:"))
  )
    return foregroundDeadline ?? Date.now() + EDIT_PLAN_DEADLINE_MS;
}
const grace = 30_000;
const cutoff = () => Date.now() - grace;
const deadline = `CASE WHEN json_valid(metadata_json)
  THEN json_extract(metadata_json,'$.immediateTextDeadlineV1') END`;
const stamped = `status='reserved' AND applied=1 AND amount < 0
  AND included_amount <= 0 AND topup_amount <= 0 AND included_amount + topup_amount = amount
  AND ((category='script' AND (operation_key GLOB 'paid-media:script:*'
    OR operation_key GLOB 'paid-media:publication-copy:*' OR operation_key GLOB 'script:*'
    OR operation_key GLOB 'publication-copy:*'))
  OR (category='edit-plan' AND operation_key GLOB 'editor-chat:*'))
  AND typeof(${deadline})='integer' AND (${deadline})>0`;
export const TEXT_INDEX = `CREATE INDEX IF NOT EXISTS credit_ledger_text_expiry
  ON credit_ledger(owner_email, ${deadline}, id) WHERE status='reserved' AND applied=1`;

/** A single short transaction. Exact retries use their own key and need
 * not wait for an older backlog. A successful response and settlement
 * are committed together, so no stamped reserved row has a saved reply. */
export async function reconcileImmediateText(
  db: DB,
  owner: string,
  operationKey?: string
) {
  const stamp = new Date().toISOString();
  const eligible = `SELECT id, metadata_json, ${RETURNABLE_INCLUDED} AS restore_included,
    topup_amount FROM credit_ledger WHERE owner_email=? AND ${stamped}
    AND (${deadline})<=? ${operationKey ? "AND operation_key=?" : ""}
    AND EXISTS (SELECT 1 FROM credit_accounts a WHERE a.owner_email=credit_ledger.owner_email)
    ORDER BY ${deadline}, id LIMIT 16`;
  const args = [owner, cutoff(), ...(operationKey ? [operationKey] : [])];
  await db.batch([
    db
      .prepare(
        `WITH eligible AS (${eligible}) UPDATE credit_accounts SET
      included_balance = included_balance - (SELECT SUM(restore_included) FROM eligible),
      topup_balance = topup_balance - (SELECT SUM(topup_amount) FROM eligible), updated_at=?
      WHERE owner_email=? AND EXISTS (SELECT 1 FROM eligible)`
      )
      .bind(...args, stamp, owner),
    db
      .prepare(
        `WITH eligible AS (${eligible}) UPDATE ai_invocations SET status='failed',
      error_code='text_request_expired',completed_at=? WHERE owner_email=?
      AND status='in_progress' AND purpose IN ('script-generation','edit-planning')
      AND id IN (SELECT json_extract(metadata_json,'$.analysisInvocationId') FROM eligible)`
      )
      .bind(...args, stamp, owner),
    db
      .prepare(
        `WITH eligible AS (${eligible}) UPDATE credit_ledger SET status='released',settled_at=?,
      metadata_json=json_set(metadata_json,'$.recoveryReason','text_request_expired')
      WHERE id IN (SELECT id FROM eligible)`
      )
      .bind(...args, stamp),
  ]);
}

const closed = () =>
  new Response(
    JSON.stringify({
      error:
        "This request ended before a result was saved. No automatic retry was made.",
      previousRequestFailed: true,
    }),
    {
      status: 409,
      headers: {
        "Content-Type": "application/json",
        "Cache-Control": "no-store",
      },
    }
  );

/** The caller already authenticated the exact owner, workspace, route,
 * request ID and fingerprint. An old missing ID is never timed into a match. */
export async function expiredTextReply(db: DB, owner: string, key: string) {
  const read = () =>
    db
      .prepare(
        `SELECT id,status,${deadline} AS deadline
    FROM credit_ledger WHERE owner_email=? AND operation_key=? AND applied=1 AND amount<0`
      )
      .bind(owner, key)
      .first<{ id: string; status: string; deadline: number | null }>();
  let row = await read();
  if (!row || !Number.isSafeInteger(row.deadline) || !row.deadline) return;
  if (row.status === "reserved" && row.deadline <= cutoff()) {
    await reconcileImmediateText(db, owner, key);
    row = await read();
  }
  if (row?.status === "released") return { id: row.id, response: closed() };
}

type Journal = {
  route: "script" | "publication-copy" | "editor-chat";
  ownerKey: string;
  requestId: string;
  fingerprint: string;
};

/** A replay can finish the last receipt write using the durable response.
 * There is no committed instant with a billable result but an expiring hold. */
export async function commitImmediateText(
  db: DB,
  owner: string,
  reservation: CreditReservation,
  response: Response,
  journal?: Journal
) {
  if (!response.ok)
    throw new Error("Cannot commit an unsuccessful text operation.");
  const stamp = new Date().toISOString();
  const chat = journal?.route === "editor-chat";
  const table = chat ? "editor_chat_requests" : "paid_media_requests";
  const claim = `owner_key=? ${chat ? "" : "AND route=?"} AND request_id=? AND fingerprint=?
    AND status='running' AND body IS NULL`;
  const keys = journal
    ? [
        journal.ownerKey,
        ...(chat ? [] : [journal.route]),
        journal.requestId,
        journal.fingerprint,
      ]
    : [];
  const bill = [
    reservation.id,
    owner,
    reservation.operationKey,
    -reservation.cost,
  ];
  const exact =
    "id=? AND owner_email=? AND operation_key=? AND amount=? AND applied=1";
  const result = await db.batch([
    db
      .prepare(
        `UPDATE credit_ledger SET status='settled',settled_at=?
      WHERE ${exact} AND status='reserved' AND (${deadline})>?
      ${journal ? `AND EXISTS(SELECT 1 FROM ${table} WHERE ${claim})` : ""}`
      )
      .bind(stamp, ...bill, cutoff(), ...keys),
    ...(journal
      ? [
          db
            .prepare(
              `UPDATE ${table} SET body=?,http_status=?,updated_at=?
      WHERE ${claim} AND EXISTS (SELECT 1 FROM credit_ledger WHERE ${exact}
      AND status='settled' AND settled_at=?)`
            )
            .bind(
              await response.clone().text(),
              response.status,
              stamp,
              ...keys,
              ...bill,
              stamp
            ),
        ]
      : []),
  ]);
  if (
    result.length !== (journal ? 2 : 1) ||
    result.some(r => !r.success || r.meta?.changes !== 1)
  )
    throw closed();
  return response;
}
