# 劇情 · 虛構劇場的「一起演過的戲」

> **劇情已退場（2026-12-26，見面合併第 6 批，[`meeting-merge.md`](./meeting-merge.md) 第 8 節）**：舊劇情開機時搬成一場見面，劇情的畫面與 `components/date/story/` 都拿掉了。下面是當時的設計，留著查舊資料怎麼來的；文中提到的劇情畫面檔案多半已經不在，還在用的模組看 AGENTS.md 那一列。

> 2026-12-12，Liora：「記成『一起演過的一齣戲』吧！按你的建議」。起因是虛構劇場演完、帶去陪伴之後，其他配角完全不記得演過什麼，私聊也不記得；而且就算要寫，也要及時。

## 0. 原本的樣子

- **真實時間陪伴**：每一段都鏡像進每位演員的私聊（`source: 'story_theater_memory'`，聊天畫面看不到），私聊提示詞**立刻**讀得到（`[劇情：標題]`），記憶宮殿之後照水位整理。這條不動。
- **虛構劇場**（預設）：什麼都不寫給角色，劇情只有自己的事件盒或向量分區。帶去陪伴只把前情帶進那一場陪伴，其他演員私下完全不知道演過。

## 1. 定案

虛構劇場的戲**不能**變成角色的真實經歷，但角色應該記得「我們一起演了一齣戲」。

- 每位演員用自己的口吻、第一人稱寫一則**演後筆記**：這齣戲演什麼、自己演誰、你演誰、這次的重點情節和印象最深的一兩幕、演完的感受；戲裡的身份、關係、情節都寫成「戲裡的…」。150～400 字。
- 筆記是一則隱藏的 assistant 訊息，落在演員的私聊（照線：認識在場的哪張身份卡就落那條線，都不認識落主線，跟鏡像同一套 `storyMirrorTargets`，只從主看那份抽記憶）。metadata：`source: 'story_theater_memory'`、`theaterId`、`theaterTitle`、`theaterPlayRecap: true`、`theaterRecapThrough`（寫到劇情中央哪一則）。
- 寫到哪不另存進度，記在筆記上；下一則只讀「上一則之後、他在場的段落」，附上一則筆記接著寫。原文超過 3 萬字留最新的，更早的用事件盒摘要。
- 私聊提示詞把它標成 `[一起演過的戲：標題｜這是你演完記下的筆記，戲裡的事都是演的]`；記憶提取、神經鏈接歸檔標成「〔一起演過的戲《標題》：…戲裡的情節、身份、關係都是演的，不是真的發生過〕」，並接上人稱邊界（`buildStoryMirrorBoundaryInstruction` 多一條：只能記成一起演了一齣戲）。
- 刪劇情時跟鏡像一起刪（`storyTheaterDeletion` 照 `source`＋`theaterId`）。劇情自己的回覆不讀這齣戲的筆記（`storyTheaterReply` 本來就濾掉同一齣的 `story_theater_memory`）。

## 2. 什麼時候寫（及時）

- **手動**：劇情頁頂端的大腦圖示 → 全螢幕「寫進角色記憶」：每位演員寫過幾則、還有幾段沒記、看最近一則，勾了按「寫進 N 位的記憶」。
- **自動**（`StoryTheaterEntry.playMemoryAuto`，沒設＝開，頁面上能關）：
  - 離開劇情頁、帶去陪伴時，補上還沒寫的（有 1 段就寫）；
  - 演的過程中，某位累積 `PLAY_RECAP_AUTO_EVERY`（12）段沒寫，就先補一則。
- 模組層級的背景工作（`components/date/story/playMemoryRun.ts`），離開頁面也會寫完；同一齣戲同時只跑一份。用記憶副 API（網址和模型填好了才算），沒設才用主 API（2026-12-23 Liora，`utils/dateSummary.ts` 的 `memoryLightOr`）。

## 3. 檔案

- 純邏輯：`utils/storyPlayMemory.ts`（寫到哪、還沒寫的段落、提示詞、清理），測試 `utils/storyPlayMemory.test.ts`
- 跑法：`components/date/story/playMemoryRun.ts`（`writePlayMemory`、`loadPlayMemoryState`、`subscribePlayMemory`）
- 頁面：`components/date/story/StoryPlayMemoryPage.tsx`；接線在 `StoryTheaterSession.tsx`（`autoPlayMemory`、`leave`）
- 標法：`utils/messageFormat.ts` 的 `storyMirrorLabel`／`buildStoryMirrorBoundaryInstruction`；`utils/chatPrompts.ts` 的歷史來源標籤

## 4. 同一天一起修的：人稱錯置

劇情鏡像進記憶時，正文以前標成角色本人說的、你寫的「我」沒標是誰，配角最常把別人做的事記成「我」。見 `plans/story-multi-persona.md` 4.2 的「人稱」一條。
