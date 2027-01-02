# 小設定區（localStorage）

瀏覽器給每個網站兩塊放資料的地方：

- **資料庫（IndexedDB）**：聊天、角色、圖片都在這，上限跟著裝置容量走。
- **小設定區（localStorage）**：排程、API、外觀這類設定。固定很小：iPhone（WebKit）約 5 MB、一個字算 2 位元組，實際大約 250 萬字；Chrome 系約 10 MB。

小設定區滿了，新的設定存不住。iPhone 上更難發現：`setItem` 當下收下、不報錯，過一下整格退回原本那份。2027-01-02 網友回報「新角色的主動消息設了等於沒設」就是這類症狀（對方那台是不是真的滿了，沒有證實）。

## 規矩

1. **不放圖**。圖一律存成 `blobref:` 令牌。`migrateDataUrlToRef` 存失敗時會把整段 base64 原樣還回來，要寫進 localStorage 之前先看 `startsWith('data:')`：是的話不寫，並跟用戶說沒存成。
2. **不放快取**。能重抓的東西放 `utils/cacheDb.ts`（自己一個庫 `SorenCache`，不進備份；讀寫都不拋錯）。音樂 API 回應和歌詞 2027-01-02 搬過去，新的一種快取加一張 store、版本加一。
3. **排程這類「存不住就等於沒設」的，走 `utils/settledStorage.ts`**：存不進去或被退回就用記憶體那份，資料庫另外留一份，開 App 先 `restore()` 再 `onTrigger`／`reconcile`。現在用它的是主動消息、彼方、家園。資料庫那份的 id 登記在 `SCHEDULE_BACKUP_ASSETS`，匯出備份會跳過。
4. 會一直長的清單要有上限。
5. **背景會自己重跑的事（定時 tick、輪詢），「做過了」不能只記在這裡。** 存不住等於沒記，下一輪又做一次：2027-01-02「聊完想一想」每 30 秒打一次 API、連打三十幾次，「即時對話沒能完成」每分鐘洗一條。
   - 會打 API 或會跟用戶說話的，做之前（或收尾時）`markDone(id)`、讀清單時用 `isDone(id)` 濾掉（`utils/doneMarks.ts`：記憶體一份、資料庫一份）。id 帶那一次特有的時刻或 uuid。現在用它的是聊完想一想、即時對話的待收、延遲自動回覆。能認出「沒有新東西」的再擋一層：聊完想一想記到哪一則訊息為止，沒有人再說話就不想第二次。
   - 次數上限、計數這類，記憶體留一份、讀的時候算進去（日程自動生成一天兩次、記憶消化每 50 輪、私下找人一小時上限、朋友圈排程）。

## 相關的檔

- `utils/localStorageStats.ts`：量每一格多大、併成看得懂的名字（新的大戶加進 `LABELS`）。設置 →「備份與恢復」／「使用情況」的「小設定區」、存不住時的錯誤記錄、彼方排障快照都用它。
- `utils/settledStorage.ts` 的 `noteStorageTrouble`：發現存不住時在錯誤記錄留一筆（同一個來源一次開著只記一次），附上最大的幾格。
- `utils/localSettingsCleanup.ts`：開 App 時清走放錯地方的（舊的音樂快取、歌詞、生圖暫存清單裡的整張 base64）。

## 測試時留意

`settledStorage` 會把「剛寫完 5 秒內、內容變回以前看過的樣子」當成被瀏覽器退回。測試要清空排程請從調度器清（`reconcile([])`），不要直接 `localStorage.removeItem`。

`doneMarks` 的記號跨用例不會清，用固定時刻、固定 uuid 的測試在 `beforeEach` 叫 `__resetDoneMarks()`（私下找人另有 `__resetSideMemory()`）。
