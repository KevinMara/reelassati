import type { InterfaceLanguage } from "@contracts/interface-language";
import { PLANNING_EDITOR_REFRESH, PLANNING_EDITOR_REOPEN } from "@contracts/editor-errors";

const editorVersion: Record<InterfaceLanguage, readonly [string, string]> = {
  en: [PLANNING_EDITOR_REFRESH, PLANNING_EDITOR_REOPEN],
  it: ["Aggiorna per verificare la versione dell’editor. Il montaggio non si avvierà.", "Le opzioni di montaggio sono cambiate. Copia le istruzioni e salva il lavoro prima di riaprire l’editor."],
  es: ["Actualiza para comprobar la versión del editor. No se iniciará la edición.", "Las opciones de edición cambiaron. Copia tus instrucciones y guarda el trabajo antes de volver a abrir el editor."],
  fr: ["Actualisez pour vérifier la version de l’éditeur. Le montage ne démarrera pas.", "Les options de montage ont changé. Copiez vos consignes et enregistrez votre travail avant de rouvrir l’éditeur."],
  de: ["Aktualisiere, um die Editorversion zu prüfen. Dabei startet keine Bearbeitung.", "Die Bearbeitungsoptionen haben sich geändert. Kopiere deine Anweisungen und speichere deine Arbeit, bevor du den Editor erneut öffnest."],
  pt: ["Atualize para verificar a versão do editor. A edição não será iniciada.", "As opções de edição mudaram. Copie as instruções e salve seu trabalho antes de reabrir o editor."],
  nl: ["Vernieuw om de versie van de editor te controleren. De bewerking start niet.", "De bewerkingsopties zijn veranderd. Kopieer je instructies en sla je werk op voordat je de editor opnieuw opent."],
  pl: ["Odśwież, aby sprawdzić wersję edytora. Montaż się nie rozpocznie.", "Opcje montażu się zmieniły. Skopiuj instrukcje i zapisz pracę przed ponownym otwarciem edytora."],
  ro: ["Reîmprospătează pentru a verifica versiunea editorului. Editarea nu va porni.", "Opțiunile de editare s-au schimbat. Copiază instrucțiunile și salvează lucrul înainte să redeschizi editorul."],
  tr: ["Düzenleyici sürümünü kontrol etmek için yenile. Düzenleme başlamaz.", "Düzenleme seçenekleri değişti. Düzenleyiciyi yeniden açmadan önce talimatlarını kopyala ve çalışmanı kaydet."],
  uk: ["Оновіть, щоб перевірити версію редактора. Монтаж не розпочнеться.", "Параметри монтажу змінилися. Скопіюйте вказівки й збережіть роботу, перш ніж знову відкривати редактор."],
  ru: ["Обновите, чтобы проверить версию редактора. Монтаж не начнётся.", "Параметры монтажа изменились. Скопируйте инструкции и сохраните работу, прежде чем снова открывать редактор."],
  ar: ["اضغط على تحديث للتحقق من إصدار المحرّر. لن يبدأ التعديل.", "تغيّرت خيارات التعديل. انسخ تعليماتك واحفظ عملك قبل إعادة فتح المحرّر."],
  hi: ["एडिटर का संस्करण जाँचने के लिए रीफ़्रेश करें। इससे एडिटिंग शुरू नहीं होगी।", "एडिटिंग के विकल्प बदल गए हैं। एडिटर फिर से खोलने से पहले अपने निर्देश कॉपी करें और काम सेव करें।"],
  ja: ["更新してエディターのバージョンを確認してください。編集は開始されません。", "編集オプションが変わりました。エディターを開き直す前に指示をコピーし、作業を保存してください。"],
  ko: ["새로 고침으로 편집기 버전을 확인하세요. 편집은 시작되지 않습니다.", "편집 옵션이 변경되었습니다. 편집기를 다시 열기 전에 지시 사항을 복사하고 작업을 저장하세요."],
  zh: ["刷新以检查编辑器版本。此操作不会启动剪辑。", "剪辑选项已更改。请先复制指令并保存工作，再重新打开编辑器。"],
  vi: ["Làm mới để kiểm tra phiên bản trình chỉnh sửa. Thao tác này sẽ không bắt đầu chỉnh sửa.", "Các tùy chọn chỉnh sửa đã thay đổi. Hãy sao chép hướng dẫn và lưu công việc trước khi mở lại trình chỉnh sửa."],
  da: ["Opdater for at kontrollere editorens version. Redigeringen starter ikke.", "Redigeringsmulighederne er ændret. Kopiér dine instruktioner, og gem dit arbejde, før du åbner editoren igen."],
  sv: ["Uppdatera för att kontrollera redigerarens version. Redigeringen startar inte.", "Redigeringsalternativen har ändrats. Kopiera dina instruktioner och spara arbetet innan du öppnar redigeraren igen."],
  no: ["Oppdater for å sjekke versjonen av redigeringsverktøyet. Redigeringen starter ikke.", "Redigeringsalternativene er endret. Kopier instruksjonene og lagre arbeidet før du åpner redigeringsverktøyet igjen."],
  fi: ["Tarkista editorin versio päivittämällä. Muokkaus ei käynnisty.", "Muokkausvaihtoehdot muuttuivat. Kopioi ohjeet ja tallenna työsi ennen kuin avaat editorin uudelleen."],
  cs: ["Obnovením ověříte verzi editoru. Úpravy se nespustí.", "Možnosti úprav se změnily. Před opětovným otevřením editoru zkopírujte zadání a uložte práci."],
  hu: ["Frissíts a szerkesztő verziójának ellenőrzéséhez. Ettől nem indul el a szerkesztés.", "A szerkesztési lehetőségek megváltoztak. A szerkesztő újbóli megnyitása előtt másold ki az utasításokat, és mentsd a munkádat."],
  el: ["Κάντε ανανέωση για να ελέγξετε την έκδοση του προγράμματος επεξεργασίας. Η επεξεργασία δεν θα ξεκινήσει.", "Οι επιλογές επεξεργασίας άλλαξαν. Αντιγράψτε τις οδηγίες και αποθηκεύστε τη δουλειά σας πριν ανοίξετε ξανά το πρόγραμμα επεξεργασίας."],
  he: ["יש לרענן כדי לבדוק את גרסת העורך. הרענון לא יתחיל עריכה.", "אפשרויות העריכה השתנו. יש להעתיק את ההנחיות ולשמור את העבודה לפני פתיחת העורך מחדש."],
  id: ["Muat ulang untuk memeriksa versi editor. Penyuntingan tidak akan dimulai.", "Opsi penyuntingan berubah. Salin instruksi dan simpan pekerjaan sebelum membuka kembali editor."],
  th: ["รีเฟรชเพื่อตรวจสอบเวอร์ชันเครื่องมือตัดต่อ การตัดต่อจะยังไม่เริ่ม", "ตัวเลือกการตัดต่อเปลี่ยนไป โปรดคัดลอกคำสั่งและบันทึกงานก่อนเปิดเครื่องมือตัดต่ออีกครั้ง"],
};

export const editorVersionUi = Object.fromEntries(
  Object.entries(editorVersion).map(([code, [refresh, reopen]]) => [
    code, { [PLANNING_EDITOR_REFRESH]: refresh, [PLANNING_EDITOR_REOPEN]: reopen },
  ])
);
