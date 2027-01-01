import { DatabaseSync } from "node:sqlite";
import { createHash } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { analyzerOperationKey } from "./analyzer-credit-recovery";
import { USAGE_TABLE, settleVideoUsage } from "./provider-usage";
import {
  compareEditExpense,
  costOfEditOperation,
  type MeasuredOperation,
} from "./edit-outcome-cost";

type DB = Parameters<typeof compareEditExpense>[0];
const owner = "test@example.com",
  brand = "private";
const permission = { ownerEmail: owner, brandId: brand, allowed: () => true };
const sample = (index: string): MeasuredOperation => ({
  route: "edit-plan",
  referenceId: "project",
  receiptId: "hold-" + index,
  requestId: "request-123456789-" + index,
  dispatched: 2,
});
const arm = (index: string) => ({
  operation: sample(index),
  sourceSha: "1".repeat(64),
  intentSha: "2".repeat(64),
  configurationSha: index.repeat(64),
});
const A = arm("a"),
  B = arm("b");
let sql: DatabaseSync;
const read = vi.fn((q: string) => {
  if (!q.startsWith("SELECT ")) throw Error("Read-only verifier");
  return {
    bind: (...v: string[]) => ({
      all: async () => ({ results: sql.prepare(q).all(...v), success: true }),
    }),
  };
});
const db = { prepare: read } as unknown as DB;
const insert = (op: MeasuredOperation, key: string, category: string) => {
  sql
    .prepare("INSERT INTO credit_ledger VALUES (?,?,?,?,?,'settled',-5,1)")
    .run(op.receiptId, owner, key, category, op.referenceId ?? null);
};
function exchange(
  op: MeasuredOperation,
  suffix: string,
  cost: number | null,
  role = "creative",
  state = "received"
) {
  sql
    .prepare(
      "INSERT INTO ai_provider_usage (id,invocation_id,reservation_id,stage,started_at,elapsed_ms,state,cost_usd,model_match) VALUES (?,?,?,?,?,10,?,?,1)"
    )
    .run(
      op.receiptId + suffix,
      "call-" + op.requestId,
      op.receiptId,
      role,
      "2026-10-12",
      state,
      cost
    );
}
beforeEach(() => {
  read.mockClear();
  sql = new DatabaseSync(":memory:");
  sql.exec(
    USAGE_TABLE +
      "; CREATE TABLE credit_ledger (id PRIMARY KEY,owner_email,operation_key,category,reference_id,status,amount,applied);" +
      "CREATE TABLE ai_invocations(id PRIMARY KEY,owner_email,status);" +
      "CREATE TABLE generation_jobs(id PRIMARY KEY,owner_email,brand_id)"
  );
  for (const test of [A, B]) {
    const op = test.operation;
    insert(
      op,
      analyzerOperationKey(owner, brand, op.requestId, "edit-plan"),
      "edit-plan"
    );
    sql
      .prepare("INSERT INTO ai_invocations VALUES (?,?,'completed')")
      .run("call-" + op.requestId, owner);
    exchange(op, "primary", test === A ? 0.003 : 0.005);
    exchange(op, "second", 0.001, "repair");
  }
});
afterEach(() => sql.close());
describe("private operator cost comparisons", () => {
  it("counts two exchanges and one hold once across repeats", async () => {
    const result = await compareEditExpense(db, permission, A, B);
    expect(result).toMatchObject({
      left: {
        settledCredits: 5,
        knownSubtotalUsd: 0.004,
        completeUsd: 0.004,
        exchanges: 2,
        invocations: 1,
        repairs: 1,
        totalRequestMs: 20,
      },
      right: { settledCredits: 5, completeUsd: 0.006 },
      deltaUsd: 0.002,
    });
    expect(await compareEditExpense(db, permission, A, B)).toEqual(result);
    expect(JSON.stringify(result)).not.toMatch(
      /example|hold-|private|request-|project|call-/
    );
    expect(
      sql.prepare("SELECT COUNT(*) n FROM ai_provider_usage").get()?.n
    ).toBe(4);
  });
  it("does not read without permission or compare across inputs, intent, route, duplicate request or duplicate arm", async () => {
    for (const next of [
      { ...B, intentSha: "4".repeat(64) },
      { ...B, sourceSha: "different" },
      { ...B, configurationSha: A.configurationSha },
      { ...B, operation: { ...B.operation, route: "analysis" as const } },
      { ...B, operation: { ...B.operation, requestId: A.operation.requestId } },
      { ...B, operation: { ...B.operation, receiptId: A.operation.receiptId } },
    ])
      expect(await compareEditExpense(db, permission, A, next)).toBeUndefined();
    expect(
      await compareEditExpense(
        db,
        { ...permission, allowed: () => false },
        A,
        B
      )
    ).toBeUndefined();
    expect(read).not.toHaveBeenCalled();
    const allow = vi.fn().mockReturnValueOnce(true).mockReturnValue(false);
    expect(
      await costOfEditOperation(
        db,
        { ...permission, allowed: allow },
        A.operation
      )
    ).toBeUndefined();
  });
  it("rejects account, brand, project and receipt mismatches", async () => {
    for (const override of [
      { brandId: "other" },
      { ownerEmail: "other@example.com" },
    ])
      expect(
        await costOfEditOperation(
          db,
          { ...permission, ...override },
          A.operation
        )
      ).toBeUndefined();
    for (const override of [
      { referenceId: "other" },
      { receiptId: B.operation.receiptId },
      { requestId: B.operation.requestId },
    ])
      expect(
        await costOfEditOperation(db, permission, {
          ...A.operation,
          ...override,
        })
      ).toBeUndefined();
    sql.exec("UPDATE ai_invocations SET owner_email='other@example.com'");
    expect(await compareEditExpense(db, permission, A, B)).toBeUndefined();
  });
  it("keeps a zero-priced call, a partially priced set, a missing call and a reversed charge distinct", async () => {
    sql.exec("UPDATE ai_provider_usage SET cost_usd=0");
    expect((await compareEditExpense(db, permission, A, B))?.deltaUsd).toBe(0);
    sql.exec("UPDATE ai_provider_usage SET cost_usd=NULL WHERE stage='repair'");
    expect(await compareEditExpense(db, permission, A, B)).toMatchObject({
      left: { exchanges: 2, priced: 1, knownSubtotalUsd: 0, completeUsd: null },
      deltaUsd: null,
    });
    sql.exec("DELETE FROM ai_provider_usage WHERE reservation_id='hold-a'");
    expect(
      await costOfEditOperation(db, permission, A.operation)
    ).toMatchObject({
      settledCredits: 5,
      knownSubtotalUsd: null,
      exchanges: 0,
      completeUsd: null,
    });
    sql.exec(
      "UPDATE credit_ledger SET status='released';UPDATE ai_provider_usage SET cost_usd=.01,state='failed'"
    );
    expect(
      await costOfEditOperation(db, permission, B.operation)
    ).toMatchObject({
      settledCredits: 0,
      releasedCredits: 5,
      failed: 2,
      completeUsd: 0.02,
    });
    expect(
      (await compareEditExpense(db, permission, A, B))?.deltaUsd
    ).toBeNull();
  });
  it("holds the comparison without independent counts, confirmed routes and terminal statuses", async () => {
    for (const dispatched of [undefined, 1, 3]) {
      const result = await compareEditExpense(db, permission, A, {
        ...B,
        operation: { ...B.operation, dispatched },
      });
      expect(result?.right).toMatchObject({
        knownSubtotalUsd: 0.006,
        completeUsd: null,
      });
      expect(result?.deltaUsd).toBeNull();
    }
    sql.exec("UPDATE ai_provider_usage SET model_match=NULL");
    expect(
      (await compareEditExpense(db, permission, A, B))?.deltaUsd
    ).toBeNull();
    sql.exec(
      "UPDATE ai_provider_usage SET model_match=1;UPDATE credit_ledger SET status='reserved'"
    );
    expect(
      (await compareEditExpense(db, permission, A, B))?.right
    ).toMatchObject({
      settledCredits: 0,
      heldCredits: 5,
      completeUsd: null,
    });
  });
  it("binds paid and editor-chat claims to their exact owner and brand", async () => {
    sql.exec("DELETE FROM credit_ledger");
    for (const [route, category] of [
      ["editor-chat", "edit-plan"],
      ["image", "image"],
      ["image-edit", "image"],
      ["speech", "speech"],
      ["script", "script"],
      ["publication-copy", "script"],
      ["analysis", "analysis"],
    ] as const) {
      const op = { ...A.operation, route };
      const hex = createHash("sha256")
        .update(owner + "::brand:" + brand + ":" + op.requestId)
        .digest("hex");
      const key =
        route === "analysis"
          ? analyzerOperationKey(owner, brand, op.requestId)
          : route === "editor-chat"
            ? "editor-chat:" + hex
            : "paid-media:" + route + ":" + hex;
      insert(op, key, category);
      expect(await costOfEditOperation(db, permission, op)).toMatchObject({
        completeUsd: 0.004,
      });
      expect(
        await costOfEditOperation(db, { ...permission, brandId: "other" }, op)
      ).toBeUndefined();
      sql.exec("DELETE FROM credit_ledger");
    }
  });
  it("holds the video estimate until an owned job and its terminal bill arrive", async () => {
    const op = {
      ...A.operation,
      route: "video" as const,
      referenceId: A.operation.requestId,
      dispatched: 1,
    };
    sql.exec("DELETE FROM credit_ledger;DELETE FROM ai_provider_usage");
    insert(op, "video:" + op.requestId, "video");
    exchange(op, "job", 0, "video");
    expect(await costOfEditOperation(db, permission, op)).toBeUndefined();
    sql
      .prepare("INSERT INTO generation_jobs VALUES (?,?,?)")
      .run(op.requestId, owner, brand);
    expect(await costOfEditOperation(db, permission, op)).toMatchObject({
      knownSubtotalUsd: null,
      completeUsd: null,
    });
    expect(
      await costOfEditOperation(db, { ...permission, brandId: "wrong" }, op)
    ).toBeUndefined();
    const settlement = {
      prepare: (q: string) => ({
        bind: (...args: string[]) => ({
          run: () => sql.prepare(q).run(...args),
        }),
      }),
    } as unknown as DB;
    for (const cost of [0.4, 0.9])
      await settleVideoUsage(settlement, "call-" + op.requestId, {
        usage: { cost },
      });
    expect(await costOfEditOperation(db, permission, op)).toMatchObject({
      completeUsd: 0.4,
      exchanges: 1,
    });
  });
});
