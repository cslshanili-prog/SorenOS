# 見面合併：陪伴可以一個人或好幾個人，劇情退場

> Liora 2026-12-18：「接著來規劃陪伴和劇情合併，現有的劇情反應很難用。先看看怎麼跟陪伴合併，或是以陪伴為基調，只是一人或多人。」看完兩邊之後定案照這份走（「好，按照你規劃」）。
>
> **定案**
> 1. **以陪伴為底**：見面就是見面，一場可以只有一個角色，也可以好幾個；人可以隨時加入、離開。一個人的時候跟現在一模一樣（提示詞一字不差）。
> 2. **劇情分頁最後退場**。「虛構劇場」變成見面開場前的一個開關「這場是演的」。
> 3. **舊劇情搬進見面記錄**：能接著演，舊段落照舊的樣子顯示，之後的照見面的寫法。
> 4. **劇情專用預設（夜場）跟著退場**；見面一律用預設 App 的通用預設（ST 格式）。

## 0. 為什麼不是修劇情

劇情難用不是一兩個 bug，是它跟陪伴是兩套東西：

| | 陪伴 | 劇情 |
|---|---|---|
| 預設 | 預設 App 的通用預設（ST 格式），角色自己選＞場景預設＞內建 | 劇情專用預設，內建一份 130 條的夜場預設（偏 Gemini、預設簡體、一次最多 32k） |
| API | 角色自己的對話模型（`resolveCharacterChatApi`） | 全域主 API |
| 串流 | 預設串流，邊寫邊照最後的樣子顯示（`utils/dateLive.ts`） | 不串流，寫完才出來 |
| 輸出 | 正文（樣子交給預設與正則） | 一串標籤面板：場景頭、幕後與餘波、世界線、幕間頻道、回覆選項、雙向關係 |
| 情緒 | 每輪評估（`runDateEmotionEval`），可以獨立於私聊 | 沒有評估，只讀私聊那份 |
| 好感 | 系統的好感度引擎 | 模型自己寫一份面板、前端重算，真實時間模式再被系統那份蓋掉，兩套 |
| 其他 | 時間與跳轉、見面記錄、總結與完結、照場景整理進記憶、語音、拍照、觀測、幫我回覆、入口票券、感知頁、快速離開 | 時間與跳轉、人來去、好幾個你、演後筆記、向量封存 |

劇情裡真正有價值、陪伴沒有的是：**好幾個角色同場、人可以來去、好幾個你、虛構演戲**。這份規劃就是把這四樣搬進陪伴，其餘全部用陪伴那套。

## 1. 一場見面裡有誰（資料）

`DateStory` 多幾個欄位（沒有＝跟現在一樣的一對一）：

| 欄位 | 意思 |
|---|---|
| `cast?: string[]` | 這場的角色（角色卡 id，含配角）。第一位一定是 `charId`，叫**主角**：這場掛在 TA 的線上。沒有＝`[charId]` |
| `offstageIds?: string[]` | 現在不在場的（`cast` 裡的）。沒有＝全員在場。至少要留一位在場 |
| `castAuto?: boolean` | AI 能不能寫 `[[離席\|名字]]`／`[[入場\|名字]]`／`[[加入\|名字]]`；沒設＝可以 |
| `returnKnowledge?: 'told' \| 'gist'` | 離開又回來的人知道多少；沒設＝只知道別人告訴他的 |
| `presence?: StoryTheaterMaskSelection[]` | 在場的你（第 5 批）。沒有＝這條線的那張身份卡一位；`[]`＝旁觀 |
| `fiction?: true` | 這場是演的（第 5 批）。開場前決定，開始後不能改 |
| `emotions?: Record<string, …>` | 「線下情緒獨立」時每位角色自己的情緒；主角照舊用 `emotion` |
| `fromTheaterId?: string` | 從舊劇情搬過來的（第 6 批） |

純判斷只在 `utils/meetingCast.ts`：主角是誰、誰在這場、誰在場、是不是多人、這一段誰在場、加人／離席／回來之後的名單。讀訊息 metadata 的那幾個在零依賴的 `utils/meetingCastMeta.ts`（worker、記憶、私聊都要用）。

- **多人**＝`cast` 超過一位（加入過就算，後來只剩一位也照多人的寫法：歷史是這場的經過，每個人的私聊放在自己的檔案裡）。只有主角一位＝一對一，所有路徑一字不差。
- 一個角色同時只有一場「自己是主角」的進行中見面（`activeDateStoryId` 照舊）。被找進別人的見面不佔這個位置；TA 自己那場照樣留著。

## 2. 訊息存在哪（存法）

**一對一完全不動**：訊息在角色那條線上（`charId`＋`personaKey`、`source: 'date'`、`dateStoryId`）。

**多人**：

- **正本**照舊放在主角那條線上，一樣是 `source: 'date'`＋`dateStoryId`。加人之前的段落本來就在這裡，所以一對一中途有人加入不用搬任何東西。
- 每一段多記：
  - `dateOnStage: string[]`：這一段在場的角色。**沒有＝只有主角**（加人之前的那些段落，自然就對）。
  - `datePresent` / `dateWriters`：第 5 批，好幾個你的時候才有。
  - `dateCastChange`：AI 改名單，可以撤回。
  - `dateMirrorIds: Record<線鍵, 訊息 id>`：副本在哪。
- **副本**：這一段在場的**其他**角色，每人那條線上放一份看不到的副本（`source: 'date_mirror'`、`dateStoryId`、`dateCentralId`、`dateTitle`）。
  - 落哪幾條線照劇情現在那套（`storyMirrorTargets`）：它認識、這一段在場的每張卡各一份，主看的那份以外標次要（記憶不抽兩次）。
  - 副本在聊天畫面看不到，私聊提示詞裡寫成 `[見面：〈標題〉｜同場還有…]`。
- **改、刪、重新生成**：正本和所有副本在同一個交易裡一起改（照劇情 `replaceStoryTheaterReply` 那套）。刪一段就撤回那段的好感度和時間跳轉，跟現在一樣。
- **主角不在場的段落**：正本還是放在主角線上，但主角沒看到。這些段落主角那邊一律當作沒發生：私聊、記憶、羈絆片段讀主角的線時都要擋，判斷一律 `witnessedBy(message, charId)`。
- **這場是演的**（第 5 批）：正本不放任何人的線，放在這場自己的線程 `meet-play:<故事 id>`，不寫副本。演員只會在自己的線上多一則「一起演過的戲」演後筆記（照搬 `utils/storyPlayMemory.ts`）。

## 3. 誰讀得到（讀取）

- **見面畫面**：照故事讀（正本那條線或演戲線程，用 `getRecentMessagesByCharIdAndSource`，加上 `dateStoryId`）。哪一條線由 `meetingThreadOf(story)` 決定。
- **見面記錄**：每個人的清單都列出 TA 參加過的多人見面（照 `cast` 找），疊頭像、標「和阿澈、小林」。點開讀主角那條線上的正本。
  - 合併、改名、刪除、導出照舊，但只有主角那邊能合併。
  - 刪一場多人見面時，正本和所有副本一起刪。
- **私聊與其他讀見面訊息的地方**（全都走 `prepareMeetingHistory`）：
  - 擋掉這條線的角色沒在場的正本段落。
  - 副本照劇情鏡像那套顯示：說明這是見面，以及同場還有誰。
  - 新的讀私聊歷史的路照舊接這一處，就不會漏。
- **記憶宮殿**：
  - 多人見面整理時，一次替每個在場的人寫他自己視角的記憶（照群聊那套 `perspectiveExtraction`＋`storeMemoriesForOwners`）。
  - 照場景切、標來源 `{ kind: 'date' }`，誰在場就只寫誰。
  - 副本在各自那條線的水位線上跳過（`handledByMeetingPalace`），免得同一件事記兩次。
  - 每個人寫到哪各記各的（`DateStory.palaceExtractedBy`）；晚開記憶宮殿的人可以補寫他在場、還沒寫的那段（2026-12-28，見第 9 節）。
  - 總結（分段、整場）送進宮殿時，全程在場、開了宮殿的其他角色也收一份（2026-12-28，見第 9 節）。
