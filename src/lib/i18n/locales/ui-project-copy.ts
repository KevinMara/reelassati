import type { InterfaceLanguage } from "@contracts/interface-language";

const rows: Record<InterfaceLanguage, [string, string, string, string]> = {
  en: [
    "Duplicate project",
    "Copy of {{name}}",
    "Some media is unavailable. Check your Library before duplicating this project.",
    "Copy not confirmed. Check Projects before trying again.",
  ],
  it: [
    "Duplica progetto",
    "Copia di {{name}}",
    "Alcuni file multimediali non sono disponibili. Controlla la Libreria prima di duplicare il progetto.",
    "Copia non confermata. Controlla i Progetti prima di riprovare.",
  ],
  es: [
    "Duplicar proyecto",
    "Copia de {{name}}",
    "Algunos archivos no están disponibles. Revisa la Biblioteca antes de duplicar el proyecto.",
    "No se pudo confirmar la copia. Revisa Proyectos antes de volver a intentarlo.",
  ],
  fr: [
    "Dupliquer le projet",
    "Copie de {{name}}",
    "Certains médias sont indisponibles. Vérifiez la bibliothèque avant de dupliquer le projet.",
    "Copie non confirmée. Vérifiez les projets avant de réessayer.",
  ],
  de: [
    "Projekt duplizieren",
    "Kopie von {{name}}",
    "Einige Medien sind nicht verfügbar. Prüfe die Mediathek, bevor du das Projekt duplizierst.",
    "Kopie nicht bestätigt. Prüfe vor dem nächsten Versuch deine Projekte.",
  ],
  pt: [
    "Duplicar projeto",
    "Cópia de {{name}}",
    "Alguns ficheiros não estão disponíveis. Verifique a Biblioteca antes de duplicar o projeto.",
    "Cópia não confirmada. Verifique os Projetos antes de tentar novamente.",
  ],
  nl: [
    "Project dupliceren",
    "Kopie van {{name}}",
    "Sommige media zijn niet beschikbaar. Controleer de bibliotheek voordat je het project dupliceert.",
    "Kopie niet bevestigd. Controleer Projecten voordat je het opnieuw probeert.",
  ],
  pl: [
    "Duplikuj projekt",
    "Kopia {{name}}",
    "Niektóre multimedia są niedostępne. Przed powieleniem projektu sprawdź bibliotekę.",
    "Nie potwierdzono kopii. Sprawdź Projekty przed ponowną próbą.",
  ],
  ro: [
    "Duplică proiectul",
    "Copie a proiectului {{name}}",
    "Unele fișiere media nu sunt disponibile. Verifică biblioteca înainte de a duplica proiectul.",
    "Copie neconfirmată. Verifică secțiunea Proiecte înainte de a încerca din nou.",
  ],
  tr: [
    "Projeyi çoğalt",
    "{{name}} kopyası",
    "Bazı medyalar kullanılamıyor. Projeyi çoğaltmadan önce kitaplığı kontrol edin.",
    "Kopya doğrulanamadı. Tekrar denemeden önce Projeler bölümünü kontrol edin.",
  ],
  uk: [
    "Дублювати проєкт",
    "Копія {{name}}",
    "Деякі медіафайли недоступні. Перш ніж дублювати проєкт, перевірте бібліотеку.",
    "Копію не підтверджено. Перед повторною спробою перевірте проєкти.",
  ],
  ru: [
    "Дублировать проект",
    "Копия {{name}}",
    "Некоторые медиафайлы недоступны. Перед дублированием проекта проверьте библиотеку.",
    "Копия не подтверждена. Перед повторной попыткой проверьте проекты.",
  ],
  ar: [
    "تكرار المشروع",
    "نسخة من {{name}}",
    "بعض الوسائط غير متاحة. تحقّق من المكتبة قبل تكرار المشروع.",
    "لم يتم تأكيد النسخة. تحقّق من المشاريع قبل المحاولة مجددًا.",
  ],
  hi: [
    "प्रोजेक्ट की कॉपी बनाएँ",
    "{{name}} की कॉपी",
    "कुछ मीडिया उपलब्ध नहीं हैं। प्रोजेक्ट की कॉपी बनाने से पहले लाइब्रेरी जाँचें।",
    "कॉपी की पुष्टि नहीं हुई। दोबारा कोशिश करने से पहले प्रोजेक्ट देखें।",
  ],
  ja: [
    "プロジェクトを複製",
    "{{name}} のコピー",
    "一部のメディアが利用できません。プロジェクトを複製する前にライブラリを確認してください。",
    "複製を確認できませんでした。再試行する前にプロジェクトを確認してください。",
  ],
  ko: [
    "프로젝트 복제",
    "{{name}} 사본",
    "일부 미디어를 사용할 수 없습니다. 프로젝트를 복제하기 전에 라이브러리를 확인하세요.",
    "사본을 확인하지 못했습니다. 다시 시도하기 전에 프로젝트를 확인하세요.",
  ],
  zh: [
    "复制项目",
    "{{name}} 的副本",
    "部分媒体不可用。请先检查媒体库，再复制项目。",
    "无法确认是否已复制。请先检查项目列表，再重试。",
  ],
  vi: [
    "Nhân bản dự án",
    "Bản sao của {{name}}",
    "Một số tệp không khả dụng. Hãy kiểm tra thư viện trước khi nhân bản dự án.",
    "Chưa xác nhận được bản sao. Hãy kiểm tra Dự án trước khi thử lại.",
  ],
  da: [
    "Dupliker projekt",
    "Kopi af {{name}}",
    "Visse medier er ikke tilgængelige. Kontrollér biblioteket, før du duplikerer projektet.",
    "Kopien er ikke bekræftet. Kontrollér Projekter, før du prøver igen.",
  ],
  sv: [
    "Duplicera projekt",
    "Kopia av {{name}}",
    "Vissa medier är inte tillgängliga. Kontrollera biblioteket innan du duplicerar projektet.",
    "Kopian har inte bekräftats. Kontrollera Projekt innan du försöker igen.",
  ],
  no: [
    "Dupliser prosjekt",
    "Kopi av {{name}}",
    "Noen medier er ikke tilgjengelige. Sjekk biblioteket før du dupliserer prosjektet.",
    "Kopien er ikke bekreftet. Sjekk Prosjekter før du prøver igjen.",
  ],
  fi: [
    "Monista projekti",
    "Kopio kohteesta {{name}}",
    "Osa mediatiedostoista ei ole käytettävissä. Tarkista kirjasto ennen projektin monistamista.",
    "Kopiota ei vahvistettu. Tarkista projektit ennen kuin yrität uudelleen.",
  ],
  cs: [
    "Duplikovat projekt",
    "Kopie projektu {{name}}",
    "Některá média nejsou dostupná. Před duplikováním projektu zkontrolujte knihovnu.",
    "Kopie nebyla potvrzena. Než to zkusíte znovu, zkontrolujte projekty.",
  ],
  hu: [
    "Projekt másolása",
    "{{name}} másolata",
    "Néhány médiafájl nem érhető el. A projekt másolása előtt ellenőrizd a könyvtárat.",
    "A másolat nincs megerősítve. Újabb próbálkozás előtt ellenőrizd a projekteket.",
  ],
  el: [
    "Αντιγραφή έργου",
    "Αντίγραφο του {{name}}",
    "Ορισμένα αρχεία δεν είναι διαθέσιμα. Ελέγξτε τη βιβλιοθήκη πριν αντιγράψετε το έργο.",
    "Το αντίγραφο δεν επιβεβαιώθηκε. Ελέγξτε τα έργα πριν δοκιμάσετε ξανά.",
  ],
  he: [
    "שכפול פרויקט",
    "עותק של {{name}}",
    "חלק מקובצי המדיה אינם זמינים. יש לבדוק את הספרייה לפני שכפול הפרויקט.",
    "העותק לא אושר. יש לבדוק את הפרויקטים לפני ניסיון נוסף.",
  ],
  id: [
    "Gandakan proyek",
    "Salinan {{name}}",
    "Beberapa media tidak tersedia. Periksa Pustaka sebelum menggandakan proyek.",
    "Salinan belum dikonfirmasi. Periksa Proyek sebelum mencoba lagi.",
  ],
  th: [
    "ทำสำเนาโปรเจกต์",
    "สำเนาของ {{name}}",
    "สื่อบางรายการไม่พร้อมใช้งาน โปรดตรวจสอบคลังก่อนทำสำเนาโปรเจกต์",
    "ยังไม่ยืนยันสำเนา โปรดตรวจสอบโปรเจกต์ก่อนลองอีกครั้ง",
  ],
};

export function projectCopyUi(language: InterfaceLanguage) {
  return Object.fromEntries(
    rows.en.map((key, index) => [key, rows[language][index]])
  );
}
