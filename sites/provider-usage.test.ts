import { specialistRoute } from "./model-policy";
import { readMeterRoute } from "./provider-usage-route";
import { DatabaseSync } from "node:sqlite";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  providerExchange,
  providerUsage,
  settleVideoUsage,
  USAGE_TABLE,
} from "./provider-usage";
import { readAnalysisCompletion } from "./analyzer-request";
import { readMusicAudio } from "./music-generation";
import { ROUTE_MODELS } from "../contracts/model-plan";

let sql: DatabaseSync;
type DB = Parameters<typeof providerExchange>[0];
const db = {
  prepare(statement: string) {
    return {
      bind(...args: (string | number | null)[]) {
        return {
          run: async () => ({
            success: sql.prepare(statement).run(...args).changes > 0,
          }),
        };
      },
    };
  },
} as unknown as DB;
const results = () =>
  sql.prepare("SELECT * FROM ai_provider_usage ORDER BY rowid").all();
const invocation = {
  id: "attempt",
  model: ROUTE_MODELS.source,
  provider: "OpenRouter",
};
const usage = {
  prompt_tokens: 100,
  completion_tokens: 50,
  total_tokens: 150,
  prompt_tokens_details: { cached_tokens: 62, cache_write_tokens: 4 },
  completion_tokens_details: { reasoning_tokens: 19 },
  cost: 0.000123,
  cost_details: { upstream_inference_cost: 0.123 },
};
const stream = (...frames: unknown[]) =>
  new Response(
    frames
      .map(
        f => "data: " + (typeof f === "string" ? f : JSON.stringify(f)) + "\n\n"
      )
      .join(""),
    { headers: { "Content-Type": "text/event-stream" } }
  );

