# 角色自定義時區

角色卡里可以給角色單獨設一個時區（角色編輯頁 →「角色自定義時區」開關 + 時區下拉）。開啟後，注入給這個角色的「當前時間 / 今天幾號 / 現在是白天還是深夜」都按 ta 所在地折算，而不是跟著用戶手機走。

典型場景是異國戀：用戶在中國，角色設定在紐約。用戶這邊晚上 9 點，角色那邊是同一天的早上 9 點，兩邊看到的鐘本就不該一樣。

沒開這個開關的角色，一切照舊跟隨設備時間。

## 兩把尺子，別混用

改動任何跟時間有關的代碼前，先分清這個時間代表誰：

| 代表誰 | 例子 | 該用什麼 |
|--------|------|---------|
| **角色那邊幾點** | 角色此刻在做什麼、ta 的作息、prompt 裡的「現在是」、角色寫下的時間戳 | 角色時區 |
| **用戶自己的時間** | 狀態欄時鐘、桌面日曆、消息氣泡上的收發時間、導出文件的時間 | 設備時間 |
| **跟時區無關** | 「距上次聊天多久」這類純時長差 | 絕對時間戳直接減 |

判斷不了的時候問一句：這個數字是給角色看的，還是給用戶看的？

## 基礎件

都在 `utils/` 下，別自己手搓時差：

| 函數 | 用途 |
|------|------|
| `timezone.ts` → `resolveCharTimeZone(char)` | 取角色生效的時區 id：旅行中是目的地的；所在世界是架空曆法就沒有時區；再來**角色自己開的自定義時區**；再來所在世界設的（預設值，成員沒自己設才跟它）；都沒有返回 `undefined`（= 跟隨設備）。順序 2026-12-01 倒過來，以前世界蓋過角色，見 `plans/location-weather.md` |
| `worldCalendar.ts` → `resolveCharCalendar(char)`、`formatCalendarText`、`calendarStamp` | 架空曆法：日期照世界的時間線寫；凡是給模型看的日期一律經這裡，別自己拼 |
| `timezone.ts` → `nowInTimeZone(tz, base?)` | 返回一個 Date，用**本地** getter（`getHours()` 等）讀出來正好是 `tz` 的牆上時間 |
| `timezone.ts` → `wallClockToTimestamp(text, tz)` | 上一條的逆運算：把「角色當地的牆上時間」文本還原成真實時刻 |
| `timezone.ts` → `tzAwarenessNote(tz)` | prompt 裡那段時差提示 |
| `scheduleTime.ts` → `getScheduleWallClock(char, base?)` | 角色牆上時間，`nowInTimeZone(resolveCharTimeZone(char))` 的快捷方式 |
| `scheduleTime.ts` → `getScheduleDateKey(char, base?)` | 角色所在地的日曆日 `YYYY-MM-DD` |
| `scheduleTime.ts` → `getCurrentScheduleSlotIndex(slots, char, base?)` | 按角色時間找當前時段 |
| `dailySchedule.ts` → `getDailyScheduleForChar(char, at?)` | 按角色的日曆日讀日程，帶舊 key 兼容 |
| `localDate.ts` → `getLocalDateKey(date)` | 日期 key。注意別用 `toISOString().slice(0,10)`，那是 UTC 日 |
| `hooks/useLocalDateKey.ts` → `useLocalDateKey(tz)` | 組件裡用的響應式日期 key，跨午夜自動刷新 |

### `nowInTimeZone` 返回值的坑

它返回的 Date，**絕對時間戳是被挪過的**——只有用本地 getter 讀字段才有意義。所以不要再把它的 `getTime()` 餵給另一個同樣會折算的函數，那樣時差會被減兩遍。要真實時刻就用 `Date.now()`。

## 日期 key 的寫讀一致性

日程存 IndexedDB 用的 key 是 `${charId}_${dateKey}`。**寫入和讀取必須算出同一個字符串**，否則會「寫進 A、讀 B」，每次打開都判定沒日程、反覆調 LLM 重新生成——燒 token 而且從界面上看不出來。

寫入側統一走 `getScheduleDateKey(char)`，讀取側統一走 `getDailyScheduleForChar(char)`。

`dailySchedule.ts` 裡還有一層舊 key 兼容（更早版本按 UTC 日、接入角色時區前按手機日）。遷移時會校驗 `generatedAt` 確實屬於角色當地的今天，並且把舊記錄**搬走**而不是複製——留副本的話，等角色當地日曆翻到那個日期，同一份日程會被當成兩天用。

## 「時間感知」三檔管什麼

