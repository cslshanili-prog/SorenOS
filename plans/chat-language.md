# 聊天語言：說話語言、夾雜第二語言、翻譯、翻譯 API

> 狀態：已定案（2026-11-15），照第 5 節分批做。

## 1. 現況

- 聊天設定「翻譯與語音」裡的「消息翻譯」只有兩格：
  - 「選」：氣泡顯示的語言，也就是角色說話的語言。
  - 「譯」：點一下切換過去的語言。
  - 另外有一顆「原文與譯文同時展開」。
- 開了以後，在私聊提示詞裡加「雙語輸出模式」（`utils/chatRequestPayload.ts` 第 4 段）。聊天模型每句都要輸出 `<翻譯><原文>…</原文><譯文>…</譯文></翻譯>`。
- 後處理（`utils/applyAssistantPostProcessing.ts`）把每組標籤存成一則 `原文\n%%BILINGUAL%%\n譯文`。氣泡（`MessageItem`）認這個格式做切換或展開。送回模型的歷史只留原文（`chatPrompts.ts`）。
- 設定存在 localStorage（`chat_translate_enabled_<charId>` 等），只在這台裝置、只在私聊生效。
  - 雲端（主動消息、即時對話）、群聊、電話、見面都不知道這個設定。
  - 電話和見面各自另記了一份翻譯語言。
- 現有的問題：
  - 只有「說什麼語言」和「翻成什麼」，沒辦法讓雙語人設自然混著說。
  - 翻譯一定要聊天模型自己順便做：輸出變兩倍長、多花 token，偶爾標籤跑掉，整句就不翻了。
  - 你自己打的字不能自動變成角色那邊的語言。

## 2. 要做成什麼樣

聊天設定裡的「聊天語言」一區（取代原本的「消息翻譯」）：

| 設定 | 說明 |
|---|---|
| **角色說話語言** | 首要語言，佔七成以上。選項：英文、繁中、簡中、粵語、日文、韓文、法文、自訂。 |
| **夾雜第二語言** | 可不選。給雙語人設用，說話時自然混用（句中換語言、口頭禪、某些詞只用那個語言講）。另外選混多少（見決定 4）。 |
| **翻譯成** | 你看得懂的語言。選「不翻譯」就沒有譯文。跟說話語言一樣、又沒有夾雜時，自動不翻。 |
| **原文與譯文同時展開** | 沿用原本那顆。 |
| **我的訊息自動譯出** | 你用「翻譯成」那個語言打字，送出時自動翻成角色說話語言。氣泡顯示譯好的那句，點一下看你打的原句。角色只看到譯好的版本。 |
| **翻譯用哪個** | 預設「聊天模型順便翻」（就是現在的做法）。也可以選系統設置裡設好的翻譯 API（見決定 1）。 |

- 存的格式不變，還是 `原文\n%%BILINGUAL%%\n譯文`。氣泡、展開、語音、引用這些讀現有格式的地方都不用改。
- 用翻譯 API 時，流程改成兩步：
  1. 聊天模型只用說話語言（加夾雜）寫，不再輸出翻譯標籤。
  2. 寫完的每個氣泡交給翻譯 API 翻成「翻譯成」，再存成同樣的格式。
  - 這樣聊天模型的輸出只剩一半長，格式也不會因為標籤壞掉。
  - 翻譯 API 失敗時，那則照樣存，只是沒有譯文，下面多一行小字「沒翻成，點一下再翻」，不會擋住整輪回覆。
- **夾雜第二語言只動提示詞**：首要語言要佔大部分，第二語言只在人設合理的地方自然冒出來，不要整句輪流切換。譯文一律整句翻成「翻譯成」。
- 舊資料搬遷：原本 localStorage 的「選／譯」搬成「說話語言／翻譯成」。舊的「中文」對應到「繁中」；不在新清單裡的（例如 Español）變成自訂。

## 3. 翻譯 API 放哪裡（建議）

**建議：系統設置裡另開一區「翻譯 API」，放在「識圖 API」旁邊，不塞進「API 配置」。**