beforeEach(() => {
  sql = new DatabaseSync(":memory:");
  sql.exec(USAGE_TABLE);
});
afterEach(() => {
  sql.close();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("physical provider receipts", () => {
  describe("private reconciliation with the provider's activity export", () => {
    const sample = "gen-1798761600-AbCdEFghIJklMNopQrST";
    const job = "gen-vid-1789480874-Ab3dEf9hIjKlMnOpQrSt";
    const receipt = async (id: string) => {
      const bytes = await crypto.subtle.digest(
        "SHA-256",
        new TextEncoder().encode(id)
      );
      return Array.from(new Uint8Array(bytes), x =>
        x.toString(16).padStart(2, "0")
      ).join("");
    };
    it.each([
      ["only job", undefined, undefined, undefined, null, null],
      ["header", sample, undefined, undefined, sample, null],
      ["explicit job match", undefined, undefined, job, job, null],
      ["terminal ID", undefined, undefined, sample, sample, null],
      ["matching", sample, sample, sample, sample, null],
      ["conflicting header", job, undefined, sample, null, 1],
      ["conflicting POST", sample, job, sample, null, 1],
      ["malformed final", sample, undefined, " " + sample, null, 1],
      ["malformed header", "wrong", undefined, sample, null, 1],
    ] as const)(
      "distinguishes video job IDs from generation evidence (%s)",
      async (_, header, posted, final, target, blocked) => {
        vi.stubGlobal(
          "fetch",
          vi.fn().mockResolvedValue(
            Response.json(
              {
                id: job,
                generation_id: posted,
                status: "pending",
              },
              {
                status: 202,
                headers: header ? { "x-generation-id": header } : {},
              }
            )
          )
        );
        await providerExchange(db, invocation, "video", "hold", async send =>
          (await send("https://unused.invalid")).json()
        );
        expect(results()).toHaveLength(1);
        await settleVideoUsage(db, invocation.id, {
          id: job,
          generation_id: final,
          status: "completed",
          usage: { cost: 0.4 },
        });
        await settleVideoUsage(db, invocation.id, {
          id: job,
          generation_id: blocked ? sample : final,
          usage: { cost: 0.65 },
        });
        expect(results()[0]).toMatchObject({
          generation_sha256: target ? await receipt(target) : null,
          generation_conflict: blocked,
          state: "invoiced",
          cost_usd: 0.4,
        });
        expect(JSON.stringify(results())).not.toContain(job);
        expect(JSON.stringify(results())).not.toContain(sample);
      }
    );
    it("keeps a late video reference without inferring cost or permitting later contradictions", async () => {
      vi.stubGlobal(
        "fetch",
        vi.fn().mockResolvedValue(Response.json({ id: job, status: "pending" }))
      );
      await providerExchange(db, invocation, "video", "hold", async send =>
        (await send("https://unused.invalid")).json()
      );
      await settleVideoUsage(db, invocation.id, { generation_id: sample });
      expect(results()[0]).toMatchObject({
        generation_sha256: await receipt(sample),
        cost_usd: null,
        state: "received",
      });
      await settleVideoUsage(db, invocation.id, { usage: { cost: 0 } });
      await settleVideoUsage(db, invocation.id, { generation_id: job });
      await settleVideoUsage(db, invocation.id, { generation_id: sample });
      expect(results()[0]).toMatchObject({
        generation_sha256: null,
        generation_conflict: 1,
        cost_usd: 0,
        state: "invoiced",
      });
    });
    it.each(["", "tts-", "stt-", "img-", "vid-"])(
      "records a content-free exact match for %s response headers without inspecting binary content",
      async kind => {
        const generation = sample.replace("gen-", "gen-" + kind);
        const headers = { "X-Generation-Id": generation };
        vi.stubGlobal(
          "fetch",
          vi.fn().mockResolvedValue(new Response("wave bytes", { headers }))
        );
        const result = await providerExchange(
          db,
          invocation,
          "speak",
          "hold",
          async send => (await send("https://unused.invalid")).text()
        );
        expect(result).toBe("wave bytes");
        expect(results()[0]).toMatchObject({
          generation_sha256: await receipt(generation),
          cost_usd: null,
        });
        expect(JSON.stringify(results())).not.toContain(generation);
      }
    );
    it("keeps a unique frame ID through a dropped stream and never uses generated content", async () => {
      const other = sample.replace("Cd", "Dc");
      vi.stubGlobal(
        "fetch",
        vi.fn().mockResolvedValue(
          stream(
            {
              id: sample,
              choices: [
                { delta: { content: JSON.stringify({ id: other, usage }) } },
              ],
            },
            { id: sample, choices: [] }
          )
        )
      );
      await expect(
        providerExchange(
          db,
          invocation,
          "footage",
          "hold",
          async (send, observe) =>
            readAnalysisCompletion(
              await send("https://unused.invalid"),
              new AbortController().signal,
              observe
            )
        )
      ).rejects.toThrow("incomplete");
      expect(results()[0]).toMatchObject({
        generation_sha256: await receipt(sample),
        state: "failed",
        cost_usd: null,
      });
      expect(JSON.stringify(results())).not.toContain(sample);
    });
    it.each([
      [sample, undefined, true],
      [undefined, sample, true],
      [sample, sample, true],
      [sample, sample.replace("Cd", "Dc"), false],
      ["customer-stated-generation", undefined, false],
      [undefined, "gen-1234-stuff", false],
      [undefined, sample + "x", false],
      [undefined, undefined, false],
    ] as const)(
      "checks header %s and envelope %s before joining",
      async (header, id, valid) => {
        const headers = new Headers();
        if (header) headers.set("X-Generation-Id", header);
        const envelope = {
          id,
          usage,
          choices: [{ message: { content: JSON.stringify({ id: sample }) } }],
        };
        vi.stubGlobal(
          "fetch",
          vi.fn().mockResolvedValue(Response.json(envelope, { headers }))
        );
        await providerExchange(db, invocation, "script", "hold", async send =>
          (await send("https://unused.invalid")).json()
        );
        expect(results()[0]).toMatchObject({
          generation_sha256: valid ? await receipt(sample) : null,
          cost_usd: usage.cost,
        });
        expect(JSON.stringify(results())).not.toContain(sample);
      }
    );
  });

  it.each([
    "other/similar",
    "qwen/qwen3.8-omni-flash-20",
    "qwen/qwen3.8-omni-flash-20261221-pro",
  ])(
    "refuses an unrequested substitution %s even if the last chunk names the requested model",
    async model => {
      vi.stubGlobal(
        "fetch",
        vi
          .fn()
          .mockResolvedValue(
            stream(
              { model, choices: [{ delta: { content: "{}" } }] },
              { choices: [{ finish_reason: "stop" }] },
              { choices: [], model: invocation.model, usage },
              "[DONE]"
            )
          )
      );
      await expect(
        providerExchange(
          db,
          invocation,
          "footage",
          "hold-A",
          async (send, observe) =>
            readAnalysisCompletion(
              await send("https://unused.invalid/"),
              new AbortController().signal,
              observe
            )
        )
      ).rejects.toThrow("did not match");
      expect(fetch).toHaveBeenCalledOnce();
      expect(results()).toEqual([
        expect.objectContaining({
          state: "failed",
          http_status: 200,
          model_match: 0,
          cost_usd: usage.cost,
        }),
      ]);
    }
  );
  it("does not turn a failed measurement into a second customer charge or a replay", async () => {
    sql.exec("DROP TABLE ai_provider_usage");
    const alarm = vi.spyOn(console, "warn").mockImplementation(() => {});
    vi.stubGlobal(
      "fetch",
      vi
        .fn()
        .mockResolvedValue(
          Response.json({ private: "user supplied text", usage })
        )
    );
    const result = await providerExchange(
      db,
      invocation,
      "footage",
      "hold-A",
      async send => (await send("https://unused.invalid/")).json()
    );
    expect(result).toHaveProperty("usage");
    expect(fetch).toHaveBeenCalledOnce();
    expect(alarm).toHaveBeenCalledOnce();
    expect(JSON.stringify(alarm.mock.calls)).not.toContain(
      "user supplied text"
    );
  });
  it("counts a final usage-only SSE frame exactly once, with no payload or credentials", async () => {
    const media = "private-recording";
    const fetch = vi.fn().mockResolvedValue(
      stream(
        {
          provider: "Alibaba",
          model: invocation.model + "-20260918",
          choices: [{ delta: { content: "{}", reasoning: media } }],
        },
        { choices: [{ finish_reason: "stop" }] },
        { choices: [], usage, provider: "someone@" + media, user: media },
        "[DONE]"
      )
    );
    vi.stubGlobal("fetch", fetch);
    const payload = await providerExchange(
      db,
      invocation,
      "footage",
      "hold-A",
      async (send, observe) =>
        readAnalysisCompletion(
          await send("https://unused.invalid/" + media),
          new AbortController().signal,
          observe
        )
    );
    expect(payload).toEqual({ choices: [{ message: { content: "{}" } }] });
    expect(fetch).toHaveBeenCalledOnce();
    expect(results()).toEqual([
      expect.objectContaining({
        stage: "footage",
        invocation_id: "attempt",
        reservation_id: "hold-A",
        state: "received",
        http_status: 200,
        model_match: 1,
        upstream: "alibaba",
        prompt_tokens: 100,
        completion_tokens: 50,
        cache_read_tokens: 62,
        cache_write_tokens: 4,
        reasoning_tokens: 19,
        cost_usd: 0.000123,
      }),
    ]);
    expect(JSON.stringify(results())).not.toContain(media);
  });
  it("retains reported charges for a broken stream, HTTP rejection and unavailable transport separately", async () => {
    vi.stubGlobal(
      "fetch",
      vi
        .fn()
        .mockResolvedValueOnce(stream({ choices: [], usage }))
        .mockResolvedValueOnce(new Response("", { status: 402 }))
        .mockRejectedValueOnce(new Error("network"))
    );
    const incomplete = providerExchange(
      db,
      invocation,
      "execute",
      "hold",
      async (send, observe) =>
        readAnalysisCompletion(
          await send("https://unused.invalid"),
          new AbortController().signal,
          observe
        )
    );
    await expect(incomplete).rejects.toThrow("incomplete");
    await providerExchange(db, invocation, "repair", "hold", send =>
      send("https://unused.invalid")
    );
    await expect(
      providerExchange(db, invocation, "repair", "hold", send =>
        send("https://unused.invalid")
      )
    ).rejects.toThrow("network");
    expect(results().map(r => [r.http_status, r.state, r.cost_usd])).toEqual([
      [200, "failed", usage.cost],
      [402, "failed", null],
      [null, "failed", null],
    ]);
    expect(new Set(results().map(r => r.id)).size).toBe(3);
  });
  it("keeps the original success independent of receipt storage", async () => {
    sql.exec("DROP TABLE ai_provider_usage");
    const log = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    vi.stubGlobal(
      "fetch",
      vi
        .fn()
        .mockResolvedValue(Response.json({ private: "test-content", usage }))
    );
    const result = await providerExchange(
      db,
      invocation,
      "copy",
      "hold",
      async send => (await send("https://unused.invalid")).json()
    );
    expect(result).toHaveProperty("usage.cost", usage.cost);
    expect(log).toHaveBeenCalledOnce();
    expect(JSON.stringify(log.mock.calls)).not.toContain("test-content");
  });
  it("skips a preflight failure, and refuses an accidental second call", async () => {
    const fetch = vi.fn().mockResolvedValue(new Response("audio"));
    vi.stubGlobal("fetch", fetch);
    await expect(
      providerExchange(db, invocation, "speak", undefined, async () => {
        throw new Error("cancel");
      })
    ).rejects.toThrow("cancel");
    expect(results()).toEqual([]);
    await expect(
      providerExchange(db, invocation, "speak", undefined, async send => {
        await send("https://unused.invalid");
        return send("https://unused.invalid");
      })
    ).rejects.toThrow("retry");
    expect(fetch).toHaveBeenCalledOnce();
    expect(results()).toHaveLength(1);
  });
  it("distinguishes an explicit zero from missing data or fields inside generated text", () => {
    expect(
      providerUsage({ usage: { cost: 0, prompt_tokens: 0 } })
    ).toMatchObject({ cost: 0, input: 0, output: null });
    expect(
      providerUsage({
        choices: [{ message: { content: JSON.stringify({ usage }) } }],
      }).cost
    ).toBeNull();
    expect(
      providerUsage({
        usage: { cost: -2, input_tokens: 0.02, output_tokens: "5" },
      })
    ).toMatchObject({ cost: null, input: null, output: null });
    expect(
      providerUsage({
        usage: {
          input_tokens: 7,
          output_tokens: 8,
          input_tokens_details: { cached_tokens: 2 },
          output_tokens_details: { reasoning_tokens: 4 },
        },
      })
    ).toMatchObject({ input: 7, output: 8, read: 2, reasoning: 4 });
    for (const cost of [undefined, null, "", false, "0", Number.NaN, Infinity])
      expect(providerUsage({ usage: { cost } }).cost).toBeNull();
  });
  it("updates asynchronous video exactly once without double counting a poll or a webhook", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue(Response.json({ id: "external" }))
    );
    await providerExchange(db, invocation, "video", "hold", async send =>
      (await send("https://unused.invalid")).json()
    );
    expect(results()[0].cost_usd).toBeNull();
    await settleVideoUsage(db, "wrong", { usage });
    await settleVideoUsage(db, invocation.id, { status: "completed" });
    expect(results()[0].cost_usd).toBeNull();
    await settleVideoUsage(db, invocation.id, { usage: { cost: 0.4 } });
    await settleVideoUsage(db, invocation.id, { usage: { cost: 0.65 } });
    expect(results()).toEqual([
      expect.objectContaining({ state: "invoiced", cost_usd: 0.4 }),
    ]);
  });
  it("observes the terminal cost of a streamed audio envelope without copying the audio", async () => {
    const seen: (number | null)[] = [];
    const data = await readMusicAudio(
      stream(
        { choices: [{ delta: { audio: { data: "AQID" } } }] },
        { usage: { cost: 0.04 }, choices: [] },
        "[DONE]"
      ),
      frame => seen.push(providerUsage(frame).cost)
    );
    expect(new Uint8Array(data)).toEqual(new Uint8Array([1, 2, 3]));
    expect(seen).toEqual([null, 0.04]);
  });
});

