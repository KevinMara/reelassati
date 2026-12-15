import type { TFunction } from "i18next";

/** English uses literal keys. The other catalogs select their own cardinal
 * forms through i18next, including 21 in Russian and 2 versus 5 in Polish. */
export function editorStepCount(ui: TFunction<"ui">, count: number) {
  return ui("{{count}} steps", { count, defaultValue_one: "{{count}} step" });
}

const singular: Record<string, string> = {
  en: "step", it: "passaggio", es: "paso", fr: "étape", de: "Schritt",
  pt: "passo", nl: "stap", pl: "krok", ro: "pas", uk: "крок", ru: "шаг",
  fi: "vaihe", cs: "krok", el: "βήμα",
};
const many: Record<string, string> = {
  pl: "kroków", uk: "кроків", ru: "шагов",
};
// A label with the total avoids repeating the numeral in dual constructions.
const fixed: Record<string, string> = {
  ar: "الخطوات ({{count}})", he: "שלבים ({{count}})",
  ja: "{{count}}ステップ", ko: "{{count}}단계", zh: "{{count}} 个步骤",
};

// Languages with invariant counted nouns keep the existing receipt wording.
export function editorStepLabels(language: string, plural: string): Record<string, string> {
  const key = "{{count}} steps";
  if (fixed[language]) return { [key]: fixed[language] };
  return {
    [key]: "{{count}} " + (language === "ru" ? "шага" : plural),
    ...(singular[language] && { [key + "_one"]: "{{count}} " + singular[language] }),
    ...(many[language] && { [key + "_many"]: "{{count}} " + many[language] }),
    ...(language === "cs" && { [key + "_other"]: "{{count}} kroků" }),
    ...(language === "ro" && { [key + "_other"]: "{{count}} de pași" }),
  };
}
