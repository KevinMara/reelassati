import type { InterfaceLanguage } from "@contracts/interface-language";

export const editorInteractionKeys = [
  "Build my edit",
  "Canvas & duration",
  "Canvas and duration for the complete edit.",
  "Cost follows your edit plan",
  "Edit selected item",
  "Estimate edit",
  "Fill",
  "Flip horizontal",
  "Maximum effort · automatic extras · no fixed media limit",
  "More options",
  "Only completed work is charged.",
  "Reset transform",
  "Resize selected item",
  "Review and plan",
  "Supporting media is estimated after planning.",
  "Your edit plan is ready.",
  "images",
  "videos",
  "Rotate 90°",
  "Some steps could not finish; see the details below.",
  "Would you like me to add the suggested extras too?",
  "I'm working on your edit…",
  "I couldn't complete this edit. Your saved work is still available.",
  "Here's my plan. Apply it when you're ready.",
  "I've prepared the steps for your edit.",
  "I transcribed the footage.",
  "I reviewed the footage.",
  "I moved the playhead.",
  "I organized the story sections.",
] as const;
const rows: Partial<Record<InterfaceLanguage, string>> = {
  it: "Crea il mio montaggio|Formato e durata|Formato e durata dell'intero montaggio.|Il costo dipende dal piano di montaggio|Modifica l'elemento selezionato|Stima il montaggio|Riempi|Rifletti orizzontalmente|Massimo impegno · extra automatici · nessun limite fisso ai media|Altre opzioni|Paghi solo il lavoro completato.|Ripristina trasformazione|Ridimensiona l'elemento selezionato|Analisi e piano|I media di supporto vengono stimati dopo la pianificazione.|Il piano di montaggio è pronto.|immagini|video|Ruota di 90°|Alcuni passaggi non sono terminati; trovi i dettagli sotto.|Vuoi che aggiunga anche gli extra suggeriti?|Sto lavorando al tuo montaggio…|Non sono riuscito a completare il montaggio. Il lavoro salvato è ancora disponibile.|Ecco il piano. Applicalo quando vuoi.|Ho preparato i passaggi per il tuo montaggio.|Ho trascritto le riprese.|Ho analizzato le riprese.|Ho spostato il cursore di riproduzione.|Ho organizzato le sezioni della storia.",
  es: "Crear mi edición|Formato y duración|Formato y duración de toda la edición.|El coste depende del plan de edición|Editar elemento seleccionado|Estimar edición|Rellenar|Voltear horizontalmente|Máximo esfuerzo · extras automáticos · sin límite fijo de medios|Más opciones|Solo se cobra el trabajo completado.|Restablecer transformación|Cambiar tamaño del elemento seleccionado|Revisión y plan|Los medios de apoyo se estiman después de planificar.|Tu plan de edición está listo.|imágenes|vídeos|Girar 90°|Algunos pasos no terminaron; consulta los detalles abajo.|¿Quieres que añada también los extras sugeridos?|Estoy trabajando en tu edición…|No pude completar esta edición. Tu trabajo guardado sigue disponible.|Aquí tienes mi plan. Aplícalo cuando quieras.|He preparado los pasos de tu edición.|He transcrito el material.|He revisado el material.|He movido el cabezal de reproducción.|He organizado las secciones de la historia.",
  fr: "Créer mon montage|Format et durée|Format et durée du montage complet.|Le coût dépend du plan de montage|Modifier l’élément sélectionné|Estimer le montage|Remplir|Retourner horizontalement|Effort maximal · ajouts automatiques · aucune limite fixe de médias|Autres options|Seul le travail terminé est facturé.|Réinitialiser la transformation|Redimensionner l’élément sélectionné|Analyse et plan|Les médias complémentaires sont estimés après la planification.|Votre plan de montage est prêt.|images|vidéos|Pivoter de 90°|Certaines étapes n’ont pas abouti ; consultez les détails ci-dessous.|Voulez-vous que j’ajoute aussi les éléments suggérés ?|Je travaille sur votre montage…|Je n’ai pas pu terminer ce montage. Votre travail enregistré reste disponible.|Voici mon plan. Appliquez-le quand vous le souhaitez.|J’ai préparé les étapes de votre montage.|J’ai transcrit les séquences.|J’ai analysé les séquences.|J’ai déplacé la tête de lecture.|J’ai organisé les sections du récit.",
  de: "Meinen Schnitt erstellen|Format und Dauer|Format und Dauer des gesamten Schnitts.|Die Kosten richten sich nach dem Schnittplan|Ausgewähltes Element bearbeiten|Schnitt schätzen|Ausfüllen|Horizontal spiegeln|Maximaler Aufwand · automatische Extras · kein festes Medienlimit|Weitere Optionen|Nur abgeschlossene Arbeit wird berechnet.|Transformation zurücksetzen|Größe des ausgewählten Elements ändern|Prüfung und Plan|Ergänzende Medien werden nach der Planung geschätzt.|Dein Schnittplan ist fertig.|Bilder|Videos|Um 90° drehen|Einige Schritte konnten nicht abgeschlossen werden; Details stehen unten.|Soll ich auch die vorgeschlagenen Extras hinzufügen?|Ich arbeite an deinem Schnitt…|Ich konnte diesen Schnitt nicht abschließen. Deine gespeicherte Arbeit bleibt verfügbar.|Hier ist mein Plan. Wende ihn an, wenn du bereit bist.|Ich habe die Schritte für deinen Schnitt vorbereitet.|Ich habe das Material transkribiert.|Ich habe das Material geprüft.|Ich habe den Abspielkopf verschoben.|Ich habe die Erzählabschnitte geordnet.",
  pt: "Criar a minha edição|Formato e duração|Formato e duração da edição completa.|O custo depende do plano de edição|Editar elemento selecionado|Estimar edição|Preencher|Inverter horizontalmente|Esforço máximo · extras automáticos · sem limite fixo de ficheiros|Mais opções|Só é cobrado o trabalho concluído.|Repor transformação|Redimensionar elemento selecionado|Análise e plano|Os ficheiros de apoio são estimados após o planeamento.|O teu plano de edição está pronto.|imagens|vídeos|Rodar 90°|Alguns passos não terminaram; consulta os detalhes abaixo.|Queres que adicione também os extras sugeridos?|Estou a trabalhar na tua edição…|Não consegui concluir esta edição. O teu trabalho guardado continua disponível.|Aqui está o meu plano. Aplica-o quando quiseres.|Preparei os passos da tua edição.|Transcrevi as filmagens.|Analisei as filmagens.|Desloquei o cursor de reprodução.|Organizei as secções da história.",
  nl: "Mijn montage maken|Formaat en duur|Formaat en duur van de volledige montage.|De kosten volgen je montageplan|Geselecteerd item bewerken|Montagekosten schatten|Vullen|Horizontaal spiegelen|Maximale inspanning · automatische extra’s · geen vaste medialimiet|Meer opties|Alleen voltooid werk wordt in rekening gebracht.|Transformatie herstellen|Geselecteerd item vergroten of verkleinen|Beoordeling en plan|Aanvullende media worden na de planning geschat.|Je montageplan is klaar.|afbeeldingen|video’s|90° draaien|Sommige stappen zijn niet voltooid; zie de details hieronder.|Wil je dat ik ook de voorgestelde extra’s toevoeg?|Ik werk aan je montage…|Ik kon deze montage niet voltooien. Je opgeslagen werk blijft beschikbaar.|Dit is mijn plan. Pas het toe wanneer je wilt.|Ik heb de stappen voor je montage voorbereid.|Ik heb het beeldmateriaal getranscribeerd.|Ik heb het beeldmateriaal beoordeeld.|Ik heb de afspeelkop verplaatst.|Ik heb de verhaalonderdelen geordend.",
  pl: "Utwórz mój montaż|Format i czas trwania|Format i czas trwania całego montażu.|Koszt zależy od planu montażu|Edytuj wybrany element|Oszacuj montaż|Wypełnij|Odbij w poziomie|Maksymalny wysiłek · automatyczne dodatki · bez stałego limitu mediów|Więcej opcji|Opłaty dotyczą tylko ukończonej pracy.|Resetuj przekształcenie|Zmień rozmiar wybranego elementu|Analiza i plan|Materiały uzupełniające są szacowane po zaplanowaniu.|Plan montażu jest gotowy.|obrazy|filmy|Obróć o 90°|Niektóre kroki nie zostały ukończone; szczegóły znajdziesz poniżej.|Czy dodać też sugerowane dodatki?|Pracuję nad Twoim montażem…|Nie udało mi się ukończyć montażu. Zapisana praca jest nadal dostępna.|Oto mój plan. Zastosuj go, gdy będziesz gotowy.|Plan działań dla Twojego montażu jest przygotowany.|Transkrypcja materiału jest gotowa.|Analiza materiału jest gotowa.|Pozycja odtwarzania została zmieniona.|Sekcje opowieści zostały uporządkowane.",
  ro: "Creează montajul meu|Format și durată|Formatul și durata întregului montaj.|Costul depinde de planul de montaj|Editează elementul selectat|Estimează montajul|Umple|Oglindește orizontal|Efort maxim · completări automate · fără limită fixă de materiale|Mai multe opțiuni|Se taxează doar lucrul finalizat.|Resetează transformarea|Redimensionează elementul selectat|Analiză și plan|Materialele suplimentare sunt estimate după planificare.|Planul tău de montaj este gata.|imagini|videoclipuri|Rotește cu 90°|Unii pași nu s-au încheiat; vezi detaliile de mai jos.|Vrei să adaug și completările sugerate?|Lucrez la montajul tău…|Nu am putut finaliza montajul. Lucrul salvat este încă disponibil.|Iată planul meu. Aplică-l când dorești.|Am pregătit pașii pentru montajul tău.|Am transcris filmările.|Am analizat filmările.|Am mutat cursorul de redare.|Am organizat secțiunile poveștii.",
  tr: "Kurgumu oluştur|Tuval ve süre|Tüm kurgunun tuvali ve süresi.|Maliyet kurgu planına göre belirlenir|Seçili öğeyi düzenle|Kurgu maliyetini tahmin et|Doldur|Yatay çevir|Azami çaba · otomatik ekler · sabit medya sınırı yok|Diğer seçenekler|Yalnızca tamamlanan işler ücretlendirilir.|Dönüşümü sıfırla|Seçili öğeyi yeniden boyutlandır|İnceleme ve plan|Destekleyici medya planlamadan sonra tahmin edilir.|Kurgu planın hazır.|görsel|video|90° döndür|Bazı adımlar tamamlanamadı; aşağıdaki ayrıntılara bak.|Önerilen ekleri de eklememi ister misin?|Kurgun üzerinde çalışıyorum…|Bu kurguyu tamamlayamadım. Kaydedilen çalışman hâlâ kullanılabilir.|İşte planım. Hazır olduğunda uygula.|Kurgunun adımlarını hazırladım.|Görüntüleri yazıya döktüm.|Görüntüleri inceledim.|Oynatma imlecini taşıdım.|Hikâye bölümlerini düzenledim.",
  uk: "Створити мій монтаж|Формат і тривалість|Формат і тривалість усього монтажу.|Вартість залежить від плану монтажу|Редагувати вибраний елемент|Оцінити монтаж|Заповнити|Віддзеркалити горизонтально|Максимальні зусилля · автоматичні доповнення · без фіксованого ліміту медіа|Інші параметри|Оплачується лише завершена робота.|Скинути трансформацію|Змінити розмір вибраного елемента|Аналіз і план|Додаткові медіа оцінюються після планування.|План монтажу готовий.|зображення|відео|Повернути на 90°|Деякі кроки не завершено; подробиці нижче.|Додати також запропоновані доповнення?|Працюю над вашим монтажем…|Не вдалося завершити цей монтаж. Збережена робота досі доступна.|Ось мій план. Застосуйте його, коли будете готові.|Кроки для вашого монтажу підготовлено.|Матеріал транскрибовано.|Матеріал проаналізовано.|Курсор відтворення переміщено.|Розділи історії впорядковано.",
  ru: "Создать мой монтаж|Формат и длительность|Формат и длительность всего монтажа.|Стоимость зависит от плана монтажа|Редактировать выбранный элемент|Оценить монтаж|Заполнить|Отразить по горизонтали|Максимальные усилия · автоматические дополнения · без фиксированного лимита медиа|Другие параметры|Оплачивается только завершённая работа.|Сбросить трансформацию|Изменить размер выбранного элемента|Анализ и план|Дополнительные медиа оцениваются после планирования.|План монтажа готов.|изображения|видео|Повернуть на 90°|Некоторые шаги не завершены; подробности ниже.|Добавить также предложенные дополнения?|Работаю над вашим монтажом…|Не удалось завершить этот монтаж. Сохранённая работа по-прежнему доступна.|Вот мой план. Примените его, когда будете готовы.|Шаги для вашего монтажа подготовлены.|Материал расшифрован.|Материал проанализирован.|Курсор воспроизведения перемещён.|Разделы истории упорядочены.",
  ar: "إنشاء المونتاج|المقاس والمدة|مقاس المونتاج الكامل ومدته.|تعتمد التكلفة على خطة المونتاج|تعديل العنصر المحدد|تقدير المونتاج|ملء|قلب أفقي|أقصى جهد · إضافات تلقائية · دون حد ثابت للوسائط|خيارات أخرى|تُحتسب تكلفة العمل المكتمل فقط.|إعادة ضبط التحويل|تغيير حجم العنصر المحدد|مراجعة وخطة|تُقدَّر الوسائط الداعمة بعد التخطيط.|خطة المونتاج جاهزة.|صور|فيديوهات|تدوير 90°|تعذر إكمال بعض الخطوات؛ راجع التفاصيل أدناه.|هل تريد أن أضيف الإضافات المقترحة أيضًا؟|أعمل على مونتاجك…|لم أتمكن من إكمال المونتاج. لا يزال عملك المحفوظ متاحًا.|إليك خطتي. طبّقها عندما تكون جاهزًا.|أعددت خطوات المونتاج.|فرّغت الكلام في اللقطات إلى نص.|راجعت اللقطات.|نقلت مؤشر التشغيل.|نظّمت أقسام القصة.",
  hi: "मेरा संपादन बनाएँ|कैनवास और अवधि|पूरे संपादन का कैनवास और अवधि।|लागत आपके संपादन की योजना पर निर्भर है|चुना गया आइटम संपादित करें|संपादन का अनुमान लगाएँ|भरें|क्षैतिज पलटें|अधिकतम प्रयास · स्वचालित अतिरिक्त सामग्री · मीडिया की कोई तय सीमा नहीं|और विकल्प|केवल पूरा हुए काम का शुल्क लिया जाता है।|रूपांतरण रीसेट करें|चुने गए आइटम का आकार बदलें|समीक्षा और योजना|योजना के बाद सहायक मीडिया का अनुमान लगाया जाता है।|आपकी संपादन योजना तैयार है।|चित्र|वीडियो|90° घुमाएँ|कुछ चरण पूरे नहीं हो सके; नीचे विवरण देखें।|क्या सुझाई गई अतिरिक्त सामग्री भी जोड़ दूँ?|आपके संपादन पर काम जारी है…|यह संपादन पूरा नहीं हो सका। आपका सहेजा हुआ काम अब भी उपलब्ध है।|यह रही मेरी योजना। तैयार होने पर इसे लागू करें।|आपके संपादन के चरण तैयार हैं।|फ़ुटेज का लिप्यंतरण कर दिया है।|फ़ुटेज की समीक्षा कर दी है।|प्लेहेड को नई जगह ले जाया गया है।|कहानी के भाग व्यवस्थित कर दिए हैं।",
  ja: "編集を作成|画面と長さ|編集全体の画面と長さ。|費用は編集プランに基づきます|選択した項目を編集|編集費用を見積もる|埋める|左右反転|最大の処理量 · 自動追加 · メディア数の固定上限なし|その他のオプション|完了した作業のみ課金されます。|変形をリセット|選択した項目のサイズを変更|確認とプラン|補足メディアはプラン作成後に見積もります。|編集プランができました。|画像|動画|90°回転|完了できなかった手順があります。詳細は下をご確認ください。|提案した追加素材も入れましょうか？|編集中です…|この編集を完了できませんでした。保存済みの作業は引き続き利用できます。|こちらがプランです。準備ができたら適用してください。|編集の手順を用意しました。|映像の音声を書き起こしました。|映像を確認しました。|再生ヘッドを移動しました。|ストーリーのセクションを整理しました。",
  ko: "내 편집 만들기|화면과 길이|전체 편집의 화면과 길이입니다.|비용은 편집 계획에 따라 달라집니다|선택한 항목 편집|편집 비용 예상|채우기|좌우 반전|최대 노력 · 자동 추가 · 고정 미디어 수 제한 없음|추가 옵션|완료된 작업에만 요금이 부과됩니다.|변형 초기화|선택한 항목 크기 조절|검토 및 계획|보조 미디어는 계획 후 예상합니다.|편집 계획이 준비되었습니다.|이미지|동영상|90° 회전|일부 단계를 완료하지 못했습니다. 아래 세부정보를 확인하세요.|제안한 추가 자료도 넣어 드릴까요?|편집 작업 중입니다…|이 편집을 완료하지 못했습니다. 저장된 작업은 계속 이용할 수 있습니다.|제 계획입니다. 준비되면 적용하세요.|편집 단계를 준비했습니다.|영상의 음성을 받아썼습니다.|영상을 검토했습니다.|재생 헤드를 이동했습니다.|이야기 섹션을 정리했습니다.",
  zh: "开始制作剪辑|画布与时长|整个剪辑的画布与时长。|费用取决于剪辑方案|编辑所选项目|估算剪辑费用|填充|水平翻转|最大投入 · 自动补充 · 无固定素材数量上限|更多选项|仅对已完成的工作收费。|重置变换|调整所选项目大小|审阅与规划|方案确定后估算辅助素材。|剪辑方案已准备好。|图片|视频|旋转90°|部分步骤未能完成，请查看下方详情。|需要我也添加建议的补充内容吗？|正在为你剪辑…|未能完成这次剪辑。已保存的工作仍然可用。|这是我的方案，准备好后即可应用。|我已准备好剪辑步骤。|我已转写素材中的语音。|我已审阅素材。|我已移动播放头。|我已整理故事章节。",
  vi: "Tạo bản dựng của tôi|Khung hình và thời lượng|Khung hình và thời lượng của toàn bộ bản dựng.|Chi phí theo kế hoạch dựng|Chỉnh sửa mục đã chọn|Ước tính bản dựng|Lấp đầy|Lật ngang|Nỗ lực tối đa · tự động bổ sung · không giới hạn cố định số tư liệu|Tùy chọn khác|Chỉ tính phí công việc đã hoàn tất.|Đặt lại biến đổi|Đổi kích thước mục đã chọn|Đánh giá và kế hoạch|Tư liệu bổ trợ được ước tính sau khi lập kế hoạch.|Kế hoạch dựng đã sẵn sàng.|hình ảnh|video|Xoay 90°|Một số bước chưa hoàn tất; xem chi tiết bên dưới.|Bạn có muốn tôi thêm cả phần bổ sung được đề xuất không?|Tôi đang làm bản dựng của bạn…|Tôi không thể hoàn tất bản dựng này. Công việc đã lưu vẫn còn.|Đây là kế hoạch của tôi. Hãy áp dụng khi bạn sẵn sàng.|Tôi đã chuẩn bị các bước cho bản dựng.|Tôi đã chép lời trong cảnh quay.|Tôi đã xem xét cảnh quay.|Tôi đã di chuyển đầu phát.|Tôi đã sắp xếp các phần của câu chuyện.",
  da: "Lav min redigering|Format og varighed|Format og varighed for hele redigeringen.|Prisen følger din redigeringsplan|Rediger det valgte element|Beregn redigering|Udfyld|Spejlvend vandret|Maksimal indsats · automatiske tilføjelser · ingen fast mediegrænse|Flere muligheder|Kun afsluttet arbejde bliver faktureret.|Nulstil transformation|Tilpas størrelsen på det valgte element|Gennemgang og plan|Supplerende medier beregnes efter planlægningen.|Din redigeringsplan er klar.|billeder|videoer|Drej 90°|Nogle trin kunne ikke afsluttes; se detaljerne nedenfor.|Skal jeg også tilføje de foreslåede ekstra elementer?|Jeg arbejder på din redigering…|Jeg kunne ikke afslutte denne redigering. Dit gemte arbejde er stadig tilgængeligt.|Her er min plan. Anvend den, når du er klar.|Jeg har forberedt trinene til din redigering.|Jeg har transskriberet optagelserne.|Jeg har gennemgået optagelserne.|Jeg har flyttet afspilningsmarkøren.|Jeg har organiseret historiens afsnit.",
  sv: "Skapa min redigering|Format och längd|Format och längd för hela redigeringen.|Kostnaden följer din redigeringsplan|Redigera markerat objekt|Uppskatta redigering|Fyll|Vänd horisontellt|Maximal insats · automatiska tillägg · ingen fast mediegräns|Fler alternativ|Endast slutfört arbete debiteras.|Återställ transformering|Ändra storlek på markerat objekt|Granskning och plan|Kompletterande medier uppskattas efter planeringen.|Din redigeringsplan är klar.|bilder|videor|Rotera 90°|Vissa steg kunde inte slutföras; se detaljerna nedan.|Vill du att jag också lägger till de föreslagna tilläggen?|Jag arbetar på din redigering…|Jag kunde inte slutföra den här redigeringen. Ditt sparade arbete finns kvar.|Här är min plan. Tillämpa den när du är redo.|Jag har förberett stegen för din redigering.|Jag har transkriberat materialet.|Jag har granskat materialet.|Jag har flyttat uppspelningsmarkören.|Jag har ordnat berättelsens avsnitt.",
  no: "Lag redigeringen min|Format og varighet|Format og varighet for hele redigeringen.|Prisen følger redigeringsplanen din|Rediger valgt element|Beregn redigeringen|Fyll|Speilvend vannrett|Maksimal innsats · automatiske tillegg · ingen fast mediegrense|Flere alternativer|Bare fullført arbeid blir belastet.|Tilbakestill transformasjon|Endre størrelsen på valgt element|Gjennomgang og plan|Supplerende medier beregnes etter planlegging.|Redigeringsplanen din er klar.|bilder|videoer|Roter 90°|Noen trinn kunne ikke fullføres; se detaljene nedenfor.|Vil du at jeg også legger til de foreslåtte tilleggene?|Jeg jobber med redigeringen din…|Jeg kunne ikke fullføre denne redigeringen. Det lagrede arbeidet ditt er fortsatt tilgjengelig.|Her er planen min. Bruk den når du er klar.|Jeg har forberedt trinnene for redigeringen din.|Jeg har transkribert opptakene.|Jeg har gjennomgått opptakene.|Jeg har flyttet avspillingsmarkøren.|Jeg har organisert delene av historien.",
  fi: "Luo leikkaukseni|Kuvasuhde ja kesto|Koko leikkauksen kuvasuhde ja kesto.|Hinta perustuu leikkaussuunnitelmaan|Muokkaa valittua kohdetta|Arvioi leikkaus|Täytä|Käännä vaakasuunnassa|Suurin panostus · automaattiset lisäykset · ei kiinteää mediarajaa|Lisää vaihtoehtoja|Vain valmistuneesta työstä veloitetaan.|Nollaa muunnos|Muuta valitun kohteen kokoa|Tarkastus ja suunnitelma|Lisämedia arvioidaan suunnittelun jälkeen.|Leikkaussuunnitelmasi on valmis.|kuvaa|videota|Kierrä 90°|Osa vaiheista jäi kesken; katso lisätiedot alta.|Haluatko, että lisään myös ehdotetut lisäykset?|Työstän leikkaustasi…|En saanut tätä leikkausta valmiiksi. Tallennettu työsi on yhä käytettävissä.|Tässä on suunnitelmani. Ota se käyttöön, kun olet valmis.|Valmistelin leikkauksesi vaiheet.|Litteroin kuvamateriaalin puheen.|Tarkastelin kuvamateriaalin.|Siirsin toistokohdistinta.|Järjestin tarinan osiot.",
  cs: "Vytvořit můj střih|Formát a délka|Formát a délka celého střihu.|Cena vychází z plánu střihu|Upravit vybraný prvek|Odhadnout střih|Vyplnit|Převrátit vodorovně|Maximální úsilí · automatické doplňky · bez pevného limitu médií|Další možnosti|Účtuje se pouze dokončená práce.|Obnovit transformaci|Změnit velikost vybraného prvku|Kontrola a plán|Doplňková média se odhadují po plánování.|Plán střihu je připraven.|obrázky|videa|Otočit o 90°|Některé kroky se nepodařilo dokončit; podrobnosti jsou níže.|Chcete přidat i navržené doplňky?|Pracuji na vašem střihu…|Tento střih se nepodařilo dokončit. Uložená práce je stále k dispozici.|Zde je můj plán. Použijte ho, až budete připraveni.|Kroky pro váš střih jsou připravené.|Přepis záznamu je hotový.|Kontrola záznamu je hotová.|Pozice přehrávání byla posunuta.|Části příběhu jsou uspořádané.",
  hu: "Vágás elkészítése|Formátum és időtartam|A teljes vágás formátuma és időtartama.|A költség a vágási tervtől függ|Kijelölt elem szerkesztése|Vágás becslése|Kitöltés|Vízszintes tükrözés|Maximális ráfordítás · automatikus kiegészítések · nincs rögzített médiakorlát|További beállítások|Csak az elvégzett munkáért számítunk fel díjat.|Transzformáció visszaállítása|Kijelölt elem átméretezése|Elemzés és terv|A kiegészítő médiák becslése a tervezés után készül.|A vágási terv elkészült.|képek|videók|Forgatás 90°-kal|Néhány lépés nem fejeződött be; a részleteket lent találod.|Hozzáadjam a javasolt kiegészítéseket is?|Dolgozom a vágásodon…|Nem sikerült befejeznem ezt a vágást. A mentett munkád továbbra is elérhető.|Itt a tervem. Alkalmazd, amikor készen állsz.|Előkészítettem a vágás lépéseit.|Átírtam a felvétel beszédét.|Átnéztem a felvételt.|Áthelyeztem a lejátszófejet.|Rendeztem a történet szakaszait.",
  el: "Δημιουργία του μοντάζ μου|Κάδρο και διάρκεια|Κάδρο και διάρκεια ολόκληρου του μοντάζ.|Το κόστος βασίζεται στο πλάνο μοντάζ|Επεξεργασία επιλεγμένου στοιχείου|Εκτίμηση μοντάζ|Γέμισμα|Οριζόντια αναστροφή|Μέγιστη προσπάθεια · αυτόματες προσθήκες · χωρίς σταθερό όριο μέσων|Περισσότερες επιλογές|Χρεώνεται μόνο η ολοκληρωμένη εργασία.|Επαναφορά μετασχηματισμού|Αλλαγή μεγέθους επιλεγμένου στοιχείου|Έλεγχος και πλάνο|Τα υποστηρικτικά μέσα εκτιμώνται μετά τον σχεδιασμό.|Το πλάνο μοντάζ είναι έτοιμο.|εικόνες|βίντεο|Περιστροφή 90°|Ορισμένα βήματα δεν ολοκληρώθηκαν· δείτε τις λεπτομέρειες παρακάτω.|Θέλετε να προσθέσω και τις προτεινόμενες προσθήκες;|Δουλεύω στο μοντάζ σας…|Δεν μπόρεσα να ολοκληρώσω αυτό το μοντάζ. Η αποθηκευμένη εργασία σας παραμένει διαθέσιμη.|Ορίστε το πλάνο μου. Εφαρμόστε το όταν είστε έτοιμοι.|Ετοίμασα τα βήματα για το μοντάζ σας.|Απομαγνητοφώνησα το υλικό.|Εξέτασα το υλικό.|Μετακίνησα την κεφαλή αναπαραγωγής.|Οργάνωσα τις ενότητες της ιστορίας.",
  he: "יצירת העריכה שלי|מסגרת ומשך|המסגרת והמשך של העריכה כולה.|העלות נקבעת לפי תוכנית העריכה|עריכת הפריט שנבחר|הערכת העריכה|מילוי|היפוך אופקי|מאמץ מרבי · תוספות אוטומטיות · ללא מגבלה קבועה על המדיה|אפשרויות נוספות|החיוב הוא רק על עבודה שהושלמה.|איפוס טרנספורמציה|שינוי גודל הפריט שנבחר|סקירה ותוכנית|המדיה המשלימה מוערכת אחרי התכנון.|תוכנית העריכה מוכנה.|תמונות|סרטונים|סיבוב של 90°|חלק מהשלבים לא הושלמו; הפרטים מופיעים למטה.|להוסיף גם את התוספות המוצעות?|העבודה על העריכה שלך בעיצומה…|לא הצלחתי להשלים את העריכה. העבודה השמורה שלך עדיין זמינה.|הנה התוכנית שלי. אפשר להחיל אותה כשמתאים לך.|הכנתי את שלבי העריכה שלך.|תמללתי את הצילומים.|סקרתי את הצילומים.|הזזתי את סמן הניגון.|ארגנתי את חלקי הסיפור.",
  id: "Buat editan saya|Kanvas dan durasi|Kanvas dan durasi untuk seluruh editan.|Biaya mengikuti rencana pengeditan|Edit item yang dipilih|Perkirakan editan|Isi|Balik horizontal|Upaya maksimal · tambahan otomatis · tanpa batas media tetap|Opsi lainnya|Hanya pekerjaan yang selesai yang dikenakan biaya.|Atur ulang transformasi|Ubah ukuran item yang dipilih|Tinjauan dan rencana|Media pendukung diperkirakan setelah perencanaan.|Rencana pengeditan Anda siap.|gambar|video|Putar 90°|Beberapa langkah belum selesai; lihat detail di bawah.|Ingin saya tambahkan juga tambahan yang disarankan?|Saya sedang mengerjakan editan Anda…|Saya tidak dapat menyelesaikan editan ini. Pekerjaan yang tersimpan tetap tersedia.|Ini rencana saya. Terapkan saat Anda siap.|Saya telah menyiapkan langkah pengeditan Anda.|Saya telah mentranskripsikan rekaman.|Saya telah meninjau rekaman.|Saya telah memindahkan playhead.|Saya telah menata bagian cerita.",
  th: "สร้างงานตัดต่อของฉัน|กรอบภาพและความยาว|กรอบภาพและความยาวของงานตัดต่อทั้งหมด|ค่าใช้จ่ายขึ้นอยู่กับแผนตัดต่อ|แก้ไขรายการที่เลือก|ประเมินงานตัดต่อ|เติมให้เต็ม|พลิกแนวนอน|ประมวลผลเต็มที่ · เพิ่มเติมอัตโนมัติ · ไม่จำกัดจำนวนสื่อแบบตายตัว|ตัวเลือกเพิ่มเติม|คิดค่าใช้จ่ายเฉพาะงานที่เสร็จแล้ว|รีเซ็ตการแปลง|ปรับขนาดรายการที่เลือก|ตรวจสอบและวางแผน|ประเมินสื่อประกอบหลังวางแผน|แผนตัดต่อพร้อมแล้ว|ภาพ|วิดีโอ|หมุน 90°|บางขั้นตอนยังไม่เสร็จ ดูรายละเอียดด้านล่าง|ต้องการให้เพิ่มรายการที่แนะนำด้วยไหม|กำลังทำงานตัดต่อของคุณ…|ไม่สามารถตัดต่อให้เสร็จได้ งานที่บันทึกไว้ยังใช้งานได้|นี่คือแผนของฉัน ใช้ได้เมื่อคุณพร้อม|เตรียมขั้นตอนสำหรับงานตัดต่อแล้ว|ถอดเสียงจากฟุตเทจแล้ว|ตรวจสอบฟุตเทจแล้ว|ย้ายหัวอ่านแล้ว|จัดส่วนต่าง ๆ ของเรื่องแล้ว",
};

