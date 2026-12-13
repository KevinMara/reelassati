import type { InterfaceLanguage } from "@contracts/interface-language";

const rows: Record<InterfaceLanguage, [string, string, string]> = {
  en: ["Reviewed dialogue (SRT/VTT)", "Reel uses the words for this edit only. No captions are added.", "Choose a valid SRT or VTT for this video with up to 12,000 characters."],
  it: ["Dialogo verificato (SRT/VTT)", "Reel usa il testo solo per questo montaggio, senza aggiungere sottotitoli.", "Scegli un file SRT o VTT valido per questo video con un massimo di 12.000 caratteri."],
  es: ["Diálogo revisado (SRT/VTT)", "Reel usa el texto solo para esta edición, sin añadir subtítulos.", "Elige un SRT o VTT válido para este vídeo de hasta 12.000 caracteres."],
  fr: ["Dialogue vérifié (SRT/VTT)", "Reel utilise le texte pour ce montage uniquement, sans ajouter de sous-titres.", "Choisissez un fichier SRT ou VTT valide pour cette vidéo, avec 12 000 caractères maximum."],
  de: ["Geprüfter Dialog (SRT/VTT)", "Reel verwendet den Text nur für diesen Schnitt und fügt keine Untertitel hinzu.", "Wähle für dieses Video eine gültige SRT- oder VTT-Datei mit maximal 12.000 Zeichen."],
  pt: ["Diálogo revisado (SRT/VTT)", "O Reel usa o texto apenas nesta edição, sem adicionar legendas.", "Escolha um SRT ou VTT válido para este vídeo com até 12.000 caracteres."],
  nl: ["Gecontroleerde dialoog (SRT/VTT)", "Reel gebruikt de tekst alleen voor deze montage en voegt geen ondertitels toe.", "Kies voor deze video een geldig SRT- of VTT-bestand met maximaal 12.000 tekens."],
  pl: ["Sprawdzony dialog (SRT/VTT)", "Reel użyje tekstu tylko do tego montażu i nie doda napisów.", "Wybierz prawidłowy plik SRT lub VTT do tego filmu, do 12 000 znaków."],
  ro: ["Dialog verificat (SRT/VTT)", "Reel folosește textul doar pentru acest montaj, fără a adăuga subtitrări.", "Alege un fișier SRT sau VTT valid pentru acest videoclip, cu cel mult 12.000 de caractere."],
  tr: ["Kontrol edilmiş diyalog (SRT/VTT)", "Reel metni yalnızca bu düzenlemede kullanır. Altyazı eklenmez.", "Bu video için en fazla 12.000 karakterlik geçerli bir SRT veya VTT dosyası seçin."],
  uk: ["Перевірений діалог (SRT/VTT)", "Reel використовує текст лише для цього монтажу й не додає субтитрів.", "Виберіть дійсний файл SRT або VTT для цього відео, до 12 000 символів."],
  ru: ["Проверенный диалог (SRT/VTT)", "Reel использует текст только для этого монтажа и не добавляет субтитры.", "Выберите корректный файл SRT или VTT для этого видео, до 12 000 символов."],
  ar: ["حوار مُراجع (SRT/VTT)", "يستخدم Reel النص لهذا التعديل فقط دون إضافة ترجمة على الشاشة.", "اختر ملف SRT أو VTT صالحًا لهذا الفيديو بحد أقصى 12,000 حرف."],
  hi: ["जाँचा हुआ संवाद (SRT/VTT)", "Reel इस टेक्स्ट का इस्तेमाल सिर्फ़ इस एडिट के लिए करता है। कैप्शन नहीं जोड़े जाते।", "इस वीडियो के लिए 12,000 अक्षरों तक की मान्य SRT या VTT फ़ाइल चुनें।"],
  ja: ["確認済みのセリフ（SRT/VTT）", "Reel はこの編集のみにテキストを使います。字幕は追加されません。", "この動画に対応する12,000文字以内の有効なSRTまたはVTTファイルを選択してください。"],
  ko: ["검토한 대사 (SRT/VTT)", "Reel은 이번 편집에만 텍스트를 사용합니다. 자막은 추가되지 않습니다.", "이 동영상에 맞는 12,000자 이하의 유효한 SRT 또는 VTT 파일을 선택하세요."],
  zh: ["已核对的对白（SRT/VTT）", "Reel 仅在本次剪辑中使用这些文本，不会添加字幕。", "请选择适用于此视频的有效 SRT 或 VTT 文件，文本不超过 12,000 个字符。"],
  vi: ["Lời thoại đã duyệt (SRT/VTT)", "Reel chỉ dùng lời thoại cho lần chỉnh sửa này và không thêm phụ đề.", "Chọn tệp SRT hoặc VTT hợp lệ cho video này với tối đa 12.000 ký tự."],
  da: ["Gennemgået dialog (SRT/VTT)", "Reel bruger kun teksten til denne redigering og tilføjer ingen undertekster.", "Vælg en gyldig SRT- eller VTT-fil til denne video med højst 12.000 tegn."],
  sv: ["Granskad dialog (SRT/VTT)", "Reel använder bara texten för denna redigering och lägger inte till undertexter.", "Välj en giltig SRT- eller VTT-fil för videon med högst 12 000 tecken."],
  no: ["Kontrollert dialog (SRT/VTT)", "Reel bruker teksten bare i denne redigeringen og legger ikke til undertekster.", "Velg en gyldig SRT- eller VTT-fil for denne videoen med opptil 12 000 tegn."],
  fi: ["Tarkistettu puhe (SRT/VTT)", "Reel käyttää tekstiä vain tähän muokkaukseen. Tekstityksiä ei lisätä.", "Valitse videolle kelvollinen SRT- tai VTT-tiedosto, jossa on enintään 12 000 merkkiä."],
  cs: ["Zkontrolovaný dialog (SRT/VTT)", "Reel použije text jen pro tento střih a nepřidá titulky.", "Vyberte pro toto video platný soubor SRT nebo VTT s nejvýše 12 000 znaky."],
  hu: ["Ellenőrzött párbeszéd (SRT/VTT)", "A Reel csak ehhez a vágáshoz használja a szöveget, és nem ad hozzá feliratot.", "Válassz ehhez a videóhoz érvényes SRT- vagy VTT-fájlt legfeljebb 12 000 karakterrel."],
  el: ["Ελεγμένος διάλογος (SRT/VTT)", "Το Reel χρησιμοποιεί το κείμενο μόνο για αυτό το μοντάζ, χωρίς να προσθέσει υπότιτλους.", "Επιλέξτε έγκυρο αρχείο SRT ή VTT για αυτό το βίντεο με έως 12.000 χαρακτήρες."],
  he: ["דיאלוג שנבדק (SRT/VTT)", "Reel משתמש בטקסט רק לעריכה הזו ולא מוסיף כתוביות.", "יש לבחור קובץ SRT או VTT תקין לסרטון הזה עם עד 12,000 תווים."],
  id: ["Dialog yang ditinjau (SRT/VTT)", "Reel hanya memakai teks untuk pengeditan ini tanpa menambahkan takarir.", "Pilih file SRT atau VTT yang valid untuk video ini dengan maksimal 12.000 karakter."],
  th: ["บทพูดที่ตรวจแล้ว (SRT/VTT)", "Reel ใช้ข้อความในการตัดต่อครั้งนี้เท่านั้นโดยไม่เพิ่มคำบรรยาย", "เลือกไฟล์ SRT หรือ VTT ที่ถูกต้องสำหรับวิดีโอนี้ โดยมีข้อความไม่เกิน 12,000 ตัวอักษร"],
};

export function reviewedDialogueUi(code: InterfaceLanguage) {
  return Object.fromEntries(rows.en.map((key, index) => [key, rows[code][index]]));
}
