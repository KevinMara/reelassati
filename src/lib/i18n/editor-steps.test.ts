import { createInstance } from "i18next";
import { expect, it } from "vitest";
import { INTERFACE_LANGUAGE_CODES } from "@contracts/interface-language";
import { editorStepCount } from "./editor-steps";
import { editorReceiptUi } from "./locales/ui-editor-receipts";

it("counts editor steps in the active interface language, including after a language change", async () => {
  const instance = createInstance();
  await instance.init({
    lng: "en", fallbackLng: "en", defaultNS: "ui", keySeparator: false, nsSeparator: false,
    resources: Object.fromEntries(INTERFACE_LANGUAGE_CODES.map(code =>
      [code, { ui: code === "en" ? {} : editorReceiptUi[code] }]
    )),
  });
  const ui = instance.getFixedT(null, "ui");
  const steps = (count: number) => editorStepCount(ui, count);
  const examples: Record<string, string[]> = {
    en: ["1 step", "2 steps", "5 steps"],
    it: ["1 passaggio", "2 passaggi", "5 passaggi"],
    pl: ["1 krok", "2 kroki", "5 kroków"],
    cs: ["1 krok", "2 kroky", "5 kroků"],
    ru: ["1 шаг", "2 шага", "5 шагов"],
    uk: ["1 крок", "2 кроки", "5 кроків"],
    fi: ["1 vaihe", "2 vaihetta", "5 vaihetta"],
    ja: ["1ステップ", "2ステップ", "5ステップ"],
  };
  for (const language of INTERFACE_LANGUAGE_CODES) {
    await instance.changeLanguage(language);
    if (examples[language]) expect([1,2,5].map(steps), language).toEqual(examples[language]);
    for (const count of [0,1,2,5,11,21,22]) {
      const label = steps(count);
      expect(label, language).toContain(String(count));
      expect(label, language).not.toContain("{{");
      if (language !== "en") expect(label, language).not.toMatch(/ steps?$/);
    }
    if (language === "ru") expect([11,21,22].map(steps)).toEqual(["11 шагов","21 шаг","22 шага"]);
    if (language === "ro") expect([2,21].map(steps)).toEqual(["2 pași","21 de pași"]);
  }
});
