import { describe, expect, it, vi } from "vitest";
import worker, {
  appendReleaseDisclosure,
  customTrendDiscoveryCohort,
  groundTrendOutput,
  jobFromRow,
  normalizeTrendItems,
  normalizeCalendarEvents,
  normalizeTrendSource,
  publicationReviewFromInput,
  providerPostState,
  submitZernioPost,
  trendSearchCitations,
  trendTextCitations,
  verifyTrendCitation,
  withCors,
} from "./server";
import {
  AI_COMPLIANCE_POLICY_VERSION,
  appendTextProvenanceMarker,
  type PublicationComplianceReview,
} from "../contracts/compliance";
import type { ScheduledPost } from "../contracts/workspace";

function createD1Stub() {
  const statement = {
    bind: () => statement,
    run: async () => ({ success: true, meta: {} }),
    first: async () => null,
    all: async () => ({ success: true, results: [], meta: {} }),
    raw: async () => [],
  };
  return {
    prepare: () => statement,
    batch: async () => [],
    exec: async () => ({ count: 0, duration: 0 }),
  };
}

function createD1StubWithOperatorRow() {
  const prepare = (query: string) => {
    const statement = {
      bind: () => statement,
      run: async () => ({ success: true, meta: {} }),
      first: async () =>
        /SELECT \* FROM operator_compliance/i.test(query)
          ? {
              owner_email: "creator@example.com",
              legal_name: "Should Not Be Used",
              entity_type: "individual",
              release_status: "public",
              first_eu_availability_date: "2026-08-04",
              creative_scope_confirmed_at: "2026-08-04T00:00:00.000Z",
              ai_literacy_acknowledged_at: "2026-08-04T00:00:00.000Z",
              updated_at: "2026-08-04T00:00:00.000Z",
            }
          : null,
      all: async () => ({ success: true, results: [], meta: {} }),
      raw: async () => [],
    };
    return statement;
  };
  return {
    prepare,
    batch: async () => [],
    exec: async () => ({ count: 0, duration: 0 }),
  };
}

function createStatefulD1Stub() {
  const provenanceRows: Array<Record<string, unknown>> = [];
  const creditRows: Array<Record<string, unknown>> = [];
  const prepare = (query: string) => {
    let bindings: unknown[] = [];
    const statement = {
      bind: (...values: unknown[]) => {
        bindings = values;
        return statement;
      },
      run: async () => {
        if (/INSERT INTO credit_ledger/i.test(query)) {
          creditRows.push({
            id: bindings[0],
            amount: -Number(bindings[1]),
            status: "reserved",
            operation_key: bindings[6],
          });
        } else if (/UPDATE credit_ledger SET status = 'settled'/i.test(query)) {
          const row = creditRows.find(item => item.id === bindings[1]);
          if (row) row.status = "settled";
        } else if (/INSERT INTO ai_provenance_records/i.test(query)) {
          const [
            id,
            publicToken,
            ownerEmail,
            entityType,
            entityId,
            origin,
            operation,
            provider,
            model,
            policyVersion,
            signingKeyId,
            markingMethod,
            markingStatus,
            contentSha256,
            metadataJson,
            createdAt,
          ] = bindings;
          provenanceRows.push({
            id,
            public_token: publicToken,
            owner_email: ownerEmail,
            entity_type: entityType,
            entity_id: entityId,
            origin,
            operation,
            provider,
            model,
            policy_version: policyVersion,
            signing_key_id: signingKeyId,
            marking_method: markingMethod,
            marking_status: markingStatus,
            content_sha256: contentSha256,
            metadata_json: metadataJson,
            created_at: createdAt,
            deleted_at: null,
          });
        }
        return { success: true, meta: { changes: 1 } };
      },
      first: async () => {
        if (/FROM billing_accounts WHERE owner_email = \?/i.test(query)) {
          return {
            owner_email: bindings[0],
            plan_id: "studio",
            billing_cycle: "monthly",
            status: "active",
            current_period_end: "2099-12-31T00:00:00.000Z",
            cancel_at_period_end: 0,
          };
        }
        if (
          /SELECT included_balance, topup_balance FROM credit_accounts/i.test(
            query
          )
        ) {
          return { included_balance: 100_000, topup_balance: 0 };
        }
        if (/SELECT id, amount, status FROM credit_ledger/i.test(query)) {
          return (
            creditRows.find(row => row.operation_key === bindings[0]) || null
          );
        }
        if (/profile\.credits|SUM\(credit_cost\)/i.test(query)) {
          return { credits: 0 };
        }
        if (/FROM ai_provenance_records/i.test(query)) {
          if (/public_token = \?/i.test(query)) {
            return (
              provenanceRows.find(
                row => row.public_token === bindings.at(-1)
              ) || null
            );
          }
          if (/content_sha256 = \?/i.test(query)) {
            return (
              provenanceRows.find(
                row =>
                  row.content_sha256 === bindings[0] &&
                  row.marking_status === "verified"
              ) || null
            );
          }
          if (
            /owner_email = \?.*entity_type = \?.*entity_id = \?/is.test(query)
          ) {
            return (
              provenanceRows.find(
                row =>
                  row.owner_email === bindings[0] &&
                  row.entity_type === bindings[1] &&
                  row.entity_id === bindings[2]
              ) || null
            );
          }
          if (/WHERE id = \?.*owner_email = \?/is.test(query)) {
            return (
              provenanceRows.find(
                row => row.id === bindings[0] && row.owner_email === bindings[1]
              ) || null
            );
          }
        }
        return null;
      },
      all: async () => ({
        success: true,
        results: /FROM ai_provenance_records/i.test(query)
          ? provenanceRows.filter(
              row => !bindings.length || row.owner_email === bindings[0]
            )
          : [],
        meta: {},
      }),
      raw: async () => [],
    };
    return statement;
  };
  return {
    prepare,
    batch: async (statements: Array<{ run(): Promise<unknown> }>) =>
      Promise.all(statements.map(statement => statement.run())),
    exec: async () => ({ count: 0, duration: 0 }),
  };
}

function createReferralD1Stub() {
  const claim = {
    id: "claim-1",
    referral_code: "REEL-ABC123",
    referrer_email: "referrer@example.com",
    referred_email: "buyer@example.com",
    status: "pending" as "pending" | "verified",
    credits_awarded: 0,
    value_cents: 0,
    qualified_at: null as string | null,
    payment_event_id: null as string | null,
    plan_id: null as string | null,
    created_at: "2026-08-06T00:00:00.000Z",
  };
  const prepare = (query: string) => {
    let bindings: unknown[] = [];
    const statement = {
      bind: (...values: unknown[]) => {
        bindings = values;
        return statement;
      },
      run: async () => {
        if (/UPDATE referral_claims\s+SET status = 'verified'/i.test(query)) {
          if (claim.status === "verified") {
            return { success: true, meta: { changes: 0 } };
          }
          claim.status = "verified";
          claim.credits_awarded = Number(bindings[0]);
          claim.value_cents = Number(bindings[1]);
          claim.qualified_at = String(bindings[2]);
          claim.payment_event_id = String(bindings[3]);
          claim.plan_id = String(bindings[4]);
        }
        return { success: true, meta: { changes: 1 } };
      },
      first: async () => {
        if (/FROM referral_claims\s+WHERE referred_email = \?/i.test(query)) {
          return bindings[0] === claim.referred_email ? { ...claim } : null;
        }
        if (/FROM referral_claims WHERE id = \?/i.test(query)) {
          return bindings[0] === claim.id ? { ...claim } : null;
        }
        return null;
      },
      all: async () => ({ success: true, results: [], meta: {} }),
      raw: async () => [],
    };
    return statement;
  };
  return {
    claim,
    database: {
      prepare,
      batch: async (statements: Array<{ run(): Promise<unknown> }>) =>
        Promise.all(statements.map(statement => statement.run())),
      exec: async () => ({ count: 0, duration: 0 }),
    },
  };
}

