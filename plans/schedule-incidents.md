# 行事曆：一週一次生成、預覽再套用、突發事件

> 狀態：**兩批都做完**（2026-12-02）。
> 來源：Liora 2026-12-02（附另一個 App 的截圖：生成結果預覽、突發事件設定）。

## 0. Liora 要的

1. AI 生成日程後，先給你預覽、編輯調整，再套用。
2. 生成時加「突發事件」，照角色人設安排。
3. 「生成這週」以前一週打 8 次 API（1 次大綱＋7 天各 1 次），太多了；能一次完成最好，至少降到兩次。

定案（AskUserQuestion，2026-12-02）：
- 突發事件呈現：**三種可選**（重大的跳全螢幕卡＋小劇場／最多橫幅／只進行事曆），預設最多橫幅。
- 角色**不主動私訊**說這件事：聊天時角色知道（提示詞帶今天已經發生的），不另外打 API。
- 預覽範圍：**手動生成都預覽**（生成今天、重新生成今天、生成這週、這週全部重生）；自動生成、雲端、「所有角色今天還沒排的都生成」照舊直接存（那時沒人在看）。

## 1. 一週一次生成

- `utils/schedulePromptCore.ts` 把生活系／意識系／身份卡的要求本體抽成 `lifestyleBody`／`mindfulBody`／`PERSONA_BODY`（單日提示詞拼回來一字不差，重構時比對過），多天一次排用同一份要求：`buildCharMultiDaySchedulePrompt`／`buildPersonaMultiDaySchedulePrompt`。
- 多天提示詞：每天都一樣的段（行程提示詞、待辦、突發事件）放一次；每天自己的段（出行、約好的事）標日期「### 12/3 這天的事」；已經有、這次不排的日子濃縮成一行放「前後已經排好的日子」讓這次排的接得上；第一次順便列「這週想做的事」（頂層 `todos`）。JSON 是 `{ days: [{ date, slots, flowNarrative, incidents }], todos, doneTodos }`。
- `generateWeekDraft`（`utils/scheduleGenerator.ts`）：一次請求排完所有要排的日子（輸出上限 `SCHEDULE_WEEK_MAX_TOKENS` = 16000）；沒排出來的（截斷、漏幾天、這家 API 不收那麼大的輸出）切成一批最多 4 天補（`chunkDays`，上限 10000），補的那次帶著前面排好的日子。**平常 1 次、最壞 3 次**；還是沒排出的那天在預覽頁標「沒排出」，可以「重寫這天」或自己加。
- 解析：`parseMultiDayResult`（日期寫錯就補給沒被點名的日子）、`parseScheduleDay`（單日、多日、雲端結果都用它）在 `utils/scheduleGenParts.ts`。
- 舊的「一週大綱」（`buildWeekOutlinePrompt`／`parseWeekOutline`）不再被生成用到，留著是測試還在鎖。
- 測試：`utils/scheduleWeekDraft.test.ts`（mock fetch：1 次排齊、4＋補 3＝2 次、整個壞掉 4＋3 再補＝3 次）。

## 2. 預覽再套用

- 生成拆成兩段：**草稿**（`generateScheduleDayDraft`／`generateWeekDraft`，不落庫）和**套用**（`applyScheduleDraft`：存每天的日程、看板圖沿用、做完的待辦勾掉標 AI 勾的、這週想做的事落成 AI 待辦、發 `TODO_CHANGED_EVENT`）。
- `generateScheduleFor`／`generateWeekFor`（自動生成、一鍵全部）＝草稿＋直接套用，行為跟以前一樣。
- 預覽頁 `components/calendar/SchedulePreviewPage.tsx`（全螢幕，蓋在生成頁上）：
  - 上面一排日子（日期、時段數、有突發事件標 ⚡、沒排出的標紅）。
  - 每段時段都能改：emoji、開始時間、活動、地點、跟誰、備註；連著待辦的可以「不連了」；刪、加一段。
  - 突發事件：改時間、emoji、標題、重大／小插曲、旁白、小劇場；刪、加一件。
  - 意識流獨白（角色才有）收在一個可展開的格子裡。
  - 一週還有「這週想做的事」「做完的待辦」兩張清單，取消勾的不寫。
  - 右上「重試」整份重來（先問，會丟掉修改）；每天「重寫這天」只重排那天（單日請求）。
  - 套用時沒填活動的時段、沒填標題或旁白的突發事件丟掉；改過「跟誰」的時段在套用時照名字重新對回角色 id。
- 生成頁的進度列寫的是「一次排好這週（7/7 天）」「補排 12-06、12-07（2/2 天）」；取消就寫「沒套用，這次排的丟掉了」。

## 3. 突發事件

### 資料
- `DailySchedule.incidents?: ScheduleIncident[]`：`{ id, time, title, emoji?, narration, scene?, level: 'minor'|'major', shownAt? }`（`shownAt` 給第 2 批記「呈現過了」）。
- 全局設定 `UserProfile.scheduleIncidents`：`{ enabled, style, customStyle?, display, frequency }`，沒設＝沒開。跟著用戶資料備份。
- 角色自己的 `CharacterProfile.scheduleIncident`：`{ off?, style?, customStyle? }`（不參與、單獨的文風；沒設＝參與、跟隨全局）。
- 只有角色有；身份卡（你的日程）不排。