- **羈絆片段**、查手機、搜尋：照線讀的就讀得到副本；擋主角沒看到的那段。

## 4. 提示詞：一次寫所有在場的人

按次收費：**一輪只送一次請求**，寫所有在場的角色。用主角的對話模型、主角選的預設（角色自己選＞場景預設＞內建），串流、邊寫邊顯示、亂數種子、耗時首字全部照舊。

### 自訂預設（ST 格式）的佔位怎麼填

一對一的填法不動（`buildMeetingPresetPayload`）。多人時每個在場角色各跑一次 `ContextBuilder.buildCoreSections`（各自的記憶召回、情緒、時間），照佔位接起來，每段用 `【名字】` 分開：

| 佔位 | 多人時放什麼 |
|---|---|
| 角色描述 | 每位的身份段 |
| 角色設定 | 每位的內在認知 |
| 世界書前／後 | 每位掛的世界書去重後掃一次（照劇情 `buildTheaterWorldbookSlots` 那套） |
| 場景 | 這場的大綱＋現在在場的是誰 |
| 用戶描述 | 在場的你；每位角色照自己認識的卡看你（`storyActorView`） |
| 記憶 | 每位自己的召回、房間門牌、長期記憶 |
| 前情提要 | 這場的總結（不變） |
| 情緒 | 每位的情緒 |
| 對話示例 | 每位的範例與招牌台詞 |
| Soren（其它） | 每位的印象、羈絆、好感、關係；角色之間的關係與好感（`pairAffinityLines`）；多人場景規則（各自只知道自己知道的、剛加進來的人不知道之前的話、誰在場誰不在）；離席／入場／加入的教法；語言規則照每位自己的設定 |
| 聊天記錄 | 這場的經過，照段標出名單變化（`castMarkerFor`）；每位角色另外在自己的檔案裡帶最近的私聊（條數照那個角色的上下文設定） |

巨集：`{{char}}` 是在場角色的名字用頓號接；`{{group}}` 同上（照 ST）；好感巨集 `{{affinity}}` 多人時列每一位。

### 內建規則

`DatePrompts.buildSessionPayload` 多一個多人版：

- 同一套見面寫法，改成「好幾個人同場」：每個人有自己的聲音和知道的事，不搶戲也不全部附和。
- 台詞要看得出是誰說的。
- 開場（感知頁）也有多人版：你走近他們／他們來找你／直接見面。

### 名單變化

- **AI 寫** `[[離席|名字]]`／`[[入場|名字]]`：一輪結束後套用，那段底下有一條可以撤回的名單變化（照搬 `utils/storyCast.ts`）。
- **AI 寫** `[[加入|名字]]`：不再「轉成劇情」，小卡改成「〇〇來了 · 讓 TA 加入／先不用」。按了就加進這一場，從下一段開始在場。
- **回來的人知道多少**照 `returnKnowledge`：
  - `told`：只知道別人跟他說的。
  - `gist`：大概知道，會寫一則「你不在的時候」副本（照劇情那套）。

## 5. 每輪之後

| 東西 | 多人時 |
|---|---|
| 情緒＋好感度評估 | **一次請求評所有在場的角色**：每位的情緒變化、對每位在場的你的好感事件、對其他在場角色的好感（角色之間）。用主角的情緒 API；落地照現在那套分別寫（`landAffinityFromEval`、角色之間 `pairTarget`）。重新生成、刪除照訊息 id 撤回 |
| 線下情緒獨立 | 每位各一份（`emotions`），主角照舊 `emotion` |
| 時間跳轉 | 跳的是這場故事的時鐘，跟現在一樣；其他在場過的人私聊是故事時間的也跟著往前（2026-12-23，`plans/time-jump.md`） |
| 總結、完結 | 同一套，提示詞寫出在場的人；完結整理記憶照第 3 節 |
| 語音 | 台詞的語音標籤帶說話的人，照那個人的聲音合成；沒標的照主角 |
| 觀測卡 | 每位在場角色可以各一張，卡上寫是誰 |
| 拍照 | 合照：在場的角色＋在場的你一起入鏡，參考圖取最強那張（`faceLock` 合照規則） |
| 幫我回覆 | 看這場的經過，知道在場有誰 |
| 羈絆 | 每位的關係底線（`bondFinalLock`）都貼在最後；角色之間的照 `bond/scene.ts` |

## 6. 畫面

- **選見面對象**照舊先選一位（主角）。票券頁上方多一排頭像，「＋」開全螢幕選人頁，可以再找人一起（角色和配角，搜尋、照世界分組，朋友排前面）。
- **票券**多人時寫成：
  - 靠近他們
  - 讓他們靠近（他們一起來找你）
  - 直接見面
- **見面畫面頂端**有一排演員：
  - 點頭像＝離開／回來（從下一段起）。
  - 長按頭像＝名片。
  - 「＋」＝加人頁：誰加進來、怎麼來的，前情可以讓 AI 寫，沿用「轉成劇情頁」的內容。
- **選單**拿掉「轉成劇情」，改成「加人」。
- **見面設定**多一區「這場見面」：
  - AI 能不能讓人來去
  - 回來的人知道多少
  - 每位帶幾則最近私聊
- **見面記錄**：多人見面疊頭像；閱讀頁照舊。
- 不用半窗，新頁一律全螢幕。

## 7. 好幾個你、旁觀、這場是演的（第 5 批）

> 2026-12-19 細化（Liora：「早～我們開始第五批吧」）。分四段做：5a 資料與提示詞、5b 畫面與每輪之後、5c 這場是演的、5d 演後筆記與收尾。

### 7.1 在場的你（5a）

- **資料**：`DateStory.presence?: StoryTheaterMaskSelection[]`，口徑跟劇情同一套（`utils/storyPresence.ts`）。
  - 沒有＝這條線的那張卡一位，跟以前一模一樣。
  - `[]`＝**旁觀**：你不在場，角色們自己的時間；你寫的是旁白與指示（作者）。
  - **設過就算**：開場前選回「只有這條線那張卡」就不存（還是一對一）；開始之後再改，一律存陣列，之後照「好幾個你」的寫法（歷史裡已經有好幾個你的段落）。
  - 不是演的那場只能選身份卡（寫進真實記憶的必須是真的你）；面具、你演的角色只有演的那場能選（7.3）。
  - 讀一律走 `utils/meetingPresence.ts`：`resolveMeetingPresence`（濾掉刪了的卡，原本有選、濾完沒了就回到這條線那張卡）、`meetingPresentPersonaKeys`、`hasMeetingPresence`。
- **哪一條路**：`isGroupMeeting(story)`＝名單超過一位 ‖ 設過在場的你 ‖ 演的。這三樣都沒有＝一對一，所有路徑一字不差（`meetingPromptParity.test.ts` 照舊鎖著）。提示詞、副本、評估、記憶、總結、幫我回覆、合照要分「一對一／照好幾個人的寫法」的地方一律問它；`isMultiMeeting` 只留給「有沒有好幾個角色」（演員列、離席入場標籤、加人）。
- **每段記什麼**：照好幾個人寫法的那場，每段正本照舊記 `dateOnStage`（只有主角也記，讀的地方才認得出這段不是兩個人的事）；設過在場的你的那場另外記：
  - `datePresent`：這段在場的你（`{ key, name }`，名字一起存，卡改名或刪了還標得出來）。
  - `dateWriters`：你寫的段落是誰寫的（「繼續」那輪、模型寫的段落沒有）。旁觀時兩個都是空陣列，照樣記，才分得出「旁觀」和「舊訊息沒記」。
