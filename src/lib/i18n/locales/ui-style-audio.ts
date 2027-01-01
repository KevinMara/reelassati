import type { InterfaceLanguage } from "@contracts/interface-language";

export const STYLE_AUDIO_NOTE = "Kept the protected audio unchanged.";
export const STYLE_AUDIO_PURPOSE = "Preserve the requested sound.";

const rows: Record<InterfaceLanguage, [string, string]> = {
  en: [STYLE_AUDIO_NOTE, STYLE_AUDIO_PURPOSE],
  it: ["L’audio protetto è rimasto invariato.", "Mantieni l’audio come richiesto."],
  es: ["El audio protegido se mantuvo sin cambios.", "Conservar el audio según lo solicitado."],
  fr: ["L’audio protégé est resté inchangé.", "Conserver le son comme demandé."],
  de: ["Das geschützte Audio blieb unverändert.", "Den Ton wie gewünscht beibehalten."],
  pt: ["O áudio protegido permaneceu inalterado.", "Manter o som conforme solicitado."],
  nl: ["De beschermde audio bleef ongewijzigd.", "Het geluid behouden zoals gevraagd."],
  pl: ["Chroniony dźwięk pozostał bez zmian.", "Zachowaj dźwięk zgodnie z prośbą."],
  ro: ["Sunetul protejat a rămas neschimbat.", "Păstrează sunetul conform cerinței."],
  tr: ["Korunan ses değişmedi.", "Sesi istendiği gibi koru."],
  uk: ["Захищене аудіо залишилося без змін.", "Зберегти звук відповідно до запиту."],
  ru: ["Защищённое аудио осталось без изменений.", "Сохранить звук согласно запросу."],
  ar: ["بقي الصوت المحمي دون تغيير.", "الاحتفاظ بالصوت كما طُلب."],
  hi: ["सुरक्षित ऑडियो में कोई बदलाव नहीं किया गया।", "अनुरोध के अनुसार आवाज़ बनाए रखें।"],
  ja: ["保護された音声は変更していません。", "ご指定のとおり音声を維持する。"],
  ko: ["보호된 오디오는 그대로 유지했습니다.", "요청대로 소리를 유지합니다."],
  zh: ["受保护的音频保持不变。", "按要求保留声音。"],
  vi: ["Âm thanh được bảo vệ vẫn giữ nguyên.", "Giữ âm thanh theo yêu cầu."],
  da: ["Den beskyttede lyd forblev uændret.", "Bevar lyden som ønsket."],
  sv: ["Det skyddade ljudet förblev oförändrat.", "Behåll ljudet enligt önskemål."],
  no: ["Den beskyttede lyden ble ikke endret.", "Behold lyden som ønsket."],
  fi: ["Suojattu ääni säilyi ennallaan.", "Säilytä ääni pyydetyllä tavalla."],
  cs: ["Chráněný zvuk zůstal beze změny.", "Zachovat zvuk podle požadavku."],
  hu: ["A védett hang változatlan maradt.", "A hang megőrzése a kérésnek megfelelően."],
  el: ["Ο προστατευμένος ήχος παρέμεινε αμετάβλητος.", "Διατήρηση του ήχου όπως ζητήθηκε."],
  he: ["השמע המוגן נשאר ללא שינוי.", "שמירה על הצליל כפי שהתבקש."],
  id: ["Audio yang dilindungi tidak berubah.", "Pertahankan suara sesuai permintaan."],
  th: ["เสียงที่ป้องกันไว้ยังคงเดิม", "เก็บเสียงไว้ตามคำขอ"],
};

export const styleAudioUi = Object.fromEntries(
  Object.entries(rows).map(([code, labels]) => [
    code, { [STYLE_AUDIO_NOTE]: labels[0], [STYLE_AUDIO_PURPOSE]: labels[1] },
  ])
);
