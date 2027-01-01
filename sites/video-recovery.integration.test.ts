import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { createHash, createHmac } from "node:crypto";
import { testVideo } from "./__fixtures__/generated-video";
import { VIDEO_DELIVERY_MISMATCH } from "../contracts/video-controls";
import { testPng, testJpeg2K } from "./__fixtures__/generated-picture";
import { DatabaseSync } from "node:sqlite";
import worker from "./server";
import { ROUTE_MODELS } from "../contracts/model-plan";
import { imageCreditCost, videoCreditCost } from "../contracts/billing";
import { inspectMediaProvenanceMarker } from "./media-provenance";

const sqlite = new DatabaseSync(":memory:");
class Statement {
  values: Array<string | number | null> = [];
  constructor(readonly sql: string) {}
  bind(...values: Array<string | number | null>) {
    this.values = values;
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
  execute() {
    const result = sqlite.prepare(this.sql).run(...this.values);
    return { success: true, meta: { changes: Number(result.changes) } };
  }
  async run() {
    return this.execute();
  }
}
const DB = {
  prepare: (sql: string) => new Statement(sql),
  async batch(statements: Statement[]) {
    sqlite.exec("BEGIN");
    try {
      const result = statements.map(s => s.execute());
      sqlite.exec("COMMIT");
      return result;
    } catch (error) {
      sqlite.exec("ROLLBACK");
      throw error;
    }
  },
};
const objects = new Map<
  string,
  { bytes: Uint8Array; etag: string; httpMetadata?: unknown }
>();
let etag = 0;
const BUCKET = {
  async get(key: string) {
    const value = objects.get(key);
    if (!value) return null;
    return {
      ...value,
      size: value.bytes.length,
      body: new Response(value.bytes).body,
      arrayBuffer: async () => value.bytes.slice().buffer,
    };
  },
  async put(
    key: string,
    value: Uint8Array,
    options?: { httpMetadata?: unknown }
  ) {
    if (value instanceof ReadableStream)
      throw new TypeError("Provided readable stream must have a known length");
    objects.set(key, {
      bytes: new Uint8Array(value),
      etag: String(++etag),
      ...options,
    });
    return { size: value.length };
  },
  async delete(key: string) {
    objects.delete(key);
  },
  async createMultipartUpload(
    key: string,
    options?: { httpMetadata?: unknown }
  ) {
    const parts: Uint8Array[] = [];
    return {
      uploadId: `upload-${++etag}`,
      async uploadPart(partNumber: number, part: Uint8Array) {
        parts[partNumber - 1] = part;
        return { partNumber, etag: String(partNumber) };
      },
      async complete() {
        const bytes = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
        let at = 0;
        for (const part of parts) {
          bytes.set(part, at);
          at += part.length;
        }
        objects.set(key, { bytes, etag: String(++etag), ...options });
        return { size: bytes.length };
      },
      async abort() {},
    };
  },
};
const env = {
  DB,
  BUCKET,
  AI_CREDIT_ACCESS_EMAIL: "",
  REEL_MODEL_ROLLOUT: "",
  REEL_IMAGE_EDITS: "",
  OPENROUTER_VIDEO_MODEL: "",
  OPENROUTER_WEBHOOK_SECRET: "",
  SUPABASE_URL: "https://auth.example",
  SUPABASE_PUBLISHABLE_KEY: "test-only",
  OPENROUTER_API_KEY: "test-only-provider-key",
  AI_PROVENANCE_SIGNING_KEY: "test-only-video-recovery-signing-key",
  ASSETS: { fetch: () => new Response("static") },
};
const providerBytes = testVideo;
const providerStates = new Map<string, string>();
const providerCalls: { url: string; method: string }[] = [];
const submitted: Record<string, unknown>[] = [];
const providerResponses = new Map<
  string,
  Array<Promise<Response> | Response>
>();
async function request(
  path: string,
  options: {
    owner?: string;
    method?: string;
    brand?: string;
    anonymous?: boolean;
    body?: unknown;
    signature?: string;
  } = {}
) {
  return worker.fetch(
    new Request(`https://studio.example${path}`, {
      method: options.method || (options.body ? "POST" : "GET"),
      body: options.body ? JSON.stringify(options.body) : undefined,
      headers: {
        ...(options.anonymous
          ? {}
          : {
              Authorization: `Bearer ${options.owner || "owner@example.com"}`,
            }),
        ...(options.signature ? { "x-openrouter-signature": options.signature } : {}),
        "X-Reelassati-Brand": options.brand || "default",
        "Content-Type": "application/json",
      },
    }),
    env as never
  );
}
function failedJob(
  id: string,
  code = "output_marking_or_storage_failure",
  brand = "default"
) {
  const now = new Date().toISOString();
  const invocationId = `invocation-${id}`;
  const payload = {
    invocationId,
    rightsConfirmed: true,
    model: "kwaivgi/kling-v3.0-std",
    assetName: "Recovered launch.mp4",
    creditReservation: {
      id: `credit-${id}`,
      operationKey: `video:${id}`,
      cost: 25,
    },
  };
  sqlite
    .prepare(
      `INSERT INTO generation_jobs(id,owner_email,provider_job_id,prompt,status,progress,error,payload,created_at,updated_at,brand_id) VALUES(?,'owner@example.com',?,'A product launch','failed',100,'The generated output could not be marked and verified',?,?,?,?)`
    )
    .run(id, `provider-${id}`, JSON.stringify(payload), now, now, brand);
  sqlite
    .prepare(
      `INSERT INTO ai_invocations(id,owner_email,purpose,provider,model,policy_version,input_sha256,status,error_code,created_at,completed_at) VALUES(?,'owner@example.com','video-generation','OpenRouter','kwaivgi/kling-v3.0-std','test','test','failed',?,?,?)`
    )
    .run(invocationId, code, now, now);
  sqlite
    .prepare(
      `INSERT INTO credit_ledger(id,owner_email,operation_key,category,description,amount,included_amount,topup_amount,status,created_at,settled_at) VALUES(?,'owner@example.com',?,'video','Video generation',-25,-25,0,'released',?,?)`
    )
    .run(`credit-${id}`, `video:${id}`, now, now);
  providerStates.set(`provider-${id}`, "completed");
}
beforeAll(async () => {
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url.startsWith("https://auth.example/"))
        return Response.json({
          email: new Headers(init?.headers)
            .get("Authorization")
            ?.replace("Bearer ", ""),
        });
      if (init?.method === "POST") submitted.push(JSON.parse(String(init.body)));
      providerCalls.push({ url, method: init?.method || "GET" });
      const queued =
        providerResponses.get(url.split("/").slice(-2).join("/"))?.shift() ||
        providerResponses.get(url.split("/").at(-1)!)?.shift();
      if (queued) return queued;
      if (new URL(url).pathname.endsWith("/content"))
        return new Response(
          new ReadableStream({
            start(c) {
              for (let i = 0; i < providerBytes.length; i += 71)
                c.enqueue(providerBytes.slice(i, i + 71));
              c.close();
            },
          }),
          { headers: { "Content-Type": "video/mp4" } }
        );
      return Response.json({
        status: providerStates.get(url.split("/").at(-1)!) || "failed",
      });
    })
  );
  await request("/api/billing/summary");
  sqlite
    .prepare(
      "UPDATE credit_accounts SET included_balance = 985 WHERE owner_email = 'owner@example.com'"
    )
    .run();
});
afterAll(() => {
  sqlite.close();
  vi.unstubAllGlobals();
});

