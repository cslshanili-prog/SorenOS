# 主動消息 2.0 · 系統設置頁（三分頁＋引導＋能力表）

2026-12-02 照上游 SullyOS 的改版（8804b3f2b 能力表、9ef76b68b 引導步驟、4255d0f7e 暫停狀態）做的第 2a 批。
總開關（保留設定、關了本機和雲端都停）是第 2b 批；人格模擬、夢境交給雲端生成是第 3 批（見文末）。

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
| 雲端生成（人格模擬／夢境） | `cloudGen` 開著的功能＋Worker 認不認得 `cloud-gen` | 只有「寫好時通知我」靠 | |
| 日程自動生成（雲端） | `scheduleAuto.cloud` 的角色＋Worker 認不認得 `schedule-generate` | | ✓ |
| 羈絆主動產出（雲端） | 交給雲端的空間（`bondOutputCloudSpaceCount`）＋Worker 認不認得 `bond-output` | | ✓ |
| 新的朋友（雲端） | `newFriendsCloud.enabled`＋Worker 認不認得 `alt-decide`、`stranger-adds` | 只有「來的時候彈通知」靠（通知沒開標紅） | ✓ |
| 後台調用 MCP 工具 | `collectMcpFireServers()` | | |

「沒開」先於「壞了」：沒人開的那行不因 Worker 連不上標紅。紅叉的行點了照原因去（後台任務開關、通知分頁、後台管理），
灰圈的行點了就地寫去哪開（`CAPABILITY_ELSEWHERE`）。雲端生成那行點了捲到「雲端生成」卡，新的朋友那行捲到「新的朋友」卡。

## 後台任務暫停

暫停＝Worker 摘掉自己的 cron trigger。暫停期間到點的不發；恢復後 amsg-server 只補發晚到一小時以內的
（`STALE_AFTER_MS`），更早的作廢、重複任務快進到下一次（會寫 `last_skip`，聊天面板照實說）。
以前的文案寫「攢著、恢復後一起補發」是錯的，這次一起改了。

設置頁讀到 cron 狀態時記一筆 `utils/amsgCronPause.ts`（localStorage），聊天「＋」→ 主動消息 2.0 的消息排期先照這筆
顯示「後台任務暫停中」與「後台已暫停」的標籤，再自己問一次 Worker 校正。只是提示，不擋任何發送。

## 總開關（第 2b 批）

照上游 476db8cdb／4255d0f7e。`ActiveMsg2GlobalConfig.enabled`：沒存過＝開著，只有明確的 `false` 才算關。
判定在零依賴的 `utils/amsgGlobalGate.ts`，開關動作在 `utils/amsgGlobalSwitch.ts`，畫面 `components/settings/AmsgMasterSwitch.tsx`
（系統設置「主動消息與推送」卡片裡一個、功能總覽最上面一個；關之前確認一次）。

**關掉＝暫停，不是斷開**：Worker 地址、密鑰、各角色的 2.0 都留著。

- 本機先停（先存 `enabled: false`）：請求層 `ensureWorkerReady` 一律丟 `AMSG_GLOBAL_DISABLED`（失敗類型「總開關暫停」），
  只有開關自己問／改定時觸發時放行（`allowWhilePaused`）。
- `isAmsg2GlobalReady` 回 false：角色不排、日程與羈絆的雲端排程退回本機（`scheduleAutoRun` 照同步讀的
  `isAmsgMasterPausedSync` 把雲端那條當沒有、本機排明天的；`syncBondOutputCloud` 整個不動，排著的不取消）。
- 即時對話這一輪回本機生成（`resolveInstantChatReadiness` 的 `master-paused`，靜默，不出提示條）。
- 狀態同步（角色快照、工具憑據、API 憑據）不傳也**不清底帳**，打開後一起補送；在場心跳、即時對話點名、補收都停。
- 刪角色時雲端清不了，照失敗回（刪除那頭會問「仍然刪除」），不悄悄留下孤兒任務。
- 雲端：原本開著的定時觸發這一下摘掉，記「總開關停的」（`readMasterPausedCron`）；你自己在功能總覽停的不記。
  Worker 連不上、沒配更新用的鑰匙時不擋本機關，回一句「雲端排好的可能還會送來」。

**打開**：總開關停過定時觸發的，先叫 Worker 加回來，加不回來就維持關著並報錯；成了才存 `enabled: true`、
補送暫停期間攢著的同步、補收一次。連點會排隊，不會兩個方向同時跑。

DeepL 翻譯、新聞 RSS 也借這台 Worker 代抓，但它們是另外開的功能，**不受總開關管**（2026-12-02 定）。