- **這段是誰**：在場兩位以上時，送出前選這段是誰寫的（可以好幾位一起）；沒選照上一段你寫的那幾位裡還在場的，第一段是全部（`defaultWriterKeys` 那套，讀 `dateWriters`）。
- **提示詞**（`gatherMeeting`）：
  - 共用的「互動對象」換成「在場的你」那段：一位而且就是這條線那張卡時照舊；好幾位每位一塊（名字、別名、簡介、補充設定）；旁觀寫「用戶不在場，用戶只當作者：給的是旁白與指示，不要憑空寫出一個用戶或『你』」。
  - 每位角色照自己認識的卡看你：主看的那張＝它認識的卡裡最近寫過的 > 它的主線 > 第一張（`focalStoryKey`）；其他也認識的在場卡、不認識的在場卡、身份連結照劇情那段 `buildStoryActorPresenceNote`。主角的檔案照舊是這條線（這場掛在這裡）；這條線那張卡不在場時，主角的「互動對象」不用、檔案裡標明 TA 認識的那位不在場。
  - 名字：`{{user}}` 是在場的你用頓號接，旁觀是「作者」（`storyPromptIdentityName`）；多人規則、聽得到什麼、開場、每輪提醒都有好幾個你和旁觀的寫法。
  - 這場的經過：在場兩位以上時你寫的段落前面標〔這段是「A」寫的〕；旁觀時標〔作者的旁白與指示〕。
  - 在場的你換了的那一輪，貼一次「用戶側在場的人有變動」（`presenceChangeNote`）。
- **副本**（`meetingMirrorTargets`）：在場的你照這段記的，執筆者照這段的 `dateWriters`、主看照最近寫過的，跟劇情 `storyMirrorTargets` 同一套。
  - 主角也算：主角認識、這段在場、又不是這場那條線的卡，各放一份副本（次要，記憶不從這裡抽）；正本那句改成照主角這條線看（這條線的你在不在、同場還有你也認識的誰、這段是誰寫的）。
  - 旁觀：每份都寫「用戶不在場，是角色們自己的戲」，你寫的段落標「作者」。

### 7.2 畫面與每輪之後（5b）

- **票券頁**：名字下面多一列「你」：顯示在場的你（預設這條線那張卡），點了開全螢幕選人頁（身份卡多選＋「旁觀：我不在場」）。旁觀時票券換成「看看 TA 們在做什麼」（感知開場：角色們自己的時間）和「直接開始」（你先寫第一段旁白）。
- **見面畫面**：設過在場的你時，演員列旁邊多一排「你」的小頭像（點了開同一個選人頁，從下一段起）；在場兩位以上時輸入框上面有「這段是誰」（點名字切換，可多選）；旁觀時輸入框上面寫「旁觀中：你寫的是旁白和指示」。
- **見面設定「這場見面」**：多一列「在場的你」，開同一個選人頁。
- **選人頁每張身份卡只列名字**（2026-12-27，Liora：簡介整段攤出來太長）：名字、「這場那條線」、誰認識這張卡，不列簡介。以前寫了只顯示一行，但 `block` 跟 `line-clamp-1` 寫在一起收不起來（Tailwind 3.4 裡 display 排在 lineClamp 後面、蓋掉它），同樣寫法的幾處一起改了，`utils/lineClampClass.test.ts` 擋著。
- **好感各算各**：每位角色對每一張它認識、這段在場的卡各評一份（那條線的好感度）；一位時照舊寫 `affinity`，兩位以上寫 `users: { 名字: { affinity } }`。旁觀不評對你的好感（角色之間照評）。
- **記憶**：完結整理時每個人照自己主看的那條線記（`personaKey`），同場它也認識的卡記 `withPersonaKeys`；開頭寫在場的你是誰，旁觀寫用戶不在場。
- **總結、完結**：逐字稿裡你寫的段落標執筆的人，旁觀標「作者」。
- **幫我回覆**：替選好的那幾位寫；旁觀時寫作者接下來想看的方向（旁白與指示），不替任何角色說話。
- **合照**：在場的你每位都入鏡（身份卡頭像當參考圖），旁觀時只有角色。
- **見面記錄**：主角在別條線上也認識、也在場的那場，那條線的見面記錄也列出來（只能讀，跟被找去的那場一樣）。

### 7.3 這場是演的（5c）

- **資料**：`DateStory.fiction?: true`（開場前在票券頁決定，開始後不能改）、`carryMemory?: boolean`（演員帶不帶自己的記憶，沒設＝不帶）、`playMemoryAuto?: boolean`（演後筆記自動寫，沒設＝開）。
- **正本放演戲線程** `meet-play:<故事 id>`（`utils/meetingCast.ts` 的 `playThreadId`），不放任何人的線、不寫副本。見面裡寫一律走 `saveDateRow`（演的那場自動改寫到線程），讀的地方照故事讀（`meetingThreadOf(story)`）。
- **在場的你**可以選：身份卡、原創人物（面具，跟劇情共用 `story_theater_masks`）、你演某個角色（不能同時是演員）。
- **提示詞**：最前面一段「這場是演的」：大家在演一齣戲，戲裡的身份、情節、關係都是演的；在場的人物照戲裡的設定稱呼。
  - 不帶記憶：每位只帶名字、人設（身份、內在認知）、世界觀、對話範例與招牌台詞；不帶召回、最近私聊、印象、羈絆、好感、關係、情緒。
  - 帶記憶：照真的見面那樣帶，外面包一層「記憶裡的『你』是現實裡跟 TA 互動的那位，不是戲裡的人物」（照劇情的 `buildStoryActorMemoryEnvelope`）。
- **不算數的**：情緒、好感不評估；不進記憶宮殿、不寫羈絆片段、不算私聊的「距離上次」；時間跳轉照這場自己的時鐘。

### 7.4 演後筆記與收尾（5d）

- **演後筆記**：每位演員寫一則「一起演過的戲」（照搬劇情的 `utils/storyPlayMemory.ts`，私聊與記憶的讀法已經有了：`source: 'story_theater_memory'`＋`theaterPlayRecap`）。
  - **什麼時候寫**：你離開見面（保存並退出、回桌面、去私聊）、完結時、還沒寫進去的累積到 12 段時（`MEETING_PLAY_NOTE_EVERY`）；`playMemoryAuto` 關掉就只在你按「現在寫一則」時寫。
  - **一次寫完所有演員**：同一個請求寫每位演員的筆記，照 `【筆記：名字】` 分開（按次收費）。每位帶自己還沒寫進去的段落（`theaterRecapThrough` 之後、TA 在場的）、上次寫的那則（接著寫，不重複）；段落太長時只留最新的，前面的換成這場的段落總結。
  - **落哪條線**：照 `storyMirrorTargets`（TA 認識的在場身份卡那幾條線；面具、你演的角色、旁觀、都不認識時落主線）。用戶那邊那句照 TA 認識的卡寫（`playYouLine`：認識的在場、不認識的、你私下認識的人演了誰、旁觀當導演），不能透露 TA 不認識的卡是誰。
  - **存法**：隱藏的 assistant 訊息，`theaterId` 寫 `meet-play:<故事 id>`、`theaterTitle` 是這場的名字、寫到哪記 `theaterRecapThrough`。**不帶 `dateStoryId`**（不然見面記錄、故事時間線、讀見面歷史會把它當成見面的一段）。讀進度走索引 `DB.getMessagesBySourceAllLines(角色, 'story_theater_memory')`，不掃整條私聊。
  - 純邏輯在 `utils/meetingPlayMemory.ts`（段落、誰要寫、進度、提示詞、解析），跑法在 `components/date/meetingPlayNotesRun.ts`（`writeMeetingPlayNotes`、`loadMeetingPlayNotesState`、同一場不會同時跑兩次），DateApp 的 `autoPlayNotes` 接離開、完結、每輪之後。
  - **用哪組 API**（2026-12-23 Liora）：記憶副 API，沒設才用主角的對話模型，跟見面總結同一份（`resolveDateSummaryApi`）；自動和「現在寫一則」都是。
  - 見面設定「這場見面」的演的那區多「演後筆記」（`components/date/MeetingPlayNotesPanel.tsx`）：自動開關、各演員寫過幾則、還有幾段沒寫進去、點開看最近那則、「現在寫一則」。
