// Input method, available review material and decision citations are separate.
const labels: Record<string, readonly string[]> = {
  en: [
    "Original media supplied", "Sampled frames supplied", "Timed review notes", "Source silence measured locally",
    "No dialogue or timed review note is cited.",
    "A reference does not match the source for this section.",
    "No timed source information is available for this section.",
  ],
  it: [
    "File originale fornito", "Fotogrammi campionati", "Note di analisi con riferimenti temporali", "Silenzio rilevato sul dispositivo nell’audio originale",
    "Manca un riferimento al parlato o a una nota di analisi.",
    "Un riferimento non corrisponde al contenuto originale di questa sezione.",
    "Non ci sono dati della fonte per questo intervallo.",
  ],
  es: [
    "Archivo original proporcionado", "Fotogramas de muestra", "Notas de análisis con marcas de tiempo", "Silencio detectado localmente en el audio original",
    "Falta una referencia al diálogo o a una nota de análisis con marca de tiempo.",
    "Una referencia no coincide con el contenido original de esta sección.",
    "No hay datos del material original para este intervalo.",
  ],
  fr: [
    "Fichier original fourni", "Échantillon d’images fourni", "Notes d’analyse horodatées", "Silence détecté localement dans l’audio d’origine",
    "Aucun dialogue ni aucune note d’analyse horodatée n’est cité.",
    "Une référence ne correspond pas au contenu d’origine de cette section.",
    "Aucune donnée de la source n’est disponible pour cet intervalle.",
  ],
  de: [
    "Originaldatei bereitgestellt", "Ausgewählte Einzelbilder bereitgestellt", "Analysenotizen mit Zeitangaben", "Stille im Originalton lokal erkannt",
    "Es fehlt ein Verweis auf eine gesprochene Passage oder eine Analysenotiz mit Zeitangabe.",
    "Ein Verweis passt nicht zum Ausgangsmaterial dieses Abschnitts.",
    "Für diesen Zeitraum liegen keine Quelldaten vor.",
  ],
  pt: [
    "Arquivo original fornecido", "Amostra de quadros fornecida", "Notas de análise com marcação de tempo", "Silêncio detectado localmente no áudio original",
    "Falta uma referência à fala ou a uma nota de análise com marcação de tempo.",
    "Uma referência não corresponde ao conteúdo original desta seção.",
    "Não há dados da fonte para este intervalo.",
  ],
  nl: [
    "Origineel bestand aangeleverd", "Geselecteerde beelden aangeleverd", "Analysenotities met tijdcodes", "Lokaal stilte vastgesteld in de oorspronkelijke audio",
    "Er ontbreekt een verwijzing naar gesproken tekst of een analysenotitie met tijdcode.",
    "Een verwijzing komt niet overeen met het bronmateriaal voor dit deel.",
    "Voor dit tijdvak zijn geen brongegevens beschikbaar.",
  ],
  pl: [
    "Dostarczono oryginalny plik", "Dostarczono wybrane klatki", "Notatki z analizy ze znacznikami czasu", "W oryginalnym dźwięku wykryto lokalnie ciszę",
    "Brakuje odwołania do wypowiedzi lub notatki z analizy ze znacznikiem czasu.",
    "Odwołanie nie pasuje do materiału źródłowego tej sekcji.",
    "Brak danych źródłowych dla tego przedziału czasu.",
  ],
  ro: [
    "Fișier original furnizat", "Cadre eșantionate", "Note de analiză cu marcaje temporale", "Liniște detectată local în sunetul original",
    "Lipsește trimiterea la o replică sau la o notă de analiză cu marcaj temporal.",
    "O trimitere nu corespunde materialului sursă din această secțiune.",
    "Nu sunt disponibile date din sursă pentru acest interval.",
  ],
  tr: [
    "Orijinal dosya sağlandı", "Örnek kareler sağlandı", "Zaman damgalı inceleme notları", "Cihazda orijinal sesin sessiz olduğu saptandı",
    "Konuşmaya veya zaman damgalı bir inceleme notuna atıf yok.",
    "Bir atıf bu bölümün kaynak içeriğiyle eşleşmiyor.",
    "Bu zaman aralığı için kaynak verisi yok.",
  ],
  uk: [
    "Надано оригінальний файл", "Надано вибрані кадри", "Нотатки аналізу з часовими позначками", "На пристрої виявлено тишу в оригінальній звуковій доріжці",
    "Немає посилання на репліку чи нотатку аналізу з часовою позначкою.",
    "Посилання не відповідає вихідному матеріалу цього розділу.",
    "Для цього проміжку часу немає вихідних даних.",
  ],
  ru: [
    "Предоставлен исходный файл", "Предоставлены выбранные кадры", "Заметки анализа с отметками времени", "На устройстве обнаружена тишина в исходной звуковой дорожке",
    "Нет ссылки на реплику или заметку анализа с отметкой времени.",
    "Ссылка не соответствует исходному материалу этого раздела.",
    "Для этого интервала нет исходных данных.",
  ],
  ar: [
    "أُرفق الملف الأصلي", "أُرفقت عينة من الإطارات", "ملاحظات مراجعة بتوقيت محدد", "رصد الجهاز صمتًا في الصوت الأصلي",
    "لا توجد إحالة إلى حوار أو ملاحظة مراجعة بتوقيت محدد.",
    "أحد المراجع لا يطابق المادة الأصلية لهذا القسم.",
    "لا تتوفر بيانات من المصدر لهذه الفترة.",
  ],
  hi: [
    "मूल फ़ाइल दी गई", "चुनिंदा फ़्रेम दिए गए", "समय सहित समीक्षा नोट", "डिवाइस ने मूल ऑडियो में मौन पाया",
    "किसी संवाद या समय सहित समीक्षा नोट का संदर्भ नहीं दिया गया है।",
    "एक संदर्भ इस खंड की मूल सामग्री से मेल नहीं खाता।",
    "इस समयावधि के लिए स्रोत का डेटा उपलब्ध नहीं है।",
  ],
  ja: [
    "元のファイルを提供", "抽出したフレームを提供", "時刻付きの分析メモ", "端末上で元の音声の無音を検出",
    "発話や時刻付きの分析メモへの参照がありません。",
    "参照先がこの区間の元の素材と一致しません。",
    "この区間の元の素材に関するデータがありません。",
  ],
  ko: [
    "원본 파일 제공됨", "샘플 프레임 제공됨", "시간 정보가 있는 검토 메모", "기기에서 원본 오디오의 무음 감지",
    "대사나 시간 정보가 있는 검토 메모가 인용되지 않았습니다.",
    "참조 항목이 이 구간의 원본 자료와 일치하지 않습니다.",
    "이 구간에 대한 원본 정보가 없습니다.",
  ],
  zh: [
    "已提供原始文件", "已提供采样帧", "带时间标记的分析笔记", "设备检测到原始音频为静音",
    "未引用对白或带时间标记的分析笔记。",
    "有一处引用与该片段的原始素材不符。",
    "没有此时间段的原始素材信息。",
  ],
  vi: [
    "Đã cung cấp tệp gốc", "Đã cung cấp các khung hình mẫu", "Ghi chú phân tích có mốc thời gian", "Thiết bị phát hiện âm thanh gốc im lặng",
    "Không có tham chiếu đến lời thoại hoặc ghi chú phân tích có mốc thời gian.",
    "Một tham chiếu không khớp với nội dung gốc của phần này.",
    "Không có dữ liệu nguồn cho khoảng thời gian này.",
  ],
  da: [
    "Originalfil modtaget", "Udvalgte billeder modtaget", "Analysenoter med tidskoder", "Stilhed registreret lokalt i den oprindelige lyd",
    "Der mangler en henvisning til tale eller en analysenote med tidskode.",
    "En henvisning stemmer ikke overens med kildematerialet for dette afsnit.",
    "Der er ingen kildedata for dette tidsrum.",
  ],
  sv: [
    "Originalfil mottagen", "Utvalda bildrutor mottagna", "Analysanteckningar med tidskoder", "Tystnad upptäckt lokalt i originalljudet",
    "Det saknas en hänvisning till tal eller en analysanteckning med tidskod.",
    "En hänvisning stämmer inte med källmaterialet för det här avsnittet.",
    "Det finns inga källdata för det här tidsintervallet.",
  ],
  no: [
    "Originalfil mottatt", "Utvalgte bilder mottatt", "Analysenotater med tidskoder", "Stillhet registrert lokalt i originallyden",
    "Det mangler en henvisning til tale eller et analysenotat med tidskode.",
    "En henvisning stemmer ikke med kildematerialet for denne delen.",
    "Det finnes ingen kildedata for dette tidsrommet.",
  ],
  fi: [
    "Alkuperäinen tiedosto toimitettu", "Valitut kuvat toimitettu", "Aikaleimatut analyysimuistiinpanot", "Laitteella havaittu alkuperäisen ääniraidan hiljaisuus",
    "Viittaus puheeseen tai aikaleimattuun analyysimuistiinpanoon puuttuu.",
    "Viittaus ei vastaa tämän osuuden lähdemateriaalia.",
    "Tältä aikaväliltä ei ole lähdetietoja.",
  ],
  cs: [
    "Původní soubor dodán", "Dodány vybrané snímky", "Poznámky k analýze s časovými údaji", "Zařízení zjistilo v původním zvuku ticho",
    "Chybí odkaz na řeč nebo na poznámku k analýze s časovým údajem.",
    "Odkaz neodpovídá zdrojovému materiálu této části.",
    "Pro tento časový úsek nejsou k dispozici zdrojová data.",
  ],
  hu: [
    "Eredeti fájl megadva", "Kiválasztott képkockák megadva", "Időbélyeggel ellátott elemzési jegyzetek", "Az eszköz csendet észlelt az eredeti hangsávon",
    "Hiányzik a beszédre vagy időbélyeggel ellátott elemzési jegyzetre való hivatkozás.",
    "Egy hivatkozás nem egyezik a szakasz forrásanyagával.",
    "Ehhez az időszakhoz nincs elérhető forrásadat.",
  ],
  el: [
    "Δόθηκε το αρχικό αρχείο", "Δόθηκαν επιλεγμένα καρέ", "Σημειώσεις ανάλυσης με χρονικές ενδείξεις", "Η συσκευή εντόπισε σιωπή στον αρχικό ήχο",
    "Λείπει η αναφορά σε ομιλία ή σε σημείωση ανάλυσης με χρονική ένδειξη.",
    "Μια αναφορά δεν αντιστοιχεί στο αρχικό υλικό αυτής της ενότητας.",
    "Δεν υπάρχουν δεδομένα πηγής για αυτό το χρονικό διάστημα.",
  ],
  he: [
    "סופק קובץ המקור", "סופקה דגימת פריימים", "הערות ניתוח עם חותמות זמן", "המכשיר זיהה שקט בשמע המקורי",
    "אין הפניה לדיבור או להערת ניתוח עם חותמת זמן.",
    "אחת ההפניות אינה תואמת לחומר המקור של הקטע הזה.",
    "אין נתוני מקור לטווח הזמן הזה.",
  ],
  id: [
    "Berkas asli disertakan", "Sampel bingkai disertakan", "Catatan analisis dengan penanda waktu", "Perangkat mendeteksi keheningan pada audio asli",
    "Tidak ada rujukan ke dialog atau catatan analisis dengan penanda waktu.",
    "Salah satu rujukan tidak cocok dengan materi sumber untuk bagian ini.",
    "Tidak ada data sumber untuk rentang waktu ini.",
  ],
  th: [
    "ระบุไฟล์ต้นฉบับแล้ว", "ระบุเฟรมตัวอย่างแล้ว", "บันทึกการวิเคราะห์พร้อมเวลา", "อุปกรณ์ตรวจพบความเงียบในเสียงต้นฉบับ",
    "ไม่มีการอ้างอิงคำพูดหรือบันทึกการวิเคราะห์พร้อมเวลา",
    "ข้อมูลอ้างอิงรายการหนึ่งไม่ตรงกับต้นฉบับในส่วนนี้",
    "ไม่มีข้อมูลต้นฉบับสำหรับช่วงเวลานี้",
  ],
};
export const editorEvidenceUi = Object.fromEntries(
  Object.entries(labels).map(([locale, values]) => [
    locale,
    Object.fromEntries(labels.en.map((key, index) => [key, values[index]])),
  ])
);
