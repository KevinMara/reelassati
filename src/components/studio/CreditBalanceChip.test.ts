import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ANALYZER_STREAM_TYPE } from "@contracts/analyzer-transport";
import { platformApi } from "@/lib/platform-api";
import { CreditBalanceChip } from "./CreditBalanceChip";

// Run the actual request path, event subscription and effect without a
// browser or a billing service. Control the order of the summary responses.
const hooks = vi.hoisted(() => ({
  set: vi.fn<(balance: number | null) => void>(),
  cleanup: () => {},
}));
vi.mock("react", () => ({
  useState: () => [null, hooks.set],
  useEffect: (start: () => () => void) => { hooks.cleanup = start(); },
}));
vi.mock("react-router-dom", () => ({ Link: "a" }));
vi.mock("react-i18next", () => ({ useTranslation: () => ({ i18n: {} }) }));
vi.mock("lucide-react", () => ({ Coins: "span" }));
vi.mock("@/lib/i18n/ui", () => ({ useUiText: () => (s: string) => s }));
vi.mock("@/lib/supabase/client", () => ({
  supabase: { auth: { getSession: async () => ({ data: { session: {
    access_token: "fixture", user: { id: "fixture", email: "fixture@example.invalid" },
  } } }) } },
}));

const result = (status: number, body: unknown) =>
  new Response(JSON.stringify({type:"result", status, body:JSON.stringify(body)}) + "\n",
    { headers: { "Content-Type": ANALYZER_STREAM_TYPE } });
const summary = (availableCredits: number) => Response.json({ billing: { availableCredits } });
const paused = () => {
  let resume!: (response: Response) => void;
  const response = new Promise<Response>(resolve => { resume = resolve; });
  return { response, resume };
};
const fetchMock = vi.fn<typeof fetch>();
const plan = () => platformApi.generateEditPlan({
  project: {} as never, command: "Auto-edit", selectedClipIds: [], sourceMode: "timed-frames",
});
const capabilities = () => Response.json({ capabilities: {
  editPlanTransportVersion: "foreground-v1", timedFramePlanningVersion: "frames-v1",
  editingModel: "moonshotai/kimi-k3",
} });
const charge = () => result(200, {
  changes: [], creditReceipt: { id:"plan", credits:5, status:"settled" },
});
const wait = (f: () => void) => vi.waitFor(f, { interval: 5, timeout: 1000 });
const flush = () => new Promise(resolve => setTimeout(resolve, 0));

beforeEach(() => {
  hooks.set.mockClear();
  fetchMock.mockReset();
  vi.stubGlobal("sessionStorage", { getItem: () => null });
  vi.stubGlobal("window", Object.assign(new EventTarget(), { location:{ hostname:"localhost" } }));
  vi.stubGlobal("fetch", fetchMock);
});
afterEach(() => {
  hooks.cleanup();
  vi.unstubAllGlobals();
});