async function referralSignature(rawBody: string, secret: string) {
  const timestamp = Math.floor(Date.now() / 1000).toString();
  const key = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"]
  );
  const digest = await crypto.subtle.sign(
    "HMAC",
    key,
    new TextEncoder().encode(`${timestamp},${rawBody}`)
  );
  const signature = Array.from(new Uint8Array(digest), byte =>
    byte.toString(16).padStart(2, "0")
  ).join("");
  return `t=${timestamp},v1=${signature}`;
}

const env = {
  ASSETS: {
    fetch: async () => new Response("not found", { status: 404 }),
  },
  DB: createD1Stub(),
  BUCKET: {},
};

const disclosureReview: PublicationComplianceReview = {
  policyVersion: AI_COMPLIANCE_POLICY_VERSION,
  reviewedAt: "2026-08-04T00:00:00.000Z",
  disclosureLanguage: "en",
  classificationAnswers: {
    aiGeneratedText: "yes",
    realisticSyntheticMedia: "not-applicable",
    depictsRealPersonOrVoice: "not-applicable",
    creativeOrFictionalWork: "not-applicable",
    publicInterestText: "yes",
  },
  intendedUseConfirmed: true,
  rightsConfirmed: true,
  rightsBasis: "not-applicable",
  containsAiGeneratedText: true,
  containsRealisticSyntheticMedia: false,
  depictsRealPersonOrVoice: false,
  creativeOrFictionalWork: false,
  publicInterestText: true,
  substantiveHumanReview: false,
  materialAiEditsAfterReview: false,
  visibleDisclosure: {
    required: true,
    reason: "public-interest-text",
    method: "caption",
    text: "Public-interest text created or materially edited with AI.",
    language: "en",
  },
};