角色卡的時間感知是三檔（`utils/timeAwareness.ts`，`plans/time-system.md` 第 2d 節），讀一律 `resolveTimeAwareness(char)`，別直接看 `timeAwarenessEnabled`：

| 檔 | 現在幾點 | 距上次多久 | 歷史時間戳 | 節假日 |
|---|---|---|---|---|
| 精確（默認） | 到分 | 給 | `[2026-11-16 23:41]` | 給 |
| 粗略 | 日期＋早中晚 | 只到「幾天」 | `[2026-11-16]` | 給 |
| 不知道 | 不給 | 不給 | 不標 | 不給 |

「不知道」連私聊歷史和群聊片段的時間戳都不標（2026-11-17 起；以前戳還在，模型自己一減照樣精確到分）。要讓某些訊息照標、或只是不算距離上次多久，用 `buildMessageHistory` 的 `showTimestamps`／`timestampDetail`／`skipTimeGapHint` 選項，別去翻角色的檔位（見面的故事時鐘就是這樣接的，`utils/dateStoryTime.ts` 的 `historyTimeOptions`）。雲端只收布林（`hasTimeAwareness`），粗略在雲端等於精確。

見面要不要帶時間不在角色卡上：見面設定的「時間來源」選「關閉」（`DateStoryTime.source = 'off'`）就是以前的「線下時間感知」關掉。

## 已接入的地方

聊天注入、見面（VN 模式 + 感知開場）、打電話、實時信息（時間/天氣/節日）、日程全鏈路（生成、卡片、桌面組件、小小窩、小屋、聊天裡的日程注入、音樂氛圍）、角色自由活動、定時消息解析。

記憶宮殿的日期（2026-12-28）：寫進去（行首時間、場景標頭、存前定日期）和想起來（召回日期、錨點、見面故事名）都照角色那邊的日子。設了時間的照時鐘換成角色時區的牆上時間（`dateStoryTime.ts` 的 `clockWall`／`clockWallMap`），照現實的照角色時區（`tzWallMap`），兩樣合起來是 `memoryWallMap(clock, tz)`、召回 `memoryTimeOf(clock, tz)`；跟設備同一個時區或沒設時回 undefined，記憶照舊用設備時間。換過的值是「本地 getter 讀出來是角色那邊」的那種，別再交給自己帶時區的格式化。群聊沒設群的時鐘時照舊用設備時間（群頭本來就是設備的時間）。

## 還沒接的

下面幾處目前仍按設備時間走。不影響日常使用，但角色開了自定義時區時會出現「同一份 prompt 裡兩個時間打架」。

### 主動消息（改之前先確認 amsg2 分支的狀態）

| 位置 | 現狀 |
|------|------|
| ~~`context/OSContext.tsx` 主動消息觸發段~~ | **已修（2026-12-17）**：隱藏提示的「現在是 X」改走 `utils/proactiveHintTime.ts`，沒設私聊時間時照 `resolveCharTimeZone(char)` 的鐘寫，設了就照私聊時鐘；算時間差的照舊是真實時刻（或故事時間線）。也照時間感知三檔，不知道就不寫 |

主動消息 2.0 那條鏈（`utils/activeMsgClient.ts` 的 `buildFirePack`）已經接好了：模板帶一個 `tzId`，worker 到點渲染的每個時間都以它為參照系（`utils/amsgFirePack.ts`）。凡是「打包這一刻」的狀態都不烤進模板，改由 `AMSG_SLOT_*` 槽位到點現算 —— 當前時間、日程當前時段、此刻在聽的歌、今日節日 / 天氣 / 熱搜都走這條路，見 `ChatPrompts.PromptBuildOptions` 上那張表。

