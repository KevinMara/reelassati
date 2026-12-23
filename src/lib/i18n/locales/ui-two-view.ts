import type { InterfaceLanguage } from "@contracts/interface-language";

const rows: Record<InterfaceLanguage, [string, string, string, string]> = {
  en: ["Two-view copy", "Left half on top", "Right half on top", "Drag the slider to check both halves. Watch for faces or text crossing the middle."],
  it: ["Copia a due riquadri", "Metà sinistra in alto", "Metà destra in alto", "Sposta il cursore per controllare entrambe le metà. Verifica che il taglio al centro non divida volti o scritte."],
  es: ["Copia con dos vistas", "Mitad izquierda arriba", "Mitad derecha arriba", "Mueve el control para revisar ambas mitades. Comprueba que el corte central no divida caras ni texto."],
  fr: ["Copie à deux vues", "Moitié gauche en haut", "Moitié droite en haut", "Faites glisser le curseur pour vérifier les deux moitiés. Vérifiez que la séparation ne coupe aucun visage ni texte."],
  de: ["Kopie mit zwei Ansichten", "Linke Hälfte oben", "Rechte Hälfte oben", "Prüfe mit dem Regler beide Hälften. Achte darauf, dass die Mitte keine Gesichter oder Texte teilt."],
  pt: ["Cópia com duas vistas", "Metade esquerda em cima", "Metade direita em cima", "Deslize o controle para conferir as duas metades. Veja se o corte central divide rostos ou textos."],
  nl: ["Kopie met twee beelden", "Linkerhelft boven", "Rechterhelft boven", "Sleep de schuifregelaar om beide helften te bekijken. Let op gezichten of tekst die door het midden lopen."],
  pl: ["Kopia z dwoma widokami", "Lewa połowa u góry", "Prawa połowa u góry", "Przesuń suwak i sprawdź obie połowy. Upewnij się, że podział nie przecina twarzy ani tekstu."],
  ro: ["Copie cu două cadre", "Jumătatea stângă sus", "Jumătatea dreaptă sus", "Trage glisorul și verifică ambele jumătăți. Vezi dacă linia centrală taie fețe sau texte."],
  tr: ["İki görünümlü kopya", "Sol yarı üstte", "Sağ yarı üstte", "Kaydırıcıyı sürükleyerek iki yarıyı da kontrol edin. Ortadaki ayrım yüzleri veya metni kesmesin."],
  uk: ["Копія з двома ракурсами", "Ліва половина вгорі", "Права половина вгорі", "Перетягніть повзунок і перевірте обидві половини. Стежте, щоб межа не перетинала обличчя чи текст."],
  ru: ["Копия с двумя кадрами", "Левая половина сверху", "Правая половина сверху", "Переместите ползунок и проверьте обе половины. Убедитесь, что граница не пересекает лица или текст."],
  ar: ["نسخة بعرضين", "النصف الأيسر في الأعلى", "النصف الأيمن في الأعلى", "اسحب شريط التمرير لتفقد النصفين. تأكد من أن خط المنتصف لا يقسم الوجوه أو النصوص."],
  hi: ["दो दृश्यों वाली कॉपी", "बायाँ हिस्सा ऊपर", "दायाँ हिस्सा ऊपर", "स्लाइडर खिसकाकर दोनों हिस्से जाँचें। देखें कि बीच से कोई चेहरा या लिखा हुआ पाठ न कटे।"],
  ja: ["2画面のコピー", "左半分を上に", "右半分を上に", "スライダーを動かして両側を確認し、顔や文字が中央で切れていないか確かめてください。"],
  ko: ["두 화면 복사본", "왼쪽 절반을 위로", "오른쪽 절반을 위로", "슬라이더를 움직여 양쪽을 확인하세요. 얼굴이나 글자가 가운데에서 잘리지 않는지 살펴보세요."],
  zh: ["双画面副本", "左半边在上", "右半边在上", "拖动滑块检查两边，留意画面中线是否切到了人脸或文字。"],
  vi: ["Bản sao hai khung hình", "Nửa trái ở trên", "Nửa phải ở trên", "Kéo thanh trượt để kiểm tra cả hai nửa. Hãy xem đường giữa có cắt qua khuôn mặt hay chữ không."],
  da: ["Kopi med to visninger", "Venstre halvdel øverst", "Højre halvdel øverst", "Træk i skyderen for at se begge halvdele. Tjek, at midterlinjen ikke skærer ansigter eller tekst over."],
  sv: ["Kopia med två vyer", "Vänster halva överst", "Höger halva överst", "Dra reglaget för att granska båda halvorna. Se till att mittlinjen inte delar ansikten eller text."],
  no: ["Kopi med to visninger", "Venstre halvdel øverst", "Høyre halvdel øverst", "Dra glidebryteren for å sjekke begge halvdelene. Se etter ansikter eller tekst som deles på midten."],
  fi: ["Kahden näkymän kopio", "Vasen puoli ylös", "Oikea puoli ylös", "Tarkista molemmat puolet liukusäätimellä. Varmista, ettei keskiviiva leikkaa kasvoja tai tekstiä."],
  cs: ["Kopie se dvěma záběry", "Levá polovina nahoře", "Pravá polovina nahoře", "Posouváním jezdce zkontrolujte obě poloviny. Sledujte, jestli středová čára neprotíná obličeje nebo text."],
  hu: ["Kétképes másolat", "Bal oldal felül", "Jobb oldal felül", "A csúszkával ellenőrizd mindkét oldalt. Figyeld meg, hogy a középvonal kettévág-e arcot vagy szöveget."],
  el: ["Αντίγραφο με δύο προβολές", "Αριστερό μισό επάνω", "Δεξί μισό επάνω", "Σύρε το ρυθμιστικό για να ελέγξεις και τα δύο μισά. Δες αν η κεντρική γραμμή κόβει πρόσωπα ή κείμενο."],
  he: ["עותק עם שתי תצוגות", "החצי השמאלי למעלה", "החצי הימני למעלה", "גררו את המחוון כדי לבדוק את שני החצאים. ודאו שקו האמצע לא חוצה פנים או טקסט."],
  id: ["Salinan dua tampilan", "Bagian kiri di atas", "Bagian kanan di atas", "Geser penggeser untuk memeriksa kedua bagian. Pastikan garis tengah tidak memotong wajah atau teks."],
  th: ["สำเนาแบบสองภาพ", "ครึ่งซ้ายอยู่ด้านบน", "ครึ่งขวาอยู่ด้านบน", "ลากแถบเลื่อนเพื่อตรวจดูทั้งสองฝั่ง ระวังอย่าให้เส้นแบ่งกลางตัดผ่านใบหน้าหรือข้อความ"],
};

export const twoViewUi = Object.fromEntries(
  Object.entries(rows).map(([code, labels]) => [
    code, Object.fromEntries(rows.en.map((key, i) => [key, labels[i]])),
  ])
);
