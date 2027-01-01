import type { InterfaceLanguage } from "@contracts/interface-language";

const copy: Record<InterfaceLanguage, [string, string, string, string]> = {
  en: [
    "Sample language",
    "Standard voices",
    "Generate speech",
    "Voice costs depend on text length and round up to whole credits, with a minimum of 1. Transcription counts each started minute.",
  ],
  it: [
    "Lingua del campione",
    "Voci standard",
    "Genera voce",
    "Il costo della voce dipende dalla lunghezza del testo e si arrotonda per eccesso, con un minimo di 1 credito. La trascrizione si paga per ogni minuto iniziato.",
  ],
  es: [
    "Idioma de la muestra",
    "Voces estándar",
    "Generar voz",
    "El coste de la voz depende de la longitud del texto y se redondea hacia arriba, con un mínimo de 1 crédito. La transcripción se cobra por cada minuto iniciado.",
  ],
  fr: [
    "Langue de l’extrait",
    "Voix standard",
    "Générer la voix",
    "Le coût de la voix dépend de la longueur du texte et s’arrondit au crédit supérieur, avec un minimum de 1 crédit. Chaque minute de transcription entamée est facturée.",
  ],
  de: [
    "Sprache der Hörprobe",
    "Standardstimmen",
    "Sprache erzeugen",
    "Die Kosten der Sprachausgabe richten sich nach der Textlänge und werden auf ganze Credits aufgerundet, mindestens 1 Credit. Bei der Transkription zählt jede angefangene Minute.",
  ],
  pt: [
    "Idioma da amostra",
    "Vozes padrão",
    "Gerar voz",
    "O custo da voz depende do tamanho do texto e é arredondado para cima, com um mínimo de 1 crédito. A transcrição é cobrada por minuto iniciado.",
  ],
  nl: [
    "Taal van het voorbeeld",
    "Standaardstemmen",
    "Spraak genereren",
    "De spraakkosten hangen af van de tekstlengte en worden naar boven afgerond op hele credits, met een minimum van 1. Voor transcriptie telt elke begonnen minuut.",
  ],
  pl: [
    "Język próbki",
    "Głosy standardowe",
    "Generuj mowę",
    "Koszt głosu zależy od długości tekstu i jest zaokrąglany w górę do pełnych kredytów, co najmniej 1. Transkrypcja jest rozliczana za każdą rozpoczętą minutę.",
  ],
  ro: [
    "Limba mostrei",
    "Voci standard",
    "Generează voce",
    "Costul vocii depinde de lungimea textului și se rotunjește în sus la credite întregi, cu un minim de 1 credit. Transcrierea se taxează pentru fiecare minut început.",
  ],
  tr: [
    "Örnek dili",
    "Standart sesler",
    "Konuşma oluştur",
    "Seslendirme ücreti metnin uzunluğuna bağlıdır ve en az 1 kredi olacak şekilde tam krediye yuvarlanır. Yazıya dökmede başlanan her dakika ücretlendirilir.",
  ],
  uk: [
    "Мова зразка",
    "Стандартні голоси",
    "Створити озвучення",
    "Вартість озвучення залежить від довжини тексту й округлюється вгору до цілих кредитів, щонайменше 1. За транскрипцію враховується кожна розпочата хвилина.",
  ],
  ru: [
    "Язык примера",
    "Стандартные голоса",
    "Создать озвучку",
    "Стоимость озвучки зависит от длины текста и округляется вверх до целых кредитов, минимум 1. При расшифровке учитывается каждая начатая минута.",
  ],
  ar: [
    "لغة العينة",
    "الأصوات القياسية",
    "إنشاء تعليق صوتي",
    "تعتمد تكلفة الصوت على طول النص وتُقرّب إلى أعلى عدد صحيح من الأرصدة، بحد أدنى رصيد واحد. تُحتسب كل دقيقة تبدأ في التفريغ النصي.",
  ],
  hi: [
    "नमूने की भाषा",
    "मानक आवाज़ें",
    "आवाज़ बनाएँ",
    "आवाज़ की लागत टेक्स्ट की लंबाई पर निर्भर करती है और अगले पूरे क्रेडिट तक बढ़ाकर गिनी जाती है। न्यूनतम लागत 1 क्रेडिट है। ट्रांसक्रिप्शन में हर शुरू हुआ मिनट गिना जाता है।",
  ],
  ja: [
    "サンプルの言語",
    "標準音声",
    "音声を生成",
    "音声の料金はテキストの長さに応じて計算し、1クレジット単位で切り上げます。最低料金は1クレジットです。文字起こしは1分未満の端数を切り上げます。",
  ],
  ko: [
    "샘플 언어",
    "기본 음성",
    "음성 생성",
    "음성 요금은 텍스트 길이에 따라 계산한 뒤 정수 크레딧으로 올림하며 최소 1크레딧입니다. 받아쓰기 시간은 분 단위로 올림합니다.",
  ],
  zh: [
    "样本语言",
    "标准声音",
    "生成语音",
    "语音费用按文本长度计算，向上取整，至少收取 1 积分。转写按分钟计费，不足一分钟按一分钟计算。",
  ],
  vi: [
    "Ngôn ngữ mẫu",
    "Giọng tiêu chuẩn",
    "Tạo giọng nói",
    "Chi phí giọng nói tùy vào độ dài văn bản và được làm tròn lên số tín dụng nguyên, tối thiểu là 1. Phí phiên âm tính theo mỗi phút đã bắt đầu.",
  ],
  da: [
    "Sprog i lydprøven",
    "Standardstemmer",
    "Generér tale",
    "Prisen for tale afhænger af tekstlængden og rundes op til hele kreditter, mindst 1. Transskription afregnes pr. påbegyndt minut.",
  ],
  sv: [
    "Språk i ljudprovet",
    "Standardröster",
    "Skapa tal",
    "Kostnaden för tal beror på textlängden och avrundas uppåt till hela krediter, minst 1. Transkribering debiteras per påbörjad minut.",
  ],
  no: [
    "Språk i lydprøven",
    "Standardstemmer",
    "Generer tale",
    "Kostnaden for tale avhenger av tekstlengden og rundes opp til hele kreditter, minst 1. Transkripsjon belastes per påbegynt minutt.",
  ],
  fi: [
    "Näytteen kieli",
    "Vakioäänet",
    "Luo puhe",
    "Puheen hinta määräytyy tekstin pituuden mukaan ja pyöristetään ylöspäin täysiin krediitteihin, vähintään yhteen. Litteroinnista laskutetaan jokainen alkava minuutti.",
  ],
  cs: [
    "Jazyk ukázky",
    "Standardní hlasy",
    "Vytvořit řeč",
    "Cena hlasu závisí na délce textu a zaokrouhluje se nahoru na celé kredity, nejméně 1. U přepisu se účtuje každá započatá minuta.",
  ],
  hu: [
    "A minta nyelve",
    "Alapértelmezett hangok",
    "Beszéd létrehozása",
    "A beszéd díja a szöveg hosszától függ, és egész kreditre kerekítjük felfelé. A minimum 1 kredit. Az átírásnál minden megkezdett perc számít.",
  ],
  el: [
    "Γλώσσα δείγματος",
    "Τυπικές φωνές",
    "Δημιουργία ομιλίας",
    "Το κόστος της φωνής εξαρτάται από το μήκος του κειμένου και στρογγυλοποιείται προς τα πάνω σε ακέραιες μονάδες, με ελάχιστο τη 1 μονάδα. Η μεταγραφή χρεώνεται ανά λεπτό που ξεκινά.",
  ],
  he: [
    "שפת הדוגמה",
    "קולות רגילים",
    "יצירת דיבור",
    "עלות הקול תלויה באורך הטקסט ומעוגלת כלפי מעלה לקרדיטים שלמים, לפחות קרדיט אחד. התמלול מחויב על כל דקה שהתחילה.",
  ],
  id: [
    "Bahasa sampel",
    "Suara standar",
    "Buat suara",
    "Biaya suara tergantung panjang teks dan dibulatkan ke atas ke kredit penuh, minimal 1 kredit. Setiap menit transkripsi yang dimulai akan dihitung.",
  ],
  th: [
    "ภาษาของตัวอย่าง",
    "เสียงมาตรฐาน",
    "สร้างเสียงพูด",
    "ค่าเสียงขึ้นอยู่กับความยาวของข้อความและปัดขึ้นเป็นเครดิตเต็ม โดยคิดขั้นต่ำ 1 เครดิต การถอดเสียงคิดทุกนาทีที่เริ่มใช้งาน",
  ],
};