- **見面記錄**：演的那場在主角和每位演員的見面記錄裡都列出來（讀演戲線程，`utils/meetingMirrorRun.ts` 的 `loadPlayThreadRows`），標「演的」；演員那邊跟被找去的那場一樣只能讀。不能跟別場合併（線程不同）。刪除連演戲線程、每位演員寫的演後筆記一起刪（`deletePlayLeftovers`）。導出照常。
- **埋點**：`见面在场的你`（人數、來源）、`开始演戏见面`（演員人數、你是誰、帶不帶記憶）、`见面演后笔记`（結果、觸發）、`见面这场设定` 多「演后笔记自动」。

## 8. 舊劇情搬家、劇情退場（第 6 批）

- 開機時（或第一次打開見面）每齣舊劇情搬成一場見面：
  - 標題、前提（變成大綱）、時間、演員、在場、名單設定都帶過去。
  - 主角＝第一位演員。
  - 虛構劇場那齣變成「這場是演的」。
  - 搬過去之後記 `fromTheaterId`；原本的劇情資料先留著，備份照帶。
- **訊息**：
  - 真實時間陪伴：主角那條線上本來就有每段的鏡像，直接轉成正本（補 `dateStoryId`、`dateOnStage`）。其他演員的鏡像轉成副本，`theaterMirrorIds` 換成 `dateMirrorIds`。
  - 虛構劇場：中央線程的訊息搬進演戲線程。
  - 舊段落記 `dateLegacyTheater`。見面畫面照舊的面板畫（劇情的 `StoryOutput` 搬過來），送給模型時只取正文和場景頭，舊的標籤面板不送。
- **封存**：
  - 摘要事件盒變成這場的總結。
  - 向量分區留著，這場的召回照樣從那裡找。
- **退場**：
  - 見面頂端的「劇情」分頁、帶去陪伴頁、轉成劇情頁、劇情專用預設（預設 App 那一區、夜場內建）拿掉。
  - 劇情的四張表留在備份清單裡（舊備份還原時照樣搬一次），不再寫。
  - 舊訊息上的 `dateBridge`／`dateToStory`／`theaterPlayRecap` 讀法留著，歷史照舊看得懂。

## 9. 分批

| 批 | 做什麼 | 做完的樣子 |
|---|---|---|
| 1 | **資料與存法**：`DateStory` 新欄位；`meetingCast`／`meetingCastMeta`；多人訊息的正本、在場戳記、副本、一起改刪重擲；`prepareMeetingHistory` 擋沒看到的、讀副本；私聊歷史與記憶標副本；每個人的見面記錄列出參加過的多人見面；資料庫照 `cast` 找故事 | 一對一一字不差；多人的資料和讀法都有測試，畫面還沒入口 |
| 2 | **提示詞**：自訂預設與內建規則的多人版、每位的檔案、巨集、名單變化標籤（離席／入場／加入）、多人開場 | 送出去的東西齊了，用測試鎖住一位時一字不差 |
| 3 | **畫面**：票券頁加人、多人票券、感知頁多人開場、見面畫面演員列、加人頁、加入小卡、名單變化與撤回、見面設定那區、見面記錄疊頭像、選單換掉「轉成劇情」 | 可以真的開一場多人見面 |
| 4 | **每輪之後**：一次評所有在場角色的情緒與好感（含角色之間）、每位的線下情緒、記憶一次寫每個人、總結與完結、語音照說話的人、觀測卡、合照、幫我回覆、羈絆 | 多人見面跟一對一一樣完整 |
| 5 | **好幾個你、旁觀、這場是演的**（演戲線程、原創人物、你演角色、演後筆記） | 劇情能做的見面都能做 |
| 6 | **舊劇情搬家、劇情退場**（劇情分頁、帶去陪伴、轉成劇情、劇情專用預設）；文件、Sore、AGENTS 收尾 | 只剩一個見面 |

### 進度

**第 1 批做完（2026-12-18）**：

- 資料：`DateStory` 多 `cast`／`offstageIds`／`castAuto`／`returnKnowledge`／`emotions`（`types.ts`）。名單、在場、加人、誰不在場的純邏輯在 `utils/meetingCast.ts`（`meetingCast` 主角第一位、`segmentStage` 一對一回 undefined、`joinMeeting`、`setMeetingOffstage` 不能把最後一位請走）；讀訊息上的欄位在零依賴的 `utils/meetingCastMeta.ts`（`isDateMirror`、`isMeetingRow`、`meetingStoryIdOf`、`witnessedBy`、`dateSceneNote`…）。
- 存法：見面裡寫、改、刪、重擲一律走 `utils/meetingMirrorRun.ts`（`saveDateRow`／`editDateRowContent`／`deleteDateRow(s)`），一對一就是原本那一行 DB 呼叫；多人那場正本記 `dateOnStage`、`dateSceneNote`、`dateMirrorIds`，副本照 `storyMirrorTargets` 那套決定落哪幾條線（`utils/meetingMirror.ts` 的 `meetingMirrorTargets`），正本和副本在同一個交易裡寫（`DB.saveMessageWithMirrors`）。只有你說的、角色那段會有副本；改名、合併、刪除見面記錄時副本跟著（`components/date/dateStoryListRun.ts`）。
- 讀：`viewMeetingHistory` 先拿掉這條線的角色沒在場的段落（正在進行的那場不擋）、正則也套在副本上；私聊歷史標 `[約會｜同場還有…]`／`[見面：〈標題〉｜…]`；記憶整理（`meetingRowLabel`＋人稱邊界）、記憶宮殿管線（主看的副本才抽、沒在場的不抽；第 4 批起多人段落改由完結時一次寫每個人，水位線不碰）、見面完結整理、羈絆片段（沒在場的不寫、副本跳回主角那場的正本）、事件卡、故事時間線（被找去的那場照主角那場的時鐘，`DB.getDateStoriesJoinedBy`）、清理指定範圍（刪副本時從正本拆掉）、上下文統計、私聊畫面（副本不顯示）都接了。跳回原文一律 `resolveDateJump`（羈絆、記憶宮殿）。
- 見面記錄：被找去的多人見面也列在那個角色的見面記錄裡（`loadJoinedMeetings`；列上疊頭像、寫「和A、B」、標「A那場」），只能讀、導出、收存（收存換成自己線上的副本 id），改名、合併、刪除在主角那邊；合併時名單取聯集。
- 測試：`utils/meetingCast.test.ts`、`utils/meetingCastReaders.test.ts`。畫面還沒有開多人見面的入口（第 3 批），所以這批沒有新的埋點。

**第 2 批做完（2026-12-18）**：

