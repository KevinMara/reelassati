import type { TFunction } from "i18next";
import type { InterfaceLanguage } from "@contracts/interface-language";

export function editorClipCount(ui: TFunction<"ui">, count: number) {
  return ui("{{count}} clips", { count, defaultValue_one: "{{count}} clip" });
}

const labels: Record<InterfaceLanguage, [string, string?, string?]> = {
  en: ["clips", "clip"],
  it: ["clip"],
  es: ["clips", "clip"],
  fr: ["clips", "clip"],
  de: ["Clips", "Clip"],
  pt: ["clipes", "clipe"],
  nl: ["clips", "clip"],
  pl: ["klipy", "klip", "klipów"],
  ro: ["clipuri", "clip"],
  tr: ["klip"],
  uk: ["кліпи", "кліп", "кліпів"],
  ru: ["клипа", "клип", "клипов"],
  ar: ["المقاطع ({{count}})"],
  hi: ["क्लिप"],
  ja: ["{{count}}クリップ"],
  ko: ["클립 {{count}}개"],
  zh: ["{{count}} 个片段"],
  vi: ["đoạn phim"],
  da: ["klip"],
  sv: ["klipp"],
  no: ["klipp"],
  fi: ["leikettä", "leike"],
  cs: ["klipy", "klip"],
  hu: ["klip"],
  el: ["κλιπ"],
  he: ["קטעים ({{count}})"],
  id: ["klip"],
  th: ["คลิป"],
};

export function editorClipLabels(
  language: InterfaceLanguage
): Record<string, string> {
  const key = "{{count}} clips";
  const [plural, one, many] = labels[language];
  return {
    [key]: plural.includes("{{count}}") ? plural : "{{count}} " + plural,
    ...(one && { [key + "_one"]: "{{count}} " + one }),
    ...(many && { [key + "_many"]: "{{count}} " + many }),
    ...(language === "cs" && { [key + "_other"]: "{{count}} klipů" }),
    ...(language === "ro" && { [key + "_other"]: "{{count}} de clipuri" }),
  };
}
