import type { InterfaceLanguage } from "@contracts/interface-language";

const keys = [
  "Refine edges",
  "Erase",
  "Restore",
  "Pan",
  "Brush size",
  "Zoom",
  "Drag to paint, or use the arrow keys and Space.",
] as const;

const rows: Record<Exclude<InterfaceLanguage, "en">, string> = {
  it: "Rifinisci bordi|Cancella|Recupera|Sposta|Dimensione pennello|Zoom|Trascina per dipingere o usa le frecce e la barra spaziatrice.",
  es: "Afinar bordes|Borrar|Restaurar|Desplazar|Tamaño del pincel|Zoom|Arrastra para pintar o usa las flechas y la barra espaciadora.",
  fr: "Affiner les contours|Effacer|Restaurer|Déplacer|Taille du pinceau|Zoom|Faites glisser pour peindre ou utilisez les flèches et la barre d’espace.",
  de: "Kanten verfeinern|Radieren|Wiederherstellen|Verschieben|Pinselgröße|Zoom|Ziehe zum Malen oder verwende die Pfeiltasten und die Leertaste.",
  pt: "Refinar bordas|Apagar|Restaurar|Mover|Tamanho do pincel|Zoom|Arraste para pintar ou use as setas e a barra de espaço.",
  nl: "Randen verfijnen|Wissen|Terughalen|Verschuiven|Penseelgrootte|Zoom|Sleep om te tekenen of gebruik de pijltjestoetsen en de spatiebalk.",
  pl: "Popraw krawędzie|Wymaż|Przywróć|Przesuń|Rozmiar pędzla|Powiększenie|Przeciągnij, aby malować, lub użyj strzałek i spacji.",
  ro: "Rafinează marginile|Șterge|Restabilește|Deplasează|Dimensiunea pensulei|Zoom|Trage pentru a picta sau folosește săgețile și bara de spațiu.",
  tr: "Kenarları düzelt|Sil|Geri yükle|Kaydır|Fırça boyutu|Yakınlaştırma|Boyamak için sürükle veya ok tuşlarını ve boşluk çubuğunu kullan.",
  uk: "Уточнити краї|Стерти|Відновити|Перемістити|Розмір пензля|Масштаб|Малюйте перетягуванням або використовуйте стрілки та пробіл.",
  ru: "Уточнить края|Стереть|Восстановить|Переместить|Размер кисти|Масштаб|Проведите кистью или используйте стрелки и пробел.",
  ar: "تحسين الحواف|مسح|استعادة|تحريك|حجم الفرشاة|تكبير|اسحب للرسم أو استخدم مفاتيح الأسهم ومفتاح المسافة.",
  hi: "किनारे सुधारें|मिटाएँ|बहाल करें|खिसकाएँ|ब्रश का आकार|ज़ूम|पेंट करने के लिए खींचें या तीर वाली कुंजियों और स्पेस बार का इस्तेमाल करें।",
  ja: "境界を調整|消す|復元|移動|ブラシサイズ|ズーム|ドラッグして塗るか、矢印キーとスペースキーを使います。",
  ko: "가장자리 다듬기|지우기|복원|이동|브러시 크기|확대/축소|드래그하여 칠하거나 방향키와 스페이스바를 사용하세요.",
  zh: "精细调整边缘|擦除|还原|平移|画笔大小|缩放|拖动进行涂抹，也可使用方向键和空格键。",
  vi: "Tinh chỉnh viền|Xóa|Khôi phục|Di chuyển|Cỡ cọ|Thu phóng|Kéo để vẽ hoặc dùng phím mũi tên và phím cách.",
  da: "Finjuster kanter|Slet|Gendan|Flyt|Penselstørrelse|Zoom|Træk for at male, eller brug piletasterne og mellemrumstasten.",
  sv: "Förfina kanter|Sudda|Måla tillbaka|Panorera|Penselstorlek|Zoom|Dra för att måla eller använd piltangenterna och mellanslag.",
  no: "Finjuster kanter|Visk ut|Gjenopprett|Panorer|Penselstørrelse|Zoom|Dra for å male, eller bruk piltastene og mellomromstasten.",
  fi: "Tarkenna reunoja|Pyyhi|Palauta alue|Siirrä|Siveltimen koko|Zoomaus|Maalaa vetämällä tai käytä nuolinäppäimiä ja välilyöntiä.",
  cs: "Doladit okraje|Vymazat|Vrátit oblast|Posunout|Velikost štětce|Přiblížení|Malujte tažením nebo použijte šipky a mezerník.",
  hu: "Szélek finomítása|Törlés|Visszafestés|Mozgatás|Ecsetméret|Nagyítás|A festéshez húzd az ecsetet, vagy használd a nyílbillentyűket és a szóközt.",
  el: "Βελτίωση άκρων|Σβήσιμο|Επαναφορά περιοχής|Μετακίνηση|Μέγεθος πινέλου|Ζουμ|Σύρετε για να βάψετε ή χρησιμοποιήστε τα βέλη και το πλήκτρο διαστήματος.",
  he: "שיפור הקצוות|מחיקה|שחזור|הזזה|גודל המברשת|זום|גררו כדי לצבוע או השתמשו במקשי החיצים ובמקש הרווח.",
  id: "Perhalus tepi|Hapus|Pulihkan|Geser|Ukuran kuas|Zoom|Seret untuk melukis atau gunakan tombol panah dan spasi.",
  th: "ปรับขอบ|ลบ|คืนค่า|เลื่อน|ขนาดแปรง|ซูม|ลากเพื่อระบายสี หรือใช้ปุ่มลูกศรและแป้นเว้นวรรค",
};

export const cutoutBrushUi: Partial<
  Record<InterfaceLanguage, Record<string, string>>
> = Object.fromEntries(
  Object.entries(rows).map(([code, row]) => {
    const values = row.split("|");
    if (values.length !== keys.length)
      throw new Error("Incomplete brush labels");
    return [
      code,
      Object.fromEntries(keys.map((key, index) => [key, values[index]])),
    ];
  })
);