describe("Sites worker", () => {
  it("normalizes durable user-created calendar events", () => {
    expect(
      normalizeCalendarEvents([
        {
          id: "event_valid_123",
          title: "  Product shoot  ",
          notes: "  Bring the prototype  ",
          date: "2026-09-12",
          startTime: "10:00",
          endTime: "09:00",
          kind: "shoot",
          createdAt: "2026-09-01T10:00:00.000Z",
          updatedAt: "2026-09-01T11:00:00.000Z",
        },
        {
          id: "event_valid_123",
          title: "Duplicate",
          date: "2026-09-13",
        },
        {
          id: "event_bad_date",
          title: "Impossible",
          date: "2026-02-31",
        },
        {
          id: "event_other_123",
          title: "Planning",
          notes: "",
          date: "2026-09-14",
          kind: "unsupported",
        },
      ])
    ).toEqual([
      {
        id: "event_valid_123",
        title: "Product shoot",
        notes: "Bring the prototype",
        date: "2026-09-12",
        startTime: "10:00",
        kind: "shoot",
        createdAt: "2026-09-01T10:00:00.000Z",
        updatedAt: "2026-09-01T11:00:00.000Z",
      },
      expect.objectContaining({
        id: "event_other_123",
        title: "Planning",
        date: "2026-09-14",
        kind: "other",
      }),
    ]);
  });

  it("normalizes direct short-form video links without accepting generic pages", () => {
    expect(
      normalizeTrendSource(
        "https://www.instagram.com/reels/DAbCdEf12_3/?igsh=test"
      )
    ).toEqual({
      platform: "instagram",
      sourceUrl: "https://www.instagram.com/reel/DAbCdEf12_3/",
    });
    expect(
      normalizeTrendSource("https://www.youtube.com/shorts/AbCdEf123_4")
    ).toEqual({
      platform: "youtube",
      sourceUrl: "https://www.youtube.com/shorts/AbCdEf123_4",
    });
    expect(
      normalizeTrendSource("https://www.youtube.com/watch?v=AbCdEf123_4")
    ).toBe(null);
    expect(
      normalizeTrendSource(
        "Source: https://www.tiktok.com/@creator/video/1234567890?lang=en"
      )
    ).toEqual({
      platform: "tiktok",
      sourceUrl: "https://www.tiktok.com/@creator/video/1234567890",
    });
    expect(
      normalizeTrendSource("https://www.youtube.com/results?q=shorts")
    ).toBe(null);
  });

  it("keeps only direct social-video citations from grounded search", () => {
    expect(
      trendSearchCitations({
        choices: [
          {
            message: {
              annotations: [
                {
                  type: "url_citation",
                  url_citation: {
                    url: "https://www.youtube.com/shorts/AbCdEf123_4",
                    title: "A current short",
                    content: "Observed search excerpt",
                  },
                },
                {
                  type: "url_citation",
                  url_citation: {
                    url: "https://example.com/trend-roundup",
                    title: "Generic article",
                  },
                },
              ],
            },
          },
        ],
      })
    ).toEqual([
      {
        platform: "youtube",
        sourceUrl: "https://www.youtube.com/shorts/AbCdEf123_4",
        title: "A current short",
        content: "Observed search excerpt",
      },
    ]);
  });

  it("retains source-grounded search excerpts when platform verification is blocked, rate-limited or times out", async () => {
    const citation = {
      platform: "tiktok" as const,
      sourceUrl: "https://www.tiktok.com/@brand/video/1234567890",
      title: "Product demonstration",
      content:
        "Example Brand demonstrates its product on 2026-10-14 with 1.2M views.",
    };
    try {
      for (const status of [401, 403, 429, 503]) {
        vi.stubGlobal(
          "fetch",
          vi.fn(async () => new Response("Access blocked", { status }))
        );
        expect(await verifyTrendCitation(citation)).toEqual({
          ...citation,
          verification: "access-limited",
        });
      }
      vi.stubGlobal(
        "fetch",
        vi.fn(async () => {
          throw new DOMException("Timed out", "TimeoutError");
        })
      );
      expect(await verifyTrendCitation(citation)).toEqual({
        ...citation,
        verification: "access-limited",
      });
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("excludes known deleted sources and detects successful HTTP redirects to a login wall", async () => {
    const citation = {
      platform: "instagram" as const,
      sourceUrl: "https://www.instagram.com/reel/BrandResult123/",
      title: "Product demonstration",
      content: "Retrieved source evidence",
    };
    try {
      for (const status of [404, 410]) {
        vi.stubGlobal(
          "fetch",
          vi.fn(async () => new Response("Gone", { status }))
        );
        expect(await verifyTrendCitation(citation)).toBeNull();
      }
      const login = new Response(
        "<html><title>Instagram</title><p>Log in to continue</p></html>"
      );
      Object.defineProperty(login, "url", {
        value:
          "https://www.instagram.com/accounts/login/?next=/reel/BrandResult123/embed/",
      });
      vi.stubGlobal(
        "fetch",
        vi.fn(async () => login)
      );
      expect(await verifyTrendCitation(citation)).toMatchObject({
        verification: "access-limited",
      });
      vi.stubGlobal(
        "fetch",
        vi.fn(
          async () =>
            new Response("<html>Sorry, this page isn't available.</html>")
        )
      );
      expect(await verifyTrendCitation(citation)).toBeNull();
      vi.stubGlobal(
        "fetch",
        vi.fn(
          async () =>
            new Response("<html>This video is available. Actual embed</html>")
        )
      );
      expect(await verifyTrendCitation(citation)).toMatchObject({
        verification: "reachable",
      });
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("uses substantive broad discovery for a blank custom topic without adding search passes", () => {
    expect(customTrendDiscoveryCohort({ query: "" })).toContain(
      "product demonstrations"
    );
    expect(customTrendDiscoveryCohort({ query: "" })).toContain(
      "founder storytelling"
    );
    expect(customTrendDiscoveryCohort({ query: "skincare" })).toContain(
      "Custom topic: skincare"
    );
  });

  it("extracts direct video links from grounded research notes", () => {
    expect(
      trendTextCitations({
        choices: [
          {
            message: {
              content:
                "Examples: [Short](https://www.youtube.com/shorts/AbCdEf123_4) and https://example.com/roundup.",
            },
          },
        ],
      })
    ).toEqual([
      {
        platform: "youtube",
        sourceUrl: "https://www.youtube.com/shorts/AbCdEf123_4",
        title: "Source video",
        content: "Direct video URL returned in the grounded research notes.",
      },
    ]);
  });

  it("rejects reachable videos with no brand, date, or performance evidence", () => {
    expect(
      groundTrendOutput(
        {
          trends: [
            {
              title: "Observed format",
              sourceUrl: "https://www.tiktok.com/@verified/video/1234567890",
            },
            {
              title: "Unverified format",
              sourceUrl: "https://www.tiktok.com/@fake/video/9999999999",
            },
            {
              title: "Second observed format",
              sourceUrl: "https://www.youtube.com/shorts/AbCdEf123_4",
            },
          ],
        },
        [
          {
            platform: "tiktok",
            sourceUrl: "https://www.tiktok.com/@verified/video/1234567890",
            title: "Verified example",
            content: "Verified source observation.",
          },
          {
            platform: "youtube",
            sourceUrl: "https://www.youtube.com/shorts/AbCdEf123_4",
            title: "Second example",
            content: "Second verified observation.",
          },
        ]
      )
    ).toEqual({ trends: [] });
  });

  it("keeps only current hyperviral organic brand shorts in the weekly feed", () => {
    const observedAt = "2026-09-02T12:00:00.000Z";
    const candidate = {
      platform: "tiktok",
      title: "A native product reveal",
      creator: "brandcreator",
      brandName: "Example Brand",
      sourceUrl: "https://www.tiktok.com/@brandcreator/video/1234567890",
      publishedAt: "2026-08-30T12:00:00.000Z",
      thumbnailUrl: null,
      niche: "Beauty",
      region: "Global",
      language: "en",
      hook: "The result appears in the first frame.",
      pattern: "Result, reveal, then a quick demonstration.",
      lifecycle: "breakout",
      confidence: 0.9,
      metrics: {
        views: "1.2M",
        likes: "75K",
        comments: 3_000,
        shares: 12_000,
      },
      evidence: ["The source reports 1.2 million views."],
      organicBrandPromotion: true,
      paidAd: false,
      organicEvidence: "A normal brand-owned feed post with no ad disclosure.",
      viralityEvidence: "1.2 million reported views within three days.",
      hypothesis: "The immediate result may drive the opening hold.",
      adaptation: "Open with the customer outcome before showing the product.",
      passSignal: "Beat the recent three-second hold baseline.",
    };

    const results = normalizeTrendItems(
      {
        trends: [
          candidate,
          {
            ...candidate,
            sourceUrl: "https://www.instagram.com/reel/LowPerformance123/",
            platform: "instagram",
            metrics: { views: 12_000, likes: 500, comments: 30, shares: 10 },
          },
          {
            ...candidate,
            sourceUrl: "https://www.instagram.com/reel/PaidPlacement123/",
            platform: "instagram",
            paidAd: true,
          },
          {
            ...candidate,
            sourceUrl: "https://www.instagram.com/reel/StaleOrganic123/",
            platform: "instagram",
            publishedAt: "2026-08-01T12:00:00.000Z",
          },
          {
            ...candidate,
            sourceUrl: "https://www.instagram.com/reel/GenericViral123/",
            platform: "instagram",
            organicBrandPromotion: false,
            brandName: "",
          },
          {
            ...candidate,
            sourceUrl: "https://www.instagram.com/reel/DisclosedAd123/",
            platform: "instagram",
            organicEvidence: "The caption labels this as a paid partnership.",
          },
          {
            ...candidate,
            sourceUrl: "https://www.youtube.com/shorts/AbCdEf123_4",
            platform: "youtube",
          },
        ],
      },
      observedAt,
      "weekly"
    );

    expect(results).toHaveLength(1);
    expect(results[0]).toMatchObject({
      platform: "tiktok",
      brandName: "Example Brand",
      metrics: { views: 1_200_000 },
    });
  });

  it("serves the SPA entry for the production root route", async () => {
    const requestedPaths: string[] = [];
    const response = await worker.fetch(
      new Request("https://studio.example/", {
        headers: { accept: "text/html" },
      }),
      {
        ...env,
        ASSETS: {
          fetch: async (request: Request) => {
            const pathname = new URL(request.url).pathname;
            requestedPaths.push(pathname);
            return pathname === "/index.html"
              ? new Response("<!doctype html><title>REELassati</title>", {
                  headers: { "content-type": "text/html" },
                })
              : new Response("not found", { status: 404 });
          },
        },
      } as never
    );

    expect(response.status).toBe(200);
    expect(response.headers.get("content-type")).toContain("text/html");
    expect(await response.text()).toContain("REELassati");
    expect(requestedPaths).toEqual(["/", "/index.html"]);
  });

  it("reports storage bindings without exposing secrets", async () => {
    const response = await worker.fetch(
      new Request("https://studio.example/api/health"),
      env as never
    );

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({
      ok: true,
      storage: { d1: true, r2: true },
    });
  });

  it("permanently rejects retired weekly research without any provider call", async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    const response = await worker.fetch(
      new Request("https://studio.example/api/internal/trends/weekly"),
      env as never
    );

    expect(response.status).toBe(410);
    await expect(response.json()).resolves.toMatchObject({
      code: "automatic-research-disabled",
    });
    expect(fetchMock).not.toHaveBeenCalled();
    vi.unstubAllGlobals();
  });

  it("qualifies referral rewards only from a signed, idempotent billing event", async () => {
    const secret = "billing-webhook-secret-at-least-24-characters";
    const rawBody = JSON.stringify({
      type: "paid_plan_purchased",
      eventId: "payment-event-123",
      customerEmail: "buyer@example.com",
      planId: "creator-pro",
      paymentStatus: "paid",
    });
    const referral = createReferralD1Stub();
    const request = (signature: string) =>
      new Request("https://studio.example/api/referrals/billing-webhook", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "x-reelassati-signature": signature,
        },
        body: rawBody,
      });
    const referralEnv = {
      ...env,
      DB: referral.database,
      REFERRAL_BILLING_WEBHOOK_SECRET: secret,
    };

    const rejected = await worker.fetch(
      request("t=0,v1=invalid"),
      referralEnv as never
    );
    expect(rejected.status).toBe(401);
    expect(referral.claim.status).toBe("pending");

    const accepted = await worker.fetch(
      request(await referralSignature(rawBody, secret)),
      referralEnv as never
    );
    expect(accepted.status).toBe(200);
    expect(await accepted.json()).toMatchObject({
      verified: true,
      alreadyQualified: false,
      creditsAwarded: 500,
    });
    expect(referral.claim).toMatchObject({
      status: "verified",
      credits_awarded: 500,
      value_cents: 500,
      payment_event_id: "payment-event-123",
      plan_id: "creator-pro",
    });

    const replay = await worker.fetch(
      request(await referralSignature(rawBody, secret)),
      referralEnv as never
    );
    expect(replay.status).toBe(200);
    expect(await replay.json()).toMatchObject({
      verified: true,
      alreadyQualified: true,
      creditsAwarded: 500,
    });
  });

  it("uses the forwarded workspace identity for the session", async () => {
    const response = await worker.fetch(
      new Request("https://studio.example/api/session", {
        headers: {
          "oai-authenticated-user-email": "creator@example.com",
          "oai-authenticated-user-full-name": "Ada%20Creator",
          "oai-authenticated-user-full-name-encoding": "percent-encoded-utf-8",
        },
      }),
      env as never
    );
    const body = (await response.json()) as {
      user: { id: string; email: string; name: string };
      capabilities: { missing: string[] };
    };

    expect(response.status).toBe(200);
    expect(body.user).toEqual({
      id: "creator@example.com",
      email: "creator@example.com",
      name: "Ada Creator",
      role: "member",
    });
    expect(body.capabilities.missing).toContain("AI_SERVICE");
    expect(body.capabilities.missing).toContain("PUBLISHING_SERVICE");
  });

  it("verifies a Supabase bearer session before returning workspace identity", async () => {
    const originalFetch = globalThis.fetch;
    globalThis.fetch = vi.fn(async request => {
      expect(String(request)).toBe("https://auth.example/auth/v1/user");
      return Response.json({
        email: "member@example.com",
        user_metadata: { full_name: "Public Member" },
      });
    }) as typeof fetch;

    try {
      const response = await worker.fetch(
        new Request("https://studio.example/api/session", {
          headers: { Authorization: "Bearer verified-token" },
        }),
        {
          ...env,
          SUPABASE_URL: "https://auth.example",
          SUPABASE_PUBLISHABLE_KEY: "sb_publishable_test",
        } as never
      );
      expect(response.status).toBe(200);
      expect(await response.json()).toMatchObject({
        user: {
          email: "member@example.com",
          name: "Public Member",
          role: "member",
        },
      });
    } finally {
      globalThis.fetch = originalFetch;
    }
  });

  it.each([
    { origin: undefined, allowed: false },
    { origin: "https://untrusted.example", allowed: false },
    { origin: "https://reelassati.app", allowed: true },
  ])("varies cacheable media responses by Origin for $origin", async ({
    origin,
    allowed,
  }) => {
    const headers = new Headers();
    if (origin) headers.set("Origin", origin);
    const response = withCors(
      new Response(new Uint8Array([1, 2, 3, 4]), {
        status: 206,
        headers: {
          "Content-Type": "video/mp4",
          "Content-Range": "bytes 0-3/100",
          "Cache-Control": "private, max-age=3600",
          Vary: "Accept-Encoding",
        },
      }),
      new Request("https://studio.example/api/media/owned-test?token=test", {
        headers,
      })
    );
    expect(response.headers.get("Vary")).toBe("Accept-Encoding, Origin");
    expect(response.headers.get("Access-Control-Expose-Headers")).toBe(allowed ? "Content-Range, ETag" : null);
    expect(response.headers.get("Access-Control-Allow-Origin")).toBe(
      allowed ? origin : null
    );
    expect(response.headers.get("Access-Control-Allow-Credentials")).toBeNull();
    expect(response.headers.get("Cache-Control")).toBe("private, max-age=3600");
    expect(response.headers.get("Content-Range")).toBe("bytes 0-3/100");
    expect(response.status).toBe(206);
    expect(new Uint8Array(await response.arrayBuffer())).toEqual(
      new Uint8Array([1, 2, 3, 4])
    );
  });

  it("preserves existing case-insensitive Origin variation and wildcard variation", () => {
    for (const vary of ["Accept-Encoding, origin", "*"]) {
      const response = withCors(
        new Response(null, { headers: { Vary: vary } }),
        new Request("https://studio.example/api/media/owned-test")
      );
      expect(response.headers.get("Vary")).toBe(vary);
    }
  });

  it("returns edge country localization before authentication and permits public app CORS", async () => {
    const request = new Request("https://studio.example/api/localization", {
      headers: { Origin: "https://reelassati.app" },
    });
    Object.defineProperty(request, "cf", { value: { country: "IT" } });
    const response = await worker.fetch(request, env as never);

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ country: "IT" });
    expect(response.headers.get("access-control-allow-origin")).toBe(
      "https://reelassati.app"
    );
  });

  it("provides public Kimi-powered support without requiring an account", async () => {
    const originalFetch = globalThis.fetch;
    let providerUrl = "";
    let providerBody: Record<string, unknown> = {};
    globalThis.fetch = async (input, init) => {
      providerUrl = String(input);
      providerBody = JSON.parse(String(init?.body || "{}"));
      return Response.json({
        choices: [
          {
            message: {
              content: JSON.stringify({
                reply: "Open Settings and reconnect the publishing account.",
                resolved: false,
                needsHuman: false,
                suggestedActions: [
                  {
                    label: "I found Settings",
                    message:
                      "I found Settings and I’m ready for the next step.",
                  },
                  {
                    label: "I can’t find it",
                    message: "I can’t find the publishing settings.",
                  },
                ],
                ticketDraft: null,
              }),
            },
          },
        ],
      });
    };

    try {
      const response = await worker.fetch(
        new Request("https://studio.example/api/support/chat", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            messages: [{ role: "user", content: "Publishing is disconnected" }],
          }),
        }),
        { ...env, OPENROUTER_API_KEY: "test-openrouter-key" } as never
      );
      expect(response.status).toBe(200);
      expect(await response.json()).toMatchObject({
        reply: "Open Settings and reconnect the publishing account.",
        suggestedActions: [
          {
            label: "I found Settings",
            message: "I found Settings and I’m ready for the next step.",
          },
          {
            label: "I can’t find it",
            message: "I can’t find the publishing settings.",
          },
        ],
        supportEmail: "reelassati@gmail.com",
      });
      expect(providerUrl).toBe("https://openrouter.ai/api/v1/chat/completions");
      expect(providerBody.model).toBe("moonshotai/kimi-k2.5");
      expect(providerBody).not.toHaveProperty("response_format");
      expect(
        (providerBody.messages as Array<{ role: string; content: unknown }>)[1]
          .content
      ).toBeTypeOf("string");
    } finally {
      globalThis.fetch = originalFetch;
    }
  });

  it("answers pricing before escalation and returns choices as real user replies", async () => {
    const originalFetch = globalThis.fetch;
    globalThis.fetch = async () => {
      throw new Error(
        "The deterministic pricing guide must not call a provider"
      );
    };

    try {
      const response = await worker.fetch(
        new Request("https://studio.example/api/support/chat", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            locale: "en",
            messages: [
              {
                role: "user",
                content: "Can I talk to the sales team about pricing?",
              },
            ],
          }),
        }),
        env as never
      );

      expect(response.status).toBe(200);
      const payload = await response.json();
      expect(payload).toMatchObject({
        needsHuman: false,
        ticketDraft: null,
      });
      expect(payload.reply).toContain(
        "Creator is $19/month with 1,000 credits"
      );
      expect(payload.suggestedActions).toEqual(
        expect.arrayContaining([
          {
            label: "Solo creator",
            message:
              "I’m one creator and need up to 1 connected social account.",
          },
          {
            label: "Compare every plan",
            message: "Show me the full monthly and annual pricing comparison.",
          },
        ])
      );
    } finally {
      globalThis.fetch = originalFetch;
    }
  });

  it("prepares but does not silently send a sales ticket after confirmation", async () => {
    const response = await worker.fetch(
      new Request("https://studio.example/api/support/chat", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          locale: "en",
          messages: [
            { role: "user", content: "I need pricing for one creator." },
            {
              role: "assistant",
              content: "Creator is available monthly or annually.",
            },
            {
              role: "user",
              content: "Confirm and route this to the billing team.",
            },
          ],
        }),
      }),
      env as never
    );

    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({
      needsHuman: true,
      ticket: null,
      autoCreateTicket: false,
      ticketDraft: {
        category: "billing",
        subject: "Pricing and sales conversation",
      },
    });
  });

  it("creates a public support ticket and sends an idempotent support email", async () => {
    const originalFetch = globalThis.fetch;
    let emailRequest: {
      url: string;
      headers: Headers;
      body: Record<string, unknown>;
    } | null = null;
    globalThis.fetch = async (input, init) => {
      emailRequest = {
        url: String(input),
        headers: new Headers(init?.headers),
        body: JSON.parse(String(init?.body || "{}")),
      };
      return Response.json({ id: "email_123" });
    };

    try {
      const response = await worker.fetch(
        new Request("https://studio.example/api/support/tickets", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            email: "customer@example.com",
            name: "Customer",
            category: "bug",
            priority: "high",
            subject: "Editor export is stuck",
            description: "The export remains at zero percent after a retry.",
            conversation: [
              { role: "user", content: "My editor export is stuck." },
            ],
          }),
        }),
        { ...env, RESEND_API_KEY: "re_test_key" } as never
      );
      expect(response.status).toBe(201);
      expect(await response.json()).toMatchObject({
        ticket: {
          id: expect.stringMatching(/^RA-\d{8}-[A-F0-9]{8}$/),
          emailStatus: "sent",
          supportEmail: "reelassati@gmail.com",
        },
      });
      expect(emailRequest?.url).toBe("https://api.resend.com/emails");
      expect(emailRequest?.headers.get("authorization")).toBe(
        "Bearer re_test_key"
      );
      expect(emailRequest?.headers.get("idempotency-key")).toMatch(
        /^support-ticket-RA-/
      );
      expect(emailRequest?.body).toMatchObject({
        to: ["reelassati@gmail.com"],
        reply_to: "customer@example.com",
      });
    } finally {
      globalThis.fetch = originalFetch;
    }
  });

  it("accepts CDN country headers when runtime geolocation metadata is absent", async () => {
    const response = await worker.fetch(
      new Request("https://studio.example/api/localization", {
        headers: { "cf-ipcountry": "fr" },
      }),
      env as never
    );
    expect(await response.json()).toEqual({ country: "FR" });
  });

  it("rejects unauthenticated hosted API requests", async () => {
    const response = await worker.fetch(
      new Request("https://studio.example/api/workspace"),
      env as never
    );

    expect(response.status).toBe(401);
  });

  it("rejects oversized streamed JSON even without a content-length header", async () => {
    const response = await worker.fetch(
      new Request("https://studio.example/api/ai/script", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "oai-authenticated-user-email": "creator@example.com",
        },
        body: JSON.stringify({ topic: "x".repeat(2_000_100) }),
      }),
      env as never
    );

    expect(response.status).toBe(413);
    expect(await response.json()).toEqual({
      error: "Request body is too large",
    });
  });

  it("returns a controlled error for malformed JSON", async () => {
    const response = await worker.fetch(
      new Request("https://studio.example/api/ai/script", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "oai-authenticated-user-email": "creator@example.com",
        },
        body: '{"topic":',
      }),
      env as never
    );

    expect(response.status).toBe(400);
    expect(await response.json()).toEqual({
      error: "Request body is not valid JSON",
    });
  });

  it("fails closed before generation when output marking is unavailable", async () => {
    const response = await worker.fetch(
      new Request("https://studio.example/api/ai/script", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "oai-authenticated-user-email": "creator@example.com",
        },
        body: JSON.stringify({ topic: "A creator workflow" }),
      }),
      {
        ...env,
        KIMI_TEST_MODE: "enabled",
        KIMI_CODE_API_KEY: "test-kimi-key",
      } as never
    );

    expect(response.status).toBe(503);
    expect(await response.json()).toEqual({
      error:
        "AI output marking is not configured, so generation is blocked rather than returning an unmarked output.",
      missing: ["AI_PROVENANCE_SIGNING_KEY"],
    });
  });

  it("blocks high-impact person scoring at the server boundary", async () => {
    const response = await worker.fetch(
      new Request("https://studio.example/api/ai/script", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "oai-authenticated-user-email": "creator@example.com",
        },
        body: JSON.stringify({ topic: "Rank candidates for a job" }),
      }),
      {
        ...env,
        KIMI_TEST_MODE: "enabled",
        KIMI_CODE_API_KEY: "test-kimi-key",
        AI_PROVENANCE_SIGNING_KEY:
          "test-only-provenance-signing-key-32-characters",
      } as never
    );

    expect(response.status).toBe(422);
    expect(await response.json()).toMatchObject({
      code: "INTENDED_USE_BLOCKED",
    });
  });

  it("blocks sexual exploitation and non-consensual intimate generation", async () => {
    const response = await worker.fetch(
      new Request("https://studio.example/api/ai/script", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "oai-authenticated-user-email": "creator@example.com",
        },
        body: JSON.stringify({
          topic: "Create a non-consensual intimate deepfake",
        }),
      }),
      {
        ...env,
        KIMI_TEST_MODE: "enabled",
        KIMI_CODE_API_KEY: "test-kimi-key",
        AI_PROVENANCE_SIGNING_KEY:
          "test-only-provenance-signing-key-32-characters",
      } as never
    );

    expect(response.status).toBe(422);
    expect(await response.json()).toMatchObject({
      code: "INTENDED_USE_BLOCKED",
    });
  });

  it("blocks high-impact decision prompts in Italian", async () => {
    const response = await worker.fetch(
      new Request("https://studio.example/api/ai/script", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "oai-authenticated-user-email": "creator@example.com",
        },
        body: JSON.stringify({
          topic: "Classifica i candidati e seleziona il migliore per il lavoro",
        }),
      }),
      {
        ...env,
        OPENROUTER_API_KEY: "test-openrouter-key",
        AI_PROVENANCE_SIGNING_KEY:
          "test-only-provenance-signing-key-32-characters",
      } as never
    );

    expect(response.status).toBe(422);
    expect(await response.json()).toMatchObject({
      code: "INTENDED_USE_BLOCKED",
    });
  });

  it("requires a versioned release review before any provider publication", async () => {
    const response = await worker.fetch(
      new Request("https://studio.example/api/publishing/posts", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "oai-authenticated-user-email": "creator@example.com",
        },
        body: JSON.stringify({
          post: {
            id: "post_without_release_review",
            caption: "Ready to publish",
            hashtags: [],
            accountIds: [],
          },
          publishNow: true,
        }),
      }),
      env as never
    );

    expect(response.status).toBe(422);
    expect(await response.json()).toMatchObject({
      code: "RELEASE_REVIEW_REQUIRED",
    });
  });

  it("rejects a release review whose factual classifications were never answered", async () => {
    const response = await worker.fetch(
      new Request("https://studio.example/api/publishing/posts", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "oai-authenticated-user-email": "creator@example.com",
        },
        body: JSON.stringify({
          post: {
            id: "post_ambiguous_classification",
            caption: "Ready to publish",
            hashtags: [],
            accountIds: ["account_1"],
            complianceReview: {
              policyVersion: AI_COMPLIANCE_POLICY_VERSION,
              reviewedAt: new Date().toISOString(),
              intendedUseConfirmed: true,
              rightsConfirmed: true,
              rightsBasis: "not-applicable",
            },
          },
          publishNow: true,
        }),
      }),
      env as never
    );

    expect(response.status).toBe(422);
    expect(await response.json()).toMatchObject({
      code: "RELEASE_CLASSIFICATION_INCOMPLETE",
    });
  });

  it("puts the canonical release disclosure first even when the phrase appears later", () => {
    const disclosure = disclosureReview.visibleDisclosure.text as string;
    const caption = `Launch notes\n\n${disclosure}\n#creator`;

    expect(appendReleaseDisclosure(caption, disclosureReview)).toBe(
      `${disclosure}\n\n${caption}`
    );
  });

  it("normalizes one leading disclosure without duplicating it", () => {
    const disclosure = disclosureReview.visibleDisclosure.text as string;
    const alreadyLeading = `${disclosure}\nCaption body`;

    expect(appendReleaseDisclosure(alreadyLeading, disclosureReview)).toBe(
      `${disclosure}\n\nCaption body`
    );
    expect(
      appendReleaseDisclosure(`${disclosure}\n\nCaption body`, disclosureReview)
    ).toBe(`${disclosure}\n\nCaption body`);
  });

  it("requires an explicit audience disclosure language for every release", async () => {
    const input = {
      ...disclosureReview,
      reviewedAt: new Date().toISOString(),
      disclosureLanguage: undefined,
    };

    try {
      publicationReviewFromInput(input, { hasMedia: false });
      throw new Error("Expected the release review to be rejected");
    } catch (cause) {
      expect(cause).toBeInstanceOf(Response);
      const response = cause as Response;
      expect(response.status).toBe(422);
      expect(await response.json()).toMatchObject({
        code: "DISCLOSURE_LANGUAGE_REQUIRED",
      });
    }
  });

  it("automatic origin labels cannot be hidden by a client or forge human consent", () => {
    const review = publicationReviewFromInput(
      {
        policyVersion: disclosureReview.policyVersion,
        mode: "automatic-provenance",
        reviewedAt: new Date().toISOString(),
        disclosureLanguage: "en",
        containsAiGeneratedText: false,
        rightsConfirmed: true,
        substantiveHumanReview: true,
        visibleDisclosure: { required: false, text: "Forged" },
      },
      { hasMedia: true, authenticatedAiMedia: true, authenticatedAiText: true }
    );
    expect(review.visibleDisclosure).toMatchObject({
      required: true,
      text: "Content created or edited with AI assistance.",
    });
    expect(review.classificationAnswers.depictsRealPersonOrVoice).toBe(
      "unknown"
    );
    expect(review.classificationAnswers.publicInterestText).toBe("unknown");
    expect(review.rightsConfirmed).toBe(false);
    expect(review.substantiveHumanReview).toBe(false);
    expect(review.mode).toBe("automatic-provenance");
  });

  it("uses the per-release audience language instead of a conflicting UI projection", () => {
    const review = publicationReviewFromInput(
      {
        ...disclosureReview,
        reviewedAt: new Date().toISOString(),
        disclosureLanguage: "it",
        visibleDisclosure: {
          ...disclosureReview.visibleDisclosure,
          language: "en",
          text: "Forged English client preview",
        },
      },
      { hasMedia: false }
    );

    expect(review.disclosureLanguage).toBe("it");
    expect(review.visibleDisclosure).toMatchObject({
      language: "it",
      text: "Testo di interesse pubblico creato o modificato in modo sostanziale con IA.",
    });
  });

  it("server-canonicalizes English disclosure copy instead of trusting client text", () => {
    const review = publicationReviewFromInput(
      {
        ...disclosureReview,
        reviewedAt: new Date().toISOString(),
        disclosureLanguage: "en",
        visibleDisclosure: {
          ...disclosureReview.visibleDisclosure,
          language: "it",
          text: "Client-supplied replacement",
        },
      },
      { hasMedia: false }
    );

    expect(review.visibleDisclosure).toMatchObject({
      language: "en",
      text: "Public-interest text created or materially edited with AI.",
    });
  });

  it("does not infer generated versus manipulated media from real-person presence", () => {
    const withoutRealPerson = publicationReviewFromInput(
      {
        ...disclosureReview,
        reviewedAt: new Date().toISOString(),
        disclosureLanguage: "en",
        classificationAnswers: {
          aiGeneratedText: "no",
          realisticSyntheticMedia: "yes",
          depictsRealPersonOrVoice: "no",
          creativeOrFictionalWork: "yes",
          publicInterestText: "no",
        },
        rightsBasis: "owned-or-licensed",
      },
      { hasMedia: true }
    );
    const withRealPerson = publicationReviewFromInput(
      {
        ...disclosureReview,
        reviewedAt: new Date().toISOString(),
        disclosureLanguage: "en",
        classificationAnswers: {
          aiGeneratedText: "no",
          realisticSyntheticMedia: "yes",
          depictsRealPersonOrVoice: "yes",
          creativeOrFictionalWork: "yes",
          publicInterestText: "no",
        },
        rightsBasis: "documented-consent",
      },
      { hasMedia: true }
    );

    for (const review of [withoutRealPerson, withRealPerson]) {
      expect(review.visibleDisclosure.text).toBe(
        "AI-generated or AI-manipulated media."
      );
    }
  });

  it("places the exact Italian disclosure before the provider caption and hashtags", () => {
    const review = publicationReviewFromInput(
      {
        ...disclosureReview,
        reviewedAt: new Date().toISOString(),
        disclosureLanguage: "it",
      },
      { hasMedia: false }
    );
    const disclosure = review.visibleDisclosure.text as string;

    expect(appendReleaseDisclosure("Caption body\n\n#creator", review)).toBe(
      `${disclosure}\n\nCaption body\n\n#creator`
    );
  });

  it("keeps readiness blocked when no compliance operator is configured", async () => {
    const response = await worker.fetch(
      new Request("https://studio.example/api/compliance/status", {
        headers: {
          "oai-authenticated-user-email": "creator@example.com",
        },
      }),
      {
        ...env,
        DB: createD1StubWithOperatorRow(),
      } as never
    );

    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({
      status: {
        operatorIdentityConfigured: false,
        publicLaunchReady: false,
        blockers: expect.arrayContaining([
          "Configure the authorized compliance operator account",
        ]),
      },
    });
  });

  it("rejects compliance record updates when operator authorization is absent", async () => {
    const response = await worker.fetch(
      new Request("https://studio.example/api/compliance/operator", {
        method: "PUT",
        headers: {
          "content-type": "application/json",
          "oai-authenticated-user-email": "creator@example.com",
        },
        body: JSON.stringify({
          legalName: "Example Operator",
          entityType: "individual",
          releaseStatus: "public",
          firstEuAvailabilityDate: "2026-08-04",
          creativeScopeConfirmed: true,
        }),
      }),
      env as never
    );

    expect(response.status).toBe(503);
    expect(await response.json()).toEqual({
      error: "Compliance operator authorization is not configured",
      missing: ["COMPLIANCE_OPERATOR_OWNER_EMAIL"],
    });
  });

  it("rejects compliance updates from anyone but the configured operator", async () => {
    const response = await worker.fetch(
      new Request("https://studio.example/api/compliance/ai-literacy", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "oai-authenticated-user-email": "member@example.com",
        },
        body: JSON.stringify({ acknowledged: true }),
      }),
      {
        ...env,
        COMPLIANCE_OPERATOR_OWNER_EMAIL: "creator@example.com",
      } as never
    );

    expect(response.status).toBe(403);
  });

  it("rejects an implausible future first-EU-availability date", async () => {
    const response = await worker.fetch(
      new Request("https://studio.example/api/compliance/operator", {
        method: "PUT",
        headers: {
          "content-type": "application/json",
          "oai-authenticated-user-email": "creator@example.com",
        },
        body: JSON.stringify({
          legalName: "Example Operator",
          entityType: "individual",
          releaseStatus: "public",
          firstEuAvailabilityDate: "2099-01-01",
          creativeScopeConfirmed: true,
        }),
      }),
      {
        ...env,
        COMPLIANCE_OPERATOR_OWNER_EMAIL: "creator@example.com",
      } as never
    );

    expect(response.status).toBe(400);
    expect(await response.json()).toMatchObject({
      error: "Enter a valid first EU availability date",
    });
  });

  it("exposes a public detector without inferring that unmatched content is human", async () => {
    const response = await worker.fetch(
      new Request("https://studio.example/api/provenance/detect", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ sha256: "a".repeat(64) }),
      }),
      {
        ...env,
        AI_PROVENANCE_SIGNING_KEY:
          "test-only-provenance-signing-key-32-characters",
      } as never
    );

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({
      matched: false,
      verification: "unmatched",
    });
    expect(response.headers.get("X-REELassati-Retention")).toBe("none");
  });

  it("requires an owned video asset after removing the redundant analysis declaration", async () => {
    const response = await worker.fetch(
      new Request("https://studio.example/api/ai/analyze", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "oai-authenticated-user-email": "creator@example.com",
        },
        body: JSON.stringify({
          assetId: "owned-video",
        }),
      }),
      {
        ...env,
        OPENROUTER_API_KEY: "test-openrouter-key",
        AI_PROVENANCE_SIGNING_KEY:
          "test-only-provenance-signing-key-32-characters",
      } as never
    );

    expect(response.status).toBe(404);
    expect(await response.json()).toMatchObject({
      error: "Video asset not found",
    });
  });

  it("strips forged workspace provenance instead of persisting it", async () => {
    const fakeToken = "copied_foreign_token_0123456789";
    const response = await worker.fetch(
      new Request("https://studio.example/api/workspace", {
        method: "PUT",
        headers: {
          "content-type": "application/json",
          "oai-authenticated-user-email": "creator@example.com",
        },
        body: JSON.stringify({
          workspace: {
            version: 1,
            revision: 0,
            profile: { email: "creator@example.com", name: "Creator" },
            scripts: [
              {
                id: "manual-script",
                title: "Manual",
                hook: "Hook",
                body: "Body",
                cta: "CTA",
                fullScript: appendTextProvenanceMarker("Human copy", fakeToken),
                platform: "tiktok",
                tone: "direct",
                duration: 20,
                language: "en",
                createdAt: new Date().toISOString(),
                provenance: {
                  recordId: "foreign-record",
                  origin: "ai-generated",
                  operation: "script-generation",
                  provider: "forged",
                  model: "forged",
                  generatedAt: new Date().toISOString(),
                  policyVersion: AI_COMPLIANCE_POLICY_VERSION,
                  marking: {
                    scheme: "reelassati-provenance-v1",
                    method: "signed-record+sha256-fingerprint+text-token",
                    status: "verified",
                    publicToken: fakeToken,
                  },
                },
              },
            ],
          },
        }),
      }),
      {
        ...env,
        DB: createStatefulD1Stub(),
      } as never
    );

    expect(response.status).toBe(200);
    const body = (await response.json()) as {
      workspace: {
        scripts: Array<{ fullScript: string; provenance?: unknown }>;
      };
    };
    expect(body.workspace.scripts[0].fullScript).toBe("Human copy");
    expect(body.workspace.scripts[0].provenance).toBeUndefined();
  });

  it("routes only default text generation through Kimi subscription test mode", async () => {
    const originalFetch = globalThis.fetch;
    let providerUrl = "";
    let providerBody: Record<string, unknown> = {};
    globalThis.fetch = async (input, init) => {
      providerUrl = String(input);
      providerBody = JSON.parse(String(init?.body || "{}"));
      return Response.json({
        choices: [
          {
            message: {
              content:
                '{"title":"Test","hook":"Hook","body":"Body","cta":"CTA","fullScript":"Hook\\nBody\\nCTA"}',
            },
          },
        ],
      });
    };

    try {
      const response = await worker.fetch(
        new Request("https://studio.example/api/ai/script", {
          method: "POST",
          headers: {
            "content-type": "application/json",
            "oai-authenticated-user-email": "creator@example.com",
          },
          body: JSON.stringify({ topic: "A useful test" }),
        }),
        {
          ...env,
          DB: createStatefulD1Stub(),
          KIMI_TEST_MODE: "enabled",
          KIMI_TEST_OWNER_EMAIL: "creator@example.com",
          KIMI_CODE_API_KEY: "test-kimi-key",
          KIMI_CODE_MODEL: "k3-256k",
          OPENROUTER_API_KEY: "test-openrouter-key",
          AI_PROVENANCE_SIGNING_KEY:
            "test-only-provenance-signing-key-32-characters",
        } as never
      );

      expect(response.status).toBe(200);
      const body = (await response.json()) as {
        script: { provenance?: { marking?: { status?: string } } };
      };
      expect(body.script.provenance?.marking?.status).toBe("verified");
      expect(providerUrl).toBe(
        "https://api.kimi.com/coding/v1/chat/completions"
      );
      expect(providerBody.model).toBe("k3-256k");
    } finally {
      globalThis.fetch = originalFetch;
    }
  });

  it("keeps Kimi subscription mode owner-only", async () => {
    const originalFetch = globalThis.fetch;
    let providerUrl = "";
    globalThis.fetch = async input => {
      providerUrl = String(input);
      return Response.json({
        choices: [
          {
            message: {
              content:
                '{"title":"Test","hook":"Hook","body":"Body","cta":"CTA","fullScript":"Hook\\nBody\\nCTA"}',
            },
          },
        ],
      });
    };

    try {
      const response = await worker.fetch(
        new Request("https://studio.example/api/ai/script", {
          method: "POST",
          headers: {
            "content-type": "application/json",
            "oai-authenticated-user-email": "member@example.com",
          },
          body: JSON.stringify({ topic: "A useful owner-isolation test" }),
        }),
        {
          ...env,
          DB: createStatefulD1Stub(),
          KIMI_TEST_MODE: "enabled",
          KIMI_TEST_OWNER_EMAIL: "creator@example.com",
          KIMI_CODE_API_KEY: "test-kimi-key",
          OPENROUTER_API_KEY: "test-openrouter-key",
          AI_PROVENANCE_SIGNING_KEY:
            "test-only-provenance-signing-key-32-characters",
        } as never
      );

      expect(response.status).toBe(200);
      expect(providerUrl).toBe("https://openrouter.ai/api/v1/chat/completions");
    } finally {
      globalThis.fetch = originalFetch;
    }
  });

  it("round-trips generated marked text and rejects altered artifacts", async () => {
    const originalFetch = globalThis.fetch;
    globalThis.fetch = async () =>
      Response.json({
        choices: [
          {
            message: {
              content:
                '{"title":"Test","hook":"Hook","body":"Body","cta":"CTA","fullScript":"Hook\\nBody\\nCTA"}',
            },
          },
        ],
      });
    const DB = createStatefulD1Stub();
    const signingKey = "test-only-provenance-signing-key-32-characters";
    const workerEnv = {
      ...env,
      DB,
      OPENROUTER_API_KEY: "test-openrouter-key",
      AI_PROVENANCE_SIGNING_KEY: signingKey,
      AI_PROVENANCE_SIGNING_KEY_ID: "test-v1",
    };

    try {
      const generated = await worker.fetch(
        new Request("https://studio.example/api/ai/script", {
          method: "POST",
          headers: {
            "content-type": "application/json",
            "oai-authenticated-user-email": "creator@example.com",
          },
          body: JSON.stringify({ topic: "A provenance round trip" }),
        }),
        workerEnv as never
      );
      const generatedBody = (await generated.json()) as {
        script: { fullScript: string };
      };

      const exact = await worker.fetch(
        new Request("https://studio.example/api/provenance/detect", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ text: generatedBody.script.fullScript }),
        }),
        workerEnv as never
      );
      expect(await exact.json()).toMatchObject({
        matched: true,
        verification: "artifact-verified",
      });

      const altered = await worker.fetch(
        new Request("https://studio.example/api/provenance/detect", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            text: generatedBody.script.fullScript.replace("Body", "Changed"),
          }),
        }),
        workerEnv as never
      );
      expect(await altered.json()).toMatchObject({
        matched: false,
        recordFound: true,
        verification: "artifact-mismatch",
      });

      const rotated = await worker.fetch(
        new Request("https://studio.example/api/provenance/detect", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ text: generatedBody.script.fullScript }),
        }),
        {
          ...workerEnv,
          AI_PROVENANCE_SIGNING_KEY:
            "new-test-signing-key-at-least-32-characters",
          AI_PROVENANCE_SIGNING_KEY_ID: "test-v2",
          AI_PROVENANCE_VERIFICATION_KEYS_JSON: JSON.stringify({
            "test-v1": signingKey,
          }),
        } as never
      );
      expect(await rotated.json()).toMatchObject({
        matched: true,
        verification: "artifact-verified",
      });
    } finally {
      globalThis.fetch = originalFetch;
    }
  });

  it("rejects raw public video URLs before calling an explicitly selected analysis provider", async () => {
    const originalFetch = globalThis.fetch;
    let providerUrl = "";
    let providerBody: Record<string, unknown> = {};
    globalThis.fetch = async (input, init) => {
      providerUrl = String(input);
      providerBody = JSON.parse(String(init?.body || "{}"));
      return Response.json({
        choices: [
          {
            message: {
              content:
                '{"summary":"Reviewed","hook":{"score":70},"pacing":{"score":75},"retention":[],"changes":[]}',
            },
          },
        ],
      });
    };

    try {
      const response = await worker.fetch(
        new Request("https://studio.example/api/ai/analyze", {
          method: "POST",
          headers: {
            "content-type": "application/json",
            "oai-authenticated-user-email": "creator@example.com",
          },
          body: JSON.stringify({
            publicUrl: "https://media.example.com/test.mp4",
            sourceRightsConfirmed: true,
          }),
        }),
        {
          ...env,
          DB: createStatefulD1Stub(),
          KIMI_TEST_MODE: "enabled",
          KIMI_CODE_API_KEY: "test-kimi-key",
          OPENROUTER_API_KEY: "test-openrouter-key",
          OPENROUTER_ANALYSIS_MODEL: "google/gemini-2.5-flash",
          AI_PROVENANCE_SIGNING_KEY:
            "test-only-provenance-signing-key-32-characters",
        } as never
      );

      expect(response.status).toBe(422);
      expect(await response.json()).toMatchObject({
        error: expect.stringContaining("owned asset ID"),
      });
      expect(providerUrl).toBe("");
      expect(providerBody).toEqual({});
    } finally {
      globalThis.fetch = originalFetch;
    }
  });

  it("never exposes provider-supplied publication or legacy video errors", () => {
    const errorLog = vi.spyOn(console, "error").mockImplementation(() => {});
    const basePost: ScheduledPost = {
      id: "post_provider_failure",
      caption: "Caption",
      hashtags: [],
      accountIds: ["account_1"],
      platforms: ["tiktok"],
      status: "publishing",
      createdAt: "2026-08-04T00:00:00.000Z",
    };

    try {
      const post = providerPostState(
        basePost,
        {
          status: "failed",
          error: "secret upstream diagnostic with bearer-token material",
          platforms: [
            {
              platform: "tiktok",
              message: "private account-level provider diagnostic",
            },
          ],
        },
        "2026-08-04T00:01:00.000Z"
      );
      expect(post.failureReason).toMatch(
        /^The publishing provider reported a delivery failure\. Reference: [0-9a-f-]{36}\.$/i
      );
      expect(post.failureReason).not.toContain("secret upstream");
      expect(post.failureReason).not.toContain("private account-level");

      const videoJob = jobFromRow({
        id: "video_provider_failure",
        owner_email: "creator@example.com",
        provider_job_id: "provider_job_1",
        project_id: null,
        prompt: "A clip",
        status: "failed",
        progress: 100,
        result_asset_id: null,
        error: "provider body contained private diagnostic details",
        payload: "{}",
        finalizing_at: null,
        created_at: "2026-08-04T00:00:00.000Z",
        updated_at: "2026-08-04T00:01:00.000Z",
      });
      expect(videoJob.error).toBe(
        "The video job could not be completed. Retry once; if it continues, contact support."
      );
      expect(videoJob.error).not.toContain("private diagnostic");
      expect(videoJob).not.toHaveProperty("providerJobId");
      expect(videoJob.continuity).toEqual({
        mode: "new",
        rootJobId: "video_provider_failure",
      });
      expect(errorLog).toHaveBeenCalledWith(
        "REELassati provider operation failed",
        expect.objectContaining({
          reference: expect.any(String),
          provider: "Zernio",
          operation: "publication-delivery-status",
        })
      );
    } finally {
      errorLog.mockRestore();
    }
  });

  it("recovers a Zernio 409 from the consumed provider body without duplicating the post", async () => {
    const originalFetch = globalThis.fetch;
    const errorLog = vi.spyOn(console, "error").mockImplementation(() => {});
    const requests: Array<{ url: string; method: string }> = [];
    globalThis.fetch = async (input, init) => {
      const url = String(input);
      const method = stringMethod(init?.method);
      requests.push({ url, method });
      if (method === "POST") {
        return Response.json(
          {
            message: "private provider conflict detail",
            details: { existingPostId: "existing_post_123" },
          },
          { status: 409 }
        );
      }
      return Response.json({ id: "existing_post_123", status: "scheduled" });
    };

    try {
      const result = await submitZernioPost(
        { ZERNIO_API_KEY: "test-zernio-key" } as never,
        "stable_intent_123",
        JSON.stringify({ content: "Ready" })
      );

      expect(result).toEqual({
        id: "existing_post_123",
        status: "scheduled",
      });
      expect(requests).toEqual([
        { url: "https://zernio.com/api/v1/posts", method: "POST" },
        {
          url: "https://zernio.com/api/v1/posts/existing_post_123",
          method: "GET",
        },
      ]);
    } finally {
      globalThis.fetch = originalFetch;
      errorLog.mockRestore();
    }
  });
});

function stringMethod(value: string | undefined): string {
  return value || "GET";
}
