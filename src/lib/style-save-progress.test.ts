import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { platformApi, type StylePreview } from "./platform-api";
import {
  getStyleSaveProgress, savedStyleArchive, setStyleSaveProgress,
  styleSaveKey, styleSaveLabel, watchStylePreview,
} from "./style-save-progress";

vi.mock("./platform-api", () => ({ platformApi: { stylePreview: vi.fn() } }));
const launch = vi.mocked(platformApi.stylePreview);
const scope = { ownerEmail: "owner@example.com", ownerId: "owner", brandId: "studio" };
const key = styleSaveKey(scope.ownerEmail, scope.brandId, "edit");
const current = () => getStyleSaveProgress(key);
const label = () => styleSaveLabel(current(), text => text);
const active: StylePreview = { status: "rendering", jobId: "render" };
const ready = (id = "render"): StylePreview => ({ status: "ready", asset: { id } as StylePreview["asset"] });

async function start() {
  launch.mockResolvedValueOnce(active);
  await savedStyleArchive(key, "style", undefined, { scope, signal: new AbortController().signal });
  const state = current();
  if (state?.phase !== "preview" || !state.watch) throw Error("No accepted job");
  return state.watch;
}

beforeEach(() => {
  vi.useFakeTimers();
  launch.mockReset();
  setStyleSaveProgress(key, { phase: "saving" });
});
afterEach(() => vi.useRealTimers());

