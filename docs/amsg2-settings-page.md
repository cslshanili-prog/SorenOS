# 主動消息 2.0 · 系統設置頁（三分頁＋引導＋能力表）

2026-12-02 照上游 SullyOS 的改版（8804b3f2b 能力表、9ef76b68b 引導步驟、4255d0f7e 暫停狀態）做的第 2a 批。
總開關（保留設定、關了本機和雲端都停）是第 2b 批，見 `plans/todo.md`。

## 畫面

`components/settings/ActiveMsgGlobalSettingsModal.tsx`（名字沒改，但已經是全螢幕頁，不是 Modal）。

- **沒連上 Worker**（`initializedAt` 沒有）：打開先走引導，一步一屏——裝後端 → 開通知 → 即時對話 → 給角色開。
  第一步連上了自己跳到第二步；右上「看全部設定」跳過引導。
- **連上了**：三個分頁。
  - 功能總覽：「後台任務」開關（就是原本的暫停／恢復後台任務）、即時對話、能力勾叉表、現在排著的任務、角色清單。
  - 通知與設備：開通知、這台設備的推送訂閱（`PushSubscriptionPanel`）、推送憑據入口。
  - 後台管理：體檢、Worker 地址與連接、更新 Worker／補鑰匙、部署、風險說明、高級信息。
- 角色清單（`AmsgCharacterList.tsx`）一條線一列，點了開跟聊天「＋」裡同一個 `ActiveMsg2SettingsModal`（`updateLine` 寫回那條線）。

原本的各塊 JSX 沒改內容，抽成 `diagnosticsBlock`／`connectionBlock`／`pushBlock`… 再分到分頁和引導步驟裡，
所以同一塊在引導和分頁裡長得一樣。

## 能力表

判定是純函式 `utils/amsgCapabilities.ts`（測試 `amsgCapabilities.test.ts`），畫面 `AmsgCapabilityTable.tsx`。

| 行 | 數的是 | 靠推送 | 靠後台任務 |
|----|--------|--------|------------|
| 後台連接 | 體檢＋版本探測 | | |
| 這台設備的通知 | 本機有沒有推送訂閱 | | |
| 定時主動消息 | 開了 2.0 的線 | ✓ | ✓ |
| 私聊雲端生成（即時對話） | 即時對話開關 | ✓ | |
| 日程自動生成（雲端） | `scheduleAuto.cloud` 的角色＋Worker 認不認得 `schedule-generate` | | ✓ |
| 羈絆主動產出（雲端） | 交給雲端的空間（`bondOutputCloudSpaceCount`）＋Worker 認不認得 `bond-output` | | ✓ |
| 後台調用 MCP 工具 | `collectMcpFireServers()` | | |

「沒開」先於「壞了」：沒人開的那行不因 Worker 連不上標紅。紅叉的行點了照原因去（後台任務開關、通知分頁、後台管理），
灰圈的行點了就地寫去哪開（`CAPABILITY_ELSEWHERE`）。第 3 批（人格模擬、夢境上雲）加進來時在這張表多兩行。

## 後台任務暫停

暫停＝Worker 摘掉自己的 cron trigger。暫停期間到點的不發；恢復後 amsg-server 只補發晚到一小時以內的
（`STALE_AFTER_MS`），更早的作廢、重複任務快進到下一次（會寫 `last_skip`，聊天面板照實說）。
以前的文案寫「攢著、恢復後一起補發」是錯的，這次一起改了。

設置頁讀到 cron 狀態時記一筆 `utils/amsgCronPause.ts`（localStorage），聊天「＋」→ 主動消息 2.0 的消息排期先照這筆
顯示「後台任務暫停中」與「後台已暫停」的標籤，再自己問一次 Worker 校正。只是提示，不擋任何發送。
