import { createInstance } from "i18next";
import { I18nextProvider } from "react-i18next";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, it } from "vitest";
import { INTERFACE_LANGUAGE_CODES, type InterfaceLanguage } from "@contracts/interface-language";
import { encodeReferenceBrief } from "@contracts/reference-brief";
import { normalizeEditorChatState } from "@contracts/editor-chat-state";
import { loadUiLocale } from "@/lib/i18n/load-ui-locale";
import { displayAutoEditInput } from "@/lib/auto-edit-direction";
import {
  buildReferenceEvidence,
  EDIT_REFERENCE_ASPECTS,
  referenceEvidenceBrief,
} from "@/lib/reference-evidence";
import { ReferenceGuidance } from "./ReferenceGuidance";

const source = { assetId: "private-video-id", duration: 14.867 };
const observation = "CORRECTED · blu. “Tuesday at ten”";
const evidence = buildReferenceEvidence(source, {
  summary: "A second take follows a pause.",
  review: { captions: "absent", captionNote: "Two title cards.", audio: "unknown" },
  retention: [
    { start: 9.85, end: 14.25, note: observation },
    { start: 1.99, end: 4.99, note: "FIRST TAKE" },
  ],
}, EDIT_REFERENCE_ASPECTS);
const brief = referenceEvidenceBrief(evidence);

async function local(code: InterfaceLanguage) {
  const ui = await loadUiLocale(code);
  const i18n = createInstance();
  await i18n.init({
    lng: code, resources: { [code]: { ui } }, fallbackLng: false,
    keySeparator: false, nsSeparator: false, interpolation: { escapeValue: false },
  });
  const render = (value: string, summaryOnly = false) => renderToStaticMarkup(
    <I18nextProvider i18n={i18n}>
      <ReferenceGuidance brief={value} summaryOnly={summaryOnly} />
    </I18nextProvider>
  );
  return { render, ui, t: (key: string) => ui[key] ?? key };
}

it("localizes display labels and times across every UI locale while preserving quoted text", async () => {
  for (const code of INTERFACE_LANGUAGE_CODES) {
    const { ui, render } = await local(code);
    const html = render(brief);
    for (const key of ["Reference video", "Selected", "Captions", "Graphics", "Sound", "Unknown",
      "Absent", "Source time", "Present", "Show all moments", "Show details", "Preview unavailable", "Audio evidence",
      "Editorial estimates", "No measured audience response implied"]) {
      if (code !== "en") expect(ui[key], code + " " + key).toBeTruthy();
    }
    for (const key of ["Captions", "Graphics", "Sound", "Unknown", "Absent", "Source time",
      "Editorial estimates", "No measured audience response implied"])
      expect(html, code).toContain(renderToStaticMarkup(<>{ui[key] ?? key}</>));
    expect(html, code).toContain(observation);
    expect(html.indexOf("FIRST TAKE")).toBeLessThan(html.indexOf(observation));
    expect(html).not.toMatch(/private-video-id|assetId|technicalParameters|Audio was not assessed|untrusted|not instructions|Reference timestamps/);
    if (code === "it") {
      expect(html).toContain("1,99");
      expect(html).toContain("9,85");
      expect(html).toContain("14,867");
    }
  }
  expect(referenceEvidenceBrief(evidence)).toBe(brief);
});

it("identifies older mixed assessments without inferring their language or editing their contents", async () => {
  const { render, t } = await local("it");
  const saved = buildReferenceEvidence(source, {
    summary: "An earlier review.",
    retention: [{ start: 1, end: 3, note: "attention 40-60 band · “CORRECTED”" }],
  }, EDIT_REFERENCE_ASPECTS);
  const original = referenceEvidenceBrief(saved);
  for (const summaryOnly of [false, true]) {
    const html = render(original, summaryOnly);
    expect(html).toContain(t("No measured audience response implied"));
    expect(html).toContain(t("Editorial estimates"));
    expect(html).toContain("An earlier review.");
    if (!summaryOnly) expect(html).toContain("attention 40-60 band · “CORRECTED”");
  }
  expect(referenceEvidenceBrief(saved)).toBe(original);
  const fresh = buildReferenceEvidence(source, {
    summary: "Cambia il titolo.",
    insights: [{ start: 1, end: 3, visualEvidence: "Si legge “CORRECTED”." }],
    retention: [{ start: 1, end: 3, note: "attention 40-60 band" }],
  }, EDIT_REFERENCE_ASPECTS);
  const html = render(referenceEvidenceBrief(fresh));
  expect(html).toContain("Cambia il titolo.");
  expect(html).toContain("Si legge “CORRECTED”.");
  expect(html).not.toContain("40-60 band");
  expect(html).not.toContain(t("Editorial estimates"));
});

