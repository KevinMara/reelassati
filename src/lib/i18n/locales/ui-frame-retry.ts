import type { InterfaceLanguage } from "@contracts/interface-language";

const rows: Record<InterfaceLanguage, [string, string, string, string]> = {
  en: [
    "Sampled frames for this retry",
    "For this build, K3 uses frames and any available transcript or review. It cannot hear the original audio from frames. Planning costs the same. Leave off for full video.",
    "K3 planned from sampled frames.",
    "The sampled frames did not cover this timeline. Retry with full video.",
  ],
  it: [
    "Fotogrammi campione per questo tentativo",
    "Per questo montaggio, K3 usa fotogrammi e l’eventuale trascrizione o analisi. Dai fotogrammi non può sentire l’audio originale. Il piano costa uguale. Lascia disattivato per usare il video completo.",
    "K3 ha creato il piano con fotogrammi campione.",
    "I fotogrammi campione non coprono l’intera timeline. Riprova con il video completo.",
  ],
  es: [
    "Fotogramas de muestra para este reintento",
    "Para este montaje, K3 usa fotogramas y la transcripción o el análisis disponibles. No puede oír el audio original a partir de los fotogramas. El plan cuesta lo mismo. Deja la opción desactivada para usar el vídeo completo.",
    "K3 creó el plan con fotogramas de muestra.",
    "Los fotogramas no cubren toda la línea de tiempo. Reinténtalo con el vídeo completo.",
  ],
  fr: [
    "Images extraites pour ce nouvel essai",
    "Pour ce montage, K3 utilise des images et, si disponibles, la transcription ou l’analyse. Ces images ne lui permettent pas d’entendre le son original. Le tarif du plan reste le même. Décochez pour utiliser la vidéo entière.",
    "K3 a préparé le plan à partir d’images extraites.",
    "Les images extraites ne couvrent pas toute la chronologie. Réessayez avec la vidéo entière.",
  ],
  de: [
    "Einzelbilder für diesen Versuch",
    "Für diesen Schnitt nutzt K3 Einzelbilder und vorhandene Transkripte oder Analysen. Aus den Bildern kann K3 den Originalton nicht hören. Der Plan kostet gleich viel. Ausgeschaltet bleibt das vollständige Video ausgewählt.",
    "K3 hat den Plan anhand von Einzelbildern erstellt.",
    "Die Einzelbilder decken die Zeitleiste nicht vollständig ab. Versuche es mit dem vollständigen Video erneut.",
  ],
  pt: [
    "Fotogramas de amostra para esta tentativa",
    "Para esta edição, o K3 usa fotogramas e a transcrição ou análise disponível. Não consegue ouvir o áudio original pelas imagens. O plano custa o mesmo. Deixe desativado para usar o vídeo completo.",
    "O K3 criou o plano com fotogramas de amostra.",
    "Os fotogramas não cobrem toda a linha do tempo. Tente de novo com o vídeo completo.",
  ],
  nl: [
    "Losse beelden voor deze poging",
    "Voor deze montage gebruikt K3 losse beelden en een eventueel transcript of analyse. Uit de beelden kan K3 het originele geluid niet horen. Het plan kost evenveel. Laat uit voor de volledige video.",
    "K3 heeft het plan gemaakt met losse beelden.",
    "De beelden dekken niet de hele tijdlijn. Probeer het opnieuw met de volledige video.",
  ],
  pl: [
    "Wybrane klatki przy tej próbie",
    "Przy tym montażu K3 użyje klatek oraz dostępnej transkrypcji lub analizy. Na podstawie klatek nie usłyszy oryginalnego dźwięku. Koszt planu pozostaje taki sam. Pozostaw opcję wyłączoną, aby użyć całego filmu.",
    "K3 utworzył plan na podstawie wybranych klatek.",
    "Wybrane klatki nie obejmują całej osi czasu. Spróbuj ponownie z całym filmem.",
  ],
  ro: [
    "Cadre selectate pentru această reîncercare",
    "Pentru acest montaj, K3 folosește cadre și transcrierea sau analiza disponibilă. Nu poate auzi sunetul original din cadre. Planul costă la fel. Lasă opțiunea dezactivată pentru videoclipul complet.",
    "K3 a creat planul din cadrele selectate.",
    "Cadrele nu acoperă întreaga cronologie. Încearcă din nou cu videoclipul complet.",
  ],
  tr: [
    "Bu denemede örnek kareler kullan",
    "Bu kurgu için K3, karelerle birlikte varsa dökümü veya incelemeyi kullanır. Karelerden orijinal sesi duyamaz. Planlama ücreti değişmez. Videonun tamamı için kapalı bırakın.",
    "K3 örnek karelerle plan oluşturdu.",
    "Örnek kareler zaman çizelgesinin tamamını kapsamıyor. Videonun tamamıyla yeniden deneyin.",
  ],
  uk: [
    "Вибрані кадри для цієї спроби",
    "Для цього монтажу K3 використає кадри та доступну розшифровку або аналіз. З кадрів він не почує оригінальний звук. Вартість плану та сама. Залиште вимкненим, щоб використати все відео.",
    "K3 склав план за вибраними кадрами.",
    "Вибрані кадри не охоплюють усю часову шкалу. Повторіть спробу з повним відео.",
  ],
  ru: [
    "Выбранные кадры для этой попытки",
    "Для этого монтажа K3 использует кадры и доступную расшифровку или анализ. По кадрам он не услышит исходный звук. Стоимость плана та же. Оставьте выключенным для полного видео.",
    "K3 составил план по выбранным кадрам.",
    "Выбранные кадры охватывают не всю шкалу времени. Повторите попытку с полным видео.",
  ],
  ar: [
    "إطارات مختارة لهذه المحاولة",
    "يستخدم K3 لهذا المونتاج إطارات وأي نص مفرّغ أو تحليل متاح. لا يمكنه سماع الصوت الأصلي من الإطارات. تكلفة التخطيط نفسها. اترك الخيار معطّلاً لاستخدام الفيديو الكامل.",
    "أعدّ K3 الخطة من إطارات مختارة.",
    "لم تشمل الإطارات المختارة المخطط الزمني بالكامل. أعد المحاولة بالفيديو الكامل.",
  ],
  hi: [
    "इस प्रयास के लिए चुने हुए फ़्रेम",
    "इस संपादन के लिए K3 फ़्रेम और उपलब्ध ट्रांसक्रिप्ट या समीक्षा का उपयोग करेगा। फ़्रेम से वह मूल ऑडियो नहीं सुन सकता। योजना का खर्च वही है। पूरे वीडियो के लिए इसे बंद रखें।",
    "K3 ने चुने हुए फ़्रेम से योजना बनाई।",
    "चुने हुए फ़्रेम पूरी टाइमलाइन को कवर नहीं करते। पूरे वीडियो के साथ फिर कोशिश करें।",
  ],
  ja: [
    "今回の再試行で抽出フレームを使用",
    "今回の編集では、K3 は抽出したフレームと、利用可能な文字起こしや分析を使います。フレームから元の音声は聞き取れません。プラン作成の料金は同じです。動画全体を使う場合はオフのままにしてください。",
    "K3 は抽出フレームからプランを作成しました。",
    "抽出フレームがタイムライン全体をカバーしていません。動画全体で再試行してください。",
  ],
  ko: [
    "이번 재시도에 추출한 프레임 사용",
    "이번 편집에서 K3는 추출한 프레임과 사용 가능한 대본 또는 분석을 사용합니다. 프레임만으로 원본 소리를 들을 수 없습니다. 계획 비용은 같습니다. 전체 동영상을 사용하려면 꺼 두세요.",
    "K3가 추출한 프레임으로 계획을 만들었습니다.",
    "추출한 프레임이 전체 타임라인을 포함하지 않습니다. 전체 동영상으로 다시 시도하세요.",
  ],
  zh: [
    "本次重试使用抽取的画面",
    "本次剪辑中，K3 将使用抽取的画面以及现有的转写稿或分析。K3 无法通过画面听到原始音频。规划费用不变。保持关闭即可使用完整视频。",
    "K3 已根据抽取的画面生成方案。",
    "抽取的画面未覆盖整条时间线。请使用完整视频重试。",
  ],
  vi: [
    "Dùng khung hình mẫu cho lần thử lại này",
    "Trong lần dựng này, K3 dùng khung hình và bản chép lời hoặc phân tích hiện có. K3 không thể nghe âm thanh gốc từ khung hình. Chi phí lập kế hoạch không đổi. Để tắt nếu muốn dùng toàn bộ video.",
    "K3 đã lập kế hoạch từ khung hình mẫu.",
    "Các khung hình không bao quát toàn bộ dòng thời gian. Hãy thử lại với video đầy đủ.",
  ],
  da: [
    "Udvalgte billeder til dette forsøg",
    "Til denne redigering bruger K3 billeder og en eventuel afskrift eller analyse. K3 kan ikke høre den originale lyd fra billeder. Planen koster det samme. Lad feltet stå tomt for at bruge hele videoen.",
    "K3 lavede planen ud fra udvalgte billeder.",
    "Billederne dækker ikke hele tidslinjen. Prøv igen med hele videoen.",
  ],
  sv: [
    "Utvalda bildrutor för det här försöket",
    "Vid den här redigeringen använder K3 bildrutor och en eventuell transkribering eller analys. K3 kan inte höra originalljudet från bildrutorna. Planen kostar lika mycket. Låt vara avstängt för hela videon.",
    "K3 skapade planen från utvalda bildrutor.",
    "Bildrutorna täcker inte hela tidslinjen. Försök igen med hela videon.",
  ],
  no: [
    "Utvalgte bilder for dette forsøket",
    "For denne redigeringen bruker K3 bilder og eventuell transkripsjon eller analyse. K3 kan ikke høre originallyden fra bildene. Planen koster det samme. La valget være avslått for å bruke hele videoen.",
    "K3 lagde planen ut fra utvalgte bilder.",
    "Bildene dekker ikke hele tidslinjen. Prøv på nytt med hele videoen.",
  ],
  fi: [
    "Valitut kuvat tälle yritykselle",
    "Tässä muokkauksessa K3 käyttää kuvia ja saatavilla olevaa litterointia tai analyysia. K3 ei kuule kuvista alkuperäistä ääntä. Suunnittelu maksaa saman verran. Jätä valinta pois, jos haluat käyttää koko videota.",
    "K3 teki suunnitelman valittujen kuvien perusteella.",
    "Kuvat eivät kata koko aikajanaa. Yritä uudelleen koko videolla.",
  ],
  cs: [
    "Vybrané snímky pro tento pokus",
    "Pro tento střih K3 použije snímky a dostupný přepis nebo analýzu. Ze snímků neuslyší původní zvuk. Cena plánu se nemění. Pro celé video nechte volbu vypnutou.",
    "K3 vytvořil plán z vybraných snímků.",
    "Vybrané snímky nepokrývají celou časovou osu. Zkuste to znovu s celým videem.",
  ],
  hu: [
    "Kiválasztott képkockák erre a próbára",
    "Ehhez a vágáshoz a K3 képkockákat és az elérhető átiratot vagy elemzést használja. A képekből nem hallja az eredeti hangot. A tervezés díja változatlan. A teljes videóhoz hagyd kikapcsolva.",
    "A K3 kiválasztott képkockákból készített tervet.",
    "A képkockák nem fedik le a teljes idővonalat. Próbáld újra a teljes videóval.",
  ],
  el: [
    "Επιλεγμένα καρέ για αυτή την προσπάθεια",
    "Για αυτό το μοντάζ, το K3 χρησιμοποιεί καρέ και τυχόν διαθέσιμη μεταγραφή ή ανάλυση. Δεν ακούει τον αρχικό ήχο από τα καρέ. Το κόστος σχεδιασμού παραμένει ίδιο. Αφήστε το ανενεργό για ολόκληρο το βίντεο.",
    "Το K3 έφτιαξε το πλάνο από επιλεγμένα καρέ.",
    "Τα καρέ δεν καλύπτουν όλο το χρονολόγιο. Δοκιμάστε ξανά με ολόκληρο το βίντεο.",
  ],
  he: [
    "פריימים נבחרים לניסיון הזה",
    "בעריכה הזו K3 משתמש בפריימים ובתמלול או בניתוח הזמינים. אי אפשר לשמוע את השמע המקורי מתוך הפריימים. עלות התכנון זהה. יש להשאיר את האפשרות כבויה לשימוש בסרטון המלא.",
    "K3 יצר תוכנית מפריימים נבחרים.",
    "הפריימים שנבחרו לא כיסו את כל ציר הזמן. יש לנסות שוב עם הסרטון המלא.",
  ],
  id: [
    "Gunakan sampel bingkai untuk percobaan ini",
    "Untuk suntingan ini, K3 memakai bingkai dan transkrip atau ulasan yang tersedia. K3 tidak bisa mendengar audio asli dari bingkai. Biaya perencanaan tetap sama. Biarkan nonaktif untuk memakai video lengkap.",
    "K3 membuat rencana dari sampel bingkai.",
    "Sampel bingkai tidak mencakup seluruh linimasa. Coba lagi dengan video lengkap.",
  ],
  th: [
    "ใช้เฟรมตัวอย่างในการลองครั้งนี้",
    "การตัดต่อครั้งนี้ K3 ใช้เฟรมตัวอย่างและข้อความถอดเสียงหรือผลวิเคราะห์ที่มีอยู่ K3 ไม่ได้ยินเสียงต้นฉบับจากเฟรม ค่าวางแผนเท่าเดิม ปิดตัวเลือกนี้ไว้เพื่อใช้วิดีโอเต็ม",
    "K3 วางแผนจากเฟรมตัวอย่างแล้ว",
    "เฟรมตัวอย่างครอบคลุมไทม์ไลน์ไม่ครบ ลองอีกครั้งด้วยวิดีโอเต็ม",
  ],
};

export const frameRetryUi = Object.fromEntries(
  Object.entries(rows).map(([code, labels]) => [
    code,
    Object.fromEntries(rows.en.map((key, index) => [key, labels[index]])),
  ])
);
