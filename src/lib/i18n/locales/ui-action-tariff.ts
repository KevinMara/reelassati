import { exactProblems } from "@contracts/literal-command";
import {
  ORIGINAL_CLIP_LOCKED,
  REFERENCE_UNAVAILABLE,
} from "@contracts/editor-errors";
import { VOICE_UNAVAILABLE } from "@contracts/editor-voice-review";
import type { InterfaceLanguage } from "@contracts/interface-language";
import { CREDIT_QUOTE_CHANGED } from "@contracts/action-tariff";
import { REVISION_LABEL, REVISION_CONFLICT } from "@contracts/revision-tariff";

const copy: Record<
  InterfaceLanguage,
  [string, string, string, string, string, string, string]
> = {
  en: [
    REVISION_LABEL,
    "Standard narration · 1,000 characters",
    "This limit includes planning and paid actions. Approval mode never raises it.",
    "Standard video costs the same with or without sound. Manual editing and MP4 export use no AI credits.",
    CREDIT_QUOTE_CHANGED,
    REVISION_CONFLICT,
    VOICE_UNAVAILABLE,
  ],
  it: [
    "Piccola modifica con IA",
    "Narrazione standard · 1.000 caratteri",
    "Il limite include la pianificazione e le operazioni a pagamento. La modalità di approvazione non lo aumenta.",
    "Il video standard costa uguale con o senza audio. Il montaggio manuale e l’esportazione MP4 non usano crediti IA.",
    "Il costo in crediti è cambiato. Controlla il prezzo prima di continuare.",
    "La proposta non rispettava la piccola modifica richiesta. Non sono stati usati crediti.",
    "Scegli una voce disponibile",
  ],
  es: [
    "Pequeño ajuste con IA",
    "Narración estándar · 1.000 caracteres",
    "El límite incluye la planificación y las acciones de pago. El modo de aprobación no lo aumenta.",
    "El vídeo estándar cuesta lo mismo con o sin sonido. La edición manual y la exportación MP4 no gastan créditos de IA.",
    "El coste en créditos ha cambiado. Revisa el precio antes de continuar.",
    "La propuesta no se ajustaba al pequeño cambio solicitado. No se usaron créditos.",
    "Elige una voz disponible",
  ],
  fr: [
    "Petite retouche par IA",
    "Narration standard · 1 000 caractères",
    "Cette limite inclut la planification et les actions payantes. Le mode d’approbation ne l’augmente jamais.",
    "La vidéo standard coûte autant avec ou sans son. Le montage manuel et l’export MP4 ne consomment aucun crédit IA.",
    "Le coût en crédits a changé. Vérifiez le tarif avant de continuer.",
    "La proposition ne correspondait pas à la petite retouche demandée. Aucun crédit utilisé.",
    "Choisissez une voix disponible",
  ],
  de: [
    "Kleine KI-Änderung",
    "Standardkommentar · 1.000 Zeichen",
    "Das Limit umfasst Planung und kostenpflichtige Aktionen. Der Freigabemodus erhöht es nie.",
    "Standardvideos kosten mit und ohne Ton gleich viel. Manueller Schnitt und MP4-Export benötigen keine KI-Credits.",
    "Die Kosten haben sich geändert. Prüfe den neuen Preis, bevor du fortfährst.",
    "Der Vorschlag entsprach nicht der gewünschten kleinen Änderung. Es wurden keine Credits verbraucht.",
    "Wähle eine verfügbare Stimme",
  ],
  pt: [
    "Pequeno ajuste com IA",
    "Narração padrão · 1.000 caracteres",
    "O limite inclui o planejamento e as ações pagas. O modo de aprovação nunca o aumenta.",
    "O vídeo padrão custa o mesmo com ou sem som. A edição manual e a exportação MP4 não usam créditos de IA.",
    "O custo em créditos mudou. Confira o preço antes de continuar.",
    "A proposta não correspondia ao pequeno ajuste pedido. Nenhum crédito foi usado.",
    "Selecione uma voz disponível",
  ],
  nl: [
    "Kleine AI-aanpassing",
    "Standaardvertelling · 1.000 tekens",
    "Deze limiet omvat planning en betaalde acties. De goedkeuringsmodus verhoogt de limiet nooit.",
    "Een standaardvideo kost evenveel met of zonder geluid. Handmatig bewerken en MP4-export kosten geen AI-credits.",
    "De prijs in credits is veranderd. Controleer de nieuwe prijs voordat je verdergaat.",
    "Het voorstel kwam niet overeen met de gevraagde kleine aanpassing. Er zijn geen credits gebruikt.",
    "Kies een beschikbare stem",
  ],
  pl: [
    "Drobna zmiana z AI",
    "Standardowa narracja · 1000 znaków",
    "Limit obejmuje planowanie i płatne działania. Tryb zatwierdzania nigdy go nie zwiększa.",
    "Standardowe wideo kosztuje tyle samo z dźwiękiem i bez niego. Montaż ręczny i eksport MP4 nie zużywają kredytów AI.",
    "Koszt w kredytach się zmienił. Sprawdź cenę przed kontynuowaniem.",
    "Propozycja nie odpowiadała żądanej drobnej zmianie. Nie zużyto kredytów.",
    "Wybierz dostępny głos",
  ],
  ro: [
    "Mică ajustare cu IA",
    "Narațiune standard · 1.000 de caractere",
    "Limita include planificarea și acțiunile plătite. Modul de aprobare nu o mărește.",
    "Videoclipul standard costă la fel cu sau fără sunet. Editarea manuală și exportul MP4 nu consumă credite IA.",
    "Costul în credite s-a schimbat. Verifică prețul înainte de a continua.",
    "Propunerea nu corespundea micii modificări cerute. Nu s-au folosit credite.",
    "Alege o voce disponibilă",
  ],
  tr: [
    "Küçük yapay zekâ düzenlemesi",
    "Standart seslendirme · 1.000 karakter",
    "Sınır, planlama ve ücretli işlemleri kapsar. Onay modu bu sınırı artırmaz.",
    "Standart videonun sesli ve sessiz fiyatı aynıdır. Elle düzenleme ve MP4 dışa aktarma yapay zekâ kredisi kullanmaz.",
    "Kredi bedeli değişti. Devam etmeden önce yeni fiyatı kontrol edin.",
    "Öneri, istenen küçük değişiklikle eşleşmedi. Kredi kullanılmadı.",
    "Kullanılabilir bir ses seçin",
  ],
  uk: [
    "Невелика правка ШІ",
    "Стандартне озвучення · 1 000 символів",
    "Ліміт охоплює планування та платні дії. Режим підтвердження його не збільшує.",
    "Стандартне відео коштує однаково зі звуком і без нього. Ручний монтаж і експорт MP4 не витрачають кредити ШІ.",
    "Вартість у кредитах змінилася. Перевірте ціну перед продовженням.",
    "Пропозиція не відповідала запитаній невеликій правці. Кредити не витрачено.",
    "Виберіть доступний голос",
  ],
  ru: [
    "Небольшая правка ИИ",
    "Стандартная озвучка · 1 000 символов",
    "Лимит включает планирование и платные действия. Режим подтверждения его не увеличивает.",
    "Стандартное видео стоит одинаково со звуком и без него. Ручной монтаж и экспорт MP4 не расходуют кредиты ИИ.",
    "Стоимость в кредитах изменилась. Проверьте цену, прежде чем продолжить.",
    "Предложение не соответствовало запрошенной небольшой правке. Кредиты не израсходованы.",
    "Выберите доступный голос",
  ],
  ar: [
    "تعديل بسيط بالذكاء الاصطناعي",
    "تعليق صوتي قياسي · ١٬٠٠٠ حرف",
    "يشمل الحد التخطيط والإجراءات المدفوعة. لا يرفع وضع الموافقة هذا الحد.",
    "سعر الفيديو القياسي واحد مع الصوت أو بدونه. لا يستهلك التحرير اليدوي وتصدير MP4 أرصدة الذكاء الاصطناعي.",
    "تغيّرت التكلفة. راجع السعر الجديد قبل المتابعة.",
    "لم يطابق الاقتراح التعديل البسيط المطلوب. لم يُخصم أي رصيد.",
    "اختر صوتًا متاحًا",
  ],
  hi: [
    "एआई से छोटा बदलाव",
    "मानक वॉइसओवर · 1,000 अक्षर",
    "इस सीमा में योजना और सशुल्क काम शामिल हैं। स्वीकृति मोड यह सीमा नहीं बढ़ाता।",
    "मानक वीडियो की कीमत आवाज़ के साथ और बिना एक ही है। मैन्युअल एडिटिंग और MP4 एक्सपोर्ट में एआई क्रेडिट नहीं लगते।",
    "क्रेडिट की लागत बदल गई है। आगे बढ़ने से पहले नई कीमत जाँचें।",
    "प्रस्ताव माँगे गए छोटे बदलाव से मेल नहीं खाता था। कोई क्रेडिट खर्च नहीं हुआ।",
    "उपलब्ध आवाज़ चुनें",
  ],
  ja: [
    "AIによる小さな修正",
    "標準ナレーション · 1,000文字",
    "上限にはプラン作成と有料操作が含まれます。承認モードで上限が上がることはありません。",
    "標準動画の料金は音声の有無にかかわらず同じです。手動編集とMP4書き出しではAIクレジットを消費しません。",
    "必要なクレジット数が変わりました。続行前に料金をご確認ください。",
    "提案がご指定の小さな修正に一致しませんでした。クレジットは消費されていません。",
    "使用できる音声を選択してください",
  ],
  ko: [
    "간단한 AI 수정",
    "표준 내레이션 · 1,000자",
    "한도에는 계획 수립과 유료 작업이 포함됩니다. 승인 모드로 한도가 늘어나지 않습니다.",
    "표준 영상은 소리 유무와 관계없이 요금이 같습니다. 수동 편집과 MP4 내보내기에는 AI 크레딧이 들지 않습니다.",
    "크레딧 비용이 바뀌었습니다. 계속하기 전에 요금을 확인하세요.",
    "제안이 요청한 간단한 수정과 일치하지 않았습니다. 크레딧은 사용되지 않았습니다.",
    "사용 가능한 음성을 선택하세요",
  ],
  zh: [
    "AI 小幅修改",
    "标准旁白 · 1,000 字符",
    "限额包括规划和付费操作。审批模式不会提高限额。",
    "标准视频有声无声同价。手动剪辑和导出 MP4 不消耗 AI 点数。",
    "所需点数已变更。请在继续前核对新价格。",
    "方案不符合要求的小幅修改。未消耗点数。",
    "请选择可用的声音",
  ],
  vi: [
    "Chỉnh sửa nhỏ bằng AI",
    "Thuyết minh tiêu chuẩn · 1.000 ký tự",
    "Giới hạn này gồm lập kế hoạch và các thao tác trả phí. Chế độ duyệt không tăng giới hạn.",
    "Video tiêu chuẩn có hoặc không có âm thanh đều cùng giá. Chỉnh sửa thủ công và xuất MP4 không tốn tín dụng AI.",
    "Mức tín dụng đã thay đổi. Hãy xem lại giá trước khi tiếp tục.",
    "Đề xuất không khớp với chỉnh sửa nhỏ bạn yêu cầu. Không có tín dụng nào bị trừ.",
    "Chọn giọng có sẵn",
  ],
  da: [
    "Lille AI-rettelse",
    "Standardindtaling · 1.000 tegn",
    "Grænsen omfatter planlægning og betalte handlinger. Godkendelsestilstanden hæver den aldrig.",
    "Standardvideo koster det samme med og uden lyd. Manuel redigering og MP4-eksport bruger ingen AI-kreditter.",
    "Prisen i kreditter er ændret. Tjek den nye pris, før du fortsætter.",
    "Forslaget svarede ikke til den ønskede lille rettelse. Ingen kreditter blev brugt.",
    "Vælg en tilgængelig stemme",
  ],
  sv: [
    "Liten AI-ändring",
    "Standardberättarröst · 1 000 tecken",
    "Gränsen omfattar planering och betalda åtgärder. Godkännandeläget höjer den aldrig.",
    "Standardvideo kostar lika mycket med och utan ljud. Manuell redigering och MP4-export förbrukar inga AI-krediter.",
    "Kreditkostnaden har ändrats. Kontrollera priset innan du fortsätter.",
    "Förslaget motsvarade inte den lilla ändring du begärde. Inga krediter användes.",
    "Välj en tillgänglig röst",
  ],
  no: [
    "Liten KI-endring",
    "Standard fortellerstemme · 1 000 tegn",
    "Grensen dekker planlegging og betalte handlinger. Godkjenningsmodus øker den aldri.",
    "Standardvideo koster det samme med og uten lyd. Manuell redigering og MP4-eksport bruker ingen KI-kreditter.",
    "Prisen i kreditter er endret. Sjekk prisen før du fortsetter.",
    "Forslaget stemte ikke med den lille endringen du ba om. Ingen kreditter ble brukt.",
    "Velg en tilgjengelig stemme",
  ],
  fi: [
    "Pieni tekoälymuutos",
    "Vakiokerronta · 1 000 merkkiä",
    "Raja sisältää suunnittelun ja maksulliset toiminnot. Hyväksyntätila ei korota rajaa.",
    "Tavallinen video maksaa saman äänen kanssa ja ilman. Manuaalinen muokkaus ja MP4-vienti eivät kuluta tekoälykrediittejä.",
    "Krediittihinta muuttui. Tarkista hinta ennen jatkamista.",
    "Ehdotus ei vastannut pyydettyä pientä muutosta. Krediittejä ei käytetty.",
    "Valitse käytettävissä oleva ääni",
  ],
  cs: [
    "Drobná úprava pomocí AI",
    "Standardní komentář · 1 000 znaků",
    "Limit zahrnuje plánování i placené akce. Režim schvalování ho nezvyšuje.",
    "Standardní video stojí stejně se zvukem i bez něj. Ruční úpravy ani export MP4 nespotřebovávají kredity AI.",
    "Cena v kreditech se změnila. Než budete pokračovat, zkontrolujte ji.",
    "Návrh neodpovídal požadované drobné úpravě. Žádné kredity se neodečetly.",
    "Vyberte dostupný hlas",
  ],
  hu: [
    "Kis módosítás AI-val",
    "Normál narráció · 1 000 karakter",
    "A keret a tervezést és a fizetős műveleteket is tartalmazza. A jóváhagyási mód nem növeli.",
    "A normál videó hanggal és hang nélkül ugyanannyiba kerül. A kézi szerkesztés és az MP4-export nem fogyaszt AI-kreditet.",
    "A kreditköltség megváltozott. Folytatás előtt ellenőrizd az árat.",
    "A javaslat nem felelt meg a kért kis módosításnak. Nem használtunk fel kreditet.",
    "Válasszon elérhető hangot",
  ],
  el: [
    "Μικρή αλλαγή με AI",
    "Τυπική αφήγηση · 1.000 χαρακτήρες",
    "Το όριο περιλαμβάνει τον σχεδιασμό και τις ενέργειες επί πληρωμή. Η λειτουργία έγκρισης δεν το αυξάνει.",
    "Το τυπικό βίντεο κοστίζει το ίδιο με ή χωρίς ήχο. Η χειροκίνητη επεξεργασία και η εξαγωγή MP4 δεν καταναλώνουν μονάδες AI.",
    "Η χρέωση άλλαξε. Ελέγξτε την τιμή πριν συνεχίσετε.",
    "Η πρόταση δεν αντιστοιχούσε στη μικρή αλλαγή που ζητήσατε. Δεν χρησιμοποιήθηκαν μονάδες.",
    "Επιλέξτε μια διαθέσιμη φωνή",
  ],
  he: [
    "תיקון קטן בעזרת AI",
    "קריינות רגילה · 1,000 תווים",
    "המגבלה כוללת תכנון ופעולות בתשלום. מצב האישור לא מעלה אותה.",
    "מחיר וידאו רגיל זהה עם צליל ובלעדיו. עריכה ידנית וייצוא MP4 לא צורכים קרדיטים של AI.",
    "המחיר בקרדיטים השתנה. יש לבדוק אותו לפני שממשיכים.",
    "ההצעה לא תאמה לתיקון הקטן שהתבקש. לא נוכו קרדיטים.",
    "יש לבחור קול זמין",
  ],
  id: [
    "Revisi kecil dengan AI",
    "Narasi standar · 1.000 karakter",
    "Batas ini mencakup perencanaan dan tindakan berbayar. Mode persetujuan tidak menaikkannya.",
    "Harga video standar sama dengan atau tanpa suara. Pengeditan manual dan ekspor MP4 tidak memakai kredit AI.",
    "Biaya kredit berubah. Periksa harga sebelum melanjutkan.",
    "Usulan tidak sesuai dengan revisi kecil yang diminta. Tidak ada kredit yang terpakai.",
    "Pilih suara yang tersedia",
  ],
  th: [
    "แก้ไขเล็กน้อยด้วย AI",
    "เสียงบรรยายมาตรฐาน · 1,000 อักขระ",
    "วงเงินนี้รวมการวางแผนและการดำเนินการที่มีค่าใช้จ่าย โหมดอนุมัติจะไม่เพิ่มวงเงิน",
    "วิดีโอมาตรฐานราคาเท่ากันทั้งแบบมีและไม่มีเสียง การตัดต่อเองและการส่งออก MP4 ไม่ใช้เครดิต AI",
    "จำนวนเครดิตที่ใช้เปลี่ยนไป โปรดตรวจสอบราคาก่อนดำเนินการต่อ",
    "ข้อเสนอไม่ตรงกับการแก้ไขเล็กน้อยที่ขอ ไม่มีการหักเครดิต",
    "เลือกเสียงที่ใช้ได้",
  ],
};

