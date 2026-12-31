# 時間跳轉（見面、私聊、劇情）

> Liora 2026-12-15：從時間跳轉開始，順便把「時間」從見面設定裡提到外層，放在右上角選單「見面設定」下面。
> 兩個決定：私聊要不要一起跳「看私聊是不是自定義」；AI 寫了標記就自動跳（底下一行能撤回，重新生成、刪掉那段也撤回）。

## 想解決什麼

故事裡寫「三小時後」「隔天早上」，時鐘不會跟著走：角色下一輪還說「現在是下午兩點」，寫進私聊的時間、多久沒聯絡、日程都對不上。以前只能去設定把時間改成自定義、自己算一個時刻填進去，而且一改設定就整條時間軸重來。

## 定案

- **跳轉是時鐘上的一個「段」，不是改設定**：`DateStoryTime.jumps`（`StoryTimeJump`：`at` 現實什麼時候跳的、`to` 跳到故事裡哪一刻、`from` 跳之前是幾點、`frozen` 跳完停著還是接著走、`by` 你或 AI、`messageId` 哪一段寫的）。時鐘照現實時間分段：第一次跳之前照原本的設定；跳了之後是 `to`（靜止）或 `to + 過了多久`（流動）。
  - 跳之前的訊息照舊是原本的時間，歷史不會被改寫。
  - 跳過之後又去改時間設定：2026-12-27 起設定頁的改動也記成一段（`kind: 'setting'`／`'real'`，`utils/timeModeEdit.ts`），起點不動，從改的那刻起照新的，之前的跳轉與訊息照舊（見 `plans/time-system.md`「只有一個時間」）。以前是把 `anchorAt` 蓋成存的那刻（晚於那次跳就從那刻起照新設定），第一次跳之前的訊息會被新設定重算；舊資料裡的這種照舊讀。
  - 以前聊的也照故事時間往前推（2027-01-01，Liora：聊了一陣子才設自訂時間，那以前聊的還照現實那天記進記憶宮殿）：時間設定那格底下多一列勾選。勾了＝第一段（`StoryTimeJump.backfill`）也管比它早的時間：流動的照那段往前推（越早聊的越早），靜止的都算在 `to`。是旗標不是改起點，隨時能取消；只在第一段不是切回現實、而且它之前原本照現實（真實＋流動，或世界剛設時間時起點就是那刻現實的自定義）時給，已經開著的照樣給才關得掉。同一次打開設定勾了又改「現在是」，勾選跟著新的那段。分段只在 `utils/timeJump.ts` 的 `segmentedMap`，判斷與開關在 `utils/timeModeEdit.ts` 的 `backfillOption`／`setBackfill`，私聊、見面、群聊、角色私聊、世界的時間都是 `TimeModeFields` 同一列。記憶整理、核心上下文的日期、神經鏈接沒存故事日子的舊記錄都照時鐘算，所以跟著換；已經寫進宮殿的內文是模型寫的字，不會改。Worker 不算時鐘，不用更新。
  - 流動中那一行（2026-12-30，Liora：掛流動過了幾天，那格看起來像當初填的值）：「現在是」那格本來就照這一刻算、每 10 秒重算，底下再寫「流動中：從 X 起，已經走了多久」；X 是最後一段（設定頁改的、跳轉）開始時故事裡的時間，純邏輯 `utils/timeModeEdit.ts` 的 `flowSince`／`flowElapsedText`，只有自定義＋流動才有，下一場見面跟著私聊時照私聊那份（`TimeModeFields` 的 `liveValue`）。
  - 真實時間也能跳：跳過之後這條線就是「故事時間」（`clockFromTime` 回 `custom`），不報現實的節日。
  - 帶著跳轉的時間不算「預設」（`isDefaultStoryTime`），存設定時不會被當成沒設刪掉。
  - 下一場見面接著上一場的時間時（`nextStoryTimeAfter`），跳轉和起算點一起拿掉，**從那場結束的那一刻接著**（2026-12-23 Liora：以前帶回舊的 `customStart`，下一場倒回那場開始的時間）；私聊是故事時間線時下一場不帶，跟著私聊（完結時私聊已經接上）；演的那場不帶；直接見面沒開口就走收回去的那場照原樣還（`storyTimeDraftBack`）。
