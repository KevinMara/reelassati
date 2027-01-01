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
  applied INTEGER, included_amount INTEGER, topup_amount INTEGER, metadata_json TEXT,
  created_at TEXT NOT NULL DEFAULT '2026-12-14T14:00:00.000Z');
 CREATE TABLE ai_invocations(id TEXT PRIMARY KEY,owner_email TEXT,provider TEXT,model TEXT,status TEXT,purpose TEXT DEFAULT 'edit-planning',
   policy_version TEXT DEFAULT 'private-policy',input_sha256 TEXT);
 `);
  sql
    .prepare(
      "INSERT INTO ai_invocations(id,owner_email,provider,model,status) VALUES(?,?,?,?,?)"
    )
    .run(
      "private-invocation",
      owner,
      "OpenRouter",
      "google/gemini-4-neon",
      "completed"
    );
  sql
    .prepare(
      "INSERT INTO ai_invocations(id,owner_email,provider,model,status) VALUES(?,?,?,?,?)"
    )
    .run("other-invocation", other, "OpenRouter", "private-model", "completed");
  sql
    .prepare(
      "INSERT INTO ai_invocations(id,owner_email,provider,model,status) VALUES(?,?,?,?,?)"
    )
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
  sql
    .prepare(
      "INSERT INTO credit_ledger (id,owner_email,category,status,amount,applied,included_amount,topup_amount,metadata_json) VALUES(?,?,?,?,?,?,?,?,?)"
    )
    .run(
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
  it("finds repeated inputs while keeping retries, recovered requests and distinct settings separate", async () => {
    const secret = "ab".repeat(32);
    const model = "google/gemini-4-neon";
    const route = (effort = "high") =>
      JSON.stringify({
        v: 1,
        endpoint: "chat/completions",
        role: "creative",
        request: { model, service_tier: "default", reasoning: { effort } },
      });
    payment("one", "settled");
    payment("two", "released");
    for (const [i, id] of [
      "original",
      "other",
      "retry",
      "fresh",
      "transport",
      "tuned",
      "other-policy",
      "later",
      "no-stamp",
    ].entries()) {
      const state = id === "retry" ? "failed" : "completed";
      if (id !== "transport")
        sql
          .prepare(
            "INSERT INTO ai_invocations(id,owner_email,provider,model,status,policy_version,input_sha256) VALUES (?,?,?,?,?,?,?)"
          )
          .run(
            id,
            id === "other" ? other : owner,
            "OpenRouter",
            model,
            state,
            id === "other-policy" ? "old" : "private-policy",
            id === "no-stamp" ? null : secret
          );
      add(id, id === "retry" ? "two" : "one", id === "retry" ? 0.02 : 0.01, {
        invocation: id === "transport" ? "fresh" : id,
        at: `2026-12-14T14:${id === "later" ? "49" : "00"}:0${i}.000Z`,
        failed: id === "retry",
        digest: ["fresh", "transport"].includes(id)
          ? "c".repeat(64)
          : undefined,
      });
      sql
        .prepare(
          "UPDATE ai_provider_usage SET route_json=?,prompt_tokens=1000,cache_read_tokens=? WHERE id=?"
        )
        .run(
          route(id === "tuned" ? "low" : "high"),
          id === "original"
            ? 700
            : id === "fresh"
              ? 0
              : id === "later"
                ? 1400
                : null,
          id
        );
    }
    const data = await report();
    expect(data.calls).toHaveLength(8);
    const { efficiency } = data;
    expect(efficiency.repeatInputs).toHaveLength(1);
    const group = efficiency.repeatInputs[0];
    expect(group).toMatchObject({
      requests: 4,
      invocations: 3,
      linkedReservations: 2,
      startDeltaMs: 4000,
    });
    expect(group.calls).toEqual(
      [0, 2, 3, 4].map(
        t =>
          data.calls.find(c => c.utc === `2026-12-14T14:00:0${t}.000Z`)!
            .callSha256
      )
    );
    expect(data.totals).toMatchObject({
      physicalRequests: 8,
      repeatedGenerationLinks: 1,
      reportedSubtotalUsd: 0.08,
      settledCredits: 5,
      releasedCredits: 5,
    });
    expect(efficiency.cache).toEqual([
      {
        model,
        stage: "creative",
        requests: 8,
        measured: 2,
        withReads: 1,
        inputTokens: 2000,
        readTokens: 700,
        invalid: 1,
      },
    ]);
    expect(JSON.stringify(data)).not.toContain(secret);
    expect(JSON.stringify(data)).not.toContain("private-policy");
  });

  it("never promotes absent cache telemetry or one invocation to evidence of prompt reuse", async () => {
    sql
      .prepare("UPDATE ai_invocations SET input_sha256=?")
      .run("ab".repeat(32));
    add("a", null, null);
    add("b", null, null);
    const request = { model: "google/gemini-4-neon" };
    sql.prepare("UPDATE ai_provider_usage SET route_json=?").run(
      JSON.stringify({
        v: 1,
        endpoint: "chat/completions",
        role: "creative",
        request,
      })
    );
    const result = await report();
    expect(result.efficiency.repeatInputs).toEqual([]);
    expect(result.efficiency.cache).toMatchObject([
      {
        requests: 2,
        measured: 0,
        withReads: 0,
        inputTokens: null,
        readTokens: null,
      },
    ]);
  });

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

describe("operator routing provenance", () => {
  it.each([null, "{", "null", JSON.stringify({ v: 2 }), "x".repeat(1537)])(
    "does not infer earlier, unreadable or unsupported routing from the invocation model (%#)",
    async value => {
      add("a", null, null);
      sql.prepare("UPDATE ai_provider_usage SET route_json=?").run(value);
      expect((await report()).calls[0]).toMatchObject({
        operation: "edit-planning",
        stage: "creative",
        requestedModel: "google/gemini-4-neon",
        routing: null,
        reportedUsd: null,
      });
    }
  );

  it("rechecks every exported label and does not forward arbitrary JSON from a stored row", async () => {
    payment("r", "settled");
    add("a", "r", 0.0007);
    sql.exec(`UPDATE credit_ledger SET category='private-category';
      UPDATE ai_invocations SET status='private-result',purpose='private-action',model='private-model';
      UPDATE ai_provider_usage SET state='private-state',stage='private-stage',upstream='private-name',
        started_at='2026-12-14T14:00:00.000Z-private';`);
    sql.prepare("UPDATE ai_provider_usage SET route_json=?").run(
      JSON.stringify({
        v: 1,
        endpoint: "private-path",
        role: "private-role",
        request: {
          model: "private-model",
          service_tier: "private-tier",
          prompt: "private-input",
          messages: ["private-message"],
          reasoning: { effort: "private-effort", enabled: false },
          provider: {
            only: ["google-ai-studio", "private-provider"],
            data_collection: "deny",
            allow_fallbacks: "private-flags",
            options: { private: "private-parameters" },
          },
        },
        reported: {
          model: "private-output",
          service_tier: "private-service",
          usage: { cost: 12 },
        },
        media: "private-media",
      })
    );
    const data = await report();
    expect(data.calls[0]).toMatchObject({
      reportedUsd: 0.0007,
      utc: null,
      operation: null,
      stage: null,
      requestedModel: null,
      upstream: null,
      delivery: null,
      invocationState: null,
      routing: {
        endpoint: null,
        role: null,
        request: {
          model: null,
          reasoning: { effort: null, enabled: false },
          provider: {
            data_collection: "deny",
            only: null,
            allow_fallbacks: null,
          },
        },
        reported: { model: null, service_tier: null },
      },
    });
    expect(data.receipts[0]).toMatchObject({ credits: 5, category: null });
    expect(JSON.stringify(data)).not.toContain("private");
  });
});

describe("same-snapshot AI debit coverage", () => {
  const change = (id: string, field: "created_at" | "category", v: string) =>
    sql
      .prepare("UPDATE credit_ledger SET " + field + "=? WHERE id=?")
      .run(v, id);
  it("counts net settled debits once and isolates missing, ongoing, outside and ineligible requests", async () => {
    payment("in", "settled");
    payment("no-call", "settled", owner, another);
    payment("outside", "settled");
    payment("pending", "reserved");
    payment("refunded", "released");
    payment("unapplied", "settled", owner, workspace, 0);
    payment("bad", "settled");
    payment("other-user", "settled", other);
    payment("purchase", "settled");
    payment("nondebit", "settled");
    payment("prior", "settled");
    payment("future", "settled");
    change("purchase", "category", "subscription");
    change("outside", "category", "analysis");
    change("in", "created_at", "2026-12-08T00:00:00.000Z");
    change("prior", "created_at", "2026-12-07T23:59:59.999Z");
    change("future", "created_at", now.toISOString());
    sql.exec(
      "UPDATE credit_ledger SET amount=5 WHERE id='nondebit'; UPDATE credit_ledger SET included_amount=-3 WHERE id='bad';"
    );
    add("one", "in", null);
    add("two", "in", 0.0007);
    add("outside-date", "outside", 0.3, { at: "2026-12-07T23:59:59.999Z" });
    add("late", "prior", 0.5);
    add("unrelated-user", "no-call", 0.8, { invocation: "other-invocation" });
    add("unrelated-service", "no-call", 0.4, { invocation: "legacy" });
    const reportA = await report();
    expect(reportA.totals).toMatchObject({
      physicalRequests: 3,
      settledCredits: 10,
    });
    expect(reportA.ledgerWindow).toMatchObject({
      truncated: false,
      totals: {
        settled: { count: 3, credits: 15, included: 12, topUp: 3 },
        settledWithCallInWindow: { count: 1, credits: 5 },
        settledWithCallOutsideOnly: { count: 1, credits: 5 },
        settledWithoutRecordedCall: { count: 1, credits: 5 },
        held: { count: 1, credits: 5 },
        releasedCount: 1,
        unconfirmedCount: 2,
      },
    });
    expect(reportA.ledgerWindow.unlinkedSettlements).toEqual([
      {
        receiptSha256: expect.stringMatching(/^[a-f0-9]{64}$/),
        category: "edit-plan",
        workspace: "other",
        credits: 5,
      },
    ]);
    expect(JSON.stringify(reportA)).not.toMatch(
      /no-call|PRIVATE|@|other-user|unrelated|bad-receipt|user private material/
    );
    const digest = reportA.ledgerWindow.unlinkedSettlements![0].receiptSha256;
    add("recovered", "no-call", null, { failed: true });
    const reportB = await report();
    expect(reportB.receipts.some(r => r.receiptSha256 === digest)).toBe(true);
    expect(reportB.ledgerWindow.totals?.settledWithoutRecordedCall).toEqual({
      count: 0,
      credits: 0,
    });
    expect(reportB.ledgerWindow.unlinkedSettlements).toEqual([]);
  });

  it("preserves the independent ledger when no retained calls exist", async () => {
    for (const [i, category] of [
      "video",
      "image",
      "speech",
      "audio",
      "script",
      "analysis",
      "transcription",
      "edit-plan",
      "trend-research",
    ].entries()) {
      const id = "debit-" + i;
      payment(id, "settled");
      change(id, "category", category);
    }
    const result = await report();
    expect(result.calls).toEqual([]);
    expect(result.totals).toMatchObject({
      physicalRequests: 0,
      reportedSubtotalUsd: null,
      settledCredits: 0,
    });
    expect(result.ledgerWindow.totals).toMatchObject({
      settled: { count: 9, credits: 45 },
      settledWithoutRecordedCall: { count: 9, credits: 45 },
    });
    expect(result.ledgerWindow.unlinkedSettlements).toHaveLength(9);
  });

  it("does not mistake call clipping for absent linkage and withholds totals on a clipped ledger", async () => {
    payment("oldest", "settled");
    add("clipped", "oldest", 0.123, { at: "2026-12-09T14:00:00.000Z" });
    for (let i = 0; i < 2000; i++) add("new-" + i, null, null);
    const first = await report();
    expect(first.truncated).toBe(true);
    expect(first.totals.settledCredits).toBe(0);
    expect(first.ledgerWindow.truncated).toBe(false);
    expect(first.ledgerWindow.totals?.settledWithCallInWindow).toEqual({
      count: 1,
      credits: 5,
    });
    expect(first.ledgerWindow.unlinkedSettlements).toEqual([]);
    for (let i = 0; i < 2000; i++) payment("new-" + i, "settled");
    const clipped = await report();
    expect(clipped.ledgerWindow).toMatchObject({
      truncated: true,
      totals: null,
      unlinkedSettlements: null,
    });
    expect(clipped.calls).toHaveLength(2000);
  });
});