describe("authenticated recovery of existing generated videos", () => {
  it("enforces sign-in, ownership and the active brand before contacting the provider", async () => {
    failedJob("private-video");
    failedJob(
      "brand-video",
      "output_marking_or_storage_failure",
      "other-brand"
    );
    const calls = providerCalls.length;
    expect(
      (
        await request("/api/video/jobs/private-video/recover", {
          method: "POST",
          anonymous: true,
        })
      ).status
    ).toBe(401);
    expect(
      (
        await request("/api/video/jobs/private-video/recover", {
          method: "POST",
          owner: "stranger@example.com",
        })
      ).status
    ).toBe(404);
    expect(
      (await request("/api/video/jobs/brand-video/recover", { method: "POST" }))
        .status
    ).toBe(404);
    expect(providerCalls).toHaveLength(calls);
  });
  it("does not bypass a provider rejection or an existing failed provenance record", async () => {
    failedJob("rejected-video", "provider_failed");
    failedJob("failed-proof");
    const now = new Date().toISOString();
    sqlite
      .prepare(
        `INSERT INTO ai_provenance_records(id,public_token,owner_email,entity_type,entity_id,origin,operation,provider,model,policy_version,signing_key_id,marking_method,marking_status,content_sha256,metadata_json,created_at) VALUES('failed-proof-record','proof-token','owner@example.com','asset','video-failed-proof','ai-generated','video-generation','OpenRouter','test','test','test','test','failed','test','{}',?)`
      )
      .run(now);
    const calls = providerCalls.length;
    expect(
      (
        await request("/api/video/jobs/rejected-video/recover", {
          method: "POST",
        })
      ).status
    ).toBe(409);
    expect(
      (
        await request("/api/video/jobs/failed-proof/recover", {
          method: "POST",
        })
      ).status
    ).toBe(409);
    expect(providerCalls).toHaveLength(calls);
    expect(
      sqlite
        .prepare(
          "SELECT marking_status FROM ai_provenance_records WHERE id='failed-proof-record'"
        )
        .get()
    ).toMatchObject({ marking_status: "failed" });
  });
  it("requires a completed provider output and leaves an expired job unchanged", async () => {
    failedJob("expired-video");
    providerStates.set("provider-expired-video", "expired");
    expect(
      (
        await request("/api/video/jobs/expired-video/recover", {
          method: "POST",
        })
      ).status
    ).toBe(409);
    expect(
      sqlite
        .prepare("SELECT status FROM generation_jobs WHERE id='expired-video'")
        .get()
    ).toMatchObject({ status: "failed" });
    expect(
      sqlite
        .prepare(
          "SELECT status FROM credit_ledger WHERE id='credit-expired-video'"
        )
        .get()
    ).toMatchObject({ status: "released" });
  });
  it("recovers to Library with full signed marking and no new generation or debit, then returns the same saved asset", async () => {
    failedJob("recover-video");
    const current = await request("/api/video/jobs/recover-video");
    expect(
      ((await current.json()) as { job: { canRecover: boolean } }).job
        .canRecover
    ).toBe(true);
    const before = sqlite
      .prepare(
        "SELECT included_balance,topup_balance FROM credit_accounts WHERE owner_email='owner@example.com'"
      )
      .get();
    const response = await request("/api/video/jobs/recover-video/recover", {
      method: "POST",
    });
    expect(response.status).toBe(200);
    const recovered = (await response.json()) as {
      job: { status: string; canRecover: boolean };
      asset: {
        id: string;
        name: string;
        provenance: { marking: { status: string } };
      };
    };
    expect(recovered.job).toMatchObject({
      status: "completed",
      canRecover: false,
    });
    expect(recovered.asset).toMatchObject({
      id: "video-recover-video",
      name: "Recovered launch.mp4",
      provenance: { marking: { status: "verified" } },
    });
    expect(
      sqlite
        .prepare(
          "SELECT included_balance,topup_balance FROM credit_accounts WHERE owner_email='owner@example.com'"
        )
        .get()
    ).toEqual(before);
    expect(
      sqlite
        .prepare(
          "SELECT status FROM credit_ledger WHERE id='credit-recover-video'"
        )
        .get()
    ).toMatchObject({ status: "released" });
    expect(
      sqlite
        .prepare(
          "SELECT status,error_code FROM ai_invocations WHERE id='invocation-recover-video'"
        )
        .get()
    ).toMatchObject({ status: "completed", error_code: null });
    const key = "users/owner%40example.com/generated/video-recover-video.mp4";
    const media = objects.get(key)!.bytes;
    expect(
      inspectMediaProvenanceMarker(media.slice().buffer)?.unmarkedBytes
    ).toEqual(providerBytes.buffer);
    expect(objects.has(`${key}.source`)).toBe(false);
    const calls = providerCalls.length;
    const again = await request("/api/video/jobs/recover-video/recover", {
      method: "POST",
    });
    expect(((await again.json()) as { asset: { id: string } }).asset.id).toBe(
      recovered.asset.id
    );
    expect(providerCalls).toHaveLength(calls);
    expect(providerCalls.every(call => call.method === "GET")).toBe(true);
    expect(
      providerCalls.filter(call =>
        call.url.endsWith("provider-recover-video/content")
      )
    ).toHaveLength(1);
  });
  it("deduplicates concurrent recovery requests into one saved provider output", async () => {
    failedJob("concurrent-video");
    const responses = await Promise.all([
      request("/api/video/jobs/concurrent-video/recover", { method: "POST" }),
      request("/api/video/jobs/concurrent-video/recover", { method: "POST" }),
    ]);
    expect(responses.every(response => response.ok)).toBe(true);
    expect(
      providerCalls.filter(call =>
        call.url.endsWith("provider-concurrent-video/content")
      )
    ).toHaveLength(1);
    expect(
      sqlite
        .prepare(
          "SELECT status,result_asset_id FROM generation_jobs WHERE id='concurrent-video'"
        )
        .get()
    ).toMatchObject({
      status: "completed",
      result_asset_id: "video-concurrent-video",
    });
  });
  it.each(["in_progress", "failed"])(
    "does not let an old %s provider poll overwrite a completed video",
    async staleStatus => {
      const id = `stale-${staleStatus}`;
      failedJob(id);
      sqlite
        .prepare(
          "UPDATE generation_jobs SET status='in_progress',error=NULL WHERE id=?"
        )
        .run(id);
      sqlite
        .prepare(
          "UPDATE ai_invocations SET status='in_progress',error_code=NULL WHERE id=?"
        )
        .run(`invocation-${id}`);
      let release!: (response: Response) => void;
      let reached!: () => void;
      const reachedProvider = new Promise<void>(resolve => {
        reached = resolve;
      });
      const blocked = new Promise<Response>(resolve => {
        release = resolve;
      });
      providerResponses.set(`provider-${id}`, [blocked]);
      const fetchMock = vi.mocked(fetch);
      const original = fetchMock.getMockImplementation()!;
      fetchMock.mockImplementation(async (input, init) => {
        const result = original(input, init);
        if (String(input).endsWith(`provider-${id}`)) reached();
        return result;
      });
      const stale = request(`/api/video/jobs/${id}`);
      await reachedProvider;
      fetchMock.mockImplementation(original);
      const completed = await request(`/api/video/jobs/${id}`);
      expect(completed.status).toBe(200);
      release(Response.json({ status: staleStatus }));
      await stale;
      expect(
        sqlite
          .prepare(
            "SELECT status,result_asset_id FROM generation_jobs WHERE id=?"
          )
          .get(id)
      ).toMatchObject({ status: "completed", result_asset_id: `video-${id}` });
    }
  );
  it("cleans up an interrupted recovery download and permits a later retry without a new debit", async () => {
    failedJob("interrupted-video");
    providerResponses.set("provider-interrupted-video/content", [
      new Response(
        new ReadableStream({
          start(controller) {
            controller.enqueue(providerBytes.slice(0, 50));
            controller.error(new Error("Interrupted test download"));
          },
        })
      ),
    ]);
    const before = sqlite
      .prepare(
        "SELECT included_balance,topup_balance FROM credit_accounts WHERE owner_email='owner@example.com'"
      )
      .get();
    const failed = await request("/api/video/jobs/interrupted-video/recover", {
      method: "POST",
    });
    expect(failed.status).toBeGreaterThanOrEqual(500);
    expect(
      [...objects.keys()].some(key => key.includes("video-interrupted-video"))
    ).toBe(false);
    expect(
      sqlite
        .prepare(
          "SELECT status FROM generation_jobs WHERE id='interrupted-video'"
        )
        .get()
    ).toMatchObject({ status: "failed" });
    expect(
      sqlite
        .prepare(
          "SELECT status,error_code FROM ai_invocations WHERE id='invocation-interrupted-video'"
        )
        .get()
    ).toMatchObject({
      status: "failed",
      error_code: "video_store_source_failure",
    });
    const refreshed = await request("/api/video/jobs/interrupted-video");
    expect(
      ((await refreshed.json()) as { job: { canRecover: boolean } }).job
        .canRecover
    ).toBe(true);
    const recovered = await request(
      "/api/video/jobs/interrupted-video/recover",
      { method: "POST" }
    );
    expect(recovered.status).toBe(200);
    expect(
      sqlite
        .prepare(
          "SELECT included_balance,topup_balance FROM credit_accounts WHERE owner_email='owner@example.com'"
        )
        .get()
    ).toEqual(before);
  });
});

