import { afterEach, describe, expect, it, vi } from "vitest";
import {
  foregroundAnalysisResponse,
  readAnalysisCompletion,
  type AnalysisControl,
} from "./analyzer-request";
import { unwrapAnalyzerResponse } from "../src/lib/analyzer-response";
import {
  ANALYZER_DEADLINE_MS,
  ANALYZER_HEARTBEAT_MS,
  EDIT_PLAN_DEADLINE_MS,
} from "../contracts/analyzer-transport";

afterEach(() => vi.useRealTimers());

describe("foreground analyzer transport", () => {
  it.each([
    { pending: true, reject: false },
    { pending: true, reject: true },
    { pending: false, reject: false },
    { pending: false, reject: true },
  ])("honors only a check that still owns the hold ($pending, $reject)", async ({ pending, reject }) => {
    vi.useFakeTimers();
    let control!: AnalysisControl;
    let checked!: () => void;
    let finish!: () => void;
    const cleanup = vi.fn(async () => undefined);
    const outcome = unwrapAnalyzerResponse(foregroundAnalysisResponse(
      new Request("https://test/api/ai/edit-plan"),
      async (_, active) => {
        control = active;
        active.onAbort(cleanup);
        active.onCheck = () => new Promise<boolean>((resolve, fail) => {
          checked = () => reject ? fail(new Error("ledger read failed")) : resolve(false);
        });
        await new Promise<void>(resolve => { finish = resolve; });
        return Response.json({ reason: "provider_billing_unavailable" }, { status: 503 });
      }
    ));
    await vi.advanceTimersByTimeAsync(ANALYZER_HEARTBEAT_MS);
    if (!pending) control.onCheck = undefined;
    checked();
    await vi.advanceTimersByTimeAsync(0);
    finish();
    const result = await outcome;
    expect(control.signal.aborted).toBe(pending);
    expect(cleanup).toHaveBeenCalledTimes(pending ? 1 : 0);
    expect(result.status).toBe(pending ? 502 : 503);
    expect(vi.getTimerCount()).toBe(0);
  });

  it("preserves only the replay marker across the streamed result", async () => {
    const result = await unwrapAnalyzerResponse(
      foregroundAnalysisResponse(
        new Request("https://test/api/ai/editor-chat"),
        async () =>
          Response.json(
            { actions: [] },
            {
              headers: {
                "X-REELassati-Replayed": "true",
                "X-Private": "secret",
              },
            }
          )
      )
    );
    expect(result.headers.get("X-REELassati-Replayed")).toBe("true");
    expect(result.headers.get("X-Private")).toBeNull();
    expect(await result.json()).toEqual({ actions: [] });
  });
  it.each([
    ['{"type":"pending"}\n', "incomplete"],
    [
      '{"type":"result","status":200,"body":"{}"}\n{"type":"pending"}\n',
      "invalid",
    ],
    ["null\n", "invalid"],
    ["PRIVATE_MALFORMED_BODY\n", "invalid"],
  ])(
    "classifies a failed delivery without exposing its body",
    async (body, code) => {
      await expect(
        unwrapAnalyzerResponse(
          new Response(body, {
            headers: {
              "Content-Type": "application/x-reelassati-analysis+ndjson",
            },
          })
        )
      ).rejects.toMatchObject({ name: "AnalyzerTransportError", code });
    }
  );
  it.each(["edit-plan", "editor-chat"])(
    "reserves the edit deadline for %s while retaining Analyze's five-minute bound",
    async route => {
      vi.useFakeTimers();
      const startedAt = Date.now();
      let control!: AnalysisControl;
      const run = vi.fn((_, active: AnalysisControl) => {
        control = active;
        return new Promise<Response>((_, reject) =>
          active.signal.addEventListener(
            "abort",
            () => reject(active.signal.reason),
            { once: true }
          )
        );
      });
      const result = unwrapAnalyzerResponse(
        foregroundAnalysisResponse(
          new Request(`https://test/api/ai/${route}`),
          run
        )
      );
      expect(control.deadlineAt).toBe(startedAt + EDIT_PLAN_DEADLINE_MS);
      await vi.advanceTimersByTimeAsync(ANALYZER_DEADLINE_MS);
      expect(control.signal.aborted).toBe(false);
      await vi.advanceTimersByTimeAsync(
        EDIT_PLAN_DEADLINE_MS - ANALYZER_DEADLINE_MS
      );
      expect(control.signal.aborted).toBe(true);
      expect((await result).status).toBe(504);
      expect(run).toHaveBeenCalledTimes(1);
      expect(vi.getTimerCount()).toBe(0);
    }
  );
  it.each(["analyze", "edit-plan", "editor-chat"])(
    "keeps a slow %s request readable past the observed 65-second cancellation without returning partial output",
    async route => {
      vi.useFakeTimers();
      let finish!: (value: Response) => void;
      let control!: AnalysisControl;
      const run = vi.fn((_, active: AnalysisControl) => {
        control = active;
        return new Promise<Response>(resolve => {
          finish = resolve;
        });
      });
      const response = foregroundAnalysisResponse(
        new Request(`https://test/api/ai/${route}`),
        run
      );
      const reader = response.body!.getReader();
      expect(new TextDecoder().decode((await reader.read()).value)).toContain(
        '"type":"pending"'
      );
      await vi.advanceTimersByTimeAsync(70_000);
      expect(control.signal.aborted).toBe(false);
      const chunks: string[] = [];
      for (let index = 0; index < 7; index++)
        chunks.push(new TextDecoder().decode((await reader.read()).value));
      expect(chunks.every(chunk => chunk === '{"type":"pending"}\n')).toBe(
        true
      );
      finish(Response.json({ summary: "Complete validated report" }));
      const terminal = new TextDecoder().decode((await reader.read()).value);
      expect(JSON.parse(terminal)).toMatchObject({
        type: "result",
        status: 200,
      });
      expect(terminal).toContain("Complete validated report");
      expect((await reader.read()).done).toBe(true);
      expect(run).toHaveBeenCalledTimes(1);
      expect(vi.getTimerCount()).toBe(0);
    }
  );

  it.each(["disconnect", "deadline"])(
    "aborts once and retains only DB cleanup after %s",
    async mode => {
      vi.useFakeTimers();
      const cleanup = vi.fn(async () => undefined);
      const retained: Promise<unknown>[] = [];
      let control!: AnalysisControl;
      const run = vi.fn((_, active: AnalysisControl) => {
        control = active;
        active.onAbort(cleanup);
        return new Promise<Response>((_, reject) =>
          active.signal.addEventListener(
            "abort",
            () => reject(active.signal.reason),
            { once: true }
          )
        );
      });
      const response = foregroundAnalysisResponse(
        new Request("https://test/api/ai/analyze"),
        run,
        task => retained.push(task)
      );
      if (mode === "disconnect") await response.body!.cancel();
      else {
        const output = unwrapAnalyzerResponse(response);
        await vi.advanceTimersByTimeAsync(ANALYZER_DEADLINE_MS);
        expect((await output).status).toBe(504);
      }
      await Promise.all(retained);
      expect(control.signal.aborted).toBe(true);
      expect(cleanup).toHaveBeenCalledTimes(1);
      expect(run).toHaveBeenCalledTimes(1);
      expect(vi.getTimerCount()).toBe(0);
    }
  );

  it("releases a hold that finishes being reserved after disconnect, without starting a provider", async () => {
    let finishReserve!: () => void;
    const reserved = new Promise<void>(resolve => {
      finishReserve = resolve;
    });
    const cleanup = vi.fn(async () => undefined);
    const provider = vi.fn();
    const retained: Promise<unknown>[] = [];
    const response = foregroundAnalysisResponse(
      new Request("https://test/api/ai/analyze"),
      async (_, control) => {
        await reserved;
        control.onAbort(cleanup);
        control.signal.throwIfAborted();
        provider();
        return Response.json({});
      },
      task => retained.push(task)
    );
    await response.body!.cancel();
    finishReserve();
    await vi.waitFor(() => expect(cleanup).toHaveBeenCalledTimes(1));
    await Promise.all(retained);
    expect(provider).not.toHaveBeenCalled();
  });
});