**排程的時間照故事的鐘（2026-12-31）**：聊天設了自己的時間（自定義、靜止、跳轉）、跟著世界的自定義時間、或世界是架空曆法時，角色看到的「現在是」是故事的時間，排主動消息時寫的 `send_at` 也就照故事寫。換算只在一處：零依賴的 `AmsgScheduleClock`（`utils/amsgFirePack.ts`，`tzId`＋故事跟現實的差 `storyOffsetMs`＋`storyFrozen`＋架空的 `timeline`；年份寫法不算差），瀏覽器那頭 `utils/amsgScheduleClock.ts` 的 `charScheduleClock(char)`（讀 `makeChatClock`，所以世界的時間也算），worker 那頭 `fireScheduleClock(pack)`（照 `pack.clock`＋`firePackCalendar`）。`resolveSendAtMs`、示例、打回文案、任務清單、「你上次排的」都吃它；時間停著時照「從現在起過多久」排。交給排程接口的永遠是換好的現實時刻。**之後再跳時間會跟著挪**（2026-12-31 時間收尾）：照故事排的任務記 `storyAnchor`（排的那刻現實＋故事各是幾點、停著沒，`scheduleAnchorOf`；前台工具橋、面板、Worker 續排都記），OSContext 每 5 分鐘（聊天設定一變 4 秒後）照 `utils/amsgStoryShift.ts` 的 `planStoryShift` 比故事挪了多少（`storyDriftMs`，不到一分鐘不算、快到點的不碰），跑法 `utils/amsgStoryShiftRun.ts`：還沒到的照差挪（取消再排、換新的 uuid），每天／每週的照故事的鐘點落到下一次，跳過了那一刻的一次性任務收起來（`storySkipped`，雲端那條取消、清單留 48 小時，時間倒回來排得上就排回去），到點必發的馬上送，推到一年以後的也收起來；照現實排的任務不動。面板「首次發送時間」有故事的鐘時能選照故事填或照現實填（記錄帶 `timeBasis: 'story'`），照現實填的每天／每週照手機的時區推進（`scheduleCharacterTask` 的 `recurrenceTzId`）。沒有故事的鐘時每一行輸出一字不差（`utils/amsgScheduleStory.test.ts` 鎖著）。

其中今日節日按角色時區判「今天幾號」，並且跟著角色的「時間感知」開關走（關掉的角色到點也不會知道今天是聖誕節）——這個開關隨 `tool_pack` 上雲，見 `worker/amsg/src/realtimeWorld.ts`。熱搜的時段劃分則固定按 `Asia/Shanghai`：榜單本身就是國內的作息，worker 跑在 UTC 上，不指定的話「今日上午」會差好幾個時段。

### 一組角色共同排日程（feature request）

來自用戶反饋：設定成一家人的多個角色，日程是各排各的——同一時刻打開，一個在畫畫、一個在盤算偷東西、一個在發呆，誰也不知道誰在幹嘛。「一家人」只存在於人設文字裡，日程上看不出他們有關係。希望能在生成日程時把同組角色一起生成，至少讓晚飯這類時刻湊得到一塊。

做之前想清楚的地方：全部對齊容易變成幾個角色在同一時刻說同一件事的復讀，比各活各的更假。比較穩的形態是共享少量錨點（晚飯、集合、出勤），其餘時段仍各排各的。

順帶一提，日程卡上「NOW」標的是**當前這個時段從幾點開始**，不是當前幾點。同一時刻打開三個角色的卡，NOW 會分別停在 10:00 / 11:00 / 11:30，因為各人這段活動的起跑線不同。卡片頭部現在直接顯示當前時間，就是為了避免把 NOW 那行的數字當成鍾來讀。

### 界面上的「鍾」該跟誰

已經定的：主動消息設定裡的「下一次約 …」照手機的時間寫，角色那邊鐘面不同時括號補「（TA 那邊 …）」（2026-12-02，`utils/proactiveTiming.ts` 的 `proactiveDueLabel`）。間隔本身是真實經過的時間，跟時區無關。

這幾處是產品判斷，不是純 bug——先想清楚這塊表是掛在角色屋裡還是用戶桌上：

- 小小窩直播看板的電子鐘、錶盤天色（清晨/白天/黃昏/夜晚）
- 「查手機」裡角色手機主屏的大時鐘和日期
- 見面「感知」頁頂部的星期 + 時間
- 夢境「一天最多看 N 個」的配額按哪一天清零

小小窩判斷「角色睡沒睡」已經改成跟角色時區了。如果看板的鐘繼續跟設備走，會出現看板寫著「營業中 / ON AIR」、錶盤卻是月亮的觀感衝突，兩者一起定比較好。

### 測試還沒蓋到的

- 日程生成的**寫入側**：prompt 裡那句「今天是 X (星期 Y)」和落庫用的 `date` / `id`
- `nowInTimeZone` 本身沒有直接的單測

## 已知限制：設備夏令時空檔

`nowInTimeZone` 是先讀出目標時區的年月日時分，再用**設備時區**重新構造 Date。如果那個鐘點在設備時區當天恰好不存在（夏令時往前跳的那一小時），JS 的 Date 構造器會靜默往後推一小時。

觸發條件：用戶設備在有夏令時的地區，角色所在地此刻的鐘點正好落進設備當天被跳過的那一小時。後果是時段判定漂 1 小時，一年一次、持續一小時，且通常在角色那邊的凌晨。

根子是「用本地 Date 承載異地牆上時間」這個設計——那個鐘點在設備時區沒法表示，怎麼補償都只是挑一個近似值。目前按已知行為留著。

秋令時那個重複的小時不受影響，`getHours()` 讀出來仍是對的。
