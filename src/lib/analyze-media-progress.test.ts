import { afterEach, expect, it, vi } from "vitest";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { initReactI18next } from "react-i18next";
import type { Asset } from "@contracts/workspace";
import { ConciseResponse } from "../components/studio/ConciseResponse";
import { analyzeMedia, analyzeReference } from "./analyze-media";
import i18n from "./i18n";
import { loadUiLocale } from "./i18n/load-ui-locale";
import { platformApi } from "./platform-api";

afterEach(() => vi.restoreAllMocks());

it("requests each reference in the current UI language and keeps style extraction specific to editing", async () => {
  const asset = {
    id: "reference", name: "Original.mp4", size: 1024, kind: "video",
    contentType: "video/mp4", url: "/fixture.mp4", status: "ready", createdAt: "2026-01-01",
  } satisfies Asset;
  const scope = { ownerId: "owner", ownerEmail: "owner@example.test", brandId: "brand" };
  const signal = new AbortController().signal;
  const request = vi.spyOn(platformApi, "analyzeVideo").mockRejectedValue(new Error("offline test"));
  await i18n.use(initReactI18next).init({
    lng: "it", resources: { it: { ui: await loadUiLocale("it") }, fr: { ui: await loadUiLocale("fr") } },
    interpolation: { escapeValue: false },
  });
  for (const [language, purpose, aspect] of [
    ["it", "edit", "Cut pacing"],
    ["it", "script", "Hook structure"],
    ["fr", "edit", "Caption treatment"],
    ["fr", "script", "Story beats"],
  ] as const) {
    await i18n.changeLanguage(language);
    await expect(analyzeReference(asset, [aspect], purpose, vi.fn(), signal, scope))
      .rejects.toThrow("offline test");
    const [input, abort, context] = request.mock.calls.at(-1)!;
    expect(input).toMatchObject({ language, assetId: asset.id, extractStyle: purpose === "edit" });
    expect(input.focus).toContain(aspect);
    expect(input.focus).toContain("Preserve quoted source words exactly");
    expect(input.focus).toContain("visualEvidence, audioEvidence");
    expect(abort).toBe(signal);
    expect(context).toBe(scope);
  }
  // Find Sections and editor chat use the review default.
  await expect(analyzeMedia(asset, "instagram", "markers", undefined, signal, scope))
    .rejects.toThrow("offline test");
  expect(request.mock.calls.at(-1)![0]).toMatchObject({ language: "fr", extractStyle: false });
  expect(request).toHaveBeenCalledTimes(5);
});

it("localizes the actual foreground analysis row without altering filenames or the analysis direction", async () => {
  await i18n.use(initReactI18next).init({
    lng: "it",
    resources: { it: { ui: await loadUiLocale("it") } },
    interpolation: { escapeValue: false },
  });
  const asset: Asset = {
    id: "local-fixture",
    name: "Workshop update - two takes · $t(Review) & analysis credits.mp4",
    kind: "video",
    contentType: "video/mp4",
    url: "/fixture.mp4",
    size: 1024,
    status: "ready",
    createdAt: "2026-01-01",
  };
  const direction = "Keep “Review” and the label $t(Sound) verbatim.";
  const progress = vi.fn();
  const scope = {
    ownerId: "owner",
    ownerEmail: "owner@example.test",
    brandId: "brand",
  };
  const request = vi
    .spyOn(platformApi, "analyzeVideo")
    .mockRejectedValue(new Error("offline test"));
  await expect(
    analyzeMedia(
      asset,
      "instagram",
      direction,
      progress,
      undefined,
      scope,
      "en"
    )
  ).rejects.toThrow("offline test");
  expect(progress).toHaveBeenCalledExactlyOnceWith(`Analisi di ${asset.name}…`);
  const row = renderToStaticMarkup(
    createElement(ConciseResponse, {
      text: progress.mock.calls[0][0],
      verbatim: true,
    })
  );
  expect(row).toContain(
    "Workshop update - two takes · $t(Review) &amp; analysis credits.mp4"
  );
  expect(request.mock.calls[0][0]).toMatchObject({
    language: "en",
    focus: direction,
  });
});
