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
import { encodeReferenceBrief } from "@contracts/reference-brief";
import { ReferenceStylePanel } from "./ReferenceStylePanel";

vi.mock("@/hooks/useAuth", () => ({ useAuth: () => ({}) }));
const fixture = vi.hoisted(() => ({
  workspace: { assets: [] as unknown[], projects: [] as unknown[] },
}));
vi.mock("@/providers/workspace", () => ({
  useWorkspace: () => ({ workspace: fixture.workspace, capabilities: {} }),
}));
vi.mock("@/lib/workspace-scope", () => ({ selectedBrand: () => "test" }));
vi.mock("@/lib/platform-api", () => ({}));
vi.mock("@/lib/direct-video-import", () => ({}));
vi.mock("@/components/ui/compact-select", () => ({ CompactSelect: ({ value }: { value: string }) => <span data-value={value} /> }));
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

it("reopens only the current ready Library selection, with any new purchase behind a disclosure", async () => {
  const i18n = createInstance();
  await i18n.init({ lng: "en", fallbackLng: false, keySeparator: false, nsSeparator: false,
    resources: { en: { ui: await loadUiLocale("en") } }, interpolation: { escapeValue: false } });
  const asset = { id: "ref", duration: 25.2, kind: "video", status: "ready" };
  const brief = encodeReferenceBrief(buildReferenceEvidence(
    { assetId: asset.id, duration: asset.duration }, {
      insights: [{ start: 3, end: 5, visualEvidence: "A red wheel." }],
    }, ["Cut pacing"]));
  const project = { id: "project", referenceStyleBrief: brief };
  const change = vi.fn();
  const render = (purpose: "edit" | "script" = "edit") => renderToStaticMarkup(
    <I18nextProvider i18n={i18n}>
      <ReferenceStylePanel purpose={purpose} disabled={false} projectId="project" onChange={change} open />
    </I18nextProvider>
  );
  try {
    fixture.workspace = { assets: [asset], projects: [project] };
    const html = render();
    expect(html).toContain('data-value="ref"');
    expect(html.match(/type="checkbox" checked=""/g)).toHaveLength(1);
    expect(html).toMatch(/Refresh review[\s\S]*Analyze reference · 10 credits[\s\S]*<\/details>/);
    expect(render("script")).not.toContain('data-value="ref"');
    for (const patch of [
      { assets: [] }, { assets: [{ ...asset, status: "processing" }] },
      { assets: [{ ...asset, duration: 25.1 }] }, { assets: [{ ...asset, kind: "image" }] },
      { projects: [{ ...project, id: "elsewhere" }] },
      { projects: [{ ...project, referenceStyleBrief: "Check ref" }] },
    ]) {
      fixture.workspace = { assets: [asset], projects: [project], ...patch };
      expect(render()).not.toContain('data-value="ref"');
      expect(render()).not.toContain("Refresh review");
    }
    fixture.workspace = { assets: [asset], projects: [{ ...project, editStyleTemplate: { id: "stale" } }] };
    expect(render()).toContain('data-value="ref"');
    expect(change).not.toHaveBeenCalled();
  } finally {
    fixture.workspace = { assets: [], projects: [] };
  }
});
