# 記憶系統概覽

本項目包含兩套並行運行的記憶系統：傳統日度/月度總結（Legacy）和向量化記憶宮殿（主系統）。

### APK 中導出記憶宮殿

安卓「導出為 JSON」與設置的全部備份共用 `shareOrDownloadBlob`，直接打開系統分享面板，由用戶選擇保存或發送的應用；大型文件分片寫入分享緩存，不額外寫入公共文檔目錄。取消分享不記作成功，不將應用緩存誤稱為已保存的備份。網頁仍走瀏覽器分享/下載。實現見 `utils/memoryPalace/saveExport.ts`。

### 時間：記憶裡不寫「昨天」（2026-12-13 記憶整理第 1 批，[`plans/memory-palace-cleanup.md`](../plans/memory-palace-cleanup.md)）

以前記憶內文常寫「TA今天加班」，幾個月後被想起時，模型照內文把很久以前的事說成「昨天」。現在分四層擋：

1. **寫的時候**：私聊整理（`extraction.ts`）、群聊／角色私聊的多人視角整理（`perspectiveExtraction.ts`，跟私聊同一套場景標頭與寫法）、事件盒整合（`eventBoxCompression.ts`）的提示詞都明講不寫今天／昨天／上週這類說法，要寫日期；範例也全換成日期。
2. **存之前**：`vectorizeAndStore` 的 `normalizeTime`（`relativeTime.ts` 的 `settleRelativeTime`）把漏網的換成日期——有原訊息來源（`relativeTimeAnchor`，私聊整理每則訊息都帶 `[M#]`、不看開關都要 `relativeTimeSource`）照說那句話的那天換、換完拿掉來源；沒有來源照記憶日期換、標「約」。模型寫的新記憶用 `replace`（日記、私聊整理、見面總結、角色私聊摘要、故事回寫、消化產物、事件盒摘要）；外部搬家用 `annotate`（保留原字、後面補〔日期〕，不動搬來的原文）。群聊、角色私聊走 `storeMemoriesForOwners`，存前同一套。見面總結本身是故事頁也在用的文字，寫法不動，只靠這一層。
3. **事件盒摘要的日期**：摘要的 `createdAt`＝盒裡成員最晚那天（以前是整合當天，三月的事十一月整合就被當成最近的事），另記 `spanStart`／`spanEnd`。召回時摘要標日期範圍（`formatMemorySpanWithDistance`：「2026年11月3日～12月3日（約10天前的事）」），範圍照盒裡封存的成員現算，舊盒也對。
4. **召回時**：舊記憶內文還有「昨天」的，`formatter.ts` 一律用 `memoryContentForRecall` 補〔日期〕（有來源照來源，沒有照記憶日期標「左右」，摘要照盒子最後一天），**不看開關**；召回開頭多一句「內文裡的今天、昨天指的是那條記憶當時，不是現在」。消化、門牌、事件盒整合、整理時給模型看的相關舊記憶也都過這一層。底層正文不動。

5. **架空曆法的世界**（2026-12-31，`plans/time-system.md` 第 9 節）：上面這幾層給模型看的日期（召回、補的〔日期〕、行首與場景時間、事件盒碎片、消化、查重、記事）照角色所在世界的曆法寫（`utils/memoryCalendar.ts`，架空的照時間線平移、民國／年號只換年份的字），模型寫回來的日期換回公元存；存的時間戳、日期鍵照舊公元，畫面也照舊。照日期找的召回（`dateResolver.ts`）照故事裡的今天與曆法解讀、每條照自己那條線的尺比。

設定裡的「相對時間補註」（`relativeTimeAnnotations`）現在只管**畫面**：宮殿列表／詳情／編輯預覽要不要顯示紫色補註，以及宮殿 JSON 導出要不要帶補註（`relativeTimeExport.originalContent` 保存原文，導入驗證相符後恢復，開關可逆）。補註只對活節點（不含 isBoxSummary、archived）；編輯頁只讀展示參照日，改成具體日期就不再補註。昨天／前天／今晚／明晚／阿拉伯及中文數字天數按日曆日算，上週按七天前「前後」，上個月／數字個月前只標年月，去年只標年份；參照日固定，不隨當前日期或時區重建。

### 整理記憶：舊記憶的時間、人稱、重複（2026-12-13 記憶整理第 2 批，[`plans/memory-palace-cleanup.md`](../plans/memory-palace-cleanup.md) 第 3 節）

角色記憶設置裡「整理記憶」開一個全螢幕頁（`components/memoryPalace/MemoryTidyPage.tsx`），一次整理一個角色：

- **掃什麼**（純邏輯 `memoryTidy.ts`）：時間（內文還有今天／昨天／最近這類的，副 API 照那條的日期改寫；換算得出來卻沒改到的照日期機械換，標「照日期換算」）、人稱（2026-12-14 第 4 批起一律是角色自己的「我」：把你寫成「我」、用名字叫自己的第三人稱、看不出是誰的「你」、群聊記憶旁觀的口吻都改成角色自己的視角；見面總覽、匯入的人稱不動）、重複（向量 ≥ 0.90，或 ≥ 0.80 且日期相差 14 天內，同一條線、同一個來處才比，一群最多 6 條，副 API 提議合併成一條／綁成同一件事／不是重複）、事件盒日期（照盒裡成員重算摘要的 `createdAt`／`spanStart`／`spanEnd`，不用 AI）。只看沒封存的記憶（含事件盒摘要）。
- **跑法**（`tidyRun.ts`）：模組層級背景工作，離開頁面照跑；時間人稱一批 20 條、重複一批 6 群；每批存進度（assets `mp_tidy_session_v1_<charId>`），停了或出錯「接著掃」從下一批開始。AI 判成不是重複的、你按「不是重複」的，兩兩記在 `mp_tidy_dismissed_v1_<charId>`，之後分群不再連。一鍵清空記憶宮殿時一起清。
- **收下**：勾了才改，能改內文。改寫＝同一個 id 換內文、重新向量化（`updateStoredMemoryNode`）；合併＝新寫一條（`buildMergedNode`：日期取最早那條、房間心情跟最重要的那條；向量化成功才算），舊的 `archived`＋`mergedInto` 封存不刪、從事件盒拿出來，新的放進最早那條的盒；綁成同一件事走 `bindMemoriesIntoEventBox`；掃描之後內文改過的不收。每次收下記一筆 `memory_tidy_runs`（`MemoryTidyRunDB`，每角色留 30 次），記下動到的記憶改之前的欄位、事件盒原本整個樣子、新寫的記憶、新開的盒。
- **撤回**：最近一次還沒撤回的才能撤（`undoableRunId`）：內文改回去（重新向量化）、封存的放回來、事件盒整個放回去、新開的盒刪掉、合併出來的那條封存。
- 被合併掉的記憶在房間／全部記憶清單上標「已合併進別條」；封存的本來就不進召回（`hybridSearch`、`formatter`、遠端 `archived` 欄都擋）。

### 照新寫法重整一段（2026-12-14 記憶宮殿第 4 批，[`plans/memory-palace-detail.md`](../plans/memory-palace-detail.md) 5.3）