describe("Style archive and separate MP4 receipts", () => {
  it("closes on archive acknowledgement, even when the optional claim is pending or fails", async () => {
    const controller = new AbortController();
    let fail!: (cause: Error) => void;
    launch.mockImplementationOnce(() => new Promise((_, reject) => { fail = reject; }));
    const close = vi.fn(() => {
      expect(label().title).toBe("Style saved");
      expect(launch).not.toHaveBeenCalled();
    });
    const saved = savedStyleArchive(key, "style", close, { scope, signal: controller.signal });
    expect(close).toHaveBeenCalledOnce();
    expect(launch).toHaveBeenCalledWith("style", { scope, signal: controller.signal }, true);
    expect(label().text).not.toContain("%");
    fail(new Error("Launch failed"));
    await saved;
    expect(current()).toEqual({ phase: "saved", status: "failed" });
    expect(label().title).toBe("Style saved · MP4 · Save failed");
    expect(close).toHaveBeenCalledOnce();
  });

  it("saves an archive without an MP4 and never starts a job", async () => {
    const close = vi.fn();
    await savedStyleArchive(key, "reference", close);
    expect(close).toHaveBeenCalledOnce();
    expect(current()).toEqual({ phase: "saved" });
    expect(launch).not.toHaveBeenCalled();
  });

  it("makes one launch, shows only observed progress and confirms the exact stored asset", async () => {
    const watch = await start();
    expect(label().text).not.toContain("%");
    const stop = watchStylePreview(key, watch);
    for (const value of [undefined, 0, 29, 11, 99, 100, 46.5])
      launch.mockResolvedValueOnce({ ...active, percent: value });
    launch.mockResolvedValueOnce({ ...active, status: "saving", percent: 98 });
    launch.mockResolvedValueOnce(ready());
    await vi.advanceTimersByTimeAsync(5500);
    expect(label().text).not.toContain("%");
    await vi.advanceTimersByTimeAsync(4000);
    expect(label().text).toBe("MP4 29%");
    await vi.advanceTimersByTimeAsync(16000);
    expect(label().text).toBe("MP4 29%");
    await vi.advanceTimersByTimeAsync(4000);
    expect(label().title).toBe("Style saved · MP4 · Saving… 98%");
    await vi.advanceTimersByTimeAsync(4000);
    expect(label().text).toBe("MP4 100%");
    await vi.advanceTimersByTimeAsync(320000);
    expect(launch).toHaveBeenCalledTimes(10);
    expect(launch.mock.calls.filter(call => call[2])).toHaveLength(1);
    expect(launch.mock.calls.every(([id, options]) => id === "style" && options.scope === scope)).toBe(true);
    stop();
  });

  it.each<StylePreview>([
    { ...active, jobId: "other", percent: 83 }, ready("other"),
    { status: "ready", jobId: "other", asset: ready().asset },
    { status: "rendering", percent: 82 }, { status: "missing" },
  ])("rejects a stale, unrelated or legacy receipt %o", async result => {
    const watch = await start();
    launch.mockResolvedValueOnce(result);
    const stop = watchStylePreview(key, watch);
    await vi.advanceTimersByTimeAsync(16500);
    expect(current()).toEqual({ phase: "saved", status: "unavailable" });
    expect(label().text).not.toContain("%");
    expect(launch).toHaveBeenCalledTimes(2);
    stop();
  });

  it("stops reads on navigation, resumes the same job and ignores stale responses", async () => {
    const watch = await start();
    let reply!: (result: StylePreview) => void;
    launch.mockImplementationOnce(() => new Promise(resolve => { reply = resolve; }));
    const leave = watchStylePreview(key, watch);
    await vi.advanceTimersByTimeAsync(1500);
    leave();
    expect(launch.mock.calls[1][1].signal?.aborted).toBe(true);
    expect(launch.mock.calls[0][1].signal?.aborted).toBe(false);
    expect(getStyleSaveProgress(styleSaveKey(scope.ownerEmail, "other", "edit"))).toBeUndefined();
    expect(getStyleSaveProgress(styleSaveKey("other@example.com", scope.brandId, "edit"))).toBeUndefined();
    expect(getStyleSaveProgress(styleSaveKey(scope.ownerEmail, scope.brandId, "other"))).toBeUndefined();
    reply(ready());
    await vi.advanceTimersByTimeAsync(8200);
    expect(label().text).not.toContain("%");
    launch.mockResolvedValueOnce({ ...active, percent: 64 });
    const stop = watchStylePreview(key, watch);
    await vi.advanceTimersByTimeAsync(1500);
    expect(label().text).toBe("MP4 64%");
    setStyleSaveProgress(key, { phase: "saving" });
    await vi.advanceTimersByTimeAsync(8000);
    expect(launch).toHaveBeenCalledTimes(3);
    stop();
  });

  it("keeps brief disconnects separate from a reported failure and bounds retries", async () => {
    const watch = await start();
    launch.mockRejectedValueOnce(Error("offline")).mockResolvedValueOnce({ ...active, percent: 35 })
      .mockRejectedValue(Error("offline"));
    const stop = watchStylePreview(key, watch);
    await vi.advanceTimersByTimeAsync(5500);
    expect(label().text).toBe("MP4 35%");
    await vi.advanceTimersByTimeAsync(420000);
    expect(current()).toEqual({ phase: "saved", status: "unavailable" });
    expect(launch).toHaveBeenCalledTimes(6);
    stop();
  });

  it("reports an explicit worker failure independently from the acknowledged Style", async () => {
    const watch = await start();
    launch.mockResolvedValueOnce({ status: "failed", jobId: watch.jobId });
    const stop = watchStylePreview(key, watch);
    await vi.advanceTimersByTimeAsync(1500);
    expect(current()).toEqual({ phase: "saved", status: "failed" });
    stop();
  });

  it("bounds status reads by the launch lease without reporting artificial progress", async () => {
    const watch = await start();
    launch.mockResolvedValue(active);
    const stop = watchStylePreview(key, watch);
    await vi.advanceTimersByTimeAsync(620000);
    expect(current()).toEqual({ phase: "saved", status: "unavailable" });
    expect(launch.mock.calls.length).toBeLessThan(85);
    stop();
  });
});

describe("Style status copy", () => {
  it("uses localized archive, renderer, unavailable and failure text in both catalogs", async () => {
    const { INTERFACE_LANGUAGE_CODES } = await import("@contracts/interface-language");
    const { loadUiLocale } = await import("./i18n/load-ui-locale");
    const { uiLocales } = await import("./i18n/locales/ui");
    for (const code of INTERFACE_LANGUAGE_CODES) {
      if (code === "en") continue;
      const catalog = await loadUiLocale(code);
      const ui = (key: string) => {
        expect(catalog[key], code + " " + key).toBeTruthy();
        expect(uiLocales[code][key], code + " " + key).toBe(catalog[key]);
        return catalog[key];
      };
      for (const status of ["starting", "queued", "rendering", "saving"] as const) {
        const label = styleSaveLabel({ phase: "preview", status }, ui);
        expect(label.title).toContain(ui("Style saved"));
        expect(label.text).not.toContain("%");
      }
      for (const status of ["ready", "failed", "unavailable"] as const)
        expect(styleSaveLabel({ phase: "saved", status }, ui).title).toContain(ui("Style saved"));
    }
  });
});
