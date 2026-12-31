import type { InterfaceLanguage } from "@contracts/interface-language";

const rows: Record<InterfaceLanguage, [string, string, string]> = {
  en: ["Review this export in Video Analyzer", "Compare selected moments", "Estimates cover the full sections shown. They do not measure audience retention."],
  it: ["Esamina il video esportato in Analisi video", "Confronta i momenti selezionati", "Le stime riguardano le intere sezioni mostrate. Non misurano la fidelizzazione del pubblico."],
  es: ["Revisar el vídeo exportado en el analizador de vídeo", "Comparar los momentos seleccionados", "Las estimaciones abarcan las secciones completas que se muestran. No miden la retención de la audiencia."],
  fr: ["Examiner cet export dans l’analyseur vidéo", "Comparer les moments sélectionnés", "Les estimations portent sur les sections affichées en entier. Elles ne mesurent pas la rétention de l’audience."],
  de: ["Export in der Videoanalyse prüfen", "Ausgewählte Stellen vergleichen", "Die Schätzungen gelten für die gesamten angezeigten Abschnitte. Sie messen nicht die Zuschauerbindung."],
  pt: ["Rever a exportação no analisador de vídeo", "Comparar os momentos selecionados", "As estimativas abrangem as secções apresentadas na íntegra. Não medem a retenção do público."],
  nl: ["Deze export bekijken in de videoanalyse", "Geselecteerde momenten vergelijken", "De schattingen gelden voor de volledige getoonde delen. Ze meten niet hoe lang kijkers blijven kijken."],
  pl: ["Sprawdź eksport w analizatorze wideo", "Porównaj wybrane momenty", "Szacunki dotyczą całych pokazanych fragmentów. Nie mierzą utrzymania uwagi widzów."],
  ro: ["Verifică exportul în analizatorul video", "Compară momentele selectate", "Estimările se referă la secțiunile afișate în întregime. Nu măsoară retenția publicului."],
  tr: ["Dışa aktarılan videoyu video analizinde incele", "Seçilen anları karşılaştır", "Tahminler gösterilen bölümlerin tamamı için geçerlidir. İzleyiciyi elde tutma oranını ölçmez."],
  uk: ["Переглянути експорт у відеоаналізаторі", "Порівняти вибрані моменти", "Оцінки охоплюють показані розділи повністю. Вони не вимірюють утримання аудиторії."],
  ru: ["Проверить экспорт в видеоанализаторе", "Сравнить выбранные моменты", "Оценки охватывают показанные разделы целиком. Они не измеряют удержание аудитории."],
  ar: ["مراجعة التصدير في محلل الفيديو", "مقارنة اللحظات المحددة", "تشمل التقديرات الأقسام المعروضة كاملة. وهي لا تقيس مدى الاحتفاظ بالمشاهدين."],
  hi: ["वीडियो विश्लेषक में निर्यात किया गया वीडियो देखें", "चुने हुए पलों की तुलना करें", "अनुमान दिखाए गए पूरे खंडों के लिए हैं। इनसे दर्शक कितनी देर तक देखते हैं, यह नहीं मापा जाता।"],
  ja: ["書き出した動画を動画分析で確認", "選択した場面を比較", "推定値は表示された各区間全体が対象です。視聴者維持率の測定値ではありません。"],
  ko: ["동영상 분석기에서 내보낸 동영상 검토", "선택한 장면 비교", "추정치는 표시된 각 구간 전체에 적용됩니다. 시청자 유지율을 측정한 값이 아닙니다."],
  zh: ["在视频分析器中查看导出的视频", "对比所选片段", "估算值涵盖所示的完整区段，并非实测的观众留存率。"],
  vi: ["Xem bản xuất trong công cụ phân tích video", "So sánh các khoảnh khắc đã chọn", "Các ước tính áp dụng cho toàn bộ các phần hiển thị. Chúng không đo lường tỷ lệ giữ chân người xem."],
  da: ["Gennemgå eksporten i videoanalysen", "Sammenlign valgte øjeblikke", "Estimaterne gælder for de viste afsnit i deres helhed. De måler ikke seerfastholdelsen."],
  sv: ["Granska exporten i videoanalysen", "Jämför valda ögonblick", "Uppskattningarna gäller hela de visade avsnitten. De mäter inte hur länge tittarna stannar kvar."],
  no: ["Se gjennom eksporten i videoanalysen", "Sammenlign valgte øyeblikk", "Anslagene gjelder hele de viste delene. De måler ikke hvor lenge seerne blir værende."],
  fi: ["Tarkista viety video videoanalyysissä", "Vertaa valittuja hetkiä", "Arviot koskevat näytettyjä osioita kokonaisuudessaan. Ne eivät mittaa katsojien pysyvyyttä."],
  cs: ["Zkontrolovat export v analyzátoru videa", "Porovnat vybrané okamžiky", "Odhady se týkají celých zobrazených úseků. Neměří udržení diváků."],
  hu: ["Export ellenőrzése a videóelemzőben", "Kiválasztott pillanatok összehasonlítása", "A becslések a teljes megjelenített szakaszokra vonatkoznak. Nem mérik a nézőmegtartást."],
  el: ["Έλεγχος της εξαγωγής στην ανάλυση βίντεο", "Σύγκριση επιλεγμένων στιγμών", "Οι εκτιμήσεις καλύπτουν ολόκληρες τις ενότητες που εμφανίζονται. Δεν μετρούν τη διατήρηση του κοινού."],
  he: ["בדיקת הייצוא במנתח הווידאו", "השוואת הרגעים שנבחרו", "ההערכות מתייחסות לקטעים המוצגים במלואם. הן אינן מודדות את שימור הצופים."],
  id: ["Tinjau hasil ekspor di penganalisis video", "Bandingkan momen yang dipilih", "Perkiraan mencakup keseluruhan bagian yang ditampilkan. Perkiraan ini tidak mengukur retensi penonton."],
  th: ["ตรวจสอบไฟล์ที่ส่งออกในเครื่องมือวิเคราะห์วิดีโอ", "เปรียบเทียบช่วงเวลาที่เลือก", "ค่าประมาณครอบคลุมเนื้อหาทั้งส่วนที่แสดง ไม่ได้วัดการรักษาผู้ชม"],
};

export function analyzerReturnEntries(language: InterfaceLanguage) {
  return rows.en.map((key, index) => [key, rows[language][index]]);
}