### 生成（不多花 API）
- 純邏輯、零依賴：`utils/scheduleIncident.ts`。`resolveIncidentPlan(全局, 角色)` 決定這次排不排、用什麼文風；沒開時提示詞一字不差。
- 文風四種：細膩日常／戲劇衝突／輕鬆幽默／自定義（角色可以單獨換）。
- 頻率三檔：很少（一天一成多，一週約一件）／偶爾（三四成，一週兩三件）／常常（多半一件，一週四到六件）；一天最多兩件。
- 規則：照人設、職業、住處、人際來想；**事件之後的時段要真的被影響**；不拿聊天對象當起因；重大的少；不寫生病住院、死亡、犯罪受害這類改變人生的事（除非人設本來就在那種處境）。每件寫 time、title、emoji、level、narration（一兩句）、scene（小劇場 120～250 字、第三人稱）。
- 單日：`buildIncidentDayBlock` 接在 extra 後面、JSON 頂層多一欄 `incidents`；多日：`buildIncidentWeekBlock`，寫在每天的物件裡。
- 雲端（主動消息 2.0 的每日自動生成）：standing job 每天的 `extra` 帶同一段（`utils/scheduleAutoCloud.ts`），worker 的提示詞跟本機同一份；結果落地 `applyScheduleGenerateResult` 用 `parseScheduleDay` 解析 incidents。改了突發事件設定（全局或角色），行事曆會刷新排著雲端的角色的 standing job（打字時停手 1.5 秒再刷）。

### 角色知道什麼
- 日程注入（`utils/scheduleInjection.ts`，本機聊天和 worker 到點共用）在「當前時段」後面接 `renderIncidentsForPrompt`：**只帶已經發生的**（照角色那邊的鐘），寫成「今天到現在發生的意外（真的發生在你身上的事，會影響你現在的狀態和心情；話題到了可以自然提起，不用句句繞著它）」。沒有時一字不差。
- fire_pack 的日程帶 incidents（不帶小劇場長文）。
- 不主動私訊（定案）。

### 畫面（第 1 批）
- 生成頁多一張「⚡ 突發事件」卡（只有角色）：總開關、多常發生、事件文風（自定義可以寫一段）、呈現方式、這位角色參與、這位角色單獨的文風。
- 行事曆「TA 的」時間軸：突發事件照時間插在時段之間（琥珀色卡，大事玫瑰色），有小劇場可以展開；**還沒發生的先收著**（「⚡ 這個時候會有一件意外（還沒發生）」，點「偷看」才打開），保留驚喜。
- 角色名片「今天」分頁：發生過的列出來，沒到點的只說「今天稍後還有 N 件」。

## 4. 第 2 批：時間到了跳出來（做完）

### 判斷（純邏輯 `utils/incidentAlert.ts`）
- 一件事「到了」＝照角色那邊的鐘（`resolveCharTimeZone`，旅行也算），那天的 `time` 過了、還沒有 `shownAt`、不早於 36 小時前（`LOOKBACK_MS`，再早就不補）。
- `planIncidentAlerts`：沒開或「只進行事曆」→ 不跳；有任何一件超過 10 分鐘（`FRESH_MS`，＝App 關著時錯過的）→ 這次全部收成一張「你不在的時候」；都是剛到的 → 一件一件跳，「重大事件全螢幕」的大事跳全螢幕卡，其他都是橫幅。
- `markPastIncidentsSeen`：預覽頁套用時（`applyScheduleDraft` 帶 `seenAt`），時間已經過了的事件記成呈現過——你在預覽頁看過了，不然一套用就跳彙整。自動生成、雲端不帶，錯過的照樣補一張彙整。

### 掃描（`components/calendar/incidentAlertRun.ts`）
- 看哪些角色：在戲上、不是小號、開著日程、這位角色沒說不參與。每人讀角色那邊的今天和昨天兩份（`getDailySchedulesInRange`）。
- 決定好怎麼跳就先寫 `shownAt`（重讀一次那天的日程、只改那幾件），再交給畫面；寫庫失敗也記在記憶體裡，不會每分鐘重跳。

### 畫面（`components/calendar/IncidentAlertLayer.tsx`，掛在 PhoneShell，鎖屏不掛）
- 開著時每分鐘看一次，開機 8 秒、切回前台也看；分頁在背景、備份中不看。
- 橫幅：頂端一條（頭像＋⚡、名字、時間、emoji 標題、大事標籤、旁白兩行），9 秒自己收、× 收起，點了開詳細頁。一次一則，排隊。
- 全螢幕卡：大事到點直接開詳細頁，帶進場動畫和光暈（「剛剛發生」）；正在通話或見面時降成橫幅，不打斷。
- 「你不在的時候」：置中卡（不用半窗），照角色分組列出，點一件看詳細、回來還在，「知道了」收起。
- 詳細頁（全螢幕）：頭像、時間（跟你不同時區時兩邊都寫、昨天的標昨天）、emoji、標題、旁白、小劇場全文；底下「看 TA 的這天」（行事曆停在那天、打開那件並捲過去，`calendarLaunch` 帶 `charId`／`dateKey`／`incidentId`，行事曆本來就開著時發 `CALENDAR_LAUNCH_EVENT` 重讀）、「跟 TA 聊聊」（`active-msg-open`，跟聊天橫幅同一條路）。
- class 鉤子：`sully-incident-banner`、`sully-incident-summary`、`sully-incident-detail`。

### 沒做的
- App 完全關著時的系統推播：雲端主動消息那邊沒有「事件到點」的觸發，回來的彙整代替；角色本來就不主動私訊（定案）。
- 雲端主動消息到點的那則，worker 的日程注入照樣只帶已經發生的（第 1 批就是這樣）。
