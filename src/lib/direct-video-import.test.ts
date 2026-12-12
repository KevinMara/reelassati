import { afterEach, describe, expect, it, vi } from "vitest";
import { fetchDirectVideo, importDirectVideo, probePlayableVideo } from "./direct-video-import";
import { PUBLIC_VIDEO_MAX_BYTES } from "@contracts/public-video";
import { INTERFACE_LANGUAGE_CODES } from "@contracts/interface-language";
import * as platform from "./platform-api";
import { loadUiLocale } from "./i18n/load-ui-locale";
import i18n from "./i18n/index";

vi.mock("./i18n/index", async () => ({
  default: (await import("i18next")).createInstance(),
}));
const { platformApi } = platform;

const mp4 = new Uint8Array([0,0,0,24,102,116,121,112,105,115,111,109,0,0,0,0]);
function fakeVideo(patch: Record<string, unknown> = {}) {
  let src = "";
  const video = { duration: 8.125, videoWidth: 720, videoHeight: 1280, readyState: 2, onloadeddata: null as (() => void) | null, onerror: null as (() => void) | null, removeAttribute: vi.fn(), load: vi.fn(), ...patch, get src() { return src; }, set src(value: string) { src = value; queueMicrotask(() => video.onloadeddata?.()); } };
  vi.stubGlobal("document", { createElement: () => video });
  return video;
}
afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); });
describe("video import feedback", () => {
  it.each(INTERFACE_LANGUAGE_CODES.filter(code => code !== "en"))(
    "translates import stages and preserves all placeholders in %s",
    async language => {
      const keys = [
        "Paste the full HTTPS link to a public video post or an MP4, MOV or WebM file.",
        "Downloading video · {{size}}",
        "Checking video duration and playback…",
        "Saving private video · {{progress}}",
        "Preparing reference…",
        "Reference saved · {{duration}}. Review the analysis estimate below.",
        "Measuring reference duration…",
        "Duration measured. Review the analysis estimate below.",
      ];
      const fields = (s: string) => s.match(/\{\{\w+\}\}/g) ?? [];
      const catalog = await loadUiLocale(language);
      for (const key of keys) {
        expect(catalog[key], key).toBeTruthy();
        expect(catalog[key], key).not.toBe(key);
        expect(fields(catalog[key]), key).toEqual(fields(key));
      }
    }
  );

  it("reports the downloaded size, playback check and upload percentage in Italian", async () => {
    await i18n.init({
      lng: "it",
      resources: { it: { ui: await loadUiLocale("it") } },
      interpolation: { escapeValue: false },
    });
    fakeVideo();
    const bytes = new Uint8Array(512 * 1024);
    bytes.set(mp4);
    vi.spyOn(platformApi, "fetchSocialVideo").mockResolvedValue(new Response(bytes));
    vi.spyOn(platform, "verifyUploadRequestScope").mockResolvedValue(undefined);
    vi.spyOn(platformApi, "uploadAsset").mockImplementation(async (file, _kind, report) => {
      report?.(37);
      return {
        id: "local", name: file.name, size: file.size, kind: "video",
        contentType: file.type, url: "/local", status: "ready",
        createdAt: "2026-12-12T00:00:00Z",
      };
    });
    const stages: string[] = [];
    await importDirectVideo("https://www.facebook.com/reel/123/", {
      scope: { ownerId: "test", ownerEmail: "test@example.com", brandId: "default" },
      onProgress: stage => stages.push(stage),
    });
    expect(stages).toEqual([
      "Download del video · 0,5 MB",
      "Verifica della durata e della riproduzione del video…",
      "Salvataggio del video privato · 37%",
    ]);
  });
});
describe("bounded browser video ingestion", () => {
  it("downloads without browser credentials or referrer and refuses redirects", async () => {
    const video = fakeVideo();
    const fetchMock = vi.fn().mockResolvedValue(new Response(mp4)); vi.stubGlobal("fetch", fetchMock);
    const result = await fetchDirectVideo("https://cdn.test.org/clip.mp4?token=private#fragment");
    expect(fetchMock).toHaveBeenCalledWith("https://cdn.test.org/clip.mp4?token=private", expect.objectContaining({ mode: "cors", credentials: "omit", referrerPolicy: "no-referrer", redirect: "error" }));
    expect(result).toMatchObject({ duration: 8.125, file: { name: "Imported video.mp4", type: "video/mp4" } });
    expect(result.file.name).not.toContain("private");
    expect(video.removeAttribute).toHaveBeenCalledWith("src");
  });
  it("rejects HTML mislabeled as video instead of uploading the page", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response("<!doctype html><title>video</title>", { headers: { "content-type": "video/mp4" } })));
    await expect(fetchDirectVideo("https://cdn.test.org/a.mp4")).rejects.toThrow("downloaded bytes");
  });
  it("cancels oversized streams even if content-length understates the data", async () => {
    let cancelled = false;
    const bytes = new Uint8Array(PUBLIC_VIDEO_MAX_BYTES + 1);
    const stream = new ReadableStream<Uint8Array>({ start(controller) { controller.enqueue(bytes); }, cancel() { cancelled = true; } });
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response(stream, { headers: { "content-length": "1" } })));
    await expect(fetchDirectVideo("https://cdn.test.org/a.mp4")).rejects.toThrow("256 MB");
    expect(cancelled).toBe(true);
  });
  it.each([{ duration: Infinity }, { duration: 121 }, { videoWidth: 0 }, { readyState: 1 }])("requires actual bounded playable picture metadata %j", async metadata => {
    fakeVideo(metadata);
    await expect(probePlayableVideo(new Blob([mp4]))).rejects.toThrow("playable video");
  });
  it("resolves public social posts through the authenticated importer and still verifies playable bytes", async () => {
    fakeVideo();
    const resolver = vi.spyOn(platformApi, "fetchSocialVideo").mockResolvedValue(new Response(mp4));
    const directFetch = vi.fn(); vi.stubGlobal("fetch", directFetch);
    const result = await fetchDirectVideo("https://www.instagram.com/reel/DZJzU9rAQqX/");
    expect(resolver).toHaveBeenCalledOnce();
    expect(directFetch).not.toHaveBeenCalled();
    expect(result.duration).toBe(8.125);
    resolver.mockResolvedValueOnce(new Response("<html>Login required</html>"));
    await expect(fetchDirectVideo("https://www.instagram.com/reel/DZJzU9rAQqX/")).rejects.toThrow("downloaded bytes");
  });
  it("never downloads an invalid social post or starts after cancellation", async () => {
    const fetchMock = vi.fn(); vi.stubGlobal("fetch", fetchMock);
    await expect(fetchDirectVideo("https://youtube.com/watch?v=1")).rejects.toThrow("Social video pages");
    const controller = new AbortController(); controller.abort();
    await expect(fetchDirectVideo("https://cdn.test.org/a.mp4", controller.signal)).rejects.toMatchObject({ name: "AbortError" });
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
