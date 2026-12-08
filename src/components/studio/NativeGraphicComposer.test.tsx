import { createInstance } from "i18next";
import { renderToStaticMarkup } from "react-dom/server";
import { I18nextProvider } from "react-i18next";
import { describe, expect, it, vi } from "vitest";
import { GRAPHIC_PRESETS } from "@contracts/editor-presets";
import { INTERFACE_LANGUAGE_CODES } from "@contracts/interface-language";
import {
  addressesNativeBadge,
  improveNativeRoleBadgeContrast,
  nativeBadgeColorDirection,
  roleBadgeContrastWarning,
} from "@contracts/graphic-readability";
import { loadUiLocale } from "@/lib/i18n/load-ui-locale";
import { NativeGraphicComposer } from "./NativeGraphicComposer";

vi.mock("@/providers/workspace", () => ({
  useWorkspace: () => ({ workspace: { assets: [] } }),
}));
vi.mock("./MotionGraphicLayer", () => ({ MotionGraphicLayer: () => null }));

describe("native role badge controls", () => {
  it("shows a nonblocking correction in the Italian native editor and clears it after a deliberate color change", async () => {
    const language = createInstance();
    const catalog = await loadUiLocale("it");
    await language.init({
      lng: "it",
      keySeparator: false,
      resources: { it: { ui: catalog } },
    });
    const original = GRAPHIC_PRESETS.find(
      p => p.graphic.native?.id === "motion-fbec20bd16cb"
    )!.graphic;
    const graphic = { ...original, text: "Sam Noor", secondaryText: "ED" };
    const render = (g: typeof graphic) =>
      renderToStaticMarkup(
        <I18nextProvider i18n={language}>
          <NativeGraphicComposer
            graphic={g}
            onChange={() => {}}
            onSave={async () => {}}
            initial
            seconds={4}
            onDuration={() => {}}
            busy={false}
            position={0.5}
            onPosition={() => {}}
            playing={false}
            onPlaying={() => {}}
            aspectRatio="16:9"
          />
        </I18nextProvider>
      );
    const before = render(graphic);
    expect(before).toContain(catalog[roleBadgeContrastWarning]);
    expect(before).toContain("Migliora il contrasto del badge");
    const saveButton = before.match(/<button type="submit"[^>]*>/)?.[0];
    expect(saveButton).toBeDefined();
    expect(saveButton).not.toContain(' disabled=""');
    expect(
      render({
        ...graphic,
        ...improveNativeRoleBadgeContrast(graphic),
        secondaryText: "ED",
      })
    ).not.toContain(catalog[roleBadgeContrastWarning]);
    expect(render({ ...graphic, secondaryText: "" })).not.toContain(
      catalog[roleBadgeContrastWarning]
    );
  });
  it.each(INTERFACE_LANGUAGE_CODES.filter(code => code !== "en"))(
    "provides the badge label, warning and correction in %s",
    async code => {
      const catalog = await loadUiLocale(code);
      expect(Object.hasOwn(catalog, "Badge")).toBe(true);
      expect(catalog.Badge.trim()).not.toBe("");
      if (["it", "fr", "nl"].includes(code)) expect(catalog.Badge).toBe("Badge");
      else expect(catalog.Badge).not.toBe("Badge");
      for (const label of [
        roleBadgeContrastWarning,
        "Improve badge contrast",
      ]) {
        expect(catalog[label], code).toBeTruthy();
        expect(catalog[label], code).not.toBe(label);
      }
    }
  );
  it("leaves a specified ink untouched when contrast is requested elsewhere", () => {
    const source = GRAPHIC_PRESETS.find(
      p => p.graphic.native?.id === "motion-fbec20bd16cb"
    )!.graphic;
    expect(
      addressesNativeBadge(
        "Improve the badge contrast for Sam Noor.",
        { ...source, text: "Sam Noor" },
        2
      )
    ).toBe(true);
    expect(
      addressesNativeBadge(
        "Improve the badge contrast for Sam Noor.",
        { ...source, text: "Lee Morgan" },
        2
      )
    ).toBe(false);
    expect(
      addressesNativeBadge(
        "Improve the contrast of both badges.",
        { ...source, text: "Lee Morgan" },
        2
      )
    ).toBe(true);
    expect(
      nativeBadgeColorDirection(
        "Improve the badge contrast but keep the white lettering."
      )
    ).toBeUndefined();
    expect(
      nativeBadgeColorDirection("Improve badge contrast using #112233.")
    ).toBeUndefined();
    expect(
      nativeBadgeColorDirection("Migliora il contrasto della targhetta.")
    ).toBe("adjust");
  });
});