- **見面跳哪一個時鐘**（`utils/timeJumpRun.ts` 的 `meetingJumpHost`）：
  - 這場見面自己設了時間 → 跳這場；**私聊是自定義或靜止就跟著往前跳到同一刻**（2026-12-23 Liora：見面跟私聊是同一個故事，見面往前走私聊就該跟著；以前只跳這場，私聊停在原地）。私聊那筆記 `mirrorOf` 指回這場那筆、帶同一個 `messageId`；私聊已經比那一刻晚就不動（只往前不往回）；撤回、重擲、刪那段一起撤；演的那場不動私聊。見面的跳轉紀錄不另列私聊那筆，在見面那筆標「私聊一起跳」；私聊設定的紀錄標「在見面裡跳的」。
  - 見面結束（完結、存檔離開、快速離開）時這場比私聊晚 → 私聊加一筆 `catchUp` 接上這場的時間（`chatCatchUpToMeeting`，差不到一分鐘不接）；直接見面沒開口就走收回去時拿掉（`chatWithoutCatchUps`）。
  - 這場跟著私聊、私聊是自定義或靜止 → 跳私聊（見面跟著它，所以兩邊一起動）。
  - 這場跟著私聊、私聊是真實 → 只跳這場（在這場存一份帶跳轉的時間，私聊不動）。
  - 關閉 → 不能跳。
- **好幾個人的見面：其他人的私聊也跟著**（2026-12-23 Liora：「跟著跳」）。跟著的是這場見面裡每一條「看過這場」的線，主角這場掛的那條線除外（它照上面那套）：被找來的角色認識這場在場的哪張卡，就是 TA 跟那張卡的那條線（跟副本落的線同一套：設過在場的你照在場的卡，沒設照這場那張卡；不認識在場任何一張卡的人不跟）；主角別條線認識在場的卡也算。一對一沒設在場的你沒有、演的那場沒有。名單在 `utils/timeJumpRun.ts` 的 `meetingFollowerLines`（交給 `applyMeetingJump`／`undoMeetingJump`／`undoMeetingJumpsForMessages`／`applyAiMeetingJump` 的 `followers`，寫回一律 `updateLine`）。
  - 那條線的私聊是故事時間（自定義、靜止或跳過）才跟、照現實的不動；跟到同一刻、只往前（已經比較晚就不動），跟主角那條同一個規矩。每條記一筆 `mirrorOf` 指回見面那筆、帶同一個 `messageId`／`storyId`。
  - 撤回、重擲、刪那段一起撤（照 `mirrorOf`；照訊息撤回時照 `storyId`＋`messageId`）；合併見面時那幾筆的 `storyId` 跟著改指；刪見面照訊息撤回。
  - 見面結束時（完結、存檔離開、快速離開）這場比那條線晚就接上（`catchUpMeetingFollowers`，記 `catchUp`、差不到一分鐘不接），只有這場在故事時間線上才接（這場自己設了時間，或跟著的主角私聊是故事時間）；直接見面沒開口就走收回去時拿掉（`dropFollowerCatchUps`）。
  - 「時間」頁那筆標「X、Y 的私聊也跟著跳」，範圍那段先寫出誰的私聊會一起動；跳了的提示也帶名字。
  - 見面的「時間」頁以前用一般的 `updateCharacter` 寫，非主線的見面會把時間寫到主線；改成照線寫（`updateLine`）。
- **私聊**：聊天設定 → 時間底下多一顆「時間跳轉」，跳了立刻存（不用等「完成」）。
- **劇情**：時間存在 `StoryTheaterEntry.time`，起算點沒存就是建立的時候（補上 `anchorAt` 才不會被當成剛改過設定）。時間關著不能跳。劇情不動私聊。
- **AI 自己跳**：提示詞多一段 `TIME_JUMP_RULE`（只在時間開著時帶）：這段讓時間往前跳了，就在最後單獨一行寫 `[[時間|YYYY-MM-DD HH:mm]]`／`[[時間|+3小時]]`／`[[時間|隔天 08:00]]`。
  - 解析只在 `utils/timeJump.ts`：也認 `时间`、`TIME`，分隔可以是 `|`、`｜`、`:`、`：`；寫法有絕對時刻、`+1天2小時`、`+1小時半`、`3 小時後`、`隔天早上`、`明天晚上7點`。
  - AI 只能往前跳、最多 3 年；一段寫好幾個照順序疊。
  - 標記一律剝掉（不進正文、不進歷史）。時間開著才真的跳。
  - 跳的起點是「這一輪生成時故事裡的現在」。重新生成時先拿掉被換掉那段帶來的跳轉再算，所以重擲不會疊兩次。
  - 那段的 `metadata.timeJump` 記一筆；刪掉那段、重新生成那段，那段帶來的跳轉一起撤回。

