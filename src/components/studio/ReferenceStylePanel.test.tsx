import { createInstance } from "i18next";
import { I18nextProvider } from "react-i18next";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, it, vi } from "vitest";
import { INTERFACE_LANGUAGE_CODES } from "@contracts/interface-language";
import { loadUiLocale } from "@/lib/i18n/load-ui-locale";
import { uiLocales } from "@/lib/i18n/locales/ui";
import {
  buildReferenceEvidence,
  EDIT_REFERENCE_ASPECTS,
  SCRIPT_REFERENCE_ASPECTS,
} from "@/lib/reference-evidence";
import { ReferenceStylePanel } from "./ReferenceStylePanel";

vi.mock("@/hooks/useAuth", () => ({ useAuth: () => ({}) }));
vi.mock("@/providers/workspace", () => ({
  useWorkspace: () => ({ workspace: { assets: [] }, capabilities: {} }),
}));
vi.mock("@/lib/workspace-scope", () => ({ selectedBrand: () => "test" }));
vi.mock("@/lib/platform-api", () => ({}));
vi.mock("@/lib/direct-video-import", () => ({}));
vi.mock("@/components/ui/compact-select", () => ({ CompactSelect: () => null }));
vi.mock("./EditStyleTemplates", () => ({ SaveEditStyleTemplate: () => null }));

const status = "Valid source intervals · {{intervals}}. Exact settings are unknown.";

it("renders localized Script and Auto-edit checkboxes with the production interface catalog", async () => {
  for (const code of INTERFACE_LANGUAGE_CODES) {
    const ui = await loadUiLocale(code);
    const i18n = createInstance();
    await i18n.init({
      lng: code, resources: { [code]: { ui } }, fallbackLng: false,
      keySeparator: false, nsSeparator: false, interpolation: { escapeValue: false },
    });
    const labels = (purpose: "script" | "edit") => {
      const html = renderToStaticMarkup(
        <I18nextProvider i18n={i18n}>
          <ReferenceStylePanel purpose={purpose} disabled={false} onChange={() => {}} />
        </I18nextProvider>
      );
      return [...html.matchAll(/<input type="checkbox"[^>]*>([^<]+)<\/label>/g)].map(m => m[1]);
    };
    const display = (key: string) => renderToStaticMarkup(<>{ui[key] ?? key}</>);
    for (const key of [...SCRIPT_REFERENCE_ASPECTS, status]) {
      if (code !== "en") {
        expect(ui[key], code).toBeTruthy();
        expect(ui[key], code).not.toBe(key);
        expect(ui[key], code).toBe(uiLocales[code][key]);
      }
    }
    expect(labels("script"), code).toEqual(SCRIPT_REFERENCE_ASPECTS.map(display));
    expect(labels("edit"), code).toEqual([
      display("Pacing"), display("Framing") + " · " + display("Color"), display("Captions"),
      display("Transitions") + " · " + display("Graphics"), display("Sound"),
    ]);
    expect(i18n.t(status, { ns: "ui", intervals: 7 }), code).toContain("7");
  }
});

it("retains the selected evidence IDs and excludes translated display text", async () => {
  const it = await loadUiLocale("it");
  expect(SCRIPT_REFERENCE_ASPECTS.map(key => it[key])).toEqual([
    "Struttura dell’apertura", "Passaggi chiave della storia", "Ritmo delle frasi",
    "Prova e risultato", "Invito all'azione",
  ]);
  for (const purpose of ["script", "edit"] as const) {
    const ids = purpose === "script" ? SCRIPT_REFERENCE_ASPECTS : EDIT_REFERENCE_ASPECTS;
    const selected = [ids[1], ids[4], ids[0]];
    const evidence = buildReferenceEvidence(
      { assetId: "source", duration: 10 }, {},
      [...selected, it["Story beats"], it["Call to action"]], purpose
    );
    expect(evidence.selectedAspects).toEqual(selected);
  }
});
