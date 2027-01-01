import { createInstance } from "i18next";
import { describe, expect, it } from "vitest";
import { SCRIPT_COPY_CONFLICT, SCRIPT_RETRY_UNAVAILABLE } from "@contracts/action-tariff";
import { INTERFACE_LANGUAGE_CODES } from "@contracts/interface-language";
import { editorFailureMessage, ORIGINAL_CLIP_LOCKED, REFERENCE_UNAVAILABLE } from "@contracts/editor-errors";
import { exactProblems } from "@contracts/literal-command";
import { speechCreditsText, voicePriceUi } from "./locales/ui-voice-price";
import { cloudSpeechUi } from "./locales/ui-cloud-speech";
import { uiLocales } from "./locales/ui";
import { westernUi } from "./locales/ui-critical-west";
import { loadUiLocale } from "./load-ui-locale";
import { imageEditEntries } from "./locales/ui-image-edit";
import { videoContinuityEntries } from "./locales/ui-video-continuity";
import { autoEditProgressKeys } from "./locales/ui-auto-edit-progress";
import { localizedLegacyKeys } from "./translation-resources";
import { globalLocales } from "./locales/global";

function placeholders(text: string) {
  return [...text.matchAll(/\{\{\s*([\w]+)\s*\}\}/g)]
    .map(match => match[1])
    .sort();
}

