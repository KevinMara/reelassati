import type { InterfaceLanguage } from "@contracts/interface-language";

const rows: Record<InterfaceLanguage, string> = {
  en: "Hold until the number appears · {{time}}",
  it: "Estendi fino alla comparsa del numero · {{time}}",
  es: "Prolongar hasta que aparezca el número · {{time}}",
  fr: "Prolonger jusqu’à l’apparition du nombre · {{time}}",
  de: "Bis zum Erscheinen der Zahl verlängern · {{time}}",
  pt: "Estender até o número aparecer · {{time}}",
  nl: "Verleng tot het getal verschijnt · {{time}}",
  pl: "Wydłuż do pojawienia się liczby · {{time}}",
  ro: "Prelungește până apare numărul · {{time}}",
  tr: "Sayı görünene kadar uzat · {{time}}",
  uk: "Подовжити до появи числа · {{time}}",
  ru: "Продлить до появления числа · {{time}}",
  ar: "تمديد العرض حتى يظهر الرقم · {{time}}",
  hi: "संख्या दिखने तक कैप्शन बनाए रखें · {{time}}",
  ja: "数字が映るまで字幕を延長 · {{time}}",
  ko: "숫자가 보일 때까지 자막 연장 · {{time}}",
  zh: "延长字幕至数字出现时 · {{time}}",
  vi: "Kéo dài đến khi số xuất hiện · {{time}}",
  da: "Forlæng, indtil tallet vises · {{time}}",
  sv: "Förläng tills talet visas · {{time}}",
  no: "Forleng til tallet vises · {{time}}",
  fi: "Pidennä, kunnes luku näkyy · {{time}}",
  cs: "Prodloužit, dokud se neobjeví číslo · {{time}}",
  hu: "Meghosszabbítás a szám megjelenéséig · {{time}}",
  el: "Παράταση μέχρι να εμφανιστεί ο αριθμός · {{time}}",
  he: "הארכת התצוגה עד להופעת המספר · {{time}}",
  id: "Perpanjang hingga angka muncul · {{time}}",
  th: "ยืดเวลาคำบรรยายจนกว่าตัวเลขจะปรากฏ · {{time}}",
};

export const numberHoldUi = Object.fromEntries(
  Object.entries(rows).map(([code, label]) => [code, { [rows.en]: label }])
);
