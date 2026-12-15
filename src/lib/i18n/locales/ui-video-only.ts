import type { InterfaceLanguage } from "@contracts/interface-language";

const copy: Record<InterfaceLanguage, [string, string, string]> = {
  en: [
    "No audio track",
    "This copy has no audio track. If the post has sound, upload the original video to keep it.",
    "Use without audio",
  ],
  it: [
    "Nessuna traccia audio",
    "Questa copia non ha una traccia audio. Se il post ha l’audio, carica il video originale per conservarlo.",
    "Usa senza audio",
  ],
  es: [
    "Sin pista de audio",
    "Esta copia no tiene pista de audio. Si la publicación tiene sonido, sube el vídeo original para conservarlo.",
    "Usar sin audio",
  ],
  fr: [
    "Aucune piste audio",
    "Cette copie n’a pas de piste audio. Si la publication contient du son, importez la vidéo d’origine pour le conserver.",
    "Utiliser sans son",
  ],
  de: [
    "Keine Tonspur",
    "Diese Kopie hat keine Tonspur. Wenn der Beitrag Ton hat, lade das Originalvideo hoch, um den Ton zu behalten.",
    "Ohne Ton verwenden",
  ],
  pt: [
    "Sem faixa de áudio",
    "Esta cópia não tem faixa de áudio. Se a publicação tiver som, envie o vídeo original para manter o áudio.",
    "Usar sem áudio",
  ],
  nl: [
    "Geen audiospoor",
    "Deze kopie heeft geen audiospoor. Als het bericht geluid heeft, upload dan de originele video om het geluid te behouden.",
    "Zonder geluid gebruiken",
  ],
  pl: [
    "Brak ścieżki dźwiękowej",
    "Ta kopia nie ma ścieżki dźwiękowej. Jeśli post ma dźwięk, prześlij oryginalny film, aby zachować dźwięk.",
    "Użyj bez dźwięku",
  ],
  ro: [
    "Fără pistă audio",
    "Această copie nu are pistă audio. Dacă postarea are sunet, încarcă videoclipul original pentru a păstra sunetul.",
    "Folosește fără sunet",
  ],
  tr: [
    "Ses parçası yok",
    "Bu kopyada ses parçası yok. Gönderide ses varsa sesi korumak için orijinal videoyu yükleyin.",
    "Sessiz kullan",
  ],
  uk: [
    "Немає звукової доріжки",
    "У цій копії немає звукової доріжки. Якщо в дописі є звук, завантажте оригінальне відео, щоб зберегти звук.",
    "Використати без звуку",
  ],
  ru: [
    "Нет звуковой дорожки",
    "В этой копии нет звуковой дорожки. Если в публикации есть звук, загрузите исходное видео, чтобы сохранить звук.",
    "Использовать без звука",
  ],
  ar: [
    "لا يوجد مسار صوتي",
    "لا تحتوي هذه النسخة على مسار صوتي. إذا كان المنشور يتضمن صوتًا، فارفع الفيديو الأصلي للاحتفاظ بالصوت.",
    "استخدام بدون صوت",
  ],
  hi: [
    "कोई ऑडियो ट्रैक नहीं है",
    "इस कॉपी में कोई ऑडियो ट्रैक नहीं है। अगर पोस्ट में आवाज़ है, तो उसे बनाए रखने के लिए मूल वीडियो अपलोड करें।",
    "बिना ऑडियो के इस्तेमाल करें",
  ],
  ja: [
    "音声トラックがありません",
    "このコピーには音声トラックがありません。投稿に音声がある場合は、元の動画をアップロードすると音声を残せます。",
    "音声なしで使用",
  ],
  ko: [
    "오디오 트랙 없음",
    "이 사본에는 오디오 트랙이 없습니다. 게시물에 소리가 있다면 원본 동영상을 업로드해 소리를 유지하세요.",
    "소리 없이 사용",
  ],
  zh: [
    "无音轨",
    "此副本没有音轨。如果帖子中有声音，请上传原始视频以保留声音。",
    "不带声音使用",
  ],
  vi: [
    "Không có rãnh âm thanh",
    "Bản sao này không có rãnh âm thanh. Nếu bài đăng có âm thanh, hãy tải video gốc lên để giữ lại âm thanh.",
    "Dùng không có âm thanh",
  ],
  da: [
    "Intet lydspor",
    "Denne kopi har ikke noget lydspor. Hvis opslaget har lyd, skal du uploade den originale video for at bevare lyden.",
    "Brug uden lyd",
  ],
  sv: [
    "Inget ljudspår",
    "Den här kopian saknar ljudspår. Om inlägget har ljud kan du ladda upp originalvideon för att behålla ljudet.",
    "Använd utan ljud",
  ],
  no: [
    "Mangler lydspor",
    "Denne kopien har ikke noe lydspor. Hvis innlegget har lyd, kan du laste opp originalvideoen for å beholde lyden.",
    "Bruk uten lyd",
  ],
  fi: [
    "Ei ääniraitaa",
    "Tässä kopiossa ei ole ääniraitaa. Jos julkaisussa on ääntä, lataa alkuperäinen video palveluun, jotta ääni säilyy.",
    "Käytä ilman ääntä",
  ],
  cs: [
    "Chybí zvuková stopa",
    "Tato kopie nemá zvukovou stopu. Pokud příspěvek obsahuje zvuk, nahrajte původní video, aby se zvuk zachoval.",
    "Použít bez zvuku",
  ],
  hu: [
    "Nincs hangsáv",
    "Ennek a másolatnak nincs hangsávja. Ha a bejegyzésben van hang, a megőrzéséhez töltsd fel az eredeti videót.",
    "Használat hang nélkül",
  ],
  el: [
    "Δεν υπάρχει κομμάτι ήχου",
    "Αυτό το αντίγραφο δεν έχει κομμάτι ήχου. Αν η ανάρτηση έχει ήχο, ανεβάστε το αρχικό βίντεο για να διατηρήσετε τον ήχο.",
    "Χρήση χωρίς ήχο",
  ],
  he: [
    "אין רצועת שמע",
    "בעותק הזה אין רצועת שמע. אם בפוסט יש צליל, אפשר להעלות את הסרטון המקורי כדי לשמור על הצליל.",
    "שימוש ללא שמע",
  ],
  id: [
    "Tidak ada trek audio",
    "Salinan ini tidak memiliki trek audio. Jika postingan memiliki suara, unggah video asli agar suaranya tetap ada.",
    "Gunakan tanpa suara",
  ],
  th: [
    "ไม่มีแทร็กเสียง",
    "สำเนานี้ไม่มีแทร็กเสียง หากโพสต์มีเสียง ให้อัปโหลดวิดีโอต้นฉบับเพื่อเก็บเสียงไว้",
    "ใช้แบบไม่มีเสียง",
  ],
};

export const videoOnlyUi: Record<string, Record<string, string>> =
  Object.fromEntries(
    Object.entries(copy).map(([code, labels]) => [
      code,
      Object.fromEntries(copy.en.map((key, index) => [key, labels[index]])),
    ])
  );
