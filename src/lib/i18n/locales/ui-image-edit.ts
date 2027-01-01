import type { InterfaceLanguage } from "@contracts/interface-language";

const rows: Record<InterfaceLanguage, [string, string, string, string]> = {
  en: [
    "New image",
    "Edit a copy ·",
    "I allow the image provider to edit a copy of this image. My original stays in the Library.",
    "Choose a PNG or JPEG up to 8 MB from this Library.",
  ],
  it: [
    "Nuova immagine",
    "Modifica una copia ·",
    "Autorizzo il fornitore del servizio a modificare una copia di questa immagine. L’originale resta nella Libreria.",
    "Scegli da questa Libreria un file PNG o JPEG fino a 8 MB.",
  ],
  es: [
    "Nueva imagen",
    "Editar una copia ·",
    "Autorizo al proveedor a editar una copia de esta imagen. El original se conserva en la biblioteca.",
    "Elige un PNG o JPEG de hasta 8 MB de esta biblioteca.",
  ],
  fr: [
    "Nouvelle image",
    "Modifier une copie ·",
    "J’autorise le prestataire à modifier une copie de cette image. L’original reste dans la bibliothèque.",
    "Choisissez un PNG ou un JPEG de 8 Mo maximum dans cette bibliothèque.",
  ],
  de: [
    "Neues Bild",
    "Kopie bearbeiten ·",
    "Der Anbieter darf eine Kopie dieses Bildes bearbeiten. Mein Original bleibt in der Bibliothek.",
    "Wähle eine PNG- oder JPEG-Datei bis 8 MB aus dieser Bibliothek.",
  ],
  pt: [
    "Nova imagem",
    "Editar uma cópia ·",
    "Autorizo o fornecedor a editar uma cópia desta imagem. O original permanece na biblioteca.",
    "Escolha um PNG ou JPEG de até 8 MB desta biblioteca.",
  ],
  nl: [
    "Nieuwe afbeelding",
    "Kopie bewerken ·",
    "Ik geef de aanbieder toestemming om een kopie van deze afbeelding te bewerken. Het origineel blijft in de bibliotheek.",
    "Kies een PNG of JPEG van maximaal 8 MB uit deze bibliotheek.",
  ],
  pl: [
    "Nowy obraz",
    "Edytuj kopię ·",
    "Zezwalam dostawcy usługi na edycję kopii tego obrazu. Oryginał pozostanie w bibliotece.",
    "Wybierz z tej biblioteki plik PNG lub JPEG o rozmiarze do 8 MB.",
  ],
  ro: [
    "Imagine nouă",
    "Editează o copie ·",
    "Permit furnizorului să editeze o copie a acestei imagini. Originalul rămâne în bibliotecă.",
    "Alege din această bibliotecă un fișier PNG sau JPEG de cel mult 8 MB.",
  ],
  tr: [
    "Yeni görsel",
    "Kopyayı düzenle ·",
    "Sağlayıcının bu görselin bir kopyasını düzenlemesine izin veriyorum. Asıl görsel kitaplıkta kalır.",
    "Bu kitaplıktan en fazla 8 MB boyutunda bir PNG veya JPEG seçin.",
  ],
  uk: [
    "Нове зображення",
    "Редагувати копію ·",
    "Дозволяю постачальнику послуги редагувати копію цього зображення. Оригінал залишиться в бібліотеці.",
    "Виберіть із цієї бібліотеки файл PNG або JPEG розміром до 8 МБ.",
  ],
  ru: [
    "Новое изображение",
    "Изменить копию ·",
    "Разрешаю поставщику услуги изменить копию этого изображения. Оригинал останется в библиотеке.",
    "Выберите в этой библиотеке файл PNG или JPEG размером до 8 МБ.",
  ],
  ar: [
    "صورة جديدة",
    "تعديل نسخة ·",
    "أسمح لمزوّد الخدمة بتعديل نسخة من هذه الصورة. تبقى الصورة الأصلية في المكتبة.",
    "اختر من هذه المكتبة صورة PNG أو JPEG بحجم لا يتجاوز 8 ميغابايت.",
  ],
  hi: [
    "नई इमेज",
    "कॉपी में बदलाव करें ·",
    "मैं सेवा प्रदाता को इस इमेज की कॉपी में बदलाव करने की अनुमति देता हूँ। मूल इमेज लाइब्रेरी में रहेगी।",
    "इस लाइब्रेरी से 8 MB तक की PNG या JPEG फ़ाइल चुनें।",
  ],
  ja: [
    "新しい画像",
    "コピーを編集 ·",
    "サービス提供者がこの画像のコピーを編集することに同意します。元の画像はライブラリに残ります。",
    "このライブラリから 8 MB 以下の PNG または JPEG を選んでください。",
  ],
  ko: [
    "새 이미지",
    "사본 편집 ·",
    "서비스 제공자가 이 이미지의 사본을 편집하도록 허용합니다. 원본은 라이브러리에 보관됩니다.",
    "이 라이브러리에서 8MB 이하의 PNG 또는 JPEG 파일을 선택하세요.",
  ],
  zh: [
    "新建图片",
    "编辑副本 ·",
    "我允许服务提供商编辑这张图片的副本。原图会保留在素材库中。",
    "请从此素材库中选择不超过 8 MB 的 PNG 或 JPEG 文件。",
  ],
  vi: [
    "Ảnh mới",
    "Chỉnh sửa bản sao ·",
    "Tôi cho phép nhà cung cấp dịch vụ chỉnh sửa một bản sao của ảnh này. Ảnh gốc vẫn ở trong thư viện.",
    "Chọn một ảnh PNG hoặc JPEG tối đa 8 MB trong thư viện này.",
  ],
  da: [
    "Nyt billede",
    "Rediger en kopi ·",
    "Jeg giver udbyderen lov til at redigere en kopi af billedet. Originalen forbliver i biblioteket.",
    "Vælg en PNG- eller JPEG-fil på højst 8 MB fra dette bibliotek.",
  ],
  sv: [
    "Ny bild",
    "Redigera en kopia ·",
    "Jag tillåter att leverantören redigerar en kopia av den här bilden. Originalet finns kvar i biblioteket.",
    "Välj en PNG- eller JPEG-fil på högst 8 MB från det här biblioteket.",
  ],
  no: [
    "Nytt bilde",
    "Rediger en kopi ·",
    "Jeg gir leverandøren tillatelse til å redigere en kopi av dette bildet. Originalen blir værende i biblioteket.",
    "Velg en PNG- eller JPEG-fil på opptil 8 MB fra dette biblioteket.",
  ],
  fi: [
    "Uusi kuva",
    "Muokkaa kopiota ·",
    "Annan palveluntarjoajalle luvan muokata tämän kuvan kopiota. Alkuperäinen säilyy kirjastossa.",
    "Valitse tästä kirjastosta enintään 8 Mt:n PNG- tai JPEG-tiedosto.",
  ],
  cs: [
    "Nový obrázek",
    "Upravit kopii ·",
    "Dovoluji poskytovateli upravit kopii tohoto obrázku. Originál zůstane v knihovně.",
    "Vyberte z této knihovny soubor PNG nebo JPEG o velikosti do 8 MB.",
  ],
  hu: [
    "Új kép",
    "Másolat szerkesztése ·",
    "Engedélyezem, hogy a szolgáltató szerkessze a kép másolatát. Az eredeti a könyvtárban marad.",
    "Válassz ebből a könyvtárból egy legfeljebb 8 MB-os PNG- vagy JPEG-fájlt.",
  ],
  el: [
    "Νέα εικόνα",
    "Επεξεργασία αντιγράφου ·",
    "Επιτρέπω στον πάροχο να επεξεργαστεί ένα αντίγραφο της εικόνας. Το πρωτότυπο παραμένει στη βιβλιοθήκη.",
    "Επιλέξτε από αυτή τη βιβλιοθήκη ένα PNG ή JPEG έως 8 MB.",
  ],
  he: [
    "תמונה חדשה",
    "עריכת עותק ·",
    "אני נותן לספק השירות הרשאה לערוך עותק של התמונה. המקור יישאר בספרייה.",
    "יש לבחור מהספרייה הזו קובץ PNG או JPEG בגודל של עד 8 MB.",
  ],
  id: [
    "Gambar baru",
    "Edit salinan ·",
    "Saya mengizinkan penyedia layanan mengedit salinan gambar ini. Gambar asli tetap tersimpan di pustaka.",
    "Pilih file PNG atau JPEG hingga 8 MB dari pustaka ini.",
  ],
  th: [
    "รูปภาพใหม่",
    "แก้ไขสำเนา ·",
    "ฉันอนุญาตให้ผู้ให้บริการแก้ไขสำเนาของรูปภาพนี้ ต้นฉบับจะยังอยู่ในคลัง",
    "เลือกไฟล์ PNG หรือ JPEG ขนาดไม่เกิน 8 MB จากคลังนี้",
  ],
};

export function imageEditEntries(language: InterfaceLanguage) {
  return rows.en.map((key, index) => [key, rows[language][index]]);
}
