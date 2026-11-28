# 羈絆 · 讓 AI 補齊他們的過往（角色 × 角色）

> Liora 2026-11-28 提、同日定案（「好按照你建議」）。來源：很多配角在人設裡已經「交往十年」，但私聊是空的；羈絆裡紀念日要自己填、禮物不從購物中心或聊天出來就沒有也加不了。你是讀者，一筆一筆加太吃力。

## 1. 做什麼

角色之間的空間（`pair~A~B`）多一個「讓 AI 補齊他們的過往」：照兩張人設卡（含記憶）、關係設定（兩人怎麼看對方）、已經有的私聊、已經記下的東西，一次整理出他們一路走來的樣子，列成清單給你看。

整理出來的東西：

| 項目 | 寫到哪裡 | 備註 |
|---|---|---|
| 天數（相識／交往／結婚） | `bonds.days`（`metDate`、`extra` 的 together／married，`primary` 換成最新那個） | 結婚蓋過交往 |
| 路線與階段 | `applyRouteChange`（`kind: 'fix'`，註記「補齊過往」） | **只是一項建議**，跟現在一樣就不列；你勾了才改（AI 不能自己改路線） |
| 紀念日 | 行事曆 `calendar_events`（`kind: 'anniversary'`、每年、A 是 owner、B 是參與者、`source: 'ai'`、角色記得） | 首頁「下一個紀念日」跟著出來；一定要有完整日期 |
| 里程碑 | `bond_entries` 的 `milestone` 卡，帶日期 | 照路線篩（`milestoneKindsFor`），認不得的種類變自訂 |
| 片刻 | `moment` 卡，帶日期 | 上拾光時間線 |
| 禮物 | `gift` 卡（`dir` 照誰送、`givenAt` 照日期） | 進珍藏的禮物 |
| **共同的物品**（新） | `gift` 卡＋`gift.shared = true` | 兩人一起有的東西（一起養的貓、那把備用鑰匙），不算誰送誰，`dir` 不看；珍藏的禮物頁另外一區 |
| 信 | `letter` 卡（`origin: 'story'`，寄出即到） | 全文由寄信的那位用自己的主 API 另外寫（`askAs`＋`buildStoryLetterPrompt`）；沒寫出來就留空讓你補，空著不寫 |
| 願望／約定／默契 | `wish`（已發布）／`promise`（成立中、兩人都答應）／`habit`（兩人都認） | |
| 他們現在 | `bonds.pairOverview` | 讀者口吻一段 |

數量上限在 `BACKSTORY_LIMITS`（紀念日 6、里程碑 6、片刻 5、禮物 5、共同的物品 3、信 2、願望 4、約定 3、默契 4）。

## 2. 日期

AI 照「今天」（`space.todayKey`，跟著故事時鐘）往回推。只收 `YYYY-MM-DD` 或 `YYYY-MM`，未來的日子丟掉；年／月／點／斜線會先換成 `-`（`pastDate`）。紀念日要完整日期才收；其他項目沒日期也行（精度 unknown）。

## 3. 流程

1. 入口：
   - 「他們的故事」首頁：空間還空著（`looksEmpty`：實質的卡少於 3 張）又沒收下過，就在最上面放一張大卡「讓 AI 補齊他們的過往」。
   - 否則故事區下方一行小按鈕「補齊他們的過往」（顯示收下過幾次）。
2. 全螢幕頁 `components/bond/BondBackstoryPage.tsx`：說明 →「開始」→ 叫 AI（一次，system 放兩人的 `buildRoleSettingsContext`，最後加 `bondFinalLock`；`max_tokens` 6000、逾時 240 秒、用途「補齊過往」）→ 寄信的那位各自寫信 → 清單。
3. 清單照區塊分（`BACKSTORY_SECTIONS`：天數與關係／紀念日／里程碑與片刻／珍藏／約定／他們現在），**預設全勾**，每項的字和日期都能改，標出會寫到哪裡。按「全部收下（n 項）」才寫；「先不要」什麼都不寫。離開會中止請求。
4. 收下（`components/bond/backstoryRun.ts` 的 `applyBackstory`）：寫卡（來源一律 `{ type: 'backstory', runId }`）、寫行事曆、開空間（`ensureSpaceOpen`）、改天數／路線／他們現在，記一筆 `bonds.backstoryRuns`。BondApp 收下後重讀行事曆。
5. 撤回這一次（`retractBackstory`）：刪那次的卡和紀念日；天數、他們現在如果收下後沒再動過就還原成收下前的；**路線不回退**（要改去路線頁）。

純邏輯（提示詞、解析、候選清單、寫入計畫、撤回找卡）在 `utils/bond/backstory.ts`，測試 `utils/bond/bondBackstory.test.ts`。

## 4. 其他接上的地方

- 珍藏的禮物頁（`PairTreasurePage`）分「互送的」和「共同的物品」兩區；右上「記一件」可以自己記（誰送誰或共同的物品、日期），一件禮物頁也能改這兩樣。
- 提示詞（`pairLines`）：共同的物品寫成「你們共同的：…」。
- 卡片詳細頁的來源標籤多「補齊過往」。
- 埋點 `补齐过往`（動作：生成／收下／撤回；件數分桶）。

## 5. 還沒做

- 身份卡 × 角色的空間也來一套（你是當事人，問法要換成「你們之間」，而且很多事你自己記得、不該由 AI 編）：等角色之間這套用一陣子再說。