理由：
- 「API 配置」那區全是聊天模型（OpenAI 相容：網址＋Key＋模型），預設、副 API、各功能都從那裡挑。DeepL、Google、Azure 不是這種格式：沒有模型，Azure 還要填區域，放進去只會讓清單更亂。
- 識圖 API、生圖 API 都是「專門做一件事的另一組服務」，各自一區。翻譯 API 是同一類，使用者也比較好找。

「翻譯 API」那區的內容：

| 服務 | 要填的 | 備註 |
|---|---|---|
| 用聊天模型（某組 API 預設） | 從「API 配置」挑一組，建議挑便宜的小模型 | 唯一能好好翻粵語的選擇；可以帶角色語氣 |
| DeepL | Key（Free 或 Pro 自動判斷） | 瀏覽器不能直接呼叫 DeepL（它不開 CORS），要經過你自己的主動消息 2.0 Worker 轉一手；沒設 Worker 就不能選 |
| Google Cloud Translation | API Key | 瀏覽器可以直接呼叫 |
| Azure Translator | Key＋區域 | 瀏覽器可以直接呼叫 |

- 底下有「測試」：翻一句固定的句子給你看。
- Key 跟其他 API 一樣只存在這台裝置，Sore 讀不到，錯誤訊息也照樣過 `scrubSecret`。
- 粵語：DeepL 不支援，Google、Azure 對口語粵語都翻得很硬。說話語言或翻譯成選了粵語時，設定頁會提示改用「聊天模型」那種。

## 4. 定案（Liora，2026-11-15）

四項都照建議：翻譯 API 在系統設置另開一區；設定存在角色卡；這輪做私聊＋雲端（即時對話、主動消息），群聊、電話、見面之後；夾雜給三段可選。

原本列的決定點：

1. 翻譯 API 放哪裡：系統設置另開「翻譯 API」一區（建議），還是併進「API 配置」？
2. 設定存哪裡：
   - 建議存在角色卡上（`CharacterProfile.chatLanguage`），換裝置、雲端都跟著走。
   - 還是維持只存這台裝置？
3. 這次要接到哪些地方：
   - 建議第一輪只做私聊，包含雲端的即時對話和主動消息，不然頁面關著時回來的訊息語言會不對。
   - 群聊、電話、見面之後再接。
4. 夾雜第二語言要不要能調比例？
   - 建議給三段：偶爾冒幾個詞／自然混用（約兩到三成）／兩種差不多。
   - 不給的話就固定「自然混用」。

## 5. 分批（暫定）

- **第 1 批**：
  - 資料欄位與舊設定搬遷。
  - 聊天語言設定頁改版（說話語言、夾雜、翻譯成、展開）。
  - 提示詞（首要語言、夾雜、聊天模型順便翻）。
- **第 2 批**：
  - 系統設置「翻譯 API」（用聊天模型、DeepL 經 Worker、Google、Azure、測試）。
  - AI 回覆改走「先寫再翻」，失敗時補翻。
  - 「我的訊息自動譯出」。
- **第 3 批**：
  - 雲端即時對話、主動消息照說話語言寫。
  - 收件時在本機補譯文。
- 之後：群聊、電話、見面改讀同一份設定，拿掉它們各自記的那份。

## 6. 實況

### 第 1 批（2026-11-15）

- **資料**：`CharacterProfile.chatLanguage`（`types.ts` 的 `ChatLanguageConfig`）。欄位有 `speak`、`mix`、`mixLevel`、`translateTo`、`expanded`。
  - 存在角色本人身上，不跟著線走。
- **純邏輯**在 `utils/chatLanguage.ts`：
  - 語言清單 `CHAT_LANGUAGES`：值是給模型看的名稱，介面顯示短名。
  - `resolveChatLanguage`：夾雜跟說話語言一樣就當沒夾雜。`translating` 的條件是設了「翻譯成」，而且跟說話語言不同或有夾雜。
  - `cleanChatLanguage`：全空就不寫欄位。
  - `buildChatLanguagePrompt`：語言段加上雙語標籤段。雙語標籤格式跟舊版一字不差，只把原文的語言換成說話語言（有夾雜就寫上比例）。
  - 粵語會提醒寫廣東話口語。
- **提示詞**：`chatRequestPayload` 第 4 段改吃 `chatLanguage`，不再吃 `translationConfig`。`Chat.tsx` 傳 `char.chatLanguage`。
  - 雲端兩條路這批還沒傳，所以照舊沒有語言段，第 3 批接。