const literal: Record<InterfaceLanguage, [string, string, string]> = {
  en: [exactProblems.volume, exactProblems.label, exactProblems.caption],
  it: [
    "Seleziona una clip sbloccata con audio attivo e imposta il volume tra 0 e 200%.",
    "Seleziona un titolo sbloccato e scrivi un nuovo testo compatibile con il suo carattere.",
    "Scegli un intervallo senza sottotitoli e inserisci il nuovo testo.",
  ],
  es: [
    "Selecciona un clip desbloqueado con audio activo y ajusta el volumen entre el 0 y el 200 %.",
    "Selecciona un título desbloqueado e introduce un texto compatible con su tipografía.",
    "Elige un intervalo sin subtítulos e introduce el nuevo texto.",
  ],
  fr: [
    "Sélectionnez un seul clip déverrouillé avec le son activé et réglez le volume entre 0 et 200 %.",
    "Sélectionnez un titre déverrouillé et saisissez un nouveau texte compatible avec sa police.",
    "Choisissez une plage sans sous-titres et saisissez le nouveau texte.",
  ],
  de: [
    "Wähle einen entsperrten Clip mit aktivem Ton und stelle die Lautstärke auf 0 bis 200 % ein.",
    "Wähle einen entsperrten Titel und gib neuen Text ein, den die Schriftart unterstützt.",
    "Wähle einen Bereich ohne Untertitel und gib den neuen Text ein.",
  ],
  pt: [
    "Selecione um clipe desbloqueado com áudio ativo e ajuste o volume entre 0 e 200%.",
    "Selecione um título desbloqueado e insira um novo texto compatível com a fonte.",
    "Escolha um intervalo sem legendas e insira o novo texto.",
  ],
  nl: [
    "Kies één ontgrendelde clip met geluid aan en stel het volume in op 0–200%.",
    "Kies een ontgrendelde titel en voer nieuwe tekst in die het lettertype ondersteunt.",
    "Kies een bereik zonder ondertitels en voer de nieuwe tekst in.",
  ],
  pl: [
    "Wybierz jeden odblokowany klip z włączonym dźwiękiem i ustaw głośność na 0–200%.",
    "Wybierz odblokowany tytuł i wpisz nowy tekst obsługiwany przez jego czcionkę.",
    "Wybierz przedział bez napisów i wpisz nowy tekst.",
  ],
  ro: [
    "Selectează un clip deblocat cu sunet activ și setează volumul între 0 și 200%.",
    "Selectează un titlu deblocat și introdu un text nou compatibil cu fontul său.",
    "Alege un interval fără subtitrări și introdu textul nou.",
  ],
  tr: [
    "Sesi açık, kilitsiz bir klip seçip ses düzeyini %0–200 arasında ayarlayın.",
    "Kilitsiz bir başlık seçin ve yazı tipinin desteklediği yeni metni girin.",
    "Altyazısız bir aralık seçin ve yeni metni girin.",
  ],
  uk: [
    "Виберіть один розблокований кліп з увімкненим звуком і задайте гучність від 0 до 200%.",
    "Виберіть розблокований заголовок і введіть новий текст, який підтримує його шрифт.",
    "Виберіть проміжок без субтитрів і введіть новий текст.",
  ],
  ru: [
    "Выберите один разблокированный клип с включённым звуком и задайте громкость от 0 до 200%.",
    "Выберите разблокированный заголовок и введите новый текст, который поддерживает его шрифт.",
    "Выберите интервал без субтитров и введите новый текст.",
  ],
  ar: [
    "اختر مقطعًا واحدًا غير مقفل مع صوت نشط واضبط مستوى الصوت بين 0 و200٪.",
    "اختر عنوانًا غير مقفل وأدخل نصًا جديدًا يدعمه خط العنوان.",
    "اختر فترة خالية من الترجمة وأدخل النص الجديد.",
  ],
  hi: [
    "चालू ऑडियो वाली एक अनलॉक क्लिप चुनें और वॉल्यूम 0 से 200% के बीच रखें।",
    "एक अनलॉक शीर्षक चुनें और ऐसा नया टेक्स्ट डालें जिसे उसका फ़ॉन्ट दिखा सके।",
    "बिना कैप्शन वाली अवधि चुनें और नया टेक्स्ट डालें।",
  ],
  ja: [
    "音声が有効でロックされていないクリップを1つ選び、音量を0～200%に設定してください。",
    "ロックされていないタイトルを1つ選び、そのフォントで表示できる新しいテキストを入力してください。",
    "字幕のない区間を1つ選び、新しいテキストを入力してください。",
  ],
  ko: [
    "소리가 켜져 있고 잠기지 않은 클립 하나를 선택한 후 볼륨을 0~200%로 설정하세요.",
    "잠기지 않은 제목 하나를 선택하고 해당 글꼴이 지원하는 새 텍스트를 입력하세요.",
    "자막이 없는 구간을 선택하고 새 텍스트를 입력하세요.",
  ],
  zh: [
    "选择一个已解锁且声音已开启的片段，将音量设为 0–200%。",
    "选择一个已解锁的标题，输入该字体支持的新文字。",
    "选择一段没有字幕的时间范围，输入新文字。",
  ],
  vi: [
    "Chọn một đoạn phim đã mở khóa có âm thanh đang bật rồi đặt âm lượng từ 0 đến 200%.",
    "Chọn một tiêu đề đã mở khóa rồi nhập văn bản mới mà phông chữ đó hỗ trợ.",
    "Chọn một khoảng chưa có phụ đề và nhập văn bản mới.",
  ],
  da: [
    "Vælg ét ulåst klip med lyd slået til, og indstil lydstyrken til 0–200 %.",
    "Vælg en ulåst titel, og skriv ny tekst, som skrifttypen understøtter.",
    "Vælg et tidsrum uden undertekster, og skriv den nye tekst.",
  ],
  sv: [
    "Välj ett olåst klipp med ljudet på och ställ in volymen på 0–200 %.",
    "Välj en olåst titel och skriv ny text som stöds av teckensnittet.",
    "Välj ett intervall utan undertexter och skriv den nya texten.",
  ],
  no: [
    "Velg ett ulåst klipp med lyd på og sett volumet til 0–200 %.",
    "Velg en ulåst tittel og skriv inn ny tekst som skrifttypen støtter.",
    "Velg et tidsrom uten undertekster og skriv inn den nye teksten.",
  ],
  fi: [
    "Valitse yksi lukitsematon leike, jonka ääni on käytössä, ja aseta äänenvoimakkuudeksi 0–200 %.",
    "Valitse lukitsematon otsikko ja kirjoita uusi teksti, jota sen fontti tukee.",
    "Valitse aikaväli, jossa ei ole tekstitystä, ja kirjoita uusi teksti.",
  ],
  cs: [
    "Vyberte jeden odemčený klip se zapnutým zvukem a nastavte hlasitost na 0–200 %.",
    "Vyberte odemčený titulek a zadejte nový text podporovaný jeho písmem.",
    "Vyberte úsek bez titulků a zadejte nový text.",
  ],
  hu: [
    "Válassz egy feloldott klipet bekapcsolt hanggal, majd állítsd a hangerőt 0 és 200% közé.",
    "Válassz egy feloldott címet, és írj be a betűtípus által támogatott új szöveget.",
    "Válassz egy felirat nélküli szakaszt, és írd be az új szöveget.",
  ],
  el: [
    "Επιλέξτε ένα ξεκλείδωτο κλιπ με ενεργό ήχο και ορίστε την ένταση από 0 έως 200%.",
    "Επιλέξτε έναν ξεκλείδωτο τίτλο και εισαγάγετε νέο κείμενο που υποστηρίζει η γραμματοσειρά του.",
    "Επιλέξτε ένα διάστημα χωρίς υπότιτλους και εισαγάγετε το νέο κείμενο.",
  ],
  he: [
    "יש לבחור קליפ אחד לא נעול עם שמע פעיל ולהגדיר עוצמה בין 0 ל־200%.",
    "יש לבחור כותרת לא נעולה ולהזין טקסט חדש שהגופן שלה תומך בו.",
    "יש לבחור טווח זמן ללא כתוביות ולהזין את הטקסט החדש.",
  ],
  id: [
    "Pilih satu klip yang tidak dikunci dengan audio aktif dan atur volume ke 0–200%.",
    "Pilih judul yang tidak dikunci dan masukkan teks baru yang didukung oleh font tersebut.",
    "Pilih rentang tanpa takarir dan masukkan teks baru.",
  ],
  th: [
    "เลือกคลิปที่ไม่ได้ล็อกและเปิดเสียงอยู่หนึ่งคลิป แล้วปรับระดับเสียงเป็น 0–200%",
    "เลือกชื่อเรื่องที่ไม่ได้ล็อกหนึ่งรายการ แล้วป้อนข้อความใหม่ที่แบบอักษรรองรับ",
    "เลือกช่วงที่ไม่มีคำบรรยายแล้วป้อนข้อความใหม่",
  ],
};

