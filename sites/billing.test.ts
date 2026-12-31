import { DatabaseSync } from "node:sqlite";
import { createHmac } from "node:crypto";
import {
  beforeAll,
  beforeEach,
  afterAll,
  afterEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";
import {
  handleStripeWebhook,
  grantOperatorCredits,
  initializeBillingSchema,
  billingSummary,
  handleBillingApi,
  stripeReadiness,
  reserveCredits,
  releaseCreditReservation,
  settleMeasuredCreditReservation,
  settleCreditReservation,
  type BillingEnvironment,
} from "./billing";
import { LEGAL_TERMS_VERSION } from "../contracts/legal";

const sqlite = new DatabaseSync(":memory:");
class Statement {
  values: (string | number | null)[] = [];
  constructor(private sql: string) {}
  bind(...values: unknown[]) {
    this.values = values as (string | number | null)[];
    return this;
  }
  async first<T>() {
    return (sqlite.prepare(this.sql).get(...this.values) || null) as T | null;
  }
  async all<T>() {
    return {
      results: sqlite.prepare(this.sql).all(...this.values) as T[],
      success: true,
    };
  }
  async run() {
    const result = sqlite.prepare(this.sql).run(...this.values);
    return { success: true, meta: { changes: Number(result.changes) } };
  }
}
const env: BillingEnvironment = {
  DB: {
    prepare: sql => new Statement(sql),
    async batch(statements) {
      sqlite.exec("BEGIN");
      try {
        const result = [];
        for (const statement of statements) result.push(await statement.run());
        sqlite.exec("COMMIT");
        return result;
      } catch (error) {
        sqlite.exec("ROLLBACK");
        throw error;
      }
    },
  },
  STRIPE_WEBHOOK_SECRET: "whsec_test_only",
  STRIPE_PRICE_IDS_JSON: JSON.stringify({
    version: 5,
    plans: {
      creator: { monthly: "price_creator", annual: "price_annual" },
      pro: { monthly: "price_pro", annual: "price_proannual" },
    },
  }),
};
const owner = "owner@example.com";
const start = new Date();
start.setUTCDate(1);
start.setUTCHours(0, 0, 0, 0);
const end = new Date(start);
end.setUTCMonth(end.getUTCMonth() + 1);
async function webhook(
  id: string,
  type: string,
  object: Record<string, unknown>
) {
  const body = JSON.stringify({ id, type, data: { object } });
  const timestamp = Math.floor(Date.now() / 1000);
  const signature = createHmac("sha256", env.STRIPE_WEBHOOK_SECRET!)
    .update(`${timestamp}.${body}`)
    .digest("hex");
  return handleStripeWebhook(
    new Request("https://example.com/api/billing/stripe-webhook", {
      method: "POST",
      headers: { "stripe-signature": `t=${timestamp},v1=${signature}` },
      body,
    }),
    env
  );
}
function account() {
  return sqlite
    .prepare("SELECT * FROM billing_accounts WHERE owner_email = ?")
    .get(owner)!;
}
function credits() {
  return sqlite
    .prepare("SELECT * FROM credit_accounts WHERE owner_email = ?")
    .get(owner)!;
}
beforeAll(async () => {
  await initializeBillingSchema(env);
  sqlite.exec(
    "CREATE TABLE IF NOT EXISTS trend_research_runs (id TEXT PRIMARY KEY, owner_email TEXT, credit_cost INTEGER, created_at TEXT)"
  );
});
beforeEach(() => {
  sqlite.exec("DELETE FROM trend_research_runs");
  sqlite.exec(
    "DELETE FROM billing_accounts; DELETE FROM credit_accounts; DELETE FROM credit_ledger; DELETE FROM stripe_events; DELETE FROM billing_payment_adjustments; DELETE FROM billing_checkouts;"
  );
  sqlite
    .prepare(
      `INSERT INTO billing_accounts (owner_email,stripe_customer_id,stripe_subscription_id,plan_id,billing_cycle,status,current_period_start,current_period_end,next_credit_renewal_at,cancel_at_period_end,created_at,updated_at) VALUES (?, 'cus_owner','sub_owner','creator','monthly','active',?,?,?,1,?,?)`
    )
    .run(
      owner,
      start.toISOString(),
      end.toISOString(),
      end.toISOString(),
      start.toISOString(),
      start.toISOString()
    );
  sqlite
    .prepare("INSERT INTO credit_accounts VALUES (?, 700, 0, ?, ?)")
    .run(owner, start.toISOString(), start.toISOString());
});
afterAll(() => sqlite.close());
afterEach(() => vi.unstubAllGlobals());

it("does not migrate a successful modern trend charge twice, including a zero-history account", async () => {
  const user = { email: owner, name: "Owner" };
  const reservation = await reserveCredits(env, user, {
    cost: 8,
    operationKey: "trend:first",
    category: "trend-research",
    description: "Custom research",
  });
  expect(reservation).not.toBeNull();
  const createdAt = sqlite
    .prepare(
      "SELECT created_at FROM credit_ledger WHERE operation_key = 'trend:first'"
    )
    .get()!.created_at;
  sqlite
    .prepare("INSERT INTO trend_research_runs VALUES ('modern', ?, 8, ?)")
    .run(owner, createdAt);
  await settleCreditReservation(env, reservation!);
  expect((await billingSummary(env, user)).availableCredits).toBe(692);
  expect((await billingSummary(env, user)).availableCredits).toBe(692);
  expect(
    sqlite
      .prepare("SELECT amount FROM credit_ledger WHERE operation_key=?")
      .get(`legacy-trend-spend:${owner}`)
  ).toBeUndefined();
});

it("migrates only pre-ledger trend history and corrects an existing duplicate debit once in its original buckets", async () => {
  const now = new Date().toISOString();
  sqlite
    .prepare(
      "INSERT INTO trend_research_runs VALUES ('legacy', ?, 10, '2020-01-01T00:00:00.000Z'), ('modern', ?, 8, ?)"
    )
    .run(owner, owner, now);
  sqlite
    .prepare(
      `INSERT INTO credit_ledger (id, owner_email, amount, included_amount, topup_amount, category, status, operation_key, description, metadata_json, applied, created_at, settled_at)
    VALUES ('modern-charge', ?, -8, -8, 0, 'trend-research', 'settled', 'trend:modern', 'Research', '{}', 1, ?, ?),
    ('incorrect-migration', ?, -18, -10, -8, 'migration', 'settled', ?, 'Previous research', '{}', 1, ?, ?)`
    )
    .run(owner, now, now, owner, `legacy-trend-spend:${owner}`, now, now);
  sqlite
    .prepare(
      "UPDATE credit_accounts SET included_balance=682, topup_balance=12 WHERE owner_email=?"
    )
    .run(owner);
  const user = { email: owner, name: "Owner" };
  expect((await billingSummary(env, user)).availableCredits).toBe(702);
  expect(credits().included_balance).toBe(682);
  expect(credits().topup_balance).toBe(20);
  expect((await billingSummary(env, user)).availableCredits).toBe(702);
  expect(
    sqlite
      .prepare("SELECT COUNT(*) AS n FROM credit_ledger WHERE operation_key=?")
      .get(`legacy-trend-repair-v2:${owner}`)!.n
  ).toBe(1);
});

it("uses the owner's first modern reservation as cutover even when that request was released", async () => {
  const cutover = "2026-10-15T12:00:00.000Z";
  sqlite
    .prepare(
      `INSERT INTO credit_ledger
    (id,owner_email,amount,included_amount,topup_amount,category,status,operation_key,description,metadata_json,applied,created_at,settled_at)
    VALUES ('released-first',?,-8,-8,0,'trend-research','released','trend:released-first','Failed research','{}',1,?,?),
      ('other-owner','other@example.com',-8,-8,0,'trend-research','settled','trend:other-owner','Other account','{}',1,'2019-01-01T00:00:00.000Z','2019-01-01T00:00:00.000Z')`
    )
    .run(owner, cutover, cutover);
  sqlite
    .prepare(
      `INSERT INTO credit_ledger
    (id,owner_email,amount,included_amount,topup_amount,category,status,operation_key,description,metadata_json,applied,created_at,settled_at)
    VALUES ('modern-same',?,-8,-8,0,'trend-research','settled','trend:modern-same','Research','{}',1,?,?),
      ('modern-later',?,-8,-8,0,'trend-research','settled','trend:modern-later','Research','{}',1,'2026-10-15T12:00:01.000Z','2026-10-15T12:00:01.000Z')`
    )
    .run(owner, cutover, cutover, owner);
  sqlite
    .prepare(
      "UPDATE credit_accounts SET included_balance=684 WHERE owner_email=?"
    )
    .run(owner);
  sqlite
    .prepare(
      `INSERT INTO trend_research_runs VALUES
    ('legacy',?,10,'2020-01-01T00:00:00.000Z'),
    ('same-millisecond',?,8,?),
    ('later-modern',?,8,'2026-10-15T12:00:01.000Z'),
    ('other-history','other@example.com',300,'2018-01-01T00:00:00.000Z')`
    )
    .run(owner, owner, cutover, owner);
  const user = { email: owner, name: "Owner" };
  expect((await billingSummary(env, user)).availableCredits).toBe(674);
  expect((await billingSummary(env, user)).availableCredits).toBe(674);
  expect(
    sqlite
      .prepare("SELECT amount FROM credit_ledger WHERE operation_key=?")
      .get(`legacy-trend-spend:${owner}`)!.amount
  ).toBe(-10);
  expect(
    sqlite
      .prepare("SELECT COUNT(*) AS n FROM credit_ledger WHERE operation_key=?")
      .get(`legacy-trend-repair-v2:${owner}`)!.n
  ).toBe(0);
});

it("restores duplicate excess spanning both original buckets without refunding valid legacy spend", async () => {
  const cutover = "2026-10-15T12:00:00.000Z";
  sqlite
    .prepare(
      `INSERT INTO trend_research_runs VALUES ('legacy',?,20,'2020-01-01T00:00:00.000Z'),('modern',?,10,?)`
    )
    .run(owner, owner, cutover);
  sqlite
    .prepare(
      `INSERT INTO credit_ledger
    (id,owner_email,amount,included_amount,topup_amount,category,status,operation_key,description,metadata_json,applied,created_at,settled_at)
    VALUES ('modern',?,-10,-10,0,'trend-research','settled','trend:mixed-buckets','Research','{}',1,?,?),
      ('incorrect',?,-30,-25,-5,'migration','settled',?,'Previous research','{}',1,?,?)`
    )
    .run(
      owner,
      cutover,
      cutover,
      owner,
      `legacy-trend-spend:${owner}`,
      cutover,
      cutover
    );
  sqlite
    .prepare(
      "UPDATE credit_accounts SET included_balance=65,topup_balance=15 WHERE owner_email=?"
    )
    .run(owner);
  const user = { email: owner, name: "Owner" };
  expect((await billingSummary(env, user)).availableCredits).toBe(90);
  expect(credits()).toMatchObject({ included_balance: 70, topup_balance: 20 });
  expect((await billingSummary(env, user)).availableCredits).toBe(90);
  expect(
    sqlite
      .prepare(
        "SELECT amount,included_amount,topup_amount FROM credit_ledger WHERE operation_key=?"
      )
      .get(`legacy-trend-repair-v2:${owner}`)
  ).toMatchObject({ amount: 10, included_amount: 5, topup_amount: 5 });
});

it.each([
  [-10, 20, 0, -5],
  [20, -10, -5, 0],
])("preserves a negative bucket when migrating legacy spend from %i included and %i topup", async (included, topup, includedDebit, topupDebit) => {
  sqlite
    .prepare(
      "INSERT INTO trend_research_runs VALUES ('legacy',?,5,'2020-01-01T00:00:00.000Z')"
    )
    .run(owner);
  sqlite
    .prepare(
      "UPDATE credit_accounts SET included_balance=?,topup_balance=? WHERE owner_email=?"
    )
    .run(included, topup, owner);
  expect(
    (await billingSummary(env, { email: owner, name: "Owner" }))
      .availableCredits
  ).toBe(5);
  expect(credits()).toMatchObject({
    included_balance: included + includedDebit,
    topup_balance: topup + topupDebit,
  });
  expect(
    sqlite
      .prepare(
        "SELECT amount,included_amount,topup_amount FROM credit_ledger WHERE operation_key=?"
      )
      .get(`legacy-trend-spend:${owner}`)
  ).toMatchObject({ amount: -5, included_amount: includedDebit, topup_amount: topupDebit });
});

it("enables only the approved account without inventing a subscription or free credits", async () => {
  sqlite
    .prepare(
      "UPDATE billing_accounts SET status = 'inactive' WHERE owner_email = ?"
    )
    .run(owner);
  const runtime = { ...env, AI_CREDIT_ACCESS_EMAIL: owner };
  const summary = await billingSummary(runtime, {
    email: owner,
    name: "Owner",
  });
  expect(summary.canUseCredits).toBe(true);
  expect(summary.creditAccess).toBe("operator");
  expect(summary.plan?.status).toBe("inactive");
  expect(summary.availableCredits).toBe(700);
  expect(summary.topUps.every(p => !p.available)).toBe(true);
  expect(
    (await billingSummary(env, { email: owner, name: "Owner" })).canUseCredits
  ).toBe(false);
  expect(
    (
      await billingSummary(runtime, {
        email: "other@example.com",
        name: "Other",
      })
    ).canUseCredits
  ).toBe(false);
  const input = {
    cost: 15,
    operationKey: "operator-paid-analysis",
    category: "analysis",
    description: "Analysis",
  };
  const reserved = await reserveCredits(
    runtime,
    { email: owner, name: "Owner" },
    input
  );
  expect(reserved).not.toBeNull();
  expect(credits().included_balance).toBe(685);
  await reserveCredits(runtime, { email: owner, name: "Owner" }, input);
  expect(credits().included_balance).toBe(685);
  expect(
    await reserveCredits(
      runtime,
      { email: owner, name: "Owner" },
      { ...input, operationKey: "over-budget", cost: 1000 }
    )
  ).toBeNull();
  await releaseCreditReservation(runtime, reserved!);
  expect(credits().included_balance).toBe(700);
  expect(account().status).toBe("inactive");
});

it.each([
  [5, 35, 200],
  [60, 0, 180],
  [150, 0, 90],
])(
  "settles %i measured credits and refunds the original included/topup buckets exactly once",
  async (actual, included, topup) => {
    sqlite
      .prepare(
        "UPDATE credit_accounts SET included_balance=40, topup_balance=200 WHERE owner_email=?"
      )
      .run(owner);
    const reservation = await reserveCredits(
      env,
      { email: owner, name: "Owner" },
      {
        cost: 150,
        operationKey: "measured-audio",
        category: "audio",
        description: "SFX",
        metadata: { model: "seed" },
      }
    );
    expect(reservation).not.toBeNull();
    expect(credits().included_balance).toBe(0);
    expect(credits().topup_balance).toBe(90);
    await settleMeasuredCreditReservation(env, reservation!, actual);
    await settleMeasuredCreditReservation(env, reservation!, actual);
    await releaseCreditReservation(env, reservation!);
    expect(credits().included_balance).toBe(included);
    expect(credits().topup_balance).toBe(topup);
    const ledger = sqlite
      .prepare("SELECT * FROM credit_ledger WHERE id=?")
      .get(reservation!.id)!;
    expect(ledger.amount).toBe(-actual);
    expect(ledger.status).toBe("settled");
    expect(JSON.parse(String(ledger.metadata_json))).toMatchObject({
      model: "seed",
      reservedCredits: 150,
      measuredCredits: actual,
    });
  }
);
it("refuses invalid measured charges before changing either credit bucket", async () => {
  const reservation = await reserveCredits(
    env,
    { email: owner, name: "Owner" },
    {
      cost: 150,
      operationKey: "invalid-measured",
      category: "audio",
      description: "SFX",
    }
  );
  for (const actual of [0, -1, 151, 1.5, NaN, Infinity]) {
    await expect(
      settleMeasuredCreditReservation(env, reservation!, actual)
    ).rejects.toThrow("accepted reservation");
    expect(credits().included_balance).toBe(550);
  }
  await releaseCreditReservation(env, reservation!);
  await expect(
    settleMeasuredCreditReservation(env, reservation!, 5)
  ).rejects.toThrow("finalized");
  expect(credits().included_balance).toBe(700);
});

it("grants exactly 1,000 operator credits once per request without changing the plan", async () => {
  await grantOperatorCredits(env, owner, "editor-grant-test");
  await grantOperatorCredits(env, owner, "editor-grant-test");
  expect(credits().topup_balance).toBe(1000);
  expect(credits().included_balance).toBe(700);
  expect(account().plan_id).toBe("creator");
  expect(
    sqlite
      .prepare(
        "SELECT COUNT(*) AS count FROM credit_ledger WHERE category = 'adjustment'"
      )
      .get()!.count
  ).toBe(1);
});
it("does not create a new account from an operator grant typo", async () => {
  await expect(
    grantOperatorCredits(env, "missing@example.com", "editor-grant-test")
  ).rejects.toThrow("Credit account not found");
});

it("exposes one manual refill only to the configured credit operator", async () => {
  const runtime = {
    ...env,
    AI_CREDIT_ACCESS_EMAIL: owner,
  };
  const route = new URL("https://example.com/api/billing/owner-refill");
  const user = { email: owner, name: "Owner" };
  const claim = (method = "POST") =>
    new Request(route, {
      method,
      headers: { "Content-Type": "application/json" },
      ...(method === "POST"
        ? {
            body: JSON.stringify({ email: "other@example.com", credits: 5000 }),
          }
        : {}),
    });

  expect((await billingSummary(runtime, user)).ownerRefillAvailable).toBe(true);
  expect(
    (
      await handleBillingApi(
        claim(),
        runtime,
        { ...user, email: "other@example.com" },
        route
      )
    ).status
  ).toBe(404);
  expect(
    (
      await handleBillingApi(
        claim(),
        { ...runtime, AI_CREDIT_ACCESS_EMAIL: undefined },
        user,
        route
      )
    ).status
  ).toBe(404);
  expect(
    (await handleBillingApi(claim("GET"), runtime, user, route)).status
  ).toBe(405);
  expect(credits().topup_balance).toBe(0);

  const result = await handleBillingApi(claim(), runtime, user, route);
  expect(result.status).toBe(200);
  const first = await result.json();
  expect(first).toMatchObject({
    billing: { availableCredits: 1700 },
    receipt: { credits: 1000, reference: "reel-owner-refill-20261203-01" },
  });
  expect(first.billing.ownerRefillAvailable).toBeUndefined();
  expect(
    await (await handleBillingApi(claim(), runtime, user, route)).json()
  ).toMatchObject({ receipt: first.receipt });
  expect(credits().topup_balance).toBe(1000);
  expect(account().plan_id).toBe("creator");
  expect(
    sqlite
      .prepare(
        "SELECT COUNT(*) AS count FROM credit_ledger WHERE category = 'adjustment'"
      )
      .get()!.count
  ).toBe(1);
});

function stripeFixture(
  options: {
    tax?: boolean;
    wrongAmount?: boolean;
    charges?: boolean;
    remoteSubscription?: boolean;
  } = {}
) {
  const prices: Record<string, { cents: number; interval: string | null }> = {
    price_creatormonthly: { cents: 1900, interval: "month" },
    price_creatorannual: { cents: 19000, interval: "year" },
    price_promonthly: { cents: 5900, interval: "month" },
    price_proannual: { cents: 59000, interval: "year" },
    price_studiomonthly: { cents: 14900, interval: "month" },
    price_studioannual: { cents: 149000, interval: "year" },
    price_boost: { cents: 900, interval: null },
    price_momentum: { cents: 1700, interval: null },
    price_scale: { cents: 3900, interval: null },
  };
  const runtime: BillingEnvironment = {
    ...env,
    STRIPE_SECRET_KEY: "rk_live_testFixtureOnly",
    STRIPE_ACCOUNT_ID: "acct_fixture",
    STRIPE_PORTAL_CONFIGURATION_ID: "bpc_fixture",
    PUBLIC_APP_URL: "https://reelassati.app",
    STRIPE_PRICE_IDS_JSON: JSON.stringify({
      version: 5,
      plans: Object.fromEntries(
        ["creator", "pro", "studio"].map(id => [
          id,
          { monthly: `price_${id}monthly`, annual: `price_${id}annual` },
        ])
      ),
      topUps: {
        boost: "price_boost",
        momentum: "price_momentum",
        scale: "price_scale",
      },
    }),
  };
  const writes: URLSearchParams[] = [];
  const sessions = new Map<string, Record<string, unknown>>();
  const fetchMock = vi.fn(
    async (input: string | URL | Request, init?: RequestInit) => {
      const url = new URL(
        typeof input === "string"
          ? input
          : input instanceof URL
            ? input.href
            : input.url
      );
      const path = url.pathname;
      let data: unknown;
      const list = (rows: unknown[]) => ({
        object: "list",
        data: rows,
        has_more: false,
      });
      if (path === "/v1/account")
        data = {
          id: "acct_fixture",
          charges_enabled: options.charges !== false,
        };
      else if (path === "/v1/tax/registrations")
        data = list(
          options.tax === false
            ? []
            : [{ id: "taxreg_fixture", status: "active" }]
        );
      else if (path === "/v1/tax/settings") data = { status: "active" };
      else if (path === "/v1/billing_portal/configurations/bpc_fixture")
        data = {
          active: true,
          features: {
            subscription_cancel: { enabled: true },
            invoice_history: { enabled: true },
          },
        };
      else if (path.startsWith("/v1/prices/")) {
        const id = path.split("/").pop()!;
        const price = prices[id];
        data = {
          id,
          active: true,
          currency: "usd",
          unit_amount: price.cents + (options.wrongAmount ? 1 : 0),
          tax_behavior: "exclusive",
          currency_options: {
            usd: {
              unit_amount: price.cents,
              tax_behavior: "exclusive",
            },
          },
          recurring: price.interval
            ? { interval: price.interval, interval_count: 1 }
            : null,
        };
      } else if (path === "/v1/subscriptions")
        data = list(
          options.remoteSubscription
            ? [{ id: "sub_other", status: "active" }]
            : []
        );
      else if (path === "/v1/checkout/sessions" && init?.method === "POST") {
        const params = new URLSearchParams(String(init.body));
        writes.push(params);
        const id = `cs_test_${writes.length}`;
        data = {
          id,
          status: "open",
          payment_status: "unpaid",
          metadata: Object.fromEntries(
            [...params]
              .filter(([k]) => k.startsWith("metadata["))
              .map(([k, v]) => [k.slice(9, -1), v])
          ),
          url: `https://checkout.stripe.com/c/pay/${id}`,
        };
        sessions.set(id, data as Record<string, unknown>);
        expect(new Headers(init.headers).get("Stripe-Version")).toBe(
          "2026-08-26.dahlia"
        );
      } else if (path === "/v1/checkout/sessions")
        data = list([...sessions.values()]);
      else if (path.startsWith("/v1/checkout/sessions/"))
        data = sessions.get(path.split("/").pop()!);
      else throw new Error(`Unexpected Stripe operation: ${path}`);
      return new Response(JSON.stringify(data), {
        headers: { "content-type": "application/json" },
      });
    }
  );
  vi.stubGlobal("fetch", fetchMock);
  const call = (path: string, body?: unknown) => {
    const url = new URL(`https://reelassati.app/api/billing/${path}`);
    return handleBillingApi(
      new Request(
        url,
        body ? { method: "POST", body: JSON.stringify(body) } : {}
      ),
      runtime,
      { email: owner, name: "Owner" },
      url
    );
  };
  return { runtime, writes, sessions, call };
}

describe("Stripe checkout readiness and customer journey", () => {
  it.each([{ tax: false }, { wrongAmount: true }, { charges: false }])(
    "prevents a purchase when account, tax or catalog checks fail: %j",
    async options => {
      const fixture = stripeFixture(options);
      expect((await stripeReadiness(fixture.runtime)).ready).toBe(false);
      expect(
        (await fixture.call("topup-checkout", { topUpId: "boost" })).status
      ).toBe(503);
      expect(fixture.writes).toHaveLength(0);
      expect(
        (await billingSummary(fixture.runtime, { email: owner, name: "Owner" }))
          .canManageBilling
      ).toBe(true);
    }
  );

  it("accepts a restricted key, uses server prices and resumes an unpaid checkout", async () => {
    const fixture = stripeFixture();
    expect((await stripeReadiness(fixture.runtime)).ready).toBe(true);
    const first = await fixture.call("topup-checkout", {
      topUpId: "boost",
      credits: 999999,
      price: 1,
    });
    expect(first.status).toBe(200);
    // Recover a provider success whose session ID was not persisted before a restart.
    sqlite.prepare("UPDATE billing_checkouts SET session_id = NULL").run();
    expect(
      await (await fixture.call("topup-checkout", { topUpId: "boost" })).json()
    ).toEqual(await first.json());
    expect(fixture.writes).toHaveLength(1);
    const params = fixture.writes[0];
    expect(params.get("line_items[0][price]")).toBe("price_boost");
    expect(params.get("metadata[credits]")).toBe("1000");
    expect(params.get("metadata[quoted_cents]")).toBe("900");
    expect(params.get("metadata[terms_version]")).toBe(LEGAL_TERMS_VERSION);
    expect(params.get("custom_text[submit][message]")).toContain(
      "REELassati Terms"
    );
    expect(params.get("cancel_url")).toBe(
      "https://reelassati.app/#/dashboard/billing"
    );
    expect(params.get("automatic_tax[enabled]")).toBe("true");
    expect(
      [...params.keys()].some(k => k.startsWith("payment_method_types"))
    ).toBe(false);
    expect(params.get("integration_identifier")).toMatch(
      /reelassati_topup_[a-z]{8}$/
    );
    expect(credits().topup_balance).toBe(0);
  });

  it.each(["checkout", "topup-checkout"])(
    "creates %s Managed Payments sessions without unsupported fields",
    async route => {
      if (route === "checkout")
        sqlite.prepare("UPDATE billing_accounts SET status = 'inactive'").run();
      const fixture = stripeFixture();
      fixture.runtime.STRIPE_TAX_MODE = "managed";
      expect((await stripeReadiness(fixture.runtime)).ready).toBe(true);
      expect(
        (
          await fixture.call(
            route,
            route === "checkout"
              ? {
                  planId: "pro",
                  billingCycle: "monthly",
                }
              : { topUpId: "boost" }
          )
        ).status
      ).toBe(200);
      const params = fixture.writes[0];
      expect(params.get("managed_payments[enabled]")).toBe("true");
      expect(params.has("automatic_tax[enabled]")).toBe(false);
      expect(params.has("tax_id_collection[enabled]")).toBe(false);
      expect(params.has("customer_update[address]")).toBe(false);
      expect(params.has("customer_update[name]")).toBe(false);
      expect(
        [...params.keys()].some(key => key.startsWith("custom_text"))
      ).toBe(false);
    }
  );

  it("serializes simultaneous subscription attempts and checks existing remote subscriptions", async () => {
    sqlite.prepare("UPDATE billing_accounts SET status = 'inactive'").run();
    const fixture = stripeFixture();
    const results = await Promise.all([
      fixture.call("checkout", { planId: "pro", billingCycle: "annual" }),
      fixture.call("checkout", { planId: "pro", billingCycle: "annual" }),
    ]);
    expect(results.map(r => r.status).sort()).toEqual([200, 202]);
    expect(await results.find(r => r.status === 202)!.json()).toEqual({
      status: "pending",
      retryAfterMs: 2000,
    });
    expect(fixture.writes).toHaveLength(1);
    const remote = stripeFixture({ remoteSubscription: true });
    expect(
      (await remote.call("checkout", { planId: "pro", billingCycle: "annual" }))
        .status
    ).toBe(409);
    expect(remote.writes).toHaveLength(0);
  });

  it("confirms only an owned payment whose credits reached the ledger and permits another top-up", async () => {
    const fixture = stripeFixture();
    await fixture.call("topup-checkout", { topUpId: "boost" });
    const session = fixture.sessions.get("cs_test_1")!;
    session.status = "complete";
    session.payment_status = "paid";
    session.payment_intent = "pi_newpack";
    session.amount_total = 900;
    expect(
      await (await fixture.call("checkout-status?session_id=cs_test_1")).json()
    ).toEqual({ status: "processing" });
    expect(
      (await webhook("evt_newpack", "checkout.session.completed", session))
        .status
    ).toBe(200);
    expect(credits().topup_balance).toBe(1000);
    expect(
      await (await fixture.call("checkout-status?session_id=cs_test_1")).json()
    ).toEqual({ status: "complete" });
    (session.metadata as Record<string, string>).owner_email =
      "someone-else@example.com";
    expect(
      (await fixture.call("checkout-status?session_id=cs_test_1")).status
    ).toBe(404);
    expect(
      (await fixture.call("topup-checkout", { topUpId: "boost" })).status
    ).toBe(200);
    expect(fixture.writes).toHaveLength(2);
  });
});
describe("Stripe entitlement integrity with actual SQLite", () => {
  it("grants one top-up across retries without deactivating or uncancelling the plan", async () => {
    const object = {
      id: "cs_topup",
      customer: "cus_owner",
      payment_status: "paid",
      metadata: {
        owner_email: owner,
        purchase_kind: "topup",
        topup_id: "boost",
      },
    };
    expect(
      (await webhook("evt_topup", "checkout.session.completed", object)).status
    ).toBe(200);
    expect(
      (
        await webhook(
          "evt_retry",
          "checkout.session.async_payment_succeeded",
          object
        )
      ).status
    ).toBe(200);
    expect(account().status).toBe("active");
    expect(account().cancel_at_period_end).toBe(1);
    expect(credits().included_balance).toBe(700);
    expect(credits().topup_balance).toBe(500);
  });
  it("does not downgrade an activated plan when Checkout arrives later", async () => {
    await webhook("evt_checkout", "checkout.session.completed", {
      id: "cs_plan",
      customer: "cus_owner",
      subscription: "sub_owner",
      metadata: {
        owner_email: owner,
        plan_id: "creator",
        billing_cycle: "monthly",
      },
    });
    expect(account().status).toBe("active");
    expect(credits().included_balance).toBe(700);
  });
  it("ignores paid and failed one-off invoices for subscription entitlements", async () => {
    await webhook("evt_oneoff", "invoice.paid", {
      id: "in_oneoff",
      customer: "cus_owner",
    });
    await webhook("evt_oneoff_failed", "invoice.payment_failed", {
      id: "in_oneoff_failed",
      customer: "cus_owner",
    });
    expect(account().status).toBe("active");
    expect(credits().included_balance).toBe(700);
  });
  it("reads nested subscription metadata even when invoice metadata is empty", async () => {
    sqlite.exec("DELETE FROM billing_accounts; DELETE FROM credit_accounts;");
    const response = await webhook("evt_invoice", "invoice.paid", {
      id: "in_plan",
      customer: "cus_owner",
      metadata: {},
      parent: {
        subscription_details: {
          subscription: "sub_owner",
          metadata: {
            owner_email: owner,
            plan_id: "creator",
            billing_cycle: "monthly",
          },
        },
      },
      lines: {
        data: [
          {
            price: { id: "price_creator" },
            period: {
              start: start.getTime() / 1000,
              end: end.getTime() / 1000,
            },
          },
        ],
      },
    });
    expect(response.status).toBe(200);
    expect(account().status).toBe("active");
    expect(credits().included_balance).toBe(1000);
  });
  it("preserves the advanced annual credit cursor during subscription updates", async () => {
    const renewal = new Date(start);
    renewal.setUTCMonth(renewal.getUTCMonth() + 4);
    sqlite
      .prepare(
        "UPDATE billing_accounts SET billing_cycle='annual', next_credit_renewal_at=?"
      )
      .run(renewal.toISOString());
    await webhook("evt_update", "customer.subscription.updated", {
      id: "sub_owner",
      customer: "cus_owner",
      status: "active",
      current_period_start: start.getTime() / 1000,
      current_period_end: end.getTime() / 1000,
      items: { data: [{ price: { id: "price_annual" } }] },
    });
    expect(account().next_credit_renewal_at).toBe(renewal.toISOString());
  });
  it("aggregates all completed usage, including more than 20 records, with zero empty data", async () => {
    const insert = sqlite.prepare(
      "INSERT INTO credit_ledger (id,owner_email,amount,category,status,operation_key,description,created_at) VALUES (?,?,?,?,?,?,?,?)"
    );
    for (let i = 0; i < 30; i++)
      insert.run(
        `usage${i}`,
        owner,
        -5,
        "script",
        "settled",
        `usage${i}`,
        "Script",
        new Date().toISOString()
      );
    for (const [id, email, status, category] of [
      ["other", "other@example.com", "settled", "video"],
      ["failed", owner, "released", "video"],
      ["pending", owner, "reserved", "video"],
      ["reset", owner, "settled", "subscription"],
    ])
      insert.run(
        id,
        email,
        -500,
        category,
        status,
        id,
        id,
        new Date().toISOString()
      );
    insert.run(
      "music",
      owner,
      -15,
      "audio",
      "settled",
      "music",
      "Music",
      new Date().toISOString()
    );
    insert.run(
      "failed-music",
      owner,
      -15,
      "audio",
      "released",
      "failed-music",
      "Music",
      new Date().toISOString()
    );
    const summary = await billingSummary(env, { email: owner, name: "Owner" });
    expect(summary.usage?.daily).toEqual(
      expect.arrayContaining([
        {
          date: new Date().toISOString().slice(0, 10),
          category: "audio",
          credits: 15,
        },
        {
          date: new Date().toISOString().slice(0, 10),
          category: "script",
          credits: 150,
        },
      ])
    );
    expect(summary.usage?.daily).toHaveLength(2);
    expect(summary.recentActivity).toHaveLength(20);
    const empty = await billingSummary(env, {
      email: "empty@example.com",
      name: "Empty",
    });
    expect(empty.usage?.daily).toEqual([]);
  });
});

describe("refund and upgrade edge cases", () => {
  it("grants the purchased snapshot and reverses partial refunds exactly once, including spent credits", async () => {
    await webhook("evt_paid", "checkout.session.completed", {
      id: "cs_adjust",
      customer: "cus_owner",
      payment_intent: "pi_adjust",
      amount_total: 1900,
      payment_status: "paid",
      metadata: {
        owner_email: owner,
        purchase_kind: "topup",
        topup_id: "boost",
        pricing_version: "2",
        credits: "1000",
      },
    });
    sqlite
      .prepare(
        "UPDATE credit_accounts SET topup_balance=100 WHERE owner_email=?"
      )
      .run(owner);
    const charge = {
      id: "ch_a",
      payment_intent: "pi_adjust",
      amount: 1900,
      amount_refunded: 950,
    };
    expect(
      (await webhook("evt_refund", "charge.refunded", charge)).status
    ).toBe(200);
    expect(credits().topup_balance).toBe(-400);
    await webhook("evt_refund_retry", "charge.refunded", charge);
    expect(credits().topup_balance).toBe(-400);
    await webhook("evt_older_refund", "charge.refunded", {
      ...charge,
      amount_refunded: 190,
    });
    expect(credits().topup_balance).toBe(-400);
    const summary = await billingSummary(env, { email: owner, name: "Owner" });
    expect(summary.availableCredits).toBe(300);
    expect(summary.adjustmentDebt).toBe(400);
  });
  it("handles a refund arriving before the paid Checkout event", async () => {
    await webhook("evt_refund_first", "charge.refunded", {
      id: "ch_pre",
      payment_intent: "pi_pre",
      amount: 1900,
      amount_refunded: 1900,
      metadata: { owner_email: owner, purchase_kind: "topup", credits: "1000" },
    });
    await webhook("evt_paid_later", "checkout.session.completed", {
      id: "cs_pre",
      payment_intent: "pi_pre",
      amount_total: 1900,
      payment_status: "paid",
      metadata: {
        owner_email: owner,
        purchase_kind: "topup",
        topup_id: "boost",
        pricing_version: "2",
        credits: "1000",
      },
    });
    expect(credits().topup_balance).toBe(0);
  });
  it("returns held top-up credits when a dispute is won", async () => {
    await webhook("evt_pay_dispute", "checkout.session.completed", {
      id: "cs_dispute",
      payment_intent: "pi_dispute",
      amount_total: 1900,
      payment_status: "paid",
      metadata: {
        owner_email: owner,
        purchase_kind: "topup",
        topup_id: "boost",
        pricing_version: "2",
        credits: "1000",
      },
    });
    const d = {
      id: "dp_one",
      payment_intent: "pi_dispute",
      amount: 1900,
      status: "needs_response",
    };
    await webhook("evt_dispute", "charge.dispute.created", d);
    expect(credits().topup_balance).toBe(0);
    await webhook("evt_dispute_won", "charge.dispute.closed", {
      ...d,
      status: "won",
    });
    expect(credits().topup_balance).toBe(1000);
    await webhook("evt_dispute_created_late", "charge.dispute.created", d);
    expect(credits().topup_balance).toBe(1000);
  });
  it("adds the paid mid-month allowance difference without resetting spent credits", async () => {
    const halfway = (start.getTime() + end.getTime()) / 2000;
    await webhook("evt_upgrade", "invoice.paid", {
      id: "in_upgrade",
      subscription: "sub_owner",
      customer: "cus_owner",
      billing_reason: "subscription_update",
      metadata: {
        owner_email: owner,
        plan_id: "pro",
        billing_cycle: "monthly",
      },
      current_period_start: start.getTime() / 1000,
      current_period_end: end.getTime() / 1000,
      lines: {
        data: [
          {
            amount: -950,
            price: { id: "price_creator" },
            period: { start: halfway, end: end.getTime() / 1000 },
          },
          {
            amount: 2950,
            price: { id: "price_pro" },
            period: { start: halfway, end: end.getTime() / 1000 },
          },
        ],
      },
    });
    expect(credits().included_balance).toBe(2200);
  });
});