- **搬遷**：
  - OSContext 載入角色時，把舊的 `chat_translate_*_<charId>` 搬上角色卡（`legacyChatLanguage`），存好才清掉舊鍵。
  - 只搬「消息翻譯」開著的：舊的「選」變說話語言，「譯」變翻譯成（中文→繁中），展開照搬。
  - 舊備份還原回來又寫了舊鍵的話，下次載入會再搬一次。
- **介面**：
  - 聊天設定頁多一區「聊天語言 (LANGUAGE)」（`components/chat/ChatLanguageSettings.tsx`），放在關係和場景之間，按「完成」才存。
  - 最上面一行白話摘要，例如「說英文，夾雜繁中（兩種差不多），翻成繁中給你看」。
  - 原本「翻譯與語音」裡的消息翻譯拿掉，那一組改叫「語音」。
- **統計**：「当前功能启用」多一格「聊天语言」（`翻译+夹杂`／`翻译`／`夹杂`／`指定语言`／`没设`），不報語言名。舊的「开启聊天翻译」事件跟著設定頁一起拿掉了。
- Sore 的知識（`utils/assistant/knowledge.ts`）加了聊天語言這一行。

### 第 2 批（2026-11-15）

- **翻譯 API**（系統設置 → 「翻譯 API」，在「識圖 API」下面；`components/settings/TranslationApiSettings.tsx`）：
  - 存在 `APIConfig.translationApi`（`TranslationApiConfig`），按「保存」才寫。
  - 服務有四家：
    - 聊天模型：網址、Key、模型留空就用主 API，可以從模型預設載入。
    - DeepL。
    - Google（Cloud Translation v2）。
    - Azure（Key＋區域）。
  - 「測試一句」用草稿翻一句固定的英文給你看。
- **呼叫**在 `utils/translateApi.ts` 的 `translateTexts(texts, to, apiConfig)`：
  - 一次送一批句子，回傳的句數要跟送出去的一樣。
  - 各家語言代碼都在 `CODES` 表。表裡查不到（自訂語言，或 DeepL、Google 遇到粵語）就直接說「不支援，換成用聊天模型翻」，不打 API。
  - 錯誤訊息過 `scrubKeys`。
  - 聊天模型那家的請求記在 API 調用記錄（appName 消息、purpose 翻譯）。
- **DeepL 經 Worker**：主動消息 2.0 Worker 新增 `POST /deepl-translate`。
  - 只轉 DeepL，Key 每次由 App 帶來、Worker 不存；跟其它端點同一道共享密鑰。
  - Key 結尾是 `:fx` 打 Free 端點。
  - `/config-check` 多報 `deeplTranslate: true`。
  - `AMSG_BUNDLE_VERSION` 升到 `2026-11-15`，用戶要更新 Worker 才能用 DeepL。
- **角色卡多兩個欄位**：
  - `chatLanguage.translator`：`'chat'` 是聊天模型順便翻（預設），`'api'` 是先寫再翻。
  - `chatLanguage.translateMine`：我的訊息自動譯出。
  - `resolveChatLanguage` 多給 `inlineTranslate`、`postTranslate`、`translateMine`。
  - 提示詞的雙語標籤只在 `inlineTranslate` 時加，`bilingualActive` 也跟著它。
- **先寫再翻**（`utils/chatTranslateRun.ts`）：
  - `useChatAI` 在回覆存好之後，把這一輪新存的 TA 的文字氣泡交給 `translateTexts`，改寫成 `原文\n%%BILINGUAL%%\n譯文`。
  - 不擋這一輪收尾：氣泡先出來，譯文後補。
  - 翻不成的在 `metadata.translationFailed` 記原因，氣泡下面出現「沒翻成，點一下再翻」（`MessageItem` 的 memo 也比這個欄位）。
- **我的訊息自動譯出**（`Chat.tsx` 的 `sendText`）：
  - 純文字訊息送出前翻成說話語言，存的 content 是譯好的那句，你打的原句放在 `metadata.typedOriginal`。
  - 角色只看到譯好的版本；氣泡下面「看原句／看譯文」切換。
  - 翻不成就照原句送，跳一個提示。
  - 沒設翻譯 API 時用主 API 的聊天模型翻。
