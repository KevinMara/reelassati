import { DatabaseSync } from "node:sqlite";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import worker from "./server";

type Value = string | number | null;
const opened: DatabaseSync[] = [];

// Each binding is a distinct D1 database. A batch is atomic, but separate
// PRAGMAs and ALTERs may interleave exactly as they can on a cold deployment.
function fixture() {
  const sqlite = new DatabaseSync(":memory:");
  opened.push(sqlite);
  const counts = { schema: 0, billing: 0, collisions: 0 };
  const hooks: {
    batch?: (kind: "schema" | "billing") => Promise<void>;
    statement?: (sql: string) => void;
  } = {};
  class Statement {
    values: Value[] = [];
    constructor(readonly sql: string) {}
    bind(...values: Value[]) {
      this.values = values;
      return this;
    }
    async first() {
      hooks.statement?.(this.sql);
      return sqlite.prepare(this.sql).get(...this.values) ?? null;
    }
    async all() {
      hooks.statement?.(this.sql);
      return { results: sqlite.prepare(this.sql).all(...this.values), success: true };
    }
    execute() {
      hooks.statement?.(this.sql);
      try {
        const { changes } = sqlite.prepare(this.sql).run(...this.values);
        return { success: true, meta: { changes: Number(changes) } };
      } catch (error) {
        if (String(error).includes("duplicate column name")) counts.collisions++;
        throw error;
      }
    }
    async run() {
      return this.execute();
    }
  }
  const DB = {
    prepare: (sql: string) => new Statement(sql),
    async batch(statements: Statement[]) {
      const first = statements[0]?.sql ?? "";
      const kind = first.includes("CREATE TABLE IF NOT EXISTS workspace_state")
        ? "schema"
        : first.includes("CREATE TABLE IF NOT EXISTS credit_accounts")
          ? "billing"
          : undefined;
      if (kind) {
        counts[kind]++;
        await hooks.batch?.(kind);
      }
      sqlite.exec("BEGIN");
      try {
        const results = statements.map(s => s.execute());
        sqlite.exec("COMMIT");
        return results;
      } catch (error) {
        sqlite.exec("ROLLBACK");
        throw error;
      }
    },
  };
  const env = {
    DB,
    SUPABASE_URL: "https://auth.invalid",
    SUPABASE_PUBLISHABLE_KEY: "local-only",
  };
  const get = (path: string, owner = "owner@example.com", token = false) =>
    worker.fetch(
      new Request("https://studio.invalid" + path, {
        headers: token
          ? { Authorization: "Bearer PRIVATE_AUTH" }
          : { "oai-authenticated-user-email": owner },
      }),
      env as never
    );
  return { sqlite, counts, hooks, get };
}