describe("interface localization", () => {
  it("offers a localized read-only refresh when another tab owns the review", async () => {
    const key = "A matching review is in progress. When it finishes, refresh to see saved reports.";
    for (const code of INTERFACE_LANGUAGE_CODES) {
      if (code === "en") continue;
      const catalog = await loadUiLocale(code);
      for (const phrase of [key, "Refresh review", "Saved analysis"]) {
        expect(catalog[phrase], code).toBeTruthy();
        expect(catalog[phrase], code).not.toBe(phrase);
        expect(uiLocales[code][phrase], code).toBe(catalog[phrase]);
      }
    }
  });
  it("preserves safe review errors after reopening and never exposes provider details", async () => {
    const { editorFailureMessage, PLANNING_EDITOR_REFRESH, PLANNING_EDITOR_REOPEN, PLANNING_REVIEW_CHANGED, REVIEW_INCOMPLETE } =
      await import("@contracts/editor-errors");
    for (const code of INTERFACE_LANGUAGE_CODES) {
      if (code === "en") continue;
      const catalog = await loadUiLocale(code);
      for (const key of [PLANNING_EDITOR_REFRESH, PLANNING_EDITOR_REOPEN, PLANNING_REVIEW_CHANGED, REVIEW_INCOMPLETE,
        "Your edit changed. Please try again with the current timeline."]) {
        const label = catalog[key];
        expect(label, code).toBeTruthy();
        expect(label, code).not.toBe(key);
        expect(uiLocales[code][key], code).toBe(label);
        const translate = (k: string) => catalog[k] || k;
        const stored = editorFailureMessage(new Error(label), translate);
        expect(stored, code).toBe(key);
        expect(editorFailureMessage(stored), code).toBe(key);
        expect(editorFailureMessage(label + " private", translate)).not.toContain("private");
      }
    }
  });
  it("explains inconsistent narration and unavailable retry storage in both catalogs", async () => {
    for (const code of INTERFACE_LANGUAGE_CODES) {
      if (code === "en") continue;
      const catalog = await loadUiLocale(code);
      for (const key of [SCRIPT_COPY_CONFLICT, SCRIPT_RETRY_UNAVAILABLE]) {
        expect(catalog[key], code).toBeTruthy();
        expect(catalog[key], code).not.toBe(key);
        expect(uiLocales[code][key], code).toBe(catalog[key]);
      }
    }
  });

  it("distinguishes preview language and price in both voice catalogs", async () => {
    for (const code of INTERFACE_LANGUAGE_CODES) {
      expect(speechCreditsText(1, code)).not.toContain("undefined");
      expect(speechCreditsText(100, code)).not.toContain("undefined");
      if (code === "en") continue;
      const loaded = await loadUiLocale(code);
      for (const key of Object.keys(voicePriceUi.en)) {
        expect(loaded[key], code).toBeTruthy();
        expect(loaded[key], code).not.toBe(key);
        expect(uiLocales[code][key], code).toBe(loaded[key]);
      }
    }
    expect(speechCreditsText(1, "it-IT")).toBe("1 credito");
    expect(speechCreditsText(2, "it")).toBe("2 crediti");
    expect(speechCreditsText(1, "en")).toBe("1 credit");
    expect(speechCreditsText(30, "en")).toBe("30 credits");
    expect(speechCreditsText(2, "pl")).toBe("2 kredyty");
    expect(speechCreditsText(5, "pl")).toBe("5 kredytów");
    expect(speechCreditsText(21, "uk")).toBe("21 кредит");
  });
  it("explains speech language and timing failures in both catalogs", async () => {
    for (const code of INTERFACE_LANGUAGE_CODES) {
      if (code === "en") continue;
      const loaded = await loadUiLocale(code);
      for (const key of Object.keys(cloudSpeechUi.en)) {
        expect(loaded[key], code).toBeTruthy();
        expect(loaded[key], code).not.toBe(key);
        expect(uiLocales[code][key], code).toBe(loaded[key]);
      }
    }
  });
  it("explains image edits, reference frames and saved video availability in both catalogs", async () => {
    for (const language of INTERFACE_LANGUAGE_CODES) {
      if (language === "en") continue;
      const loaded = await loadUiLocale(language);
      for (const [key, value] of [...videoContinuityEntries(language), ...imageEditEntries(language)]) {
        expect(value).not.toBe(key);
        expect(loaded[key]).toBe(value);
        expect(uiLocales[language][key]).toBe(value);
      }
    }
  });
  it("uses the same translated portrait controls and proof time in both catalogs", async () => {
    for (const code of INTERFACE_LANGUAGE_CODES) {
      if (code === "en") continue;
      const catalog = await loadUiLocale(code);
      for (const key of ["Two-view copy", "Left half on top", "Right half on top",
        "Drag the slider to check both halves. Watch for faces or text crossing the middle.",
        "Hold until the number appears · {{time}}"]) {
        expect(catalog[key], code).toBeTruthy();
        expect(catalog[key], code).not.toBe(key);
        expect(uiLocales[code][key], code).toBe(catalog[key]);
        expect(placeholders(catalog[key]), code).toEqual(placeholders(key));
      }
    }
  });
  it("explains reference and local target rejections after reopening in both catalogs", async () => {
    for (const code of INTERFACE_LANGUAGE_CODES) {
      const loaded = await loadUiLocale(code);
      for (const reason of [...Object.values(exactProblems), REFERENCE_UNAVAILABLE, ORIGINAL_CLIP_LOCKED]) {
        const key = editorFailureMessage(new Error(reason));
        expect(key).toBe(reason);
        if (code === "en") continue;
        expect(loaded[key], code).toBeTruthy();
        expect(loaded[key], code).not.toBe(key);
        expect(uiLocales[code][key], code).toBe(loaded[key]);
      }
    }
    expect(uiLocales.it[REFERENCE_UNAVAILABLE]).toContain("file di riferimento");
    expect(uiLocales.it[ORIGINAL_CLIP_LOCKED]).toContain("clip originale");
  });
  it("shows a localized next step for a cut-short edit plan after reopening", async () => {
    const message = editorFailureMessage({ status: 422, reason: "edit_plan_output_limit" });
    const key = editorFailureMessage(message);
    for (const code of INTERFACE_LANGUAGE_CODES) {
      const catalog = await loadUiLocale(code);
      if (code === "en") {
        expect(key).toContain("one change at a time");
        continue;
      }
      expect(catalog[key], code).toBeTruthy();
      expect(catalog[key], code).not.toBe(key);
      expect(uiLocales[code][key], code).toBe(catalog[key]);
    }
    expect(uiLocales.it[key]).toContain("una modifica alla volta");
  });
  it("localizes spoken time estimates and project creation failures in both catalogs", async () => {
    for (const code of INTERFACE_LANGUAGE_CODES) {
      if (code === "en") continue;
      const catalog = await loadUiLocale(code);
      for (const key of ["Estimate", "The project could not be created."]) {
        expect(catalog[key], code).toBeTruthy();
        expect(catalog[key], code).not.toBe(key);
        expect(uiLocales[code][key], code).toBe(catalog[key]);
      }
    }
  });

  it("uses the chosen language for Brand DNA preset descriptions and validation", async () => {
    const labels = [
      "Fast emphasis for high-energy cuts",
      "Structured, premium hierarchy",
      "Quiet typography with fewer distractions",
      "Enter a brand name.",
      "Use a six-digit hex color (for example, #6F5AD8).",
      "Could not save your brand settings.",
    ];
    for (const language of INTERFACE_LANGUAGE_CODES) {
      if (language === "en") continue;
      const catalog = await loadUiLocale(language);
      for (const label of labels) {
        expect(catalog[label], language).toBeTruthy();
        expect(catalog[label], language).not.toBe(label);
        expect(uiLocales[language][label], language).toBe(catalog[label]);
      }
    }
  });

  it("translates auto-edit progress and saved follow-up messages in each supported locale", async () => {
    const messages = [
      ...autoEditProgressKeys,
      "Examining your footage…",
      "Building the cut, pacing, captions, and visual treatment…",
      "Added to this edit. I'll include it after the current step.",
      "Your addition is saved. Resume it when you're ready.",
    ];
    for (const language of INTERFACE_LANGUAGE_CODES.filter(code => code !== "en")) {
      const catalog = await loadUiLocale(language);
      for (const message of messages) {
        expect(catalog[message], language).toBeTruthy();
        expect(catalog[message], language).not.toBe(message);
        expect(uiLocales[language][message], language).toBe(catalog[message]);
      }
    }
  });

  it("preserves film title identities in every localized preset picker", () => {
    for (const code of INTERFACE_LANGUAGE_CODES.filter(code => code !== "en")) {
      for (const title of ["The Weekend", "Life in Rome", "Timeless"]) {
        expect(uiLocales[code][title + " · Portrait"], code).toContain(title);
      }
    }
  });

  it("loads only the chosen catalog and caches it without changing creation languages", async () => {
    expect(await loadUiLocale("en")).toEqual({});
    const italian = loadUiLocale("it");
    expect(loadUiLocale("it")).toBe(italian);
    expect((await italian)["Clarity"]).toBe("Chiarezza");
    for (const code of INTERFACE_LANGUAGE_CODES) {
      expect(await loadUiLocale(code), code).toEqual(uiLocales[code]);
    }
  });

  it("connects legacy navigation keys to the selected interface catalog", () => {
    for (const code of INTERFACE_LANGUAGE_CODES.filter(
      code => !["en", "it"].includes(code)
    )) {
      const translation = localizedLegacyKeys(
        globalLocales[code] || {},
        uiLocales[code]
      );
      expect(translation["nav.analyze"], code).toBe(uiLocales[code].Analyze);
      expect(translation["nav.logout"], code).toBe(
        uiLocales[code]["Exit Studio"]
      );
      for (const [key, source] of [
        ["dash.greet_morning", "Good morning"],
        ["dash.onboarding_title", "Welcome to Reelassati."],
        ["auth.send_reset", "Send reset link"],
      ]) {
        const translated = uiLocales[code][source];
        if (translated !== undefined) {
          const reviewed = globalLocales[code]?.[key];
          expect(translation[key], `${code}: ${key}`).toBe(
            reviewed && reviewed !== source ? reviewed : translated
          );
        }
      }
    }
    expect(
      localizedLegacyKeys(
        { "nav.login": "Already reviewed" },
        { Login: "Replacement" }
      )["nav.login"]
    ).toBe("Already reviewed");
    expect(uiLocales.fr["Good morning"]).toBeTruthy();
    expect(uiLocales.fr["Send reset link"]).toBeTruthy();
  });
  it("covers the complete analyzer and shared-control catalog in every advertised locale", () => {
    const criticalKeys = Object.keys(westernUi.es);
    expect(criticalKeys.length).toBeGreaterThan(200);
    expect(Object.keys(uiLocales).sort()).toEqual(
      [...INTERFACE_LANGUAGE_CODES].sort()
    );
    for (const code of INTERFACE_LANGUAGE_CODES.filter(code => code !== "en")) {
      const dictionary = uiLocales[code];
      const missing = criticalKeys.filter(key => !dictionary[key]?.trim());
      expect(missing, code).toEqual([]);
      for (const key of criticalKeys) {
        expect(placeholders(dictionary[key]), `${code}: ${key}`).toEqual(
          placeholders(key)
        );
      }
    }
  });

  it.each(Object.entries(uiLocales))(
    "preserves interpolated content and links in the %s catalog",
    (code, dictionary) => {
      const links = (text: string) =>
        [...text.matchAll(/https?:\/\/[a-z0-9][^\s<>"')}]*/gi)]
          .map(match => match[0].replace(/[.,;!?]+$/, ""))
          .sort();
      const markup = (text: string) =>
        [...text.matchAll(/<\/?[a-z][^>]*>/gi)].map(match => match[0]).sort();
      for (const [key, value] of Object.entries(dictionary)) {
        expect(value.trim(), `${code}: ${key}`).not.toBe("");
        expect(placeholders(value), `${code}: ${key}`).toEqual(
          placeholders(key)
        );
        expect(links(value), `${code}: ${key}`).toEqual(links(key));
        expect(markup(value), `${code}: ${key}`).toEqual(markup(key));
      }
    }
  );

  it("keeps the image resolution distinct from the purchased image count", () => {
    const key = "1K images if used only for images.";
    for (const [code, dictionary] of Object.entries(uiLocales)) {
      const translated = dictionary[key];
      if (translated !== undefined) {
        expect(translated, code).toMatch(/1\s*K/i);
      }
    }
  });

  it("switches interface copy and keeps interpolated user content intact", async () => {
    const instance = createInstance();
    await instance.init({
      lng: "it",
      fallbackLng: "en",
      defaultNS: "ui",
      keySeparator: false,
      nsSeparator: false,
      resources: Object.fromEntries(
        Object.entries(uiLocales).map(([code, ui]) => [code, { ui }])
      ),
      interpolation: { escapeValue: false },
    });
    expect(instance.t("Processing load")).toBe("Carico cognitivo");
    expect(
      instance.t("Available credits: {{credits}}", { credits: "801" })
    ).toBe("Crediti disponibili: 801");
    expect(
      instance.t("Voice: {{name}}", { name: "Sarah — Bright & clear" })
    ).toBe("Voce: Sarah — Bright & clear");
    expect(
      instance.t("Delete {{name}}", { name: "My original footage.mp4" })
    ).toBe("Elimina My original footage.mp4");
    expect(instance.t("Word rise")).toBe("Parole in salita");
    expect(instance.t("Back one second")).toBe("Indietro di un secondo");
    expect(
      instance.t("Projects updated in the last 7 days: {{count}}", { count: 4 })
    ).toBe("Progetti aggiornati negli ultimi 7 giorni: 4");
    expect(instance.t("Prepare video · no credits")).toBe(
      "Prepara il video · nessun credito"
    );
    expect(
      instance.t("Prioritize “{{goal}}”; it is at {{percent}}% of target.", {
        goal: "My English goal",
        percent: 55,
      })
    ).toBe("Dai priorità a «My English goal»: è al 55% dell'obiettivo.");
    await instance.changeLanguage("de");
    expect(instance.t("Processing load")).not.toBe("Processing load");
    expect(instance.t("Overall score")).not.toBe("Overall score");
    await instance.changeLanguage("en");
    expect(
      instance.t("Projects updated in the last 7 days: {{count}}", { count: 4 })
    ).toBe("Projects updated in the last 7 days: 4");
    expect(
      instance.t("Source note: {{text}}", { text: "A: original text" })
    ).toBe("Source note: A: original text");
  });
});