- **聊天語言設定頁**：有翻譯時多「誰來翻」二選一；有說話語言時多「我的訊息自動譯出」開關。摘要也會寫出「寫完再翻」「你打的字自動翻成…」。
- **統計**：「当前功能启用」多一格「翻译API」（`聊天模型`／`deepl`／`google`／`azure`）。

### 第 3 批（2026-11-16）

雲端一律只照說話語言寫，不帶雙語標籤；有設翻譯的角色收件後在本機補譯文。這樣 Worker 不用懂 `<翻譯>` 標籤，也不怕雲端把一組標籤拆到兩條 push 裡。

- **即時對話**：`useChatAI` 走雲端那一輪，`chatLanguage` 先過 `chatLanguageForCloud`。有翻譯就改成先寫再翻，提示詞裡只有語言段。本地那一輪照舊。
- **主動消息 fire_pack**（`utils/activeMsgClient.ts`）：模板的【重要規則】後面多一段 `buildSpeakingRulesPrompt`，只有說話語言與夾雜。
  - 改聊天語言走 `updateCharacter`，本來就會打髒，雲端會重新打包。
- **收件補譯**（`utils/activeMsgRuntime.ts`）：
  - `applyAssistantPostProcessing` 落庫之後呼叫 `translateCloudReply`，用這條 push 的 `metadata.activeMsg2.messageId` 認出它拆出來的氣泡。這跟 `findInboxArtifacts` 是同一個認法。
  - 不管角色選的是順便翻還是先寫再翻，都會翻。已經是雙語的不重翻。
  - 不擋收尾，翻好或翻不成都會再發一次 `active-msg-progress` 刷畫面。翻不成一樣出「點一下再翻」。
  - 即時對話、主動消息、chat_outbox 補收、延遲回覆交給雲端的那條，都走同一個收件函式。
- **測試**：`utils/chatTranslateRun.test.ts`（真庫：只翻這條 push、選順便翻也補、翻不成標記與重翻、收件接線順序）、`utils/activeMsgClient.test.ts`（模板帶語言段、不帶標籤）。
- **之後**：群聊、電話、見面改讀同一份設定，拿掉它們各自記的翻譯語言。

## 7. 第 4 批：群聊、電話、見面（2026-11-16 定案）

定案（Liora）：電話預設跟著聊天語言、可另外指定；見面選 A（台詞用說話語言、括號附譯文，旁白用你讀的語言）；群聊照每個成員自己的翻譯成。分三步做：電話 → 群聊 → 見面。

### 現況

- **電話**：有自己的「語音語種」（`callVoiceLang`，通話畫面的「翻譯」鈕）。
  - 開了以後，提示詞要求先寫一段中文（字幕），再寫一段 `<語音>`，裡面是那個語種的翻譯。真正念出來的是 `<語音>` 那段（`utils/callPrompt.ts`）。
  - 這套機制本身就是「說一種語言、字幕顯示另一種語言」，只是方向固定：文字一定是中文。
- **見面**：有自己的「語音語種」（`dateVoiceLang`）。
  - 故事全文照預設語言寫。只有要念台詞時，才另外打一次模型把台詞翻成那個語種再送去 TTS（`components/date/DateSession.tsx` 的 `translateAndSpeak`）。
  - 文字本身不換語言。
- **群聊**：完全沒有語言設定，也沒有翻譯。
  - 群的氣泡（`GroupMessageItem`）不認 `%%BILINGUAL%%`。
  - 導演模式一次輸出好幾個成員的 JSON，不適合在裡面塞 `<翻譯>` 標籤。
- 私聊的語音條也有自己的 `chatVoiceLang`，這批不動。

### 提案

- **電話**：預設跟著聊天語言。
  - 說話語言就是念出來的語言，翻譯成就是字幕的語言。
  - 沒設翻譯的話，字幕就照說話語言寫。
  - 通話畫面原本的語種鈕保留，當作「這通電話另外指定」。沒另外指定時，就跟著聊天語言。
- **見面**：三個方向待選。
  - A：台詞用說話語言，後面括號附翻譯成的語言；旁白用你讀的語言。
  - B：維持現在，文字全用你讀的語言，只有念出來的台詞用說話語言。
  - C：全部用說話語言，整段另外翻。
