import { editorControlUi } from "./ui-editor-controls";
import { editorStyleCardUi } from "./ui-editor-style-cards";
import { editorModelPickerUi } from "./ui-editor-model-picker";
import { editorColorUi } from "./ui-editor-color";
import { projectCopyUi } from "./ui-project-copy";
import type { InterfaceLanguage } from "@contracts/interface-language";

// Interface copy for the redesigned editor. Rows follow these explicit source keys.
const keys = [
  "Add a reference or time range",
  "Add footage, captions, graphics and color here. Select a timeline item to adjust it.",
  "Add lines manually or transcribe the selected media locally.",
  "Adjustments remain editable and are included in export. Lost focus and clipped detail cannot be reconstructed by color controls.",
  "All files",
  "All sources",
  "Any time",
  "Ask Reel to optimize",
  "Auto-edit",
  "Auto-edit activity",
  "Build your editing language",
  "Building your edit",
  "Choose a direction, or let the footage guide the edit.",
  "Choose a finished video and connected account, then review the post before publishing.",
  "Choose an editing direction or save reusable captions, graphics and looks. A style adapts to each video's content.",
  "Close guide",
  "Could not save the position.",
  "Date added",
  "Describe a change or start Auto-edit. Use + for references and time ranges, @ for tasks, and the brain for effort and extras.",
  "Describe your goal and audience, then shape the script before producing media or opening an edit.",
  "Download credits",
  "Drag and trim clips here. Resize the panels to fit your workflow. Changes can be undone.",
  "Drop files here to create a new project, or choose files.",
  "Edit ready",
  "Edit section",
  "Editing model",
  "Editing style",
  "Find sections",
  "Find what to improve",
  "Free media · no AI credits",
  "Fullscreen preview",
  "Generated",
  "Hide media panel",
  "K3.1 Pro",
  "Keep every decision editable",
  "Keep navigation open",
  "Last 24 hours",
  "Last edited",
  "Light and color",
  "Maximum",
  "Maximum effort · extras within the approved allowance",
  "Maximum spends more time checking the edit. Extras follow your approval setting and credit limit.",
  "Media credits",
  "Media source",
  "Meet Reel",
  "Name A–Z",
  "New folder",
  "New project",
  "No eligible stock found. Try a more specific search.",
  "No folder",
  "No matching projects",
  "Oldest first",
  "One home for your media",
  "One visual language. Adapted to every video.",
  "Organize files in folders and filter by source, type or date. Your uploads stay separate from stock.",
  "Pin to keep the sidebar open. Unpin to expand it on hover.",
  "Prepare your release",
  "Project status",
  "Reel effort",
  "Reel effort and extras",
  "Reel modes",
  "Reel stock",
  "Reset color",
  "Review options",
  "Review timestamped evidence, strengths and improvements. Optimize opens an editable brief in the editor.",
  "Save a finished edit, caption treatment, graphic or look from the editor. Your templates appear here.",
  "Save section",
  "Save {{name}}",
  "Saved to Reel stock.",
  "Search projects",
  "Search stock",
  "Search stock…",
  "Section end",
  "Section start",
  "Select footage on the timeline to adjust its color.",
  "Show media panel",
  "Snap",
  "Snap clips to nearby edges",
  "Sort projects",
  "Sound effects",
  "Start with a clear idea",
  "Stock import failed.",
  "Stock search failed.",
  "Stock type",
  "Stop",
  "Story",
  "Style library",
  "Styles",
  "Supporting shots",
  "Time range",
  "Transcribe locally · free",
  "Unpin navigation",
  "Upload to create a project",
  "Uploaded",
  "Use range",
  "Video sections",
  "Volume for {{kind}} {{number}}",
  "Wikimedia Commons and Openverse · CC0, public domain or CC BY. Keep the listed attribution when publishing.",
  "Your media and tools",
];

const startFromTimeline: Record<string, string> = {
  it: "Inizia da una timeline",
  es: "Empezar desde una secuencia",
  fr: "Partir d’une séquence",
  de: "Mit einer Sequenz beginnen",
  pt: "Começar com uma sequência",
  nl: "Begin met een tijdlijn",
  pl: "Zacznij od osi czasu",
  ro: "Pornește de la o secvență",
  tr: "Bir zaman çizelgesiyle başla",
  uk: "Почати з монтажної шкали",
  ru: "Начать с монтажной шкалы",
  ar: "البدء من مخطط زمني",
  hi: "टाइमलाइन से शुरू करें",
  ja: "タイムラインから作成",
  ko: "타임라인으로 시작",
  zh: "从时间线开始",
  vi: "Bắt đầu từ dòng thời gian",
  da: "Start med en tidslinje",
  sv: "Börja med en tidslinje",
  no: "Start med en tidslinje",
  fi: "Aloita aikajanalta",
  cs: "Začít z časové osy",
  hu: "Kezdés idővonalból",
  el: "Έναρξη από χρονογραμμή",
  he: "התחלה מציר זמן",
  id: "Mulai dari linimasa",
  th: "เริ่มจากไทม์ไลน์",
};
const sectionConflict: Record<string, string> = {
  it: "Questa sezione è cambiata durante la modifica. Riaprila per usare la versione aggiornata.",
  es: "Esta sección cambió mientras la editabas. Ábrela de nuevo para usar la versión actualizada.",
  fr: "Cette section a changé pendant votre modification. Rouvrez-la pour utiliser la dernière version.",
  de: "Dieser Abschnitt wurde während deiner Bearbeitung geändert. Öffne ihn erneut, um die aktuelle Version zu verwenden.",
  pt: "Esta secção mudou durante a edição. Volte a abri-la para usar a versão atualizada.",
  nl: "Deze sectie is tijdens je bewerking gewijzigd. Open haar opnieuw voor de nieuwste versie.",
  pl: "Ta sekcja zmieniła się podczas edycji. Otwórz ją ponownie, aby użyć najnowszej wersji.",
  ro: "Această secțiune s-a schimbat în timpul editării. Redeschide-o pentru a folosi ultima versiune.",
  tr: "Bu bölüm siz düzenlerken değişti. Güncel sürümü kullanmak için yeniden açın.",
  uk: "Цей розділ змінився під час редагування. Відкрийте його знову, щоб використати нову версію.",
  ru: "Этот раздел изменился во время редактирования. Откройте его заново, чтобы использовать новую версию.",
  ar: "تغير هذا القسم أثناء تحريره. أعد فتحه لاستخدام أحدث نسخة.",
  hi: "संपादन के दौरान यह खंड बदल गया। नवीनतम संस्करण इस्तेमाल करने के लिए इसे फिर खोलें।",
  ja: "編集中にこのセクションが変更されました。開き直して最新の内容を使用してください。",
  ko: "편집 중 이 구간이 변경되었습니다. 최신 버전을 사용하려면 다시 여세요.",
  zh: "此章节在编辑期间已发生更改。请重新打开以使用最新版本。",
  vi: "Phân đoạn này đã thay đổi khi bạn chỉnh sửa. Mở lại để dùng phiên bản mới nhất.",
  da: "Dette afsnit blev ændret, mens du redigerede det. Åbn det igen for at bruge den nyeste version.",
  sv: "Avsnittet ändrades medan du redigerade det. Öppna det igen för att använda den senaste versionen.",
  no: "Denne delen ble endret mens du redigerte den. Åpne den på nytt for å bruke nyeste versjon.",
  fi: "Osio muuttui muokkauksen aikana. Avaa se uudelleen käyttääksesi uusinta versiota.",
  cs: "Tato sekce se během úprav změnila. Otevřete ji znovu pro použití nejnovější verze.",
  hu: "Ez a szakasz szerkesztés közben megváltozott. Nyisd meg újra a legfrissebb változathoz.",
  el: "Η ενότητα άλλαξε ενώ την επεξεργαζόσασταν. Ανοίξτε τη ξανά για να χρησιμοποιήσετε τη νέα έκδοση.",
  he: "המקטע השתנה במהלך העריכה. פתחו אותו מחדש כדי להשתמש בגרסה העדכנית.",
  id: "Bagian ini berubah saat Anda mengeditnya. Buka kembali untuk menggunakan versi terbaru.",
  th: "ส่วนนี้เปลี่ยนไประหว่างที่คุณแก้ไข โปรดเปิดใหม่เพื่อใช้เวอร์ชันล่าสุด",
};

// Estimate labels the projected spoken duration in Scripts and Video.
const creationCopy: Record<InterfaceLanguage, [string, string]> = {
  en: ["Estimate", "The project could not be created."],
  it: ["Stima", "Impossibile creare il progetto."],
  es: ["Estimación", "No se pudo crear el proyecto."],
  fr: ["Estimation", "Impossible de créer le projet."],
  de: ["Schätzung", "Das Projekt konnte nicht erstellt werden."],
  pt: ["Estimativa", "Não foi possível criar o projeto."],
  nl: ["Schatting", "Het project kon niet worden gemaakt."],
  pl: ["Szacowany czas", "Nie udało się utworzyć projektu."],
  ro: ["Estimare", "Proiectul nu a putut fi creat."],
  tr: ["Tahmin", "Proje oluşturulamadı."],
  uk: ["Орієнтовний час", "Не вдалося створити проєкт."],
  ru: ["Примерное время", "Не удалось создать проект."],
  ar: ["المدة التقديرية", "تعذر إنشاء المشروع."],
  hi: ["अनुमान", "प्रोजेक्ट नहीं बनाया जा सका।"],
  ja: ["目安", "プロジェクトを作成できませんでした。"],
  ko: ["예상 시간", "프로젝트를 만들 수 없습니다."],
  zh: ["预计时长", "无法创建项目。"],
  vi: ["Ước tính", "Không thể tạo dự án."],
  da: ["Anslået tid", "Projektet kunne ikke oprettes."],
  sv: ["Beräknad tid", "Det gick inte att skapa projektet."],
  no: ["Anslått tid", "Kunne ikke opprette prosjektet."],
  fi: ["Arvio", "Projektin luominen epäonnistui."],
  cs: ["Odhad", "Projekt se nepodařilo vytvořit."],
  hu: ["Becsült idő", "Nem sikerült létrehozni a projektet."],
  el: ["Εκτίμηση", "Δεν ήταν δυνατή η δημιουργία του έργου."],
  he: ["הערכת זמן", "לא ניתן היה ליצור את הפרויקט."],
  id: ["Perkiraan", "Proyek tidak dapat dibuat."],
  th: ["เวลาโดยประมาณ", "ไม่สามารถสร้างโปรเจกต์ได้"],
};

