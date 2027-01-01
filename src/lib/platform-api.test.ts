import { SCRIPT_RETRY_UNAVAILABLE } from "@contracts/action-tariff";
import { createEmptyWorkspace } from "@contracts/workspace";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  platformApi,
  PlatformApiError,
  captureUploadRequestScope,
} from "./platform-api";
import { supabase } from "@/lib/supabase/client";
import { ANALYZER_STREAM_TYPE } from "@contracts/analyzer-transport";
import { PLAN_REVIEW, readPlanReview, REVIEW_REQUEST_TYPE } from "@contracts/planning-review";
import { normalizeEditorChatState } from "@contracts/editor-chat-state";
import { executionModel } from "@contracts/model-plan";
import { PLANNING_SOURCE_PROOF } from "@contracts/planning-source-proof";
import {
  editorChatRetryAt, editorFailureMessage, manualEditorRetryRequest, PLANNING_EDITOR_REFRESH, PLANNING_EDITOR_REOPEN,
} from "@contracts/editor-errors";
import { publicProviderFailure } from "../../sites/provider-failure";
const planCapabilities = () =>
  Response.json({
    capabilities: {
      editPlanTransportVersion: "foreground-v1",
      editingModel: "moonshotai/kimi-k3",
    },
  });

beforeEach(() => {
  vi.stubGlobal("sessionStorage", { getItem: () => null });
  vi.spyOn(supabase.auth, "getSession").mockResolvedValue({
    data: {
      session: {
        access_token: "test-owner-token",
        expires_at: Math.floor(Date.now() / 1000) + 3600,
        user: { id: "owner", email: "creator@example.com" },
      },
    },
    error: null,
  } as never);
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("refreshing planning access", () => {
  const versions = (specialist: boolean, version?: string) =>
    Response.json({
      capabilities: {
        ai: true, editPlanTransportVersion: "foreground-v1",
        editingModel: executionModel(specialist), specialistModels: specialist,
        planningSourceProofVersion: version,
      },
    });

  it.each([
    [false, false, undefined, undefined],
    [true, true, PLANNING_SOURCE_PROOF, undefined],
    [true, true, undefined, PLANNING_EDITOR_REFRESH],
    [true, true, "unknown", PLANNING_EDITOR_REFRESH],
    [false, true, PLANNING_SOURCE_PROOF, PLANNING_EDITOR_REOPEN],
    [true, false, undefined, PLANNING_EDITOR_REOPEN],
  ] as const)("only reads capabilities for the quoted profile (%s, %s, %s)", async (quoted, active, version, reason) => {
    const fetchMock = vi.fn().mockResolvedValueOnce(versions(active, version));
    vi.stubGlobal("fetch", fetchMock);
    const scope = await captureUploadRequestScope();
    const ctrl = new AbortController();
    const read = platformApi.verifyPlanningService(scope, ctrl.signal, quoted);
    if (reason) await expect(read).rejects.toMatchObject({ status: 409, message: reason });
    else await expect(read).resolves.toBeUndefined();
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0];
    expect(String(url)).toMatch(/\/api\/capabilities$/);
    expect(init.body).toBeUndefined();
    expect(init.method ?? "GET").toBe("GET");
    expect(init.cache).toBe("no-store");
    expect(init.signal).toBe(ctrl.signal);
    expect(init.headers["X-Reelassati-Brand"]).toBe(scope.brandId);
  });

  it.each(["brand", "subject", "abort"])("discards a stale capability reply on %s", async change => {
    const scope = await captureUploadRequestScope();
    const abort = new AbortController();
    const fetchMock = vi.fn().mockImplementationOnce(() => {
      if (change === "brand") vi.stubGlobal("sessionStorage", { getItem: () => "another" });
      if (change === "subject") vi.mocked(supabase.auth.getSession).mockResolvedValue({
        data: { session: {
          access_token: "test-changed-session", user: { id: "another", email: scope.ownerEmail },
        } }, error: null,
      } as never);
      if (change === "abort") abort.abort();
      return Promise.resolve(versions(true, PLANNING_SOURCE_PROOF));
    });
    vi.stubGlobal("fetch", fetchMock);
    await expect(platformApi.verifyPlanningService(scope, abort.signal, true)).rejects.toBeDefined();
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it.each([
    [true, true, PLANNING_EDITOR_REFRESH],
    [true, false, PLANNING_EDITOR_REOPEN],
    [false, true, PLANNING_EDITOR_REOPEN],
  ] as const)("still checks the profile after a long source review (%s → %s)", async (quoted, active, message) => {
    const fetchMock = vi.fn().mockResolvedValueOnce(versions(active));
    vi.stubGlobal("fetch", fetchMock);
    await expect(platformApi.generateEditPlan({
      command: "Hold this direction", project: {} as never, selectedClipIds: [],
      contentReview: true, acceptedCredits: 5, model: executionModel(quoted),
      ...(quoted ? { sourceReviewInputs: {
        version: PLANNING_SOURCE_PROOF, records: [{ assetId: "a", recordId: "record" }],
        clock: "0".repeat(64),
      } } : {}),
    })).rejects.toMatchObject({ status: 409, message });
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(String(fetchMock.mock.calls[0][0])).toMatch(/\/api\/capabilities$/);
  });
});

describe("platform API transport", () => {
  it.each([
    ["released", "failed", 1],
    ["reserved", "failed", 0],
    ["absent", "failed", 0],
    ["invalid", "failed", 0],
    ["released", "in_progress", 0],
    ["settled", "completed", 1],
  ])("refreshes the header after a video poll with %s and %s", async (status, outcome, expected) => {
    const dispatchEvent = vi.fn();
    vi.stubGlobal("window", { dispatchEvent, location: { origin: "https://studio.example" } });
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(Response.json({
      job: { id: "local-job", status: outcome },
      ...(status === "absent" ? {} : { creditReceipt: {
        id: status === "invalid" ? "" : "hold",
        status: status === "invalid" ? "released" : status,
        credits: status === "settled" ? 170 : 0,
      } }),
    })));
    await platformApi.videoJob("local-job");
    expect(dispatchEvent).toHaveBeenCalledTimes(expected as number);
    if (expected) expect(dispatchEvent.mock.calls[0][0].type).toBe("reelassati:credits-changed");
  });

  it.each([
    ["auto", false], ["auto", true], ["chat", false], ["chat", true],
  ] as const)("preserves a cut-short %s plan and its receipt without replay (streamed %s)", async (kind, streamed) => {
    const creditReceipt = { id: "planner", credits: 0, status: "released" };
    const body = {
      error: "private provider output and timings", reason: "edit_plan_output_limit",
      reference: "diagnostic-id", creditReceipt,
    };
    const response = streamed
      ? new Response(JSON.stringify({ type: "result", status: 422, body: JSON.stringify(body) }) + "\n",
          { headers: { "Content-Type": ANALYZER_STREAM_TYPE } })
      : Response.json(body, { status: 422 });
    const fetchMock = vi.fn();
    if (kind === "auto") fetchMock.mockResolvedValueOnce(planCapabilities());
    vi.stubGlobal("fetch", fetchMock.mockResolvedValueOnce(response));
    const onCreditReceipt = vi.fn();
    const request = kind === "auto"
      ? platformApi.generateEditPlan({
          project: {} as never, command: "Auto-edit", selectedClipIds: [],
        }, { onCreditReceipt })
      : platformApi.editorChat({
          projectId: "project", requestId: "request", prompt: "Edit",
          mode: "ask", executionMode: "plan", maxCredits: 5,
        }, { onCreditReceipt });
    const failure = await request.catch(error => error);
    expect(failure).toBeInstanceOf(PlatformApiError);
    expect(failure).toMatchObject({
      status: 422, reason: body.reason, reference: body.reference, releasedEditorPlan: kind === "chat",
      message: "The edit plan was cut short. No changes were applied. Try one change at a time.",
    });
    expect(editorFailureMessage(failure)).toBe(failure.message);
    expect(failure.releasedPlanTimeoutReceiptId).toBeUndefined();
    expect(onCreditReceipt).toHaveBeenCalledExactlyOnceWith(creditReceipt);
    expect(fetchMock).toHaveBeenCalledTimes(kind === "auto" ? 2 : 1);
  });

  it.each([
    [404, {}, true], [503, {}, false], [404, { creditReceipt: {} }, false],
    [404, { creditReceipt: { id: "prior", credits: 5, status: "settled" } }, false],
    [404, { requestInProgress: true }, false], [404, { reason: undefined }, false],
  ] as const)("limits reference preflight to an unbilled chat rejection · %s %j", async (status, extra, valid) => {
    const body = JSON.stringify({ error: "private details", reason: "editor_reference_unavailable", ...extra });
    const reply = async () => new Response(JSON.stringify({ type: "result", status, body }) + "\n",
      { headers: { "Content-Type": ANALYZER_STREAM_TYPE } });
    vi.stubGlobal("fetch", vi.fn().mockImplementation(reply));
    const error = await platformApi.editorChat({
      projectId: "project", requestId: "request", prompt: "Change title",
      mode: "ask", executionMode: "execute", maxCredits: 5, references: [{ assetId: "file" }],
    }).catch(error => error);
    expect(error).toBeInstanceOf(PlatformApiError);
    expect(error.status).toBe(status);
    expect(error.reason).toBe(valid ? "editor_reference_unavailable" : undefined);
    if (valid) expect(error.message).toBe("A reference file is unavailable.");
    const unrelated = await platformApi.session().catch(error => error);
    expect(unrelated).toBeInstanceOf(PlatformApiError);
    expect(unrelated.reason).toBeUndefined();
  });

  it("only accepts the typed plan limit on a 422 from planning", async () => {
    const body = { reason: "edit_plan_output_limit", error: "private" };
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(Response.json(body, { status: 422 }))
      .mockResolvedValueOnce(planCapabilities())
      .mockResolvedValueOnce(Response.json(body, { status: 503 }));
    vi.stubGlobal("fetch", fetchMock);
    const unrelated = await platformApi.session().catch(error => error);
    const outage = await platformApi.generateEditPlan({
      project: {} as never, command: "Edit", selectedClipIds: [],
    }).catch(error => error);
    for (const error of [unrelated, outage]) {
      expect(error).toBeInstanceOf(PlatformApiError);
      expect(error.reason).toBeUndefined();
      expect(editorFailureMessage(error)).not.toContain("cut short");
    }
    expect(fetchMock).toHaveBeenCalledTimes(3);
  });

  it.each([
    [504, "released", true], [504, "settled", false], [504, "reserved", false],
    [504, "absent", false], [504, "invalid", false],
    [422, "released", false], [502, "released", false], [503, "released", false],
  ] as const)("identifies a released Auto-edit timeout only from its own receipt (%s %s)",
    async (status, ledger, eligible) => {
      const fetchMock = vi.fn().mockResolvedValueOnce(planCapabilities()).mockResolvedValueOnce(
        new Response(JSON.stringify({
          type: "result", status,
          body: JSON.stringify({
            error: "The edit plan is incomplete. No edit was applied.",
            ...(ledger !== "absent" && { creditReceipt: {
              id: ledger === "invalid" ? "" : "planner", credits: 0,
              status: ledger === "invalid" ? "released" : ledger,
            } }),
          }),
        }) + "\n", { headers: { "Content-Type": ANALYZER_STREAM_TYPE } })
      );
      vi.stubGlobal("fetch", fetchMock);
      const error = await platformApi.generateEditPlan({
        project: {} as never, command: "Auto-edit", selectedClipIds: [],
      }).catch(e => e);
      expect(error).toBeInstanceOf(PlatformApiError);
      expect(error.releasedPlanTimeoutReceiptId).toBe(eligible ? "planner" : undefined);
      expect(error.releasedEditorPlan).toBe(false);
      expect(editorChatRetryAt(error)).toBeUndefined();
      expect(fetchMock).toHaveBeenCalledTimes(2);
    });

  it("preserves timeout recovery only on its failed Auto-edit and matching latest released receipt", () => {
    const activity = {
      role: "assistant", id: "retry", createdAt: new Date().toISOString(), status: "failed",
      activity: { kind: "auto-edit", steps: [] }, text: "Failed",
      releasedPlanTimeoutReceiptId: "planner",
      creditReceipts: [{ id: "review", credits: 10, status: "settled" },
        { id: "planner", credits: 0, status: "released" }],
    };
    const reload = (patch: object) => normalizeEditorChatState(JSON.parse(JSON.stringify({
      messages: [{ ...activity, ...patch }],
    })))?.messages[0];
    expect(reload({})?.releasedPlanTimeoutReceiptId).toBe("planner");
    expect(reload({})?.rateLimitRetryAt).toBeUndefined();
    for (const patch of [
      { releasedPlanTimeoutReceiptId: undefined }, { releasedPlanTimeoutReceiptId: "other" },
      { status: "stopped" }, { role: "user" }, { activity: undefined }, { creditReceipts: [] },
      { creditReceipts: [{ id: "planner", credits: 0, status: "reserved" }] },
      { creditReceipts: [...activity.creditReceipts, { id: "other", credits: 0, status: "released" }] },
    ]) expect(reload(patch)?.releasedPlanTimeoutReceiptId).toBeUndefined();
  });

  it.each(["released", "settled", "reserved", "absent"])(
    "chooses a fresh manual retry only for a released chat failure (%s)",
    async status => {
      const request = {
        projectId: "project", requestId: "original-test-plan", prompt: "Tighten this cut",
        mode: "ask" as const, executionMode: "plan" as const, maxCredits: 5,
      };
      const fetchMock = vi.fn().mockResolvedValue(Response.json({
        error: "Planning failed", ...(status === "absent" ? {} : {
          creditReceipt: {id:"ledger-test", credits:0, status},
        }),
      }, {status:422}));
      vi.stubGlobal("fetch", fetchMock);
      const failure = await platformApi.editorChat(request).catch(e => e);
      expect(failure).toBeInstanceOf(PlatformApiError);
      const retryAt = editorChatRetryAt(failure, 1000);
      expect(retryAt).toBe(status === "released" ? 1000 : undefined);
      const retry = manualEditorRetryRequest(request, retryAt, 1000);
      expect(retry.requestId === request.requestId).toBe(status !== "released");
      expect(manualEditorRetryRequest(request, retryAt, 1001).requestId).toBe(retry.requestId);
      expect(fetchMock).toHaveBeenCalledTimes(1);
    }
  );
  it.each([false, true])(
    "preserves the service billing failure through HTTP/foreground transport (%s), without retrying",
    async streamed => {
      const failure = publicProviderFailure(
        "OpenRouter",
        402,
        "billing-reference"
      );
      const response = streamed
        ? new Response(
            JSON.stringify({ type: "pending" }) +
              "\n" +
              JSON.stringify({
                type: "result",
                status: failure.status,
                body: JSON.stringify(failure.body),
              }) +
              "\n",
            { headers: { "Content-Type": ANALYZER_STREAM_TYPE } }
          )
        : Response.json(failure.body, { status: failure.status });
      const fetchMock = vi
        .fn()
        .mockResolvedValueOnce(planCapabilities())
        .mockResolvedValueOnce(response);
      vi.stubGlobal("fetch", fetchMock);
      const failureResult = await platformApi
        .generateEditPlan({
          project: {} as never,
          command: "Edit",
          selectedClipIds: [],
        })
        .catch(error => error);
      expect(failureResult).toMatchObject({
        status: 503,
        reason: "provider_billing_unavailable",
        reference: "billing-reference",
      });
      expect(editorFailureMessage(failureResult)).toBe(
        "Reel is paused by a service billing issue. Please contact support."
      );
      expect(fetchMock).toHaveBeenCalledTimes(2);
    }
  );
  it.each(["chat", "story-sections"])(
    "keeps the %s result on foreground transport without repeating the paid request",
    async kind => {
      const fetchMock = vi.fn().mockResolvedValue(
        new Response(
          JSON.stringify({ type: "pending" }) +
            "\n" +
            JSON.stringify({
              type: "result",
              status: 200,
              body: JSON.stringify({ message: "Ready", actions: [] }),
            }) +
            "\n",
          { headers: { "Content-Type": ANALYZER_STREAM_TYPE } }
        )
      );
      vi.stubGlobal("fetch", fetchMock);
      const abort = new AbortController();
      const result =
        kind === "chat"
          ? platformApi.editorChat(
              {
                projectId: "project",
                requestId: "request",
                prompt: "Adjust audio",
                mode: "ask",
                executionMode: "plan",
                maxCredits: 5,
              },
              { signal: abort.signal }
            )
          : platformApi.findStorySections("project", "request", {
              signal: abort.signal,
            });
      await expect(result).resolves.toMatchObject({
        message: "Ready",
        actions: [],
      });
      expect(fetchMock).toHaveBeenCalledTimes(1);
      expect(fetchMock.mock.calls[0][1].headers).toMatchObject({
        Accept: ANALYZER_STREAM_TYPE,
      });
      expect(fetchMock.mock.calls[0][1].signal).toBe(abort.signal);
    }
  );
  it("retries a disconnected workspace save once with the identical write receipt", async () => {
    const workspace = createEmptyWorkspace("creator@example.com");
    const fetchMock = vi
      .fn()
      .mockRejectedValueOnce(new TypeError("Failed to fetch"))
      .mockResolvedValueOnce(Response.json({ workspace }));
    vi.stubGlobal("fetch", fetchMock);
    await expect(platformApi.saveWorkspace(workspace)).resolves.toMatchObject({
      workspace: { revision: workspace.revision },
    });
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(fetchMock.mock.calls[0][1].body).toBe(
      fetchMock.mock.calls[1][1].body
    );
    expect(JSON.parse(fetchMock.mock.calls[0][1].body).writeId).toMatch(
      /^[\w-]+$/
    );
  });
  it("compresses large writes only after negotiation, and preserves their receipt across a server rollback", async () => {
    const workspace = createEmptyWorkspace("creator@example.com");
    const writeId = "large-workspace-write";
    const large = Object.assign(workspace, { fixture: "ab".repeat(90_000) });
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(Response.json({ workspace, workspaceSaveGzip: true }))
      .mockResolvedValueOnce(Response.json({ error: "Request body is not valid JSON" }, { status: 400 }))
      .mockResolvedValueOnce(Response.json({ workspace }))
      .mockResolvedValueOnce(Response.json({ workspace }));
    vi.stubGlobal("fetch", fetchMock);
    await platformApi.workspace();
    await platformApi.saveWorkspace(large, undefined, writeId);
    const compressed = fetchMock.mock.calls[1][1];
    expect(compressed.headers["Content-Type"]).toBe("application/gzip");
    const plain = fetchMock.mock.calls[2][1].body;
    expect(compressed.body.size).toBeLessThan(plain.length / 5);
    expect(await new Response(compressed.body.stream().pipeThrough(new DecompressionStream("gzip"))).text()).toBe(plain);
    expect(JSON.parse(plain)).toEqual({ workspace: large, writeId });
    await platformApi.saveWorkspace(large, undefined, writeId);
    expect(fetchMock.mock.calls[3][1].body).toBe(plain);
  });
  it("does not loop saves or retry a conflict", async () => {
    const fetchMock = vi.fn().mockRejectedValue(new TypeError("offline"));
    vi.stubGlobal("fetch", fetchMock);
    await expect(
      platformApi.saveWorkspace(createEmptyWorkspace("creator@example.com"))
    ).rejects.toThrow("offline");
    expect(fetchMock).toHaveBeenCalledTimes(2);
    fetchMock
      .mockReset()
      .mockResolvedValue(Response.json({ error: "Conflict" }, { status: 409 }));
    await expect(
      platformApi.saveWorkspace(createEmptyWorkspace("creator@example.com"))
    ).rejects.toMatchObject({ status: 409 });
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it.each([
    ["missing-story-assessment", true, "missing-story-assessment"],
    ["PRIVATE_UNTRUSTED_PROVIDER_DETAIL", true, undefined],
    ["constructor", true, undefined],
    ["missing-channels", false, undefined],
  ])(
    "keeps only a known analyzer validation code (%s)",
    async (reason, analysisIncomplete, expected) => {
      const fetchMock = vi.fn().mockResolvedValue(
        Response.json(
          {
            error: "Incomplete report",
            reason,
            analysisIncomplete,
            reference: "safe-review-123",
          },
          { status: 422 }
        )
      );
      vi.stubGlobal("fetch", fetchMock);
      await expect(
        platformApi.analyzeVideo({ assetId: "owned", platform: "tiktok" })
      ).rejects.toMatchObject({
        status: 422,
        reason: expected,
        reference: "safe-review-123",
      });
      expect(fetchMock).toHaveBeenCalledTimes(1);
    }
  );
  it.each([200, 400, 504])(
    "uses the streamed analyzer's terminal HTTP %s without repeating its paid request",
    async status => {
      const body =
        status === 200
          ? { summary: "Validated report" }
          : { error: "Incomplete report", reference: "analysis-ref-123" };
      const fetchMock = vi.fn().mockResolvedValue(
        new Response(
          JSON.stringify({ type: "pending" }) +
            "\n" +
            JSON.stringify({
              type: "result",
              status,
              body: JSON.stringify(body),
            }) +
            "\n",
          { headers: { "Content-Type": ANALYZER_STREAM_TYPE } }
        )
      );
      vi.stubGlobal("fetch", fetchMock);
      const result = platformApi.analyzeVideo({
        assetId: "owned",
        platform: "tiktok",
      });
      if (status === 200) await expect(result).resolves.toMatchObject(body);
      else
        await expect(result).rejects.toMatchObject({
          status,
          reference: "analysis-ref-123",
        });
      expect(fetchMock).toHaveBeenCalledTimes(1);
      expect(fetchMock.mock.calls[0][1].headers).toMatchObject({
        Accept: ANALYZER_STREAM_TYPE,
      });
    }
  );
  it.each([
    "lost",
    "absent",
    "wrong-id",
    "wrong-submission",
    "changed-owner",
    "wrong-quote",
    "released",
    "reserved",
    "old-worker",
    "normal",
    "raced",
  ])("reports one verified layout debit or unknown after %s", async scenario => {
    const scope = await captureUploadRequestScope();
    const abort = new AbortController();
    const onReceipt = vi.fn();
    const submission = crypto.randomUUID();
    const paid = { id: "paid-layout", status: "settled", credits: 10 };
    const fetchMock = vi.fn(async (path: string, init: RequestInit) => {
      const packet = JSON.parse(String(init.body));
      if (path.includes("/cancel")) {
        if (scenario === "old-worker") return Response.json({ canceled: true });
        if (scenario === "changed-owner")
          vi.mocked(supabase.auth.getSession).mockResolvedValue({
            data: { session: { access_token: "other", user: { id: "other", email: "another@example.com" } } },
            error: null,
          } as never);
        return Response.json({
          requestId: scenario === "wrong-id" ? crypto.randomUUID() : packet.requestId,
          layoutSubmission: scenario === "wrong-submission" ? crypto.randomUUID() : packet.layoutSubmission,
          creditReceipt:
            scenario === "absent"
              ? undefined
              : {
                  ...paid,
                  credits: scenario === "wrong-quote" ? 20 : 10,
                  status: ["released", "reserved"].includes(scenario) ? scenario : "settled",
                },
        });
      }
      if (scenario === "normal" || scenario === "raced") {
        const response = Response.json({ summary: "Done", creditReceipt: paid });
        if (scenario === "raced") {
          vi.spyOn(response, "text").mockImplementation(async () => {
            abort.abort();
            return JSON.stringify({ summary: "Done", creditReceipt: paid });
          });
        }
        return response;
      }
      throw new TypeError("Reply lost");
    });
    vi.stubGlobal("fetch", fetchMock);
    const result = platformApi.analyzeVideo(
      {
        assetId: "owned",
        platform: "tiktok",
        sourceRightsConfirmed: true,
        acceptedCredits: 10,
        checkpoint: {
          protocol: "file-v1",
          submission,
          assetId: "owned",
          duration: 20,
          width: 1280,
          height: 720,
          size: 1000,
          contentType: "video/mp4",
          createdAt: "2026-09-01T00:00:00.000Z",
          prior: null,
          platform: "tiktok",
          acceptedCredits: 10,
          layout: { sourceKey: "0".repeat(64), language: "en", specialist: true },
        },
      },
      abort.signal,
      scope,
      onReceipt
    );
    if (scenario === "normal") await expect(result).resolves.toMatchObject({ summary: "Done" });
    else await expect(result).rejects.toThrow();
    expect(fetchMock).toHaveBeenCalledTimes(scenario === "normal" ? 1 : 2);
    if (scenario !== "normal") {
      const first = JSON.parse(String(fetchMock.mock.calls[0][1].body));
      expect(JSON.parse(String(fetchMock.mock.calls[1][1].body))).toEqual({
        requestId: first.requestId,
        layoutSubmission: submission,
      });
    }
    expect(onReceipt).toHaveBeenCalledExactlyOnceWith(
      ["lost", "normal", "raced"].includes(scenario) ? paid : undefined
    );
  });

  it("refuses a truncated analyzer stream and never reruns the paid request", async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(
        new Response('{"type":"pending"}\n', {
          headers: { "Content-Type": ANALYZER_STREAM_TYPE },
        })
      )
      .mockResolvedValueOnce(Response.json({ canceled: true }));
    vi.stubGlobal("fetch", fetchMock);
    await expect(
      platformApi.analyzeVideo({ assetId: "owned", platform: "tiktok" })
    ).rejects.toMatchObject({
      status: 502,
      reference: expect.stringMatching(/^[a-f0-9-]{36}$/),
    });
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(String(fetchMock.mock.calls[1][0])).toContain(
      "/api/ai/analyze/cancel"
    );
    expect(JSON.parse(fetchMock.mock.calls[1][1].body).requestId).toBe(
      JSON.parse(fetchMock.mock.calls[0][1].body).requestId
    );
  });
  it("retains a bounded support reference and HTTP status for a failed auto-edit step without retrying it", async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(planCapabilities())
      .mockResolvedValueOnce(
        Response.json(
          {
            error: "The AI service could not complete this request.",
            reference: "provider-failure-123",
          },
          { status: 400 }
        )
      );
    vi.stubGlobal("fetch", fetchMock);
    await expect(
      platformApi.generateEditPlan({
        project: {} as never,
        command: "Edit the owned footage",
        selectedClipIds: [],
      })
    ).rejects.toMatchObject({ status: 400, reference: "provider-failure-123" });
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(String(fetchMock.mock.calls[1][0])).toContain("/api/ai/edit-plan");
  });
  it("does not submit a paid request if an older server would ignore the reviewed words", async () => {
    const fetchMock = vi.fn().mockResolvedValueOnce(planCapabilities());
    vi.stubGlobal("fetch", fetchMock);
    await expect(platformApi.generateEditPlan({
      project: {} as never,
      command: "Auto-edit",
      selectedClipIds: [],
      contentReview: true,
      captionStyling: false,
      reviewedDialogue: { assetId: "source-a", text: "Use the final take" },
    })).rejects.toMatchObject({ status: 409 });
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(String(fetchMock.mock.calls[0][0])).toContain("/api/capabilities");
  });
  it.each([undefined,"older",PLAN_REVIEW])("gates the verified review copy on the signed-in feature version (%s)", async version=>{
    const fetchMock=vi.fn().mockResolvedValueOnce(Response.json({capabilities:{
      editPlanTransportVersion:"foreground-v1", editingModel:"moonshotai/kimi-k3.2-flash", specialistModels:true,
      planningReviewVersion:version,
    }})).mockResolvedValueOnce(Response.json({error:"Deliberate fixture end"},{status:422}));
    vi.stubGlobal("fetch",fetchMock);
    const data=new Uint8Array(53).fill(42);
    const request=platformApi.generateEditPlan({
      project:{id:"project"} as never,command:"Auto-edit",selectedClipIds:[],contentReview:true,acceptedCredits:5,
    },undefined,{file:new Blob([data],{type:"video/mp4"}),assetId:"a",recordId:"receipt-1"});
    await expect(request).rejects.toMatchObject({status:version===PLAN_REVIEW?422:409});
    expect(fetchMock).toHaveBeenCalledTimes(version===PLAN_REVIEW?2:1);
    if(version!==PLAN_REVIEW) return;
    const [url,init]=fetchMock.mock.calls[1];
    // The full plan still costs five credits. Only discounted actions need the price alias.
    expect(String(url)).toContain("/api/ai/edit-plan");
    expect(new Headers(init.headers).get("Content-Type")).toBe(REVIEW_REQUEST_TYPE);
    const packet=readPlanReview(new Uint8Array(await init.body.arrayBuffer()));
    expect(packet?.copy).toEqual({assetId:"a",recordId:"receipt-1",bytes:data});
    expect(packet?.input).toMatchObject({project:{id:"project"},acceptedCredits:5,requestId:expect.any(String)});
  });
  it.each([
    {},
    {
      editPlanTransportVersion: "foreground-v1",
      editingModel: "moonshotai/kimi-k2.5",
    },
  ])(
    "does not submit a paid plan when backend transport or K3 selection is missing",
    async capabilities => {
      const fetchMock = vi
        .fn()
        .mockResolvedValueOnce(Response.json({ capabilities }));
      vi.stubGlobal("fetch", fetchMock);
      await expect(
        platformApi.generateEditPlan({
          project: {} as never,
          command: "Edit",
          selectedClipIds: [],
        })
      ).rejects.toMatchObject({ status: 409 });
      expect(fetchMock).toHaveBeenCalledTimes(1);
      expect(String(fetchMock.mock.calls[0][0])).toContain("/api/capabilities");
    }
  );
  it.each([undefined, true] as const)(
    "consumes a streamed plan once and forwards only explicit transition support (%s)",
    async transitionPlanning => {
      const fetchMock = vi
        .fn()
        .mockResolvedValueOnce(planCapabilities())
        .mockResolvedValueOnce(
          new Response(
            '{"type":"pending"}\n' +
              JSON.stringify({
                type: "result",
                status: 200,
                body: JSON.stringify({ summary: "Complete plan", changes: [] }),
              }) +
              "\n",
            { headers: { "Content-Type": ANALYZER_STREAM_TYPE } }
          )
        );
      vi.stubGlobal("fetch", fetchMock);
      await expect(
        platformApi.generateEditPlan({
          project: {} as never,
          command: "Edit",
          selectedClipIds: [],
          transitionPlanning,
        })
      ).resolves.toMatchObject({ summary: "Complete plan", changes: [] });
      expect(fetchMock).toHaveBeenCalledTimes(2);
      expect(fetchMock.mock.calls[1][1].headers).toMatchObject({
        Accept: ANALYZER_STREAM_TYPE,
      });
      const body = JSON.parse(fetchMock.mock.calls[1][1].body);
      if (transitionPlanning) expect(body.transitionPlanning).toBe(true);
      else expect(body).not.toHaveProperty("transitionPlanning");
    }
  );
  it.each(["incomplete", "fetch"] as const)(
    "cancels a failed paid delivery (%s) using the same ID without resubmitting",
    async (issue) => {
      const fetchMock = vi.fn().mockResolvedValueOnce(planCapabilities());
      if (issue === "fetch")
        fetchMock.mockRejectedValueOnce(
          new TypeError("fetch failed: private URL")
        );
      else
        fetchMock.mockResolvedValueOnce(
          new Response('{"type":"pending"}\n', {
            headers: { "Content-Type": ANALYZER_STREAM_TYPE }
          })
        );
      fetchMock.mockResolvedValueOnce(Response.json({ canceled: true }));
      vi.stubGlobal("fetch", fetchMock);
      await expect(
        platformApi.generateEditPlan({
          project: {} as never,
          command: "Edit",
          selectedClipIds: []
        })
      ).rejects.toMatchObject({
        status: 502,
        deliveryIssue: issue,
        reference: expect.stringMatching(/^[a-f0-9-]{36}$/)
      });
      expect(fetchMock).toHaveBeenCalledTimes(3);
      expect(String(fetchMock.mock.calls[2][0])).toContain(
        "/api/ai/edit-plan/cancel"
      );
      expect(JSON.parse(fetchMock.mock.calls[2][1].body).requestId).toBe(
        JSON.parse(fetchMock.mock.calls[1][1].body).requestId
      );
    }
  );
  it("replays exact cloud speech after new temporary uploads, never a changed order or language", async () => {
    const scope = await captureUploadRequestScope();
    const send = vi.fn()
      .mockRejectedValueOnce(new TypeError("Lost"))
      .mockImplementation(async () => Response.json({ transcript: "OK", segments: [] }));
    vi.stubGlobal("fetch", send);
    const hashes = ["a".repeat(64), "b".repeat(64)];
    const run = (language: string, ids: string[], partHashes = hashes, acceptedCredits = 2) =>
      platformApi.transcribe("source", language, "project", ids, { scope, partHashes, acceptedCredits });
    await expect(run("en", ["a", "b"])).rejects.toThrow("Delivery is uncertain");
    expect(send).toHaveBeenCalledTimes(1);
    await run("it", ["c", "d"]);
    await run("en", ["e", "f"], [...hashes].reverse());
    await run("en", ["g", "h"], hashes, 4);
    await run("en", ["i", "j"]);
    const bodies = send.mock.calls.map(([url, init]) => {
      expect(url).toContain("/api/quoted/ai/transcribe");
      return JSON.parse(init.body);
    });
    expect(bodies[3]).toEqual({
      ...bodies[0], audioAssetIds: ["g", "h"], recoverOnly: true, acceptedCredits: 2,
    });
    expect(new Set(bodies.map(b => b.requestId)).size).toBe(4);
  });

  it("always guards a recovery-only narration from earlier workers", async () => {
    const scope = await captureUploadRequestScope();
    const send = vi.fn().mockResolvedValue(Response.json({ asset: { id: "previous" } }));
    vi.stubGlobal("fetch", send);
    const input = {
      text: "Saved text", voice: "sarah", rightsConfirmed: true as const,
      requestId: "recover-old-price-12345", acceptedCredits: 10, recoverOnly: true,
    };
    await platformApi.synthesizeSpeech(input, { scope });
    expect(send.mock.calls[0][0]).toContain("/api/quoted/ai/speech");
    expect(JSON.parse(send.mock.calls[0][1].body)).toEqual(input);
    expect(send).toHaveBeenCalledTimes(1);
  });

  it("pins speech retries to the reviewed request and workspace after a lost response", async () => {
    const scope = await captureUploadRequestScope();
    const input = {
      requestId: "speech-recovery-20261014",
      acceptedCredits: 1,
      text: "An original short voice test.",
      voice: "sarah",
      rightsConfirmed: true as const,
    };
    const fetchMock = vi
      .fn()
      .mockRejectedValueOnce(new TypeError("Failed to fetch"))
      .mockResolvedValueOnce(
        Response.json({ asset: { id: "saved-voice", kind: "audio" } })
      );
    vi.stubGlobal("fetch", fetchMock);
    await expect(
      platformApi.synthesizeSpeech(input, { scope })
    ).rejects.toThrow("Failed to fetch");
    expect(fetchMock).toHaveBeenCalledTimes(1);
    await expect(
      platformApi.synthesizeSpeech(input, { scope })
    ).resolves.toMatchObject({ id: "saved-voice" });
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(fetchMock.mock.calls.map(call => JSON.parse(call[1].body))).toEqual([
      input,
      input,
    ]);
    for (const call of fetchMock.mock.calls)
      expect(call[1].headers).toMatchObject({
        Authorization: "Bearer test-owner-token",
        "X-Reelassati-Brand": "default",
      });
  });

  it.each(["owner", "brand"])(
    "discards a speech result when the %s changes during generation",
    async changed => {
      const scope = await captureUploadRequestScope();
      let finish!: (value: Response) => void;
      const fetchMock = vi.fn(
        () =>
          new Promise<Response>(resolve => {
            finish = resolve;
          })
      );
      vi.stubGlobal("fetch", fetchMock);
      const task = platformApi.synthesizeSpeech(
        {
          requestId: "speech-scoped-20261014",
          text: "Owned original copy",
          voice: "sarah",
          rightsConfirmed: true,
        },
        { scope }
      );
      const rejected = expect(task).rejects.toMatchObject({ status: 409 });
      await vi.waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
      if (changed === "owner")
        vi.spyOn(supabase.auth, "getSession").mockResolvedValue({
          data: {
            session: {
              access_token: "other-token",
              user: { id: "other", email: "other@example.com" },
            },
          },
          error: null,
        } as never);
      else vi.stubGlobal("sessionStorage", { getItem: () => "other-brand" });
      finish(Response.json({ asset: { id: "original-owner-voice" } }));
      await rejected;
      expect(fetchMock).toHaveBeenCalledTimes(1);
    }
  );

  it("refreshes a rejected browser session once and retries with the new token", async () => {
    vi.stubGlobal("sessionStorage", { getItem: () => null });
    const user = { email: "creator@example.com" };
    const staleSession = {
      access_token: "stale-token",
      expires_at: Math.floor(Date.now() / 1000) + 3600,
      user,
    };
    const freshSession = {
      access_token: "fresh-token",
      expires_at: Math.floor(Date.now() / 1000) + 3600,
      user,
    };
    vi.spyOn(supabase.auth, "getSession").mockResolvedValue({
      data: { session: staleSession },
      error: null,
    } as never);
    const refresh = vi
      .spyOn(supabase.auth, "refreshSession")
      .mockResolvedValue({
        data: { session: freshSession, user },
        error: null,
      } as never);
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(
        Response.json(
          { error: "Sign in to access this workspace" },
          { status: 401 }
        )
      )
      .mockResolvedValueOnce(
        Response.json({
          user: {
            id: "creator@example.com",
            email: "creator@example.com",
            name: "Creator",
            role: "member",
          },
          capabilities: {},
        })
      );
    vi.stubGlobal("fetch", fetchMock);

    await expect(platformApi.session()).resolves.toMatchObject({
      user: { email: "creator@example.com" },
    });
    expect(refresh).toHaveBeenCalledTimes(1);
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(fetchMock.mock.calls[0]?.[1]?.headers).toMatchObject({
      Authorization: "Bearer stale-token",
    });
    expect(fetchMock.mock.calls[1]?.[1]?.headers).toMatchObject({
      Authorization: "Bearer fresh-token",
    });
  });

  it("keeps public-domain support requests on the Vercel function", async () => {
    vi.stubGlobal("window", {
      location: { hostname: "www.reelassati.app" },
    });
    const fetchMock = vi.fn().mockResolvedValue(
      Response.json({
        ticket: {
          id: "RA-1",
          emailStatus: "sent",
          supportEmail: "reelassati@gmail.com",
        },
      })
    );
    vi.stubGlobal("fetch", fetchMock);

    await platformApi.createSupportTicket({
      category: "other",
      priority: "normal",
      subject: "Need human help",
      description: "This request needs a human response.",
      email: "customer@example.com",
    });

    expect(fetchMock).toHaveBeenCalledWith(
      "/api/support",
      expect.objectContaining({ method: "POST" })
    );
  });

  it("turns an HTML SPA fallback into a clear controlled error", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue(
        new Response("<!doctype html><title>REELassati</title>", {
          status: 200,
          headers: { "Content-Type": "text/html" },
        })
      )
    );

    await expect(platformApi.session()).rejects.toMatchObject({
      name: "PlatformApiError",
      message:
        "The server returned an unexpected response. Reload the page and try again.",
    });
  });

  it("preserves server error details without exposing an invalid body", async () => {
    vi.stubGlobal(
      "fetch",
      vi
        .fn()
        .mockResolvedValue(
          Response.json(
            { error: "Provider setup is incomplete", missing: ["MODEL"] },
            { status: 503 }
          )
        )
    );

    const failure = await platformApi.session().catch(cause => cause);
    expect(failure).toBeInstanceOf(PlatformApiError);
    expect(failure).toMatchObject({
      status: 503,
      missing: ["MODEL"],
      message: "Provider setup is incomplete",
    });
  });

  it("reports real browser upload progress and returns the server asset", async () => {
    class FakeUploadRequest {
      upload: { onprogress: ((event: ProgressEvent) => void) | null } = {
        onprogress: null,
      };
      onabort: (() => void) | null = null;
      onerror: (() => void) | null = null;
      onload: (() => void) | null = null;
      responseText = JSON.stringify({
        asset: { id: "asset-1", url: "/api/assets/asset-1" },
      });
      responseType = "";
      status = 201;
      withCredentials = false;

      open() {}
      setRequestHeader() {}

      getResponseHeader(name: string) {
        return name.toLowerCase() === "content-type"
          ? "application/json"
          : null;
      }

      send() {
        this.upload.onprogress?.({
          lengthComputable: true,
          loaded: 4,
          total: 10,
        } as ProgressEvent);
        this.onload?.();
      }
    }

    vi.stubGlobal("XMLHttpRequest", FakeUploadRequest);
    const progress: number[] = [];
    const asset = await platformApi.uploadAsset(
      new File(["video"], "clip.mp4", { type: "video/mp4" }),
      "video",
      percent => progress.push(percent)
    );

    expect(asset.id).toBe("asset-1");
    expect(progress).toEqual([0, 40, 100]);
  });

  it("uploads long-form media in multipart chunks", async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(
        Response.json(
          { assetId: "large-asset", partSize: 16 * 1024 * 1024 },
          { status: 201 }
        )
      )
      .mockResolvedValueOnce(Response.json({ partNumber: 1, etag: "one" }))
      .mockResolvedValueOnce(Response.json({ partNumber: 2, etag: "two" }))
      .mockResolvedValueOnce(Response.json({ partNumber: 3, etag: "three" }))
      .mockResolvedValueOnce(
        Response.json(
          {
            asset: {
              id: "large-asset",
              url: "/api/media/large-asset?expires=1&token=test",
            },
          },
          { status: 201 }
        )
      );
    vi.stubGlobal("fetch", fetchMock);
    const progress: number[] = [];
    const asset = await platformApi.uploadAsset(
      new File([new Uint8Array(33 * 1024 * 1024)], "long-form.mp4", {
        type: "video/mp4",
      }),
      "video",
      percent => progress.push(percent)
    );

    expect(asset.id).toBe("large-asset");
    expect(fetchMock).toHaveBeenCalledTimes(5);
    expect(progress.at(-1)).toBe(100);
  });

  it.each(["network", "500", "503"])(
    "repairs a transient %s error on one Library part without replaying the render or upload session",
    async failure => {
      const http = vi.fn().mockResolvedValueOnce(
        Response.json({ assetId: "render", partSize: 16 * 1024 * 1024 })
      );
      if (failure === "network") http.mockRejectedValueOnce(new TypeError("disconnected"));
      else http.mockResolvedValueOnce(new Response("", { status: Number(failure) }));
      http.mockResolvedValueOnce(Response.json({ partNumber: 1, etag: "saved" }))
        .mockResolvedValueOnce(Response.json({ asset: { id: "render" } }));
      vi.stubGlobal("fetch", http);
      const progress = vi.fn();
      const saved = await platformApi.uploadAsset(
        new File(["Leo"], "video.mp4"), "video", progress, "timeline"
      );
      expect(saved.id).toBe("render");
      expect(http.mock.calls.map(([, o]) => o.method)).toEqual(["POST", "PUT", "PUT", "POST"]);
      expect(http.mock.calls[1][0]).toMatch(/render\/parts\/1$/);
      expect(http.mock.calls[2][0]).toBe(http.mock.calls[1][0]);
      expect(http.mock.calls[2][1].body).toBe(http.mock.calls[1][1].body);
      expect(JSON.parse(http.mock.calls[3][1].body)).toEqual({
        parts: [{ partNumber: 1, etag: "saved" }], projectId: "timeline",
      });
      expect(progress.mock.calls.flat()).toEqual([99, 100]);
    }
  );

  it.each([[500, 2], [403, 1], [413, 1], [429, 1], [503, 1]])(
    "stops after the permitted part attempts for status %i and cleans up",
    async (status, attempts) => {
      const http = vi.fn().mockResolvedValueOnce(Response.json({ assetId: "render" }))
        .mockImplementation(async (_url, init) => init.method === "DELETE"
          ? Response.json({ ok: true })
          : new Response("", { status, headers: status === 503 ? { "Retry-After": "30" } : {} }));
      vi.stubGlobal("fetch", http);
      await expect(platformApi.uploadAsset(
        new File(["Leo"], "video.mp4"), "video", undefined, "timeline"
      )).rejects.toMatchObject({ status });
      expect(http.mock.calls.map(([, o]) => o.method)).toEqual(["POST", ...Array(attempts).fill("PUT"), "DELETE"]);
    }
  );

  it.each(["brand", "cancel"])(
    "stops a part retry if the pending upload scope changes via %s",
    async change => {
      const controller = new AbortController();
      const scope = await captureUploadRequestScope();
      const http = vi.fn().mockResolvedValueOnce(Response.json({ assetId: "render" }))
        .mockImplementationOnce(async () => {
          if (change === "brand")
            vi.stubGlobal("sessionStorage", { getItem: () => "switched" });
          else controller.abort();
          return new Response("", { status: 500 });
        }).mockResolvedValueOnce(Response.json({ ok: true }));
      vi.stubGlobal("fetch", http);
      const upload = platformApi.uploadAsset(
        new File(["Leo"], "video.mp4"), "video", undefined, "timeline",
        { scope, signal: controller.signal }
      );
      await expect(upload).rejects.toMatchObject(
        change === "brand" ? { status: 409 } : { name: "AbortError" }
      );
      expect(http.mock.calls.map(([, o]) => o.method)).toEqual(
        change === "brand" ? ["POST", "PUT"] : ["POST", "PUT", "DELETE"]
      );
    }
  );

  it("pins workspace writes and rejects an account changed while requestSession is awaiting", async () => {
    const scope = await captureUploadRequestScope();
    vi.spyOn(supabase.auth, "getSession").mockResolvedValue({
      data: {
        session: {
          access_token: "other-token",
          user: { id: "other", email: "other@example.com" },
        },
      },
      error: null,
    } as never);
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    await expect(
      platformApi.saveWorkspace({} as never, scope)
    ).rejects.toMatchObject({ status: 409 });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("rejects a brand switch before sending any media bytes", async () => {
    const scope = await captureUploadRequestScope();
    vi.stubGlobal("sessionStorage", { getItem: () => "other-brand" });
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    await expect(
      platformApi.uploadAsset(
        new File([new Uint8Array(33 * 1024 * 1024)], "video.mp4"),
        "video",
        undefined,
        undefined,
        { scope }
      )
    ).rejects.toMatchObject({ status: 409 });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("never completes multipart uploads in a new account after parts return", async () => {
    const scope = await captureUploadRequestScope();
    let changed = false;
    vi.spyOn(supabase.auth, "getSession").mockImplementation(
      async () =>
        ({
          data: {
            session: {
              access_token: changed ? "other-token" : "test-owner-token",
              user: {
                id: changed ? "other" : "owner",
                email: changed ? "other@example.com" : "creator@example.com",
              },
            },
          },
          error: null,
        }) as never
    );
    const fetchMock = vi
      .fn()
      .mockImplementation(async (url: string, init: RequestInit) => {
        if (url.endsWith("/api/assets/uploads"))
          return Response.json({
            assetId: "partial",
            partSize: 16 * 1024 * 1024,
          });
        expect(init.headers).toMatchObject({
          "X-Reelassati-Brand": "default",
          Authorization: "Bearer test-owner-token",
        });
        changed = true;
        return Response.json({ partNumber: 1, etag: "part" });
      });
    vi.stubGlobal("fetch", fetchMock);
    await expect(
      platformApi.uploadAsset(
        new File([new Uint8Array(33 * 1024 * 1024)], "video.mp4"),
        "video",
        undefined,
        undefined,
        { scope }
      )
    ).rejects.toMatchObject({ status: 409 });
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(
      fetchMock.mock.calls.some(([url]) => String(url).endsWith("/complete"))
    ).toBe(false);
  });

  it("does not retry paid analysis under an account recovered after a rejected token", async () => {
    const scope = await captureUploadRequestScope();
    vi.spyOn(supabase.auth, "refreshSession").mockResolvedValue({
      data: {
        session: {
          access_token: "other-token",
          user: { id: "other", email: "other@example.com" },
        },
      },
      error: null,
    } as never);
    vi.stubGlobal(
      "fetch",
      vi
        .fn()
        .mockResolvedValue(Response.json({ error: "Expired" }, { status: 401 }))
    );
    await expect(
      platformApi.analyzeVideo(
        { assetId: "owned", platform: "tiktok", sourceRightsConfirmed: true },
        undefined,
        scope
      )
    ).rejects.toMatchObject({ status: 409 });
    expect(fetch).toHaveBeenCalledTimes(1);
  });

  it("bounds actual downloaded bytes even when the server's size header is wrong", async () => {
    const scope = await captureUploadRequestScope();
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue(
        new Response(new Uint8Array(9), {
          headers: { "content-length": "1", "content-type": "image/png" },
        })
      )
    );
    await expect(
      platformApi.downloadAssetBlob("image", undefined, { scope, maxBytes: 8 })
    ).rejects.toThrow("supported download size");
  });

  it("never sends an upload after cancellation", async () => {
    const scope = await captureUploadRequestScope();
    const controller = new AbortController();
    controller.abort();
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    await expect(
      platformApi.uploadAsset(
        new File(["x"], "x.mp4"),
        "video",
        undefined,
        undefined,
        { scope, signal: controller.signal }
      )
    ).rejects.toMatchObject({ name: "AbortError" });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("rejects an account switched while the response body is being read", async () => {
    const scope = await captureUploadRequestScope();
    let changed = false;
    vi.spyOn(supabase.auth, "getSession").mockImplementation(
      async () =>
        ({
          data: {
            session: {
              access_token: changed ? "other-token" : "test-owner-token",
              user: {
                id: changed ? "other" : "owner",
                email: changed ? "other@example.com" : "creator@example.com",
              },
            },
          },
          error: null,
        }) as never
    );
    const response = Response.json({ workspace: { revision: 100 } });
    vi.spyOn(response, "text").mockImplementation(async () => {
      changed = true;
      return JSON.stringify({ workspace: { revision: 100 } });
    });
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(response));
    await expect(
      platformApi.saveWorkspace({} as never, scope)
    ).rejects.toMatchObject({ status: 409 });
    expect(fetch).toHaveBeenCalledTimes(1);
  });

  it("does not return a completed paid response after cancellation during body reading", async () => {
    const scope = await captureUploadRequestScope();
    const controller = new AbortController();
    const response = Response.json({ summary: "Provider completed" });
    vi.spyOn(response, "text").mockImplementation(async () => {
      controller.abort();
      return JSON.stringify({ summary: "Provider completed" });
    });
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(response));
    await expect(
      platformApi.analyzeVideo(
        { assetId: "owned", platform: "tiktok", sourceRightsConfirmed: true },
        controller.signal,
        scope
      )
    ).rejects.toMatchObject({ name: "AbortError" });
    expect(fetch).toHaveBeenCalledTimes(2);
    expect(String(vi.mocked(fetch).mock.calls[1][0])).toContain(
      "/api/ai/analyze/cancel"
    );
  });

  it("keeps the original request until a saved script acknowledgement and allows a fresh purchase afterward", async () => {
    const storage = new Map<string, string>();
    vi.stubGlobal("sessionStorage", {
      getItem: (key: string) => storage.get(key) ?? null,
      setItem: (key: string, value: string) => storage.set(key, value),
      removeItem: (key: string) => storage.delete(key),
    });
    const onScriptDelivery = vi.fn<(finish: () => Promise<void>) => void>();
    const input = {
      topic: "Three places, one map", platform: "instagram", tone: "casual",
      duration: 15, language: "es", acceptedCredits: 3,
    };
    const ids: string[] = [];
    vi.stubGlobal("fetch", vi.fn(async (_url, init) => {
      const body = JSON.parse(init.body);
      ids.push(body.requestId);
      return Response.json({ script: { id: body.requestId } });
    }));
    const generate = () => platformApi.generateScript(input, { onScriptDelivery });
    await generate();
    expect(JSON.stringify([...storage])).not.toContain(input.topic);
    await generate();
    expect(ids[1]).toBe(ids[0]);
    await onScriptDelivery.mock.calls[1][0]();
    expect(storage.size).toBe(0);
    await generate();
    expect(ids[2]).not.toBe(ids[0]);
    await onScriptDelivery.mock.calls[0][0]();
    await generate();
    expect(ids[3]).toBe(ids[2]);
    await onScriptDelivery.mock.calls[3][0]();
  });

  it("does not dispatch a new script when the tab cannot retain the retry ID", async () => {
    const send = vi.fn();
    vi.stubGlobal("fetch", send);
    const input = {
      topic: "Map markers", platform: "instagram", tone: "casual",
      duration: 15, language: "es", acceptedCredits: 3,
    };
    await expect(platformApi.generateScript(input, { onScriptDelivery: vi.fn() }))
      .rejects.toMatchObject({ status: 409, message: SCRIPT_RETRY_UNAVAILABLE });
    expect(send).not.toHaveBeenCalled();
  });

  it("pins script generation before a delayed requestSession can resolve as another owner", async () => {
    const scope = await captureUploadRequestScope();
    let resolveSession!: (value: unknown) => void;
    vi.spyOn(supabase.auth, "getSession").mockImplementationOnce(
      () =>
        new Promise(resolve => {
          resolveSession = resolve;
        }) as never
    );
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    const task = platformApi.generateScript(
      {
        topic: "Original owner's brief",
        platform: "tiktok",
        tone: "professional",
        duration: 30,
        language: "en",
      },
      { scope }
    );
    const result = expect(task).rejects.toMatchObject({ status: 409 });
    resolveSession({
      data: {
        session: {
          access_token: "other-token",
          user: { id: "other", email: "other@example.com" },
        },
      },
      error: null,
    });
    await result;
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it.each(["owner", "brand"])(
    "rejects a script response if the %s switches while the provider request is pending",
    async changed => {
      const scope = await captureUploadRequestScope();
      let finish!: (value: Response) => void;
      const fetchMock = vi.fn(
        () =>
          new Promise<Response>(resolve => {
            finish = resolve;
          })
      );
      vi.stubGlobal("fetch", fetchMock);
      const task = platformApi.generateScript(
        {
          topic: "An owned brief",
          platform: "instagram",
          tone: "professional",
          duration: 30,
          language: "en",
        },
        { scope }
      );
      const result = expect(task).rejects.toMatchObject({ status: 409 });
      await vi.waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
      expect(fetchMock.mock.calls[0]).toEqual([
        "/api/ai/script",
        expect.objectContaining({
          headers: expect.objectContaining({
            Authorization: "Bearer test-owner-token",
            "X-Reelassati-Brand": "default",
          }),
        }),
      ]);
      if (changed === "owner")
        vi.spyOn(supabase.auth, "getSession").mockResolvedValue({
          data: {
            session: {
              access_token: "other-token",
              user: { id: "other", email: "other@example.com" },
            },
          },
          error: null,
        } as never);
      else vi.stubGlobal("sessionStorage", { getItem: () => "other-brand" });
      finish(
        Response.json({
          script: { fullScript: "Completed under the original owner" },
        })
      );
      await result;
      expect(fetchMock).toHaveBeenCalledTimes(1);
    }
  );

  it("does not retry paid script generation as an owner recovered after a rejected token", async () => {
    const scope = await captureUploadRequestScope();
    vi.spyOn(supabase.auth, "refreshSession").mockResolvedValue({
      data: {
        session: {
          access_token: "other-token",
          user: { id: "other", email: "other@example.com" },
        },
      },
      error: null,
    } as never);
    const fetchMock = vi
      .fn()
      .mockResolvedValue(Response.json({ error: "Expired" }, { status: 401 }));
    vi.stubGlobal("fetch", fetchMock);
    await expect(
      platformApi.generateScript(
        {
          topic: "An owned brief",
          platform: "tiktok",
          tone: "professional",
          duration: 30,
          language: "en",
        },
        { scope }
      )
    ).rejects.toMatchObject({ status: 409 });
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("does not return a paid script after component cancellation during response reading", async () => {
    const scope = await captureUploadRequestScope();
    const controller = new AbortController();
    const response = Response.json({
      script: { fullScript: "Completed script" },
    });
    vi.spyOn(response, "text").mockImplementation(async () => {
      controller.abort();
      return JSON.stringify({ script: { fullScript: "Completed script" } });
    });
    const fetchMock = vi.fn().mockResolvedValue(response);
    vi.stubGlobal("fetch", fetchMock);
    await expect(
      platformApi.generateScript(
        {
          topic: "An owned brief",
          platform: "tiktok",
          tone: "professional",
          duration: 30,
          language: "en",
        },
        { scope, signal: controller.signal }
      )
    ).rejects.toMatchObject({ name: "AbortError" });
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });
});

describe("detached Style MP4 launch", () => {
  const dispatch = { id: "request-1", ticket: "1".repeat(64) };
  const recovery = "2".repeat(64);
  const queued = () => Response.json({ status: "queued", dispatch, recovery });

  it("allows the small worker launch to finish after navigation without sending private workspace details", async () => {
    const send = vi.fn().mockResolvedValueOnce(queued()).mockResolvedValueOnce(new Response(null, { status: 202 }));
    vi.stubGlobal("fetch", send);
    const scope = await captureUploadRequestScope();
    await expect(platformApi.stylePreview("proof", { scope }, true)).resolves.toEqual({ status: "rendering", jobId: dispatch.id });
    expect(send).toHaveBeenCalledTimes(2);
    expect(send.mock.calls[1][1]).toMatchObject({
      keepalive: true, credentials: "omit", redirect: "error", body: JSON.stringify(dispatch),
    });
    expect(send.mock.calls[1][1].headers).toEqual({ "Content-Type": "application/json" });
  });

  it.each(["rendering", "saving", "ready"])("recovers a lost reply for the exact %s job once", async status => {
    const answer = { status, ...(status === "ready" ? { asset: { id: dispatch.id, name: "proof.mp4" } } : {}) };
    const send = vi.fn().mockResolvedValueOnce(queued()).mockRejectedValueOnce(new TypeError("Reply lost"))
      .mockResolvedValueOnce(Response.json({ ...answer, jobId: dispatch.id }));
    vi.stubGlobal("fetch", send);
    const scope = await captureUploadRequestScope();
    await expect(platformApi.stylePreview("proof", { scope }, true)).resolves.toEqual({ ...answer, jobId: dispatch.id });
    expect(send).toHaveBeenCalledTimes(3);
    expect(send.mock.calls[2][1]).toMatchObject({ method: "DELETE", body: JSON.stringify({ ...dispatch, recovery }) });
  });

  it.each([
    { status: "released" }, { status: "queued", jobId: dispatch.id },
    { status: "rendering", jobId: "other" }, { status: "ready", jobId: dispatch.id },
    { status: "ready", jobId: dispatch.id, asset: { id: "other" } },
  ])("rejects a stale or unclaimed receipt without launching again", async receipt => {
    const send = vi.fn().mockResolvedValueOnce(queued()).mockRejectedValueOnce(new TypeError("Reply lost"))
      .mockResolvedValueOnce(Response.json(receipt));
    vi.stubGlobal("fetch", send);
    const scope = await captureUploadRequestScope();
    await expect(platformApi.stylePreview("proof", { scope }, true)).rejects.toThrow("Reply lost");
    expect(send).toHaveBeenCalledTimes(3);
  });

  it("cannot recover a response into a different brand", async () => {
    const send = vi.fn().mockResolvedValueOnce(queued()).mockRejectedValueOnce(new TypeError("Reply lost"))
      .mockImplementationOnce(async () => {
        vi.stubGlobal("sessionStorage", { getItem: () => "switched" });
        return Response.json({ status: "rendering", jobId: dispatch.id });
      });
    vi.stubGlobal("fetch", send);
    const scope = await captureUploadRequestScope();
    await expect(platformApi.stylePreview("proof", { scope }, true)).rejects.toThrow("Reply lost");
    expect(send).toHaveBeenCalledTimes(3);
  });
});