- 區間總結選好一段 →「照新寫法重整這段…」開 `components/memoryPalace/MemoryRedoPage.tsx`：列出這段原本寫的舊記憶（`redo.ts`：這段寫的／同一天的預設勾，那天只選一部分的「對不準」預設不勾），照第 1 批寫法重寫（`redoRun.ts` 叫 `processMessageRange`，要封存的那些不當上下文、不查重），新的存進去了才封存勾的（`redoneIn`，從事件盒拿出來），一條都沒寫進去就不動；有一段沒寫到時那段的舊記憶留著。
- 記一筆 `memory_tidy_runs`（item `kind: 'redo'`），在整理記憶頁的整理紀錄撤回。跟整理記憶共用工作位（`claimTidyJob`）。

### 記事牆：一句話的小事（2026-12-25 三批都做完、2026-12-26 第 4 批約定的狀態，[`plans/memory-memos.md`](../plans/memory-memos.md)）

- 記憶是一整段經過，裡面的小事（誰給了誰什麼、喜歡或不喜歡什麼、小習慣、說好的事、身邊的人、往事、角色自己想到的）容易淹在整段裡。記事是另外存的一句話：`memory_memos`（進備份）＋`memory_memo_vectors`（不進備份，下次整理時補），純邏輯 `memos.ts`、讀寫 `memoStore.ts`。
- **寫**：不多打請求。每條整理路在寫記憶的同一份 JSON 裡多寫 `{"memo": …, "from": "M#"}` 項（私聊、區間總結、重整一段、交換日記、群聊、角色私聊、多人見面；整理好的總結第 3 批再接），請求附上已經有的記事（`K#`，變了用 `replaces`），本機再擋一模一樣的與向量 ≥ 0.95 的。私聊那條路開著時順便帶當時的心聲（`metadata.innerState`），讓角色記下「我想到的」。記事的向量併進記憶那次 `getEmbeddings`；只寫了記事、沒有新記憶的一段，水位線照樣推。
- **想起來**：`injectMemoryPalace` 召回完記憶接著跑 `memoRecall.ts` 的 `recallMemos`（釘起來的、這一輪提到的人、跟這一輪有關的、這條線最近三天記下的，最多 16 條），查詢向量用記憶召回算好的（`onQueryVectors`），接在 `memoryPalaceInjection` 後面（`### 你記得的小事（記事牆）`），所以所有用 `injectMemoryPalace` 的地方都帶到；日期照故事的時鐘、別條線的照記憶那套標。只看不送只帶釘起來的和最近記下的，上下文統計另列「記事牆」。
- **開關**：記憶宮殿設定「記事牆」（`os_memory_palace_config.memoWall`，沒設＝開，讀一律 `memoWallOn`／`memoWallEnabled`）；關著時整理與召回的提示詞一字不差，已記下的留著。
- **牆的畫面**（第 2 批）：宮殿頂端「記事牆」開全螢幕頁（`components/memoryPalace/MemoWallPage.tsx`，純邏輯 `memoWall.ts`）：分頁、篩選、搜尋、釘起來的在最上面、其他照日子分組；被換掉的劃掉掛在換成它的那條底下。改、釘、刪、放回牆上、手寫一條走 `memoStore.ts`（`updateMemo`／`deleteMemo`／`restoreMemo`／`addManualMemo`）。私聊長按「記到記事牆」（`components/chat/MemoFromMessagePage.tsx`）請記憶副 API 把那則寫成一句（`memoDraft.ts`，一次請求最多三條），看過再存。
- **補齊過往與總結**（第 3 批）：記事牆「補齊過往 ›」與區間總結「只補寫這段的記事…」開全螢幕的 `components/memoryPalace/MemoBackfillPage.tsx`，從現有的記憶（一次最多 60 條，記事來源多 `memoryId`）或一段原文（照記憶整理切場景、一窗一次）只寫記事，純邏輯 `memoBackfill.ts`、跑法 `components/memoryPalace/memoBackfillRun.ts`（模組層級、可停、每次請求存進度），每一次記在 `memory_memo_runs`（接著補、撤回 `undoMemoRun`）；補進來的比牆上那條舊時不蓋它（`replacedIsNewer`）。整理好的總結（`importDateStorySummary`）在存前檢查那一次順便寫記事（`NearDupJudge.memos`），總結存進去才存、線照 `memoLine`、不另打向量化。雲端收件走 `runPushTailPipeline` → 同一套整理。
- **約定的狀態**（第 4 批）：要去做的約定記事帶 `promise`（還沒做到＋說好的時間／做到了＋哪天哪一則／沒做成），整理時在同一次請求順便標（已有清單 K# 上寫 `done`／`dropped`／`pending`，`saveMemoBatch` 的 `updates` 同交易套；你標的、已了結的模型不改，過了時間不自動改成沒做成）；召回時這條線還沒做到的排在釘起來的後面（最多 6 條，「過了沒」照那條線故事裡的今天），提示詞另起一段列在最後；沒有約定狀態時一字不差。牆上的小標、那一段、篩選、詳情按鈕、手寫的狀態與「提到誰」見規劃書第 4 批。

### 神經鏈接：新自動歸檔關聯宮殿，舊檔案保持原樣

神經鏈接繼續使用同一個 MemoryArchivist，原有日度/月度組織、導入清洗和文本導出保持不變。不遷移舊數據，不另設宮殿列表或舊檔案界面。

從本次更新起，常規 processNewMessages 成功存儲的節點生成帶 palaceMemoryId 的 MemoryFragment，每個節點一條，summary 保留當時正文作為傳統模式/源節點缺失的兜底。新鏈接按源 ID 去重，不合併到同日舊快照；舊導入、歷史缺口修復仍生成原來的無鏈接記錄，不追溯綁定。

向量化保存安全：vectorizeAndStore 在寫入前驗證返回向量完整性，去重後由 MemoryNodeDB.saveVectorizedMany 將整批正文和向量放入同一事務；失敗整批迴滾，成功後才通知界面並上傳遠程向量。自動歸檔在推進水位前讀取實際落庫節點，因此去重跳過的候選不會形成懸空關聯。

遠程向量庫（Supabase）的 key：標頭一律走 `utils/supabaseKey.ts` 的 `supabaseAuthHeaders`。新式 `sb_publishable_` 只放 `apikey`，舊式 anon（JWT）才兩個都帶；新式的放 Bearer 目前過得了只是過渡期相容，別靠它。`INIT_SQL` 裡的 `grant` 不能拿掉：2026-10-30 起 Supabase 不再自動把新建的表開放給 API，少了會回 401＋`42501`，看起來像 key 錯。官方的舊式 key 從 2027 年初淘汰，還在用的人開 App 一週提醒一次、設定那格有「key 該換了」。

宮殿開啟時，神經鏈接通過顯式 ID 讀取最新正文；編輯共用 updateStoredMemoryNode，正文變更更新向量。導出前重新解析這些鏈接，輸出仍是原來的文本格式；導入仍寫普通檔案，不自動向量化。刪除神經鏈接條目只移除檔案引用，不刪除宮殿源節點，確認窗會說明。