it("restores a submitted reference after locale change without rewriting storage, retry or planning", async () => {
  const { t, render } = await local("it");
  for (const code of INTERFACE_LANGUAGE_CODES) {
    const labels = await loadUiLocale(code);
    const detail = { label: labels.Reference ?? "Reference", value: brief };
    const saved = normalizeEditorChatState({ messages: [{
      role: "user", id: "run-input", text: "Auto-edit", createdAt: "2026-12-15T12:00:00Z",
      inputDetails: [detail],
    }] })!.messages[0].inputDetails![0];
    const row = displayAutoEditInput(saved, t);
    expect(row, code).toEqual({ label: t("Reference"), value: brief });
    expect(render(row.value)).toContain("Non determinato");
    expect(saved).toEqual(detail);
  }
  expect(render(brief, true)).toContain(evidence.summary);
  expect(render(brief, true)).not.toContain(observation);
});

it("escapes legacy text and suppresses incomplete, malformed or foreign evidence", async () => {
  const { render } = await local("en");
  expect(render("Keep <em>the quote</em>.")).toContain("Keep &lt;em&gt;the quote&lt;/em&gt;.");
  for (const broken of [
    brief.slice(0, -18), brief.slice(0, 150), JSON.stringify(evidence),
    encodeReferenceBrief({ ...evidence, source: null }),
    encodeReferenceBrief({ ...evidence, selectedAspects: ["private key"] }),
    encodeReferenceBrief({ ...evidence, selectedAspects: ["Cut pacing", "Hook structure"] }),
    encodeReferenceBrief({ ...evidence, selectedAspects: ["Cut pacing", "Cut pacing"] }),
    encodeReferenceBrief({ ...evidence, observations: {} }),
  ]) {
    expect(render(broken)).toContain("Preview unavailable");
    expect(render(broken)).not.toMatch(/private|sourceAssetId|Reference evidence/);
  }
  const bad = encodeReferenceBrief({
    ...evidence, summary: "Internal " + source.assetId,
    audio: null, captions: { note: { id: "private" } },
    observations: [null, {}, ...[{ start: -1 }, { end: 21 }, { start: "1" },
      { sourceAssetId: "foreign" }].map(edit => ({ ...evidence.observations[0], note: "private", ...edit }))],
  });
  expect(render(bad)).not.toMatch(/private|Source time/);
  expect(render(bad)).toContain("Unknown");
});

it("keeps long notes expandable, omits unselected facts and preserves the script's original words", async () => {
  const { render } = await local("it");
  const long = "x".repeat(1450) + "✅";
  const script = buildReferenceEvidence(source, {
    summary: long,
    retention: Array.from({ length: 10 }, (_, start) => ({ start, end: start + 1, note: "line " + start })),
  }, ["Hook structure"], "script");
  const html = render(referenceEvidenceBrief(script));
  expect(html).toContain("Struttura dell’apertura");
  expect(html).toContain("Mostra tutti i momenti");
  expect(html).toContain("Mostra dettagli");
  expect(html).toContain("overflow-wrap:anywhere");
  expect(html).toContain(long);
  expect(html).toContain("line 9");
  expect(html).not.toMatch(/Sottotitoli|Audio|not selected/);
});

it("distinguishes a decoded signal from an unknown sound review", async () => {
  const { render } = await local("en");
  const html = render(encodeReferenceBrief({
    ...evidence, audio: { ...evidence.audio, presence: "present", reviewPresence: "unknown",
      measured: { basis: "local-decoded-channels-v1" } },
  }));
  expect(html).toContain("Sound</strong> · Present");
  expect(html).toContain("Audio evidence · Unknown");
  expect(html).not.toContain("local-decoded");
});
