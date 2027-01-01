import type { InterfaceLanguage } from "@contracts/interface-language";

const copy: Record<InterfaceLanguage, [string, string, string, string]> = {
  en: [
    "Choose a speech language or use auto-detect.",
    "The detected speech language differs from your selection. Check the language or use auto-detect.",
    "The transcription is missing words or reliable timing. Check the recording and try again.",
    "A prepared speech segment is unavailable. Prepare captions again.",
  ],
  it: [
    "Scegli la lingua parlata o usa il rilevamento automatico.",
    "La lingua rilevata è diversa da quella selezionata. Controlla la lingua o usa il rilevamento automatico.",
    "Nella trascrizione mancano parole o tempi affidabili. Controlla la registrazione e riprova.",
    "Un segmento audio non è disponibile. Prepara di nuovo i sottotitoli.",
  ],
  es: [
    "Elige el idioma hablado o usa la detección automática.",
    "El idioma detectado no coincide con el seleccionado. Revísalo o usa la detección automática.",
    "Faltan palabras o tiempos fiables en la transcripción. Revisa la grabación y vuelve a intentarlo.",
    "Un segmento de audio no está disponible. Vuelve a preparar los subtítulos.",
  ],
  fr: [
    "Choisissez la langue parlée ou la détection automatique.",
    "La langue détectée diffère de votre choix. Vérifiez la langue ou utilisez la détection automatique.",
    "Il manque des mots ou des repères temporels fiables. Vérifiez l’enregistrement et réessayez.",
    "Un extrait audio est indisponible. Préparez à nouveau les sous-titres.",
  ],
  de: [
    "Wähle die gesprochene Sprache oder die automatische Erkennung.",
    "Die erkannte Sprache weicht von deiner Auswahl ab. Prüfe die Sprache oder nutze die automatische Erkennung.",
    "Im Transkript fehlen Wörter oder verlässliche Zeitangaben. Prüfe die Aufnahme und versuche es erneut.",
    "Ein Audioabschnitt ist nicht verfügbar. Bereite die Untertitel erneut vor.",
  ],
  pt: [
    "Escolhe o idioma falado ou usa a deteção automática.",
    "O idioma detetado é diferente do selecionado. Confirma o idioma ou usa a deteção automática.",
    "Faltam palavras ou tempos fiáveis na transcrição. Verifica a gravação e tenta novamente.",
    "Um segmento de áudio não está disponível. Prepara as legendas de novo.",
  ],
  nl: [
    "Kies de gesproken taal of gebruik automatische herkenning.",
    "De herkende taal wijkt af van je keuze. Controleer de taal of gebruik automatische herkenning.",
    "Er ontbreken woorden of betrouwbare tijdcodes in het transcript. Controleer de opname en probeer het opnieuw.",
    "Een audiofragment is niet beschikbaar. Bereid de ondertitels opnieuw voor.",
  ],
  pl: [
    "Wybierz język nagrania lub użyj automatycznego wykrywania.",
    "Wykryty język różni się od wybranego. Sprawdź język lub użyj automatycznego wykrywania.",
    "W transkrypcji brakuje słów lub dokładnych znaczników czasu. Sprawdź nagranie i spróbuj ponownie.",
    "Fragment nagrania jest niedostępny. Przygotuj napisy ponownie.",
  ],
  ro: [
    "Alege limba vorbită sau folosește detectarea automată.",
    "Limba detectată diferă de cea selectată. Verifică limba sau folosește detectarea automată.",
    "Lipsesc cuvinte sau repere de timp fiabile. Verifică înregistrarea și încearcă din nou.",
    "Un segment audio nu este disponibil. Pregătește din nou subtitrările.",
  ],
  tr: [
    "Konuşma dilini seç veya otomatik algılamayı kullan.",
    "Algılanan dil seçtiğin dilden farklı. Dili kontrol et veya otomatik algılamayı kullan.",
    "Metinde sözcükler veya güvenilir zaman bilgileri eksik. Kaydı kontrol edip tekrar dene.",
    "Bir ses bölümüne erişilemiyor. Altyazıları yeniden hazırla.",
  ],
  uk: [
    "Виберіть мову запису або автоматичне визначення.",
    "Визначена мова відрізняється від вибраної. Перевірте мову або виберіть автоматичне визначення.",
    "У розшифровці бракує слів або точних часових позначок. Перевірте запис і спробуйте ще раз.",
    "Фрагмент аудіо недоступний. Підготуйте субтитри ще раз.",
  ],
  ru: [
    "Выберите язык записи или автоматическое определение.",
    "Распознанный язык отличается от выбранного. Проверьте язык или выберите автоматическое определение.",
    "В расшифровке не хватает слов или точных меток времени. Проверьте запись и повторите попытку.",
    "Фрагмент аудио недоступен. Подготовьте субтитры заново.",
  ],
  ar: [
    "اختر لغة الكلام أو استخدم التعرّف التلقائي.",
    "تختلف اللغة المكتشفة عن اللغة التي اخترتها. تحقّق من اللغة أو استخدم التعرّف التلقائي.",
    "يفتقر النص إلى بعض الكلمات أو التوقيت الدقيق. تحقّق من التسجيل وحاول مجددًا.",
    "أحد المقاطع الصوتية غير متاح. أعد إعداد الترجمة النصية.",
  ],
  hi: [
    "बोली गई भाषा चुनें या अपने आप पहचानने का विकल्प इस्तेमाल करें।",
    "पहचानी गई भाषा आपके चुनाव से अलग है। भाषा जाँचें या अपने आप पहचानने का विकल्प चुनें।",
    "प्रतिलेख में कुछ शब्द या सही समय की जानकारी नहीं है। रिकॉर्डिंग जाँचें और फिर कोशिश करें।",
    "ऑडियो का एक हिस्सा उपलब्ध नहीं है। कैप्शन फिर से तैयार करें।",
  ],
  ja: [
    "話されている言語を選ぶか、自動検出を使ってください。",
    "検出した言語が選択した言語と異なります。言語を確認するか、自動検出を使ってください。",
    "文字起こしに一部の単語または正確な時刻情報がありません。録音を確認して、もう一度お試しください。",
    "音声の一部を利用できません。字幕をもう一度準備してください。",
  ],
  ko: [
    "말하는 언어를 선택하거나 자동 감지를 사용하세요.",
    "감지된 언어가 선택한 언어와 다릅니다. 언어를 확인하거나 자동 감지를 사용하세요.",
    "대본에 일부 단어나 정확한 시간 정보가 없습니다. 녹음을 확인하고 다시 시도하세요.",
    "오디오 일부를 사용할 수 없습니다. 자막을 다시 준비하세요.",
  ],
  zh: [
    "请选择语音语言或使用自动检测。",
    "检测到的语言与所选语言不同。请核对语言或使用自动检测。",
    "转写内容缺少部分字词或准确的时间信息。请检查录音后重试。",
    "部分音频不可用。请重新准备字幕。",
  ],
  vi: [
    "Chọn ngôn ngữ nói hoặc dùng tính năng tự phát hiện.",
    "Ngôn ngữ phát hiện được khác với ngôn ngữ đã chọn. Hãy kiểm tra hoặc dùng tính năng tự phát hiện.",
    "Bản chép lời thiếu từ hoặc mốc thời gian chính xác. Hãy kiểm tra bản ghi rồi thử lại.",
    "Một đoạn âm thanh không khả dụng. Hãy chuẩn bị lại phụ đề.",
  ],
  da: [
    "Vælg talesproget eller brug automatisk registrering.",
    "Det registrerede sprog er ikke det valgte. Tjek sproget eller brug automatisk registrering.",
    "Transskriptionen mangler ord eller pålidelige tidskoder. Tjek optagelsen, og prøv igen.",
    "Et lydklip er ikke tilgængeligt. Forbered underteksterne igen.",
  ],
  sv: [
    "Välj talat språk eller använd automatisk identifiering.",
    "Det identifierade språket skiljer sig från ditt val. Kontrollera språket eller använd automatisk identifiering.",
    "Transkriberingen saknar ord eller tillförlitliga tidskoder. Kontrollera inspelningen och försök igen.",
    "Ett ljudklipp är inte tillgängligt. Förbered undertexterna igen.",
  ],
  no: [
    "Velg språket som snakkes, eller bruk automatisk gjenkjenning.",
    "Språket som ble gjenkjent, er forskjellig fra det du valgte. Sjekk språket eller bruk automatisk gjenkjenning.",
    "Transkripsjonen mangler ord eller pålitelige tidskoder. Sjekk opptaket og prøv igjen.",
    "Et lydklipp er utilgjengelig. Klargjør undertekstene på nytt.",
  ],
  fi: [
    "Valitse puhuttu kieli tai käytä automaattista tunnistusta.",
    "Tunnistettu kieli poikkeaa valinnastasi. Tarkista kieli tai käytä automaattista tunnistusta.",
    "Litteroinnista puuttuu sanoja tai luotettavia aikaleimoja. Tarkista tallenne ja yritä uudelleen.",
    "Osa äänestä ei ole käytettävissä. Valmistele tekstitykset uudelleen.",
  ],
  cs: [
    "Vyberte jazyk nahrávky nebo použijte automatické rozpoznání.",
    "Rozpoznaný jazyk se liší od vybraného. Zkontrolujte jazyk nebo použijte automatické rozpoznání.",
    "V přepisu chybí slova nebo spolehlivé časové údaje. Zkontrolujte nahrávku a zkuste to znovu.",
    "Část zvuku není dostupná. Připravte titulky znovu.",
  ],
  hu: [
    "Válaszd ki a beszéd nyelvét, vagy használd az automatikus felismerést.",
    "A felismert nyelv eltér a kiválasztottól. Ellenőrizd a nyelvet, vagy használd az automatikus felismerést.",
    "Az átiratból szavak vagy pontos időadatok hiányoznak. Ellenőrizd a felvételt, majd próbáld újra.",
    "Egy hangrészlet nem érhető el. Készítsd elő újra a feliratokat.",
  ],
  el: [
    "Επίλεξε τη γλώσσα ομιλίας ή την αυτόματη ανίχνευση.",
    "Η γλώσσα που ανιχνεύτηκε διαφέρει από την επιλογή σου. Έλεγξε τη γλώσσα ή χρησιμοποίησε την αυτόματη ανίχνευση.",
    "Λείπουν λέξεις ή αξιόπιστοι χρόνοι από την απομαγνητοφώνηση. Έλεγξε την εγγραφή και δοκίμασε ξανά.",
    "Ένα τμήμα του ήχου δεν είναι διαθέσιμο. Προετοίμασε ξανά τους υπότιτλους.",
  ],
  he: [
    "יש לבחור את שפת הדיבור או להשתמש בזיהוי אוטומטי.",
    "השפה שזוהתה שונה מהשפה שנבחרה. כדאי לבדוק את השפה או להשתמש בזיהוי אוטומטי.",
    "בתמלול חסרות מילים או חותמות זמן מדויקות. יש לבדוק את ההקלטה ולנסות שוב.",
    "קטע שמע אינו זמין. יש להכין את הכתוביות מחדש.",
  ],
  id: [
    "Pilih bahasa lisan atau gunakan deteksi otomatis.",
    "Bahasa yang terdeteksi berbeda dari pilihanmu. Periksa bahasa atau gunakan deteksi otomatis.",
    "Transkrip tidak memuat semua kata atau penanda waktu yang akurat. Periksa rekaman dan coba lagi.",
    "Sebagian audio tidak tersedia. Siapkan ulang takarir.",
  ],
  th: [
    "เลือกภาษาที่พูดหรือใช้การตรวจหาอัตโนมัติ",
    "ภาษาที่ตรวจพบต่างจากภาษาที่เลือก โปรดตรวจสอบภาษาหรือใช้การตรวจหาอัตโนมัติ",
    "ข้อความถอดเสียงขาดบางคำหรือไม่มีเวลาที่แม่นยำ โปรดตรวจสอบเสียงที่บันทึกแล้วลองอีกครั้ง",
    "เสียงบางส่วนไม่พร้อมใช้งาน โปรดเตรียมคำบรรยายอีกครั้ง",
  ],
};

export const cloudSpeechUi = Object.fromEntries(
  Object.entries(copy).map(([code, labels]) => [
    code,
    Object.fromEntries(copy.en.map((key, index) => [key, labels[index]])),
  ])
);