beforeEach(() => {
  vi.stubGlobal("fetch", vi.fn(async () => { throw Error("No external access"); }));
  vi.spyOn(console, "error").mockImplementation(() => {});
});
afterEach(() => {
  for (const db of opened.splice(0)) db.close();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("concurrent workspace startup", () => {
  it("migrates a legacy database under three simultaneous reads and caches only completed work per binding", async () => {
    const { get, counts, sqlite } = fixture();
    sqlite.exec("CREATE TABLE workspace_state(owner_email TEXT PRIMARY KEY, document TEXT NOT NULL, updated_at TEXT NOT NULL)");
    const requests = ["/api/workspace", "/api/brands", "/api/billing/summary"];
    const replies = await Promise.all(requests.map(path => get(path)));
    expect(replies.map(r => r.status)).toEqual([200, 200, 200]);
    expect((await replies[0].json()).workspace.profile.email).toBe("owner@example.com");
    expect(counts.collisions).toBeGreaterThan(0);
    expect(sqlite.prepare("PRAGMA table_info(workspace_state)").all().map(row => row.name))
      .toEqual(expect.arrayContaining(["revision", "last_write_id", "last_write_hash"]));
    const cold = { ...counts };
    for (const path of requests) expect((await get(path)).status).toBe(200);
    expect(counts).toEqual(cold);
    const other = fixture();
    expect((await other.get("/api/brands")).status).toBe(200);
    expect(other.counts).toMatchObject({ schema: 1, billing: 1 });
    expect(console.error).not.toHaveBeenCalled();
  });

  it.each(["schema", "billing"] as const)(
    "isolates a failed %s batch from concurrent requests on the same binding",
    async kind => {
      const { get, counts, hooks } = fixture();
      if (kind === "billing") expect((await get("/api/media/missing")).status).toBe(403);
      hooks.batch = async current => {
        if (current === kind && counts[kind] === 1) {
          await new Promise<void>(resolve => setImmediate(resolve));
          throw Error("D1_ERROR: PRIVATE_DATABASE");
        }
      };
      const first = kind === "schema" ? "/api/workspace" : "/api/billing/summary";
      const peer = kind === "schema" ? "/api/billing/summary" : "/api/workspace";
      const replies = await Promise.all([get(first), get("/api/brands"), get(peer)]);
      expect(replies.map(r => r.status)).toEqual([500, 200, 200]);
      const error = await replies[0].json();
      expect(console.error).toHaveBeenCalledExactlyOnceWith(
        "Unhandled REELassati request failure",
        expect.objectContaining({
          stage: kind === "schema" ? "schema" : "billing-schema",
          category: "database-query", reference: error.reference,
        })
      );
      const attempts = counts[kind];
      expect(attempts).toBe(kind === "schema" ? 3 : 2);
      expect((await get(first)).status).toBe(200);
      expect(counts[kind]).toBe(attempts);
      expect(JSON.stringify([error, vi.mocked(console.error).mock.calls])).not.toContain("PRIVATE");
    }
  );

  it("does not mark a failed migration ready or repeat it in incident handling", async () => {
    const { get, counts, hooks } = fixture();
    hooks.statement = sql => {
      if (sql.includes("ALTER TABLE assets ADD COLUMN brand_id"))
        throw Error("D1_ERROR: duplicate column name: brand_id");
    };
    const response = await get("/api/brands");
    expect(response.status).toBe(500);
    expect(counts.schema).toBe(1);
    expect(console.error).toHaveBeenCalledWith(
      "Unhandled REELassati request failure",
      expect.objectContaining({ stage: "schema-migration" })
    );
    hooks.statement = undefined;
    expect((await get("/api/brands")).status).toBe(200);
    expect(counts.schema).toBe(2);
  });

  it("keeps an authentication transport error bounded without reauthenticating or opening the database", async () => {
    const { get, counts } = fixture();
    vi.mocked(fetch).mockRejectedValue(new TypeError("fetch failed: PRIVATE_AUTH"));
    const response = await get("/api/workspace?raw=PRIVATE_QUERY", undefined, true);
    const error = await response.json();
    expect(response.status).toBe(500);
    expect(fetch).toHaveBeenCalledTimes(1);
    expect(counts.schema).toBe(0);
    expect(console.error).toHaveBeenCalledExactlyOnceWith(
      "Unhandled REELassati request failure",
      expect.objectContaining({ stage: "authentication", category: "network", reference: error.reference })
    );
    expect(JSON.stringify([error, vi.mocked(console.error).mock.calls])).not.toContain("PRIVATE");
    vi.mocked(fetch).mockResolvedValue(new Response(null, { status: 401 }));
    expect((await get("/api/brands", undefined, true)).status).toBe(401);
    expect(counts.schema).toBe(0);
  });

  it("records an incident only for the already verified owner and never retries a workspace operation", async () => {
    const { get, hooks, sqlite } = fixture();
    vi.mocked(fetch).mockResolvedValue(Response.json({ email: "one@example.com" }));
    let reads = 0;
    hooks.statement = sql => {
      if (sql.includes("SELECT document, revision FROM workspace_state")) {
        reads++;
        throw Object.assign(Error("PRIVATE_DB"), { name: "PRIVATE_NAME" });
      }
    };
    const failure = await get("/api/workspace", undefined, true);
    const result = await failure.json();
    expect(failure.status).toBe(500);
    expect(reads).toBe(1);
    expect(fetch).toHaveBeenCalledTimes(1);
    const events = sqlite.prepare("SELECT owner_email, entity_id, details_json FROM compliance_events WHERE event_type = 'incident.unhandled-request'").all();
    expect(events).toHaveLength(1);
    expect(events[0]).toMatchObject({ owner_email: "one@example.com", entity_id: result.reference });
    expect(JSON.parse(String(events[0].details_json))).toMatchObject({ stage: "workspace-read", errorType: "Error" });
    expect(JSON.stringify([result, events, vi.mocked(console.error).mock.calls])).not.toContain("PRIVATE");
  });

  it("reports the original stage before incident storage, even if incident storage also fails", async () => {
    const { get, hooks, counts } = fixture();
    const order: string[] = [];
    vi.mocked(console.error).mockImplementation(() => { order.push("logged"); });
    hooks.statement = sql => {
      if (sql.includes("SELECT document, revision FROM workspace_state"))
        throw Error("D1_ERROR: PRIVATE_FAILURE");
      if (sql.includes("INSERT INTO compliance_events")) {
        order.push("incident");
        throw Error("PRIVATE_INCIDENT");
      }
    };
    const response = await get("/api/workspace");
    const body = await response.json();
    expect(response.status).toBe(500);
    expect(order).toEqual(["logged", "incident"]);
    expect(counts.schema).toBe(1);
    expect(console.error).toHaveBeenCalledExactlyOnceWith(
      "Unhandled REELassati request failure",
      expect.objectContaining({ stage: "workspace-read", category: "database-query", reference: body.reference })
    );
    expect(JSON.stringify([body, vi.mocked(console.error).mock.calls])).not.toContain("PRIVATE");
  });
});

describe("existing physical inference receipts", () => {
  function priorRelease() {
    const f = fixture();
    f.sqlite.exec(`CREATE TABLE ai_provider_usage(
      id TEXT PRIMARY KEY NOT NULL, invocation_id TEXT NOT NULL, reservation_id TEXT,
      stage TEXT NOT NULL, started_at TEXT NOT NULL, elapsed_ms INTEGER NOT NULL,
      http_status INTEGER, state TEXT NOT NULL, prompt_tokens INTEGER, completion_tokens INTEGER,
      reasoning_tokens INTEGER, cache_read_tokens INTEGER, cache_write_tokens INTEGER,
      cost_usd REAL, upstream TEXT, model_match INTEGER, generation_sha256 TEXT, generation_conflict INTEGER
    );
    INSERT INTO ai_provider_usage
      (id,invocation_id,reservation_id,stage,started_at,elapsed_ms,state,cost_usd)
      VALUES ('old','i','r','script','2026-12-24T11:00:00.000Z',42,'received',0.001);`);
    return f;
  }

  it("adds the nullable route exactly once when cold Worker requests race", async () => {
    const { get, hooks, sqlite } = priorRelease();
    let attempts = 0;
    hooks.statement = sql => {
      if (sql.includes("ALTER TABLE ai_provider_usage ADD COLUMN route_json")) attempts++;
    };
    const replies = await Promise.all(["/api/workspace", "/api/brands", "/api/billing/summary"].map(path => get(path)));
    expect(replies.map(r => r.status)).toEqual([200, 200, 200]);
    expect(attempts).toBeGreaterThan(1);
    expect(sqlite.prepare("PRAGMA table_info(ai_provider_usage)").all().filter(r => r.name === "route_json"))
      .toEqual([expect.objectContaining({ type: "TEXT", notnull: 0 })]);
    expect(sqlite.prepare("SELECT id, reservation_id, cost_usd, route_json FROM ai_provider_usage").all())
      .toEqual([{ id: "old", reservation_id: "r", cost_usd: 0.001, route_json: null }]);
    expect(fetch).not.toHaveBeenCalled();
  });

  it("checks duplicate-column failures against the actual usage schema and retries cleanly", async () => {
    const { get, hooks, sqlite } = priorRelease();
    hooks.statement = sql => {
      if (sql.includes("ALTER TABLE ai_provider_usage ADD COLUMN route_json"))
        throw Error("D1_ERROR: duplicate column name: route_json");
    };
    expect((await get("/api/brands")).status).toBe(500);
    expect(sqlite.prepare("PRAGMA table_info(ai_provider_usage)").all().some(r => r.name === "route_json")).toBe(false);
    hooks.statement = undefined;
    expect((await get("/api/brands")).status).toBe(200);
    expect(sqlite.prepare("SELECT route_json FROM ai_provider_usage").get()?.route_json).toBeNull();
    expect(fetch).not.toHaveBeenCalled();
  });
});