## 介面

- 見面：右上選單「見面設定」下面多一個「時間」（全螢幕 `components/date/DateTimePage.tsx`）：上面是「時間跳轉」（`components/common/TimeJumpPanel.tsx`：故事裡現在幾點、快速鍵 +30 分鐘／+1 小時／+3 小時／隔天早上／+1 天／+1 週、自訂「過了多久」或「跳到某一刻」、跳轉紀錄能撤回），下面是原本的時間設定（從見面設定搬過來；見面設定裡留一列寫著現在的狀態，點了開同一頁）。
- 見面的對話裡，跳轉的位置有一行「時間跳到 …」（AI 跳的接在那段後面，你手動跳的接在那時最後一則後面），點了開「時間」頁。
- 私聊：聊天設定 → 時間 →「時間跳轉」全螢幕頁。
- 劇情：頂端的時鐘鈕開「時間」頁（`components/date/story/StoryTimePage.tsx`），跳轉＋紀錄撤回，最下面連去劇情設定改時間。

## 代碼在哪

| 做什麼 | 在哪 |
|---|---|
| 型別 | `types.ts` 的 `StoryTimeJump`、`DateStoryTime.jumps` |
| 純邏輯（分段、加／撤、算目標、解析、標記、提示詞那段） | `utils/timeJump.ts` |
| 時鐘 | `utils/dateStoryTime.ts` 的 `clockFromTime`（私聊、見面、劇情、羈絆、雲端資料包、故事時間線都經它，跳轉自動跟著走） |
| 見面存哪、撤回、AI 落地、劇情的版本 | `utils/timeJumpRun.ts` |
| 見面接線 | `apps/DateApp.tsx`（`landReplyJump`、重擲用 `meetingWithoutMessageJumps` 算時鐘、刪除撤回、結束時 `chatCatchUpPatch` 接上私聊）、`components/date/DateSession.tsx`（選單、分隔線；卸載時的存檔讀出原角色卡只補 `savedDateState`，不把手上那份舊的整張蓋回去，私聊剛接上的時間才不會被蓋掉） |
| 劇情接線 | `components/date/story/StoryTheaterSession.tsx`（`turnClock`、剝標記、落地、刪除撤回） |
| 提示詞 | `utils/datePrompts.ts`（內建）、`utils/meetingPresetSession.ts`（自訂預設的 soren 段）、`utils/storyTheaterTime.ts` 的 `storyTimeNote` |
| 測試 | `utils/timeJump.test.ts`、`utils/timeJump.wiring.test.ts`、`utils/storyTheaterTime.wiring.test.ts`、`utils/timeJumpRun.chatFollow.test.ts`（私聊跟著跳、接上） |

## 時間跳過之後的情緒

上次寫情緒總結之後故事時間往前跳過半小時以上（`utils/emotionDecay.ts` 的 `emotionTimeSkipped`：時間停著時現實經過的不算），下一次情緒評估帶一句「時間跳過了……這次一定要 changed: true」，寫出上次與現在的故事時刻（`emotionSkipNote`）。私聊、見面一對一（`buildEmotionEvalPrompt`）和好幾個人那份（`planMeetingEval` 的 `skipNote`）都帶；沒跳過一字不差。2026-12-23 Liora：見面跳到隔天早上，情緒總結還寫著前一晚 23:38——評估每輪都回「沒有變化」，總結就一直沒改。

## 沒做的

- 私聊本身 AI 不會寫跳轉標記（私聊是即時訊息，時間跟著現實或設定走）；要跳就手動。
- 雲端不用改：跳轉存在時間設定裡，資料包本來就照 `clockFromTime` 算，Worker 不用更新。
- 劇情的閱讀畫面沒有「時間跳到…」分隔線（紀錄在「時間」頁看）。