- 一對一一字不差：先拍了快照 `utils/meetingPromptParity.test.ts`（內建送出／重擲、感知兩種、自訂預設、開場指示，真實時間和故事時鐘各一份），之後的改動都不能讓它變。`datePrompts.ts` 只多匯出幾個內部函式、`buildDateHistory` 多一個可選的 `decorate`（插名單那句），不帶時輸出一樣。
- 多人的組裝在 `utils/meetingMultiPayload.ts`：`gatherMeeting` 收每位在場角色的檔案（照它認識的那張卡看你，口徑跟劇情、群聊同一套：`storyActorPresence`＋`storyActorLineView`；核心人設 `buildCoreSections`，世界書在外面去重掃一次、同一個世界觀只寫一次；自己的記憶召回、自己這條線最近的私下往來〔這場以外，條數 `DateStory.actorRecentLimit`，沒設照那個角色的上下文範圍〕、怎麼看在場的其他角色 `pairAffinityLines`、拉黑說明、不認識你時那句），每位同時讀庫；主角那份的「互動對象」當成共用的。這場的經過照段插「這時在場／來了／離開了」那句。線下情緒獨立時，別人的情緒照 `DateStory.emotions`（`withMeetingEmotion`）。
- 內建規則 `buildMultiSessionPayload`、感知開場 `buildMultiPeekPayload`、自訂預設 `buildMultiMeetingPresetPayload`（佔位照第 4 節的表，每段標【名字】；`{{char}}` 是在場名字用頓號接，好感巨集與狀態欄列每一位）。純文字在 `utils/meetingPrompt.ts`：名單那段（現在在場、不在場、後來才加進來的不知道之前的話、中途離開錯過了什麼，`returnKnowledge` 分 told／gist）、好幾個人同場的寫法、人稱（沒有一個「我」）、開場（你走近 TA 們／TA 們一起來找你、赴約帶其他人）、加人名單（在場每位的朋友與同世界的人）。
- 回覆落地：`planMeetingReply` 剝 `[[離席|…]]`／`[[入場|…]]`／`[[加入|…]]`，這段的在場是開始時的＋回來的（離開的人看到了離開前那段），之後誰不在寫回這場，回覆記 `dateCastChange`（第 3 批的撤回照它）；`castAuto` 關著只剝不動。重擲照被換掉那段開始時的名單重寫（`meetingAtStage`），名單一起改回。
- DateApp：送出、重擲、感知開場、預設開場、重擲開場都過 `components/date/meetingTurnRun.ts`；「繼續」、直接見面那幾句指示的名字是在場的人；最後的關係底線換成在場每一位的（`meetingBondLock`）；存檔正則的 `{{char}}` 跟提示詞一樣。生成中那份也剝離席／入場標籤。角色頁「上下文」統計的見面也照多人版算（其他在場角色的檔案列在「其他成員的檔案」）。
- 每輪之後（情緒與好感只評主角、記憶、語音…）照舊，是第 4 批。畫面還沒有開多人見面的入口（第 3 批）。
- 測試：`utils/meetingPromptParity.test.ts`、`utils/meetingPrompt.test.ts`、`utils/meetingMultiPayload.test.ts`。埋點多「见面名单变化」。

**第 3 批做完（2026-12-18）**：

- 票券頁（`components/date/DateEntryPage.tsx`）：名字底下一顆「＋ 一起見面」，點了開全螢幕選人頁（`components/date/MeetingPeoplePicker.tsx` 的 `MeetingGuestPickerPage`：角色和配角、搜尋、朋友先、照世界分組，名單照 `joinCandidates`）；選了人票上換成「靠近他們／讓他們靠近／直接見面」（`utils/dateEntry.ts` 的 `entryChoicesFor`、`entryChoiceNote`、`entryChoiceLabel`），開場白不給選（那是一對一寫的）。感知頁照多人那份開場（還沒建的那場是草稿、真的進去才存），直接見面當場開一場帶 `cast` 的故事；赴約、從劇情帶過來的不帶人。
- 見面畫面（`components/date/DateSession.tsx`）：好幾個人時左上一排演員頭像（`MeetingActorView`），點＝請 TA 先離開／請回來（從下一段起，最後一位在場的不能走）、長按＝名片（`CharacterCard` 的 `from: 'date'`，跳出去前先掛起這場，回來接著見面）、「＋」＝加人頁。沒說話時那句寫在場的每一位。
- 加人頁（`components/date/MeetingAddPage.tsx`，全螢幕）：誰加進來、怎麼來的（一句就好）；「加進來，接著寫 TA 到場」＝加完照「繼續」跑一輪（`continueRequest`），「先加進來，等我開口」＝下次你說話時那段交代。規劃裡寫的「前情可以讓 AI 寫」就是這樣接的：TA 怎麼到、看到什麼交給下一段寫，不另外多一次請求，也不用像轉成劇情那樣先寫一段前情。
- 你改的名單怎麼進故事：加人頁、點頭像、加入小卡改了名單，記在 `DateStory.arrival`（`utils/meetingCast.ts` 的 `arriveMeeting`／`leaveMeeting`／`pendingArrival`：還沒寫到又加一位就併在一起，剛加進來還沒寫到就請走＝當作沒來過，請走又請回來＝兩筆抵掉；加入小卡那種上一段已經寫到 TA 出現的記 `shown`，不再交代怎麼來的）。下一輪送出時接一句 `meetingArrivalNoteFor`（`utils/meetingPrompt.ts`；剛到的先交代怎麼出現、不知道之前的事，回來的照前面標的知道多少，先離開的開頭一兩句帶過），那則回覆記 `metadata.dateArrival`，寫到了才清掉故事上那筆（中途你又改了就留著新的）；重新生成照回覆上記的那句再寫一次。回覆上面一條細線「小林加進來了（從車站趕來）」（`arrivalText`）。
- AI 改的名單：回覆底下一條線「小雨離開了 · 撤回」（`castChangeText`），撤回照 `undoCastChange` 把名單改回去、`dateCastChange.undone` 標起來（正文不動）；撤回過的那段重新生成時不再把名單改回那段開始時的樣子。
- 選單的「轉成劇情」換成「加人」；AI 的 `[[加入|名字]]` 小卡改成「讓 TA 加入」（`arriveMeeting(..., shown = true)`，小卡記 `joined`）。轉成劇情頁和 `companionToStoryRun.ts` 刪了；`utils/companionToStory.ts` 的純邏輯劇情那頭還在用（第 6 批一起收），舊的「X加進來了 → 劇情」分隔線照舊點得開。
- 見面設定多一區「這場見面」（`components/date/DateMeetingSettings.tsx`，跟著進行中那場存在 `DateStory` 上，一對一也能先設）：AI 能讓人來去（`castAuto`）、回來的人知道多少（`returnKnowledge`）、每位帶幾則最近私聊（`actorRecentLimit`：照各自設定／不帶／10／20／40／80）。
- 見面記錄的疊頭像第 1 批就做了（自己那場和被找去的都疊），這批不用動。
- 測試：`utils/meetingCast.test.ts`、`utils/meetingPrompt.test.ts`、`utils/dateEntry.test.ts` 加了這批的純邏輯，接線在 `utils/meetingScreen.wiring.test.ts`、`utils/companionToStory.wiring.test.ts`。瀏覽器實跑：票券頁加人 → 直接見面 → AI 讓人離開＋撤回 → 點頭像請走、下一段交代 → 加人頁接著寫 → 重新生成照記的再交代 → 長按名片 → 這場見面的設定。埋點多「开始多人见面」「见面入口选一起的人」「打开见面加人」「见面加人」「见面这场设定」，「见面名单变化」多來源「你」「撤回」，「选择见面方式」多人數；「打开见面转成剧情」「见面转成剧情」停發。
- 還沒做（第 4 批）：每輪之後（情緒、好感、記憶、語音、觀測、合照、幫我回覆、羈絆）照舊只算主角。

**第 4 批做完（2026-12-18）**：