關著時：功能總覽的能力表整排紅叉（原因「總開關已暫停」，點了捲到開關）、後台任務開關收起、設置頁不對 Worker 做任何探測；
聊天的消息排期出灰色提示、任務標「總開關暫停」。

## 雲端生成：人格模擬、夢境（第 3 批）

上游 SullyOS 的同名功能靠 amsg-server 4.0，我們沒換代，改用自己的後台任務路（`plans/amsg2-expansion.md`）做。
定案是**本機拼、雲端代跑**：提示詞、溫度、長度照本機原樣組好，Worker 只負責叫 LLM、把原文和 `finish_reason` 送回來，
回到本機用原本的解析（`finishPersonaScript`／`finishDreamScript`）打開。所以雲端寫出來的跟本機寫的是同一份東西，
提示詞改了不用動 Worker。

- 設定：功能總覽的「雲端生成」卡（`components/settings/AmsgCloudGenCard.tsx`），兩個功能各一個開關＋「寫好時通知我」，
  存 `ActiveMsg2GlobalConfig.cloudGen`；**沒設過＝開著、通知開著**（`utils/cloudGen/settings.ts`）。總開關關著時整張卡停用。
- 交不交得出去：`utils/cloudGen/submit.ts` 的 `cloudGenGate`（關了／總開關暫停／沒連 Worker／Worker 不認得 `cloud-gen`／沒 API）
  不是 `ok` 就照舊在本機寫，**在組提示詞之前就判斷**，免得記憶宮殿召回跑兩次。
- 交出去：`scheduleBackgroundJob`（一次性，憑據是這個角色的 `cloudgen` 那一行＝這次用的那組 API）→ 本機記一筆在等
  （`utils/cloudGen/pending.ts`，同一功能同一角色只留最新一筆，45 分鐘沒回就收掉提示）→ 叫 Worker 的 `/job-kick`
  （`kickBackgroundJob`）當場跑，**不等 cron、後台任務暫停中也照跑**。叫不起來就等下一次 cron。
- Worker：`worker/amsg/src/cloudGenFire.ts`，契約 `utils/amsgCloudGenJob.ts`（零依賴）。跑完刪輸入、`emitResult` 送回，
  開了通知就彈一則「寫好了」，不然只落收件箱。逾時上限 12 分鐘。
- 落地：`utils/amsgResults.ts` → `utils/cloudGen/results.ts` 的 `applyCloudGenResult`。本機沒在等這一筆（換了新的、已經收掉）
  就銷帳丟掉；頂端那個槽正被別的角色佔著就先不銷帳、等下次補收；不然解析後把頂端小提示變成「已成形／進入」。
  寫好的結果先存 localStorage，App 重開還在（`bindCloudGenPersistence`，`PhoneShell` 掛）。
- 生成中頂端小提示寫「雲端生成中」「雲端做夢中」（store 的 `cloud`）。
- 要用戶點一次「更新 Worker」（bundle `2026-12-02`）才有 `cloud-gen` 和 `/job-kick`；沒更新的 Worker 探測不到，自動在本機寫。
- **沒接真的 Worker 跑過**；本機測試鎖了契約、handler、落地三段。

## 新的朋友：小號與陌生人自己來（新的朋友第 4 批）

詳細設計在 [`plans/new-friends.md`](../plans/new-friends.md) 第 4 批。跟雲端生成一樣**本機拼、雲端代跑**，但不叫 `/job-kick`：
小號的判斷是一次性任務（10～40 分鐘後），陌生人自己來是每天到點的循環任務，都等 cron。

- 設定：功能總覽的「新的朋友」卡（`components/settings/AmsgNewFriendsCard.tsx`），「交給雲端」＋「來的時候彈通知」，
  存 `ActiveMsg2GlobalConfig.newFriendsCloud`；**沒設過＝開著、通知開著**（`utils/newFriendsCloudSettings.ts`）。總開關關著時整張卡停用。
- 交不交得出去：`components/chat/newFriendsCloud.ts` 的 `newFriendsCloudGate`（沒連 Worker／總開關暫停／這張卡關了／沒 API／Worker 不認得）
  不是 `ok` 就照舊在本機跑。
- 憑據：小號的判斷用本人的 `friends` 那一行；陌生人自己來，世界裡的人用 TA 的 `friends`、新的路人用 `stranger`（主 API）。
- 要用戶點一次「更新 Worker」（bundle `2026-12-12`）才有 `alt-decide`／`stranger-adds`；沒更新的 Worker 探測不到，自動在本機跑。
- **沒接真的 Worker 跑過**；本機測試鎖了契約、handler、客戶端的交出去與落地。
