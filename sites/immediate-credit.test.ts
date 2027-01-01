import { DatabaseSync } from "node:sqlite";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import {
  initializeBillingSchema,
  reserveCredits,
  releaseCreditReservation,
  settleMeasuredCreditReservation,
  type BillingEnvironment,
} from "./billing";
import {
  commitImmediateText,
  expiredTextReply,
  immediateTextDeadline,
  reconcileImmediateText,
} from "./immediate-credit";

class Statement {
  args: (string | number | null)[] = [];
  constructor(readonly sql: string) {}
  bind(...args: (string | number | null)[]) {
    this.args = args;
    return this;
  }
  execute() {
    return {
      success: true,
      meta: { changes: Number(db.prepare(this.sql).run(...this.args).changes) },
    };
  }
  async run() {
    return this.execute();
  }
  async first<T>() {
    return db.prepare(this.sql).get(...this.args) as T | undefined;
  }
  async all<T>() {
    return {
      success: true,
      results: db.prepare(this.sql).all(...this.args) as T[],
    };
  }
}
const owner = "review@example.test",
  actor = { email: owner, name: "Controlled" };
let db: DatabaseSync, env: BillingEnvironment, trace: Statement[];
const timestamp = Date.parse("2026-03-19T13:02:00Z");
const balance = () =>
  db
    .prepare(
      "SELECT included_balance included,topup_balance topup FROM credit_accounts WHERE owner_email=?"
    )
    .get(owner);
const status = (id: string) =>
  db.prepare("SELECT status FROM credit_ledger WHERE id=?").get(id)?.status;
const stamp = "a".repeat(64);
beforeEach(async () => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(timestamp);
  db = new DatabaseSync(":memory:");
  trace = [];
  env = {
    AI_CREDIT_ACCESS_EMAIL: owner,
    DB: {
      prepare: (sql: string) => new Statement(sql),
      async batch(statements: Statement[]) {
        trace.push(...statements);
        db.exec("BEGIN");
        try {
          const result = statements.map(s => s.execute());
          db.exec("COMMIT");
          return result;
        } catch (e) {
          db.exec("ROLLBACK");
          throw e;
        }
      },
    } as unknown as BillingEnvironment["DB"],
  };
  await initializeBillingSchema(env);
  db.exec(
    "CREATE TABLE ai_invocations(id TEXT PRIMARY KEY,owner_email TEXT,status TEXT,purpose TEXT,error_code TEXT,completed_at TEXT)"
  );
  db.prepare("INSERT INTO credit_accounts VALUES (?,10,1000,?,?)").run(
    owner,
    "now",
    "now"
  );
});
afterEach(() => {
  db.close();
  vi.useRealTimers();
});

