import { renderToStaticMarkup } from "react-dom/server";
import { MemoryRouter } from "react-router-dom";
import { afterEach, describe, expect, it, vi } from "vitest";
import { AssetThumbnail } from "@/components/studio/AssetThumbnail";
import {
  attachThumbnailSource,
  observeLibraryThumbnail,
} from "@/components/studio/LibraryVideoThumbnail";
import type { Asset } from "@contracts/workspace";
import ContentLibrary from "./ContentLibrary";

const assets = Array.from({ length: 120 }, (_, i): Asset => ({
  id: "clip-" + i,
  name: "Video " + i,
  url: "/media/" + i + ".mp4",
  contentType: "video/mp4",
  kind: i % 2 ? "video" : "export",
  status: "ready",
  size: 1024,
  createdAt: "2026-12-01",
}));
const email = "owner@example.test";
vi.mock("@/providers/workspace", () => ({
  useWorkspace: () => ({
    capabilities: { uploads: true },
    workspace: {
      assets,
      projects: [],
      scripts: [],
      profile: { email },
    },
  }),
}));
vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({ user: { id: "owner", email } }),
}));
vi.mock("@/lib/workspace-scope", () => ({ selectedBrand: () => "my-brand" }));
vi.mock("@/lib/platform-api", () => ({ platformApi: {} }));
vi.mock("@/lib/posthog", () => ({ default: null }));
vi.mock("@/components/studio/StockLibrary", () => ({
  StockLibrary: () => null,
}));
vi.mock("react-i18next", () => ({
  useTranslation: () => ({ i18n: { resolvedLanguage: "it" } }),
}));
vi.mock("@/lib/i18n/ui", () => ({
  useUiText: () => (text: string, values?: { name: string }) =>
    text.replace("{{name}}", values?.name ?? ""),
}));

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("Library preview loading", () => {
  it("keeps every card, accessible action and direct link without starting all videos", () => {
    const html = renderToStaticMarkup(
      <MemoryRouter>
        <ContentLibrary />
      </MemoryRouter>
    );
    expect(html.match(/<article\b/g)).toHaveLength(120);
    expect(html.match(/Download video/g)).toHaveLength(120);
    expect(html.match(/href="\/media\//g)).toHaveLength(120);
    expect(html).toContain('aria-label="Rename Video 119"');
    expect(html).toContain('href="/dashboard/edit?asset=clip-119"');
    expect(html).toContain('type="search"');
    expect(html.match(/<video\b/g) ?? []).toHaveLength(0);
  });

  it("keeps the Edit thumbnail name, unavailable hint and lazy image fallback", () => {
    const html = renderToStaticMarkup(
      <>
        <AssetThumbnail asset={assets[1]} />
        <AssetThumbnail asset={{ ...assets[3], url: "" }} />
        <AssetThumbnail
          asset={{ ...assets[5], kind: "image", url: "one.jpg" }}
        />
      </>
    );
    expect(html).toContain('aria-label="Preview of Video 1"');
    expect(html).toContain('aria-label="Preview unavailable"');
    expect(html).toContain('loading="lazy"');
    expect(html).toContain('alt="Video 5"');
    expect(html).not.toContain("<video");
  });

  it("shares one observer, scrolls in both directions and forgets filtered cards", () => {
    const observers: IntersectionObserverCallback[] = [];
    const observe = vi.fn();
    const unobserve = vi.fn();
    const disconnect = vi.fn();
    let source: IntersectionObserver;
    vi.stubGlobal(
      "IntersectionObserver",
      class {
        observe = observe;
        unobserve = unobserve;
        disconnect = disconnect;
        constructor(report: IntersectionObserverCallback) {
          observers.push(report);
          source = this as unknown as IntersectionObserver;
        }
      }
    );
    const cards = assets.map(() => ({}) as Element);
    const visible = new Set<number>();
    const stop = cards.map((card, index) =>
      observeLibraryThumbnail(card, active => {
        if (active) visible.add(index);
        else visible.delete(index);
      })
    );
    const change = (index: number, isIntersecting: boolean) => {
      observers[0](
        [{ target: cards[index], isIntersecting } as IntersectionObserverEntry],
        source
      );
    };
    expect(observers).toHaveLength(1);
    expect(observe).toHaveBeenCalledTimes(120);
    expect(visible.size).toBe(0);
    for (let i = 0; i < cards.length; i++) change(i, i < 4);
    expect([...visible]).toEqual([0, 1, 2, 3]);
    for (let i = 0; i < cards.length; i++) change(i, i >= 117);
    expect([...visible]).toEqual([117, 118, 119]);
    change(0, true);
    expect(visible.has(0)).toBe(true);
    stop[1]?.();
    change(1, true);
    expect(visible.has(1)).toBe(false);
    expect(disconnect).not.toHaveBeenCalled();
    stop.forEach((cleanup, index) => {
      if (index !== 1) cleanup?.();
    });
    expect(unobserve).toHaveBeenCalledTimes(120);
    expect(disconnect).toHaveBeenCalledOnce();
  });

  it("keeps a native preview available without IntersectionObserver", () => {
    vi.stubGlobal("IntersectionObserver", undefined);
    const change = vi.fn();
    observeLibraryThumbnail({} as Element, change);
    expect(change).toHaveBeenCalledWith(true);
  });

  it("reveals the first frame, cancels cleanly and reports real failures only", () => {
    const video = Object.assign(new EventTarget(), {
      style: { opacity: "" },
      src: "",
      error: { code: 1 },
      removeAttribute: vi.fn(),
      load: vi.fn(),
    });
    const unavailable = vi.fn();
    const attach = (src: string) =>
      attachThumbnailSource(
        video as unknown as HTMLVideoElement,
        src,
        unavailable
      );
    const detach = attach("/clip.mp4#t=0.1");
    expect(video.src).toBe("/clip.mp4#t=0.1");
    expect(video.style.opacity).toBe("0");
    video.dispatchEvent(new Event("loadeddata"));
    expect(video.style.opacity).toBe("");
    video.dispatchEvent(new Event("error"));
    detach();
    expect(video.removeAttribute).toHaveBeenCalledWith("src");
    expect(video.load).toHaveBeenCalledOnce();
    video.error.code = 4;
    video.dispatchEvent(new Event("error"));
    expect(unavailable).not.toHaveBeenCalled();
    const next = attach("/replacement.mp4");
    expect(video.style.opacity).toBe("0");
    video.dispatchEvent(new Event("error"));
    expect(unavailable).toHaveBeenCalledExactlyOnceWith("/replacement.mp4");
    next();
  });
});
