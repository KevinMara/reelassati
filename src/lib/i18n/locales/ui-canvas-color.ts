import type { InterfaceLanguage } from "@contracts/interface-language";

const rows: Record<InterfaceLanguage, [string, string, string, string, string]> = {
  en: ["Canvas color", "Use source color", "Black", "Changed canvas color", "Could not change canvas color."],
  it: ["Colore dello sfondo", "Usa il colore del video", "Nero", "Colore dello sfondo modificato", "Impossibile cambiare il colore dello sfondo."],
  es: ["Color del lienzo", "Usar el color del vídeo original", "Negro", "Color del lienzo modificado", "No se pudo cambiar el color del lienzo."],
  fr: ["Couleur du canevas", "Utiliser la couleur de la vidéo", "Noir", "Couleur du canevas modifiée", "Impossible de modifier la couleur du canevas."],
  de: ["Hintergrundfarbe", "Farbe des Quellvideos verwenden", "Schwarz", "Hintergrundfarbe geändert", "Die Hintergrundfarbe konnte nicht geändert werden."],
  pt: ["Cor da tela", "Usar a cor do vídeo original", "Preto", "Cor da tela alterada", "Não foi possível alterar a cor da tela."],
  nl: ["Canvaskleur", "Kleur van bronvideo gebruiken", "Zwart", "Canvaskleur gewijzigd", "Kan de canvaskleur niet wijzigen."],
  pl: ["Kolor tła", "Użyj koloru nagrania", "Czarny", "Zmieniono kolor tła", "Nie udało się zmienić koloru tła."],
  ro: ["Culoarea fundalului", "Folosește culoarea sursei", "Negru", "Culoarea fundalului a fost schimbată", "Nu s-a putut schimba culoarea fundalului."],
  tr: ["Tuval rengi", "Kaynak rengini kullan", "Siyah", "Tuval rengi değiştirildi", "Tuval rengi değiştirilemedi."],
  uk: ["Колір тла", "Використати колір відео", "Чорний", "Колір тла змінено", "Не вдалося змінити колір тла."],
  ru: ["Цвет фона", "Использовать цвет исходного видео", "Чёрный", "Цвет фона изменён", "Не удалось изменить цвет фона."],
  ar: ["لون الخلفية", "استخدام لون الفيديو الأصلي", "أسود", "تم تغيير لون الخلفية", "تعذّر تغيير لون الخلفية."],
  hi: ["कैनवस का रंग", "मूल वीडियो का रंग इस्तेमाल करें", "काला", "कैनवस का रंग बदल गया", "कैनवस का रंग नहीं बदला जा सका।"],
  ja: ["キャンバスの色", "元の動画の色を使う", "黒", "キャンバスの色を変更しました", "キャンバスの色を変更できませんでした。"],
  ko: ["캔버스 색상", "원본 영상 색상 사용", "검정", "캔버스 색상이 변경됨", "캔버스 색상을 변경할 수 없습니다."],
  zh: ["画布颜色", "使用原视频颜色", "黑色", "已更改画布颜色", "无法更改画布颜色。"],
  vi: ["Màu nền", "Dùng màu của video gốc", "Đen", "Đã thay đổi màu nền", "Không thể thay đổi màu nền."],
  da: ["Baggrundsfarve", "Brug kildevideoens farve", "Sort", "Baggrundsfarve ændret", "Kunne ikke ændre baggrundsfarven."],
  sv: ["Bakgrundsfärg", "Använd källvideons färg", "Svart", "Bakgrundsfärg ändrad", "Det gick inte att ändra bakgrundsfärgen."],
  no: ["Bakgrunnsfarge", "Bruk fargen fra originalvideoen", "Svart", "Bakgrunnsfargen er endret", "Kunne ikke endre bakgrunnsfargen."],
  fi: ["Taustaväri", "Käytä lähdevideon väriä", "Musta", "Taustaväri vaihtui", "Taustaväriä ei voitu vaihtaa."],
  cs: ["Barva pozadí", "Použít barvu zdrojového videa", "Černá", "Barva pozadí změněna", "Barvu pozadí se nepodařilo změnit."],
  hu: ["Háttérszín", "Forrásvideó színének használata", "Fekete", "A háttérszín megváltozott", "Nem sikerült módosítani a háttérszínt."],
  el: ["Χρώμα φόντου", "Χρήση χρώματος από το αρχικό βίντεο", "Μαύρο", "Το χρώμα φόντου άλλαξε", "Δεν ήταν δυνατή η αλλαγή του χρώματος φόντου."],
  he: ["צבע הרקע", "שימוש בצבע מהסרטון המקורי", "שחור", "צבע הרקע השתנה", "לא ניתן לשנות את צבע הרקע."],
  id: ["Warna kanvas", "Gunakan warna video sumber", "Hitam", "Warna kanvas diubah", "Tidak dapat mengubah warna kanvas."],
  th: ["สีพื้นหลัง", "ใช้สีจากวิดีโอต้นฉบับ", "สีดำ", "เปลี่ยนสีพื้นหลังแล้ว", "เปลี่ยนสีพื้นหลังไม่ได้"],
};

export const canvasColorUi = Object.fromEntries(
  Object.entries(rows).map(([code, labels]) => [
    code,
    Object.fromEntries(rows.en.map((key, index) => [key, labels[index]])),
  ])
);