const inspectorKeys = [
  "Timing",
  "Picture",
  "Motion & crop",
  "Source in",
  "Source out",
  "Playback speed",
  "Range covers required and optional shots.",
] as const;
const inspectorRows: Partial<Record<InterfaceLanguage, string>> = {
  it: "Tempi|Immagine|Movimento e ritaglio|Inizio nella fonte|Fine nella fonte|Velocità di riproduzione|L'intervallo comprende le riprese necessarie e quelle facoltative.",
  es: "Tiempos|Imagen|Movimiento y recorte|Inicio de la fuente|Fin de la fuente|Velocidad de reproducción|El rango incluye tomas necesarias y opcionales.",
  fr: "Timing|Image|Mouvement et recadrage|Début de la source|Fin de la source|Vitesse de lecture|La fourchette couvre les plans nécessaires et facultatifs.",
  de: "Zeitablauf|Bild|Bewegung und Zuschnitt|Quellanfang|Quellende|Wiedergabegeschwindigkeit|Die Spanne umfasst erforderliche und optionale Aufnahmen.",
  pt: "Tempos|Imagem|Movimento e recorte|Início na fonte|Fim na fonte|Velocidade de reprodução|O intervalo inclui planos necessários e opcionais.",
  nl: "Timing|Beeld|Beweging en bijsnijden|Bronbegin|Broneinde|Afspeelsnelheid|Het bereik omvat noodzakelijke en optionele shots.",
  pl: "Czas|Obraz|Ruch i kadrowanie|Początek źródła|Koniec źródła|Prędkość odtwarzania|Zakres obejmuje ujęcia wymagane i opcjonalne.",
  ro: "Timpi|Imagine|Mișcare și decupare|Început în sursă|Sfârșit în sursă|Viteză de redare|Intervalul include cadrele necesare și opționale.",
  tr: "Zamanlama|Görüntü|Hareket ve kırpma|Kaynak başlangıcı|Kaynak bitişi|Oynatma hızı|Aralık, gerekli ve isteğe bağlı çekimleri kapsar.",
  uk: "Час|Зображення|Рух і кадрування|Початок джерела|Кінець джерела|Швидкість відтворення|Діапазон охоплює необхідні та додаткові кадри.",
  ru: "Время|Изображение|Движение и кадрирование|Начало источника|Конец источника|Скорость воспроизведения|Диапазон включает необходимые и дополнительные кадры.",
  ja: "タイミング|映像|動きとクロップ|ソース開始|ソース終了|再生速度|範囲には必須ショットと任意ショットが含まれます。",
  zh: "时间|画面|运动与裁剪|素材入点|素材出点|播放速度|范围涵盖必要和可选镜头。",
  ko: "타이밍|화면|움직임 및 자르기|소스 시작|소스 끝|재생 속도|범위에는 필수 및 선택 장면이 포함됩니다.",
  ar: "التوقيت|الصورة|الحركة والاقتصاص|بداية المصدر|نهاية المصدر|سرعة التشغيل|يشمل النطاق اللقطات المطلوبة والاختيارية.",
  hi: "समय|चित्र|गति और क्रॉप|स्रोत की शुरुआत|स्रोत का अंत|प्लेबैक गति|इस सीमा में आवश्यक और वैकल्पिक शॉट शामिल हैं।",
  vi: "Thời gian|Hình ảnh|Chuyển động và cắt khung|Điểm vào nguồn|Điểm ra nguồn|Tốc độ phát|Khoảng này gồm các cảnh cần thiết và tùy chọn.",
  sv: "Tidsinställningar|Bild|Rörelse och beskärning|Källans start|Källans slut|Uppspelningshastighet|Intervallet omfattar nödvändiga och valfria klipp.",
  da: "Timing|Billede|Bevægelse og beskæring|Kildestart|Kildeslut|Afspilningshastighed|Intervallet omfatter nødvendige og valgfrie klip.",
  no: "Tidsinnstillinger|Bilde|Bevegelse og beskjæring|Kildestart|Kildeslutt|Avspillingshastighet|Intervallet omfatter nødvendige og valgfrie klipp.",
  fi: "Ajoitus|Kuva|Liike ja rajaus|Lähteen alku|Lähteen loppu|Toistonopeus|Vaihteluväli sisältää tarvittavat ja valinnaiset otokset.",
  cs: "Časování|Obraz|Pohyb a ořez|Začátek zdroje|Konec zdroje|Rychlost přehrávání|Rozmezí zahrnuje nezbytné a volitelné záběry.",
  hu: "Időzítés|Kép|Mozgás és vágás|Forrás kezdete|Forrás vége|Lejátszási sebesség|A tartomány a szükséges és választható felvételeket tartalmazza.",
  el: "Χρονισμός|Εικόνα|Κίνηση και περικοπή|Αρχή πηγής|Τέλος πηγής|Ταχύτητα αναπαραγωγής|Το εύρος περιλαμβάνει απαραίτητα και προαιρετικά πλάνα.",
  he: "תזמון|תמונה|תנועה וחיתוך|תחילת המקור|סוף המקור|מהירות ניגון|הטווח כולל שוטים נדרשים ואופציונליים.",
  id: "Waktu|Gambar|Gerak dan pemotongan|Awal sumber|Akhir sumber|Kecepatan pemutaran|Rentang mencakup adegan wajib dan opsional.",
  th: "เวลา|ภาพ|การเคลื่อนไหวและครอบตัด|จุดเริ่มต้นแหล่งที่มา|จุดสิ้นสุดแหล่งที่มา|ความเร็วในการเล่น|ช่วงนี้ครอบคลุมช็อตที่จำเป็นและช็อตเสริม",
};
const panKey =
  "Hold Alt and drag to pan. Zoom does not change the exported framing.";
