import { createInstance } from "i18next";
import { expect, it } from "vitest";
import { INTERFACE_LANGUAGE_CODES } from "@contracts/interface-language";
import { editorClipCount } from "./editor-clips";
import { editorReceiptUi } from "./locales/ui-editor-receipts";

it("counts timeline clips in the current locale on both project surfaces", async () => {
  const instance = createInstance();
  await instance.init({
    lng: "en",
    fallbackLng: "en",
    defaultNS: "ui",
    keySeparator: false,
    nsSeparator: false,
    resources: Object.fromEntries(
      INTERFACE_LANGUAGE_CODES.map(code => [
        code,
        { ui: code === "en" ? {} : editorReceiptUi[code] },
      ])
    ),
  });
  const ui = instance.getFixedT(null, "ui");
  const samples: Record<string, string[]> = {
    en: ["1 clip", "2 clips", "5 clips", "21 clips"],
    it: ["1 clip", "2 clip", "5 clip", "21 clip"],
    ru: ["1 клип", "2 клипа", "5 клипов", "21 клип"],
    pl: ["1 klip", "2 klipy", "5 klipów", "21 klipów"],
    cs: ["1 klip", "2 klipy", "5 klipů", "21 klipů"],
    fi: ["1 leike", "2 leikettä", "5 leikettä", "21 leikettä"],
    ro: ["1 clip", "2 clipuri", "5 clipuri", "21 de clipuri"],
    ja: ["1クリップ", "2クリップ", "5クリップ", "21クリップ"],
  };
  for (const language of INTERFACE_LANGUAGE_CODES) {
    await instance.changeLanguage(language);
    const values = [1, 2, 5, 21].map(n => editorClipCount(ui, n));
    if (samples[language]) expect(values, language).toEqual(samples[language]);
    for (const n of [0, 1, 2, 4, 11, 101]) {
      const result = editorClipCount(ui, n);
      expect(result, language).toContain(String(n));
      expect(result, language).not.toContain("{{");
    }
  }
});