宮殿關閉時使用保存的檔案文本，原有總結流程繼續可用。此時編輯關聯記錄會將其轉為獨立傳統記錄，重新開啟宮殿也不會覆蓋該修改。宮殿源節點缺失時保留檔案文本兜底，不刪除檔案。節點變更事件只刷新明確關聯的新記錄，不改動舊檔案。

宮殿手動刪除單條記憶（含批量刪除中的各條）時，若日度檔案存在顯式關聯，詢問是否同步刪除：選擇「是」刪除關聯檔案；選擇「否」只移除 palaceMemoryId，完整保留檔案原有 summary，成為獨立傳統記憶；取消彈窗則不刪除本條。源節點與檔案處理在同一 IndexedDB 事務提交，隨後發出增量事件更新 OSContext。無關聯的舊檔案不做內容匹配或推測。整庫清空仍走原有獨立流程。

---

## 系統一：傳統日度/月度總結

### 數據結構

- `memories: MemoryFragment[]` — 每日記錄（date + mood + summary）
- `refinedMemories: Record<string, string>` — LLM 生成的月度精煉總結
- `activeMemoryMonths: string[]` — 哪些月份的詳細日誌要注入上下文

### 輸入

- **日度記錄**：`MemoryFragment`，含 `date`、`mood`、`summary`
- **月度總結**：用戶在 `MemoryArchivist` 組件手動點"生成"→ `handleRefineMonth()` 將該月所有日度記錄送給 LLM 做精煉（temp=0.3）

### 調用/輸出（context.ts → ContextBuilder）

- `buildRoleSettingsContext(char)`（用於情緒評估）：注入全部月度總結 + 當月日度記錄
- `buildCoreContext(char, user, true)`（用於聊天）：
  - 月度總結 → "長期核心記憶"
  - `activeMemoryMonths` 對應的詳細日誌 → "激活的詳細回憶"
- AI 可以用 `[[RECALL: YYYY-MM]]` 語法主動拉取某個月的詳細日誌

### 管理

- 用戶可切換哪些月份"激活"（控制 token 用量）
- 可編輯/重新精煉月度總結

---

## 系統二：向量化記憶宮殿（主系統，仿大腦結構）

### AI 原文範圍（各入口共用）

`utils/chatContextRange.ts` 是角色原文可見範圍的唯一入口：

- **自適應**：讀取記憶水位線之後的原文，忽略殘留的手動 `contextLimit`；200 / 100 等檔位決定整理節奏，不是發送條數的硬上限。
- **手動**：從完整私聊庫取最近 `contextLimit` 條，包括已歸檔原文；不再先用宮殿水位線截斷。
- 用戶設置的額外起點只能收窄有效範圍，過期起點自動失效。
- ChatApp 的 `loadCharacterContextRange` / `computeContextRangeSnapshot` 保持原設計；其他入口直接複用。統一載荷層還會把 UI 提供的 `recentMsgsHint` 與實際可見消息取交集，防止召回、世界書掃描或識圖旁路讀到範圍外原文。`utils/contextEntryParity.test.ts` 對照 ChatApp 與見面發送、重寫和感知的最終原文列表驗證一致性。
- 需要讀取角色近期原文的 AI 功能調用 `loadCharacterContextMessages`；已有完整候選快照時調用 `selectCharacterContextMessages`。聊天、見面（含感知/重寫）、通話、劇情角色記憶輸入、查手機、日程、彼方、小屋、桌面互動、活動和主動消息等採用同一邊界。
- 某個功能明確只需近期片段或設有獨立取樣條數時，在上述範圍**以內**取樣，不能借此讀取被用戶隱藏的原文。劇情本身的獨立歷史和群聊公共歷史仍有各自的範圍規則。
- 瀏覽歷史、導出、去重檢查、手動總結等操作訪問原始記錄，不受 AI 可見範圍限制。
- ChatApp 主回覆在加載範圍後及最終請求組裝後檢查是否仍有有效 user/assistant 消息。自適應範圍為空可以是一鍵歸檔後的正常狀態，不據此讀取已歸檔原文，也不把通話/見面前的舊輸入當作待回覆消息。確無輸入時只提示再發一條消息，不要求用戶維護上下文設置，不改水位或記憶。本地聊天和即時對話上雲共用此保護，避免 system-only 請求觸發上游 `contents is not specified`。實現見 `utils/chatRequestGuard.ts`。
- 一次請求從原文加載到異步 prompt 構建共用同一份水位快照；構建中發生歸檔只影響下一次請求，不能讓已經加載的本輪消息被第二次過濾清空。新消息 ID 證明水位失效時，消息和 IndexedDB 水位鏡像在同一事務內提交/清理，再清 localStorage；後台鏡像校準也使用單個 assets 事務，避免舊值在清理後被寫回。正常水位與重複推送的已有消息不受影響。

手動區間總結面板按 IndexedDB 游標讀取一頁短預覽，全文/日期搜索按需掃描，可取消；不在打開面板時把全角色歷史和全文搜索副本裝進 React 狀態。確認起終點後，只讀取選區內的完整消息進行總結，水位線不變。

區間總結防重複（記憶整理第 1 批）：開跑前 `previewRangeOverlap` 看選的這段有多少整理過（自動整理過＝≤ 水位線；手動區間總結過的記在 assets 表 `mp_manual_ranges_v1_<charId>`，`processedRanges.ts`），有的話跳全螢幕頁問「只整理沒整理過的／照樣整理／回去改選」（`processMessageRange` 的 `onlyUnprocessed`）。區間讀完就記下這段；自動整理走到手動整理過的那段會跳過、水位照樣推過去。一鍵清空記憶宮殿時一起清。

聊天設置和記憶宮殿的角色設置提供「清理指定範圍 / 保留最近 N 條」，獨立於總結和副 API：

- 範圍選擇使用同一分頁預覽（清理時也包含空消息），按起止消息 ID 選中該角色的全部私有記錄，包含兩個端點；搜索僅用於定位，不把刪除範圍縮成搜索結果。也可保留最近 N 條，N 至少為 1。
- 永久刪除必須經過兩個獨立彈窗。第一次核對角色、起止位置、實際條數和水位線之後的記錄數；第二次必須完整輸入「我確定永久刪除我選中的內容」，完全匹配才開放刪除。取消或重選會清空兩次確認狀態。
- 預覽只保留待刪 ID 和記錄指紋；讀取和校驗以 64 條為一批。確認期間新產生的消息保留；選中的正文或附屬內容已變化、消息已被刪除時，整筆操作回滾並要求重新預覽確認。
- 聊天原文、對應語音緩存及劇情副本引用在一個 IndexedDB 事務中處理。只對完全連續的已選 ID 合併刪除，避免跨過其他角色或群聊。已有記憶、收藏、中央劇情正文及其他角色副本保留，水位線和 AI 可見範圍設置不變。完成後刷新聊天窗口並標記主動消息雲端快照待同步。