const rejections: Record<InterfaceLanguage, [string, string]> = {
  en: [REFERENCE_UNAVAILABLE, ORIGINAL_CLIP_LOCKED],
  it: [
    "Un file di riferimento non è disponibile.",
    "Sblocca la clip originale per continuare la modifica.",
  ],
  es: [
    "Un archivo de referencia no está disponible.",
    "Desbloquea el clip original para continuar la edición.",
  ],
  fr: [
    "Un fichier de référence est indisponible.",
    "Déverrouillez le clip d’origine pour poursuivre le montage.",
  ],
  de: [
    "Eine Referenzdatei ist nicht verfügbar.",
    "Entsperre den ursprünglichen Clip, um die Bearbeitung fortzusetzen.",
  ],
  pt: [
    "Um arquivo de referência está indisponível.",
    "Desbloqueie o clipe original para continuar a edição.",
  ],
  nl: [
    "Een referentiebestand is niet beschikbaar.",
    "Ontgrendel de oorspronkelijke clip om verder te bewerken.",
  ],
  pl: [
    "Plik referencyjny jest niedostępny.",
    "Odblokuj oryginalny klip, aby kontynuować edycję.",
  ],
  ro: [
    "Un fișier de referință nu este disponibil.",
    "Deblochează clipul original pentru a continua editarea.",
  ],
  tr: [
    "Bir referans dosyası kullanılamıyor.",
    "Düzenlemeye devam etmek için orijinal klibin kilidini açın.",
  ],
  uk: [
    "Файл зразка недоступний.",
    "Розблокуйте початковий кліп, щоб продовжити редагування.",
  ],
  ru: [
    "Файл образца недоступен.",
    "Разблокируйте исходный клип, чтобы продолжить монтаж.",
  ],
  ar: [
    "أحد الملفات المرجعية غير متاح.",
    "ألغِ قفل المقطع الأصلي لمتابعة التعديل.",
  ],
  hi: [
    "एक संदर्भ फ़ाइल उपलब्ध नहीं है।",
    "यह संपादन जारी रखने के लिए मूल क्लिप को अनलॉक करें।",
  ],
  ja: [
    "参照ファイルを利用できません。",
    "編集を続けるには元のクリップのロックを解除してください。",
  ],
  ko: [
    "참조 파일을 사용할 수 없습니다.",
    "편집을 계속하려면 원본 클립의 잠금을 해제하세요.",
  ],
  zh: ["有个参考文件不可用。", "请解锁原始片段以继续编辑。"],
  vi: [
    "Một tệp tham khảo không khả dụng.",
    "Mở khóa đoạn phim gốc để tiếp tục chỉnh sửa.",
  ],
  da: [
    "En referencefil er ikke tilgængelig.",
    "Lås det oprindelige klip op for at fortsætte redigeringen.",
  ],
  sv: [
    "En referensfil är inte tillgänglig.",
    "Lås upp det ursprungliga klippet för att fortsätta redigera.",
  ],
  no: [
    "En referansefil er ikke tilgjengelig.",
    "Lås opp det opprinnelige klippet for å fortsette redigeringen.",
  ],
  fi: [
    "Viitetiedosto ei ole käytettävissä.",
    "Jatka muokkausta avaamalla alkuperäisen leikkeen lukitus.",
  ],
  cs: [
    "Referenční soubor není dostupný.",
    "Chcete-li pokračovat v úpravách, odemkněte původní klip.",
  ],
  hu: [
    "Egy referenciafájl nem érhető el.",
    "A szerkesztés folytatásához oldd fel az eredeti klip zárolását.",
  ],
  el: [
    "Ένα αρχείο αναφοράς δεν είναι διαθέσιμο.",
    "Ξεκλειδώστε το αρχικό κλιπ για να συνεχίσετε την επεξεργασία.",
  ],
  he: [
    "קובץ עזר אינו זמין.",
    "יש לבטל את נעילת הקליפ המקורי כדי להמשיך בעריכה.",
  ],
  id: [
    "Salah satu file referensi tidak tersedia.",
    "Buka kunci klip asli untuk melanjutkan pengeditan.",
  ],
  th: ["ไฟล์อ้างอิงไม่พร้อมใช้งาน", "ปลดล็อกคลิปต้นฉบับเพื่อแก้ไขต่อ"],
};

export const actionTariffUi = Object.fromEntries(
  Object.entries(copy).map(([code, labels]) => [
    code,
    Object.fromEntries([
      ...copy.en.map((key, index) => [key, labels[index]]),
      ...rejections.en.map((key, index) => [
        key,
        rejections[code as InterfaceLanguage][index],
      ]),
      ...literal.en.map((key, index) => [
        key,
        literal[code as InterfaceLanguage][index],
      ]),
    ]),
  ])
);
