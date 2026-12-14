import type { InterfaceLanguage } from "@contracts/interface-language";

const rows: Record<InterfaceLanguage, [string, string, string]> = {
  en: [
    "Only color will change from {{start}} to {{end}} s. Timing, sound and captions will stay as they are.",
    "Cannot isolate this color grade. Choose one exact range of unlocked footage.",
    "The plan changed more than the requested color range. Your original edit is intact.",
  ],
  it: [
    "Da {{start}} a {{end}} s cambierà solo il colore. Tempi, audio e sottotitoli resteranno invariati.",
    "Non è possibile applicare questa correzione colore separatamente. Seleziona un unico intervallo preciso in una parte del video non bloccata.",
    "Il piano è andato oltre la correzione colore richiesta per questo intervallo. Il montaggio originale è intatto.",
  ],
  es: [
    "De {{start}} a {{end}} s solo cambiará el color. Los tiempos, el sonido y los subtítulos se mantendrán igual.",
    "No se puede aislar esta corrección de color. Selecciona un único intervalo preciso de vídeo desbloqueado.",
    "El plan incluía cambios que excedían la corrección de color solicitada para ese intervalo. Tu montaje original sigue intacto.",
  ],
  fr: [
    "De {{start}} à {{end}} s, seule la couleur changera. Le minutage, le son et les sous-titres resteront inchangés.",
    "Impossible d’isoler cet étalonnage. Sélectionnez une seule plage précise de vidéo non verrouillée.",
    "Le plan a dépassé la correction colorimétrique demandée pour cette plage. Votre montage d’origine est intact.",
  ],
  de: [
    "Von {{start}} bis {{end}} s ändert sich nur die Farbe. Timing, Ton und Untertitel bleiben unverändert.",
    "Diese Farbkorrektur lässt sich nicht isolieren. Wähle genau einen klar abgegrenzten, nicht gesperrten Videoabschnitt aus.",
    "Der Plan ging über die gewünschte Farbkorrektur im gewählten Bereich hinaus. Dein ursprünglicher Schnitt ist unverändert.",
  ],
  pt: [
    "De {{start}} a {{end}} s, só a cor mudará. A sincronização, o áudio e as legendas permanecerão iguais.",
    "Não é possível isolar esta correção de cor. Selecione um único intervalo preciso de vídeo desbloqueado.",
    "O plano foi além da correção de cor solicitada para este intervalo. A edição original continua intacta.",
  ],
  nl: [
    "Van {{start}} tot {{end}} s verandert alleen de kleur. Timing, geluid en ondertitels blijven hetzelfde.",
    "Deze kleurcorrectie kan niet worden geïsoleerd. Kies één nauwkeurig afgebakend, niet-vergrendeld videofragment.",
    "Het plan ging verder dan de gevraagde kleurcorrectie voor dit fragment. Je oorspronkelijke montage is intact.",
  ],
  pl: [
    "Od {{start}} do {{end}} s zmieni się tylko kolor. Czas, dźwięk i napisy pozostaną bez zmian.",
    "Nie można wyodrębnić tej korekcji koloru. Zaznacz jeden dokładny zakres odblokowanego materiału.",
    "Plan wykraczał poza żądaną korekcję koloru w tym zakresie. Oryginalny montaż pozostał bez zmian.",
  ],
  ro: [
    "Între {{start}} și {{end}} s se va schimba doar culoarea. Sincronizarea, sunetul și subtitrările vor rămâne la fel.",
    "Această corecție de culoare nu poate fi izolată. Selectează un singur interval precis din materialul video deblocat.",
    "Planul a depășit corecția de culoare cerută pentru acest interval. Montajul original a rămas intact.",
  ],
  tr: [
    "{{start}} ile {{end}} sn arasında sadece renk değişecek. Zamanlama, ses ve altyazılar aynı kalacak.",
    "Bu renk düzenlemesi ayrı uygulanamıyor. Kilitli olmayan görüntüde sınırları net tek bir aralık seç.",
    "Plan, seçilen aralıkta istenen renk düzenlemesinin ötesine geçti. Orijinal kurgun değişmedi.",
  ],
  uk: [
    "Від {{start}} до {{end}} с зміниться лише колір. Час, звук і субтитри залишаться без змін.",
    "Не вдалося застосувати цю корекцію кольору окремо. Виберіть один точно визначений фрагмент незаблокованого відео.",
    "План вийшов за межі запитаної корекції кольору в цьому фрагменті. Початковий монтаж залишився без змін.",
  ],
  ru: [
    "С {{start}} до {{end}} с изменится только цвет. Время, звук и субтитры останутся без изменений.",
    "Не удалось применить эту цветокоррекцию отдельно. Выберите один точно заданный фрагмент незаблокированного видео.",
    "План вышел за пределы запрошенной цветокоррекции в этом фрагменте. Исходный монтаж остался без изменений.",
  ],
  ar: [
    "من الثانية {{start}} إلى الثانية {{end}} سيتغيّر اللون فقط. سيبقى التوقيت والصوت والترجمة كما هي.",
    "تعذّر تطبيق تصحيح الألوان هذا بشكل منفصل. حدّد نطاقًا زمنيًا واحدًا بدقة في جزء غير مقفل من الفيديو.",
    "تجاوزت الخطة تصحيح الألوان المطلوب لهذا النطاق. بقي المونتاج الأصلي كما هو.",
  ],
  hi: [
    "{{start}} से {{end}} सेकंड तक सिर्फ़ रंग बदलेगा। टाइमिंग, आवाज़ और कैप्शन वैसे ही रहेंगे।",
    "यह कलर ग्रेड अलग से लागू नहीं किया जा सकता। वीडियो के अनलॉक हिस्से में एक ही समय सीमा सटीक रूप से चुनें।",
    "प्लान में चुने हुए हिस्से के रंग के अलावा भी बदलाव हुए। आपका मूल एडिट सुरक्षित है।",
  ],
  ja: [
    "{{start}}秒から{{end}}秒までは色だけが変わります。タイミング、音声、字幕はそのままです。",
    "このカラー調整を個別に適用できません。ロックされていない映像の範囲を正確に1か所だけ選択してください。",
    "プランには指定範囲のカラー調整以外の変更が含まれていました。元の編集内容はそのままです。",
  ],
  ko: [
    "{{start}}초부터 {{end}}초까지 색상만 바뀝니다. 타이밍, 소리, 자막은 그대로 유지됩니다.",
    "이 색 보정을 따로 적용할 수 없습니다. 잠금이 해제된 영상에서 한 구간만 정확히 선택하세요.",
    "계획에 요청한 구간의 색 보정 외에 다른 변경 사항이 포함되어 있습니다. 원래 편집 내용은 그대로입니다.",
  ],
  zh: [
    "从第 {{start}} 秒到第 {{end}} 秒只会调整色彩。时间安排、声音和字幕保持不变。",
    "无法单独应用此调色。请在未锁定的素材中精确选择一个连续的时间段。",
    "计划中的修改超出了指定时段的调色要求。原始剪辑保持不变。",
  ],
  vi: [
    "Từ giây {{start}} đến giây {{end}}, chỉ màu sắc sẽ thay đổi. Thời gian, âm thanh và phụ đề vẫn giữ nguyên.",
    "Không thể áp dụng riêng phần chỉnh màu này. Hãy chọn chính xác một khoảng thời gian trong phần video không bị khóa.",
    "Kế hoạch có thay đổi ngoài phần chỉnh màu được yêu cầu cho đoạn này. Bản dựng gốc vẫn nguyên vẹn.",
  ],
  da: [
    "Fra {{start}} til {{end}} s ændres kun farven. Timing, lyd og undertekster forbliver uændrede.",
    "Denne farvejustering kan ikke anvendes separat. Vælg ét præcist tidsrum i den ulåste del af videoen.",
    "Planen ændrede mere end den ønskede farvejustering i tidsrummet. Din oprindelige redigering er intakt.",
  ],
  sv: [
    "Från {{start}} till {{end}} s ändras bara färgen. Tajming, ljud och undertexter förblir oförändrade.",
    "Det går inte att tillämpa färgjusteringen separat. Välj ett enda exakt tidsintervall i olåst videomaterial.",
    "Planen gick utöver den begärda färgjusteringen i intervallet. Din ursprungliga redigering är oförändrad.",
  ],
  no: [
    "Fra {{start}} til {{end}} s endres bare fargen. Tidsplassering, lyd og undertekster forblir uendret.",
    "Denne fargejusteringen kan ikke brukes separat. Velg ett nøyaktig tidsintervall i ulåst videomateriale.",
    "Planen gikk utover den ønskede fargejusteringen i tidsintervallet. Den opprinnelige redigeringen er uendret.",
  ],
  fi: [
    "Vain väri muuttuu välillä {{start}}–{{end}} s. Ajoitus, ääni ja tekstitykset säilyvät ennallaan.",
    "Tätä värimäärittelyä ei voi tehdä erikseen. Valitse yksi tarkka aikaväli videon lukitsemattomasta osasta.",
    "Suunnitelma sisälsi muitakin muutoksia kuin valitun aikavälin värimäärittelyn. Alkuperäinen leikkaus säilyi ennallaan.",
  ],
  cs: [
    "Od {{start}} do {{end}} s se změní jen barva. Časování, zvuk a titulky zůstanou beze změny.",
    "Tuto barevnou úpravu nelze použít samostatně. Vyber jeden přesně vymezený úsek odemčeného videa.",
    "Plán překročil rámec požadované barevné úpravy ve vybraném úseku. Původní střih zůstal beze změny.",
  ],
  hu: [
    "A {{start}} és {{end}} másodperc közötti szakaszon csak a szín változik. Az időzítés, a hang és a feliratok változatlanok maradnak.",
    "Ez a színkorrekció nem alkalmazható külön. Válassz ki egyetlen pontos időtartományt a videó nem zárolt részén.",
    "A terv a kiválasztott szakasz kért színkorrekcióján túl más módosításokat is tartalmazott. Az eredeti vágás változatlan maradt.",
  ],
  el: [
    "Από {{start}} έως {{end}} δευτ. θα αλλάξει μόνο το χρώμα. Ο χρονισμός, ο ήχος και οι υπότιτλοι θα μείνουν όπως είναι.",
    "Δεν είναι δυνατή η ξεχωριστή εφαρμογή αυτής της χρωματικής διόρθωσης. Επίλεξε ένα μόνο ακριβές διάστημα σε ξεκλείδωτο βίντεο.",
    "Το πλάνο ξεπέρασε τα όρια της χρωματικής διόρθωσης που ζήτησες για αυτό το διάστημα. Το αρχικό μοντάζ παρέμεινε ανέπαφο.",
  ],
  he: [
    "רק הצבע ישתנה משנייה {{start}} עד שנייה {{end}}. התזמון, הצליל והכתוביות יישארו כפי שהם.",
    "אי אפשר להחיל את תיקון הצבע הזה בנפרד. יש לבחור טווח זמן מדויק אחד בחלק לא נעול של הסרטון.",
    "התוכנית חרגה מתיקון הצבע המבוקש בטווח שנבחר. העריכה המקורית נשארה ללא שינוי.",
  ],
  id: [
    "Dari detik {{start}} hingga {{end}}, hanya warna yang berubah. Pengaturan waktu, suara, dan subtitel tetap sama.",
    "Koreksi warna ini tidak dapat diterapkan secara terpisah. Pilih satu rentang waktu yang tepat pada bagian video yang tidak terkunci.",
    "Rencana ini mengubah lebih dari sekadar warna pada rentang yang diminta. Hasil edit awal tetap utuh.",
  ],
  th: [
    "ตั้งแต่วินาทีที่ {{start}} ถึง {{end}} จะเปลี่ยนเฉพาะสีเท่านั้น จังหวะ เสียง และคำบรรยายจะคงเดิม",
    "ปรับสีส่วนนี้แยกต่างหากไม่ได้ เลือกช่วงเวลาเดียวให้ชัดเจนในส่วนของวิดีโอที่ไม่ได้ล็อก",
    "แผนมีการแก้ไขเกินกว่าการปรับสีในช่วงที่ขอ งานตัดต่อต้นฉบับยังคงเดิม",
  ],
};

export const colorRangeUi = Object.fromEntries(
  Object.entries(rows).map(([code, labels]) => [
    code,
    Object.fromEntries(rows.en.map((key, index) => [key, labels[index]])),
  ])
);