describe("bounded route evidence", () => {
  const endpoint = "https://openrouter.ai/api/v1/chat/completions";
  it.each([
    ["creative-background", "low", "medium", "flex", ["google-ai-studio/flex"]],
    [
      "creative",
      "high",
      "high",
      "default",
      ["google-ai-studio", "google-vertex/global"],
    ],
    ["revise", "low", "low", null, ["moonshotai"]],
    ["footage", "high", "high", null, ["alibaba"]],
  ] as const)(
    "records the final %s wire choice separately from the reported route",
    async (role, requested, effort, tier, only) => {
      const body = {
        ...specialistRoute(role, requested),
        messages: [{ role: "user", content: "private-message" }],
        stream: true,
      };
      const bytes = JSON.stringify(body);
      const returned = body.model + "-20261104";
      vi.stubGlobal(
        "fetch",
        vi
          .fn()
          .mockResolvedValue(
            stream(
              {
                model: returned,
                service_tier: "priority",
                choices: [{ delta: { content: "{}" } }],
              },
              { choices: [{ finish_reason: "stop" }] },
              { choices: [], usage },
              "[DONE]"
            )
          )
      );
      await providerExchange(
        db,
        { ...invocation, model: body.model },
        role === "revise" ? "repair" : role,
        "hold-A",
        async (send, observe, meter) => {
          const sent = meter(body, role);
          expect(sent).toBe(body);
          const response = await send(endpoint, {
            method: "POST",
            body: JSON.stringify(sent),
          });
          return readAnalysisCompletion(
            response,
            new AbortController().signal,
            observe
          );
        }
      );
      expect(fetch).toHaveBeenCalledExactlyOnceWith(endpoint, {
        method: "POST",
        body: bytes,
      });
      expect(results()).toHaveLength(1);
      const row = results()[0];
      expect(row).toMatchObject({
        stage: role === "revise" ? "repair" : role,
        model_match: 1,
        cost_usd: usage.cost,
        reasoning_tokens: 19,
      });
      expect(readMeterRoute(row.route_json)).toEqual({
        endpoint: "chat/completions",
        role,
        request: {
          model: body.model,
          service_tier: tier,
          reasoning: { effort, enabled: null },
          provider: {
            only,
            order: null,
            allow_fallbacks: false,
            require_parameters: true,
            data_collection: "deny",
          },
          stream: true,
        },
        reported: { model: returned, service_tier: "priority" },
      });
      expect(String(row.route_json)).not.toMatch(
        /private|messages|content|max_price/
      );
    }
  );

  it("omits untrusted labels and never reads text, options, signatures or media", async () => {
    const sensitive = vi.fn(() => {
      throw Error("not metering data");
    });
    const body = {
      model: "private-model",
      reasoning: { effort: "private-effort", enabled: false },
      service_tier: "private-tier",
      provider: {
        only: ["moonshotai", "private-provider"],
        order: ["moonshotai"],
        get options() {
          return sensitive();
        },
        max_price: { request: "private-price" },
      },
      get input_audio() {
        return sensitive();
      },
      get messages() {
        return sensitive();
      },
      get callback_url() {
        return sensitive();
      },
    };
    vi.stubGlobal(
      "fetch",
      vi
        .fn()
        .mockResolvedValue(
          Response.json({
            provider: "private-upstream",
            service_tier: "private-response",
            model: body.model,
            usage: { cost: 0 },
          })
        )
    );
    await providerExchange(
      db,
      { ...invocation, model: body.model },
      "legacy",
      undefined,
      async (send, _observe, meter) => {
        expect(meter(body, "private-role" as never)).toBe(body);
        return (
          await send(endpoint + "?private-callback", {
            headers: { Authorization: "private-credential" },
          })
        ).json();
      }
    );
    expect(sensitive).not.toHaveBeenCalled();
    const row = results()[0];
    expect(row.cost_usd).toBe(0);
    expect(readMeterRoute(row.route_json)).toMatchObject({
      endpoint: null,
      role: null,
      request: {
        model: null,
        service_tier: null,
        reasoning: { effort: null, enabled: false },
        provider: { only: null, order: ["moonshotai"] },
      },
      reported: { model: null, service_tier: null },
    });
    expect(JSON.stringify(row)).not.toMatch(
      /private|signature|messages|audio|credential|max_price/
    );
  });

  it("quarantines contradictory observations and preserves one reported cost", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue(
        Response.json({
          id: "gen-1798761600-AbCdEFghIJklMNopQrST",
          model: invocation.model + "-20261104",
          service_tier: "default",
          usage,
        })
      )
    );
    await providerExchange(
      db,
      invocation,
      "footage",
      undefined,
      async (send, observe, meter) => {
        const response = await send(endpoint, {
          method: "POST",
          body: JSON.stringify(meter({ model: invocation.model }, "footage")),
        });
        observe({
          id: "gen-1798761600-AbCdEFghIJklMNopQrSU",
          model: invocation.model,
          service_tier: "flex",
        });
        return response.json();
      }
    );
    expect(results()).toHaveLength(1);
    expect(results()[0]).toMatchObject({
      generation_conflict: 1,
      generation_sha256: null,
      cost_usd: usage.cost,
    });
    expect(readMeterRoute(results()[0].route_json)).toMatchObject({
      request: { model: invocation.model },
      reported: { model: null, service_tier: null },
    });
  });

  it("leaves a purged receipt absent on a late video invoice", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue(Response.json({ id: "job" }))
    );
    await providerExchange(
      db,
      invocation,
      "video",
      "hold-A",
      async (send, _observe, meter) =>
        (
          await send("https://openrouter.ai/api/v1/videos", {
            method: "POST",
            body: JSON.stringify(meter({ model: ROUTE_MODELS.video })),
          })
        ).json()
    );
    expect(results()[0].route_json).toContain(ROUTE_MODELS.video);
    sql.exec("DELETE FROM ai_provider_usage");
    await settleVideoUsage(db, invocation.id, { usage: { cost: 0.91 } });
    expect(results()).toEqual([]);
    expect(fetch).toHaveBeenCalledOnce();
  });
});