async function submit(
  cost = 3,
  deadline = timestamp - 31_000,
  key = "paid-media:script:" + crypto.randomUUID(),
  category = "script"
) {
  const reservation = await reserveCredits(env, actor, {
    cost,
    category,
    operationKey: key,
    description: "Local test",
    metadata: {
      workspaceSha256: stamp,
      ...(deadline ? { immediateTextDeadlineV1: deadline } : {}),
    },
  });
  if (!reservation) throw new Error("Missing test hold");
  return reservation;
}
function cycle(key: string, amount: number) {
  db.prepare(
    "INSERT INTO credit_ledger (id,owner_email,amount,included_amount,topup_amount,category,status,operation_key,description,metadata_json,applied,created_at,settled_at) VALUES (?,?,?,?,0,'subscription','settled',?,'Test account change','{}',1,'now','now')"
  ).run(crypto.randomUUID(), owner, amount, amount, key + crypto.randomUUID());
  db.prepare(
    "UPDATE credit_accounts SET included_balance=included_balance+? WHERE owner_email=?"
  ).run(amount, owner);
}
it("bounds a sweep, supports an exact retry behind a backlog, and ignores old/foreign or malformed records", async () => {
  const holds = [];
  for (let i = 0; i < 42; i++)
    holds.push(await submit(1, timestamp - 35_000 + i));
  const old = await submit(5, 0);
  const oldInvocation = crypto.randomUUID();
  db.prepare(
    "INSERT INTO ai_invocations VALUES (?,?,'in_progress','script-generation',NULL,NULL)"
  ).run(oldInvocation, owner);
  const malformed = await submit(1);
  db.prepare("UPDATE credit_ledger SET metadata_json='{' WHERE id=?").run(
    malformed.id
  );
  const wrong = await submit(
    1,
    timestamp - 39_000,
    "video:" + crypto.randomUUID(),
    "video"
  );
  const mismatch = await submit(1);
  db.prepare("UPDATE credit_ledger SET included_amount=-3 WHERE id=?").run(
    mismatch.id
  );
  const foreign = await submit(1);
  db.prepare(
    "UPDATE credit_ledger SET owner_email='other@example.test' WHERE id=?"
  ).run(foreign.id);
  const inactive = await submit(1);
  db.prepare("UPDATE credit_ledger SET applied=0 WHERE id=?").run(inactive.id);
  const released = () => holds.filter(h => status(h.id) === "released").length;
  const exact = holds.at(-1)!;
  expect(
    await expiredTextReply(env.DB, "another@example.test", exact.operationKey)
  ).toBeUndefined();
  expect(released()).toBe(0);
  await reconcileImmediateText(env.DB, owner);
  expect(released()).toBe(16);
  expect(status(exact.id)).toBe("reserved");
  const terminal = await expiredTextReply(env.DB, owner, exact.operationKey);
  expect(terminal?.id).toBe(exact.id);
  expect(await terminal?.response.json()).toMatchObject({
    previousRequestFailed: true,
  });
  expect(released()).toBe(17);
  for (let i = 0; i < 4; i++) await reconcileImmediateText(env.DB, owner);
  expect(released()).toBe(42);
  for (const untouched of [old, malformed, wrong, mismatch, foreign, inactive])
    expect(status(untouched.id)).toBe("reserved");
  expect(
    db
      .prepare("SELECT status FROM ai_invocations WHERE id=?")
      .get(oldInvocation)?.status
  ).toBe("in_progress");
  const sweep = trace.find(
    q =>
      q.sql.includes("WITH eligible AS") &&
      q.sql.includes("SUM(restore_included)") &&
      q.args.length === 4
  )!;
  const plan = JSON.stringify(
    db.prepare("EXPLAIN QUERY PLAN " + sweep.sql).all(...sweep.args)
  );
  expect(plan).toContain("credit_ledger_text_expiry");
  expect(plan).toContain("credit_ledger_allowance_reset");
});
it("requires the stamped deadline plus the terminal grace period and rolls back a failed batch", async () => {
  const key = "editor-chat:" + crypto.randomUUID(),
    hold = await submit(2, timestamp, key, "edit-plan");
  const invocation = crypto.randomUUID();
  db.prepare(
    "INSERT INTO ai_invocations VALUES (?,?,'in_progress','edit-planning',NULL,NULL)"
  ).run(invocation, owner);
  db.prepare(
    "UPDATE credit_ledger SET metadata_json=json_set(metadata_json,'$.analysisInvocationId',?) WHERE id=?"
  ).run(invocation, hold.id);
  vi.setSystemTime(timestamp + 29_999);
  expect(await expiredTextReply(env.DB, owner, key)).toBeUndefined();
  expect(status(hold.id)).toBe("reserved");
  db.exec(
    "CREATE TRIGGER stop_release BEFORE UPDATE ON credit_ledger WHEN NEW.status='released' BEGIN SELECT RAISE(ABORT,'Interrupt'); END"
  );
  vi.setSystemTime(timestamp + 30_000);
  await expect(reconcileImmediateText(env.DB, owner)).rejects.toThrow(
    "Interrupt"
  );
  expect(balance()).toEqual({ included: 8, topup: 1000 });
  expect(db.prepare("SELECT status FROM ai_invocations").get()?.status).toBe(
    "in_progress"
  );
  db.exec("DROP TRIGGER stop_release");
  await reconcileImmediateText(env.DB, owner);
  await reconcileImmediateText(env.DB, owner);
  expect(status(hold.id)).toBe("released");
  expect(balance()).toEqual({ included: 10, topup: 1000 });
  expect(
    db.prepare("SELECT status,error_code FROM ai_invocations").get()
  ).toEqual({ status: "failed", error_code: "text_request_expired" });
  expect(immediateTextDeadline("video", "video:" + key)).toBeUndefined();
  expect(
    immediateTextDeadline("audio", "paid-media:audio:" + key)
  ).toBeUndefined();
  expect(
    immediateTextDeadline("edit-plan", "edit-plan:" + key)
  ).toBeUndefined();
});
it.each(["annual-credit:", "stripe-plan-credits:", "subscription-ended:"])(
  "does not revive a closed included bucket after %s",
  async prefix => {
    cycle("annual-credit:", 0);
    const hold = await submit(15);
    const target = prefix === "subscription-ended:" ? 0 : 1000;
    cycle(prefix, target);
    await reconcileImmediateText(env.DB, owner);
    expect(status(hold.id)).toBe("released");
    expect(balance()).toEqual({ included: target, topup: 1000 });
    await releaseCreditReservation(env, hold);
    expect(balance()).toEqual({ included: target, topup: 1000 });
  }
);
it("an added prorated upgrade leaves the old allowance open", async () => {
  cycle("stripe-plan-credits:", 0);
  const hold = await submit(15);
  cycle("stripe-plan-upgrade:", 250);
  await reconcileImmediateText(env.DB, owner);
  expect(status(hold.id)).toBe("released");
  expect(balance()).toEqual({ included: 260, topup: 1000 });
});
it("restores topups only after the included period closes even on partial measured settlement", async () => {
  const effect = await submit(
    150,
    0,
    "paid-media:audio:" + crypto.randomUUID(),
    "audio"
  );
  cycle("annual-credit:", 1000);
  await settleMeasuredCreditReservation(env, effect, 5);
  expect(balance()).toEqual({ included: 1000, topup: 1000 });
  expect(status(effect.id)).toBe("settled");
  const video = await submit(12, 0, "video:" + crypto.randomUUID(), "video");
  cycle("subscription-ended:", -988);
  await releaseCreditReservation(env, video);
  expect(balance()).toEqual({ included: 0, topup: 1000 });
});
it("commits a saved response with exactly one settlement and rolls back both on a journal fault", async () => {
  db.exec(
    "CREATE TABLE paid_media_requests(owner_key TEXT,request_id TEXT,route TEXT,fingerprint TEXT,status TEXT,body TEXT,http_status INTEGER,updated_at TEXT)"
  );
  const hold = await submit(3, timestamp + 10_000);
  const journal = {
    ownerKey: owner,
    requestId: crypto.randomUUID(),
    route: "script" as const,
    fingerprint: "abc",
  };
  db.prepare(
    "INSERT INTO paid_media_requests VALUES (?,?,'script','abc','running',NULL,NULL,NULL)"
  ).run(owner, journal.requestId);
  const commit = (record = journal) =>
    commitImmediateText(
      env.DB,
      owner,
      hold,
      Response.json({ ok: true }),
      record
    );
  await expect(
    commit({ ...journal, fingerprint: "other" })
  ).rejects.toMatchObject({ status: 409 });
  expect(status(hold.id)).toBe("reserved");
  db.exec(
    "CREATE TRIGGER stop_write BEFORE UPDATE ON paid_media_requests BEGIN SELECT RAISE(ABORT,'Interrupt'); END"
  );
  await expect(commit()).rejects.toThrow("Interrupt");
  expect(status(hold.id)).toBe("reserved");
  expect(
    db.prepare("SELECT body FROM paid_media_requests").get()?.body
  ).toBeNull();
  db.exec("DROP TRIGGER stop_write");
  expect((await commit()).status).toBe(200);
  expect(status(hold.id)).toBe("settled");
  expect(db.prepare("SELECT body FROM paid_media_requests").get()?.body).toBe(
    '{"ok":true}'
  );
  vi.setSystemTime(timestamp + 120 * 86_400_000);
  await reconcileImmediateText(env.DB, owner);
  expect(
    await expiredTextReply(env.DB, owner, hold.operationKey)
  ).toBeUndefined();
  expect(balance()).toEqual({ included: 7, topup: 1000 });
});