export const editorRedesignUi: Record<string, Record<string, string>> = {};
// Proper names remain unchanged in every interface language.
function add(language: string, text: string) {
  const row = text.trim().split("\n");
  if (row.length !== keys.length)
    throw new Error(
      "Editor locale length mismatch: " + language + " " + row.length
    );
  const [estimate, projectError] = creationCopy[language as InterfaceLanguage];
  editorRedesignUi[language] = {
    Estimate: estimate,
    "The project could not be created.": projectError,
    ...Object.fromEntries(keys.map((key, index) => [key, row[index]])),
    ...editorControlUi[language as InterfaceLanguage],
    ...editorStyleCardUi[language as InterfaceLanguage],
    ...editorModelPickerUi[language as InterfaceLanguage],
    ...editorColorUi[language as InterfaceLanguage],
    ...projectCopyUi(language as InterfaceLanguage),
    "Start from a timeline": startFromTimeline[language],
    "This section changed while you were editing it. Reopen it to use the latest version.":
      sectionConflict[language],
  };
}
add(
  "ar",
  `
إضافة مرجع أو نطاق زمني
أضف اللقطات والترجمة والرسومات والألوان هنا. حدد عنصراً في المخطط الزمني لضبطه.
أضف السطور يدوياً أو فرّغ الوسائط المحددة على جهازك.
تظل التعديلات قابلة للتحرير وتُضمّن في التصدير. لا تستعيد أدوات اللون التفاصيل الضبابية أو المفقودة.
كل الملفات
كل المصادر
كل التواريخ
اطلب من Reel التحسين
مونتاج تلقائي
نشاط المونتاج التلقائي
ابنِ لغتك في المونتاج
جارٍ إعداد المونتاج
اختر اتجاهاً أو دع اللقطات تقود المونتاج.
اختر فيديو مكتملاً وحساباً متصلاً، ثم راجع المنشور قبل نشره.
اختر اتجاه المونتاج أو احفظ ترجمة ورسومات ومظاهر لإعادة استخدامها. يتكيف الأسلوب مع محتوى كل فيديو.
إغلاق الدليل
تعذر حفظ الموضع.
تاريخ الإضافة
صف تغييراً أو ابدأ المونتاج التلقائي. استخدم + للمراجع والنطاقات، و@ للمهام، ورمز الدماغ لجهد التفكير والإضافات.
صف هدفك وجمهورك، ثم طوّر النص قبل إنتاج الوسائط أو فتح مونتاج.
تنزيل بيانات النسب
اسحب المقاطع وقصّرها هنا. غيّر أحجام اللوحات لتناسب عملك. يمكن التراجع عن التغييرات.
أفلت الملفات هنا لإنشاء مشروع، أو اختر ملفات.
المونتاج جاهز
تحرير القسم
نموذج المونتاج
أسلوب المونتاج
العثور على الأقسام
اكتشف ما يمكن تحسينه
وسائط مجانية · بلا رصيد ذكاء اصطناعي
معاينة بملء الشاشة
مولّدة
إخفاء لوحة الوسائط
K3.1 Pro
أبقِ كل قرار قابلاً للتعديل
إبقاء التنقل مفتوحاً
آخر 24 ساعة
آخر تعديل
الإضاءة والألوان
أقصى
أقصى جهد · إضافات ضمن الحد المعتمد
يقضي الجهد الأقصى وقتاً أطول في مراجعة المونتاج. تتبع الإضافات موافقتك وحد الرصيد.
بيانات نسب الوسائط
مصدر الوسائط
تعرّف على Reel
الاسم أ–ي
مجلد جديد
مشروع جديد
لم يتم العثور على وسائط مخزنية مؤهلة. جرّب بحثاً أكثر تحديداً.
بلا مجلد
لا توجد مشاريع مطابقة
الأقدم أولاً
مكان واحد لوسائطك
لغة بصرية واحدة. تتكيف مع كل فيديو.
نظّم الملفات في مجلدات وصفّها حسب المصدر أو النوع أو التاريخ. تبقى تحميلاتك منفصلة عن الوسائط المخزنية.
ثبّت الشريط الجانبي لإبقائه مفتوحاً. ألغِ التثبيت لتوسيعه عند تمرير المؤشر.
حضّر للنشر
حالة المشروع
جهد Reel
جهد Reel والإضافات
أوضاع Reel
Reel stock
إعادة ضبط اللون
مراجعة الخيارات
راجع الملاحظات المؤقتة ونقاط القوة والتحسينات. يفتح التحسين موجزاً قابلاً للتعديل في المحرر.
احفظ مونتاجاً مكتملاً أو نمط ترجمة أو رسماً أو مظهراً من المحرر. ستظهر قوالبك هنا.
حفظ القسم
حفظ {{name}}
تم الحفظ في Reel stock.
البحث في المشاريع
البحث في الوسائط المخزنية
البحث في الوسائط المخزنية…
نهاية القسم
بداية القسم
حدد لقطات على المخطط الزمني لضبط لونها.
إظهار لوحة الوسائط
محاذاة
محاذاة المقاطع مع الحواف القريبة
ترتيب المشاريع
مؤثرات صوتية
ابدأ بفكرة واضحة
فشل استيراد الوسائط المخزنية.
فشل البحث في الوسائط المخزنية.
نوع الوسائط المخزنية
إيقاف
القصة
مكتبة الأساليب
الأساليب
لقطات داعمة
نطاق زمني
تفريغ على الجهاز · مجاني
إلغاء تثبيت التنقل
حمّل لإنشاء مشروع
محمّلة
استخدام النطاق
أقسام الفيديو
مستوى صوت {{kind}} {{number}}
Wikimedia Commons وOpenverse · CC0 أو ملكية عامة أو CC BY. احتفظ بنسبة العمل المذكورة عند النشر.
وسائطك وأدواتك
`
);
add(
  "hi",
  `
संदर्भ या समय सीमा जोड़ें
यहाँ फ़ुटेज, उपशीर्षक, ग्राफ़िक्स और रंग जोड़ें। समायोजन के लिए टाइमलाइन का आइटम चुनें।
पंक्तियाँ खुद जोड़ें या चुने हुए मीडिया का डिवाइस पर लिप्यंतरण करें।
समायोजन संपादन योग्य रहते हैं और निर्यात में शामिल होते हैं। रंग नियंत्रण धुँधले या खोए हुए विवरण वापस नहीं ला सकते।
सभी फ़ाइलें
सभी स्रोत
सभी तारीखें
Reel से बेहतर करने को कहें
स्वचालित संपादन
स्वचालित संपादन की गतिविधि
अपनी संपादन भाषा बनाएँ
आपका संपादन बन रहा है
दिशा चुनें या फ़ुटेज को संपादन का मार्ग तय करने दें।
तैयार वीडियो और जुड़ा खाता चुनें, फिर प्रकाशित करने से पहले पोस्ट की समीक्षा करें।
संपादन की दिशा चुनें या दोबारा इस्तेमाल के लिए उपशीर्षक, ग्राफ़िक्स और लुक सहेजें। शैली हर वीडियो की सामग्री के अनुसार ढलती है।
गाइड बंद करें
स्थिति सहेजी नहीं जा सकी।
जोड़ने की तारीख
बदलाव लिखें या स्वचालित संपादन शुरू करें। संदर्भ और समय सीमा के लिए +, कार्यों के लिए @ और विचार स्तर व अतिरिक्त सामग्री के लिए मस्तिष्क चिह्न इस्तेमाल करें।
लक्ष्य और दर्शक बताएँ, फिर मीडिया बनाने या संपादन खोलने से पहले स्क्रिप्ट तैयार करें।
श्रेय डाउनलोड करें
यहाँ क्लिप खींचें और काटें। अपने काम के अनुसार पैनल का आकार बदलें। बदलाव पूर्ववत किए जा सकते हैं।
प्रोजेक्ट बनाने के लिए फ़ाइलें यहाँ छोड़ें या फ़ाइलें चुनें।
संपादन तैयार है
खंड संपादित करें
संपादन मॉडल
संपादन शैली
खंड खोजें
सुधार की जगह खोजें
मुफ़्त मीडिया · कोई AI क्रेडिट नहीं
पूर्ण स्क्रीन पूर्वावलोकन
जनरेट किया गया
मीडिया पैनल छिपाएँ
K3.1 Pro
हर निर्णय संपादन योग्य रखें
नेविगेशन खुला रखें
पिछले 24 घंटे
पिछला संपादन
रोशनी और रंग
अधिकतम
अधिकतम विचार स्तर · अतिरिक्त सामग्री स्वीकृत सीमा में
अधिकतम स्तर संपादन की जाँच में अधिक समय लगाता है। अतिरिक्त सामग्री आपकी अनुमति और क्रेडिट सीमा का पालन करती है।
मीडिया का श्रेय
मीडिया स्रोत
Reel से परिचय
नाम A–Z
नया फ़ोल्डर
नया प्रोजेक्ट
उपयुक्त स्टॉक मीडिया नहीं मिला। अधिक सटीक खोज आज़माएँ।
कोई फ़ोल्डर नहीं
कोई मेल खाता प्रोजेक्ट नहीं
सबसे पुराने पहले
आपके मीडिया के लिए एक जगह
एक दृश्य भाषा। हर वीडियो के अनुसार।
फ़ाइलें फ़ोल्डरों में रखें और स्रोत, प्रकार या तारीख से छाँटें। आपके अपलोड स्टॉक से अलग रहते हैं।
साइडबार खुला रखने के लिए पिन करें। कर्सर ले जाने पर खोलने के लिए पिन हटाएँ।
प्रकाशन तैयार करें
प्रोजेक्ट स्थिति
Reel का विचार स्तर
Reel का विचार स्तर और अतिरिक्त सामग्री
Reel मोड
Reel stock
रंग रीसेट करें
विकल्पों की समीक्षा करें
समय सहित अवलोकन, खूबियाँ और सुधार देखें। अनुकूलन संपादक में संपादन योग्य निर्देश खोलता है।
संपादक से तैयार संपादन, उपशीर्षक शैली, ग्राफ़िक या लुक सहेजें। आपके टेम्पलेट यहाँ दिखेंगे।
खंड सहेजें
{{name}} सहेजें
Reel stock में सहेजा गया।
प्रोजेक्ट खोजें
स्टॉक मीडिया खोजें
स्टॉक मीडिया खोजें…
खंड का अंत
खंड की शुरुआत
रंग बदलने के लिए टाइमलाइन पर फ़ुटेज चुनें।
मीडिया पैनल दिखाएँ
स्नैप
क्लिप को पास के किनारों से जोड़ें
प्रोजेक्ट क्रमबद्ध करें
ध्वनि प्रभाव
एक स्पष्ट विचार से शुरू करें
स्टॉक आयात विफल रहा।
स्टॉक खोज विफल रही।
स्टॉक प्रकार
रोकें
कहानी
शैली लाइब्रेरी
शैलियाँ
सहायक दृश्य
समय सीमा
डिवाइस पर लिप्यंतरण · मुफ़्त
नेविगेशन का पिन हटाएँ
प्रोजेक्ट बनाने के लिए अपलोड करें
अपलोड किया गया
सीमा इस्तेमाल करें
वीडियो के खंड
{{kind}} {{number}} की आवाज़
Wikimedia Commons और Openverse · CC0, सार्वजनिक डोमेन या CC BY। प्रकाशित करते समय दिया गया श्रेय बनाए रखें।
आपका मीडिया और उपकरण
`
);
add(
  "id",
  `
Tambahkan referensi atau rentang waktu
Tambahkan rekaman, takarir, grafis, dan warna di sini. Pilih item linimasa untuk menyesuaikannya.
Tambahkan baris secara manual atau transkripsikan media terpilih di perangkat.
Penyesuaian tetap dapat diedit dan disertakan dalam ekspor. Kontrol warna tidak dapat memulihkan detail buram atau yang hilang.
Semua berkas
Semua sumber
Semua tanggal
Minta Reel mengoptimalkan
Edit otomatis
Aktivitas edit otomatis
Bangun bahasa penyuntingan Anda
Membuat edit Anda
Pilih arah atau biarkan rekaman memandu penyuntingan.
Pilih video jadi dan akun terhubung, lalu tinjau postingan sebelum menerbitkan.
Pilih arah penyuntingan atau simpan takarir, grafis, dan tampilan untuk digunakan kembali. Gaya menyesuaikan isi setiap video.
Tutup panduan
Posisi tidak dapat disimpan.
Tanggal ditambahkan
Jelaskan perubahan atau mulai edit otomatis. Gunakan + untuk referensi dan rentang, @ untuk tugas, serta ikon otak untuk upaya berpikir dan tambahan.
Jelaskan tujuan dan audiens, lalu susun naskah sebelum membuat media atau membuka edit.
Unduh atribusi
Seret dan pangkas klip di sini. Sesuaikan ukuran panel dengan alur kerja. Perubahan dapat diurungkan.
Letakkan berkas di sini untuk membuat proyek atau pilih berkas.
Edit siap
Edit bagian
Model penyuntingan
Gaya penyuntingan
Temukan bagian
Temukan hal yang perlu diperbaiki
Media gratis · tanpa kredit AI
Pratinjau layar penuh
Dihasilkan
Sembunyikan panel media
K3.1 Pro
Pastikan setiap keputusan tetap dapat diedit
Biarkan navigasi terbuka
24 jam terakhir
Terakhir diedit
Cahaya dan warna
Maksimal
Upaya maksimal · tambahan dalam batas yang disetujui
Upaya maksimal memeriksa edit lebih lama. Tambahan mengikuti persetujuan dan batas kredit Anda.
Atribusi media
Sumber media
Kenali Reel
Nama A–Z
Folder baru
Proyek baru
Tidak ada media stok yang memenuhi syarat. Coba pencarian lebih spesifik.
Tanpa folder
Tidak ada proyek yang cocok
Terlama dahulu
Satu tempat untuk media Anda
Satu bahasa visual. Disesuaikan untuk setiap video.
Atur berkas dalam folder dan saring berdasarkan sumber, jenis, atau tanggal. Unggahan Anda terpisah dari stok.
Sematkan bilah samping agar tetap terbuka. Lepas sematan agar terbuka saat penunjuk diarahkan.
Siapkan penerbitan
Status proyek
Upaya Reel
Upaya dan tambahan Reel
Mode Reel
Reel stock
Atur ulang warna
Tinjau opsi
Tinjau pengamatan bertanda waktu, kekuatan, dan perbaikan. Optimalkan membuka arahan yang dapat diedit di editor.
Simpan edit jadi, gaya takarir, grafis, atau tampilan dari editor. Templat Anda akan muncul di sini.
Simpan bagian
Simpan {{name}}
Disimpan ke Reel stock.
Cari proyek
Cari media stok
Cari media stok…
Akhir bagian
Awal bagian
Pilih rekaman di linimasa untuk menyesuaikan warnanya.
Tampilkan panel media
Lekatkan
Lekatkan klip ke tepi terdekat
Urutkan proyek
Efek suara
Mulai dengan ide yang jelas
Impor stok gagal.
Pencarian stok gagal.
Jenis stok
Hentikan
Cerita
Pustaka gaya
Gaya
Rekaman pendukung
Rentang waktu
Transkripsikan di perangkat · gratis
Lepas sematan navigasi
Unggah untuk membuat proyek
Diunggah
Gunakan rentang
Bagian video
Volume untuk {{kind}} {{number}}
Wikimedia Commons dan Openverse · CC0, domain publik, atau CC BY. Pertahankan atribusi yang tercantum saat menerbitkan.
Media dan alat Anda
`
);
add(
  "th",
  `
เพิ่มข้อมูลอ้างอิงหรือช่วงเวลา
เพิ่มฟุตเทจ คำบรรยาย กราฟิก และสีที่นี่ เลือกรายการบนไทม์ไลน์เพื่อปรับแต่ง
เพิ่มข้อความเองหรือถอดเสียงสื่อที่เลือกบนอุปกรณ์
การปรับแต่งยังแก้ไขได้และรวมอยู่ในไฟล์ส่งออก การปรับสีไม่สามารถคืนรายละเอียดที่เบลอหรือสูญหายได้
ไฟล์ทั้งหมด
แหล่งที่มาทั้งหมด
ทุกวันที่
ขอให้ Reel ปรับปรุง
ตัดต่ออัตโนมัติ
กิจกรรมการตัดต่ออัตโนมัติ
สร้างภาษาการตัดต่อของคุณ
กำลังสร้างงานตัดต่อ
เลือกแนวทางหรือให้ฟุตเทจนำทางการตัดต่อ
เลือกวิดีโอที่เสร็จแล้วและบัญชีที่เชื่อมต่อ จากนั้นตรวจสอบโพสต์ก่อนเผยแพร่
เลือกแนวทางการตัดต่อหรือบันทึกคำบรรยาย กราฟิก และลุคไว้ใช้ซ้ำ สไตล์จะปรับให้เข้ากับเนื้อหาของแต่ละวิดีโอ
ปิดคำแนะนำ
บันทึกตำแหน่งไม่ได้
วันที่เพิ่ม
อธิบายการเปลี่ยนแปลงหรือเริ่มตัดต่ออัตโนมัติ ใช้ + สำหรับข้อมูลอ้างอิงและช่วงเวลา @ สำหรับงาน และไอคอนสมองสำหรับระดับการคิดและส่วนเสริม
อธิบายเป้าหมายและผู้ชม แล้วพัฒนาสคริปต์ก่อนสร้างสื่อหรือเปิดงานตัดต่อ
ดาวน์โหลดเครดิต
ลากและตัดคลิปที่นี่ ปรับขนาดแผงให้เหมาะกับงาน ย้อนกลับการเปลี่ยนแปลงได้
วางไฟล์ที่นี่เพื่อสร้างโปรเจกต์ใหม่ หรือเลือกไฟล์
งานตัดต่อพร้อมแล้ว
แก้ไขส่วน
โมเดลตัดต่อ
สไตล์ตัดต่อ
ค้นหาส่วน
ค้นหาจุดที่ควรปรับปรุง
สื่อฟรี · ไม่ใช้เครดิต AI
ดูตัวอย่างเต็มหน้าจอ
สร้างแล้ว
ซ่อนแผงสื่อ
K3.1 Pro
ให้ทุกการตัดสินใจยังแก้ไขได้
เปิดเมนูนำทางค้างไว้
24 ชั่วโมงที่ผ่านมา
แก้ไขล่าสุด
แสงและสี
สูงสุด
ระดับการคิดสูงสุด · ส่วนเสริมอยู่ในวงเงินที่อนุมัติ
ระดับสูงสุดใช้เวลาตรวจงานตัดต่อนานขึ้น ส่วนเสริมเป็นไปตามการอนุมัติและวงเงินเครดิตของคุณ
เครดิตสื่อ
แหล่งที่มาของสื่อ
รู้จัก Reel
ชื่อ A–Z
โฟลเดอร์ใหม่
โปรเจกต์ใหม่
ไม่พบสื่อสต็อกที่เข้าเกณฑ์ ลองค้นหาให้เฉพาะเจาะจงขึ้น
ไม่มีโฟลเดอร์
ไม่มีโปรเจกต์ที่ตรงกัน
เก่าที่สุดก่อน
ที่เดียวสำหรับสื่อของคุณ
ภาษาภาพเดียว ปรับให้เข้ากับทุกวิดีโอ
จัดไฟล์ในโฟลเดอร์และกรองตามแหล่งที่มา ประเภท หรือวันที่ ไฟล์ที่อัปโหลดยังคงแยกจากสต็อก
ปักหมุดแถบด้านข้างเพื่อเปิดค้างไว้ ถอนหมุดเพื่อขยายเมื่อวางเมาส์
เตรียมเผยแพร่
สถานะโปรเจกต์
ระดับการคิดของ Reel
ระดับการคิดและส่วนเสริมของ Reel
โหมด Reel
Reel stock
รีเซ็ตสี
ตรวจสอบตัวเลือก
ตรวจสอบข้อสังเกตที่มีเวลา จุดแข็ง และสิ่งที่ควรปรับปรุง การปรับปรุงจะเปิดบรีฟที่แก้ไขได้ในตัวตัดต่อ
บันทึกงานตัดต่อที่เสร็จแล้ว สไตล์คำบรรยาย กราฟิก หรือลุคจากตัวตัดต่อ เทมเพลตของคุณจะแสดงที่นี่
บันทึกส่วน
บันทึก {{name}}
บันทึกใน Reel stock แล้ว
ค้นหาโปรเจกต์
ค้นหาสื่อสต็อก
ค้นหาสื่อสต็อก…
จุดสิ้นสุดของส่วน
จุดเริ่มต้นของส่วน
เลือกฟุตเทจบนไทม์ไลน์เพื่อปรับสี
แสดงแผงสื่อ
สแนป
จัดคลิปให้ติดขอบที่ใกล้เคียง
เรียงโปรเจกต์
เอฟเฟกต์เสียง
เริ่มจากไอเดียที่ชัดเจน
นำเข้าสื่อสต็อกไม่สำเร็จ
ค้นหาสื่อสต็อกไม่สำเร็จ
ประเภทสต็อก
หยุด
เรื่องราว
คลังสไตล์
สไตล์
ภาพประกอบเสริม
ช่วงเวลา
ถอดเสียงบนอุปกรณ์ · ฟรี
ถอนหมุดเมนูนำทาง
อัปโหลดเพื่อสร้างโปรเจกต์
อัปโหลดแล้ว
ใช้ช่วงเวลา
ส่วนของวิดีโอ
ระดับเสียงสำหรับ {{kind}} {{number}}
Wikimedia Commons และ Openverse · CC0 สาธารณสมบัติ หรือ CC BY โปรดคงการระบุที่มาที่แจ้งไว้เมื่อเผยแพร่
สื่อและเครื่องมือของคุณ
`
);
add(
  "ja",
  `
参考素材または時間範囲を追加
映像、字幕、グラフィック、色調整を追加します。タイムラインの項目を選ぶと調整できます。
行を手動で追加するか、選択したメディアを端末内で文字起こしします。
調整は後から編集でき、書き出しにも反映されます。色調整でピンぼけや失われた細部は復元できません。
すべてのファイル
すべての提供元
すべての期間
Reelに最適化を依頼
自動編集
自動編集の進行状況
自分の編集表現をつくる
編集中
方向性を選ぶか、映像に合わせて編集します。
完成した動画と連携済みアカウントを選び、公開前に投稿を確認します。
編集方針を選ぶか、再利用できる字幕、グラフィック、ルックを保存します。スタイルは各動画の内容に合わせて変化します。
ガイドを閉じる
位置を保存できませんでした。
追加日
変更を説明するか、自動編集を開始します。+で参考素材や時間範囲、@でタスク、脳アイコンで思考量や追加素材を設定します。
目的と視聴者を説明し、素材制作や編集を始める前に台本を練ります。
クレジットをダウンロード
ここでクリップをドラッグしてトリミングします。パネルのサイズは作業に合わせて変更できます。変更は元に戻せます。
ファイルをここにドロップするか選択して、新しいプロジェクトを作成します。
編集完了
セクションを編集
編集モデル
編集スタイル
セクションを検出
改善点を見つける
無料素材 · AIクレジット不要
全画面プレビュー
生成済み
メディアパネルを隠す
K3.1 Pro
すべての判断を後から編集可能に
ナビゲーションを開いたままにする
過去24時間
最終編集日
明るさと色
最大
最大思考量 · 承認済みの上限内で追加素材を使用
最大思考量では編集の確認により多くの時間をかけます。追加素材は承認設定とクレジット上限に従います。
素材クレジット
素材の提供元
Reelを知る
名前 A–Z
新しいフォルダー
新しいプロジェクト
利用条件に合う素材が見つかりませんでした。より具体的な語句で検索してください。
フォルダーなし
一致するプロジェクトなし
古い順
素材をひとつの場所に
ひとつの映像表現を、動画ごとに最適化。
ファイルをフォルダーに整理し、提供元、種類、日付で絞り込みます。自分のアップロードとストック素材は分かれています。
サイドバーを固定すると開いたままになります。固定を解除すると、ポインターを重ねたときに開きます。
公開の準備
プロジェクトの状態
Reelの思考量
Reelの思考量と追加素材
Reelのモード
Reel stock
色をリセット
設定を確認
タイムスタンプ付きの観察、長所、改善点を確認します。最適化を選ぶと編集画面で変更可能な指示書が開きます。
完成した編集、字幕デザイン、グラフィック、ルックを編集画面から保存します。テンプレートはここに表示されます。
セクションを保存
{{name}}を保存
Reel stockに保存しました。
プロジェクトを検索
ストック素材を検索
ストック素材を検索…
セクションの終了
セクションの開始
色を調整する映像をタイムラインで選択してください。
メディアパネルを表示
スナップ
クリップを近くの端に吸着
プロジェクトを並べ替え
効果音
明確なアイデアから始める
ストック素材を取り込めませんでした。
ストック素材を検索できませんでした。
ストック素材の種類
停止
ストーリー
スタイルライブラリ
スタイル
補足映像
時間範囲
端末内で文字起こし · 無料
ナビゲーションの固定を解除
アップロードしてプロジェクトを作成
アップロード済み
範囲を使用
動画のセクション
{{kind}} {{number}}の音量
Wikimedia CommonsとOpenverse · CC0、パブリックドメイン、CC BYの素材です。公開時は記載のクレジットを保持してください。
メディアとツール
`
);
add(
  "zh",
  `
添加参考素材或时间范围
在此添加视频、字幕、图形和调色。选择时间轴项目即可调整。
手动添加文本，或在本机转录所选媒体。
调整始终可编辑，并会应用到导出结果。调色无法还原模糊或丢失的细节。
所有文件
所有来源
所有日期
让Reel优化
自动剪辑
自动剪辑进度
建立自己的剪辑语言
正在制作剪辑
选择方向，或让素材引导剪辑。
选择成片和已关联的账号，发布前检查帖子。
选择剪辑方向，或保存可复用的字幕、图形和风格。风格会适应每个视频的内容。
关闭指南
无法保存位置。
添加日期
描述修改或启动自动剪辑。用+添加参考素材和时间范围，用@选择任务，用大脑图标设置思考量和附加素材。
描述目标和受众，然后在制作媒体或打开剪辑前完善脚本。
下载署名信息
在此拖动和修剪片段。按工作习惯调整面板大小。更改可以撤销。
将文件拖到这里，或选择文件以创建新项目。
剪辑已就绪
编辑章节
剪辑模型
剪辑风格
查找章节
发现改进之处
免费素材 · 不消耗AI点数
全屏预览
已生成
隐藏媒体面板
K3.1 Pro
让每项决定保持可编辑
保持导航栏展开
过去24小时
上次编辑
光线与色彩
最高
最高思考量 · 附加素材不超过已批准的额度
最高思考量会花更多时间检查剪辑。附加素材遵循你的批准设置和点数上限。
媒体署名
媒体来源
认识Reel
名称 A–Z
新建文件夹
新建项目
未找到符合条件的库存素材。请尝试更具体的搜索。
无文件夹
没有匹配的项目
最早优先
所有媒体的统一归处
一种视觉语言，适配每个视频。
将文件整理到文件夹，并按来源、类型或日期筛选。你的上传内容与库存素材分开存放。
固定侧边栏可使其保持展开。取消固定后，悬停即可展开。
准备发布
项目状态
Reel思考量
Reel思考量和附加素材
Reel模式
Reel stock
重置颜色
检查选项
查看带时间戳的观察、优点和改进建议。优化会在编辑器中打开可编辑的需求说明。
从编辑器保存成片、字幕样式、图形或视觉效果。你的模板会显示在这里。
保存章节
保存{{name}}
已保存到Reel stock。
搜索项目
搜索库存素材
搜索库存素材…
章节结束
章节开始
在时间轴上选择素材以调整颜色。
显示媒体面板
吸附
将片段吸附到附近边缘
项目排序
音效
从清晰的想法开始
库存素材导入失败。
库存素材搜索失败。
库存素材类型
停止
故事
风格库
风格
辅助镜头
时间范围
本机转录 · 免费
取消固定导航栏
上传以创建项目
已上传
使用范围
视频章节
{{kind}} {{number}}的音量
Wikimedia Commons和Openverse · CC0、公有领域或CC BY。发布时请保留所列的署名信息。
你的媒体与工具
`
);
add(
  "ko",
  `
참고 자료 또는 시간 범위 추가
영상, 자막, 그래픽, 색상을 여기서 추가하세요. 타임라인 항목을 선택하면 조정할 수 있습니다.
직접 문장을 추가하거나 선택한 미디어를 기기에서 전사하세요.
조정은 편집 가능한 상태로 유지되며 내보내기에 반영됩니다. 색상 조절로 흐리거나 손실된 세부를 복원할 수는 없습니다.
모든 파일
모든 출처
모든 날짜
Reel에 최적화 요청
자동 편집
자동 편집 진행 상황
나만의 편집 언어 만들기
편집본 제작 중
방향을 선택하거나 영상에 맞게 편집하세요.
완성된 영상과 연결된 계정을 선택한 다음 게시 전에 내용을 검토하세요.
편집 방향을 선택하거나 재사용할 자막, 그래픽, 룩을 저장하세요. 스타일은 각 영상의 내용에 맞게 조정됩니다.
가이드 닫기
위치를 저장할 수 없습니다.
추가한 날짜
변경 사항을 설명하거나 자동 편집을 시작하세요. +는 참고 자료와 시간 범위, @는 작업, 뇌 아이콘은 사고 수준과 추가 자료를 설정합니다.
목표와 시청자를 설명하고 미디어 제작이나 편집 시작 전에 대본을 다듬으세요.
출처 정보 다운로드
여기서 클립을 끌고 다듬으세요. 작업에 맞게 패널 크기를 조정하세요. 변경은 취소할 수 있습니다.
파일을 여기에 놓거나 선택해 새 프로젝트를 만드세요.
편집 완료
구간 편집
편집 모델
편집 스타일
구간 찾기
개선할 점 찾기
무료 미디어 · AI 크레딧 없음
전체 화면 미리보기
생성됨
미디어 패널 숨기기
K3.1 Pro
모든 결정을 편집 가능하게 유지
탐색 메뉴 열어 두기
지난 24시간
마지막 편집
빛과 색상
최대
최대 사고 수준 · 승인된 한도 내 추가 자료
최대 수준은 편집 검토에 더 많은 시간을 씁니다. 추가 자료는 승인 설정과 크레딧 한도를 따릅니다.
미디어 출처 정보
미디어 출처
Reel 알아보기
이름 A–Z
새 폴더
새 프로젝트
조건에 맞는 스톡 미디어가 없습니다. 더 구체적으로 검색하세요.
폴더 없음
일치하는 프로젝트 없음
오래된 순
미디어를 위한 한 공간
하나의 시각 언어를 모든 영상에 맞게.
파일을 폴더로 정리하고 출처, 유형, 날짜로 필터링하세요. 업로드한 자료는 스톡과 분리됩니다.
사이드바를 고정하면 열린 상태가 유지됩니다. 고정을 풀면 마우스를 올릴 때 펼쳐집니다.
게시 준비
프로젝트 상태
Reel 사고 수준
Reel 사고 수준과 추가 자료
Reel 모드
Reel stock
색상 초기화
옵션 검토
시간이 표시된 관찰, 강점, 개선점을 검토하세요. 최적화는 편집기에서 수정 가능한 지침을 엽니다.
편집기에서 완성된 편집, 자막 스타일, 그래픽 또는 룩을 저장하세요. 템플릿은 여기에 표시됩니다.
구간 저장
{{name}} 저장
Reel stock에 저장했습니다.
프로젝트 검색
스톡 미디어 검색
스톡 미디어 검색…
구간 끝
구간 시작
색상을 조정할 영상을 타임라인에서 선택하세요.
미디어 패널 표시
스냅
클립을 가까운 가장자리에 맞추기
프로젝트 정렬
효과음
명확한 아이디어로 시작하기
스톡 가져오기에 실패했습니다.
스톡 검색에 실패했습니다.
스톡 유형
중지
스토리
스타일 라이브러리
스타일
보조 영상
시간 범위
기기에서 전사 · 무료
탐색 메뉴 고정 해제
업로드하여 프로젝트 만들기
업로드됨
범위 사용
영상 구간
{{kind}} {{number}} 볼륨
Wikimedia Commons 및 Openverse · CC0, 퍼블릭 도메인 또는 CC BY. 게시할 때 표시된 출처 정보를 유지하세요.
미디어와 도구
`
);
add(
  "vi",
  `
Thêm tham chiếu hoặc khoảng thời gian
Thêm cảnh quay, phụ đề, đồ họa và màu sắc tại đây. Chọn mục trên dòng thời gian để điều chỉnh.
Thêm dòng thủ công hoặc chép lời nội dung đã chọn ngay trên thiết bị.
Các điều chỉnh vẫn sửa được và có trong bản xuất. Điều khiển màu không thể khôi phục chi tiết mờ hoặc đã mất.
Tất cả tệp
Tất cả nguồn
Mọi ngày
Nhờ Reel tối ưu
Dựng tự động
Hoạt động dựng tự động
Xây dựng ngôn ngữ dựng của bạn
Đang dựng video
Chọn hướng đi hoặc để cảnh quay dẫn dắt bản dựng.
Chọn video hoàn chỉnh và tài khoản đã kết nối, rồi kiểm tra bài đăng trước khi xuất bản.
Chọn hướng dựng hoặc lưu phụ đề, đồ họa và diện mạo để dùng lại. Phong cách thích ứng với nội dung từng video.
Đóng hướng dẫn
Không thể lưu vị trí.
Ngày thêm
Mô tả thay đổi hoặc bắt đầu dựng tự động. Dùng + cho tham chiếu và khoảng thời gian, @ cho tác vụ và biểu tượng não cho mức suy nghĩ và nội dung thêm.
Mô tả mục tiêu và khán giả, rồi hoàn thiện kịch bản trước khi tạo nội dung hoặc mở bản dựng.
Tải thông tin ghi công
Kéo và cắt clip tại đây. Đổi kích thước bảng theo cách làm việc của bạn. Có thể hoàn tác thay đổi.
Thả tệp vào đây để tạo dự án hoặc chọn tệp.
Bản dựng đã sẵn sàng
Sửa phân đoạn
Mô hình dựng
Phong cách dựng
Tìm phân đoạn
Tìm điểm cần cải thiện
Nội dung miễn phí · không tốn tín dụng AI
Xem trước toàn màn hình
Đã tạo
Ẩn bảng nội dung
K3.1 Pro
Giữ mọi quyết định có thể chỉnh sửa
Giữ điều hướng mở
24 giờ qua
Sửa gần nhất
Ánh sáng và màu sắc
Tối đa
Mức suy nghĩ tối đa · nội dung thêm trong hạn mức đã duyệt
Mức tối đa dành thêm thời gian kiểm tra bản dựng. Nội dung thêm tuân theo phê duyệt và giới hạn tín dụng của bạn.
Ghi công nội dung
Nguồn nội dung
Làm quen với Reel
Tên A–Z
Thư mục mới
Dự án mới
Không tìm thấy tư liệu có sẵn phù hợp. Hãy tìm cụ thể hơn.
Không có thư mục
Không có dự án phù hợp
Cũ nhất trước
Một nơi cho nội dung của bạn
Một ngôn ngữ hình ảnh. Thích ứng với từng video.
Sắp xếp tệp vào thư mục và lọc theo nguồn, loại hoặc ngày. Nội dung tải lên được tách khỏi tư liệu có sẵn.
Ghim thanh bên để giữ mở. Bỏ ghim để mở rộng khi di chuột qua.
Chuẩn bị xuất bản
Trạng thái dự án
Mức suy nghĩ của Reel
Mức suy nghĩ và nội dung thêm của Reel
Chế độ Reel
Reel stock
Đặt lại màu
Xem lại tùy chọn
Xem quan sát có mốc thời gian, điểm mạnh và cải thiện. Tối ưu mở bản yêu cầu có thể sửa trong trình dựng.
Lưu bản dựng hoàn chỉnh, kiểu phụ đề, đồ họa hoặc diện mạo từ trình dựng. Mẫu của bạn sẽ xuất hiện ở đây.
Lưu phân đoạn
Lưu {{name}}
Đã lưu vào Reel stock.
Tìm dự án
Tìm tư liệu có sẵn
Tìm tư liệu có sẵn…
Kết thúc phân đoạn
Bắt đầu phân đoạn
Chọn cảnh quay trên dòng thời gian để chỉnh màu.
Hiện bảng nội dung
Bắt dính
Bắt dính clip vào cạnh gần đó
Sắp xếp dự án
Hiệu ứng âm thanh
Bắt đầu từ ý tưởng rõ ràng
Nhập tư liệu thất bại.
Tìm tư liệu thất bại.
Loại tư liệu
Dừng
Câu chuyện
Thư viện phong cách
Phong cách
Cảnh bổ trợ
Khoảng thời gian
Chép lời trên thiết bị · miễn phí
Bỏ ghim điều hướng
Tải lên để tạo dự án
Đã tải lên
Dùng khoảng này
Phân đoạn video
Âm lượng cho {{kind}} {{number}}
Wikimedia Commons và Openverse · CC0, phạm vi công cộng hoặc CC BY. Giữ thông tin ghi công đã nêu khi xuất bản.
Nội dung và công cụ của bạn
`
);
add(
  "uk",
  `
Додати референс або часовий діапазон
Додавайте тут відео, субтитри, графіку й колір. Виберіть елемент таймлайна для налаштування.
Додайте рядки вручну або розшифруйте вибрані медіа локально.
Налаштування залишаються редагованими й потрапляють до експорту. Колір не відновить розмиті або втрачені деталі.
Усі файли
Усі джерела
Будь-яка дата
Попросити Reel оптимізувати
Автоматичний монтаж
Перебіг автоматичного монтажу
Створіть власну мову монтажу
Створення монтажу
Виберіть напрям або дозвольте матеріалу визначити монтаж.
Виберіть готове відео й підключений обліковий запис, а потім перевірте допис перед публікацією.
Виберіть напрям монтажу або збережіть багаторазові субтитри, графіку й оформлення. Стиль адаптується до вмісту кожного відео.
Закрити посібник
Не вдалося зберегти позицію.
Дата додавання
Опишіть зміну або почніть автоматичний монтаж. + додає референси й діапазони, @ — завдання, а мозок налаштовує ретельність і доповнення.
Опишіть мету й аудиторію, а потім опрацюйте сценарій перед створенням медіа або відкриттям монтажу.
Завантажити відомості про авторів
Перетягуйте й обрізайте кліпи тут. Змінюйте розміри панелей під свою роботу. Зміни можна скасувати.
Перетягніть файли сюди для створення проєкту або виберіть файли.
Монтаж готовий
Редагувати розділ
Модель монтажу
Стиль монтажу
Знайти розділи
Знайти можливості покращення
Безкоштовні медіа · без кредитів ШІ
Повноекранний перегляд
Згенеровані
Приховати панель медіа
K3.1 Pro
Залишайте кожне рішення редагованим
Тримати навігацію відкритою
Останні 24 години
Останнє редагування
Світло й колір
Максимальна
Максимальна ретельність · доповнення в межах схваленого ліміту
Максимальна ретельність витрачає більше часу на перевірку монтажу. Доповнення враховують ваше схвалення та ліміт кредитів.
Автори медіа
Джерело медіа
Знайомство з Reel
Назва А–Я
Нова папка
Новий проєкт
Відповідних стокових медіа немає. Спробуйте точніший пошук.
Без папки
Відповідних проєктів немає
Спочатку найстаріші
Одне місце для ваших медіа
Одна візуальна мова. Адаптована до кожного відео.
Групуйте файли в папках і фільтруйте за джерелом, типом або датою. Ваші завантаження відокремлені від стоку.
Закріпіть бічну панель, щоб залишити її відкритою. Відкріпіть, щоб розгортати наведенням.
Підготуйте публікацію
Стан проєкту
Ретельність Reel
Ретельність Reel і доповнення
Режими Reel
Reel stock
Скинути колір
Переглянути параметри
Перегляньте спостереження з часовими мітками, сильні сторони й покращення. Оптимізація відкриває редаговане завдання в редакторі.
Збережіть у редакторі готовий монтаж, стиль субтитрів, графіку або оформлення. Ваші шаблони з’являться тут.
Зберегти розділ
Зберегти {{name}}
Збережено в Reel stock.
Шукати проєкти
Шукати стокові медіа
Шукати стокові медіа…
Кінець розділу
Початок розділу
Виберіть матеріал на таймлайні для налаштування кольору.
Показати панель медіа
Прив’язування
Прив’язувати кліпи до близьких країв
Сортувати проєкти
Звукові ефекти
Почніть із чіткої ідеї
Не вдалося імпортувати сток.
Помилка пошуку стоку.
Тип стоку
Зупинити
Історія
Бібліотека стилів
Стилі
Допоміжні кадри
Часовий діапазон
Розшифрувати локально · безкоштовно
Відкріпити навігацію
Завантажте файли для створення проєкту
Завантажені
Використати діапазон
Розділи відео
Гучність {{kind}} {{number}}
Wikimedia Commons та Openverse · CC0, суспільне надбання або CC BY. Зберігайте зазначене авторство під час публікації.
Ваші медіа та інструменти
`
);
add(
  "ru",
  `
Добавить референс или временной диапазон
Добавляйте здесь видео, субтитры, графику и цвет. Выберите элемент таймлайна для настройки.
Добавьте строки вручную или расшифруйте выбранные медиа локально.
Настройки остаются редактируемыми и включаются в экспорт. Цвет не восстановит размытые или потерянные детали.
Все файлы
Все источники
Любая дата
Попросить Reel оптимизировать
Автоматический монтаж
Ход автоматического монтажа
Создайте свой язык монтажа
Создание монтажа
Выберите направление или позвольте материалу определить монтаж.
Выберите готовое видео и подключённый аккаунт, затем проверьте запись перед публикацией.
Выберите направление монтажа или сохраните многоразовые субтитры, графику и оформление. Стиль адаптируется к содержимому каждого видео.
Закрыть руководство
Не удалось сохранить положение.
Дата добавления
Опишите изменение или начните автоматический монтаж. + добавляет референсы и диапазоны, @ — задачи, а мозг настраивает тщательность и дополнения.
Опишите цель и аудиторию, затем доработайте сценарий до создания медиа или открытия монтажа.
Скачать сведения об авторах
Перетаскивайте и обрезайте клипы здесь. Меняйте размеры панелей под свою работу. Изменения можно отменить.
Перетащите файлы сюда для создания проекта или выберите файлы.
Монтаж готов
Изменить раздел
Модель монтажа
Стиль монтажа
Найти разделы
Найти возможности улучшения
Бесплатные медиа · без кредитов ИИ
Полноэкранный просмотр
Сгенерированные
Скрыть панель медиа
K3.1 Pro
Каждое решение остаётся редактируемым
Держать навигацию открытой
Последние 24 часа
Последнее изменение
Свет и цвет
Максимальная
Максимальная тщательность · дополнения в пределах одобренного лимита
Максимальная тщательность уделяет больше времени проверке монтажа. Дополнения учитывают ваше одобрение и лимит кредитов.
Авторы медиа
Источник медиа
Знакомство с Reel
Название А–Я
Новая папка
Новый проект
Подходящих стоковых медиа нет. Попробуйте более точный поиск.
Без папки
Подходящих проектов нет
Сначала старые
Одно место для ваших медиа
Один визуальный язык. Адаптированный к каждому видео.
Группируйте файлы в папках и фильтруйте по источнику, типу или дате. Ваши загрузки отделены от стока.
Закрепите боковую панель, чтобы держать её открытой. Открепите для раскрытия при наведении.
Подготовьте публикацию
Статус проекта
Тщательность Reel
Тщательность Reel и дополнения
Режимы Reel
Reel stock
Сбросить цвет
Проверить параметры
Просмотрите наблюдения с временными метками, сильные стороны и улучшения. Оптимизация открывает редактируемое задание в редакторе.
Сохраните в редакторе готовый монтаж, стиль субтитров, графику или оформление. Ваши шаблоны появятся здесь.
Сохранить раздел
Сохранить {{name}}
Сохранено в Reel stock.
Искать проекты
Искать стоковые медиа
Искать стоковые медиа…
Конец раздела
Начало раздела
Выберите материал на таймлайне для настройки цвета.
Показать панель медиа
Привязка
Привязывать клипы к ближайшим краям
Сортировать проекты
Звуковые эффекты
Начните с ясной идеи
Не удалось импортировать сток.
Ошибка поиска стока.
Тип стока
Остановить
История
Библиотека стилей
Стили
Дополнительные кадры
Временной диапазон
Расшифровать локально · бесплатно
Открепить навигацию
Загрузите файлы для создания проекта
Загруженные
Использовать диапазон
Разделы видео
Громкость {{kind}} {{number}}
Wikimedia Commons и Openverse · CC0, общественное достояние или CC BY. Сохраняйте указанное авторство при публикации.
Ваши медиа и инструменты
`
);
add(
  "el",
  `
Προσθήκη αναφοράς ή χρονικού εύρους
Προσθέστε εδώ πλάνα, υπότιτλους, γραφικά και χρώμα. Επιλέξτε στοιχείο στο χρονολόγιο για προσαρμογή.
Προσθέστε γραμμές χειροκίνητα ή μεταγράψτε τα επιλεγμένα μέσα τοπικά.
Οι ρυθμίσεις παραμένουν επεξεργάσιμες και εξάγονται. Το χρώμα δεν ανακτά θολές ή χαμένες λεπτομέρειες.
Όλα τα αρχεία
Όλες οι πηγές
Οποιαδήποτε ημερομηνία
Ζητήστε βελτιστοποίηση από το Reel
Αυτόματο μοντάζ
Δραστηριότητα αυτόματου μοντάζ
Δημιουργήστε τη γλώσσα μοντάζ σας
Δημιουργία μοντάζ
Επιλέξτε κατεύθυνση ή αφήστε το υλικό να καθοδηγήσει το μοντάζ.
Επιλέξτε ολοκληρωμένο βίντεο και συνδεδεμένο λογαριασμό και ελέγξτε την ανάρτηση πριν τη δημοσίευση.
Επιλέξτε κατεύθυνση μοντάζ ή αποθηκεύστε επαναχρησιμοποιήσιμους υπότιτλους, γραφικά και όψεις. Το στιλ προσαρμόζεται στο περιεχόμενο κάθε βίντεο.
Κλείσιμο οδηγού
Δεν ήταν δυνατή η αποθήκευση θέσης.
Ημερομηνία προσθήκης
Περιγράψτε αλλαγή ή ξεκινήστε αυτόματο μοντάζ. Χρησιμοποιήστε + για αναφορές και εύρη, @ για εργασίες και τον εγκέφαλο για προσπάθεια και πρόσθετα.
Περιγράψτε στόχο και κοινό και διαμορφώστε το σενάριο πριν την παραγωγή μέσων ή το άνοιγμα μοντάζ.
Λήψη αναφορών δημιουργών
Σύρετε και περικόψτε κλιπ εδώ. Προσαρμόστε τα πάνελ στη δουλειά σας. Οι αλλαγές αναιρούνται.
Αποθέστε αρχεία εδώ για νέο έργο ή επιλέξτε αρχεία.
Το μοντάζ είναι έτοιμο
Επεξεργασία ενότητας
Μοντέλο μοντάζ
Στιλ μοντάζ
Εύρεση ενοτήτων
Βρείτε τι να βελτιώσετε
Δωρεάν μέσα · χωρίς μονάδες AI
Προεπισκόπηση πλήρους οθόνης
Δημιουργημένα
Απόκρυψη πάνελ μέσων
K3.1 Pro
Κάθε απόφαση παραμένει επεξεργάσιμη
Διατήρηση πλοήγησης ανοιχτής
Τελευταίες 24 ώρες
Τελευταία επεξεργασία
Φως και χρώμα
Μέγιστη
Μέγιστη προσπάθεια · πρόσθετα εντός εγκεκριμένου ορίου
Η μέγιστη προσπάθεια ελέγχει περισσότερο το μοντάζ. Τα πρόσθετα ακολουθούν την έγκριση και το όριο μονάδων σας.
Δημιουργοί μέσων
Πηγή μέσων
Γνωρίστε το Reel
Όνομα Α–Ω
Νέος φάκελος
Νέο έργο
Δεν βρέθηκαν κατάλληλα μέσα αρχείου. Δοκιμάστε πιο συγκεκριμένη αναζήτηση.
Χωρίς φάκελο
Κανένα αντίστοιχο έργο
Παλαιότερα πρώτα
Ένα μέρος για τα μέσα σας
Μία οπτική γλώσσα. Προσαρμοσμένη σε κάθε βίντεο.
Οργανώστε αρχεία σε φακέλους και φιλτράρετε ανά πηγή, τύπο ή ημερομηνία. Οι μεταφορτώσεις σας παραμένουν χωριστές από το αρχείο.
Καρφιτσώστε την πλαϊνή μπάρα για να μένει ανοιχτή. Ξεκαρφιτσώστε για άνοιγμα με το ποντίκι.
Προετοιμάστε τη δημοσίευση
Κατάσταση έργου
Προσπάθεια Reel
Προσπάθεια και πρόσθετα Reel
Λειτουργίες Reel
Reel stock
Επαναφορά χρώματος
Έλεγχος επιλογών
Δείτε παρατηρήσεις με χρονικές σημάνσεις, δυνατά σημεία και βελτιώσεις. Η βελτιστοποίηση ανοίγει επεξεργάσιμες οδηγίες στον επεξεργαστή.
Αποθηκεύστε έτοιμο μοντάζ, στιλ υποτίτλων, γραφικό ή όψη από τον επεξεργαστή. Τα πρότυπά σας εμφανίζονται εδώ.
Αποθήκευση ενότητας
Αποθήκευση {{name}}
Αποθηκεύτηκε στο Reel stock.
Αναζήτηση έργων
Αναζήτηση μέσων αρχείου
Αναζήτηση μέσων αρχείου…
Τέλος ενότητας
Αρχή ενότητας
Επιλέξτε πλάνα στο χρονολόγιο για προσαρμογή χρώματος.
Εμφάνιση πάνελ μέσων
Προσκόλληση
Προσκόλληση κλιπ σε κοντινά άκρα
Ταξινόμηση έργων
Ηχητικά εφέ
Ξεκινήστε με σαφή ιδέα
Απέτυχε η εισαγωγή μέσων αρχείου.
Απέτυχε η αναζήτηση μέσων αρχείου.
Τύπος μέσων αρχείου
Διακοπή
Ιστορία
Βιβλιοθήκη στιλ
Στιλ
Συμπληρωματικά πλάνα
Χρονικό εύρος
Τοπική μεταγραφή · δωρεάν
Ξεκαρφίτσωμα πλοήγησης
Μεταφορτώστε για δημιουργία έργου
Μεταφορτωμένα
Χρήση εύρους
Ενότητες βίντεο
Ένταση για {{kind}} {{number}}
Wikimedia Commons και Openverse · CC0, δημόσιος τομέας ή CC BY. Διατηρήστε την αναφορά δημιουργού κατά τη δημοσίευση.
Τα μέσα και τα εργαλεία σας
`
);
add(
  "he",
  `
הוספת מקור השראה או טווח זמן
כאן מוסיפים צילומים, כתוביות, גרפיקה וצבע. בחרו פריט בציר הזמן כדי להתאים אותו.
הוסיפו שורות ידנית או תמללו את המדיה שנבחרה במכשיר.
ההתאמות נשארות ניתנות לעריכה ונכללות בייצוא. בקרות צבע לא יכולות לשחזר פרטים מטושטשים או אבודים.
כל הקבצים
כל המקורות
כל תאריך
בקשו מ-Reel לבצע אופטימיזציה
עריכה אוטומטית
פעילות העריכה האוטומטית
בנו את שפת העריכה שלכם
העריכה נוצרת
בחרו כיוון או תנו לחומר המצולם להוביל את העריכה.
בחרו סרטון מוגמר וחשבון מחובר, ואז בדקו את הפוסט לפני הפרסום.
בחרו כיוון עריכה או שמרו כתוביות, גרפיקה ומראות לשימוש חוזר. הסגנון מתאים את עצמו לתוכן של כל סרטון.
סגירת המדריך
לא ניתן לשמור את המיקום.
תאריך הוספה
תארו שינוי או התחילו עריכה אוטומטית. השתמשו ב-+ למקורות השראה וטווחים, ב-@ למשימות ובמוח לרמת מאמץ ותוספות.
תארו את המטרה והקהל ופתחו את התסריט לפני יצירת מדיה או פתיחת עריכה.
הורדת קרדיטים
גררו וקצרו קטעים כאן. התאימו את גודל הלוחות לעבודה שלכם. ניתן לבטל שינויים.
גררו לכאן קבצים ליצירת פרויקט או בחרו קבצים.
העריכה מוכנה
עריכת מקטע
מודל עריכה
סגנון עריכה
איתור מקטעים
גלו מה לשפר
מדיה חינמית · ללא נקודות AI
תצוגה מקדימה במסך מלא
נוצרו
הסתרת לוח המדיה
K3.1 Pro
כל החלטה נשארת ניתנת לעריכה
השארת הניווט פתוח
24 השעות האחרונות
נערך לאחרונה
אור וצבע
מרבי
מאמץ מרבי · תוספות במסגרת המאושרת
מאמץ מרבי מקדיש יותר זמן לבדיקת העריכה. התוספות כפופות לאישור שלכם ולמגבלת הנקודות.
קרדיטים למדיה
מקור המדיה
הכירו את Reel
שם א–ת
תיקייה חדשה
פרויקט חדש
לא נמצאה מדיית מאגר מתאימה. נסו חיפוש מדויק יותר.
ללא תיקייה
אין פרויקטים תואמים
הישנים תחילה
מקום אחד למדיה שלכם
שפה חזותית אחת. מותאמת לכל סרטון.
ארגנו קבצים בתיקיות וסננו לפי מקור, סוג או תאריך. ההעלאות שלכם נשמרות בנפרד ממדיית המאגר.
נעצו את סרגל הצד כדי להשאירו פתוח. בטלו נעיצה כדי להרחיבו בריחוף.
הכינו את הפרסום
מצב הפרויקט
רמת המאמץ של Reel
רמת המאמץ והתוספות של Reel
מצבי Reel
Reel stock
איפוס צבע
בדיקת אפשרויות
בדקו תצפיות עם חותמות זמן, חוזקות ושיפורים. אופטימיזציה פותחת הנחיות ניתנות לעריכה בעורך.
שמרו מהעורך עריכה מוגמרת, סגנון כתוביות, גרפיקה או מראה. התבניות שלכם יופיעו כאן.
שמירת מקטע
שמירת {{name}}
נשמר ב-Reel stock.
חיפוש פרויקטים
חיפוש מדיית מאגר
חיפוש מדיית מאגר…
סיום המקטע
תחילת המקטע
בחרו חומר מצולם בציר הזמן כדי להתאים את צבעו.
הצגת לוח המדיה
הצמדה
הצמדת קטעים לקצוות סמוכים
מיון פרויקטים
אפקטים קוליים
התחילו ברעיון ברור
ייבוא מדיית המאגר נכשל.
חיפוש מדיית המאגר נכשל.
סוג מדיית המאגר
עצירה
סיפור
ספריית סגנונות
סגנונות
צילומי השלמה
טווח זמן
תמלול במכשיר · חינם
ביטול נעיצת הניווט
העלו קבצים ליצירת פרויקט
הועלו
שימוש בטווח
מקטעי הסרטון
עוצמה עבור {{kind}} {{number}}
Wikimedia Commons ו-Openverse · CC0, נחלת הכלל או CC BY. שמרו על הייחוס המצוין בעת הפרסום.
המדיה והכלים שלכם
`
);
add(
  "pl",
  `
Dodaj odniesienie lub zakres czasu
Dodawaj tu nagrania, napisy, grafiki i kolor. Wybierz element osi czasu, aby go dostosować.
Dodaj wiersze ręcznie lub transkrybuj wybrane multimedia lokalnie.
Ustawienia pozostają edytowalne i trafiają do eksportu. Kolor nie przywróci nieostrych ani utraconych szczegółów.
Wszystkie pliki
Wszystkie źródła
Dowolna data
Poproś Reel o optymalizację
Montaż automatyczny
Przebieg montażu automatycznego
Stwórz swój język montażu
Tworzenie montażu
Wybierz kierunek lub pozwól, aby nagranie pokierowało montażem.
Wybierz gotowy film i połączone konto, a potem sprawdź post przed publikacją.
Wybierz kierunek montażu albo zapisz napisy, grafiki i wyglądy do ponownego użycia. Styl dostosowuje się do treści filmu.
Zamknij przewodnik
Nie udało się zapisać pozycji.
Data dodania
Opisz zmianę lub uruchom montaż automatyczny. Użyj + dla odniesień i zakresów, @ dla zadań, a ikony mózgu dla nakładu pracy i dodatków.
Opisz cel i odbiorców, a następnie dopracuj scenariusz przed produkcją multimediów lub otwarciem montażu.
Pobierz informacje o autorach
Przeciągaj i przycinaj tu klipy. Dopasuj rozmiary paneli do pracy. Zmiany można cofnąć.
Upuść tu pliki, aby utworzyć projekt, lub wybierz pliki.
Montaż gotowy
Edytuj sekcję
Model montażu
Styl montażu
Znajdź sekcje
Znajdź obszary do poprawy
Darmowe multimedia · bez kredytów AI
Podgląd pełnoekranowy
Wygenerowane
Ukryj panel multimediów
K3.1 Pro
Zachowaj możliwość zmiany każdej decyzji
Pozostaw nawigację otwartą
Ostatnie 24 godziny
Ostatnia edycja
Światło i kolor
Maksymalny
Maksymalny nakład pracy · dodatki w zatwierdzonym limicie
Maksymalny nakład pracy wydłuża sprawdzanie montażu. Dodatki podlegają Twojej zgodzie i limitowi kredytów.
Autorzy multimediów
Źródło multimediów
Poznaj Reel
Nazwa A–Z
Nowy folder
Nowy projekt
Nie znaleziono odpowiednich materiałów stockowych. Spróbuj dokładniejszego wyszukiwania.
Bez folderu
Brak pasujących projektów
Najstarsze najpierw
Jedno miejsce na multimedia
Jeden język wizualny. Dopasowany do każdego filmu.
Organizuj pliki w folderach i filtruj według źródła, typu lub daty. Własne pliki są oddzielone od stocku.
Przypnij pasek boczny, aby pozostał otwarty. Odepnij, aby rozwijał się po najechaniu.
Przygotuj publikację
Status projektu
Nakład pracy Reel
Nakład pracy Reel i dodatki
Tryby Reel
Reel stock
Resetuj kolor
Sprawdź opcje
Przejrzyj obserwacje ze znacznikami czasu, mocne strony i poprawki. Optymalizacja otwiera edytowalny brief w edytorze.
Zapisz w edytorze gotowy montaż, styl napisów, grafikę lub wygląd. Twoje szablony pojawią się tutaj.
Zapisz sekcję
Zapisz {{name}}
Zapisano w Reel stock.
Szukaj projektów
Szukaj materiałów stockowych
Szukaj materiałów stockowych…
Koniec sekcji
Początek sekcji
Wybierz nagranie na osi czasu, aby dostosować kolor.
Pokaż panel multimediów
Przyciąganie
Przyciągaj klipy do pobliskich krawędzi
Sortuj projekty
Efekty dźwiękowe
Zacznij od jasnego pomysłu
Import stocku nie powiódł się.
Wyszukiwanie stocku nie powiodło się.
Typ stocku
Zatrzymaj
Historia
Biblioteka stylów
Style
Ujęcia uzupełniające
Zakres czasu
Transkrybuj lokalnie · za darmo
Odepnij nawigację
Prześlij pliki, aby utworzyć projekt
Przesłane
Użyj zakresu
Sekcje filmu
Głośność {{kind}} {{number}}
Wikimedia Commons i Openverse · CC0, domena publiczna lub CC BY. Zachowaj wskazane informacje o autorze przy publikacji.
Twoje multimedia i narzędzia
`
);
add(
  "ro",
  `
Adaugă o referință sau un interval
Adaugă aici filmări, subtitrări, grafică și culoare. Selectează un element din cronologie pentru ajustare.
Adaugă rânduri manual sau transcrie local materialul selectat.
Ajustările rămân editabile și sunt exportate. Controalele de culoare nu pot reface detaliile neclare sau pierdute.
Toate fișierele
Toate sursele
Orice dată
Cere Reel să optimizeze
Montaj automat
Activitatea montajului automat
Construiește-ți limbajul de montaj
Se creează montajul
Alege o direcție sau lasă materialul să ghideze montajul.
Alege un videoclip finalizat și un cont conectat, apoi verifică postarea înainte de publicare.
Alege o direcție de montaj sau salvează subtitrări, grafică și aspecte reutilizabile. Stilul se adaptează conținutului fiecărui videoclip.
Închide ghidul
Poziția nu a putut fi salvată.
Data adăugării
Descrie o schimbare sau pornește montajul automat. Folosește + pentru referințe și intervale, @ pentru sarcini și creierul pentru efort și opțiuni suplimentare.
Descrie obiectivul și publicul, apoi dezvoltă scenariul înainte de a produce materiale sau de a deschide un montaj.
Descarcă atribuirile
Trage și scurtează clipurile aici. Redimensionează panourile pentru fluxul tău de lucru. Modificările pot fi anulate.
Trage fișiere aici pentru a crea un proiect sau alege fișiere.
Montaj pregătit
Editează secțiunea
Model de montaj
Stil de montaj
Găsește secțiuni
Găsește ce poți îmbunătăți
Materiale gratuite · fără credite AI
Previzualizare pe tot ecranul
Generate
Ascunde panoul media
K3.1 Pro
Păstrează fiecare decizie editabilă
Menține navigarea deschisă
Ultimele 24 de ore
Ultima editare
Lumină și culoare
Maxim
Efort maxim · opțiuni suplimentare în limita aprobată
Efortul maxim verifică montajul mai mult timp. Opțiunile suplimentare respectă aprobarea și limita ta de credite.
Atribuiri media
Sursa media
Cunoaște Reel
Nume A–Z
Folder nou
Proiect nou
Nu s-au găsit materiale stock eligibile. Încearcă o căutare mai precisă.
Fără folder
Niciun proiect corespunzător
Cele mai vechi întâi
Un loc pentru materialele tale
Un limbaj vizual. Adaptat fiecărui videoclip.
Organizează fișierele în foldere și filtrează după sursă, tip sau dată. Încărcările tale rămân separate de stock.
Fixează bara laterală pentru a o menține deschisă. Desprinde-o pentru a se extinde la trecerea cursorului.
Pregătește publicarea
Starea proiectului
Efortul Reel
Efortul Reel și opțiuni suplimentare
Moduri Reel
Reel stock
Resetează culoarea
Revizuiește opțiunile
Verifică observațiile cu marcaje temporale, punctele forte și îmbunătățirile. Optimizarea deschide un brief editabil în editor.
Salvează din editor un montaj finalizat, un stil de subtitrări, o grafică sau un aspect. Șabloanele tale apar aici.
Salvează secțiunea
Salvează {{name}}
Salvat în Reel stock.
Caută proiecte
Caută materiale stock
Caută materiale stock…
Sfârșitul secțiunii
Începutul secțiunii
Selectează materialul din cronologie pentru a-i ajusta culoarea.
Afișează panoul media
Alipire
Aliniază clipurile la marginile apropiate
Sortează proiectele
Efecte sonore
Pornește de la o idee clară
Importul stock a eșuat.
Căutarea stock a eșuat.
Tip stock
Oprește
Poveste
Biblioteca de stiluri
Stiluri
Cadre de sprijin
Interval de timp
Transcrie local · gratuit
Desprinde navigarea
Încarcă pentru a crea un proiect
Încărcate
Folosește intervalul
Secțiunile videoclipului
Volum pentru {{kind}} {{number}}
Wikimedia Commons și Openverse · CC0, domeniu public sau CC BY. Păstrează atribuirea indicată la publicare.
Materialele și instrumentele tale
`
);
add(
  "tr",
  `
Referans veya zaman aralığı ekle
Görüntü, altyazı, grafik ve rengi buradan ekleyin. Ayarlamak için zaman çizelgesinden bir öğe seçin.
Satırları elle ekleyin veya seçilen medyayı cihazınızda yazıya dökün.
Ayarlar düzenlenebilir kalır ve dışa aktarılır. Renk kontrolleri bulanık veya kırpılmış ayrıntıları geri getiremez.
Tüm dosyalar
Tüm kaynaklar
Tüm tarihler
Reel’den optimize etmesini iste
Otomatik kurgu
Otomatik kurgu etkinliği
Kurgu dilinizi oluşturun
Kurgunuz hazırlanıyor
Bir yön seçin veya kurguyu görüntülere bırakın.
Tamamlanmış bir video ve bağlı hesap seçin, ardından paylaşmadan önce gönderiyi inceleyin.
Bir kurgu yönü seçin veya yeniden kullanılabilir altyazılar, grafikler ve görünümler kaydedin. Stil her videonun içeriğine uyarlanır.
Rehberi kapat
Konum kaydedilemedi.
Eklenme tarihi
Bir değişiklik yazın veya otomatik kurguyu başlatın. Referans ve aralık için +, görevler için @, çaba ve ekstralar için beyin simgesini kullanın.
Hedefinizi ve kitlenizi açıklayın; medya üretmeden veya kurgu açmadan önce senaryoyu şekillendirin.
Kaynak bilgilerini indir
Klipleri burada sürükleyip kırpın. Panelleri iş akışınıza göre boyutlandırın. Değişiklikler geri alınabilir.
Proje oluşturmak için dosyaları buraya bırakın veya dosya seçin.
Kurgu hazır
Bölümü düzenle
Kurgu modeli
Kurgu stili
Bölümleri bul
İyileştirilecek noktaları bul
Ücretsiz medya · AI kredisi harcamaz
Tam ekran önizleme
Üretilmiş
Medya panelini gizle
K3.1 Pro
Her kararı düzenlenebilir tutun
Gezinmeyi açık tut
Son 24 saat
Son düzenleme
Işık ve renk
En yüksek
En yüksek çaba · onaylanan sınır içinde ekstralar
En yüksek çaba kurguyu daha uzun kontrol eder. Ekstralar onay ayarınıza ve kredi sınırınıza uyar.
Medya kaynak bilgileri
Medya kaynağı
Reel ile tanışın
Ad A–Z
Yeni klasör
Yeni proje
Uygun stok medya bulunamadı. Daha belirli bir arama deneyin.
Klasör yok
Eşleşen proje yok
Önce en eskiler
Medyanız için tek yer
Tek görsel dil. Her videoya uyarlanır.
Dosyaları klasörlerde düzenleyin; kaynak, tür veya tarihe göre filtreleyin. Yüklemeleriniz stoktan ayrı tutulur.
Kenar çubuğunu açık tutmak için sabitleyin. İmleçle açılması için sabitlemeyi kaldırın.
Yayını hazırlayın
Proje durumu
Reel çabası
Reel çabası ve ekstralar
Reel modları
Reel stock
Rengi sıfırla
Seçenekleri incele
Zaman damgalı gözlemleri, güçlü yanları ve iyileştirmeleri inceleyin. Optimize et, editörde düzenlenebilir bir özet açar.
Editörden tamamlanmış kurgu, altyazı stili, grafik veya görünüm kaydedin. Şablonlarınız burada görünür.
Bölümü kaydet
{{name}} kaydet
Reel stock’a kaydedildi.
Proje ara
Stok medya ara
Stok medya ara…
Bölüm sonu
Bölüm başlangıcı
Rengini ayarlamak için zaman çizelgesinden görüntü seçin.
Medya panelini göster
Yasla
Klipleri yakın kenarlara yasla
Projeleri sırala
Ses efektleri
Net bir fikirle başlayın
Stok içe aktarma başarısız.
Stok araması başarısız.
Stok türü
Durdur
Hikâye
Stil kütüphanesi
Stiller
Destek görüntüleri
Zaman aralığı
Cihazda yazıya dök · ücretsiz
Gezinme sabitlemesini kaldır
Proje oluşturmak için yükleyin
Yüklenmiş
Aralığı kullan
Video bölümleri
{{kind}} {{number}} ses düzeyi
Wikimedia Commons ve Openverse · CC0, kamu malı veya CC BY. Yayımlarken belirtilen atfı koruyun.
Medyanız ve araçlarınız
`
);
add(
  "cs",
  `
Přidat referenci nebo časový rozsah
Zde přidejte záběry, titulky, grafiku a barvy. Vyberte položku časové osy pro úpravu.
Přidejte řádky ručně nebo přepište vybraná média místně.
Úpravy zůstanou editovatelné a zahrnou se do exportu. Barvy neobnoví rozostřené ani oříznuté detaily.
Všechny soubory
Všechny zdroje
Libovolné datum
Požádat Reel o optimalizaci
Automatický střih
Průběh automatického střihu
Vytvořte si svůj střihový jazyk
Vytváření střihu
Zvolte směr nebo nechte střih vést materiálem.
Vyberte hotové video a připojený účet a před publikováním příspěvek zkontrolujte.
Zvolte směr střihu nebo uložte opakovaně použitelné titulky, grafiku a vzhledy. Styl se přizpůsobí obsahu každého videa.
Zavřít průvodce
Pozici se nepodařilo uložit.
Datum přidání
Popište změnu nebo spusťte automatický střih. + přidává reference a rozsahy, @ úkoly a mozek nastavuje úsilí a doplňky.
Popište cíl a publikum a upravte scénář před tvorbou médií nebo otevřením střihu.
Stáhnout údaje o autorech
Zde přetahujte a zkracujte klipy. Přizpůsobte velikosti panelů své práci. Změny lze vrátit zpět.
Přetažením souborů sem vytvořte projekt nebo soubory vyberte.
Střih připraven
Upravit sekci
Model střihu
Styl střihu
Najít sekce
Najít možnosti zlepšení
Média zdarma · bez kreditů AI
Náhled na celou obrazovku
Vygenerováno
Skrýt panel médií
K3.1 Pro
Každé rozhodnutí zůstává upravitelné
Ponechat navigaci otevřenou
Posledních 24 hodin
Poslední úprava
Světlo a barva
Maximální
Maximální úsilí · doplňky v rámci schváleného limitu
Maximální úsilí věnuje kontrole střihu více času. Doplňky se řídí vaším schválením a limitem kreditů.
Autoři médií
Zdroj médií
Seznamte se s Reel
Název A–Z
Nová složka
Nový projekt
Nebyla nalezena vhodná stocková média. Zkuste přesnější hledání.
Bez složky
Žádné odpovídající projekty
Nejstarší první
Jedno místo pro vaše média
Jeden vizuální jazyk. Přizpůsobený každému videu.
Organizujte soubory ve složkách a filtrujte podle zdroje, typu nebo data. Vlastní nahrávky zůstávají oddělené od stocku.
Připněte postranní panel, aby zůstal otevřený. Odepněte jej pro rozbalení při najetí kurzorem.
Připravte publikaci
Stav projektu
Úsilí Reel
Úsilí Reel a doplňky
Režimy Reel
Reel stock
Obnovit barvu
Zkontrolovat možnosti
Prohlédněte si pozorování s časovými značkami, silné stránky a zlepšení. Optimalizace otevře upravitelné zadání v editoru.
Uložte z editoru hotový střih, styl titulků, grafiku nebo vzhled. Vaše šablony se objeví zde.
Uložit sekci
Uložit {{name}}
Uloženo do Reel stock.
Hledat projekty
Hledat stocková média
Hledat stocková média…
Konec sekce
Začátek sekce
Vyberte záběry na časové ose a upravte jejich barvu.
Zobrazit panel médií
Přichytávání
Přichytávat klipy k blízkým hranám
Seřadit projekty
Zvukové efekty
Začněte jasnou myšlenkou
Import stocku selhal.
Hledání stocku selhalo.
Typ stocku
Zastavit
Příběh
Knihovna stylů
Styly
Doplňující záběry
Časový rozsah
Přepsat místně · zdarma
Odepnout navigaci
Nahráním vytvořte projekt
Nahráno
Použít rozsah
Sekce videa
Hlasitost pro {{kind}} {{number}}
Wikimedia Commons a Openverse · CC0, volné dílo nebo CC BY. Při publikování zachovejte uvedené autorství.
Vaše média a nástroje
`
);
add(
  "hu",
  `
Referencia vagy időtartomány hozzáadása
Itt adhatsz hozzá felvételeket, feliratokat, grafikákat és színeket. Válassz egy idővonalelemet a módosításhoz.
Adj hozzá sorokat kézzel, vagy írasd át a kijelölt médiát helyben.
A beállítások szerkeszthetők maradnak, és az exportba is bekerülnek. A színek nem állítják helyre az életlen vagy elveszett részleteket.
Minden fájl
Minden forrás
Bármely dátum
Kérd meg Reelt az optimalizálásra
Automatikus vágás
Automatikus vágás folyamata
Alakítsd ki a vágási nyelvedet
A vágás készül
Válassz irányt, vagy bízd a felvételekre a vágás vezetését.
Válassz kész videót és csatlakoztatott fiókot, majd ellenőrizd a bejegyzést közzététel előtt.
Válassz vágási irányt, vagy ments újrahasználható feliratokat, grafikákat és megjelenéseket. A stílus minden videó tartalmához igazodik.
Útmutató bezárása
A pozíciót nem sikerült menteni.
Hozzáadás dátuma
Írd le a módosítást, vagy indíts automatikus vágást. A + referenciát és időtartományt, a @ feladatot ad hozzá; az agy az alaposságot és extrákat állítja.
Írd le a célt és a közönséget, majd alakítsd a forgatókönyvet médiakészítés vagy vágás előtt.
Forrásadatok letöltése
Itt húzhatod és vághatod a klipeket. Igazítsd a panelméreteket a munkádhoz. A változások visszavonhatók.
Projekt létrehozásához húzz ide fájlokat, vagy válassz fájlokat.
A vágás kész
Szakasz szerkesztése
Vágási modell
Vágási stílus
Szakaszok keresése
Fejlesztési pontok keresése
Ingyenes média · nincs AI-kredit
Teljes képernyős előnézet
Generált
Médiapanel elrejtése
K3.1 Pro
Minden döntés maradjon szerkeszthető
Navigáció nyitva tartása
Elmúlt 24 óra
Utoljára szerkesztve
Fény és szín
Maximális
Maximális alaposság · extrák a jóváhagyott kereten belül
A maximális alaposság több időt szán a vágás ellenőrzésére. Az extrák a jóváhagyásodhoz és kreditkeretedhez igazodnak.
Médiaforrások
Média forrása
Ismerd meg Reelt
Név A–Z
Új mappa
Új projekt
Nincs megfelelő stockmédia. Próbálj pontosabb keresést.
Nincs mappa
Nincs megfelelő projekt
Legrégebbiek elöl
Egy hely a médiáidnak
Egy vizuális nyelv. Minden videóhoz igazítva.
Rendezd mappákba a fájlokat, és szűrj forrás, típus vagy dátum szerint. A feltöltéseid elkülönülnek a stocktól.
Rögzítsd az oldalsávot, hogy nyitva maradjon. Feloldva az egérmutatóra nyílik ki.
Készítsd elő a közzétételt
Projekt állapota
Reel alapossága
Reel alapossága és extrái
Reel-módok
Reel stock
Szín visszaállítása
Beállítások ellenőrzése
Nézd át az időbélyeges megfigyeléseket, erősségeket és javításokat. Az optimalizálás szerkeszthető briefet nyit meg a szerkesztőben.
Ments kész vágást, feliratstílust, grafikát vagy megjelenést a szerkesztőből. A sablonjaid itt jelennek meg.
Szakasz mentése
{{name}} mentése
Mentve a Reel stockba.
Projektek keresése
Stockmédia keresése
Stockmédia keresése…
Szakasz vége
Szakasz kezdete
Válassz felvételt az idővonalon a szín módosításához.
Médiapanel megjelenítése
Illesztés
Klipek illesztése közeli szélekhez
Projektek rendezése
Hangeffektek
Indulj egy világos ötletből
A stockimport sikertelen.
A stockkeresés sikertelen.
Stock típusa
Leállítás
Történet
Stílustár
Stílusok
Kiegészítő felvételek
Időtartomány
Helyi átírás · ingyenes
Navigáció rögzítésének feloldása
Tölts fel projekt létrehozásához
Feltöltött
Tartomány használata
Videószakaszok
{{kind}} {{number}} hangereje
Wikimedia Commons és Openverse · CC0, közkincs vagy CC BY. Közzétételkor őrizd meg a feltüntetett forrásmegjelölést.
A médiáid és eszközeid
`
);
add(
  "it",
  `
Aggiungi un riferimento o un intervallo
Aggiungi qui filmati, sottotitoli, grafiche e colore. Seleziona un elemento della timeline per regolarlo.
Aggiungi righe a mano o trascrivi i media selezionati in locale.
Le regolazioni restano modificabili e vengono esportate. I controlli colore non possono ricostruire dettagli sfocati o bruciati.
Tutti i file
Tutte le origini
Qualsiasi data
Chiedi a Reel di ottimizzare
Montaggio automatico
Attività del montaggio automatico
Costruisci il tuo linguaggio di montaggio
Montaggio in corso
Scegli una direzione o lascia che il filmato guidi il montaggio.
Scegli un video finito e un account collegato, poi controlla il post prima di pubblicare.
Scegli una direzione di montaggio o salva sottotitoli, grafiche e look riutilizzabili. Lo stile si adatta al contenuto di ogni video.
Chiudi la guida
Impossibile salvare la posizione.
Data di aggiunta
Descrivi una modifica o avvia il montaggio automatico. Usa + per riferimenti e intervalli, @ per attività e il cervello per impegno ed extra.
Descrivi obiettivo e pubblico, poi sviluppa lo script prima di produrre media o aprire un montaggio.
Scarica i crediti
Trascina e accorcia le clip qui. Ridimensiona i pannelli come preferisci. Puoi annullare le modifiche.
Trascina qui i file per creare un progetto, oppure scegli i file.
Montaggio pronto
Modifica la sezione
Modello di montaggio
Stile di montaggio
Trova le sezioni
Trova cosa migliorare
Media gratuiti · nessun credito AI
Anteprima a schermo intero
Generati
Nascondi il pannello media
K3.1 Pro
Mantieni ogni scelta modificabile
Mantieni aperta la navigazione
Ultime 24 ore
Ultima modifica
Luce e colore
Massimo
Impegno massimo · extra entro il limite approvato
L'impegno massimo dedica più tempo alla verifica del montaggio. Gli extra rispettano la tua approvazione e il limite di crediti.
Crediti dei media
Origine dei media
Conosci Reel
Nome A–Z
Nuova cartella
Nuovo progetto
Nessun contenuto stock idoneo. Prova una ricerca più specifica.
Nessuna cartella
Nessun progetto corrispondente
Meno recenti prima
Un posto per tutti i tuoi media
Un linguaggio visivo. Adattato a ogni video.
Organizza i file in cartelle e filtra per origine, tipo o data. I tuoi caricamenti restano separati dallo stock.
Fissa la barra laterale per tenerla aperta. Sganciala per espanderla al passaggio del mouse.
Prepara la pubblicazione
Stato del progetto
Impegno di Reel
Impegno ed extra di Reel
Modalità di Reel
Reel stock
Reimposta il colore
Rivedi le opzioni
Esamina evidenze con riferimenti temporali, punti di forza e miglioramenti. Ottimizza apre un brief modificabile nell'editor.
Salva dall'editor un montaggio finito, uno stile di sottotitoli, una grafica o un look. I tuoi modelli appariranno qui.
Salva la sezione
Salva {{name}}
Salvato in Reel stock.
Cerca progetti
Cerca contenuti stock
Cerca contenuti stock…
Fine della sezione
Inizio della sezione
Seleziona un filmato nella timeline per regolarne il colore.
Mostra il pannello media
Aggancio
Aggancia le clip ai bordi vicini
Ordina i progetti
Effetti sonori
Parti da un'idea chiara
Importazione stock non riuscita.
Ricerca stock non riuscita.
Tipo di stock
Interrompi
Storia
Libreria degli stili
Stili
Riprese di supporto
Intervallo di tempo
Trascrivi in locale · gratis
Sgancia la navigazione
Carica per creare un progetto
Caricati
Usa l'intervallo
Sezioni del video
Volume di {{kind}} {{number}}
Wikimedia Commons e Openverse · CC0, pubblico dominio o CC BY. Mantieni l'attribuzione indicata quando pubblichi.
I tuoi media e strumenti
`
);
add(
  "es",
  `
Añadir una referencia o intervalo
Añade material, subtítulos, gráficos y color aquí. Selecciona un elemento de la línea de tiempo para ajustarlo.
Añade líneas manualmente o transcribe el material seleccionado en tu dispositivo.
Los ajustes siguen editables y se exportan. Los controles de color no pueden recuperar detalles desenfocados o recortados.
Todos los archivos
Todos los orígenes
Cualquier fecha
Pedir a Reel que optimice
Edición automática
Actividad de edición automática
Construye tu lenguaje de edición
Creando tu edición
Elige una dirección o deja que el material guíe la edición.
Elige un vídeo terminado y una cuenta conectada, y revisa la publicación antes de publicarla.
Elige una dirección de edición o guarda subtítulos, gráficos y estilos reutilizables. El estilo se adapta al contenido de cada vídeo.
Cerrar guía
No se pudo guardar la posición.
Fecha de incorporación
Describe un cambio o inicia la edición automática. Usa + para referencias e intervalos, @ para tareas y el cerebro para esfuerzo y extras.
Describe tu objetivo y público, y desarrolla el guion antes de producir contenido o abrir una edición.
Descargar atribuciones
Arrastra y recorta clips aquí. Ajusta los paneles a tu flujo de trabajo. Puedes deshacer los cambios.
Arrastra archivos aquí para crear un proyecto o elige los archivos.
Edición lista
Editar sección
Modelo de edición
Estilo de edición
Buscar secciones
Encuentra qué mejorar
Contenido gratuito · sin créditos de IA
Vista previa a pantalla completa
Generado
Ocultar panel multimedia
K3.1 Pro
Mantén cada decisión editable
Mantener navegación abierta
Últimas 24 horas
Última edición
Luz y color
Máximo
Esfuerzo máximo · extras dentro del límite aprobado
El esfuerzo máximo dedica más tiempo a comprobar la edición. Los extras respetan tu aprobación y límite de créditos.
Atribuciones del contenido
Origen del contenido
Conoce a Reel
Nombre A–Z
Nueva carpeta
Nuevo proyecto
No se encontró contenido de archivo apto. Prueba una búsqueda más concreta.
Sin carpeta
No hay proyectos coincidentes
Más antiguos primero
Un lugar para todo tu contenido
Un lenguaje visual. Adaptado a cada vídeo.
Organiza archivos en carpetas y filtra por origen, tipo o fecha. Tus archivos se mantienen separados del contenido de archivo.
Fija la barra lateral para mantenerla abierta. Desfíjala para ampliarla al pasar el cursor.
Prepara tu publicación
Estado del proyecto
Esfuerzo de Reel
Esfuerzo y extras de Reel
Modos de Reel
Reel stock
Restablecer color
Revisar opciones
Revisa evidencias con marcas de tiempo, puntos fuertes y mejoras. Optimizar abre un resumen editable en el editor.
Guarda una edición terminada, un estilo de subtítulos, gráfico o apariencia desde el editor. Tus plantillas aparecerán aquí.
Guardar sección
Guardar {{name}}
Guardado en Reel stock.
Buscar proyectos
Buscar contenido de archivo
Buscar contenido de archivo…
Fin de sección
Inicio de sección
Selecciona material en la línea de tiempo para ajustar su color.
Mostrar panel multimedia
Encajar
Encajar clips en bordes cercanos
Ordenar proyectos
Efectos de sonido
Empieza con una idea clara
Error al importar contenido de archivo.
Error en la búsqueda de contenido de archivo.
Tipo de contenido de archivo
Detener
Historia
Biblioteca de estilos
Estilos
Planos de apoyo
Intervalo de tiempo
Transcribir en el dispositivo · gratis
Desfijar navegación
Sube archivos para crear un proyecto
Subido
Usar intervalo
Secciones del vídeo
Volumen de {{kind}} {{number}}
Wikimedia Commons y Openverse · CC0, dominio público o CC BY. Conserva la atribución indicada al publicar.
Tu contenido y herramientas
`
);
add(
  "fr",
  `
Ajouter une référence ou une plage temporelle
Ajoutez ici des vidéos, sous-titres, graphismes et couleurs. Sélectionnez un élément de la timeline pour le régler.
Ajoutez des lignes manuellement ou transcrivez les médias sélectionnés sur votre appareil.
Les réglages restent modifiables et sont exportés. Les réglages couleur ne peuvent pas recréer les détails flous ou écrêtés.
Tous les fichiers
Toutes les sources
Toutes les dates
Demander à Reel d’optimiser
Montage automatique
Activité du montage automatique
Créez votre langage de montage
Création du montage
Choisissez une direction ou laissez les images guider le montage.
Choisissez une vidéo terminée et un compte connecté, puis vérifiez le post avant publication.
Choisissez une direction de montage ou enregistrez des sous-titres, graphismes et rendus réutilisables. Le style s’adapte au contenu de chaque vidéo.
Fermer le guide
Impossible d’enregistrer la position.
Date d’ajout
Décrivez une modification ou lancez le montage automatique. Utilisez + pour les références et plages temporelles, @ pour les tâches et le cerveau pour l’effort et les extras.
Décrivez votre objectif et votre public, puis développez le script avant de produire des médias ou d’ouvrir un montage.
Télécharger les crédits
Glissez et découpez les clips ici. Redimensionnez les panneaux selon vos besoins. Les modifications sont annulables.
Déposez des fichiers ici pour créer un projet, ou choisissez des fichiers.
Montage prêt
Modifier la section
Modèle de montage
Style de montage
Trouver des sections
Trouver les améliorations
Médias gratuits · aucun crédit IA
Aperçu plein écran
Générés
Masquer le panneau médias
K3.1 Pro
Gardez chaque choix modifiable
Garder la navigation ouverte
Dernières 24 heures
Dernière modification
Lumière et couleur
Maximum
Effort maximal · extras dans la limite approuvée
L’effort maximal consacre plus de temps à vérifier le montage. Les extras respectent votre approbation et votre limite de crédits.
Crédits des médias
Source des médias
Découvrez Reel
Nom A–Z
Nouveau dossier
Nouveau projet
Aucun média de stock admissible. Essayez une recherche plus précise.
Aucun dossier
Aucun projet correspondant
Les plus anciens d’abord
Un espace pour tous vos médias
Un langage visuel. Adapté à chaque vidéo.
Organisez les fichiers en dossiers et filtrez par source, type ou date. Vos imports restent séparés du stock.
Épinglez la barre latérale pour la garder ouverte. Détachez-la pour l’ouvrir au survol.
Préparez votre publication
Statut du projet
Effort de Reel
Effort et extras de Reel
Modes de Reel
Reel stock
Réinitialiser la couleur
Revoir les options
Examinez les observations horodatées, points forts et améliorations. Optimiser ouvre un brief modifiable dans l’éditeur.
Enregistrez un montage terminé, un style de sous-titres, un graphisme ou un rendu depuis l’éditeur. Vos modèles apparaîtront ici.
Enregistrer la section
Enregistrer {{name}}
Enregistré dans Reel stock.
Rechercher des projets
Rechercher des médias de stock
Rechercher des médias de stock…
Fin de la section
Début de la section
Sélectionnez une vidéo dans la timeline pour régler sa couleur.
Afficher le panneau médias
Magnétisme
Aligner les clips sur les bords proches
Trier les projets
Effets sonores
Partez d’une idée claire
Échec de l’import du stock.
Échec de la recherche de stock.
Type de stock
Arrêter
Récit
Bibliothèque de styles
Styles
Plans d’illustration
Plage temporelle
Transcrire sur l’appareil · gratuit
Détacher la navigation
Importez pour créer un projet
Importés
Utiliser la plage
Sections vidéo
Volume de {{kind}} {{number}}
Wikimedia Commons et Openverse · CC0, domaine public ou CC BY. Conservez l’attribution indiquée lors de la publication.
Vos médias et outils
`
);
add(
  "de",
  `
Referenz oder Zeitbereich hinzufügen
Füge hier Aufnahmen, Untertitel, Grafiken und Farbe hinzu. Wähle ein Timeline-Element zum Anpassen aus.
Füge Zeilen manuell hinzu oder transkribiere die ausgewählten Medien lokal.
Anpassungen bleiben bearbeitbar und werden exportiert. Farbregler können unscharfe oder abgeschnittene Details nicht wiederherstellen.
Alle Dateien
Alle Quellen
Jederzeit
Reel um Optimierung bitten
Automatischer Schnitt
Aktivität des automatischen Schnitts
Entwickle deine Schnittsprache
Dein Schnitt entsteht
Wähle eine Richtung oder lass das Material den Schnitt bestimmen.
Wähle ein fertiges Video und ein verbundenes Konto und prüfe den Beitrag vor dem Veröffentlichen.
Wähle eine Schnittrichtung oder speichere wiederverwendbare Untertitel, Grafiken und Looks. Der Stil passt sich dem Inhalt jedes Videos an.
Anleitung schließen
Die Position konnte nicht gespeichert werden.
Hinzugefügt am
Beschreibe eine Änderung oder starte den automatischen Schnitt. Nutze + für Referenzen und Zeitbereiche, @ für Aufgaben und das Gehirn für Aufwand und Extras.
Beschreibe Ziel und Publikum und gestalte das Skript, bevor du Medien produzierst oder einen Schnitt öffnest.
Quellenangaben herunterladen
Ziehe und kürze hier Clips. Passe die Panelgrößen an deinen Arbeitsablauf an. Änderungen lassen sich rückgängig machen.
Ziehe Dateien hierher, um ein Projekt zu erstellen, oder wähle Dateien aus.
Schnitt fertig
Abschnitt bearbeiten
Schnittmodell
Schnittstil
Abschnitte finden
Verbesserungen finden
Kostenlose Medien · keine KI-Credits
Vollbildvorschau
Generiert
Medienpanel ausblenden
K3.1 Pro
Jede Entscheidung bleibt bearbeitbar
Navigation geöffnet lassen
Letzte 24 Stunden
Zuletzt bearbeitet
Licht und Farbe
Maximum
Maximaler Aufwand · Extras im genehmigten Rahmen
Maximaler Aufwand nimmt sich mehr Zeit zur Prüfung des Schnitts. Extras folgen deiner Freigabe und dem Credit-Limit.
Medienquellen
Medienquelle
Lerne Reel kennen
Name A–Z
Neuer Ordner
Neues Projekt
Keine geeigneten Stockmedien gefunden. Suche gezielter.
Kein Ordner
Keine passenden Projekte
Älteste zuerst
Ein Ort für deine Medien
Eine Bildsprache. Für jedes Video angepasst.
Organisiere Dateien in Ordnern und filtere nach Quelle, Typ oder Datum. Eigene Uploads bleiben vom Stock getrennt.
Pinne die Seitenleiste an, um sie geöffnet zu halten. Ohne Pin öffnet sie sich beim Darüberfahren.
Bereite die Veröffentlichung vor
Projektstatus
Reel-Aufwand
Reel-Aufwand und Extras
Reel-Modi
Reel stock
Farbe zurücksetzen
Optionen prüfen
Prüfe Beobachtungen mit Zeitmarken, Stärken und Verbesserungen. Optimieren öffnet ein bearbeitbares Briefing im Editor.
Speichere einen fertigen Schnitt, Untertitelstil, eine Grafik oder einen Look im Editor. Deine Vorlagen erscheinen hier.
Abschnitt speichern
{{name}} speichern
In Reel stock gespeichert.
Projekte suchen
Stockmedien suchen
Stockmedien suchen…
Abschnittsende
Abschnittsanfang
Wähle Aufnahmen in der Timeline aus, um ihre Farbe anzupassen.
Medienpanel anzeigen
Einrasten
Clips an nahen Kanten einrasten lassen
Projekte sortieren
Soundeffekte
Beginne mit einer klaren Idee
Stockimport fehlgeschlagen.
Stocksuche fehlgeschlagen.
Stocktyp
Stoppen
Geschichte
Stilbibliothek
Stile
Ergänzende Aufnahmen
Zeitbereich
Lokal transkribieren · kostenlos
Navigation lösen
Hochladen, um ein Projekt zu erstellen
Hochgeladen
Bereich verwenden
Videoabschnitte
Lautstärke für {{kind}} {{number}}
Wikimedia Commons und Openverse · CC0, gemeinfrei oder CC BY. Behalte beim Veröffentlichen die angegebene Namensnennung bei.
Deine Medien und Werkzeuge
`
);
add(
  "pt",
  `
Adicionar referência ou intervalo
Adicione aqui filmagens, legendas, gráficos e cor. Selecione um item na linha do tempo para ajustar.
Adicione linhas manualmente ou transcreva os ficheiros selecionados no dispositivo.
Os ajustes continuam editáveis e são exportados. Os controlos de cor não recuperam detalhes desfocados ou cortados.
Todos os ficheiros
Todas as origens
Qualquer data
Pedir ao Reel para otimizar
Edição automática
Atividade da edição automática
Crie a sua linguagem de edição
A criar a edição
Escolha uma direção ou deixe o material orientar a edição.
Escolha um vídeo finalizado e uma conta ligada e reveja a publicação antes de publicar.
Escolha uma direção de edição ou guarde legendas, gráficos e visuais reutilizáveis. O estilo adapta-se ao conteúdo de cada vídeo.
Fechar guia
Não foi possível guardar a posição.
Data de adição
Descreva uma alteração ou inicie a edição automática. Use + para referências e intervalos, @ para tarefas e o cérebro para esforço e extras.
Descreva o objetivo e o público e desenvolva o guião antes de produzir conteúdos ou abrir uma edição.
Descarregar créditos
Arraste e corte clips aqui. Redimensione os painéis de acordo com o seu trabalho. As alterações podem ser anuladas.
Largue ficheiros aqui para criar um projeto ou escolha ficheiros.
Edição pronta
Editar secção
Modelo de edição
Estilo de edição
Encontrar secções
Encontre o que melhorar
Conteúdos gratuitos · sem créditos de IA
Pré-visualização em ecrã inteiro
Gerados
Ocultar painel de conteúdos
K3.1 Pro
Mantenha cada decisão editável
Manter navegação aberta
Últimas 24 horas
Última edição
Luz e cor
Máximo
Esforço máximo · extras dentro do limite aprovado
O esforço máximo dedica mais tempo a verificar a edição. Os extras respeitam a sua aprovação e o limite de créditos.
Créditos dos conteúdos
Origem dos conteúdos
Conheça o Reel
Nome A–Z
Nova pasta
Novo projeto
Não foram encontrados conteúdos de banco elegíveis. Tente uma pesquisa mais específica.
Sem pasta
Nenhum projeto correspondente
Mais antigos primeiro
Um espaço para os seus conteúdos
Uma linguagem visual. Adaptada a cada vídeo.
Organize ficheiros em pastas e filtre por origem, tipo ou data. Os seus carregamentos ficam separados do banco.
Fixe a barra lateral para a manter aberta. Desafixe para expandir ao passar o cursor.
Prepare a publicação
Estado do projeto
Esforço do Reel
Esforço e extras do Reel
Modos do Reel
Reel stock
Repor cor
Rever opções
Reveja evidências com marcas de tempo, pontos fortes e melhorias. Otimizar abre um resumo editável no editor.
Guarde no editor uma edição finalizada, um estilo de legendas, gráfico ou visual. Os seus modelos aparecem aqui.
Guardar secção
Guardar {{name}}
Guardado no Reel stock.
Pesquisar projetos
Pesquisar conteúdos de banco
Pesquisar conteúdos de banco…
Fim da secção
Início da secção
Selecione filmagens na linha do tempo para ajustar a cor.
Mostrar painel de conteúdos
Ajustar
Ajustar clips às bordas próximas
Ordenar projetos
Efeitos sonoros
Comece com uma ideia clara
Falha ao importar conteúdos de banco.
Falha na pesquisa de conteúdos de banco.
Tipo de conteúdo de banco
Parar
História
Biblioteca de estilos
Estilos
Planos de apoio
Intervalo de tempo
Transcrever no dispositivo · grátis
Desafixar navegação
Carregue para criar um projeto
Carregados
Usar intervalo
Secções do vídeo
Volume de {{kind}} {{number}}
Wikimedia Commons e Openverse · CC0, domínio público ou CC BY. Mantenha a atribuição indicada ao publicar.
Os seus conteúdos e ferramentas
`
);
add(
  "nl",
  `
Referentie of tijdvak toevoegen
Voeg hier beelden, ondertitels, graphics en kleur toe. Selecteer een tijdlijnitem om het aan te passen.
Voeg regels handmatig toe of transcribeer de geselecteerde media lokaal.
Aanpassingen blijven bewerkbaar en worden geëxporteerd. Kleurregelaars herstellen geen onscherpe of afgekapte details.
Alle bestanden
Alle bronnen
Elke datum
Reel laten optimaliseren
Automatische montage
Activiteit automatische montage
Ontwikkel je montagetaal
Je montage wordt gemaakt
Kies een richting of laat de beelden de montage bepalen.
Kies een voltooide video en gekoppeld account en controleer het bericht vóór publicatie.
Kies een montagerichting of bewaar herbruikbare ondertitels, graphics en looks. De stijl past zich aan elke video aan.
Uitleg sluiten
Positie opslaan mislukt.
Datum toegevoegd
Beschrijf een wijziging of start automatische montage. Gebruik + voor referenties en tijdvakken, @ voor taken en het brein voor inspanning en extra’s.
Beschrijf doel en publiek en werk het script uit voordat je media produceert of een montage opent.
Bronvermelding downloaden
Sleep en trim clips hier. Pas de paneelgrootte aan je werkwijze aan. Wijzigingen zijn ongedaan te maken.
Sleep bestanden hierheen om een project te maken of kies bestanden.
Montage klaar
Sectie bewerken
Montagemodel
Montagestijl
Secties zoeken
Ontdek verbeterpunten
Gratis media · geen AI-credits
Voorbeeld op volledig scherm
Gegenereerd
Mediapaneel verbergen
K3.1 Pro
Houd elke keuze bewerkbaar
Navigatie openhouden
Laatste 24 uur
Laatst bewerkt
Licht en kleur
Maximaal
Maximale inspanning · extra’s binnen het goedgekeurde budget
Maximale inspanning controleert de montage langer. Extra’s volgen je goedkeuring en creditlimiet.
Bronvermelding media
Mediabron
Maak kennis met Reel
Naam A–Z
Nieuwe map
Nieuw project
Geen geschikte stockmedia gevonden. Zoek specifieker.
Geen map
Geen overeenkomende projecten
Oudste eerst
Eén plek voor je media
Eén beeldtaal. Aangepast aan elke video.
Orden bestanden in mappen en filter op bron, type of datum. Je uploads blijven gescheiden van stock.
Zet de zijbalk vast om hem open te houden. Maak hem los om hem bij aanwijzen te openen.
Bereid je publicatie voor
Projectstatus
Inspanning van Reel
Inspanning en extra’s van Reel
Reel-modi
Reel stock
Kleur herstellen
Opties bekijken
Bekijk waarnemingen met tijdstippen, sterke punten en verbeteringen. Optimaliseren opent een bewerkbare briefing in de editor.
Bewaar een voltooide montage, ondertitelstijl, graphic of look vanuit de editor. Je sjablonen verschijnen hier.
Sectie opslaan
{{name}} opslaan
Opgeslagen in Reel stock.
Projecten zoeken
Stockmedia zoeken
Stockmedia zoeken…
Einde sectie
Begin sectie
Selecteer beelden op de tijdlijn om de kleur aan te passen.
Mediapaneel tonen
Uitlijnen
Clips aan nabije randen uitlijnen
Projecten sorteren
Geluidseffecten
Begin met een helder idee
Stock importeren mislukt.
Stock zoeken mislukt.
Stocktype
Stoppen
Verhaal
Stijlbibliotheek
Stijlen
Ondersteunende beelden
Tijdvak
Lokaal transcriberen · gratis
Navigatie losmaken
Upload om een project te maken
Geüpload
Tijdvak gebruiken
Videosecties
Volume voor {{kind}} {{number}}
Wikimedia Commons en Openverse · CC0, publiek domein of CC BY. Behoud de vermelde naamsvermelding bij publicatie.
Je media en tools
`
);
add(
  "da",
  `
Tilføj reference eller tidsinterval
Tilføj optagelser, undertekster, grafik og farve her. Vælg et tidslinjeelement for at justere det.
Tilføj linjer manuelt, eller transskriber de valgte medier lokalt.
Justeringer kan stadig redigeres og medtages i eksport. Farveregulering kan ikke genskabe uskarpe eller beskårne detaljer.
Alle filer
Alle kilder
Alle datoer
Bed Reel optimere
Automatisk klipning
Aktivitet for automatisk klipning
Skab dit klippesprog
Dit klip bliver lavet
Vælg en retning, eller lad optagelserne styre klipningen.
Vælg en færdig video og en tilsluttet konto, og gennemgå opslaget før udgivelse.
Vælg en klipperetning, eller gem genbrugelige undertekster, grafik og udtryk. Stilen tilpasses hver videos indhold.
Luk vejledning
Positionen kunne ikke gemmes.
Tilføjelsesdato
Beskriv en ændring, eller start automatisk klipning. Brug + til referencer og tidsintervaller, @ til opgaver og hjernen til indsats og ekstra indhold.
Beskriv mål og publikum, og form manuskriptet før medieproduktion eller klipning.
Download kildeangivelser
Træk og trim klip her. Tilpas panelernes størrelse til dit arbejde. Ændringer kan fortrydes.
Slip filer her for at oprette et projekt, eller vælg filer.
Klip klar
Rediger afsnit
Klipningsmodel
Klippestil
Find afsnit
Find forbedringer
Gratis medier · ingen AI-kreditter
Forhåndsvisning i fuld skærm
Genereret
Skjul mediepanel
K3.1 Pro
Bevar alle valg redigerbare
Hold navigationen åben
Seneste 24 timer
Senest redigeret
Lys og farve
Maksimal
Maksimal indsats · ekstra indhold inden for godkendt ramme
Maksimal indsats bruger mere tid på at kontrollere klippet. Ekstra indhold følger din godkendelse og kreditgrænse.
Mediekreditering
Mediekilde
Mød Reel
Navn A–Z
Ny mappe
Nyt projekt
Ingen egnede stockmedier fundet. Prøv en mere præcis søgning.
Ingen mappe
Ingen matchende projekter
Ældste først
Ét sted til dine medier
Ét visuelt sprog. Tilpasset hver video.
Organiser filer i mapper, og filtrer efter kilde, type eller dato. Dine uploads holdes adskilt fra stock.
Fastgør sidepanelet for at holde det åbent. Frigør det for at åbne det ved at pege.
Forbered udgivelsen
Projektstatus
Reels indsats
Reels indsats og ekstra indhold
Reel-tilstande
Reel stock
Nulstil farve
Gennemgå indstillinger
Gennemgå tidsstemplede observationer, styrker og forbedringer. Optimer åbner en redigerbar beskrivelse i editoren.
Gem et færdigt klip, en undertekststil, grafik eller et udtryk fra editoren. Dine skabeloner vises her.
Gem afsnit
Gem {{name}}
Gemt i Reel stock.
Søg i projekter
Søg i stockmedier
Søg i stockmedier…
Afsnittets slutning
Afsnittets start
Vælg optagelser på tidslinjen for at justere farven.
Vis mediepanel
Fastgør
Fastgør klip til nærliggende kanter
Sorter projekter
Lydeffekter
Start med en klar idé
Stockimport mislykkedes.
Stocksøgning mislykkedes.
Stocktype
Stop
Historie
Stilbibliotek
Stile
Supplerende optagelser
Tidsinterval
Transskriber lokalt · gratis
Frigør navigation
Upload for at oprette et projekt
Uploadet
Brug interval
Videoafsnit
Lydstyrke for {{kind}} {{number}}
Wikimedia Commons og Openverse · CC0, public domain eller CC BY. Bevar den angivne kreditering ved udgivelse.
Dine medier og værktøjer
`
);
add(
  "sv",
  `
Lägg till referens eller tidsintervall
Lägg till film, undertexter, grafik och färg här. Välj ett tidslinjeobjekt för att justera det.
Lägg till rader manuellt eller transkribera valda medier lokalt.
Justeringarna förblir redigerbara och följer med i exporten. Färgreglage kan inte återskapa oskarpa eller klippta detaljer.
Alla filer
Alla källor
Alla datum
Be Reel optimera
Automatisk redigering
Aktivitet för automatisk redigering
Bygg ditt redigeringsspråk
Din redigering skapas
Välj en riktning eller låt materialet styra redigeringen.
Välj en färdig video och ett anslutet konto och granska inlägget före publicering.
Välj en redigeringsriktning eller spara återanvändbara undertexter, grafik och utseenden. Stilen anpassas till varje videos innehåll.
Stäng guiden
Det gick inte att spara positionen.
Datum tillagt
Beskriv en ändring eller starta automatisk redigering. Använd + för referenser och intervall, @ för uppgifter och hjärnan för ansträngning och extra innehåll.
Beskriv mål och publik och forma manuset innan du producerar medier eller öppnar en redigering.
Hämta källangivelser
Dra och trimma klipp här. Ändra panelernas storlek efter ditt arbetsflöde. Ändringar kan ångras.
Släpp filer här för att skapa ett projekt eller välj filer.
Redigeringen är klar
Redigera avsnitt
Redigeringsmodell
Redigeringsstil
Hitta avsnitt
Hitta förbättringar
Gratis medier · inga AI-krediter
Förhandsvisning i helskärm
Genererat
Dölj mediepanelen
K3.1 Pro
Behåll varje beslut redigerbart
Håll navigeringen öppen
Senaste 24 timmarna
Senast redigerat
Ljus och färg
Maximal
Maximal ansträngning · extra innehåll inom godkänd gräns
Maximal ansträngning kontrollerar redigeringen längre. Extra innehåll följer ditt godkännande och din kreditgräns.
Mediekällor
Mediekälla
Lär känna Reel
Namn A–Z
Ny mapp
Nytt projekt
Inga lämpliga stockmedier hittades. Prova en mer specifik sökning.
Ingen mapp
Inga matchande projekt
Äldsta först
En plats för dina medier
Ett visuellt språk. Anpassat till varje video.
Ordna filer i mappar och filtrera efter källa, typ eller datum. Dina uppladdningar hålls åtskilda från stock.
Fäst sidofältet för att hålla det öppet. Lossa det för att öppna det när pekaren förs över det.
Förbered publiceringen
Projektstatus
Reels ansträngning
Reels ansträngning och extra innehåll
Reel-lägen
Reel stock
Återställ färg
Granska alternativ
Granska tidsstämplade observationer, styrkor och förbättringar. Optimera öppnar ett redigerbart underlag i redigeraren.
Spara en färdig redigering, undertextstil, grafik eller ett utseende från redigeraren. Dina mallar visas här.
Spara avsnitt
Spara {{name}}
Sparat i Reel stock.
Sök projekt
Sök stockmedier
Sök stockmedier…
Avsnittets slut
Avsnittets början
Välj material på tidslinjen för att justera färgen.
Visa mediepanelen
Fäst
Fäst klipp mot närliggande kanter
Sortera projekt
Ljudeffekter
Börja med en tydlig idé
Stockimport misslyckades.
Stocksökning misslyckades.
Stocktyp
Stoppa
Berättelse
Stilbibliotek
Stilar
Stödjande bilder
Tidsintervall
Transkribera lokalt · gratis
Lossa navigeringen
Ladda upp för att skapa ett projekt
Uppladdat
Använd intervall
Videoavsnitt
Volym för {{kind}} {{number}}
Wikimedia Commons och Openverse · CC0, public domain eller CC BY. Behåll angiven källangivelse vid publicering.
Dina medier och verktyg
`
);
add(
  "no",
  `
Legg til referanse eller tidsintervall
Legg til opptak, undertekster, grafikk og farge her. Velg et tidslinjeelement for å justere det.
Legg til linjer manuelt eller transkriber de valgte mediene lokalt.
Justeringene forblir redigerbare og tas med i eksporten. Fargekontroller kan ikke gjenskape uskarpe eller avkuttede detaljer.
Alle filer
Alle kilder
Alle datoer
Be Reel optimalisere
Automatisk redigering
Aktivitet for automatisk redigering
Bygg ditt redigeringsspråk
Redigeringen din lages
Velg en retning eller la opptakene styre redigeringen.
Velg en ferdig video og en tilkoblet konto, og gjennomgå innlegget før publisering.
Velg en redigeringsretning eller lagre gjenbrukbare undertekster, grafikk og uttrykk. Stilen tilpasses innholdet i hver video.
Lukk veiledning
Kunne ikke lagre posisjonen.
Dato lagt til
Beskriv en endring eller start automatisk redigering. Bruk + for referanser og intervaller, @ for oppgaver og hjernen for innsats og ekstra innhold.
Beskriv mål og publikum, og form manuset før du lager medier eller åpner en redigering.
Last ned kildeangivelser
Dra og trim klipp her. Tilpass panelstørrelsene til arbeidsflyten. Endringer kan angres.
Slipp filer her for å opprette et prosjekt, eller velg filer.
Redigering klar
Rediger del
Redigeringsmodell
Redigeringsstil
Finn deler
Finn forbedringer
Gratis medier · ingen KI-kreditter
Forhåndsvisning i fullskjerm
Generert
Skjul mediepanel
K3.1 Pro
Behold alle valg redigerbare
Hold navigasjonen åpen
Siste 24 timer
Sist redigert
Lys og farge
Maksimal
Maksimal innsats · ekstra innhold innenfor godkjent ramme
Maksimal innsats bruker mer tid på å kontrollere redigeringen. Ekstra innhold følger godkjenningen og kredittgrensen din.
Mediekreditering
Mediekilde
Bli kjent med Reel
Navn A–Z
Ny mappe
Nytt prosjekt
Ingen egnede stockmedier funnet. Prøv et mer presist søk.
Ingen mappe
Ingen samsvarende prosjekter
Eldste først
Ett sted for mediene dine
Ett visuelt språk. Tilpasset hver video.
Organiser filer i mapper og filtrer etter kilde, type eller dato. Opplastingene dine holdes atskilt fra stock.
Fest sidepanelet for å holde det åpent. Løsne det for å åpne det når du holder pekeren over.
Forbered publiseringen
Prosjektstatus
Reels innsats
Reels innsats og ekstra innhold
Reel-moduser
Reel stock
Tilbakestill farge
Gjennomgå alternativer
Se tidsstemplede observasjoner, styrker og forbedringer. Optimaliser åpner en redigerbar beskrivelse i editoren.
Lagre en ferdig redigering, undertekststil, grafikk eller et uttrykk fra editoren. Malene dine vises her.
Lagre del
Lagre {{name}}
Lagret i Reel stock.
Søk i prosjekter
Søk i stockmedier
Søk i stockmedier…
Delens slutt
Delens start
Velg opptak på tidslinjen for å justere fargen.
Vis mediepanel
Fest
Fest klipp til nærliggende kanter
Sorter prosjekter
Lydeffekter
Start med en tydelig idé
Stockimport mislyktes.
Stocksøk mislyktes.
Stocktype
Stopp
Historie
Stilbibliotek
Stiler
Supplerende opptak
Tidsintervall
Transkriber lokalt · gratis
Løsne navigasjonen
Last opp for å opprette et prosjekt
Lastet opp
Bruk intervall
Videodeler
Volum for {{kind}} {{number}}
Wikimedia Commons og Openverse · CC0, public domain eller CC BY. Behold den angitte krediteringen ved publisering.
Mediene og verktøyene dine
`
);
add(
  "fi",
  `
Lisää viite tai aikaväli
Lisää tähän materiaalia, tekstityksiä, grafiikkaa ja värejä. Valitse aikajanan kohde muokataksesi sitä.
Lisää rivejä käsin tai litteroi valittu media paikallisesti.
Säädöt pysyvät muokattavina ja sisältyvät vientiin. Värisäädöt eivät palauta epätarkkoja tai leikkautuneita yksityiskohtia.
Kaikki tiedostot
Kaikki lähteet
Kaikki päivämäärät
Pyydä Reeliä optimoimaan
Automaattinen editointi
Automaattisen editoinnin toiminta
Rakenna oma editointikielesi
Editointia luodaan
Valitse suunta tai anna materiaalin ohjata editointia.
Valitse valmis video ja yhdistetty tili ja tarkista julkaisu ennen julkaisemista.
Valitse editointisuunta tai tallenna uudelleenkäytettäviä tekstityksiä, grafiikkaa ja ilmeitä. Tyyli mukautuu jokaisen videon sisältöön.
Sulje opas
Sijaintia ei voitu tallentaa.
Lisäyspäivä
Kuvaile muutos tai käynnistä automaattinen editointi. Lisää viitteet ja aikavälit +:lla, tehtävät @:lla ja valitse ajattelun taso ja lisät aivokuvakkeesta.
Kuvaile tavoite ja yleisö ja muotoile käsikirjoitus ennen median tuottamista tai editoinnin avaamista.
Lataa lähdetiedot
Vedä ja trimmaa leikkeitä tässä. Muuta paneelikoot työhösi sopiviksi. Muutokset voi kumota.
Luo projekti pudottamalla tiedostoja tähän tai valitse tiedostot.
Editointi valmis
Muokkaa osiota
Editointimalli
Editointityyli
Etsi osiot
Löydä parannuskohteet
Ilmainen media · ei tekoälypisteitä
Koko näytön esikatselu
Luotu
Piilota mediapaneeli
K3.1 Pro
Pidä jokainen valinta muokattavana
Pidä navigointi auki
Viimeiset 24 tuntia
Viimeksi muokattu
Valo ja väri
Suurin
Suurin ajattelun taso · lisät hyväksytyn rajan sisällä
Suurin taso käyttää enemmän aikaa editoinnin tarkistamiseen. Lisät noudattavat hyväksyntääsi ja pisterajaasi.
Median lähdetiedot
Median lähde
Tutustu Reeliin
Nimi A–Z
Uusi kansio
Uusi projekti
Sopivaa kuvapankkimediaa ei löytynyt. Kokeile tarkempaa hakua.
Ei kansiota
Ei vastaavia projekteja
Vanhimmat ensin
Yksi paikka mediallesi
Yksi visuaalinen kieli. Jokaiseen videoon sovitettuna.
Järjestä tiedostot kansioihin ja suodata lähteen, tyypin tai päivämäärän mukaan. Omat latauksesi pysyvät erillään kuvapankista.
Kiinnitä sivupalkki pitääksesi sen auki. Vapauta se, jotta se avautuu osoittamalla.
Valmistele julkaisu
Projektin tila
Reelin ajattelun taso
Reelin ajattelun taso ja lisät
Reelin tilat
Reel stock
Nollaa väri
Tarkista asetukset
Tarkista aikaleimatut havainnot, vahvuudet ja parannukset. Optimointi avaa muokattavan ohjeistuksen editoriin.
Tallenna editorista valmis editointi, tekstitystyyli, grafiikka tai ilme. Mallisi näkyvät tässä.
Tallenna osio
Tallenna {{name}}
Tallennettu Reel stockiin.
Hae projekteja
Hae kuvapankista
Hae kuvapankista…
Osion loppu
Osion alku
Valitse aikajanalta materiaali sen värin säätämiseksi.
Näytä mediapaneeli
Kohdistus
Kohdista leikkeet läheisiin reunoihin
Lajittele projektit
Äänitehosteet
Aloita selkeästä ideasta
Kuvapankkituonti epäonnistui.
Kuvapankkihaku epäonnistui.
Kuvapankkimedian tyyppi
Pysäytä
Tarina
Tyylikirjasto
Tyylit
Tukikuvat
Aikaväli
Litteroi paikallisesti · ilmaiseksi
Vapauta navigointi
Luo projekti lataamalla
Ladattu
Käytä aikaväliä
Videon osiot
Äänenvoimakkuus: {{kind}} {{number}}
Wikimedia Commons ja Openverse · CC0, public domain tai CC BY. Säilytä ilmoitettu tekijätieto julkaistessasi.
Mediasi ja työkalusi
`
);
