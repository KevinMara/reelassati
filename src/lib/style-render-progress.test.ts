import { afterEach, describe, expect, it, vi } from "vitest";
import { styleRenderProgress } from "./style-render-progress";

const callback = "https://studio.example/api/internal/style-preview/id";
const sent = (send: ReturnType<typeof vi.fn>) =>
  send.mock.calls.map(([, options]) => JSON.parse(options.body).percent);

afterEach(() => vi.unstubAllGlobals());

describe("detached Style render progress", () => {
  it("uses only observed percent values, with a bounded request count and no claimed completion", async () => {
    const send = vi.fn().mockResolvedValue(new Response(null, { status: 204 }));
    vi.stubGlobal("fetch", send);
    const progress = styleRenderProgress(callback, "worker", new AbortController().signal);
    for (const n of [NaN, Infinity, -1, 0, 1, 2]) progress.report(n);
    expect(send).not.toHaveBeenCalled();
    for (let n = 0; n <= 100; n++) {
      progress.report(n);
      await Promise.resolve();
      progress.report(n - 1);
    }
    expect(sent(send)).toEqual([3, 10, 20, 30, 40, 50, 60, 70, 80, 90, 95, 98]);
    expect(send.mock.calls[0]).toMatchObject([callback + "/progress", {
      method: "POST", credentials: "omit", redirect: "error",
      headers: { Authorization: "Bearer worker", "Content-Type": "application/json" },
      body: JSON.stringify({ percent: 3 }),
    }]);
  });

  it("coalesces slow reports and tolerates a lost reply or an older server", async () => {
    let fail!: (cause: Error) => void;
    const first = new Promise<Response>((_, reject) => { fail = reject; });
    const send = vi.fn().mockReturnValueOnce(first).mockResolvedValue(new Response(null, { status: 404 }));
    vi.stubGlobal("fetch", send);
    const progress = styleRenderProgress(callback, "worker", new AbortController().signal);
    for (const n of [17.6, 21, 33, 59, 62, 52]) progress.report(n);
    expect(sent(send)).toEqual([17]);
    fail(new Error("Disconnected"));
    await Promise.resolve();
    await Promise.resolve();
    expect(sent(send)).toEqual([17, 62]);
    progress.report(83);
    expect(sent(send)).toEqual([17, 62, 83]);
  });

  it.each(["stop", "abort"])("drops pending updates on %s", async end => {
    const controller = new AbortController();
    const send = vi.fn().mockResolvedValue(new Response(null, { status: 204 }));
    vi.stubGlobal("fetch", send);
    const progress = styleRenderProgress(callback, "worker", controller.signal);
    progress.report(32);
    progress.report(72);
    if (end === "abort") controller.abort();
    else progress.stop();
    await Promise.resolve();
    progress.report(96);
    expect(sent(send)).toEqual([32]);
  });
});