describe("Studio credit balance after a foreground edit", () => {
  it("keeps the settled manual retry when the earlier release read finishes last", async () => {
    const releaseRead = paused();
    const release = result(429, {
      code: "provider_rate_limited", error: "Later",
      creditReceipt: { id: "review", credits: 0, status: "released" },
    });
    fetchMock.mockResolvedValueOnce(summary(796)).mockResolvedValueOnce(release)
      .mockReturnValueOnce(releaseRead.response).mockResolvedValueOnce(capabilities())
      .mockResolvedValueOnce(charge()).mockResolvedValueOnce(summary(791));
    CreditBalanceChip({ refreshKey: "test" });
    await wait(() => expect(hooks.set).toHaveBeenLastCalledWith(796));
    await expect(platformApi.analyzeVideo({ platform: "test", assetId: "clip" }))
      .rejects.toMatchObject({ status: 429 });
    await wait(() => expect(fetchMock).toHaveBeenCalledTimes(3));
    await plan();
    await wait(() => expect(hooks.set).toHaveBeenLastCalledWith(791));
    releaseRead.resume(summary(796));
    await flush();
    expect(hooks.set).toHaveBeenLastCalledWith(791);
    expect(fetchMock.mock.calls.filter(([, init]) => init?.method === "POST")).toHaveLength(2);
  });

  it("retires the prior total while a settlement refresh is pending and uses the authoritative balance", async () => {
    const current = paused();
    fetchMock.mockResolvedValueOnce(summary(796)).mockResolvedValueOnce(capabilities())
      .mockResolvedValueOnce(charge()).mockReturnValueOnce(current.response);
    CreditBalanceChip({ refreshKey:"test" });
    await wait(() => expect(hooks.set).toHaveBeenLastCalledWith(796));
    await plan();
    await wait(() => expect(fetchMock).toHaveBeenCalledTimes(4));
    expect(hooks.set).toHaveBeenLastCalledWith(null);
    current.resume(summary(789)); // another concurrent entry, not 796 - 5
    await wait(() => expect(hooks.set).toHaveBeenLastCalledWith(789));
    expect(String(fetchMock.mock.calls[3][0])).toContain("/api/billing/summary");
    expect(fetchMock.mock.calls[3][1]?.cache).toBe("no-store");
    expect(fetchMock).toHaveBeenCalledTimes(4);
  });

  it.each([200,503])("ignores an older summary response (%i) that completes after a newer one", async status => {
    const old = paused();
    fetchMock.mockReturnValueOnce(old.response).mockResolvedValueOnce(capabilities())
      .mockResolvedValueOnce(charge()).mockResolvedValueOnce(summary(791));
    CreditBalanceChip({ refreshKey:"test" });
    await wait(() => expect(fetchMock).toHaveBeenCalledTimes(1));
    await plan();
    await wait(() => expect(hooks.set).toHaveBeenLastCalledWith(791));
    old.resume(status === 200 ? summary(796) : Response.json({error:"late"},{status}));
    await flush();
    expect(hooks.set).toHaveBeenLastCalledWith(791);
    expect(fetchMock).toHaveBeenCalledTimes(4);
  });

  it.each(["released","settled","reserved","missing"])("refreshes only verified final receipts on a failed request (%s)", async status => {
    const final = status === "released" || status === "settled";
    const receipt = {id:"review", credits:status === "settled" ? 10 : 0, status};
    fetchMock.mockResolvedValueOnce(summary(786)).mockResolvedValueOnce(result(429,{
      code:"provider_rate_limited", error:"Later", ...(status !== "missing" && {creditReceipt:receipt}),
    })).mockResolvedValueOnce(summary(796));
    CreditBalanceChip({ refreshKey:"test" });
    await wait(() => expect(hooks.set).toHaveBeenLastCalledWith(786));
    const received = vi.fn();
    await expect(platformApi.analyzeVideo({platform:"test",assetId:"clip"},
      undefined,undefined,received)).rejects.toMatchObject({status:429});
    expect(received).toHaveBeenCalledExactlyOnceWith(status === "missing" ? undefined : receipt);
    await flush();
    expect(hooks.set).toHaveBeenLastCalledWith(final ? 796 : 786);
    expect(fetchMock).toHaveBeenCalledTimes(final ? 3 : 2);
  });

  it("ignores a response after unmount and removes its event listener", async () => {
    const old = paused();
    fetchMock.mockReturnValueOnce(old.response);
    CreditBalanceChip({ refreshKey:"test" });
    await wait(() => expect(fetchMock).toHaveBeenCalledTimes(1));
    hooks.cleanup();
    hooks.set.mockClear();
    window.dispatchEvent(new Event("reelassati:credits-changed"));
    old.resume(summary(796));
    await flush();
    expect(hooks.set).not.toHaveBeenCalled();
    expect(fetchMock).toHaveBeenCalledOnce();
  });
});
