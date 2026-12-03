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
| 純邏輯（切換、設定、正規化一個表情、歷史那一行、照抄剝除、最近用過） | `utils/chatReactions.ts`（零依賴，worker 也能用）＋測試 |
| 歷史那一行 | `utils/chatPrompts.ts` 的 `buildMessageHistory`：那則後面接 `[反應：<你的名字>對這則按了 ❤️]`（角色按的是 `[反應：你對這則按了 😂]`）；圖片訊息接在文字那段；最後一則帶時間間隔提示時放在提示前面。**沒有回應時一字不差** |
| 模型照抄那行 | `utils/sanitize.ts` 的 `stripLeakedSourceTags` 先過 `stripLeakedReactionNotes`（聊天、通知、氣泡顯示都會走到） |
| 長按選單 | `components/chat/MessageContextMenu.tsx`（取代原本的「消息操作」彈窗；`ChatModals` 組動作清單）。位置量 `#chat-msg-<id> [data-msg-press]`，量不到就置中；背景用透明框加大陰影壓暗，那則氣泡留亮 |
| 氣泡上的小膠囊 | `components/chat/MessageItem.tsx` 的 `reactionPill`，class `sully-chat-reaction`（裡面 `sully-chat-reaction-user`／`-char`），貼在氣泡外側下角、跟時間戳錯開；有回應時那列多 `pb-3`；memo 比較多比 `metadata.reactions` |
| 按下去 | `apps/Chat.tsx` 的 `applyUserReaction`：先改畫面、再 `DB.updateMessageMetadata`，然後 `markAmsgStateDirty`（雲端 fire_pack 帶最近對話原文） |
| 埋點 | 「给消息按表情」（来源、方式）、「收回消息表情」，見 `docs/analytics.md` 私聊那節 |

## 第 2 批（還沒做）：角色按你的訊息

- 標籤 `[[REACT|❤️]]`：按在你剛說的那則；要按更早的那則，沿用引用回覆認訊息的辦法（`[[REACT|❤️|那則開頭幾個字]]`）。
- 提示詞教 TA「偶爾」用：不是每則都按，按了也照樣可以回話，或只按不回。
- 本機在回覆後處理解析、剝掉標籤、用 `setReaction(…,'char',…)` 寫上去（同一個不收回）。
- 雲端即時對話、主動消息：worker 的 `SOREN_PASSTHROUGH_TAG_RE` 加上 `REACT`，收件落庫時在本機套用；要用戶更新一次 Worker（bundle 版本跟著跳）。
- 拉黑中的那條線不寫；小號那條線照樣可以。
