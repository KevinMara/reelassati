import { DatabaseSync } from "node:sqlite";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { USAGE_TABLE } from "./provider-usage";
import { operatorUsageReport } from "./operator-usage";

const owner = "owner@example.test",
  other = "other@example.test";
const workspace = "a".repeat(64),
  another = "b".repeat(64);
const now = new Date("2026-12-15T00:00:00.000Z");
const inside = "2026-12-14T14:00:00.000Z";
let sql: DatabaseSync;
type DB = Parameters<typeof operatorUsageReport>[0];
const db = {
  prepare(query: string) {
    return {
      bind(...args: (string | number)[]) {
        return {
          all: async () => ({
            success: true,
            results: sql.prepare(query).all(...args),
          }),
        };
      },
    };
  },
} as unknown as DB;
const report = () => operatorUsageReport(db, owner, workspace, now);
beforeEach(() => {
  sql = new DatabaseSync(":memory:");
  sql.exec(USAGE_TABLE);
  sql.exec(`
 CREATE TABLE credit_ledger (id TEXT PRIMARY KEY, owner_email TEXT, category TEXT, status TEXT, amount INTEGER,
  applied INTEGER, included_amount INTEGER, topup_amount INTEGER, metadata_json TEXT);
 CREATE TABLE ai_invocations(id TEXT PRIMARY KEY,owner_email TEXT,provider TEXT,model TEXT,status TEXT);
 `);
  sql
    .prepare("INSERT INTO ai_invocations VALUES(?,?,?,?,?)")
    .run(
      "private-invocation",
      owner,
      "OpenRouter",
      "google/gemini-4-neon",
      "completed"
    );
  sql
    .prepare("INSERT INTO ai_invocations VALUES(?,?,?,?,?)")
    .run("other-invocation", other, "OpenRouter", "private-model", "completed");
  sql
    .prepare("INSERT INTO ai_invocations VALUES(?,?,?,?,?)")
    .run("legacy", owner, "legacy", "legacy-model", "completed");
});
afterEach(() => sql.close());
function payment(
  id: string,
  status: string,
  who = owner,
  stamp: string | null = workspace,
  applied = 1
) {
  sql.prepare("INSERT INTO credit_ledger VALUES(?,?,?,?,?,?,?,?,?)").run(
    id,
    who,
    "edit-plan",
    status,
    -5,
    applied,
    -4,
    -1,
    stamp
      ? JSON.stringify({
          workspaceSha256: stamp,
          note: "user private material",
        })
      : "{malformed"
  );
}
function add(
  id: string,
  receipt: string | null,
  usd: number | null,
  extra: {
    at?: string;
    invocation?: string;
    digest?: string;
    conflict?: boolean;
    failed?: boolean;
    stage?: string;
  } = {}
) {
  sql
    .prepare(
      `INSERT INTO ai_provider_usage (id,invocation_id,reservation_id,stage,started_at,elapsed_ms,http_status,
  state,cost_usd,model_match,generation_sha256,generation_conflict,completion_tokens,reasoning_tokens)
  VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)`
    )
    .run(
      id,
      extra.invocation ?? "private-invocation",
      receipt,
      extra.stage ?? "creative",
      extra.at ?? inside,
      45,
      extra.failed ? 503 : 200,
      extra.failed ? "failed" : "received",
      usd,
      1,
      extra.digest ?? null,
      extra.conflict ? 1 : null,
      220,
      40
    );
}
describe("private AI cost download", () => {
  it("accounts once per receipt and never exposes another account or the raw identifiers", async () => {
    payment("private-plan", "settled");
    payment("pending", "reserved", owner, another);
    payment("failed", "released", owner, null);
    payment("foreign", "settled", other);
    add("a", "private-plan", 0.0007);
    add("b", "private-plan", 0.0002, { stage: "execute" });
    add("c", "failed", 0.001, { stage: "repair", failed: true });
    add("d", "pending", null);
    add("e", null, 0, { stage: "voice-preview" });
    add("f", "foreign", 0.0001);
    add("x", "foreign", 55, { invocation: "other-invocation" });
    add("y", "private-plan", 80, { invocation: "legacy" });
    const result = await report();
    expect(result.totals).toMatchObject({
      physicalRequests: 6,
      distinctInvocations: 1,
      reportedSubtotalUsd: 0.002,
      callsWithoutReportedCost: 1,
      unresolvedReservationLinks: 1,
      settledCredits: 5,
      heldCredits: 5,
      releasedCredits: 5,
      settledTopUp: 1,
      settledIncluded: 4,
    });
    expect(result.receipts.map(x => x.workspace).sort()).toEqual([
      "current",
      "other",
      "unknown",
    ]);
    expect(result.calls.find(x => x.stage === "repair")).toMatchObject({
      delivery: "failed",
      reportedUsd: 0.001,
      http: 503,
    });
    expect(result.calls.find(x => x.stage === "voice-preview")).toMatchObject({
      reportedUsd: 0,
      missingReservation: false,
    });
    expect(result.calls[0].tokens).toMatchObject({
      output: 220,
      reasoning: 40,
      input: null,
    });
    expect(JSON.stringify(result)).not.toMatch(
      /@|private-|legacy-|foreign|user private material|aaaaaa{20}|bbbbbb{20}/
    );
  });
  it("shows a real zero separately from missing telemetry and malformed ledger splits", async () => {
    expect((await report()).totals.reportedSubtotalUsd).toBeNull();
    payment("partial", "settled", owner, workspace, 0);
    payment("damaged", "settled");
    sql.exec("UPDATE credit_ledger SET topup_amount=-2 WHERE id='damaged'");
    add("one", "partial", null);
    add("two", "damaged", -1);
    const before = await report();
    expect(before.totals).toMatchObject({
      reportedSubtotalUsd: null,
      callsWithoutReportedCost: 2,
      settledCredits: 0,
      unconfirmedReceipts: 2,
    });
    add("three", null, 0);
    expect((await report()).totals.reportedSubtotalUsd).toBe(0);
  });
  it("retains duplicate exchanges but never double-counts the linked bill", async () => {
    const digest = "e".repeat(64);
    add("a", null, 0.19, { digest });
    add("b", null, 0.19, { digest });
    add("c", null, 0.13, { digest, conflict: true });
    expect((await report()).totals).toMatchObject({
      physicalRequests: 3,
      repeatedGenerationLinks: 1,
      reportedSubtotalUsd: 0.32,
    });
    add("d", null, 0.17, { digest });
    expect((await report()).totals).toMatchObject({
      physicalRequests: 4,
      repeatedGenerationLinks: 2,
      reportedSubtotalUsd: 0.13,
      conflictingCostGroups: 1,
    });
  });
  it("enforces UTC bounds and discloses a clipped window", async () => {
    add("begin", null, 0.08, { at: "2026-12-08T00:00:00.000Z" });
    add("before", null, 100, { at: "2026-12-07T23:59:59.999Z" });
    add("after", null, 101, { at: now.toISOString() });
    const result = await report();
    expect(result.truncated).toBe(false);
    expect(result.totals.reportedSubtotalUsd).toBe(0.08);
    for (let i = 0; i < 2000; i++) add("row-" + i, null, null);
    const full = await report();
    expect(full.truncated).toBe(true);
    expect(full.calls).toHaveLength(2000);
    expect(full.totals.reportedSubtotalUsd).toBeNull();
  });
});
