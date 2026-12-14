import type { InterfaceLanguage } from "@contracts/interface-language";

// Keep the evidence IDs in English. "Call to action" already shares the
// interface translation used by the script editor and story controls.
const keys = [
  "Hook structure",
  "Story beats",
  "Sentence pacing",
  "Proof and payoff",
  "Valid source intervals · {{intervals}}. Exact settings are unknown.",
] as const;

type TranslationRow<T extends readonly unknown[]> = { [K in keyof T]: string };
const rows = {
  it: ["Struttura dell’apertura", "Passaggi chiave della storia", "Ritmo delle frasi", "Prova e risultato",
    "Intervalli validi del video · {{intervals}}. Le impostazioni esatte non sono note."],
  es: ["Estructura del gancho", "Momentos clave de la historia", "Ritmo de las frases", "Prueba y resultado",
    "Intervalos válidos del vídeo · {{intervals}}. Se desconocen los ajustes exactos."],
  fr: ["Structure de l’accroche", "Temps forts du récit", "Rythme des phrases", "Preuve et résultat",
    "Intervalles valides de la vidéo · {{intervals}}. Les réglages exacts sont inconnus."],
  de: ["Aufbau des Einstiegs", "Schlüsselmomente der Geschichte", "Satzrhythmus", "Beleg und Ergebnis",
    "Gültige Abschnitte im Original · {{intervals}}. Die genauen Einstellungen sind unbekannt."],
  pt: ["Estrutura da abertura", "Momentos-chave da história", "Ritmo das frases", "Prova e resultado",
    "Intervalos válidos do vídeo · {{intervals}}. As definições exatas são desconhecidas."],
  nl: ["Opbouw van de opening", "Kernmomenten van het verhaal", "Zinsritme", "Bewijs en resultaat",
    "Geldige fragmenten in de bronvideo · {{intervals}}. De exacte instellingen zijn onbekend."],
  pl: ["Budowa otwarcia", "Kluczowe momenty historii", "Rytm zdań", "Dowód i efekt",
    "Prawidłowe fragmenty nagrania · {{intervals}}. Dokładne ustawienia są nieznane."],
  ro: ["Structura introducerii", "Momentele-cheie ale poveștii", "Ritmul frazelor", "Dovadă și rezultat",
    "Intervale valide din videoclip · {{intervals}}. Setările exacte nu sunt cunoscute."],
  tr: ["Açılışın yapısı", "Hikâyenin kilit anları", "Cümle ritmi", "Kanıt ve sonuç",
    "Kaynak videodaki geçerli aralıklar · {{intervals}}. Kesin ayarlar bilinmiyor."],
  uk: ["Структура вступу", "Ключові моменти історії", "Ритм речень", "Доказ і результат",
    "Коректні фрагменти оригіналу · {{intervals}}. Точні налаштування невідомі."],
  ru: ["Структура вступления", "Ключевые моменты истории", "Ритм предложений", "Доказательство и результат",
    "Допустимые фрагменты исходного видео · {{intervals}}. Точные настройки неизвестны."],
  ar: ["بنية الافتتاحية الجاذبة", "اللحظات الرئيسية في القصة", "إيقاع الجمل", "الدليل والنتيجة",
    "المقاطع الصالحة من الفيديو الأصلي · {{intervals}}. الإعدادات الدقيقة غير معروفة."],
  hi: ["शुरुआती आकर्षण की बनावट", "कहानी के अहम मोड़", "वाक्यों की लय", "प्रमाण और नतीजा",
    "मूल वीडियो के मान्य हिस्से · {{intervals}}। सटीक सेटिंग्स ज्ञात नहीं हैं।"],
  ja: ["冒頭のつかみの構成", "物語の要所", "文章のテンポ", "根拠と結末",
    "元動画の有効な区間数 · {{intervals}}。正確な設定は不明です。"],
  ko: ["도입부 구성", "이야기의 주요 장면", "문장의 리듬", "근거와 결말",
    "원본 영상의 유효 구간 수 · {{intervals}}. 정확한 설정은 알 수 없습니다."],
  zh: ["开场吸引观众的方式", "故事关键节点", "语句节奏", "论据与结论",
    "原视频有效片段数 · {{intervals}}。具体设置未知。"],
  vi: ["Cấu trúc câu mở đầu", "Các diễn biến chính", "Nhịp câu", "Bằng chứng và kết quả",
    "Đoạn hợp lệ trong video gốc · {{intervals}}. Chưa rõ thông số cài đặt chính xác."],
  da: ["Åbningens opbygning", "Historiens nøglepunkter", "Sætningsrytme", "Belæg og resultat",
    "Gyldige afsnit i originalvideoen · {{intervals}}. De præcise indstillinger er ukendte."],
  sv: ["Inledningens upplägg", "Berättelsens nyckelmoment", "Meningsrytm", "Belägg och resultat",
    "Giltiga avsnitt i originalvideon · {{intervals}}. De exakta inställningarna är okända."],
  no: ["Oppbygning av åpningen", "Nøkkelpunkter i historien", "Setningsrytme", "Bevis og resultat",
    "Gyldige sekvenser i originalvideoen · {{intervals}}. De nøyaktige innstillingene er ukjente."],
  fi: ["Aloituskoukun rakenne", "Tarinan avainkohdat", "Lauseiden rytmi", "Näyttö ja lopputulos",
    "Lähdevideon kelvolliset jaksot · {{intervals}}. Tarkat asetukset eivät ole tiedossa."],
  cs: ["Stavba úvodu", "Klíčové okamžiky příběhu", "Rytmus vět", "Důkaz a výsledek",
    "Platné úseky původního videa · {{intervals}}. Přesná nastavení nejsou známa."],
  hu: ["A figyelemfelkeltő nyitás felépítése", "A történet kulcsmomentumai", "A mondatok ritmusa", "Bizonyíték és eredmény",
    "A forrásvideó érvényes szakaszai · {{intervals}}. A pontos beállítások nem ismertek."],
  el: ["Δομή της εισαγωγής", "Βασικές στιγμές της ιστορίας", "Ρυθμός των προτάσεων", "Απόδειξη και αποτέλεσμα",
    "Έγκυρα αποσπάσματα του αρχικού βίντεο · {{intervals}}. Οι ακριβείς ρυθμίσεις είναι άγνωστες."],
  he: ["מבנה הפתיח", "רגעי מפתח בסיפור", "קצב המשפטים", "הוכחה ותוצאה",
    "קטעים תקינים בסרטון המקורי · {{intervals}}. ההגדרות המדויקות אינן ידועות."],
  id: ["Struktur pembuka", "Momen penting dalam cerita", "Irama kalimat", "Bukti dan hasil",
    "Segmen valid dalam video sumber · {{intervals}}. Pengaturan persisnya tidak diketahui."],
  th: ["โครงสร้างช่วงเปิดเรื่อง", "จังหวะสำคัญของเรื่อง", "จังหวะของประโยค", "หลักฐานและผลลัพธ์",
    "ช่วงที่ใช้ได้ในวิดีโอต้นฉบับ · {{intervals}} ไม่ทราบการตั้งค่าที่แน่นอน"],
} satisfies Record<Exclude<InterfaceLanguage, "en">, TranslationRow<typeof keys>>;

export const referenceAspectUi = Object.fromEntries(
  Object.entries(rows).map(([locale, values]) => [
    locale,
    Object.fromEntries(keys.map((key, index) => [key, values[index]])),
  ])
);