- **情緒與好感一次評**：多人那輪結束後只送一次（主角的情緒 API），在場每位的情緒（開了情緒評估的）、對在場的你的好感（認識你、建好檔的）、對其他在場角色的好感（角色之間建好檔的方向）寫在同一份 JSON 的 `members` 裡。提示詞與解析在 `utils/meetingEval.ts`（`buildMeetingEvalPrompt`、`parseMeetingEval`：成員可以是陣列或照名字的物件，名字照完全相同 → 正規化 → 唯一包含認，沒寫名字照順序），規則本體跟一個角色那份同一套：情緒評估的提示詞搬進 `utils/emotionEvalPrompt.ts`（`emotionEvalRules` 等，`emotionEvalPrompt.test.ts` 的快照鎖著搬家前後一字不差），好感那段 `utils/affinity/prompt.ts` 的 `buildAffinityEvalBlock`＋`utils/affinity/evalRun.ts` 的 `affinitySectionInput`。跑法與落地在 `components/date/meetingEvalRun.ts`（`planMeetingEval`／`runMeetingEval`）：情緒照原本那套分別寫（主角照一對一；其他人開了線下情緒獨立寫 `story.emotions[自己]`，沒開寫回自己身上），對你的好感照那位看你的那條線（`landAffinityFromEval`），角色之間照 `pairTarget`、手機聯絡人的好感跟著改。一對一照舊走 `runDateEmotionEval`。
- **撤回**：好感事件記這一輪的正本 id；重新生成、刪除、見面記錄刪一場時照 `utils/meetingCastMeta.ts` 的 `affinityScopeOf`（多人的正本＝`null`，誰算過都撤）呼叫 `rollbackAffinityForMessages`。
- **每位的線下情緒**：見面畫面的情緒那行在主角沒有時顯示第一位有情緒的人；點開的面板多一排人（`data-testid="date-emotion-who"`，主角第一位），切到誰就是誰的 `EmotionStatusPanel`，改刪照 `patchMeetingGuestEmotion`（線下情緒獨立時寫這場、不然寫回角色身上）。演員長按的名片也照這場的情緒（`withMeetingEmotion`）。
- **記憶一次寫每個人**：多人那幾段（正本和副本，`handledByMeetingPalace`；「聽說」那種除外）一律不進水位線、區間整理，改在完結時（或 OSContext 的到期補整理）由 `utils/meetingPalace.ts` 的 `extractMeetingToPalace` 一次寫每個在場過的人：照場景切、一次請求寫好幾個人各自的記憶（`extractPerspectives`，`setting.kind: 'date'`，一次最多 6 人）、每個人只拿自己在場的段落（主角也是：主角沒在場的段落不算）、每位照自己認識的卡標 `personaKey`／`withPersonaKeys`、來源記 `source.cast`（重整一段不碰這種記憶）；在有人加進來之前的一對一段落如果主角的水位線還沒整理過也一起寫、寫完記成手動範圍。`utils/dateStoryPalace.ts` 的 `extractDateStoryToPalace` 是多人就轉過去（同一個鎖）。批次 1～3 測試時已經被水位線整理過的多人段落可能重寫一份，可以接受。
- **總結與完結**：多人那場的段落總結、整場回顧寫出有誰在場（`utils/dateSummary.ts` 的 `summaryCastOf`、`formatMeetingTranscript`：角色寫的段落標【見面正文】、在場的人換了插〔這時在場：…〕，`DEFAULT_MEETING_SUMMARY_PROMPT`＋`MEETING_SUMMARY_CAST_RULE`；完結的 `DEFAULT_MEETING_FINAL_PROMPT`）。一對一一字不差（沒帶名單時走原本那串）。完結的總覽送進宮殿只送主角（其他人已經有自己那份記憶）。
- **語音照說話的人**：開了語音的多人見面教台詞前先標 `[@名字]`（`utils/meetingPrompt.ts` 的 `MEETING_VOICE_SPEAKER_RULE`，接在語氣標籤規則後面，用戶自訂的語音提示詞也接；每輪提醒也帶），`utils/dateVoiceTags.ts` 的 `parseDateLine` 認出 `speaker`、畫面藏掉；`DateSession` 照名單（`castChars`，`matchPerson`）挑那個人的聲音，認不出來或沒標＝主角；另外指定了語種就大家照它，沒指定就照說話那位自己的聊天語言；快取、重新生成、收藏都帶說話的人（收藏記在那個人名下）。
- **觀測卡每位一張**：多人的觀測協議改成在場的每一位各一塊、第一行「對象｜名字」（`utils/dateObserve.ts` 的 `buildMeetingObserveBlock`，看哪些維度照主角的觀測設定，`{name}` 換成 TA）；`extractObservations` 把成對的塊全部剝掉、一塊一張（掉了定界符時回退層遇到新的「對象」就換下一張），`DateSession` 和感知頁一張一張畫、卡上寫是誰（`DateObservation.who`）。一對一照舊只有一塊。
- **合照**：多人見面拍下這一刻是合照：拍的那一刻在場的角色（照名單）＋你，人物一～人物 N 是角色、最後是你（`utils/dateMoment.ts` 的 `buildMeetingMomentSceneMessages`、`buildMeetingMomentImagePrompt`、`personLabel`），參考圖照順序送、鎖臉取最強那張（`strongestFaceLock`），鎖臉多 `all`／`some` 兩種說法；誰在照片裡記在那則的 `metadata.momentCast`，重洗、改描述照它。只有主角一位時跟一對一一字不差。
- **幫我回覆知道在場有誰**：`utils/dateReplyDrafts.ts` 帶 `meeting`（名單、主角、現在在場的人）：歷史裡角色那邊標「見面正文」、在場的人換了插一行，提示詞寫出在場的每一位、每位是怎樣的人、不替其中任何一位寫，只有主角在場時才帶主角那邊的關係；說話的人標籤也剝掉。沒帶 `meeting` 一字不差。
- **羈絆**：每位在場角色的關係底線（含角色之間）第 2 批就照 `meetingBondLock` 貼在最後；羈絆片段第 1 批就照在場寫，這批沒有要動的。
- 測試：`utils/meetingEval.test.ts`、`utils/emotionEvalPrompt.test.ts`、`utils/meetingPalace.test.ts`，`dateSummary`／`dateStoryFinish`／`dateVoiceTags`／`dateObserve`／`dateMoment`／`dateReplyDrafts`／`meetingPrompt`／`meetingMultiPayload` 的測試加了多人那份。埋點多「见面多人评估」「见面多人记忆」，「拍下见面这一刻」多人數、鎖臉多「全部」「部分」，「重洗见面照片」多鎖臉。

**第 5 批做完（2026-12-19）**：

- **5a 在場的你**：`DateStory.presence`（沒有＝這條線那張卡，`[]`＝旁觀），讀一律 `utils/meetingPresence.ts`；`isGroupMeeting`＝好幾個角色 ‖ 設過在場的你 ‖ 演的，三樣都沒有一字不差（`meetingPromptParity.test.ts` 沒動）。每段記 `datePresent`／`dateWriters`；多人提示詞每位照自己認識的卡看你（主看最近寫過的那張）、旁觀寫作者；主角別條線也認識的在場卡也收副本。
- **5b 畫面與每輪之後**：在場的你選人頁 `MeetingPresencePickerPage`（身份卡多選、一張都不選＝旁觀），票券頁、見面畫面（「你」頭像、這段是誰、旁觀提示）、見面設定都開它；好感各算各（一張寫 `affinity`、兩張以上寫 `users`，旁觀不評對你的）；記憶、總結、合照、幫我回覆、見面記錄、上下文統計照在場的你。
- **5c 這場是演的**：正本放演戲線程 `meet-play:<故事 id>`、不寫副本；提示詞最前面「這場是演的」，不帶記憶只給人設、世界觀、說話方式，帶記憶包成戲外記憶；不評情緒好感、不進記憶宮殿；票券頁「這場：真的見面／演一場戲」與「演員的記憶」，在場的你能選你演的角色和原創人物。
- **5d 演後筆記與收尾**：見 7.4。一次請求寫完所有演員；離開、完結、累積 12 段自動，見面設定能手動寫、看各演員寫到哪；見面記錄列演的那場（主角和演員都列）、標「演的」、不能合併、刪除連線程和筆記。
- 測試：`utils/meetingPresence.test.ts`、`meetingPresenceAfter.test.ts`、`meetingPresenceScreen.test.ts`、`meetingPlay.test.ts`、`meetingPlayPrompt.test.ts`、`meetingPlayScreen.test.ts`、`meetingPlayMemory.test.ts`。瀏覽器實跑：演一場戲（兩位演員、你演一個角色＋原創人物＋面具）→ 一輪不寫筆記 → 「現在寫一則」一次請求兩份、落兩位主線 → 再演一輪、離開時接著寫 → 見面記錄標「演的」、演員那邊列得出來 → 合併不給按 → 刪除後線程、筆記、故事都沒了。
- 還沒做（第 6 批）：舊劇情搬進見面記錄、劇情分頁與劇情專用預設退場。

