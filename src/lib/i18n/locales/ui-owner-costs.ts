import type { InterfaceLanguage } from "@contracts/interface-language";

const rows: Record<InterfaceLanguage, [string, string, string]> = {
  en: [
    "Download AI costs · 7 days",
    "Your account only. Up to 2,000 recent calls. Missing costs are unknown.",
    "Operations could not load.",
  ],
  it: [
    "Scarica i costi IA · 7 giorni",
    "Solo per il tuo account. Fino a 2.000 chiamate recenti. I costi mancanti restano sconosciuti.",
    "Impossibile caricare le operazioni.",
  ],
  es: [
    "Descargar costes de IA · 7 días",
    "Solo tu cuenta. Hasta 2.000 llamadas recientes. Los costes que faltan se desconocen.",
    "No se pudieron cargar las operaciones.",
  ],
  fr: [
    "Télécharger les coûts IA · 7 jours",
    "Votre compte uniquement. Jusqu’à 2 000 appels récents. Les coûts manquants restent inconnus.",
    "Impossible de charger les opérations.",
  ],
  de: [
    "KI-Kosten herunterladen · 7 Tage",
    "Nur dein Konto. Bis zu 2.000 aktuelle Aufrufe. Fehlende Kosten sind unbekannt.",
    "Vorgänge konnten nicht geladen werden.",
  ],
  pt: [
    "Baixar custos de IA · 7 dias",
    "Apenas sua conta. Até 2.000 chamadas recentes. Os custos ausentes são desconhecidos.",
    "Não foi possível carregar as operações.",
  ],
  nl: [
    "AI-kosten downloaden · 7 dagen",
    "Alleen jouw account. Maximaal 2.000 recente aanroepen. Ontbrekende kosten zijn onbekend.",
    "De bewerkingen konden niet worden geladen.",
  ],
  pl: [
    "Pobierz koszty AI · 7 dni",
    "Tylko Twoje konto. Do 2000 ostatnich wywołań. Brakujące koszty pozostają nieznane.",
    "Nie udało się wczytać operacji.",
  ],
  ro: [
    "Descarcă costurile AI · 7 zile",
    "Doar contul tău. Până la 2.000 de apeluri recente. Costurile lipsă rămân necunoscute.",
    "Operațiunile nu au putut fi încărcate.",
  ],
  tr: [
    "Yapay zekâ maliyetlerini indir · 7 gün",
    "Yalnızca hesabınız. En son 2.000 çağrıya kadar. Eksik maliyetler bilinmiyor.",
    "İşlemler yüklenemedi.",
  ],
  uk: [
    "Завантажити витрати на ШІ · 7 днів",
    "Лише ваш обліковий запис. До 2 000 останніх запитів. Відсутні дані про витрати залишаються невідомими.",
    "Не вдалося завантажити операції.",
  ],
  ru: [
    "Скачать расходы на ИИ · 7 дней",
    "Только ваш аккаунт. До 2 000 последних запросов. Пропущенные суммы неизвестны.",
    "Не удалось загрузить операции.",
  ],
  ar: [
    "تنزيل تكاليف الذكاء الاصطناعي · ٧ أيام",
    "لحسابك فقط. حتى ٢٠٠٠ طلب حديث. التكاليف المفقودة غير معروفة.",
    "تعذر تحميل العمليات.",
  ],
  hi: [
    "AI लागत डाउनलोड करें · 7 दिन",
    "सिर्फ़ आपका खाता। हाल की अधिकतम 2,000 कॉल। जिनकी लागत दर्ज नहीं है, वह अज्ञात है।",
    "कार्रवाइयाँ लोड नहीं हो सकीं।",
  ],
  ja: [
    "AI 費用をダウンロード · 7 日間",
    "ご自身のアカウントの直近最大 2,000 件の呼び出しが対象です。記録のない費用は不明です。",
    "操作情報を読み込めませんでした。",
  ],
  ko: [
    "AI 비용 다운로드 · 7일",
    "내 계정의 최근 호출 최대 2,000건만 포함합니다. 누락된 비용은 알 수 없습니다.",
    "작업 정보를 불러오지 못했습니다.",
  ],
  zh: [
    "下载 AI 费用 · 7 天",
    "仅包含此账户最近的最多 2,000 次调用。缺失的费用视为未知。",
    "无法加载操作信息。",
  ],
  vi: [
    "Tải chi phí AI · 7 ngày",
    "Chỉ tài khoản của bạn. Tối đa 2.000 lượt gọi gần nhất. Chi phí bị thiếu được xem là chưa xác định.",
    "Không thể tải thông tin hoạt động.",
  ],
  da: [
    "Download AI-omkostninger · 7 dage",
    "Kun din konto. Op til 2.000 seneste kald. Manglende omkostninger er ukendte.",
    "Handlingerne kunne ikke indlæses.",
  ],
  sv: [
    "Hämta AI-kostnader · 7 dagar",
    "Endast ditt konto. Upp till 2 000 senaste anrop. Saknade kostnader är okända.",
    "Det gick inte att läsa in åtgärderna.",
  ],
  no: [
    "Last ned KI-kostnader · 7 dager",
    "Bare kontoen din. Opptil 2 000 nylige kall. Manglende kostnader er ukjente.",
    "Kunne ikke laste inn handlingene.",
  ],
  fi: [
    "Lataa tekoälykulut · 7 päivää",
    "Vain oma tilisi. Enintään 2 000 uusinta kutsua. Puuttuvat kustannukset ovat tuntemattomia.",
    "Toimintoja ei voitu ladata.",
  ],
  cs: [
    "Stáhnout náklady na AI · 7 dní",
    "Pouze váš účet. Až 2 000 posledních volání. Chybějící náklady nejsou známy.",
    "Operace se nepodařilo načíst.",
  ],
  hu: [
    "MI-költségek letöltése · 7 nap",
    "Csak a saját fiókod. Legfeljebb 2 000 legutóbbi hívás. A hiányzó költségek ismeretlenek.",
    "A műveleteket nem sikerült betölteni.",
  ],
  el: [
    "Λήψη κόστους AI · 7 ημέρες",
    "Μόνο ο λογαριασμός σας. Έως 2.000 πρόσφατες κλήσεις. Τα ελλιπή στοιχεία κόστους παραμένουν άγνωστα.",
    "Δεν ήταν δυνατή η φόρτωση των λειτουργιών.",
  ],
  he: [
    "הורדת עלויות AI · 7 ימים",
    "רק החשבון שלך. עד 2,000 הקריאות האחרונות. עלויות חסרות אינן ידועות.",
    "לא ניתן לטעון את הפעולות.",
  ],
  id: [
    "Unduh biaya AI · 7 hari",
    "Hanya akun Anda. Hingga 2.000 panggilan terbaru. Biaya yang tidak tercatat tidak diketahui.",
    "Operasi tidak dapat dimuat.",
  ],
  th: [
    "ดาวน์โหลดค่าใช้จ่าย AI · 7 วัน",
    "เฉพาะบัญชีของคุณ สูงสุด 2,000 คำขอล่าสุด ค่าใช้จ่ายที่ไม่ได้บันทึกถือว่าไม่ทราบ",
    "โหลดข้อมูลการดำเนินการไม่ได้",
  ],
};

export const ownerCostsUi = Object.fromEntries(
  Object.entries(rows).map(([code, labels]) => [
    code,
    {
      [rows.en[0]]: labels[0],
      [rows.en[1]]: labels[1],
      [rows.en[2]]: labels[2],
    },
  ])
);
