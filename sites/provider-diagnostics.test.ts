import { describe, expect, it } from "vitest";
import { openRouterErrorDiagnostics } from "./provider-diagnostics";

const requestId = "gen-1792505102-io4yKLGK7CI2zXigOKBv";
const field =
  "generation_config.response_schema.properties[changes].items.properties[parameters].properties[fit].enum[2]";

describe("bounded provider error diagnostics", () => {
  it.each([
    ["This request requires more credits, or fewer max_tokens. You can only afford 7,321.", "output-reservation"],
    ["Insufficient credits for this request. Private account detail.", "provider-credit-balance"],
    ["Payment required", undefined],
  ])("classifies an upstream billing refusal without retaining private details", (message, reportedIssue) => {
    const result = openRouterErrorDiagnostics({ error: { code: 402, message } }, new Headers());
    expect(result).toEqual({ upstreamCode: "402", ...(reportedIssue ? { reportedIssue } : {}) });
  });
  it.each([
    ["openrouter_credits", "provider-credit-balance"],
    ["openrouter_key_limit", "provider-key-limit"],
    ["openrouter_in_flight_budget", "provider-in-flight-budget"],
  ] as const)("identifies the documented 402 limit %s even without a body code", (limit, issue) => {
    const result = openRouterErrorDiagnostics({ error: { metadata: {
      limit_source: limit, private_value: "secret", reason: "unrecognized reason",
    } } }, new Headers(), 402);
    expect(result).toEqual({ billingLimitSource: limit, reportedIssue: issue });
    expect(openRouterErrorDiagnostics({ error: { metadata: {
      limit_source: "secret",
    } } }, new Headers(), 402)).toEqual({});
  });
  it("distinguishes an oversized request from the account balance and from temporary holds", () => {
    const metadata = {
      limit_source: "openrouter_credits",
      reason: "weight_exceeds_budget",
      remedy_hint: "private account information",
    };
    expect(
      openRouterErrorDiagnostics(
        { error: { code: 402, message: "Insufficient credits", metadata } },
        new Headers()
      )
    ).toEqual({
      upstreamCode: "402",
      billingLimitSource: "openrouter_credits",
      reportedIssue: "request-cost-reservation",
    });
    expect(
      openRouterErrorDiagnostics(
        {
          error: {
            code: 402,
            metadata: {
              ...metadata,
              limit_source: "openrouter_key_limit",
              reason: "in_flight_budget_exhausted",
            },
          },
        },
        new Headers()
      ).reportedIssue
    ).toBe("provider-key-limit");
  });
  it.each([
    ["engine_overloaded_error", "engine-overload"],
    ["exceeded_current_quota_error", "quota"],
    ["rate_limit_reached_error", "rate"],
  ] as const)("classifies a structured %s without retaining provider text", (code, category) => {
    for (const fields of [
      { provider_code: code },
      { raw: JSON.stringify({ error: { type: code, message: "PRIVATE" } }) },
    ]) {
      const result = openRouterErrorDiagnostics({
        openrouter_metadata: { attempt: 2, summary: "PRIVATE", attempts: [{ provider: "PRIVATE" }] },
        error: { code: 429, message: "PRIVATE", metadata: { ...fields, error_type: "rate_limit_exceeded" } },
      }, new Headers({ "Retry-After": "17" }));
      expect(result).toEqual({
        errorType: "rate_limit_exceeded", upstreamCode: "429", reportedIssue: "rate-limit",
        routeAttempt: "multiple", limitKind: category, retryAfterSeconds: 17,
      });
    }
  });
  it("keeps unavailable route state unknown and ignores invalid or unrelated fields", () => {
    for (const attempt of [undefined, null, false, "0", -1, 0.1, 1e30, { private: "PRIVATE" }]) {
      const result = openRouterErrorDiagnostics({
        openrouter_metadata: { attempt, region: "PRIVATE" },
        error: { message: "engine_overloaded_error", metadata: { provider_code: "PRIVATE", raw: "PRIVATE" } },
      }, new Headers({ "Retry-After": "86401" }), 429);
      expect(result).toEqual({ reportedIssue: "rate-limit" });
    }
    const payload = {
      openrouter_metadata: { attempt: 1 },
      error: { code: 402, metadata: { provider_code: "engine_overloaded_error" } },
    };
    expect(openRouterErrorDiagnostics(payload, new Headers({ "Retry-After": "5" }), 402))
      .toEqual({ upstreamCode: "402" });
    expect(openRouterErrorDiagnostics({
      error: { code: 429, metadata: { provider_code: "engine_overloaded_error",
        raw: JSON.stringify({ error: { type: "rate_limit_reached_error" } }) } },
    }, new Headers())).not.toHaveProperty("limitKind");
  });
  it("retains canonical streamed errors without leaking unknown metadata", () => {
    expect(openRouterErrorDiagnostics({error: {code: 502, metadata: {
      error_type: "provider_unavailable", provider_code: "UNAVAILABLE",
      raw: "PRIVATE SOURCE TEXT", provider_name: "PRIVATE PROVIDER VALUE",
    }}}, new Headers())).toEqual({
      errorType: "provider_unavailable", upstreamCode: "UNAVAILABLE",
    });
    expect(openRouterErrorDiagnostics({error: {metadata: {
      error_type: "PRIVATE SOURCE TEXT", provider_code: "PRIVATE_API_KEY",
    }}}, new Headers())).toEqual({});
  });
  it("retains schema location and correlation without retaining raw provider messages", () => {
    const result = openRouterErrorDiagnostics(
      {
        id: requestId,
        error: {
          code: 400,
          message: "Provider returned error",
          metadata: {
            raw: JSON.stringify({
              error: {
                code: 400,
                status: "INVALID_ARGUMENT",
                message:
                  "Invalid value at '" + field + "': null is not a string",
                details: [
                  {
                    fieldViolations: [
                      {
                        field,
                        description: "response_schema enum value invalid",
                      },
                    ],
                  },
                ],
              },
            }),
          },
        },
      },
      new Headers()
    );
    expect(result).toEqual({
      upstreamRequestId: requestId,
      upstreamCode: "INVALID_ARGUMENT",
      reportedIssue: "response-schema",
      reportedField: field,
    });
    expect(JSON.stringify(result)).not.toContain("null is not a string");
  });

  it.each([
    ["Rate limit exceeded; PRIVATE_KEY", "rate-limit"],
    ["Too many requests", "rate-limit"],
    ["Unable to decode video inline_data", "media-input"],
    ["Token count exceeds the maximum context limit", "context-limit"],
    ["Unsupported parameter: seed", "unsupported-parameter"],
  ])("classifies %s without copying the message", (message, reportedIssue) => {
    expect(
      openRouterErrorDiagnostics({ error: { message } }, new Headers())
    ).toEqual({ reportedIssue });
  });

  it("redacts unknown field names and ignores credentials, URLs and free-form codes", () => {
    const secret = "PRIVATE_CUSTOMER_TEXT";
    const raw = {
      error: {
        message: "Invalid response_schema",
        status: secret,
        details: [
          {
            fieldViolations: [
              {
                field: "response_schema.properties[" + secret + "].type",
                description: "data:video/mp4;base64,PRIVATE_FILE",
              },
            ],
          },
        ],
      },
    };
    const result = openRouterErrorDiagnostics(
      {
        id: secret,
        error: {
          code: secret,
          metadata: { raw: JSON.stringify(raw), api_key: "PRIVATE_KEY" },
        },
      },
      new Headers({
        authorization: "Bearer PRIVATE_TOKEN",
        "x-request-id": "PRIVATE_KEY",
      })
    );
    expect(result).toEqual({
      reportedIssue: "response-schema",
      reportedField: "response_schema.properties[*].type",
    });
    expect(JSON.stringify(result)).not.toMatch(/PRIVATE|base64|Bearer/);
  });

  it("ignores malformed or oversized raw errors and accepts only known request ID shapes", () => {
    expect(
      openRouterErrorDiagnostics(
        { error: { metadata: { raw: "not JSON" } } },
        new Headers()
      )
    ).toEqual({});
    expect(
      openRouterErrorDiagnostics(
        { error: { metadata: { raw: "response_schema".repeat(4000) } } },
        new Headers()
      )
    ).toEqual({});
    expect(
      openRouterErrorDiagnostics(
        {},
        new Headers({ "x-generation-id": requestId })
      )
    ).toEqual({ upstreamRequestId: requestId });
    expect(openRouterErrorDiagnostics(null, new Headers())).toEqual({});
  });

  it.each([
    "messages[1234567890123456].content",
    "response_schema.https://private.example",
    "response_schema.private-email@example.com",
  ])("drops an unsafe field path %s", field => {
    const diagnostic = openRouterErrorDiagnostics(
      {
        error: {
          metadata: {
            raw: JSON.stringify({
              error: {
                details: [{ fieldViolations: [{ field }] }],
              },
            }),
          },
        },
      },
      new Headers()
    );
    expect(diagnostic.reportedField).toBeUndefined();
    expect(JSON.stringify(diagnostic)).not.toMatch(
      /private|1234567890123456|example\.com/i
    );
  });
});