**第 6 批做完（2026-12-26）**：只剩一個見面。

- **6a 怎麼搬（純邏輯）**：`utils/theaterMigration.ts` 的 `planTheaterMigration`，一齣劇情＋它的中央線程與各線鏡像 → 一場見面（`DateStory`，id 固定是 `theaterStoryId(劇情 id)`＝`theater-<id>`）＋每則訊息搬家後的樣子。主角＝第一位還在的演員（你演的角色不算）；標題、前提（變成大綱）、時間（`jumps` 去掉 `theaterId`、補 `storyId`）、演員、在場的你（面具照搬成 `presence`）、名單設定（`offstageIds`、`castAuto`、`returnKnowledge`、`carryCharacterMemory`→`carryMemory`、`playMemoryAuto`）、用哪份預設與世界書都帶過去。真實時間陪伴：主角那條線上的鏡像直接變正本（id 不變，私聊順序、記憶宮殿、羈絆指著它的都不用改；時間戳換回中央那則的現實時間，原本的放 `before`），其他演員的鏡像變副本（`theaterMirrorIds` → `dateMirrorIds`），主角沒在場的段落把中央那則原地搬到主角線上當正本；只有一位演員、一張你、就是那條線的你＝一般的一對一見面。虛構劇場：中央線程那幾則原地搬進演戲線程，演後筆記的「寫到哪」跟著指過去。每則記 `dateLegacyTheater`（搬家前的樣子一起存，之後要還原照它；讀法零依賴 `utils/legacyTheaterMeta.ts`），這場記 `fromTheaterId`；事件盒變成這場的總結（前情提要），有向量封存的記 `theaterVector`。測試 `utils/theaterMigration.test.ts`。
- **6b 什麼時候搬**：開機時 OSContext 跑 `components/date/theaterMigrationRun.ts` 的 `migrateOldTheaters`，每齣一個交易（`DB.applyTheaterMigration`：那場見面已經在就不寫）；搬了幾齣跳一次提示。劇情的四張表（`story_theaters` 等）留在備份清單裡、不再寫；還原搬家前的備份，劇情和訊息回到舊的樣子、那場見面也不在，就再搬一次。演員都不在的那齣不搬、留著。測試 `utils/theaterMigrationRun.test.ts`。
- **6c 搬過來的段落怎麼看、怎麼送**：見面畫面認得 `dateLegacyTheater` 的那幾段，照劇情原本的面板畫（`components/date/LegacyTheaterOutput.tsx`，劇情的 `StoryOutput` 搬過來；解析在 `utils/storyDisplayParse.ts`），不套這場預設的正則。送給模型（見面歷史、私聊歷史、記憶整理、總結、幫我回覆）一律只取正文和場景頭（`legacyAwareContent`／`legacyTheaterBody`），心理天氣、世界線、回覆選項那些標籤面板不送；封存過的舊段落不進見面歷史（前情提要已經寫了）。有向量封存的那場，送出與重新生成前從舊分區（`story-theater:<劇情 id>`）召回一段、照劇情原本「本劇情共享檔案召回」那段字接上（`components/date/theaterArchiveRecall.ts`，沒標 `theaterVector` 一字不差、不多打請求）。測試 `utils/legacyTheaterView.test.ts`。
- **6d 劇情退場**：見面頂端的「劇情」分頁、劇情的整個資料夾（`components/date/story/`：列表、編輯、劇情畫面、帶去陪伴頁、時間頁、向量封存面板、劇情專用預設製作器）、`utils/dateLaunch.ts`（從別處開劇情的字條）、劇情的好感結算 `storySettleRun.ts`、刪劇情 `storyTheaterDeletion.ts`、演員檔案 `storyActorContext.ts`、`storyTheaterReply.ts`、`storyTheaterVectorMemory.ts` 都拿掉了。DateApp 沒有 `peekBridge`／`bridgeRequest`／`handleBringToCompanion` 了，感知頁的開場不再帶前情；重擲以前帶過來的開場時照舊照它的 `dateBridge` 寫（`bridgeOf(lastMsg)`）。見面裡以前留下的「X加進來了 → 劇情《…》」分隔線改成打開那齣搬成的見面（見面記錄的閱讀頁，`openMigratedTheater`）。預設 App 拿掉劇情專用預設那一區、「夜場」內建、劇情的場景預設；匯入劇情專用預設的檔只跳提示不匯入。Sore 的預設工具只剩通用預設（`STORY_PRESET_RETIRED`：找劇情預設、從劇情內建／空白劇情新建、設劇情場景都回一句已退場），以前的劇情預設卡片不能再套用或還原。
- **留著的**：劇情的四張表與備份（舊備份還原要再搬一次）；`utils/storyTheater.ts` 的型別、`normalizeStoryTheater`、引擎（搬家與見面演的那場還在用）；`storyPresence`／`storyActorView`／`storyCast`／`storyMirror`／`storyTheaterTime`／`storySceneRegistry`（見面多人那套照劇情的口徑做的，一直共用）；`storyBridge`／`storyBridgeMeta`、`companionToStory`／`companionToStoryMeta`、`storyPlayMemory`、`storyMirrorMeta` 的讀法（舊訊息上的 `dateBridge`／`dateToStory`／`theaterPlayRecap` 照舊看得懂）。
- **知道的邊角**：搬過來那幾段的好感事件記在劇情中央那則的 id 上，重新生成搬過來的段落不會撤回當時的好感；14 天以前、沒被整理過的多人段落不會被見面的完結整理撿到；角色頁「上下文」的只看不送不算舊分區的召回。
- 埋點多「旧剧情搬家」「从见面打开搬过来的剧情」；劇情那幾條（劇情角色進出、帶去陪伴、寫進角色記憶、從劇情接過來的陪伴開場、從見面打開轉過去的劇情…）停發，預設的「剧情」場景與來源不再出現。

**多人見面的總結與記憶補上其他在場的人（2026-12-28）**：Liora 回報：A 開的見面，配角 B、C、D 也在，總結送進記憶宮殿時只有 A 有；完結時照場景整理也沒寫到 B、C、D。