關鍵實現：`components/chat/ChatHistoryCleanupModal.tsx`、`utils/chatHistoryCleanup.ts`；確認校驗、併發修改、跨角色隔離和十萬條清理測試在 `utils/chatHistoryCleanup.test.ts`。

### 一、仿大腦結構——七個房間

| 房間 | 模擬腦區 | 職責 | 容量 | 衰減 |
|------|---------|------|------|------|
| **客廳** living_room | 海馬體 | 日常閒聊、近期互動 | 200 | 快衰減（0.9972/h，1天剩6.5%） |
| **臥室** bedroom | 新皮質 | 親密情感、深層羈絆 | 無限 | 慢衰減（0.9995/h） |
| **書房** study | 前額葉皮質 | 工作、學習、技能 | 無限 | 慢衰減 |
| **用戶房** user_room | 顳頂聯合區 | 用戶個人信息、習慣 | 無限 | 慢衰減 |
| **自我房** self_room | 默認模式網絡 | 角色自我認同演化 | 無限 | **永不衰減** |
| **閣樓** attic | 杏仁核-海馬 | 未消化的困惑/創傷 | 無限 | **永不衰減**（潛伏） |
| **窗台** windowsill | 多巴胺獎賞系統 | 期盼、目標、願望 | 無限 | **永不衰減** |

### 二、存入邏輯（Input Pipeline）

```
角色統一消息時間線（私聊 / 見面 / 通話 / 劇情陪伴等來源共用）
    ↓
[最近N條] ← 熱區，直接在上下文中，不處理
[緩衝M條] ← 達到角色檔位閾值時觸發處理
[已處理]  ← 高水位標記之前的
```

#### Step 1 — 緩衝觸發

- 「整理節奏」在記憶宮殿 → 角色的記憶設置頁（齒輪）那張卡調，聊天設定的「自適應全自動記憶中」那張卡也顯示檔位、有「調整節奏」跳過去（返回回到聊天設定）；清單卡片上那行照舊是捷徑
- 水位節奏按角色獨立保存於 `CharacterProfile.memoryPalaceWaterline`，隨 IndexedDB
  與完整備份持久化；舊角色缺少該字段時保持默認 `200 / 100`
- 三檔預設：線上為主 `200 / 100`、綜合 `100 / 50`、見面/劇情為主 `50 / 20`
  （前者為保留原文數，後者為觸發緩衝數），另支持小範圍自定義
- 管線只看同一 `charId` 下按 ID 排序的語義消息，不按來源建立多套水位線
- 觸發檢查不只在 ChatApp：私聊回覆、見面回覆、寫入角色時間線的劇情回合、
  通話開場/每輪回復/掛斷記錄落庫後都會在當前入口調用同一管線；主動消息、小屋、
  彼方寫入角色時間線後也會觸發。檢查本身不調用 LLM，只有緩衝達到當前角色閾值才整理
- `PROCESS_RATIO = 0.85`，處理85%，留15%尾部保持上下文連續
- 高水位標記（localStorage）記錄每角色處理進度，防重複
- 調快檔位後，已有緩衝會在下一次達到新閾值時處理，處理成功前不會先隱藏原文；
  調慢檔位不會讓高水位倒退或重複提取，原文窗口會隨新對話逐漸增長到新檔位

#### Step 2 — 照場景提取記憶（scenes.ts → extraction.ts）

2026-12-14 記憶宮殿第 1 批改寫，設計見 [`plans/memory-palace-detail.md`](../plans/memory-palace-detail.md) 第 2 節。

- **先在本機切場景**（`utils/memoryPalace/scenes.ts`，不叫模型切）：來源換了就切
  （`metadata.source`：`date` 照 `dateStoryId` 一場、`call` 照 `callSessionId` 一通、`story_theater`
  照 `theaterId`、`sar_simulation` 算模擬，其他算私聊）；兩則隔 3 小時（`SCENE_GAP_MS`）切開；
  一場超過一窗就在最大的時間空檔再切。每場有本機算的標頭：
  `### 場景 S1｜見面〈雨夜的書店〉｜2026-12-03 20:10～22:40｜約 18,000 字｜通常寫 5–10 條`
  （條數參考照字數，`sceneCountHint`）。日記寫進宮殿是一場 `diary`。
- **一次請求寫好幾場**：`planExtractionWindows` 照字數切窗（約 40,000 字，`EXTRACT_WINDOW_CHARS`），
  一場不拆到兩窗；單則超過 4,000 字才截、標「（後略）」；`max_tokens` 16,000。
- **寫法**（`buildRulesBlock`）：一條＝一場裡的一件事，寫成角色記得的一段經歷（時間地點、發生什麼、
  最多兩三句原話、當時的感受）；字數照份量（小事 30–80、一般 100–250、重要轉折 250–500 字），
  禁止「聊了很多」這類空話；**人稱統一**：寫進誰的宮殿就用誰的「我」，用戶用身份卡名字（不寫「用戶」「TA」），
  其他人用名字，範例分跟用戶、跟別人、自己一個人三種；**別人的事也要記**，跟其他角色、配角之間的事照份量寫。
- **每條輸出**：`content`（角色第一人稱的經歷）、`room`、`importance`、`mood`、`va`、`tags`、
  `scene`（"S1"）、`people`（這條裡出現的人，不含自己），加上 `relatedTo`／`sameAs` 等事件盒提示。
- **本機回填**：`source`（kind／label／refId／場景起訖時間／原文首尾 id，`MemorySource`）一律照 `scene` 用本機的，
  不信模型；`people` 走 `matchPerson` 認成 `aboutIds`，認不出的留在 `aboutNames`。舊記憶沒有這些欄位。
- **截斷**（`looksTruncated`：`finish_reason` 是 `length`／`max_tokens`，或 JSON 尾巴壞掉）：最後一場已寫到的
  不收、從那一場再送一次（最多補一次）；那一場是這次第一場就收下已寫到的、從下一場接著送。
  補完還沒寫到的回 `uncoveredFromId`：水位線只推到它前一則，後面已經寫到的場景記成整理過的範圍
  （`coveredRuns`＋`recordManualRange`），下次不重寫，也不丟原文。

#### Step 3 — 向量化（vectorStore.ts）

