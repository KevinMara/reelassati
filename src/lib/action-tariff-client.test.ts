import { beforeEach, afterEach, describe, expect, it, vi } from "vitest";
import { platformApi } from "./platform-api";
import { supabase } from "@/lib/supabase/client";
import { quoteWorkspace } from "./quote-workspace";
import { CREDIT_QUOTE_CHANGED } from "@contracts/action-tariff";

const owner = "owner@example.com";
const session = (email: string) => ({
  data: { session: { access_token: "mock", user: { id: email, email } } },
  error: null,
});
const form = {
  topic: "An original story",
  duration: 30,
  tone: "calm",
  platform: "instagram",
  language: "en",
  acceptedCredits: 3,
};
const image = {
  assetName: "Lamp",
  aspectRatio: "1:1",
  resolution: "1K",
  rightsConfirmed: true,
  referenceContainsRealPerson: false,
  realPersonConsentConfirmed: false,
  prompt: "Green lamp",
  acceptedCredits: 5,
} as const;
const application = () => ({ quotedFor: quoteWorkspace(owner) });
const success = () =>
  Response.json({
    script: { title: "Complete" },
    creditReceipt: { id: "paid", status: "settled", credits: 3 },
  });
const sent = vi.fn();
const stored = new Map<string, string>();
const body = (n: number) => JSON.parse(sent.mock.calls[n][1].body);
const route = (n: number) => sent.mock.calls[n][0];
beforeEach(() => {
  stored.clear();
  sent.mockReset();
  vi.stubGlobal("fetch", sent);
  vi.stubGlobal("sessionStorage", {
    getItem: (key: string) => stored.get(key) ?? null,
    setItem: (key: string, value: string) => stored.set(key, value),
    removeItem: (key: string) => stored.delete(key),
  });
  vi.spyOn(supabase.auth, "getSession").mockResolvedValue(
    session(owner) as never
  );
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("workspace and price-bound client transport", () => {
  it.each(["brand", "user"])(
    "refuses a stale displayed quote before purchase on %s switch",
    async change => {
      const options = application();
      if (change === "brand") stored.set("reelassati:brand:" + owner, "new");
      else
        vi.mocked(supabase.auth.getSession).mockResolvedValue(
          session("other@example.com") as never
        );
      await expect(
        platformApi.generateImage(image, options)
      ).rejects.toMatchObject({ status: 409, message: CREDIT_QUOTE_CHANGED });
      expect(sent).not.toHaveBeenCalled();
    }
  );

  it("preserves auth, brand, exact request body and receipt on the quoted image URL", async () => {
    stored.set("reelassati:brand:" + owner, "private");
    const creditReceipt = { id: "settled", status: "settled", credits: 5 };
    sent.mockResolvedValueOnce(
      Response.json({ asset: { id: "image" }, creditReceipt })
    );
    const onCreditReceipt = vi.fn();
    const result = await platformApi.generateImage(image, {
      ...application(),
      onCreditReceipt,
    });
    expect(result.id).toBe("image");
    expect(route(0)).toBe("/api/quoted/ai/image");
    expect(sent.mock.calls[0][1].headers).toMatchObject({
      Authorization: "Bearer mock",
      "X-Reelassati-Brand": "private",
    });
    expect(body(0)).toEqual(image);
    expect(onCreditReceipt).toHaveBeenCalledExactlyOnceWith(creditReceipt);
  });

  it("never downgrades a discounted job to the unguarded path after a 404", async () => {
    sent.mockResolvedValueOnce(
      Response.json({ error: "Unknown route" }, { status: 404 })
    );
    await expect(
      platformApi.createVideo(
        {
          ...image,
          resolution: "720p",
          duration: 3,
          generateAudio: true,
          requestId: crypto.randomUUID(),
          acceptedCredits: 102,
        },
        application()
      )
    ).rejects.toMatchObject({ status: 404 });
    expect(route(0)).toBe("/api/quoted/video/jobs");
    expect(sent).toHaveBeenCalledTimes(1);
  });

  it("retains the original quoted path and the identical bytes on a session token refresh", async () => {
    const refresh = session(owner);
    refresh.data.session.access_token = "new-token";
    vi.spyOn(supabase.auth, "refreshSession").mockResolvedValue(
      refresh as never
    );
    sent
      .mockResolvedValueOnce(Response.json({}, { status: 401 }))
      .mockResolvedValueOnce(success());
    await platformApi.generateScript(form, application());
    expect([route(0), route(1)]).toEqual([
      "/api/quoted/ai/script",
      "/api/quoted/ai/script",
    ]);
    expect(sent.mock.calls[0][1].body).toBe(sent.mock.calls[1][1].body);
    expect(sent.mock.calls[1][1].headers.Authorization).toBe(
      "Bearer new-token"
    );
    expect(body(0)).toMatchObject(form);
  });

  it("distinguishes a retry from a new order without retaining user text, even after a price change", async () => {
    sent
      .mockRejectedValueOnce(new TypeError("disconnected"))
      .mockResolvedValueOnce(
        Response.json({ requestInProgress: true }, { status: 409 })
      )
      .mockResolvedValueOnce(success())
      .mockResolvedValueOnce(success());
    const input = { ...form, topic: "Private line 76" };
    await expect(
      platformApi.generateScript(input, application())
    ).rejects.toBeInstanceOf(TypeError);
    const id = body(0).requestId;
    expect(id).toMatch(/^[a-zA-Z0-9-]{16,80}$/);
    expect(stored.size).toBe(1);
    expect(JSON.stringify([...stored])).not.toContain(input.topic);
    expect(JSON.stringify([...stored])).not.toContain(owner);
    await expect(
      platformApi.generateScript(input, application())
    ).rejects.toMatchObject({ status: 409 });
    expect(body(1)).toEqual(body(0));
    const rollback = { ...input, acceptedCredits: 5 };
    await platformApi.generateScript(rollback, application());
    expect(body(2)).toEqual({ ...input, requestId: id, recoverOnly: true });
    expect(route(2)).toBe("/api/quoted/ai/script");
    expect(stored.size).toBe(0);
    await platformApi.generateScript(rollback, application());
    expect(body(3).requestId).not.toBe(id);
    expect(body(3).acceptedCredits).toBe(5);
    expect(route(3)).toBe("/api/ai/script");
  });

  it("scopes interrupted requests by action, content and active brand", async () => {
    const old = application();
    const input = { ...form, topic: "Three scenes" };
    sent
      .mockRejectedValueOnce(new TypeError("disconnected"))
      .mockResolvedValueOnce(success())
      .mockResolvedValueOnce(success())
      .mockResolvedValueOnce(success());
    await expect(platformApi.generateScript(input, old)).rejects.toBeInstanceOf(
      TypeError
    );
    await platformApi.generateScript({ ...input, duration: 60 }, old);
    stored.set("reelassati:brand:" + owner, "other");
    await platformApi.generateScript(input, application());
    stored.delete("reelassati:brand:" + owner);
    await platformApi.generateScript(input, old);
    expect(
      new Set([body(0).requestId, body(1).requestId, body(2).requestId])
    ).toHaveLength(3);
    expect(body(3)).toEqual(body(0));
  });

  it("retains copy identity after cancellation during response reading, clears only on definitive release", async () => {
    const input = {
      acceptedCredits: 3,
      brief: "Original",
      caption: "Draft",
      fields: ["caption"] as Array<"caption">,
      hashtags: [],
      platforms: ["instagram"],
      language: "en" as const,
    };
    const controller = new AbortController();
    const response = Response.json({});
    vi.spyOn(response, "text").mockImplementation(async () => {
      controller.abort();
      return "{}";
    });
    sent
      .mockResolvedValueOnce(response)
      .mockResolvedValueOnce(
        Response.json(
          {
            creditReceipt: { id: "failed", status: "released", credits: 0 },
          },
          { status: 503 }
        )
      )
      .mockResolvedValueOnce(Response.json({ caption: "New" }));
    await expect(
      platformApi.generatePublicationCopy(input, {
        ...application(),
        signal: controller.signal,
      })
    ).rejects.toMatchObject({ name: "AbortError" });
    await expect(
      platformApi.generatePublicationCopy(input, application())
    ).rejects.toMatchObject({ status: 503 });
    expect(body(1)).toEqual(body(0));
    expect(route(1)).toBe("/api/quoted/ai/publication-copy");
    await platformApi.generatePublicationCopy(input, application());
    expect(body(2).requestId).not.toBe(body(0).requestId);
  });
});
describe("quoted research delivery", () => {
  const scope = {
    query: "",
    platform: "all",
    region: "España",
    language: "es",
    contentType: "overall",
    objective: "retention",
  } as const;
  it("retains a verified two-platform result across lost delivery and rotates after success", async () => {
    const receipt = { id: "operation", status: "settled", credits: 15 };
    sent
      .mockRejectedValueOnce(new TypeError("disconnected"))
      .mockResolvedValueOnce(
        Response.json({ creditReceipt: receipt, trends: [] })
      )
      .mockResolvedValueOnce(
        Response.json({ creditReceipt: receipt, trends: [] })
      );
    await expect(
      platformApi.researchTrends(scope, application())
    ).rejects.toBeInstanceOf(TypeError);
    const onCreditReceipt = vi.fn();
    await platformApi.researchTrends(scope, {
      ...application(),
      onCreditReceipt,
    });
    expect(onCreditReceipt).toHaveBeenCalledWith(receipt);
    expect(body(0)).toEqual({
      scope,
      acceptedCredits: 15,
      requestId: expect.any(String),
    });
    expect(body(1)).toEqual(body(0));
    expect(route(0)).toBe("/api/quoted/trends");
    expect(route(1)).toBe(route(0));
    expect(stored.size).toBe(0);
    await platformApi.researchTrends(scope, application());
    expect(body(2).requestId).not.toBe(body(0).requestId);
  });
  it("stops a stale brand before dispatch and does not fall back on 404", async () => {
    const options = application();
    stored.set("reelassati:brand:" + owner, "changed");
    await expect(
      platformApi.researchTrends(scope, options)
    ).rejects.toMatchObject({
      status: 409,
    });
    expect(sent).not.toHaveBeenCalled();
    sent.mockResolvedValueOnce(
      Response.json({ error: "unsupported" }, { status: 404 })
    );
    await expect(
      platformApi.researchTrends(
        { ...scope, platform: "instagram" },
        application()
      )
    ).rejects.toMatchObject({ status: 404 });
    expect(sent).toHaveBeenCalledTimes(1);
    expect(body(0).acceptedCredits).toBe(8);
    expect(route(0)).toBe("/api/quoted/trends");
  });
});