export const voicePriceUi = Object.fromEntries(
  Object.entries(copy).map(([code, labels]) => [
    code,
    Object.fromEntries(copy.en.map((key, index) => [key, labels[index]])),
  ])
);

// Only integer quotes can be approved. Some locales need additional forms.
type Units = {
  other: string;
  one?: string;
  few?: string;
  many?: string;
  two?: string;
  zero?: string;
};
const credits: Record<InterfaceLanguage, Units> = {
  en: { one: "credit", other: "credits" },
  it: { one: "credito", other: "crediti" },
  es: { one: "crédito", other: "créditos" },
  fr: { one: "crédit", other: "crédits" },
  de: { one: "Credit", other: "Credits" },
  pt: { one: "crédito", other: "créditos" },
  nl: { one: "credit", other: "credits" },
  pl: { one: "kredyt", few: "kredyty", other: "kredytów" },
  ro: { one: "credit", few: "credite", other: "de credite" },
  tr: { other: "kredi" },
  uk: { one: "кредит", few: "кредити", other: "кредитів" },
  ru: { one: "кредит", few: "кредита", other: "кредитов" },
  ar: {
    one: "رصيد",
    two: "رصيدان",
    few: "أرصدة",
    many: "رصيدًا",
    other: "رصيد",
  },
  hi: { other: "क्रेडिट" },
  ja: { other: "クレジット" },
  ko: { other: "크레딧" },
  zh: { other: "积分" },
  vi: { other: "tín dụng" },
  da: { one: "kredit", other: "kreditter" },
  sv: { one: "kredit", other: "krediter" },
  no: { one: "kreditt", other: "kreditter" },
  fi: { one: "krediitti", other: "krediittiä" },
  cs: { one: "kredit", few: "kredity", other: "kreditů" },
  hu: { other: "kredit" },
  el: { one: "μονάδα", other: "μονάδες" },
  he: { one: "קרדיט", other: "קרדיטים" },
  id: { other: "kredit" },
  th: { other: "เครดิต" },
};

export function speechCreditsText(amount: number, locale: string) {
  const language = locale.split("-")[0] as InterfaceLanguage;
  const code = Object.hasOwn(credits, language) ? language : "en";
  const units = credits[code];
  const unit = units[new Intl.PluralRules(code).select(amount)] ?? units.other;
  return (
    new Intl.NumberFormat(code).format(amount) +
    (code === "ja" || code === "ko" ? "" : " ") +
    unit
  );
}