- 批量調用 Embedding API（batch=20），模型如 `text-embedding-3-small`，1024維
- **去重**（2026-12-13 記憶整理第 1 批起）：
  - 餘弦相似度 > 0.9 視為重複，跳過（同一批新記憶彼此也比）。
  - **0.80～0.90 交給副 API 判斷**（`nearDuplicate.ts`，`vectorizeAndStore` 的 `nearDup`）：新記憶跟最像的 3 條舊記憶（帶日期）一起送，每條回 `dup`（已經記過、沒新東西 → 不存）／`same_event`（同一件事有新進展 → 存，回傳 `nearDupLinks` 由呼叫端綁進那條的事件盒）／`new`（照存）。只跟這批之前就在的記憶比；判斷失敗、沒設副 API、讀不懂一律照存。
  - 自動整理那條路（水位線整理）原本關掉硬去重（不同天的同類日常常 > 0.9），現在給了 `nearDup` 就不硬跳、0.80 以上全交給模型看日期分辨。
  - 整理好才送進來的總結（`importDateStorySummary`：見面的一段／整場總覽、角色私聊日記、他們的故事回寫，2026-12-21）也不硬跳：0.80 以上全交給模型、用總結專用的標準（舊記憶整段都講過才算重複；故事名一樣不算；里程碑、第一次的事要存；拿不準存），只有內文一模一樣（去掉〔來源〕和空白）才直接跳過（`skipIdentical`）；`force` 時 dup 當 same_event 存。存前檢查給模型看的日期照每條記憶那條線的故事時鐘。結果的 `dupOf` 記跳過的那條撞了誰、為什麼（`plans/memory-palace-detail.md` 5.5）。
  - 群聊、角色私聊一次存好幾個人（`vectorizeAndStoreMany`，2026-12-14 第 2 批）：每個人跟自己的舊記憶比，0.80～0.90 的全部人併成一次問（每組標「X的記憶」，不同人記同一件事不算重複）；某個人存失敗不影響別人。群記憶不進事件盒（`same_event` 照存），角色私聊的會綁。
  - 整理規則也補了「同一件事只寫一條」「已經記過的別再寫，只寫新進展並用 relatedTo 綁」。
- 寫入 IndexedDB：`MemoryNode`（embedded=true）+ `MemoryVector`（float[]）
- **沒存成的不丟**（2026-12-21，`plans/memory-palace-detail.md` 5.6）：背景寫進宮殿的路（角色私聊歸檔、他們的故事回寫、群聊、多人見面、見面總結），向量化失敗、宮殿正在整理別的、存到一半頁面關掉，寫好的記憶都放進待存記憶（`utils/memoryPalace/pendingWrites.ts`，表 `memory_pending_writes`），OSContext 每 2 分鐘照退避再存（不重新叫模型寫、照 id 不存兩次、設定照當下的解析、不存 Key），記憶宮殿頂端有提示條，點開是全螢幕的待存記憶頁。

#### Step 4 — 鏈接構建（links.ts）

- **深層關聯跟重複判斷同一次問**（2026-12-14，`judgeNearDupAndLinks`）：存前檢查給了 `linkCandidates`
  （最近 8 條舊記憶，`pickLinkCandidates`）就順便回 `causal`／`person`／`metaphor`，用 `saveDeepLinks` 存。
  私聊自動整理只在本來就要問重複時順便問（不多打一次）；見面總結匯入、外部搬家帶 `linkAll`，
  每條新記憶都送、同一次問完，`buildLinks` 就不再叫模型（`linksJudged`）。一次最多 40 條（`NEAR_DUP_BATCH`）。
- 自動規則（無需LLM）：
  - **時間鏈**：24h內創建 → strength 0.3-0.5
  - **情緒鏈**：相同mood → strength 0.4
- LLM 分類（輕量模型，temp=0.2）：
  - 類型：`causal` / `person` / `metaphor`
  - 強度 0.3-0.8

#### Step 5 — 鞏固：短期→長期（consolidation.ts）

- 客廳→臥室晉升條件：
  - importance ≥ 8 → 立即晉升
  - importance ≥ 6 且 age > 24h → 時間成熟晉升
  - accessCount ≥ 3 → 頻繁回憶晉升
- 客廳超200條 → 按有效重要性（importance × 衰減^小時）淘汰最低者到**閣樓**

#### EventBox 重新整合

- 同一輪整理裡要整合的盒子一次送（2026-12-14，一次最多 8 盒，`COMPRESSION_BATCH`；模型漏回的那盒退回單獨整合）。
- 自動壓縮仍是增量語義：同一未封盒事件的活節點達到 4 條時，用“舊整合回憶 + 新活節點”覆蓋 summary；累計事件達到 12 條後封盒。
- 事件盒展開頁提供手動“重新整合”：無論是否封盒，都重新讀取盒內全部 archived + live 原始節點，**不使用舊 summary**，用於修復總結遺漏或模型推理文本汙染。
- 手動重新整合不改變成員的 live/archived 狀態、封盒狀態和自動壓縮次數；會更新 summary 正文與 metadata、盒名/標籤，並強制為同一 summary memoryId 重新生成 Embedding。
- 新 summary 必須先成功生成向量才會覆蓋舊正文；輸出若含典型字數計算/推理過程會被拒絕並自動重試一次，兩次失敗則保留舊 summary。
- summary 的日期（自動壓縮與重新整合都一樣）：`createdAt`＝盒裡原始成員最晚那天、另記 `spanStart`／`spanEnd`（`applySummarySpan`），不是整合當天；整合提示詞不准寫今天昨天，存前再過一次 `normalizeTime: 'replace'`。

#### 外部記憶搬家（最多 5 萬字）

給從其它應用、設備或記憶系統遷入的用戶提供兩條入口，共用
`externalMemory.ts` 的保真清洗規則：

- **神經鏈接 → 角色記憶 → 導入/清洗**：寫入傳統 `MemoryFragment`；
- **記憶宮殿 → 設置 → 從其它地方搬入原始記憶**：清洗後直接分房間，
  調用 Embedding API 寫入向量節點，並建立時間/情緒/人物/因果/隱喻關聯；
  同時複用全自動總結水位線的 `buildAutoArchiveFragments` +
  `mergePalaceFragmentsIntoMemories` 橋接邏輯，把同一批內容按日期寫入當前
  角色的神經鏈接傳統記憶檔案。

外部文本沒有聊天 `Message ID`，因此雙寫記憶但不推進
`mp_lastMsgId_*` / `hideBeforeMessageId`，也不會隱藏任何聊天記錄。

單次輸入上限 50,000 字，字數由前端按 Unicode 字符在本地統計。上限內按約
10,000 字的自然段邊界自動分批調用副 API；超過上限時不發起任何 API 請求，
而是按總字數建議需要拆成幾批，並提示優先在日期或完整事件段落之間切開。
提示詞的首要約束是“只整理時間和結構，不壓縮內容”：不得摘要、合併、
去重或省略人物、地點、數字、對話、動作、因果、順序與情緒細節；長事件
寧可連續拆成多條，也不能用一句結論替代原文。格式與保真是並列硬目標：
搬家路徑只接受完整 JSON 數組與完整字段契約，不使用通用解析器的截斷對象
搶救；輸出正文相對原批次明顯縮水時也會拒絕。格式/完整性失敗會自動重試
一次，仍失敗則整次不入庫並保留輸入，避免出現“前幾批成功、後幾批丟失”
的半份搬家。

#### 群聊、角色私聊：一次寫好幾個人（2026-12-14 第 2 批）

設計見 [`plans/memory-palace-detail.md`](../plans/memory-palace-detail.md) 第 3 節（3.5 是實況）。