const event = (payload: unknown) => `data: ${JSON.stringify(payload)}\r\n\r\n`;
const chunk = (content: string, reason: string | null = null) => ({
  choices: [{ index: 0, delta: { content }, finish_reason: reason }],
});
function source(text: string, width = 7) {
  const bytes = new TextEncoder().encode(text);
  let offset = 0;
  return new Response(
    new ReadableStream<Uint8Array>({
      pull(controller) {
        if (offset >= bytes.length) {
          controller.close();
          return;
        }
        controller.enqueue(bytes.slice(offset, offset + width));
        offset += width;
      },
    }),
    { headers: { "Content-Type": "text/event-stream" } }
  );
}
describe("OpenRouter analysis stream", () => {
  it("retains the rate-limit category without retaining failed stream data", async () => {
    const result = readAnalysisCompletion(
      source(
        event({
          id: "gen-1794562296-abcdefgh1234",
          error: {
            code: 429,
            message: "Rate limit for private@example.com token=secret",
          },
        })
      ),
      new AbortController().signal
    );
    let failure: unknown;
    try {
      await result;
    } catch (cause) {
      failure = cause;
    }
    expect(failure).toMatchObject({
      name: "ProviderStreamFailure",
      status: 429,
      diagnostics: { upstreamCode: "429", reportedIssue: "rate-limit" },
    });
    expect(JSON.stringify(failure)).not.toMatch(/private|secret|example/);
    expect(String(failure)).toBe(
      "ProviderStreamFailure: Analysis provider stream failed"
    );
  });
  it("maps a provider resource-exhausted error while discarding partial output", async () => {
    const result = readAnalysisCompletion(
      source(
        event(chunk('{"partial":')) +
          event({
            error: {
              code: 502,
              metadata: {
                raw: JSON.stringify({
                  error: {
                    status: "RESOURCE_EXHAUSTED",
                    message: "quota details private",
                  },
                }),
              },
            },
          })
      ),
      new AbortController().signal
    );
    await expect(result).rejects.toMatchObject({
      status: 429,
      diagnostics: {
        upstreamCode: "RESOURCE_EXHAUSTED",
        reportedIssue: "rate-limit",
      },
    });
  });
  it("handles fragmented Unicode, comments, reasoning and the repeated usage finish event", async () => {
    const report = JSON.stringify({ summary: "Caffè 🎬" });
    const response = source(
      ": OPENROUTER PROCESSING\r\n\r\n" +
        event({
          choices: [
            {
              delta: { reasoning: "Do not retain or expose private reasoning" },
            },
          ],
        }) +
        event(chunk(report)) +
        event(chunk("", "stop")) +
        event({ ...chunk("", "stop"), usage: { completion_tokens: 12 } }) +
        "data: [DONE]\r\n\r\n",
      1
    );
    expect(
      await readAnalysisCompletion(response, new AbortController().signal)
    ).toEqual({ choices: [{ message: { content: report } }] });
  });
  it.each([
    event(chunk('{"summary":"truncated"}')),
    event(chunk("{}", "length")) + "data: [DONE]\n\n",
    event({
      error: { message: "Untrusted provider body" },
      choices: [{ finish_reason: "error" }],
    }),
    event(chunk("", "stop")) + "data: [DONE]\n\n",
    "data: broken-json\n\n",
  ])(
    "rejects failed/incomplete streams instead of accepting their HTTP 200",
    async text => {
      await expect(
        readAnalysisCompletion(source(text), new AbortController().signal)
      ).rejects.toThrow();
    }
  );
  it.each(["error", "length", "content_filter", "tool_calls"])(
    "observes later billing without accepting a split %s finish", async reason => {
      const observe = vi.fn();
      const billing = { choices: [], usage: { cost: 0.012345 } };
      const body = event({ ...chunk("réglage"), usage: { cost: 0 } }) + event(chunk("", reason)) +
        event(chunk("ignored", "stop")) + event(billing) + "data: [DONE]\r\n\r\n";
      await expect(readAnalysisCompletion(source(body, 1), new AbortController().signal, observe))
        .rejects.toThrow(reason === "length" ? "output limit" : reason === "content_filter" ? "filtered" : "did not complete");
      expect(observe).toHaveBeenLastCalledWith(billing);
    }
  );

  it("limits the wait for missing error billing and keeps the original category", async () => {
    vi.useFakeTimers();
    const cancel = vi.fn();
    const body = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(new TextEncoder().encode(event(chunk("{}", "length"))));
      },
      cancel,
    });
    const check = expect(readAnalysisCompletion(new Response(body), new AbortController().signal, vi.fn()))
      .rejects.toThrow("output limit");
    await vi.advanceTimersByTimeAsync(2000);
    await check;
    expect(cancel).toHaveBeenCalledOnce();
    expect(vi.getTimerCount()).toBe(0);
  });

  it("cancels an upstream reader on abort", async () => {
    const cancel = vi.fn();
    const response = new Response(new ReadableStream({ cancel }), {
      headers: { "Content-Type": "text/event-stream" },
    });
    const abort = new AbortController();
    const rejected = expect(
      readAnalysisCompletion(response, abort.signal)
    ).rejects.toMatchObject({ name: "AbortError" });
    abort.abort();
    await rejected;
    expect(cancel).toHaveBeenCalledTimes(1);
  });
});
