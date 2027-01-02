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

## 相關的檔

- `utils/localStorageStats.ts`：量每一格多大、併成看得懂的名字（新的大戶加進 `LABELS`）。設置 →「備份與恢復」／「使用情況」的「小設定區」、存不住時的錯誤記錄、彼方排障快照都用它。
- `utils/localSettingsCleanup.ts`：開 App 時清走放錯地方的（舊的音樂快取、歌詞、生圖暫存清單裡的整張 base64）。

## 測試時留意

`settledStorage` 會把「剛寫完 5 秒內、內容變回以前看過的樣子」當成被瀏覽器退回。測試要清空排程請從調度器清（`reconcile([])`），不要直接 `localStorage.removeItem`。