- **共用**：`perspectiveExtraction.ts` 一次請求寫好幾個人各自的記憶（平的 JSON，每條帶 `who`），每個人用自己的「我」、只寫自己在場看到的；場景標頭照 Step 2；截斷補送一次。存的時候走 `pipeline.ts` 的 `storeMemoriesForOwners`（存前檢查併一次，見 Step 3）。
- **群聊**：整理出話題盒的那一刻（`GroupChat.tsx` 的 `createNextGroupTopicBox`），同一段在背景跑 `groupPipeline.ts` 的 `processGroupPalace`，一次寫完每個開了宮殿的成員（超過 6 位拆）。群有自己的水位線（`mp_lastMsgId_group_<id>`＋assets 備份）。這些成員收到的話題卡標 `groupTopicBox.palaceByGroup`，私聊整理看到就跳過（`handledByGroupPalace`），同一件事不寫兩次；沒開宮殿的成員照舊靠話題卡進私聊那條路。來源 `group`、`label` 群名。
- **角色私聊**：`pairChatRun.ts` 的 `archivePairIfNeeded` 每 100 行一次請求寫 A、B 兩邊的記憶＋各自的話題盒（用 A 說話的那組 API，`resolveCharacterAmsgApi`）。行和訊息對得上才用訊息時間切場景（`pairLinesAsMessages`）。記憶開頭帶〔這是你跟「X」私下聊的，「（角色認識的你的名字）」不在場〕（2026-12-28 以前寫「用戶不在場」，舊的只在顯示與召回時換成名字，`sourceLabel.ts` 的 `pairChatPrefix`／`displayMemoryContent`），來源 `pair`、`refId` 是 `pair~A~B`。

#### 見面：完結時照場景整理這一場（2026-12-14 第 2 批）

- 完結時（`DateApp` 的 `finishStory`）背景跑 `utils/dateStoryPalace.ts` 的 `extractDateStoryToPalace`：照區間總結那套（`processMessageRange` 的 `onlyUnprocessed`＋`filter`，只整理這一場的訊息），記進整理過的範圍，水位線之後走到這段會跳過；夾在中間的私聊不算整理過。
- 沒完結、最後一則超過一天的那場由 OSContext 每 5 分鐘的 tick 補（`runDueDateStoryPalace`：一輪一場、只看 14 天內、失敗隔一小時再試），寫到哪記在 `DateStory.palaceExtractedThroughId`。
- **見面總結**留在故事頁當前情提要，預設不送進宮殿（`importDateStorySummary`，呼叫端 `utils/dateSummaryPalace.ts`）。「送進宮殿」只剩兩檔：不送（預設）／完結時另外送一份故事總覽（`resolveDatePalaceMode`；舊的「每份」「只送完結」讀成完結時送）。送進去的那份標 `source.overview`、內容開頭寫〔見面〈X〉的故事總覽〕，手動送的一段寫〔見面〈X〉的劇情摘要〕，不會被當成角色自己的第一人稱經歷。總結一段＝一條記憶，不再叫模型提取，照外部搬家那條路存。


#### 來源看得到、跳得回去（2026-12-14 第 3 批）

[`plans/memory-palace-detail.md`](../plans/memory-palace-detail.md) 4.4。

- **來源**：`utils/memoryPalace/sourceLabel.ts`。有 `source` 照存的寫，舊記憶照 `groupId`、內容開頭那句、「見面」「角色私聊」「角色故事」標籤推，推不出來不標。
- **召回標出來**：`formatter.ts` 在日期前面加來源（獨立記憶、事件盒活節點；摘要不標），內容開頭第 2 批寫的〔…〕只在召回時拿掉，存的不動。
- **宮殿畫面**：小標、來源篩選、詳情頁的完整來源／看原文／這條提到的人在 `components/memoryPalace/MemorySourceBits.tsx`；跳哪裡照 `memoryJumpTarget`，回來靠 `memoryPalaceLaunch` 的 `memoryId`。角色私聊的記憶照 `metadata.pairMessageId` 記真正的訊息 id（`pairNodeSource`）。
- **照人找**：`utils/memoryPalace/personRecall.ts`，你或角色提到記憶裡出現過的人（`aboutIds`，名字或別名），保底帶那個人的記憶（每人 3、最多 4，`about_person`）。

### 三、檢索邏輯（Retrieval Pipeline）

**查詢源清洗（querySanitizer.ts）**：query 構建前先過 `sanitizeQuerySourceMessages`——圖片/表情包/語音消息整條剔除（圖片 content 是幾萬字符的 base64 data URI，進 embedding 批量請求會把 token 總量頂爆，硅基流動直接 400 code 20015），卡片類消息經 `normalizeMessageContent` 翻成可讀文本，文本里的 data URI 也一律剝離。入庫管線的 `isMessageSemanticallyRelevant` 是同一口徑。

**Embedding 請求防線（embedding.ts）**：單條截斷 4000 字符（防單條超 8192 token）；按批內字符預算（6000）+ 條數上限（10）切批（防「每條合法、合批總量超限」類 400）；批量仍被 400 拒時自動降級為逐條向量化並把完整錯誤響應寫進 console.error 日誌，逐條後仍失敗會在報錯裡指明第幾條、多長、內容開頭。**保險絲觸發必有用戶可見提示**：截斷、降級成功（"已恢復、結果完整"）都走 console.error 進設置裡的日誌面板（面板只捕獲 error 通道），有測試釘死不許靜默。

```
最近3條消息(≤500字) → 查詢構建
        ↓
   ┌────┴────┐
向量搜索(85%)  BM25關鍵詞(15%)    ← 混合檢索
   └────┬────┘
        ↓ 融合分數
   房間權重加權打分               ← 每個房間不同權重側重
        ↓
   擴散激活(Spreading Activation) ← 沿鏈接找關聯記憶，最多+5條
        ↓
   情緒啟動(Mood Priming)        ← 匹配當前mood的記憶×1.3
        ↓
   反芻檢查(Rumination)          ← 概率性從閣樓冒出1條創傷記憶
        ↓
   格式化輸出 → 注入System Prompt
```

#### 房間權重差異

| 房間 | 相似度權重 | 時近性權重 | 重要性權重 |
|------|-----------|-----------|-----------|
| 客廳 | 0.50 | 0.30 | 0.20 |
| 臥室 | 0.60 | 0.10 | 0.30 |
| 閣樓 | 0.70 | 0.00 | 0.30 |
| 書房/用戶房/自我房/窗台 | 0.55 | 0.15 | 0.30 |

#### 擴散激活（按角色性格）

- **感性型**：情緒鏈×1.0, 人物鏈×0.6
- **敘事型**：時間鏈×1.0, 人物鏈×0.8
- **意象型**：隱喻鏈×1.0, 情緒鏈×0.5
- **分析型**：因果鏈×1.0, 時間鏈×0.4

#### 輸出格式

檢索結果格式化為 Markdown，注入到系統提示詞：

```markdown
### 記憶宮殿

**[臥室 · 親密情感]** (2026-03-20, 重要性: 8)
TA第一次對我說……我當時心裡……

**[客廳 · 日常閒聊]** (2026-03-19, 重要性: 5)
3月19日和TA聊了……

> **窗台期盼**:
> - ✨ 期盼: 希望能一起……
> - 🔒 錨點: 長期心願……
```

