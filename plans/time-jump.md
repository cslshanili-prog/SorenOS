# 時間跳轉（見面、私聊、劇情）

> Liora 2026-12-15：從時間跳轉開始，順便把「時間」從見面設定裡提到外層，放在右上角選單「見面設定」下面。
> 兩個決定：私聊要不要一起跳「看私聊是不是自定義」；AI 寫了標記就自動跳（底下一行能撤回，重新生成、刪掉那段也撤回）。

## 想解決什麼

故事裡寫「三小時後」「隔天早上」，時鐘不會跟著走：角色下一輪還說「現在是下午兩點」，寫進私聊的時間、多久沒聯絡、日程都對不上。以前只能去設定把時間改成自定義、自己算一個時刻填進去，而且一改設定就整條時間軸重來。

## 定案

- **跳轉是時鐘上的一個「段」，不是改設定**：`DateStoryTime.jumps`（`StoryTimeJump`：`at` 現實什麼時候跳的、`to` 跳到故事裡哪一刻、`from` 跳之前是幾點、`frozen` 跳完停著還是接著走、`by` 你或 AI、`messageId` 哪一段寫的）。時鐘照現實時間分段：第一次跳之前照原本的設定；跳了之後是 `to`（靜止）或 `to + 過了多久`（流動）。
  - 跳之前的訊息照舊是原本的時間，歷史不會被改寫。
  - 跳過之後又去改時間設定（`anchorAt` 晚於那次跳），從改的那刻起照新設定，之前的跳轉留著當歷史。
  - 真實時間也能跳：跳過之後這條線就是「故事時間」（`clockFromTime` 回 `custom`），不報現實的節日。
  - 帶著跳轉的時間不算「預設」（`isDefaultStoryTime`），存設定時不會被當成沒設刪掉。
  - 下一場見面接著上一場的時間時（`nextStoryTimeAfter`），跳轉和起算點一起拿掉。
- **見面跳哪一個時鐘**（`utils/timeJumpRun.ts` 的 `meetingJumpHost`）：
  - 這場見面自己設了時間 → 只跳這場。
  - 這場跟著私聊、私聊是自定義或靜止 → 跳私聊（見面跟著它，所以兩邊一起動）。
  - 這場跟著私聊、私聊是真實 → 只跳這場（在這場存一份帶跳轉的時間，私聊不動）。
  - 關閉 → 不能跳。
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
| 見面接線 | `apps/DateApp.tsx`（`landReplyJump`、重擲用 `meetingWithoutMessageJumps` 算時鐘、刪除撤回）、`components/date/DateSession.tsx`（選單、分隔線） |
| 劇情接線 | `components/date/story/StoryTheaterSession.tsx`（`turnClock`、剝標記、落地、刪除撤回） |
| 提示詞 | `utils/datePrompts.ts`（內建）、`utils/meetingPresetSession.ts`（自訂預設的 soren 段）、`utils/storyTheaterTime.ts` 的 `storyTimeNote` |
| 測試 | `utils/timeJump.test.ts`、`utils/timeJump.wiring.test.ts`、`utils/storyTheaterTime.wiring.test.ts` |

## 沒做的

- 私聊本身 AI 不會寫跳轉標記（私聊是即時訊息，時間跟著現實或設定走）；要跳就手動。
- 雲端不用改：跳轉存在時間設定裡，資料包本來就照 `clockFromTime` 算，Worker 不用更新。
- 劇情的閱讀畫面沒有「時間跳到…」分隔線（紀錄在「時間」頁看）。