describe("picture generation through the authenticated worker", () => {
  const account = "owner@example.com";
  const origin = "https://openrouter.ai/api/v1/videos/";
  const png = testPng(1024, 1024);
  const prompt = "A landscape of waving grasses";
  const consent = { rightsConfirmed: true, referenceContainsRealPerson: false, realPersonConsentConfirmed: false };
  const makeVideo = (id: string, patch: Record<string, unknown> = {}) => {
    const body = {
      requestId: id, prompt, duration: 5, resolution: "720p", aspectRatio: "9:16",
      generateAudio: true, ...consent, ...patch,
    };
    return {
      ...body,
      acceptedCredits: videoCreditCost({ ...body, continuation: Boolean(patch.continuitySourceJobId) }, true),
    };
  };
  const submit = (body: Record<string, unknown>) => request("/api/video/jobs", { body });
  const image = (patch: Record<string, unknown> = {}) => request("/api/ai/image", {
    body: { prompt, ...consent, aspectRatio: "3:4", resolution: "2K", acceptedCredits: imageCreditCost("2K", true), ...patch },
  });
  const job = (id: string) => sqlite.prepare("SELECT * FROM generation_jobs WHERE id=?").get(id)!;
  const details = (id: string) => JSON.parse(String(job(id).payload));
  const balance = () => sqlite.prepare("SELECT included_balance+topup_balance AS n FROM credit_accounts WHERE owner_email=?").get(account)?.n;
  const charges = () => sqlite.prepare("SELECT COUNT(*) AS n FROM credit_ledger").get()?.n;
  const outcome = (id: string) => sqlite.prepare("SELECT status FROM ai_invocations WHERE id=?").get(details(id).invocationId)?.status;
  const ledger = (id: string) => sqlite.prepare("SELECT status FROM credit_ledger WHERE operation_key=?").get("video:" + id)?.status;
  const output = (id: string, status = "completed") => Response.json({
    id, status, polling_url: origin + id, unsigned_urls: [origin + id + "/content?index=0"],
  });
  const reply = (response: Response) => providerResponses.set("videos", [response]);
  beforeEach(() => {
    env.AI_CREDIT_ACCESS_EMAIL = account;
    env.REEL_MODEL_ROLLOUT = "owner";
    sqlite.prepare("UPDATE credit_accounts SET included_balance=100000 WHERE owner_email=?").run(account);
    submitted.length = 0;
    providerCalls.length = 0;
    providerResponses.clear();
  });
  afterEach(() => {
    env.REEL_MODEL_ROLLOUT = env.AI_CREDIT_ACCESS_EMAIL = env.OPENROUTER_VIDEO_MODEL = env.OPENROUTER_WEBHOOK_SECRET = "";
  });

  it.each([[1, 1],[768, 1024],[2048, 1536],[2048, 2048]])(
    "releases the 2K portrait price for a %i × %i provider substitute",
    async (width,height) => {
      const before = balance();
      const requestId = crypto.randomUUID();
      providerResponses.set("images", [Response.json({data:[{b64_json:testPng(width,height)}]})]);
      expect((await image({requestId})).status).toBe(502);
      expect(balance()).toBe(before);
      expect((await image({requestId})).status).toBe(502);
      expect(submitted).toHaveLength(1);
      expect(balance()).toBe(before);
    }
  );
  it("requests one PNG from Muse without an unsupported quality knob and replays its verified asset", async () => {
    providerResponses.set("images", [Response.json({ data: [{ b64_json: testPng(1536,2048), media_type: "image/png" }] })]);
    const options = { requestId: "picture-unique-request" };
    const first = await image(options);
    expect(first.status).toBe(201);
    expect((await first.clone().json()).asset).toMatchObject({width:1536,height:2048});
    expect(submitted).toEqual([{
      model: ROUTE_MODELS.image, prompt, n: 1, resolution: "2K", aspect_ratio: "3:4", output_format: "png",
      provider: { allow_fallbacks: false, data_collection: "deny" },
    }]);
    expect(await (await image(options)).json()).toEqual(await first.json());
    expect(submitted).toHaveLength(1);
  });

  it("rejects malformed or unavailable controls and missing rights before spending", async () => {
    const initial = charges();
    for (const settings of [
      { resolution: "4K" }, { aspectRatio: "2:3" }, { model: "other/paid" }, { input_references: [] },
      { rightsConfirmed: false }, { referenceContainsRealPerson: true }, { realPersonConsentConfirmed: "true" },
    ]) expect((await image(settings)).status).toBe(422);
    for (const settings of [
      { duration: 2 }, { duration: 3.2 }, { duration: 16 }, { duration: "5" }, { generateAudio: "false" },
      { aspectRatio: "4:5" }, { resolution: "4K" }, { seed: 1 }, { input_references: [] },
      { previous_job_id: "foreign" }, { model: "other/paid" }, { rightsConfirmed: false },
      { firstFrameUrl: "https://10.0.0.1/frame" }, { lastFrameUrl: "blob:local" },
      { firstFrameUrl: [] }, { referenceContainsRealPerson: true }, { referenceContainsRealPerson: "false" },
      { continuitySourceJobId: "old-video", duration: 3 },
      { continuitySourceJobId: "old-video", firstFrameUrl: "https://image.example/frame" },
    ]) expect((await submit(makeVideo("no-invalid-video", settings))).status).toBe(422);
    expect(providerCalls).toHaveLength(0);
    expect(charges()).toBe(initial);
  });

  it.each([
    ["sound", {}, ROUTE_MODELS.video],
    ["silent", { generateAudio: false }, ROUTE_MODELS.controlledVideo],
    ["hd", { resolution: "1080p", duration: 15 }, ROUTE_MODELS.controlledVideo],
    ["short", { duration: 3 }, ROUTE_MODELS.controlledVideo],
    ["first", { firstFrameUrl: "https://cdn.example/one" }, ROUTE_MODELS.controlledVideo],
    ["last", { lastFrameUrl: "https://cdn.example/two" }, ROUTE_MODELS.controlledVideo],
    ["both", { firstFrameUrl: "https://cdn.example/one", lastFrameUrl: "https://cdn.example/two" }, ROUTE_MODELS.controlledVideo],
  ] as const)("sends only one compatible request for %s", async (label, controls, model) => {
    const id = "route-video-" + label;
    const body = makeVideo(id, controls);
    reply(output(id, "pending"));
    expect((await submit(body)).status).toBe(202);
    const sent = submitted[0];
    expect(sent).toMatchObject({
      model, duration: body.duration, resolution: body.resolution, aspect_ratio: body.aspectRatio,
      provider: { data_collection: "deny" },
    });
    if (model === ROUTE_MODELS.video) {
      expect(sent).not.toHaveProperty("generate_audio");
      expect(sent).not.toHaveProperty("seed");
    } else {
      expect(sent.generate_audio).toBe(body.generateAudio);
      expect(sent.seed).toBe(details(id).continuitySeed);
    }
    const frames = [
      ...("firstFrameUrl" in controls ? [{ type: "image_url", frame_type: "first_frame", image_url: {url: controls.firstFrameUrl} }] : []),
      ...("lastFrameUrl" in controls ? [{ type: "image_url", frame_type: "last_frame", image_url: {url: controls.lastFrameUrl} }] : []),
    ];
    expect(sent.frame_images ?? []).toEqual(frames);
    expect(details(id)).toMatchObject({ model, generateAudio: body.generateAudio });
    expect((await submit(body)).status).toBe(202);
    expect((await submit({ ...body, prompt: "A different request" })).status).toBe(409);
    expect(submitted).toHaveLength(1);
  });

  it.each(["failed", "cancelled", "canceled", "expired"])("closes immediate %s responses and returns the original hold exactly once", async status => {
    const id = "terminal-video-" + status;
    const amount = balance();
    reply(output(id, status));
    const first = await submit(makeVideo(id));
    expect((await first.json()).job.status).toBe("failed");
    expect(job(id).status).toBe("failed");
    expect(outcome(id)).toBe("failed");
    expect(ledger(id)).toBe("released");
    await request("/api/video/jobs/" + id);
    await submit(makeVideo(id));
    expect(providerCalls).toHaveLength(1);
    expect(balance()).toBe(amount);
  });

  it.each([
    ["duration", { duration: 7 }],
    ["sound", { generateAudio: false }],
    ["shape", { aspectRatio: "16:9" }],
    ["resolution", { resolution: "1080p" }],
  ])("releases a mismatching %s delivery through the original job", async (kind, settings) => {
    const id = "unmatched-video-" + kind;
    const before = balance();
    const order = makeVideo(id, settings);
    reply(output(id, "pending"));
    const first = await (await submit(order)).json();
    expect(first.creditReceipt).toMatchObject({ status: "reserved", credits: 0 });
    expect(balance()).toBe(Number(before) - order.acceptedCredits);
    providerResponses.set(id, [Response.json({ id, status: "completed", usage: { cost: 0.41 } })]);
    // The queued order retains the terms that were in force at admission.
    env.REEL_MODEL_ROLLOUT = "previous";
    const path = "/api/video/jobs/" + id;
    const result = await (await request(path)).json();
    expect(result.job).toMatchObject({ id, status: "failed", error: VIDEO_DELIVERY_MISMATCH, canRecover: false });
    expect(result).not.toHaveProperty("asset");
    expect(result.creditReceipt).toEqual({ id: first.creditReceipt.id, status: "released", credits: 0 });
    expect(job(id).result_asset_id).toBeNull();
    expect(outcome(id)).toBe("failed");
    expect(ledger(id)).toBe("released");
    expect(sqlite.prepare("SELECT cost_usd FROM ai_provider_usage WHERE invocation_id=?").all(details(id).invocationId))
      .toEqual([{ cost_usd: 0.41 }]);
    expect(sqlite.prepare("SELECT id FROM assets WHERE id=?").get("video-" + id)).toBeUndefined();
    expect(sqlite.prepare("SELECT id FROM ai_provenance_records WHERE entity_id=?").get("video-" + id)).toBeUndefined();
    expect([...objects.keys()].some(key => key.includes("video-" + id + "."))).toBe(false);
    expect((await request(path + "/recover", { method: "POST" })).ok).toBe(false);
    expect((await (await request(path)).json()).creditReceipt).toEqual(result.creditReceipt);
    expect((await (await submit(order)).json()).creditReceipt).toEqual(result.creditReceipt);
    expect(providerCalls).toHaveLength(3);
    expect(balance()).toBe(before);
  });

  it("releases a full-duration order whose audio edit reaches only the final 100 ms", async () => {
    const id = "unmatched-video-partial-audio";
    const before = balance();
    const order = makeVideo(id);
    const file = testVideo.slice();
    const bytes = Buffer.from(file.buffer);
    // 41,024 media ticks at 8 kHz, with the original five-second edit span.
    bytes.writeUInt32BE(40224, bytes.lastIndexOf("elst") + 16);
    reply(output(id, "pending"));
    const first = await (await submit(order)).json();
    providerResponses.set(id, [output(id)]);
    providerResponses.set(id + "/content?index=0", [new Response(file, { headers: { "content-type": "video/mp4" } })]);
    const path = "/api/video/jobs/" + id;
    const result = await (await request(path)).json();
    expect(providerResponses.get(id + "/content?index=0")).toHaveLength(0);
    expect(result.job).toMatchObject({ status: "failed", error: VIDEO_DELIVERY_MISMATCH });
    expect(result.creditReceipt).toEqual({ id: first.creditReceipt.id, status: "released", credits: 0 });
    expect(result).not.toHaveProperty("asset");
    expect((await (await submit(order)).json()).creditReceipt).toEqual(result.creditReceipt);
    expect(providerCalls).toHaveLength(3);
    expect(balance()).toBe(before);
  });

  it("does not deliver an invalid MP4 from an immediate completion", async () => {
    const id = "unreadable-video";
    const before = balance();
    reply(Response.json({ id, status: "completed" }));
    providerResponses.set(id + "/content", [new Response("invalid media", {
      headers: { "content-type": "video/mp4" },
    })]);
    const result = await (await submit(makeVideo(id))).json();
    expect(result.job).toMatchObject({ status: "failed", error: VIDEO_DELIVERY_MISMATCH });
    expect(result.creditReceipt.status).toBe("released");
    expect(result).not.toHaveProperty("asset");
    expect(outcome(id)).toBe("failed");
    expect(balance()).toBe(before);
  });

  it("preserves the original contract on a previously admitted job", async () => {
    const id = "old-queued-frame";
    const order = makeVideo(id);
    reply(output(id, "pending"));
    await submit(order);
    const previous = details(id);
    delete previous.deliveryVersion;
    delete previous.generateAudio;
    delete previous.resolution;
    sqlite.prepare("UPDATE generation_jobs SET payload=? WHERE id=?").run(JSON.stringify(previous), id);
    providerResponses.set(id, [output(id)]);
    const result = await (await request("/api/video/jobs/" + id)).json();
    expect(result.job.status).toBe("completed");
    expect(ledger(id)).toBe("settled");
    expect(result.asset.id).toBe("video-" + id);
  });

  it("uses only the owner's verified saved video and seed, never a competing inherited frame", async () => {
    const id = "saved-video-parent";
    reply(output(id));
    await submit(makeVideo(id, { lastFrameUrl: "https://cdn.example/end", referenceContainsRealPerson: true, realPersonConsentConfirmed: true }));
    expect((await (await request("/api/video/jobs/" + id)).json()).job.continuity.requiresPersonConsent).toBe(true);
    expect(job(id).status).toBe("completed");
    expect(ledger(id)).toBe("settled");
    expect(providerCalls.at(-1)?.url).toBe(origin + id + "/content?index=0");
    const amount = balance();
    const settings = { continuitySourceJobId: id, duration: 4, generateAudio: false };
    const optIn = { ...settings, referenceContainsRealPerson: true, realPersonConsentConfirmed: true };
    expect((await submit(makeVideo("continue-unattested", settings))).status).toBe(422);
    expect((await submit(makeVideo("continue-conflict", { ...optIn, lastFrameUrl: "https://cdn.example/last" }))).status).toBe(422);
    expect((await request("/api/video/jobs", { body: makeVideo("continue-foreign", optIn), owner: "foreign@example.com" })).status).toBe(422);
    sqlite.prepare("UPDATE generation_jobs SET brand_id='another' WHERE id=?").run(id);
    expect((await submit(makeVideo("continue-wrong-brand", optIn))).status).toBe(422);
    expect((await submit(makeVideo(id, optIn))).status).toBe(409);
    sqlite.prepare("UPDATE generation_jobs SET brand_id='default' WHERE id=?").run(id);
    const source = String(sqlite.prepare("SELECT r2_key FROM assets WHERE id=?").get("video-" + id)?.r2_key);
    const saved = objects.get(source)!;
    objects.delete(source);
    expect((await submit(makeVideo("continue-missing-file", optIn))).status).toBe(422);
    saved.bytes[30] ^= 1;
    objects.set(source, saved);
    expect((await submit(makeVideo("continue-changed-file", optIn))).status).toBe(422);
    saved.bytes[30] ^= 1;
    expect(balance()).toBe(amount);
    expect(submitted).toHaveLength(1);
    const child = "saved-video-child";
    reply(output(child, "pending"));
    expect((await submit(makeVideo(child, optIn))).status).toBe(202);
    const sent = submitted[1];
    expect(sent).toMatchObject({ model: ROUTE_MODELS.continuation, seed: details(id).continuitySeed, duration: 4, generate_audio: false });
    expect(sent).not.toHaveProperty("frame_images");
    expect(sent).not.toHaveProperty("task");
    expect(details(child)).toMatchObject({ rootJobId: id, parentJobId: id, sourceAssetId: "video-" + id });
    const [reference] = sent.input_references as { video_url: { url: string } }[];
    const referenceURL = new URL(reference.video_url.url);
    expect(referenceURL.pathname).toBe("/api/video/reference/video-" + id);
    expect((await request(referenceURL.pathname + referenceURL.search, { anonymous: true })).status).toBe(200);
  });

  it("keeps an absent legacy default off, accepts explicit compatible models and never substitutes on error", async () => {
    const amount = balance();
    env.REEL_MODEL_ROLLOUT = "previous";
    for (const pin of ["", "kwaivgi/kling-v3.0-std"]) {
      env.OPENROUTER_VIDEO_MODEL = pin;
      // An expired specialist quote asks the client to refresh even when the
      // old service is down. Check availability separately at its own rate.
      expect((await submit(makeVideo("unlisted-default"))).status).toBe(409);
      expect((await submit({...makeVideo("unlisted-before"), acceptedCredits:undefined})).status).toBe(503);
    }
    expect(providerCalls).toHaveLength(0);
    env.OPENROUTER_VIDEO_MODEL = ROUTE_MODELS.controlledVideo;
    reply(Response.json({error: { message: "provider unavailable" }}, { status: 503 }));
    const retry = { ...makeVideo("explicit-config"), acceptedCredits: undefined };
    expect((await submit(retry)).ok).toBe(false);
    await submit(retry);
    expect(submitted).toHaveLength(1);
    expect(submitted[0].model).toBe(ROUTE_MODELS.controlledVideo);
    expect(balance()).toBe(amount);
    expect(ledger("explicit-config")).toBe("released");
  });
  it("reports standalone and continuation availability separately across owner rollout, rollback and old pins", async () => {
    const read = async () => (await (await request("/api/capabilities")).json()).capabilities;
    expect(await read()).toMatchObject({ videoGeneration: true, videoContinuation: true });
    env.REEL_MODEL_ROLLOUT = "previous";
    expect(await read()).toMatchObject({ videoGeneration: false, videoContinuation: true });
    env.OPENROUTER_VIDEO_MODEL = "kwaivgi/kling-v3.0-std";
    expect(await read()).toMatchObject({ videoGeneration: false });
    env.OPENROUTER_VIDEO_MODEL = ROUTE_MODELS.controlledVideo;
    expect(await read()).toMatchObject({ videoGeneration: true });
    env.REEL_MODEL_ROLLOUT = "all";
    reply(output("all-sound", "pending"));
    await submit(makeVideo("all-sound"));
    expect(submitted[0].model).toBe(ROUTE_MODELS.video);
  });

  it("keeps the previous image route without unlisted parameters and stops on a non-PNG response", async () => {
    env.REEL_MODEL_ROLLOUT = "previous";
    const amount = balance();
    providerResponses.set("images", [Response.json({ data: [{ b64_json: png, media_type: "image/jpeg" }] })]);
    const response = await image({ acceptedCredits: imageCreditCost("2K", false) });
    expect(response.ok).toBe(false);
    expect(submitted[0].model).toBe("qwen/qwen-image-3-pro");
    expect(submitted[0]).not.toHaveProperty("quality");
    expect(submitted[0]).not.toHaveProperty("output_format");
    expect(balance()).toBe(amount);
  });

  it("processes an early signed completion only after a matching registration, once", async () => {
    env.OPENROUTER_WEBHOOK_SECRET = "test-video-event";
    const id = "signed-early-video";
    let resolve!: (response: Response) => void;
    providerResponses.set("videos", [new Promise<Response>(accept => { resolve = accept; })]);
    const cost = 0.41;
    providerResponses.set(id + "?region=primary", [Response.json({
      id, status: "completed", usage: { cost }, unsigned_urls: [origin + id + "/content?index=2"],
    })]);
    const starting = submit(makeVideo(id));
    await vi.waitFor(() => expect(submitted).toHaveLength(1));
    const callback = new URL(String(submitted[0].callback_url));
    const path = callback.pathname + callback.search;
    const body = { type: "video.generation.completed", data: { id, status: "completed" } };
    const t = Math.floor(Date.now()/1000);
    const mac = createHmac("sha256", env.OPENROUTER_WEBHOOK_SECRET).update(t + "," + JSON.stringify(body)).digest("hex");
    const signature = "t=" + t + ",v1=" + mac;
    expect((await request(path, {body, anonymous: true})).status).toBe(401);
    expect((await request(path, {body, signature, anonymous: true})).status).toBe(202);
    expect(job(id).provider_job_id).toBeNull();
    expect(ledger(id)).toBe("reserved");
    const bound = sqlite.prepare(
      "SELECT metadata_json FROM credit_ledger WHERE operation_key=?"
    ).get("video:" + id);
    expect(JSON.parse(String(bound?.metadata_json))).toMatchObject({
      workspaceSha256: createHash("sha256").update(account).digest("hex"),
    });
    expect(String(bound?.metadata_json)).not.toContain(account);
    expect(providerCalls).toHaveLength(1);
    resolve(Response.json({id, polling_url: origin + id + "?region=primary", status: "in_progress"}));
    expect((await (await starting).json()).job.status).toBe("completed");
    expect(outcome(id)).toBe("completed");
    expect(ledger(id)).toBe("settled");
    expect((await request(path, {body, signature, anonymous: true})).status).toBe(200);
    expect(sqlite.prepare(
      "SELECT state, cost_usd FROM ai_provider_usage WHERE invocation_id=? AND stage='video'"
    ).all(details(id).invocationId)).toEqual([{ state: "invoiced", cost_usd: cost }]);
    expect(providerCalls.map(call => call.url)).toEqual([
      origin.slice(0, -1), origin + id + "?region=primary", origin + id + "/content?index=2",
    ]);
  });

  it("will not attach an unrelated early notification or trust an unsigned result", async () => {
    const id = "unsigned-early-video";
    let resolve!: (response: Response) => void;
    providerResponses.set("videos", [new Promise<Response>(accept => { resolve = accept; })]);
    const starting = submit(makeVideo(id));
    await vi.waitFor(() => expect(submitted).toHaveLength(1));
    const callback = new URL(String(submitted[0].callback_url));
    const path = callback.pathname + callback.search;
    const notify = (jobId: string) => request(path, {anonymous: true, body: {
      type: "video.generation.completed", data: {id: jobId, status: "completed"},
    }});
    expect((await notify("different-video")).status).toBe(202);
    resolve(output(id, "pending"));
    expect((await (await starting).json()).job.status).toBe("pending");
    expect(job(id).provider_job_id).toBe(id);
    expect((await notify("different-video")).status).toBe(409);
    expect(providerCalls).toHaveLength(1);
    providerResponses.set(id, [output(id, "cancelled")]);
    expect((await notify(id)).status).toBe(200);
    expect(job(id).status).toBe("failed");
    expect(ledger(id)).toBe("released");
    expect((await notify(id)).status).toBe(200);
    expect(providerCalls).toHaveLength(2);
  });

  it.each(["eu", "us"] as const)("retrieves only the existing %s job on its issued host", async region => {
    const localId = "registered-region-" + region;
    const id = "gen-vid-1789480874-Ab3dEf9hIjKlMnOpQr" + (region === "eu" ? "St" : "Su");
    const regional = origin.replace("openrouter.ai", region + ".openrouter.ai");
    const poll = regional + id + "?queue=active&index=1";
    const content = regional + id + "/content" + (region === "eu" ? "?index=2" : "");
    reply(Response.json({ id, polling_url: poll, status: "pending" }, { status: 202 }));
    providerResponses.set(id + "?queue=active&index=1", [Response.json({
      id, polling_url: poll, status: "completed", usage: { cost: 0.4 },
      ...(region === "eu" ? { unsigned_urls: [content] } : {}),
    })]);
    const initial = Number(balance());
    const body = makeVideo(localId);
    expect((await submit(body)).status).toBe(202);
    expect(ledger(localId)).toBe("reserved");
    expect((await request("/api/video/jobs/" + localId)).ok).toBe(true);
    expect(job(localId).status).toBe("completed");
    expect(ledger(localId)).toBe("settled");
    expect(balance()).toBe(initial - body.acceptedCredits);
    expect((await submit(body)).ok).toBe(true);
    expect(providerCalls).toEqual([
      {method:"POST",url:origin.slice(0,-1)},
      {method:"GET",url:poll},
      {method:"GET",url:content},
    ]);
  });

  it("refuses a switch of the issued polling origin without starting another generation", async () => {
    const id = "gen-vid-1789480874-Ab3dEf9hIjKlMnOpQrSv";
    const localId = "regional-stays-bound";
    const poll = origin + id;
    reply(Response.json({id,status:"pending",polling_url:poll},{status:202}));
    expect((await submit(makeVideo(localId))).status).toBe(202);
    providerResponses.set(id,[
      Response.json({id,status:"completed",polling_url:poll.replace("openrouter.ai","eu.openrouter.ai")}),
      Response.json({id,status:"cancelled",polling_url:poll}),
    ]);
    expect((await request("/api/video/jobs/" + localId)).status).toBe(502);
    expect(ledger(localId)).toBe("reserved");
    expect((await request("/api/video/jobs/" + localId)).ok).toBe(true);
    expect(ledger(localId)).toBe("released");
    expect(providerCalls.map(call => call.url)).toEqual([origin.slice(0,-1),poll,poll]);
  });

  it("refuses the wrong region, job or origin for issued video downloads", async () => {
    const id = "gen-vid-1789480874-Ab3dEf9hIjKlMnOpQrSw";
    const localId = "regional-stays-on-download";
    const poll = origin.replace("openrouter.ai","eu.openrouter.ai") + id;
    const other = origin.replace("openrouter.ai","us.openrouter.ai") + id + "/content";
    reply(Response.json({id,status:"completed",polling_url:poll,unsigned_urls:[other]}));
    await submit(makeVideo(localId));
    expect(ledger(localId)).toBe("released");
    expect(providerCalls).toEqual([{method:"POST",url:origin.slice(0,-1)}]);
  });

  it("does not follow a foreign polling host, crossed job or invalid content URL", async () => {
    const amount = balance();
    for (const [label, url] of [
      ["foreign", "https://another.example/api/v1/videos/foreign"],
      ["crossed", origin + "different-job"], ["path", origin + "../chat"],
    ]) {
      const id = "bad-poll-" + label;
      reply(Response.json({ id, status: "pending", polling_url: url }));
      expect((await submit(makeVideo(id))).ok).toBe(false);
      expect(ledger(id)).toBe("released");
      expect(outcome(id)).toBe("failed");
    }
    const id = "bad-download-url";
    reply(Response.json({ id, status: "completed", unsigned_urls: ["https://another.example/content"] }));
    await submit(makeVideo(id));
    expect(ledger(id)).toBe("released");
    expect(balance()).toBe(amount);
    expect(providerCalls.every(call => call.method === "POST" && call.url === origin.slice(0, -1))).toBe(true);
  });

  it("releases a submission with a missing ID and never starts another request from a late callback", async () => {
    const id = "no-provider-identity";
    const amount = balance();
    reply(Response.json({status: "pending"}));
    expect((await submit(makeVideo(id))).status).toBe(502);
    const callback = new URL(String(submitted[0].callback_url));
    await request(callback.pathname + callback.search, {body: {data: { id }}, anonymous: true});
    expect(outcome(id)).toBe("failed");
    expect(job(id).status).toBe("failed");
    expect(job(id).provider_job_id).toBeNull();
    expect(balance()).toBe(amount);
    expect(providerCalls).toHaveLength(1);
  });
  it("can still continue an older clip after rollback and will not resubmit it", async () => {
    const id = "video-history";
    reply(output(id));
    const input = makeVideo(id);
    await submit(input);
    const saved = details(id);
    delete saved.requestHash;
    delete saved.generateAudio;
    saved.model = "kwaivgi/kling-v3.0-std";
    sqlite.prepare("UPDATE generation_jobs SET payload=? WHERE id=?").run(JSON.stringify(saved), id);
    env.REEL_MODEL_ROLLOUT = "previous";
    expect((await submit(input)).status).toBe(202);
    const next = "history-continued";
    reply(output(next, "pending"));
    expect((await submit(makeVideo(next, { continuitySourceJobId: id }))).status).toBe(202);
    expect(submitted).toHaveLength(2);
    expect(submitted[1]).toMatchObject({
      model: ROUTE_MODELS.continuation, seed: saved.continuitySeed,
    });
    expect(details(next).rootJobId).toBe(id);
  });

  it("unwinds a lost registration once without attaching a late callback", async () => {
    const id = "registration-timeout";
    const amount = balance();
    let resolve!: (response: Response) => void;
    providerResponses.set("videos", [new Promise<Response>(accept => { resolve = accept; })]);
    const starting = submit(makeVideo(id));
    await vi.waitFor(() => expect(submitted).toHaveLength(1));
    sqlite.prepare("UPDATE generation_jobs SET created_at=? WHERE id=?").run("2020-01-01T00:00:00Z", id);
    expect((await (await request("/api/video/jobs/" + id)).json()).job.status).toBe("failed");
    resolve(output(id, "pending"));
    expect((await starting).ok).toBe(false);
    expect(job(id).provider_job_id).toBeNull();
    expect(outcome(id)).toBe("failed");
    expect(ledger(id)).toBe("released");
    expect(balance()).toBe(amount);
    expect(providerCalls).toHaveLength(1);
  });
  describe("gated reference image edits", () => {
    const jpeg = "/9j/4AAQSkZJRgABAgAAAQABAAD//gAQTGF2YzYyLjI4LjEwMQD/2wBDAAgEBAQEBAUFBQUFBQYGBgYGBgYGBgYGBgYHBwcICAgHBwcGBgcHCAgICAkJCQgICAgJCQoKCgwMCwsODg4RERT/xABNAAEBAAAAAAAAAAAAAAAAAAAABwEBAQEAAAAAAAAAAAAAAAAAAAUHEAEAAAAAAAAAAAAAAAAAAAAAEQEAAAAAAAAAAAAAAAAAAAAA/8AAEQgAIAAwAwEiAAIRAAMRAP/aAAwDAQACEQMRAD8AjgDf0oAAAAAAAAAB/9k=";
    const path = "/api/ai/image-edit";
    const owner = "owner@example.com";
    const bytes = (value: string) => new Uint8Array(Buffer.from(value, "base64"));
    const hash = (value: Uint8Array) => createHash("sha256").update(value).digest("hex");
    const prepare = async (label: string, value = jpeg, type = "image/jpeg") => {
      const file = bytes(value);
      const key = "users/" + encodeURIComponent(owner) + "/assets/" + label + "/original";
      const metadata = { httpMetadata: {contentType: type}, customMetadata: {owner} };
      await BUCKET.put(key, file, metadata);
      sqlite.prepare("INSERT INTO assets(id,owner_email,name,kind,content_type,bytes,r2_key,created_at) VALUES(?,?,?,'image',?,?,?,?)")
        .run(label, owner, "Library original", type, file.length, key, new Date().toISOString());
      return { file, key, request: {
        ...consent, prompt: "Change the background to warm ochre", resolution: "1K", aspectRatio: "1:1",
        assetName: "Revised", requestId: "edit-library-" + label, sourceAssetId: label,
        sourceSha256: hash(file), acceptedCredits: 20, editConfirmed: true,
      }};
    };
    const generated = (b64_json: string, media_type: string) =>
      Response.json({data:[{b64_json, media_type}]});
    beforeEach(() => { env.REEL_IMAGE_EDITS = "enabled"; });
    afterEach(() => { env.REEL_IMAGE_EDITS = ""; });

    it.each(["ordinary", "marking", "premium"] as const)(
      "marks only the terminal %s image preflight rejection so a new order can proceed",
      async kind => {
        const { request: edit } = await prepare("preflight-" + kind);
        const first = crypto.randomUUID();
        const send = (requestId: string, recoverOnly = false) => {
          const order = { requestId, ...(recoverOnly ? { recoverOnly: true } : {}) };
          return kind === "premium" ? request(path, {body: { ...edit, ...order }}) : image(order);
        };
        const before = balance(), rows = charges();
        const original = { ...env };
        try {
          if (kind === "ordinary") env.OPENROUTER_API_KEY = "";
          if (kind === "marking") env.AI_PROVENANCE_SIGNING_KEY = "";
          if (kind === "premium") env.REEL_IMAGE_EDITS = "";
          const response = await send(first);
          expect(response.status).toBe(503);
          const failure = await response.json();
          expect(failure.previousRequestFailed).toBe(true);
          expect(failure.creditReceipt).toBeUndefined();
        } finally {
          Object.assign(env, original);
        }
        const cached = await send(first, true);
        expect(cached.status).toBe(503);
        expect((await cached.json()).previousRequestFailed).toBe(true);
        expect(submitted).toHaveLength(0);
        expect(charges()).toBe(rows);
        expect(balance()).toBe(before);
        const png = kind === "premium" ? testPng(1024, 1024) : testPng(1536, 2048);
        providerResponses.set("images", [generated(png,"image/png")]);
        const nextId = crypto.randomUUID();
        const next = await send(nextId);
        expect(next.status).toBe(201);
        const success = await next.json();
        expect(success.previousRequestFailed).toBeUndefined();
        expect(success.creditReceipt.status).toBe("settled");
        expect((await (await send(nextId, true)).json()).asset.id).toBe(success.asset.id);
        expect(submitted).toHaveLength(1);
        expect(Number(before) - Number(balance())).toBe(kind === "premium" ? 20 : 10);
      }
    );

    it("is a separate opt-in, never calls a model on selection, stale quotes, unsupported controls or missing consent", async () => {
      const { request: body } = await prepare("image-gates");
      const initial = charges();
      env.REEL_IMAGE_EDITS = "";
      expect((await (await request("/api/capabilities")).json()).capabilities.imageEditing).toBe(false);
      expect((await request(path, {body})).status).toBe(503);
      env.REEL_IMAGE_EDITS = "enabled";
      env.REEL_MODEL_ROLLOUT = "previous";
      expect((await request(path, { body: {...body,requestId:crypto.randomUUID()} })).status).toBe(503);
      env.REEL_MODEL_ROLLOUT = "owner";
      expect((await (await request("/api/capabilities")).json()).capabilities.imageEditing).toBe(true);
      expect((await request("/api/ai/image", {body})).status).toBe(422);
      expect((await request(path, {body:{...body,requestId:undefined}})).status).toBe(422);
      for (const patch of [
        {acceptedCredits:5}, {acceptedCredits:undefined}, {resolution:"2K"}, {acceptedCredits:"20"},
      ]) expect((await request(path, {body:{...body,requestId:crypto.randomUUID(),...patch}})).status).toBe(409);
      for (const patch of [
        {editConfirmed:false}, {rightsConfirmed:false}, {referenceContainsRealPerson:true},
        {sourceSha256:undefined}, {input_references:[]}, {sourceAssetId:undefined},
        {resolution:"4K"}, {sourceUrl:"https://cdn.example/file.jpg"}, {model:"other/model"},
      ]) expect((await request(path, {body:{...body,requestId:crypto.randomUUID(),...patch}})).status).toBe(422);
      expect(providerCalls).toHaveLength(0);
      expect(charges()).toBe(initial);
    });

    it("verifies the user's own preview and source bytes, Library scope, actual type and size before the hold", async () => {
      const {request: body, key} = await prepare("image-identity");
      const initial = charges();
      const next = () => ({...body,requestId:crypto.randomUUID()});
      sqlite.prepare("UPDATE assets SET brand_id='other' WHERE id=?").run(body.sourceAssetId);
      expect((await request(path, {body:next()})).status).toBe(422);
      sqlite.prepare("UPDATE assets SET brand_id='default',owner_email='other@example.com' WHERE id=?").run(body.sourceAssetId);
      expect((await request(path, {body:next()})).status).toBe(422);
      sqlite.prepare("UPDATE assets SET owner_email=? WHERE id=?").run(owner,body.sourceAssetId);
      expect((await request(path, {body:{...next(),sourceSha256:"f".repeat(64)}})).status).toBe(409);
      const bad = await prepare("image-crossed-mime",jpeg,"image/png");
      expect((await request(path, { body:bad.request })).status).toBe(422);
      const swapped = await prepare("image-swapped");
      const crossedKey = key + "-unrelated";
      objects.set(crossedKey, objects.get(key)!);
      sqlite.prepare("UPDATE assets SET r2_key=? WHERE id=?").run(crossedKey,swapped.request.sourceAssetId);
      expect((await request(path, {body:swapped.request})).status).toBe(422);
      const changed = await prepare("image-broken",png.slice(0,-12),"image/png");
      expect((await request(path, {body:changed.request})).status).toBe(422);
      const empty = await prepare("image-stock");
      sqlite.prepare("UPDATE assets SET r2_key='users/stock/media' WHERE id=?").run(empty.request.sourceAssetId);
      expect((await request(path, {body:empty.request})).status).toBe(422);
      sqlite.prepare("UPDATE assets SET bytes=9000000 WHERE id=?").run(body.sourceAssetId);
      expect((await request(path, {body:next()})).status).toBe(422);
      sqlite.prepare("UPDATE assets SET bytes=? WHERE id=?").run(bytes(jpeg).length, body.sourceAssetId);
      objects.delete(key);
      expect((await request(path, {body:next()})).status).toBe(422);
      expect(providerCalls).toHaveLength(0);
      expect(charges()).toBe(initial);
    });

    it("sends a single inline reference, retains both originals, marks PNG and JPEG, and never charges twice", async () => {
      const {request: body, key, file} = await prepare("image-output");
      const start = Number(balance());
      providerResponses.set("images", [generated(png,"image/png"), generated("data:image/jpeg;base64,"+testJpeg2K,"image/jpeg")]);
      const first = await request(path, {body: {...body,referenceContainsRealPerson:true,realPersonConsentConfirmed:true}});
      expect(first.status).toBe(201);
      const result = await first.json();
      expect(result.asset).toMatchObject({
        contentType:"image/png", name:"Revised.png", provenance:{origin:"ai-manipulated", marking:{status:"verified"}},
      });
      expect(submitted).toEqual([{
        model:ROUTE_MODELS.advancedImage, prompt:body.prompt, n:1, resolution:"1K", aspect_ratio:"1:1",
        provider:{allow_fallbacks:false,data_collection:"deny"},
        input_references:[{type:"image_url",image_url:{url:"data:image/jpeg;base64,"+jpeg}}],
      }]);
      const source = await request(result.asset.url,{anonymous:true});
      const originalCopy = new Uint8Array(await source.arrayBuffer());
      const next = {...body,requestId:crypto.randomUUID(),resolution:"2K",acceptedCredits:40,
        sourceAssetId:result.asset.id,sourceSha256:hash(originalCopy)};
      expect((await request(path, {body:next})).status).toBe(422);
      const authorized = {...next,requestId:crypto.randomUUID(),referenceContainsRealPerson:true,realPersonConsentConfirmed:true};
      const follow = await request(path,{body:authorized});
      expect(follow.status).toBe(201);
      const final = await follow.json();
      expect(final.asset).toMatchObject({
        contentType:"image/jpeg",name:"Revised.jpg",provenance:{origin:"ai-manipulated",marking:{status:"verified"}},
      });
      expect(submitted[1].input_references).toEqual([{type:"image_url",image_url:{url:"data:image/png;base64,"+png}}]);
      const delivery = await request(final.asset.url,{anonymous:true});
      const verified = inspectMediaProvenanceMarker(await delivery.arrayBuffer());
      expect(verified?.method).toBe("jpeg-comment");
      expect(new Uint8Array(verified!.unmarkedBytes)).toEqual(bytes(testJpeg2K));
      expect(final.asset).toMatchObject({width:2048,height:2048});
      expect(objects.get(key)?.bytes).toEqual(file);
      expect(new Uint8Array(await (await request(result.asset.url,{anonymous:true})).arrayBuffer())).toEqual(originalCopy);
      env.REEL_IMAGE_EDITS = "";
      expect((await (await request(path,{body:authorized})).json()).asset.id).toBe(final.asset.id);
      expect((await request(path,{body:{...authorized,prompt:"another edit"}})).status).toBe(409);
      expect(submitted).toHaveLength(2);
      expect(balance()).toBe(start-60);
      expect(sqlite.prepare("SELECT model,metadata_json FROM ai_provenance_records WHERE entity_id=?").get(final.asset.id)).toMatchObject({
        model: ROUTE_MODELS.advancedImage,metadata_json:expect.stringContaining(result.asset.id),
      });
    });

    it("rejects unaltered and unsupported output, releases the hold and preserves the source", async () => {
      const {request: body,key,file} = await prepare("image-invalid-output");
      const before = balance();
      providerResponses.set("images", [
        generated(jpeg,"image/jpeg"), generated(png,"image/webp"), generated(jpeg.slice(0,-8),"image/jpeg"),
        generated("data:image/webp;base64,"+jpeg,"image/jpeg"), generated("!","image/png"),
      ]);
      for (const code of [422,502,502,502,502]) {
        const input = {...body,requestId:crypto.randomUUID()};
        expect((await request(path,{body:input})).status).toBe(code);
        expect((await request(path,{body:input})).status).toBe(code);
      }
      expect(submitted).toHaveLength(5);
      expect(balance()).toBe(before);
      expect(objects.get(key)?.bytes).toEqual(file);
    });
  });
});
