import { afterEach, describe, expect, it, vi } from "vitest";
import {
  fetchDirectVideo, importDirectVideo, INVALID_VIDEO_ORIGINAL, probePlayableVideo, UnavailableSocialPost,
} from "./direct-video-import";
import { PUBLIC_VIDEO_MAX_BYTES } from "@contracts/public-video";
import * as mp4Timing from "@contracts/analysis-proxy";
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
        "Upload original video",
        "No audio track",
        "This copy has no audio track. If the post has sound, upload the original video to keep it.",
        "Use without audio",
        INVALID_VIDEO_ORIGINAL,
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
describe("user original for an unavailable public page", () => {
  const post = "https://www.youtube.com/watch?v=JOhiWY7XmoY&tracking=private";
  const scope = { ownerId: "test", ownerEmail: "test@example.com", brandId: "default" };
  const original = new File([mp4], "My source.mp4", { type: "video/mp4" });

  it.each(["use", "replace", "cancel", "switch", "unknown", "audio"] as const)(
    "resolves a known video-only social copy before upload (%s)", async mode => {
      fakeVideo();
      const resolve = vi.spyOn(platformApi, "fetchSocialVideo").mockResolvedValueOnce(new Response(mp4));
      const verify = vi.spyOn(platform, "verifyUploadRequestScope").mockResolvedValue(undefined);
      const upload = vi.spyOn(platformApi, "uploadAsset").mockImplementation(async file => ({
        id: "stored", name: file.name, size: file.size, kind: "video",
        contentType: file.type, url: "/private-asset", status: "ready",
        createdAt: "2026-12-12T00:00:00Z",
      }));
      vi.spyOn(mp4Timing, "readMp4VideoTimingByRange").mockResolvedValue(
        mode === "unknown" ? null : {
          duration: 8, videoDuration: 8, frameTimes: new Float64Array(), displayAspect: 1,
          width: 720, height: 720, rotation: 0, audioDuration: mode === "audio" ? 8 : null,
        }
      );
      const onVideoOnly = vi.fn(async () => {
        expect(upload).not.toHaveBeenCalled();
        if (mode === "cancel") return;
        if (mode === "switch") verify.mockRejectedValueOnce(new Error("workspace changed"));
        return mode === "replace" ? original : "keep" as const;
      });
      const run = importDirectVideo(post, { scope, onVideoOnly });
      if (mode === "cancel" || mode === "switch") {
        await expect(run).rejects.toThrow(mode === "switch" ? /workspace changed/ : /cancel/i);
        expect(upload).not.toHaveBeenCalled();
      } else {
        const asset = await run;
        expect(upload).toHaveBeenCalledOnce();
        if (mode === "replace") expect(upload.mock.calls[0][0]).toBe(original);
        else expect(asset.name).toBe("Imported video.mp4");
      }
      expect(resolve).toHaveBeenCalledOnce();
      expect(onVideoOnly).toHaveBeenCalledTimes(mode === "unknown" || mode === "audio" ? 0 : 1);
    }
  );

  it("only offers recovery on a social resolver 422, never a session or direct-file failure", async () => {
    const resolve = vi.spyOn(platformApi, "fetchSocialVideo");
    for (const status of [401, 403, 429, 500]) {
      resolve.mockResolvedValueOnce(new Response(null, { status }));
      await expect(fetchDirectVideo(post)).rejects.not.toBeInstanceOf(UnavailableSocialPost);
    }
    resolve.mockResolvedValueOnce(new Response(null, { status: 422 }));
    await expect(fetchDirectVideo(post)).rejects.toMatchObject({ provider: "youtube" });
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response(null, { status: 422 })));
    await expect(fetchDirectVideo("https://cdn.test.org/a.mp4")).rejects.not.toBeInstanceOf(UnavailableSocialPost);
  });

  it("uses only the chosen original, retains its name and never stores the post URL", async () => {
    fakeVideo();
    const resolve = vi.spyOn(platformApi, "fetchSocialVideo");
    const verify = vi.spyOn(platform, "verifyUploadRequestScope").mockResolvedValue(undefined);
    const upload = vi.spyOn(platformApi, "uploadAsset").mockImplementation(async file => ({
      id: "local", name: file.name, size: file.size, kind: "video",
      contentType: file.type, url: "/private-asset", status: "ready",
      createdAt: "2026-12-12T00:00:00Z",
    }));
    const asset = await importDirectVideo(post, { scope, original });
    expect(asset).toMatchObject({ name: original.name, duration: 8.125, width: 720, height: 1280 });
    expect(JSON.stringify(asset)).not.toMatch(/youtube|JOhiWY7XmoY|tracking/);
    expect(resolve).not.toHaveBeenCalled();
    expect(upload).toHaveBeenCalledOnce();
    expect(upload.mock.calls[0][0]).toBe(original);
    expect(verify).toHaveBeenCalledTimes(2);
  });

  it("stops a cancelled or out-of-scope original before uploading", async () => {
    fakeVideo();
    const upload = vi.spyOn(platformApi, "uploadAsset");
    const controller = new AbortController();
    vi.spyOn(platform, "verifyUploadRequestScope")
      .mockImplementationOnce(async () => controller.abort())
      .mockRejectedValueOnce(new Error("Workspace changed"));
    await expect(importDirectVideo(post, { original, scope, signal: controller.signal }))
      .rejects.toMatchObject({ name: "AbortError" });
    await expect(importDirectVideo(post, { original, scope })).rejects.toThrow("Workspace changed");
    expect(upload).not.toHaveBeenCalled();
  });

  it("refuses a mismatched URL, invalid bytes, overlong and oversized originals", async () => {
    fakeVideo({ duration: 121 });
    const upload = vi.spyOn(platformApi, "uploadAsset");
    const tooLarge = new File([mp4], "oversized.mp4");
    Object.defineProperty(tooLarge, "size", { value: PUBLIC_VIDEO_MAX_BYTES + 1 });
    for (const file of [original, tooLarge, new File(["<html>"], "page.mp4")]) {
      await expect(importDirectVideo(post, { scope, original: file })).rejects.toThrow(INVALID_VIDEO_ORIGINAL);
    }
    await expect(importDirectVideo("https://cdn.test.org/a.mp4", { scope, original })).rejects.toThrow();
    expect(upload).not.toHaveBeenCalled();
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
