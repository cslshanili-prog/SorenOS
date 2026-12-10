# 私聊訊息的表情回應

> Liora 2026-12-03 提（附 IG／Messenger 那種長按跳表情列的截圖），照「先做你按、再做 TA 按」分兩批。

## 定案

- **一則訊息每一方最多一個表情**，存在訊息的 `metadata.reactions`：
  - `user`：你按在角色那則的 `{ emoji, at }`
  - `char`：角色按在你那則的 `{ emoji, at }`（第 2 批）
- 同一個再按一次＝收回，按別的＝換掉。點氣泡上**自己按的**那個也是收回。
- 第 1 批只有角色那則能按（你自己那則不出表情列）。
- 預設一排 ❤️😂😮😢😡👍🔥，＋ 開全螢幕挑選頁（自己輸入一個表情、最近用過、四組），最近用過存在這台裝置（localStorage `soren_reaction_recent_v1`，最多 12 個）。
- **按表情不觸發回覆**。角色下次組提示詞時才看得到。
- 範圍：一般私聊（含每條線、雲端即時對話與主動消息，因為它們吃同一份歷史）。群聊、角色私聊、見面／劇情不做。

## 程式在哪

| 東西 | 位置 |
|------|------|
| 純邏輯（切換、設定、正規化一個表情、歷史那一行、照抄剝除、最近用過） | `utils/chatReactions.ts`（worker 只用 `utils/reactTagParse.ts` 那條正則）＋測試 |
| 歷史那一行 | `utils/chatPrompts.ts` 的 `buildMessageHistory`：那則後面接 `[反應：<你的名字>對這則按了 ❤️]`（角色按的是 `[反應：你對這則按了 😂]`）；圖片訊息接在文字那段；最後一則帶時間間隔提示時放在提示前面。**沒有回應時一字不差** |
| 模型照抄那行 | `utils/sanitize.ts` 的 `stripLeakedSourceTags` 先過 `stripLeakedReactionNotes`（聊天、通知、氣泡顯示都會走到） |
| 長按選單 | `components/chat/MessageContextMenu.tsx`（取代原本的「消息操作」彈窗；`ChatModals` 組動作清單）。位置量 `#chat-msg-<id> [data-msg-press]`，量不到就置中；怎麼擺只在 `utils/messageMenuLayout.ts`：表情列貼氣泡上方、選單在下方，下面放不下改到表情列上面，兩邊都不夠就貼底、表情列讓到選單上面，比螢幕還高就裡面捲——**整份選單一定看得到**（2026-12-10：以前下面放不下時選單只頂到氣泡上緣，螢幕下半部的訊息後半段動作被推出螢幕，「轉換語音」看起來像不見了）；選單高度用 ResizeObserver 持續量。背景用透明框加大陰影壓暗，那則氣泡留亮。語音那格：還沒合成叫「轉換語音」，有了叫「重新生成語音」（跳過共享 TTS 快取 `fresh`），你發的語音條也有 |
| 氣泡上的小膠囊 | `components/chat/MessageItem.tsx` 的 `reactionPill`，class `sully-chat-reaction`（裡面 `sully-chat-reaction-user`／`-char`），貼在氣泡外側下角、跟時間戳錯開；有回應時那列多 `pb-3`；memo 比較多比 `metadata.reactions` |
| 按下去 | `apps/Chat.tsx` 的 `applyUserReaction`：先改畫面、再 `DB.updateMessageMetadata`，然後 `markAmsgStateDirty`（雲端 fire_pack 帶最近對話原文） |
| 埋點 | 「给消息按表情」（来源、方式）、「收回消息表情」，見 `docs/analytics.md` 私聊那節 |

## 第 2 批：角色按你的訊息（2026-12-03 做完）

- 標籤 `[[REACT|❤️]]` 按在你最近那則；`[[REACT|❤️|那則開頭幾個字]]` 按在更早、開頭或內容對得上的那則（雙語訊息兩邊都比，對不上就退回最近那則，跟引用回覆一樣的找法）。容錯：全形豎線、冒號、`ACTION:` 前綴、中文別名（反應／按表情）。
- 一輪最多 3 個，同一則留最後一個；用 `setReaction(…,'char',…)`，同一個不收回、別的換掉。只按你（role user）的訊息。拉黑中（`char.chatBlock`）不寫。
- 提示詞在私聊的 `quote` 段（引用功能底下）教一次：偶爾用、按了照樣回話、歷史裡的 `[反應：…]` 不要照抄。**不教「只按不回」**：雲端那條路整則沒有正文會整條不發（`agentic.ts` 的 side-effects-only），本機也會變成角色沒說話。
- 標籤的正則在零依賴的 `utils/reactTagParse.ts`（`REACT_TAG_RE`／`splitReactTags`，worker 也 import）；正規化表情、找那則、排計畫在 `utils/chatReactions.ts`（`extractReactTags`／`pickReactTarget`／`planCharReactions`）；寫進資料庫在 `utils/chatReactionRun.ts` 的 `applyCharReactions`。
- 三條路都接：前台回覆與雲端收件（`applyAssistantPostProcessing` 的 `consumeReactTags`，第一輪和二輪鉤子後都剝，只按一次、在落氣泡之前先按）、背景延遲回覆（OSContext，`extractBondInvite` 後面）。漏網的一律由 `sanitize.ts` 的 `stripReactTags` 在氣泡／橫幅／分段剝掉。
- 雲端：worker 的 `classifier.ts` 用 `REACT_TAG_RE` 原樣直通（`soren_tag`），bundle 版本 `2026-12-03`。沒更新的 Worker 會把標籤剝掉，只是按不上、不出錯。
- 埋點「角色给消息按表情」（对象：最近那则／指定那则）。
- 測試：`utils/chatReactions.test.ts`（解析、找那則）、`utils/applyAssistantPostProcessing.react.test.ts`（端到端、拉黑）、`worker/amsg/src/classifier.test.ts`（直通）。