注入上限 15 條（`DEFAULT_MAX_OUTPUT_ITEMS`；開了重排 `rerank.ts` 時是 15＋topN），事件盒最多展開 8 條活節點（`MAX_LIVE_NODES_PER_BOX`）。開頭說明每條前面的日期是那件事發生的時間、內文裡的今天昨天指的是當時。

### 四、認知消化過程（高級仿腦機制）

#### 認知消化（digestion.ts）

每 50 輪聊天自動觸發 + 隨時可手動觸發（無冷卻限制）。觸發後在聊天界面彈窗反饋消化結果。消化是**純狀態機**——只改變現有記憶的狀態，不再向宮殿寫入概括：

- 閣樓創傷 → 解決（移入臥室）/ 加深 / 淡化
- 窗台期盼 → 達成（移入臥室）/ 失望（移入閣樓）
- 自我反芻 → 新困惑（新建閣樓節點，進入狀態機循環）

**回看窗口（消化的主輸入面）**：上次消化以來（`mp_lastDigest_` 時間戳）新增的客廳+臥室情景記憶（≤30 條，時間正序）作為 `[E*]` 材料——"聊天總結成一條條記憶，消化 = 回頭看這些記憶、二次悟出什麼"。產出走已有出路，帶硬上限（寧緊勿松，防閣樓通脹成焦慮症）：

- `worry`（≤2）→ 擔憂上閣樓，進狀態機循環
- `aspire`（≤1）→ 新期盼上窗台，進期盼生命週期
- `distill`（≤2）→ 跨時間穩定的二次領悟，帶 `plate_room` 提交對應門牌
- `keep` → 絕大多數經歷就只是經歷

概括類產出**改道門牌**（不再新建 MemoryNode——語義寫回情景庫會變成"泛情感高 imp 記憶"汙染召回，這是歷史上近似重複詞條的根源）：

- 書房知識內化 → 提交「我是誰」門牌
- 用戶信息整合（synthesize_user）→ 提交「TA的事」門牌
- 自我領悟（self_insight）→ 彈窗昭告保留 + 提交「我是誰」門牌。**不再追加 `char.selfInsights`**（該字段已凍結為只讀遺留，存量照常注入）

被消費的源節點打 `digestedAt` 標記退出候選池（舊數據靠衍生節點 sourceId 反查兜底）。

**消化日誌（DigestReport）**：每次消化落一條報告——審視了哪些材料、狀態機改了什麼、往門牌提交了什麼、門牌實際更新了哪幾塊。存 `digest_reports` 表（每角色留最近 30 條），記憶宮殿 App「認知消化」卡片裡可回看。

#### 期盼生命週期（anticipation.ts）

```
active(新建) → anchor(7天+，心理錨點) → fulfilled / disappointed
```

#### 共激活學習

多條記憶被同時檢索時，它們之間的鏈接強度 +0.05（最大1.0），模擬記憶網絡強化。

### 五、房間門牌（Room Plates — 情景→語義固化層）

**解決的問題**：房間裡存的全是情景記憶（帶時間戳的事件），走相似度召回是"抽卡"——對用戶的瞭解永遠碎片化，取決於本輪抽到什麼。人腦不是這樣：朋友不會去回憶"哪次談話你說過家裡的事"，他就是*知道*。缺的是情景記憶固化成語義知識的那一步。

**方案**：四個房間頭上各有一塊"門牌"（`room_plates` 表，`roomPlates.ts`）——房間裝原始經歷（召回細節），門牌寫沉澱出的常駐認知（每輪直接注入 System Prompt，不走召回、不衰減）：

| 門牌 | 房間 | 內容 | 上限 |
|------|------|------|------|
| 「TA的事」 | user_room | **角色卡測試**：把用戶當一張空白角色卡，只有必須寫在卡上的內容才收——基礎信息、家庭結構、重要他人、人格衝擊級的重大節點。階段性狀態/情緒分析/性格側寫不收（那是印象檔案的領域） | 12條 |
| 「我是誰」 | self_room | 角色對自己的穩定認知 | 10條 |
| 「我們之間」 | bedroom | 關係的**質地**。硬規則：禁止給關係命名（prompt 約束 + 合併層窄正則兜底） | 10條 |
| 「我的領域」 | study | 會什麼、在學什麼 | 8條 |

客廳天生短暫不配門牌；閣樓/窗台已有生命週期狀態機（本質就是它們的門牌）。

**更新時機（兩者都有）**：
- **EventBox 壓縮/封盒**（eventBoxCompression Step 9）→ 盒子結論增量合併進所屬房間的門牌。"進行中的線"活在盒子裡，封盒的結論才畢業成語義事實——邊界不是分類問題，是生命週期問題
- **認知消化**（digestion 尾聲，含無材料早退分支）→ 四塊門牌一次 LLM 調用全量整理

**合併語義**（`mergePlateEntries`，純函數可測）：LLM 每次輸出完整新列表，舊條目不被重新輸出即淘汰（硬容量上限 = gist 記憶的容量壓力，邊界判錯的條目會被自然擠出）；`basedOn` 引用舊條目則繼承 `firstLearnedAt` / `sourceCount+1`（保留"什麼時候得知的、被印證幾次"）。

**送達保證**：消化提交的候選（源節點已打 `digestedAt`，不會來第二次）在整理 LLM 失敗/輸出為空/漏掉某房間時**機械兜底併入**（`fallbackMergeSubmissions`：去重+容量+臥室規則照常，不改寫），絕不靜默蒸發；消化日誌裡"提交了但門牌沒更新"會顯示 ⚠️ 狀態行。

**長期用戶防灌爆**：消化候選池按時近取上限（書房/用戶房/自我房各 20 條、閣樓按重要性 12 條）——prompt 不被老積壓撐爆。

**老用戶歷史回填（Bootstrap）**：老積壓不白攢，但**只走手動**——記憶宮殿 App「整理歷史記憶到門牌」按鈕，**每按一次清一小段（5 批）**，進度存 localStorage（`mp_plateBootstrapBatch_`）斷點續傳，隨時可停、下次接著清，全部清完打 `mp_plateBootstrapped_` 完成標記。不做自動觸發：上千條記憶的用戶不該在毫無預期時看到一長串回填批次。機制：四個門牌房間的歷史按**時間正序**分批（12 條/房/批）過整理 LLM——後面的批次帶更新的事實，合併語義自然 supersede。每房間歷史上限 240 條（超出丟最舊）；合併冪等，重複回填不翻倍；每次 LLM 嘗試 120s 硬超時。

**注入**：`injectMemoryPalace` 每輪純 IDB 讀出 → `char.roomPlatesInjection` → `buildCoreContext` 在印象檔案之後注入（受 `memoryPalaceEnabled` 把關防殘留）。注入框架把門牌定位為 **constraint 而非 topic**："你早已知道的背景，不要主動提起，只在相關時自然影響反應"——對應人腦背景知識"常在但低激活"的狀態。