- **群聊**：
  - 每個成員照自己的說話語言和夾雜說話（提示詞的成員檔案裡寫進去）。
  - 翻譯一律先寫再翻，用翻譯 API，翻成那個成員自己設的翻譯成。
  - 群的氣泡加上「翻譯」切換和「點一下再翻」。

### 第 4 批實況（2026-11-16）

- **電話**（`apps/CallApp.tsx`、`utils/callPrompt.ts`）：
  - 通話沒另外指定語種（`callVoiceLang` 空）時，用 `callLanguagePlan(char.chatLanguage)`。
    - 有翻譯：先用翻譯成寫字幕，再用 `<語音>` 寫說話語言（跟原本語音語種同一個格式，解析與 TTS 不用改）。
    - 沒翻譯：直接說說話語言。
  - 語言段放在原本「語音語種翻譯」那段的位置（`buildCallLanguagePlanPrompt`），分段接回去照樣等於內建。
  - TTS 語種代碼走 `ttsLangCode`：English→en、日本語→ja、한국어→ko、Français→fr、粵語→yue，中文與自訂照預設念。
  - 通話畫面語種鈕的第一顆改叫「跟著聊天語言」，跟著時顯示 AUTO。另外指定就照舊（中文字幕＋念外語）。
- **群聊**（`apps/GroupChat.tsx`）：
  - 成員檔案在核心設定後面多一段 `[語言設定]`（`buildSpeakingRulesPrompt`）。
  - 兩種生成模式（導演、各自發言）收尾時呼叫 `translateGroupReplies`，把這一輪存的成員文字訊息照各自的翻譯成補譯文。群裡一律先寫再翻。
  - `GroupMessageItem` 認雙語格式：預設顯示原文、點「翻譯」切換；成員開了展開就上下都顯示。翻不成有「點一下再翻」。
  - 群聊歷史給成員看只留原文（`groupChat/format.ts` 的 `messageLogText`、`groupChat/prompts.ts`）。
- **見面**（定案 A；`utils/datePrompts.ts`、`utils/meetingPresetSession.ts`）：
  - 有說話語言時加一段「說話語言」（`buildDateLanguageRule`）：台詞用說話語言（含夾雜），有翻譯就在引號後面用全形括號附譯文，旁白用翻譯成。
  - 內建規則放在格式之後；自訂預設放進 Soren · 其它（`soren` 佔位），`{{char}}` 交給巨集展開。
  - 見面語音沒另外指定語種（`dateVoiceLang` 空）時跟著說話語言：台詞本來就是那個語言，直接念、不再多打一次模型翻譯。
  - 語種選單第一顆改叫「跟著聊天語言」。
  - **台詞翻譯三檔**（2026-12-10，Liora 定）：見面設定的「台詞翻譯」，存角色卡 `dateTranslation`。沒填＝跟著聊天語言（上面那套）；`'off'` 只說不翻（台詞照樣用說話語言，明說不附括號譯文，前文有括號也別跟）；`'preset'` 交給預設（Soren 整段不加，預設自己的雙語條目說了算，免得兩邊打架）。私聊的翻譯不受影響。判斷只在 `buildDateLanguageRule` 的 `mode`。
- **測試**：
  - `utils/callPrompt.test.ts`：有字幕／沒字幕／另外指定照舊、分段接回去一致。
  - `utils/datePrompts.test.ts`：內建規則帶語言段。
  - `utils/chatLanguage.test.ts`：見面規則、群聊歷史只留原文。

## 8. 動作描寫不翻、不畫氣泡（2026-12-02，Liora）

開了「線上模式動作描寫」後，括號動作擠在氣泡裡、開翻譯還跟著翻，很突兀。定案：

