import type { InterfaceLanguage } from "@contracts/interface-language";

const rows: Record<InterfaceLanguage, [string, string]> = {
  en: [
    "The saved clip and scene direction guide the next shot. Frame URLs apply only to new scenes.",
    "New scenes are temporarily unavailable. Choose Continue a clip to extend a saved video.",
  ],
  it: [
    "La clip salvata e le indicazioni di regia guidano la prossima ripresa. Gli URL dei fotogrammi valgono solo per le nuove scene.",
    "Le nuove scene sono temporaneamente non disponibili. Scegli «Continua una clip» per prolungare un video salvato.",
  ],
  es: [
    "El clip guardado y las indicaciones de la escena guían la siguiente toma. Las URL de fotogramas solo se usan en escenas nuevas.",
    "Por ahora no se pueden crear escenas nuevas. Elige continuar un clip para alargar un vídeo guardado.",
  ],
  fr: [
    "Le clip enregistré et les consignes de mise en scène guident le plan suivant. Les URL des images ne servent que pour les nouvelles scènes.",
    "La création de scènes est momentanément indisponible. Choisissez de continuer un clip pour prolonger une vidéo enregistrée.",
  ],
  de: [
    "Der gespeicherte Clip und die Regieanweisungen leiten die nächste Aufnahme. Bild-URLs gelten nur für neue Szenen.",
    "Neue Szenen sind vorübergehend nicht verfügbar. Wähle die Fortsetzung eines Clips, um ein gespeichertes Video zu verlängern.",
  ],
  pt: [
    "O clipe salvo e as instruções da cena orientam a próxima tomada. Os URLs de quadros só valem para novas cenas.",
    "Novas cenas estão temporariamente indisponíveis. Escolha continuar um clipe para estender um vídeo salvo.",
  ],
  nl: [
    "De opgeslagen clip en de regieaanwijzingen bepalen de volgende opname. Beeld-URL’s gelden alleen voor nieuwe scènes.",
    "Nieuwe scènes zijn tijdelijk niet beschikbaar. Kies ervoor een clip voort te zetten om een opgeslagen video te verlengen.",
  ],
  pl: [
    "Zapisany klip i wskazówki reżyserskie wyznaczają kolejne ujęcie. Adresy URL klatek dotyczą tylko nowych scen.",
    "Nowe sceny są chwilowo niedostępne. Wybierz kontynuację klipu, aby wydłużyć zapisany film.",
  ],
  ro: [
    "Clipul salvat și indicațiile de regie ghidează următorul cadru. Adresele URL ale imaginilor se folosesc doar pentru scene noi.",
    "Scenele noi sunt temporar indisponibile. Alege continuarea unui clip pentru a prelungi un videoclip salvat.",
  ],
  tr: [
    "Kayıtlı klip ve sahne yönergeleri sonraki çekime yön verir. Kare URL’leri yalnızca yeni sahnelerde kullanılır.",
    "Yeni sahneler geçici olarak kullanılamıyor. Kayıtlı bir videoyu uzatmak için klibi devam ettirmeyi seçin.",
  ],
  uk: [
    "Збережений кліп і вказівки до сцени спрямовують наступний план. URL-адреси кадрів діють лише для нових сцен.",
    "Нові сцени тимчасово недоступні. Щоб подовжити збережене відео, виберіть продовження кліпу.",
  ],
  ru: [
    "Сохранённый клип и режиссёрские указания задают следующий план. Ссылки на кадры действуют только для новых сцен.",
    "Новые сцены временно недоступны. Выберите продолжение клипа, чтобы продлить сохранённое видео.",
  ],
  ar: [
    "يستند المشهد التالي إلى المقطع المحفوظ وتوجيهات المشهد. تُستخدم روابط الإطارات للمشاهد الجديدة فقط.",
    "المشاهد الجديدة غير متاحة مؤقتًا. اختر متابعة مقطع لإطالة فيديو محفوظ.",
  ],
  hi: [
    "अगला शॉट सहेजी गई क्लिप और दृश्य के निर्देशों पर आधारित होगा। फ़्रेम के यूआरएल सिर्फ़ नए दृश्यों के लिए हैं।",
    "अभी नए दृश्य उपलब्ध नहीं हैं। सहेजे गए वीडियो को बढ़ाने के लिए क्लिप जारी रखने का विकल्प चुनें।",
  ],
  ja: [
    "保存したクリップと演出指示を基に次のカットを作成します。フレームのURLは新しいシーンにのみ適用されます。",
    "現在、新しいシーンは作成できません。保存した動画を延長するには、クリップの続きを作成するオプションを選んでください。",
  ],
  ko: [
    "저장한 클립과 장면 연출 지침을 바탕으로 다음 장면을 만듭니다. 프레임 URL은 새 장면에만 적용됩니다.",
    "현재 새 장면을 만들 수 없습니다. 저장한 동영상을 연장하려면 클립 이어 만들기를 선택하세요.",
  ],
  zh: [
    "下一镜头将参考已保存的片段和场景指示。帧网址仅适用于新场景。",
    "暂时无法创建新场景。选择续接片段可延长已保存的视频。",
  ],
  vi: [
    "Đoạn phim đã lưu và chỉ dẫn dàn cảnh định hướng cảnh quay tiếp theo. URL khung hình chỉ dùng cho cảnh mới.",
    "Tạm thời không thể tạo cảnh mới. Chọn tiếp tục một đoạn phim để kéo dài video đã lưu.",
  ],
  da: [
    "Det gemte klip og sceneanvisningerne styrer næste optagelse. Billed-URL’er gælder kun for nye scener.",
    "Nye scener er midlertidigt utilgængelige. Vælg at fortsætte et klip for at forlænge en gemt video.",
  ],
  sv: [
    "Det sparade klippet och scenanvisningarna vägleder nästa tagning. Bildadresser gäller bara för nya scener.",
    "Nya scener är tillfälligt otillgängliga. Välj att fortsätta ett klipp för att förlänga en sparad video.",
  ],
  no: [
    "Det lagrede klippet og sceneanvisningene styrer neste opptak. Bildeadresser gjelder bare nye scener.",
    "Nye scener er midlertidig utilgjengelige. Velg å fortsette et klipp for å forlenge en lagret video.",
  ],
  fi: [
    "Tallennettu leike ja kohtausohjeet ohjaavat seuraavaa otosta. Kuvien URL-osoitteet koskevat vain uusia kohtauksia.",
    "Uudet kohtaukset eivät ole tilapäisesti käytettävissä. Voit pidentää tallennettua videota valitsemalla leikkeen jatkamisen.",
  ],
  cs: [
    "Uložený klip a režijní pokyny vedou další záběr. Adresy URL snímků se používají jen pro nové scény.",
    "Nové scény jsou dočasně nedostupné. Pro prodloužení uloženého videa zvolte pokračování klipu.",
  ],
  hu: [
    "A mentett klip és a rendezői utasítások vezetik a következő felvételt. A képkockák URL-jei csak új jeleneteknél használhatók.",
    "Új jelenetek átmenetileg nem érhetők el. Mentett videó meghosszabbításához válaszd a klip folytatását.",
  ],
  el: [
    "Το αποθηκευμένο κλιπ και οι σκηνοθετικές οδηγίες καθοδηγούν το επόμενο πλάνο. Οι διευθύνσεις URL των καρέ ισχύουν μόνο για νέες σκηνές.",
    "Οι νέες σκηνές δεν είναι προσωρινά διαθέσιμες. Επιλέξτε τη συνέχιση ενός κλιπ για να επεκτείνετε ένα αποθηκευμένο βίντεο.",
  ],
  he: [
    "הקליפ השמור והוראות הבימוי מנחים את השוט הבא. כתובות של פריימים חלות רק על סצנות חדשות.",
    "יצירת סצנות חדשות אינה זמינה כרגע. כדי להאריך סרטון שמור, יש לבחור בהמשך קליפ.",
  ],
  id: [
    "Klip tersimpan dan arahan adegan memandu pengambilan gambar berikutnya. URL bingkai hanya berlaku untuk adegan baru.",
    "Adegan baru untuk sementara tidak tersedia. Pilih opsi melanjutkan klip untuk memperpanjang video tersimpan.",
  ],
  th: [
    "คลิปที่บันทึกไว้และคำกำกับฉากจะเป็นแนวทางให้ช็อตถัดไป URL ของเฟรมใช้ได้กับฉากใหม่เท่านั้น",
    "ไม่สามารถสร้างฉากใหม่ได้ชั่วคราว เลือกสร้างคลิปต่อเพื่อเพิ่มความยาวของวิดีโอที่บันทึกไว้",
  ],
};

export function videoContinuityEntries(language: InterfaceLanguage) {
  return rows.en.map((key, index) => [key, rows[language][index]]);
}