- **完結時為什麼沒寫到**：照場景整理只替開了記憶宮殿的人寫（`meetingPalaceCandidates`），B、C、D 多半是那時還沒開。以前故事上只有一個「整理到哪」（`palaceExtractedThroughId`），主角寫過了就推過去，之後 B、C、D 開了宮殿也不會再寫。
- **每個人寫到哪各記各的**：`DateStory.palaceExtractedBy`（角色 id → 寫到哪一則）。舊故事沒記的，宮殿裡有這場照場景寫的記憶（`isMeetingSceneMemory`：來源是這場見面、不是總覽）就當寫到故事記的那則，沒有就是還沒寫（`meetingPalaceDoneOf`／`loadMeetingPalaceDone`）。`extractMeetingToPalace` 每次先替落後的人補寫：照各自寫到哪分組，一組一次請求，只送他在場、還沒寫、而且已經整理過的那段（`planMeetingPalace` 的 `after`／`until`），再照常寫新的那段給大家。補寫失敗的人不記、下次再補。到期補整理（OSContext 的 `runDueDateStoryPalace`）不會為了補寫自己跑，避免沒按就多打請求；有新段落要整理時才順便補，或按畫面上的「替X補寫」（`catchUpOnly`：只補，不動還沒到完結的新段落；已完結的那場會一起寫完）。
- **照場景整理的狀態**：見面設定的總結區和見面記錄的總結頁多一塊「照場景整理進記憶宮殿」（`components/date/MeetingPalaceProgress.tsx`，資料 `loadMeetingPalaceProgress`）：每個在場過的角色一行，寫好了／還有幾則沒寫／沒開記憶宮殿（幾則沒寫）。有人落後就有「替X補寫」。
- **總結也送其他在場的人**：只送**每一則都在場**的人（`utils/meetingSummaryPalace.ts` 的 `summaryAudience`：那段總結涵蓋的範圍裡每一則都在場＝`full`），只在場一部分的不送整段（他有照場景寫的、只含自己在場的那幾段），演的那場不送。開了宮殿的才送（`planSummaryGuests`）。好幾位一起送是一次向量化、一次存前檢查（`importDateStorySummaryForOwners`：查重、分類、關聯併一次，每組標是誰的、關聯只能連自己的舊記憶），每位的那條記憶照自己那條線標 `personaKey`（`meetingOwnerLine`）、`aboutIds` 是其他在場的角色；主角那條也補了 `aboutIds`、來源記 `cast`。
- **什麼時候送**：主角那份照舊（按「送進記憶宮殿」、完結時照「整場總結送不送」）；主角送的那一刻其他人一起送（`sendSummaryToUnsentGuests`：只送還沒有狀態的人，主角沒開宮殿也照送其他人）；完結選了「送整場總結」時一起送（`finishDateStoryWithSummary` 的 `guests`）。
- **每位的狀態**：記在總結上的 `palaceGuests`（`DatePalaceGuestState`：`at`／`memoryId`／`dup`／`queuedAt`，跟主角那幾格同一套判斷，`guestPalaceState`）。總結底下一行一位（`components/date/SummaryGuestsBlock.tsx`）：在宮殿裡／很像的 ›／宮殿裡找不到／排隊中／還沒送／沒開記憶宮殿／只在場一部分，不送整段；按「送給X、Y」送還沒送的與找不到的，很像的點進比對頁（`PalaceDupPage`）可以還是存進去或算它已經在。
- **沒存成的照人排**：正忙或沒送成的那一位排進待存記憶（`date-summary`，`dateSummary.guest: true`、charId 是那一位，鍵 `date:<故事>:<總結|final>:<角色>`），重試照那位重送（`attemptGuestDateSummary`）；已經存了或總結刪了就銷帳。
- 測試：`utils/meetingSummaryPalace.test.ts`（誰收得到、每位的狀態、好幾個人一起問的提示詞與讀回覆、走真庫的一次存兩位）、`utils/meetingPalace.catchUp.test.ts`（晚開的人補寫、補寫失敗下次再補、舊故事怎麼算）。埋點「总结送进记忆宫殿」多方式「其他人」，「见面多人记忆」多結果「补写」。

### 大家在哪：同一個地方／各在各的地方（2026-12-29）

Liora：「線下多人見面，例如他們要開線上會議，八個角色來自不同國家，又是指定時間的狀況下，以哪個為主？（例如選擇 Lily 進入，她在 LA，時間設定 12/12 晚上六點，其他角色在上海就是 12/13 10:00、在日本就是 12/13 11:00？）」→「好的」。

- **資料**：`DateStory.place`（`MeetingPlace`：`mode` 是 `'together'`／`'apart'`，同一個地方可以帶 `tz`）。沒有＝同一個地方、照主角那邊。只有 `isGroupMeeting` 才看，一對一一字不差。不從大綱文字猜。
- **照誰的時鐘**：一律問 `utils/meetingPlace.ts`。這場的鐘照哪個時區讀是 `meetingClockTz`（同一個地方設了時區照那邊，其餘照主角那邊；架空曆法不看時區）。每位角色照哪個時區是 `meetingActorTz`（各在各的照自己那邊）。存的時間設定（`customStart`、跳轉）照舊照主角那條線解讀，只有填寫和顯示換時區。
- **同一個地方設了時區**（例如大家一起飛去巴黎）：給模型看的「現在」、時間跳轉、AI 寫的 `[[時間|…]]`、時間頁的「現在是」（`TimeEditContext.fieldTz`／`TimeModeFields` 的 `fieldTz`）、見面畫面「時間跳到…」那條線（`DateSession` 的 `clockTz`）、拍照、評估、故事名、總結提示詞的時間都照那邊。歷史時間戳照那邊（`buildDateHistory` 的 `timeZone`）。主角的核心上下文帶 `tzOverride`。
- **各在各的地方（線上）**：共用的時間照主角那邊（記錄的時間戳、跳轉都是主角那邊的），提示詞多一段「大家在哪」（`meetingApartBlock`）。這段列每位在場的人和你這一方那邊現在幾點：角色照自己的時間感知三檔，你這一方照主角的那份；時間關著就只寫在哪。場景寫成線上見（`MEETING_APART_SCENE_LINES`）。開場任務是「正要連上線」。離席、入場在線上是下線、關鏡頭與回來。每輪那句是「故事裡現在各自那邊是：…」（`meetingApartTurnNote`）。內建、感知開場、自訂預設都接了。
- **記憶**：每位的召回與檔案裡的記憶日期照自己那邊（`meetingActorMemoryTime`）。完結時照場景整理（`extractMeetingToPalace`）的記錄照主角那邊，每個人的「今天、昨天」與記事的故事日照自己那邊（`meetingWriteClock` 各在各的時回 `timeOfFor`，`atFor(node)` 照 `node.charId` 挑那個人的鐘）。整理開頭多一句（`meetingApartPalaceNote`）說記錄是誰那邊的、每個人差幾小時。總結送其他人（`importDateStorySummaryForOwners`）、待存記憶也走同一把。同一個地方設了時區，大家都照那邊。
- **畫面**：見面設定「這場見面」多一列「大家在哪」（`DateMeetingSettings`：兩個選項，同一個地方可以選時區，各在各的列出每個人那邊現在幾點）。時間頁各在各的多一張「大家那邊現在幾點」（`components/date/MeetingLocalTimes.tsx`，給你看的一律寫到分鐘），同一個地方設了時區時說「時間照那邊」。
- 測試：`utils/meetingPlace.test.ts`、`utils/meetingMultiPayload.test.ts`「大家在哪」（沒設一字不差、各在各的會話與感知、巴黎、召回、自訂預設）、`utils/memoryStoryTimeZone.test.ts`「好幾個人的見面：大家在哪」（寫入照每個人那邊）、`utils/timeModeEdit.test.ts`「現在是照這場的地方填」。埋點「见面这场设定」多設定「大家在哪」。

每一批都要：

- **埋點**：事件名用簡體，屬性只用固定選項，寫進 `docs/analytics.md`。
- **Sore 知識**：更新 `utils/assistant/knowledge.ts`。
- **待辦**：更新 `plans/todo.md`。
- **AGENTS 地圖**：更新這一列。
- **驗證**：測試、tsc，再用瀏覽器實跑一次。

## 10. 不做的

- 不另外做「群組見面」資料表：見面就是 `DateStory`，多人只是名單比較長。
- 不做每個角色各送一次請求；一輪一次，按次收費。
- 雲端（主動消息 2.0）不接多人見面：見面本來就是開著畫面才跑。
- 劇情的「快速預設面板」（文風、人稱、張力…）不搬，這些交給通用預設。