- **動作一律用你的慣用語言**：聊天語言設了「翻譯成」就用那個語言，沒設就是繁體中文（`actionLanguage`）。提示詞教模型動作單獨一行、整行全形括號、不翻譯、不包雙語標籤（`buildActionNote`，`chatPrompts` 的 onlineActions 那段）；聊天模型順便翻時，雙語規則多一行「動作寫在所有 `<翻譯>` 標籤外面」（`buildChatLanguagePrompt` 的 `actions`，沒開動作描寫時一字不差）。
- **不翻**：整則只有一段括號動作的，`needsPostTranslation` 回 false，先寫再翻、雲端收件補譯都跳過。
- **不畫氣泡**：`components/chat/MessageItem.tsx` 對角色的文字訊息，整則是動作（`actionDisplayText`，模型還是包了翻譯的就顯示讀得懂那半）就畫成置中、斜體、淡色的一行，長按、多選照舊；白框 CSS 的鉤子是 `.sully-chat-action`／`.sully-chat-action-text`。
- **黏在台詞前面的拆開**：存訊息前把「（揉眼睛）剛睡醒」拆成兩則（`splitActionChunks`；本機後處理、串流預覽、worker 的 `sanitizeIntoSegments` 同一個規則，氣泡數才對得上）；舊訊息或舊 Worker 送來的，畫的時候把開頭那段拆出來放在氣泡上方（`splitLeadingAction`，只認全形括號、條列記號不拆）。
- **角色私聊**：對話頁一則好幾行的照 `actionSegments` 把動作行畫成斜體淡色、台詞照樣是氣泡；說話那位設了聊天語言時，動作照 TA 的「翻譯成」寫（`pairSettings.ts` 的 `pairActionsNote`，見第 10 節，2026-12-30 以前不指定語言）。
- 純邏輯都在 `utils/chatAction.ts`，測試 `utils/chatAction.test.ts`。

## 9. 語音條的譯文（2026-12-02 修）

用戶回報：角色的語音條按「轉文字」只有原文，沒有譯文。

- **原因**：語音條存的是 `<語音>台詞</語音>`。
  - 氣泡清洗（`stripJunk`）會把整塊語音標籤拿掉，所以氣泡那套「翻譯」切換在語音條上根本不出現。
  - 「轉文字」面板只讀語音標籤裡的台詞，從來沒去讀 `%%BILINGUAL%%` 後面那半。
  - 先寫再翻把帶標籤的原始內容整串丟給翻譯 API，回來的譯文也包著 `<語音>`（或標籤被翻成別的字），又被清洗拿掉。
  - 聊天模型順便翻的規矩沒講語音條怎麼包，模型常把 `<語音>` 寫在 `<翻譯>` 外面，那則就沒有譯文。
- **規矩只在 `utils/voiceTranslation.ts` 定一次**：
  - 送去翻的是台詞：`translatableText` 拆掉標籤、洗掉演出標記（`(laughs)`、`<#0.3#>`、`[excited]`）。
  - 存的格式照舊 `<語音>台詞</語音>\n%%BILINGUAL%%\n譯文`，譯文那半是純文字。
  - 讀譯文一律 `voiceTranslationOf`。舊資料的譯文那半包著標籤的，讀的時候拆掉，不用重翻。
- **面板**（`MessageItem` 的語音條）：
  - 有音檔、沒音檔兩種都在原文底下多一行譯文。
  - 開了翻譯、這則卻沒有譯文（舊訊息，或沒翻成）：面板底下有一顆「翻譯」／「沒翻成，點一下再翻」，翻好存回訊息。
  - 語音條的「沒翻成」不再出現在語音條上面，只在面板裡。
- **聊天模型順便翻**：
  - 語音消息開著時，提示詞多一條（`buildChatLanguagePrompt` 的 `voice`）：`<原文>` 裡照常寫 `<語音>`，`<譯文>` 只寫純文字。沒開語音消息時提示詞一字不差。
  - 另外指定了語音語種的（`<語音>`＋`<字幕>` 成對）整組放在 `<翻譯>` 外面，字幕就是對照。
  - 模型在 `<譯文>` 裡又包一層 `<語音>` 的，後處理拆掉再存。
  - 模型還是把語音寫在 `<翻譯>` 外面的，這一輪收尾時補翻那則（`postTranslateRecentReplies`：順便翻只補語音條）。
- 自己帶 `<字幕>` 的語音條不再送翻（`needsPostTranslation`）。
- 雲端（即時對話、主動消息）收件後補譯文走同一個 `translateMessagesInPlace`，一起修好，Worker 不用更新。
- 沒實測真的翻譯 API 和真的語音合成；畫面用假的翻譯端點跑過八種存法。

