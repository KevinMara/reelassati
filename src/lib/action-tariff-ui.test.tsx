import { beforeEach, afterEach, describe, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { MemoryRouter } from "react-router-dom";
import { CreditPlanner } from "@/components/studio/CreditPlanner";
import BillingPage, { CreditActivityAmount } from "@/pages/dashboard/BillingPage";
import ImageGenerator from "@/pages/dashboard/ImageGenerator";
import { actionTariffUi } from "./i18n/locales/ui-action-tariff";
import { INTERFACE_LANGUAGE_CODES } from "@contracts/interface-language";
import { loadUiLocale } from "./i18n/load-ui-locale";

const fixture = vi.hoisted(() => ({
  specialist: undefined as boolean | undefined,
}));
vi.mock("@/providers/workspace", () => ({
  useWorkspace: () => ({
    capabilities: {
      specialistModels: fixture.specialist,
      imageGeneration: true,
    },
    workspace: { assets: [], profile: { email: "owner@example.com" } },
    loading: false,
  }),
}));
vi.mock("@/lib/posthog", () => ({ default: undefined }));
vi.mock("@/lib/platform-api", () => ({ platformApi: {} }));
vi.mock("@/lib/i18n/ui", () => ({
  getUiLocale: () => "en-US",
  useUiText: () => (key: string) => key,
}));
vi.mock("react-i18next", () => ({
  useTranslation: () => ({ i18n: { language: "en" } }),
}));

beforeEach(() => {
  fixture.specialist = undefined;
  vi.stubGlobal("sessionStorage", { getItem: () => null });
});
afterEach(() => vi.unstubAllGlobals());

const plain = (view: React.ReactNode) =>
  renderToStaticMarkup(<MemoryRouter>{view}</MemoryRouter>)
    .replace(/<[^>]*>/g, " ")
    .replace(/\s+/g, " ")
    .trim();

describe("rendered tariff copy", () => {
  it.each([
    ["reserved", -170, "On hold 170"],
    ["released", -170, "No charge 170"],
    ["settled", -170, "-170"],
    ["settled", 170, "+170"],
    ["settled", 0, "0"],
  ] as const)("reads %s %i exactly once in history", (status, amount, text) => {
    expect(plain(<CreditActivityAmount amount={amount} status={status} />)).toBe(text);
  });

  it.each([undefined, false, true])(
    "displays the exact planner total, guide and generation button for %s",
    specialist => {
      fixture.specialist = specialist;
      const guide = plain(<BillingPage />);
      expect(plain(<CreditPlanner specialist={specialist} />)).toContain(
        specialist ? "462 credits" : "722 credits"
      );
      expect(plain(<ImageGenerator />)).toContain(
        specialist
          ? "Generate image · 5 credits"
          : "Generate image · 20 credits"
      );
      expect(guide).toContain(specialist ? "1K image 5 cr" : "1K image 20 cr");
      expect(guide).toContain(specialist ? "2K image 10 cr" : "2K image 40 cr");
      expect(guide).toContain(specialist ? "Script 3 cr" : "Script 5 cr");
      expect(guide).toContain("Continue 15s · 720p / 1080p 700 / 1500 cr");
      if (specialist) {
        expect(guide).toContain(
          "ElevenLabs · Voice · each 1,000 characters 20 cr"
        );
        expect(guide).toContain(
          "MiniMax · Voice · each 1,000 characters 30 cr"
        );
        expect(guide).toContain("15s video · 1080p with audio 1200 cr");
        expect(guide).toContain("15s video · 720p, no audio 510 cr");
        expect(guide).toContain("Small AI revision 2 cr");
        expect(guide).toContain("Standard narration · 1,000 characters 5 cr");
      } else {
        expect(guide).toContain("Voice · each 1,000 characters 20 / 30 cr");
        expect(guide).toContain("15s video · 720p with audio 900 cr");
        expect(guide).not.toContain("Small AI revision");
      }
    }
  );

  it("loads every new label, recovery and price message from each production locale", async () => {
    expect(Object.keys(actionTariffUi)).toHaveLength(
      INTERFACE_LANGUAGE_CODES.length
    );
    for (const language of INTERFACE_LANGUAGE_CODES) {
      const loaded =
        language === "en" ? actionTariffUi.en : await loadUiLocale(language);
      expect(loaded["No charge"]).not.toBe(loaded["On hold"]);
      for (const key of ["No charge", "On hold"])
        expect(loaded[key], language).not.toMatch(/\p{N}/u);
      for (const key of Object.keys(actionTariffUi.en)) {
        const value = loaded[key];
        expect(value, language + " " + key).toBe(actionTariffUi[language][key]);
        expect(value?.trim()).toBeTruthy();
        if (language !== "en") expect(value).not.toBe(key);
      }
      for (const key of [
        "15s video · 720p with audio",
        "15s video · 720p, no audio",
      ])
        if (language !== "en") expect(loaded[key], language).toContain("720p");
    }
  });
});