**審計**：神經鏈接 app「門牌」標籤頁（`RoomPlatePanel`）可查看/改寫/刪除——蒸錯的事實一旦常駐會被自信地重複很久，必須有人工糾錯口。一鍵清空（wipe）會連門牌一起清。

**備份**：門牌與消化日誌都隨「設置-導出」全量備份走（v2 分片，導出裝配在 OSContext、還原在 `importFullData`，clear-and-add 語義）；門牌另隨記憶宮殿導出/導入遷移（`export.ts`，合併語義：同文本去重、尊重容量上限、條目重生成 ID）。

---

## 系統對比

| | 傳統日/月總結 | 向量化記憶宮殿 |
|---|---|---|
| **輸入** | 舊 MemoryFragment 批量遷移 | 實時聊天緩衝 → LLM提取 |
| **存儲** | 轉為 MemoryNode（橋梁） | IndexedDB + 向量 + 鏈接圖 |
| **檢索** | 無主動檢索 | 混合搜索 + 擴散激活 + 情緒啟動 |
| **輸出** | 遷移後融入新系統 | Markdown 注入 System Prompt |
| **仿腦** | 無 | 7腦區 + 衰減 + 鞏固 + 消化 + 反芻 |
| **狀態** | 遺留/遷移用 | **主力系統** |

## 關鍵文件索引

| 文件 | 職責 |
|------|------|
| `types.ts` | 所有類型定義 |
| `db.ts` | IndexedDB CRUD |
| `pipeline.ts` | 主編排（存入+檢索） |
| `extraction.ts` | LLM記憶提取 |
| `scenes.ts` | 本機切場景、打包成窗、場景標頭 |
| `perspectiveExtraction.ts` | 一次寫好幾個人各自的記憶（群聊、角色私聊） |
| `groupPipeline.ts` | 群聊整理（話題盒那一刻、群自己的水位線） |
| `vectorStore.ts` | 向量化+去重（存前定日期 `normalizeTime`、很像的問模型 `nearDup`） |
| `nearDuplicate.ts` | 0.80～0.90 的新記憶交給副 API 判斷 dup／same_event／new |
| `processedRanges.ts` | 手動區間總結整理過哪些、跟水位線一起算重疊 |
| `relativeTime.ts` | 相對時間換算：存前換成日期、召回補註、畫面補註 |
| `memoryTidy.ts` | 整理舊記憶的純邏輯：挑哪些、提示詞與解析、重複分群、合併出來的那條、事件盒日期 |
| `tidyRun.ts` | 整理舊記憶的跑法：背景掃描（分段、能停、接著跑）、收下、撤回、不是重複的清單；工作位也借給重整一段 |
| `redo.ts` | 照新寫法重整一段：挑舊記憶（這段寫的／同一天／對不準）、沒寫到的那段不封存、次數估計 |
| `redoRun.ts` | 照新寫法重整一段的跑法：看一眼（`planRedo`）、重寫＋封存＋記紀錄（`runRedo`） |
| `links.ts` | 鏈接構建 |
| `consolidation.ts` | 短期→長期晉升 |
| `hybridSearch.ts` | 向量+BM25融合 |
| `bm25.ts` | 關鍵詞搜索 |
| `activation.ts` | 擴散激活 |
| `priming.ts` | 情緒啟動+反芻 |
| `formatter.ts` | 輸出格式化 |
| `digestion.ts` | 認知消化 |
| `anticipation.ts` | 期盼生命週期 |
| `roomPlates.ts` | 房間門牌（情景→語義固化層，常駐注入） |
| `memos.ts` | 記事牆純邏輯：解析、已有記事清單、規則、召回挑選、提示詞段、約定的狀態（解析、守門、撤回、排序） |
| `memoStore.ts` | 記事牆讀寫：存一批（查重、replaces、向量）、補向量、已有記事 |
| `memoRecall.ts` | 記事牆召回：四條路、日期照故事時鐘、別條線標籤 |
| `memoWall.ts` | 記事牆畫面的純邏輯：分頁、篩選搜尋、分組、被換掉的那串、跳轉目標、手寫記在哪天、約定的小標與篩選、手寫的狀態 |
| `memoDraft.ts` | 私聊長按「記到記事牆」：請模型寫成一句的提示詞與解析 |
| `memoBackfill.ts` | 記事牆補齊過往：原文一段、現有記憶的提示詞與解析，挑記憶、分批、接著補、撤回的規劃 |
| `migration.ts` | 舊格式遷移 |

## 本輪召回修補（記憶鏈接）

聊天加號面板的「記憶鏈接」用於修補剛才回覆實際使用過的記憶：

- `recallReceipts.ts` 記錄每輪真正注入 prompt 的 memoryId；修補入口只讀取當前用戶消息之後最近的一張回執，沒有回執時不會退回上一輪。
- 獨立記憶可直接原地修改；命中 EventBox 任一節點時，會展開盒摘要、全部活躍子節點和全部歸檔子節點，歸檔狀態不影響編輯。
- 修補現場顯示獨立記憶日期、事件盒日期範圍及每個盒內節點日期；盒摘要置頂，其餘活躍/歸檔節點按日期排列，診斷 API 也會收到每個候選節點的日期。當前可靠粒度是“日”，不展示常作為佔位值的 12:00，以免偽造精確時分。
- 保存補丁後用當前 Embedding API 為同一 memoryId 重新生成向量，並同步已啟用的遠程向量庫。
- 記憶宮殿詳情頁與「記憶鏈接」共用 `updateStoredMemoryNode`：正文沒變時只保存 metadata、零 API；正文變化時才發起一次單條 Embedding 請求。Embedding 失敗不會先寫入新正文，避免文本與向量失配。
- 「？？？」診斷顯式使用 `ContextBuilder.buildCoreContext(char, user, false)`；調用前清空舊制記憶、月度總結、向量召回注入、房間門牌與 buff。候選材料只來自本輪迴執及其命中事件盒的完整結構，不會再次調用向量召回。
- 「？？？」保持引路者身份，但診斷回覆借用當前角色的語言節奏與措辭；面向人時使用“你”或用戶名，提及當前角色時使用角色名字，不把雙方稱作“用戶/角色”。歸檔節點明確標記“已歸檔，本輪未注入”。
- 引路者形象直接複用角色在小屋裡的 `sprites.chibi`；沒有配置 Chibi 時才顯示光點。形象下只標“？？？”，不把引路者寫成角色本人。
- 引路者的進場問候和過場文案按角色 `personalityStyle` 從本地固定文案中穩定選擇，不調用 LLM；只有用戶主動描述錯誤並請求排查時才調用主 API。
- 顯影動畫可在入口右上角設置中永久跳過，偏好保存在 `os_memory_repair_skip_animation`。
- 打開入口時先關閉聊天加號面板；退出整個記憶鏈接時再次清空面板狀態，保證落回聊天正文。線索編輯抽屜的關閉只返回本次修補現場，不會丟失診斷結果。

關鍵實現：`components/chat/MemoryRepairPortal.tsx`、`utils/memoryPalace/memoryRepair.ts`。