## 10. 角色私聊（2026-12-30，Liora 轉網友回報）

網友回報：角色私聊沒有第二語言的翻譯。查下來是角色私聊整條路都沒讀 `chatLanguage`——說話語言、夾雜、翻譯都只在跟你的私聊、群聊、電話、見面生效，兩個角色之間說話一律照人設的語言，也沒有譯文。

- **說話照各自的設定**：每一位照自己的說話語言、夾雜（`chatLanguage.ts` 的 `speakingLanguageBlock`＝`buildSpeakingRulesPrompt` 那段，群聊成員檔案的語言段也改用它、輸出一字不差）。接在說話核心後面、羈絆段前面：
  - 本機：`relationshipChat.ts` 的 `buildSpeakerContext`（帶 `otherId` 的那條，也就是角色私聊、私訊回一句、查手機雙向對話）。
  - 雲端：名片的 `speakerCore`（`speakerCloudBase`，`sideCloudParity.test.ts` 鎖著跟本機一樣）。
  - 想一想：你的私聊那段（`prepareSideThink`）、雲端模板（`thinkCoreTemplate`）、群聊一輪結束挑一位的每位成員檔案，私訊出去的那幾句照說話那位的語言寫（`sideThinkClock.test.ts` 鎖著本機跟雲端一樣）。
  - 動作描寫照說話那位的「翻譯成」（`pairActionsNote`，本機兩位各自的、雲端每條邊照開口那位）。
  - 沒設聊天語言的角色提示詞一字不差。
- **先寫再翻、原文不動**：角色私聊不用 `%%BILINGUAL%%`（記憶、查手機抄本、羈絆、雲端名片都直接讀 `content`），譯文存 `metadata.pairTranslation`（`{ to, sig, speech }`：只翻台詞段、動作不送，`sig` 是原文簽名，原文改了就當沒有）。純邏輯與跑法在 `utils/pairTranslate.ts`：
  - 一批裡同一個目標語言併成一次翻譯請求（`translatePairMessages`），翻不成標 `translationFailed`。
  - 落地就翻（`translateFreshPairLines`，只翻剛存的那幾則、你代說的不翻）：角色私聊頁聊一輪、查手機雙向對話、私訊來回（本機 `deliverSideDm`、雲端 `landCloudSideDm`）。翻譯走系統設置的翻譯 API（`translateTexts`，沒設就用主 API 的 LLM 翻）。
  - 改一則（`applyPairEdit`）順手清掉那則的譯文與失敗標記。
- **私下找你**（PRIVATE 落進你的私聊）：照說話那位的「翻譯成」補譯，存法跟一般私聊一樣（`translateMessagesInPlace`，`deliverSidePrivate` 帶 `apiConfig`；群聊、角色私聊、想一想、雲端落地四條都帶了），翻好發 `active-msg-progress` 讓聊天頁重讀、不重複跳提示。
- **畫面**（`components/chat/PairChatPage.tsx`）：
  - 有譯文的那則底下一顆「翻譯／原文」切換（`data-pair-translate-toggle`）；說話那位開了「原文與譯文同時展開」就直接在氣泡裡畫一條線、底下譯文（`data-pair-translation`）。
  - 翻譯中顯示「翻譯中…」，沒翻成是「沒翻成，點一下再翻」（`data-pair-retry-translation`）。
  - 長按選單多一顆「翻譯」（說話那位設了翻譯、這則還沒有譯文時才有：舊的、你代說的）。
  - 複製照畫面上看到的（`pairCopyText`：原文／譯文／展開時兩個都要）。
  - 顯示切段一律 `pairDisplaySegments`（動作段照舊斜體淡色）。
- **Worker 不用更新**：雲端用的提示詞都是本機組好放在名片上的，`pairSpeakerCore`／`sideCloudChain` 沒動（打包出來的 Worker 一字不差）。
- 測試：`utils/pairTranslate.test.ts`（簽名、顯示、複製、併成一次請求、代說的不翻、失敗標記、沒人設翻譯不碰資料庫）、`sideCloudParity.test.ts`、`sideThinkClock.test.ts` 的說英文那幾格。畫面用假的翻譯端點在瀏覽器跑過切換、展開、再翻、長按翻譯。