const panLabels: Partial<Record<InterfaceLanguage, string>> = {
  it: "Tieni premuto Alt e trascina per spostare la vista. Lo zoom non cambia l'inquadratura esportata.",
  es: "Mantén Alt y arrastra para desplazar la vista. El zoom no cambia el encuadre exportado.",
  fr: "Maintenez Alt et faites glisser pour déplacer la vue. Le zoom ne change pas le cadrage exporté.",
  de: "Halte Alt und ziehe, um die Ansicht zu verschieben. Der Zoom ändert den exportierten Bildausschnitt nicht.",
  pt: "Mantém Alt premido e arrasta para mover a vista. O zoom não altera o enquadramento exportado.",
  nl: "Houd Alt ingedrukt en sleep om de weergave te verschuiven. Zoomen verandert de geëxporteerde uitsnede niet.",
  pl: "Przytrzymaj Alt i przeciągnij, aby przesunąć widok. Zoom nie zmienia eksportowanego kadru.",
  ro: "Ține apăsat Alt și trage pentru a deplasa vizualizarea. Zoomul nu schimbă încadrarea exportată.",
  tr: "Görünümü kaydırmak için Alt tuşunu basılı tutup sürükle. Yakınlaştırma dışa aktarılan kadrajı değiştirmez.",
  uk: "Утримуйте Alt і перетягуйте, щоб перемістити перегляд. Масштаб не змінює кадрування експорту.",
  ru: "Удерживайте Alt и перетаскивайте для перемещения вида. Масштаб не меняет кадрирование экспорта.",
  ja: "Altを押しながらドラッグすると表示を移動できます。ズームは書き出しの構図に影響しません。",
  zh: "按住 Alt 并拖动以平移视图。缩放不会改变导出的构图。",
  ko: "Alt를 누른 채 드래그하여 화면을 이동하세요. 확대는 내보내기 구도를 바꾸지 않습니다.",
  ar: "اضغط Alt واسحب لتحريك العرض. لا يغيّر التكبير إطار الفيديو المُصدَّر.",
  hi: "दृश्य खिसकाने के लिए Alt दबाकर खींचें। ज़ूम से निर्यात की फ़्रेमिंग नहीं बदलती।",
  vi: "Giữ Alt và kéo để di chuyển góc nhìn. Thu phóng không thay đổi khung hình xuất ra.",
  sv: "Håll Alt och dra för att panorera. Zoom ändrar inte den exporterade beskärningen.",
  da: "Hold Alt nede, og træk for at panorere. Zoom ændrer ikke den eksporterede beskæring.",
  no: "Hold Alt og dra for å panorere. Zoom endrer ikke den eksporterte innrammingen.",
  fi: "Pidä Alt painettuna ja vedä siirtääksesi näkymää. Zoomaus ei muuta viedyn videon rajausta.",
  cs: "Podržte Alt a tažením posuňte pohled. Přiblížení nemění exportovaný výřez.",
  hu: "Tartsd lenyomva az Alt gombot, és húzd a nézet mozgatásához. A nagyítás nem változtatja meg az exportált képkivágást.",
  el: "Κρατήστε το Alt και σύρετε για μετατόπιση της προβολής. Το ζουμ δεν αλλάζει το εξαγόμενο κάδρο.",
  he: "החזיקו Alt וגררו כדי להזיז את התצוגה. הזום אינו משנה את המסגור בייצוא.",
  id: "Tahan Alt dan seret untuk menggeser tampilan. Zoom tidak mengubah bingkai hasil ekspor.",
  th: "กด Alt ค้างไว้แล้วลากเพื่อเลื่อนมุมมอง การซูมไม่เปลี่ยนกรอบภาพที่ส่งออก",
};
const overlapCutKey = "Select all overlapping words to cut them together.";
const overlapCutLabels: Record<InterfaceLanguage, string> = {
  en: overlapCutKey,
  it: "Seleziona tutte le parole sovrapposte per tagliarle insieme.",
  es: "Selecciona todas las palabras superpuestas para cortarlas juntas.",
  fr: "Sélectionnez tous les mots qui se chevauchent pour les couper ensemble.",
  de: "Wähle alle überlappenden Wörter aus, um sie gemeinsam zu schneiden.",
  pt: "Selecione todas as palavras sobrepostas para cortá-las juntas.",
  nl: "Selecteer alle overlappende woorden om ze samen weg te knippen.",
  pl: "Zaznacz wszystkie nakładające się słowa, aby wyciąć je razem.",
  ro: "Selectează toate cuvintele suprapuse pentru a le tăia împreună.",
  tr: "Birlikte kesmek için çakışan tüm sözcükleri seçin.",
  uk: "Виберіть усі слова, що накладаються, щоб вирізати їх разом.",
  ru: "Выберите все пересекающиеся слова, чтобы вырезать их вместе.",
  ar: "حدّد جميع الكلمات المتداخلة لقصها معًا.",
  hi: "सभी ओवरलैप होते शब्द चुनें ताकि उन्हें एक साथ काटा जा सके।",
  ja: "重なっている単語をすべて選択し、まとめてカットしてください。",
  ko: "겹치는 단어를 모두 선택해 함께 잘라내세요.",
  zh: "请选择所有重叠的词语并一起剪切。",
  vi: "Chọn tất cả các từ chồng lấn để cắt chúng cùng nhau.",
  da: "Vælg alle overlappende ord for at klippe dem sammen.",
  sv: "Markera alla överlappande ord för att klippa bort dem tillsammans.",
  no: "Velg alle overlappende ord for å klippe dem sammen.",
  fi: "Valitse kaikki päällekkäiset sanat, jotta ne voidaan leikata yhdessä.",
  cs: "Vyberte všechna překrývající se slova a vystřihněte je společně.",
  hu: "Jelöld ki az összes átfedő szót, hogy együtt vághasd ki őket.",
  el: "Επιλέξτε όλες τις επικαλυπτόμενες λέξεις για να τις κόψετε μαζί.",
  he: "בחרו את כל המילים החופפות כדי לחתוך אותן יחד.",
  id: "Pilih semua kata yang bertumpang tindih untuk memotongnya bersama.",
  th: "เลือกคำที่ซ้อนกันทั้งหมดเพื่อตัดออกพร้อมกัน",
};

export const editorInteractionUi = Object.fromEntries(
  Object.entries(rows).map(([language, row]) => {
    const values = row.split("|");
    const inspectorValues =
      inspectorRows[language as InterfaceLanguage]?.split("|");
    if (
      values.length !== editorInteractionKeys.length ||
      inspectorValues?.length !== inspectorKeys.length ||
      !panLabels[language as InterfaceLanguage]
    )
      throw new Error(
        "Incomplete editor interaction translations: " + language
      );
    return [
      language,
      Object.fromEntries([
        [panKey, panLabels[language as InterfaceLanguage]],
        [overlapCutKey, overlapCutLabels[language as InterfaceLanguage]],
        ...editorInteractionKeys.map((key, index) => [key, values[index]]),
        ...inspectorKeys.map((key, index) => [key, inspectorValues[index]]),
      ]),
    ];
  })
);
