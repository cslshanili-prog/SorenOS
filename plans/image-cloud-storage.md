# 圖片壓縮與雲端備份

> 2027-01-02，Liora：「要不要搞一個讓他們把圖傳到雲端備份的東西？把 App 裡的圖片搬到他們自己圖床」。評估後她選「先做壓縮和雲端備份」，同一天補了需求（見第 2 節）。
>
> 評估全文（選哪一家、費用、風險）：https://claude.ai/artifact/GmBNNrPpdLmMzV27Y1r1Js
>
> **狀態**：兩步都做完（2027-01-02）。沒有拿真的 Supabase 專案和 iPhone 真機試過，見文末。

## 1. 壓縮

生圖 API 回來的多半是原檔 PNG，一張 2～3 MB，以前原樣存。

- **新生成的圖**：`utils/imageGeneration.ts` 的 `parseImageResponse` 拿到就壓，所有生圖入口都從這裡過，不用各自改。標錯類型的（中轉站把 JPEG 放在 `b64_json`）照檔頭改對。
- **以前存的圖**：設置 → 備份與恢復 → 本地文件 →「壓縮舊圖片」，用戶自己按、確認過才跑（`utils/imageRecompress.ts`，畫面 `components/settings/ImageCompressCard.tsx`）。背景工作放模組層級，離開設置頁照跑，可以停、停了再按接著壓。
- **規矩都在 `utils/imageCompress.ts`**：同尺寸、JPEG 畫質 0.92；有任何透明像素、會動的 PNG、超過 1600 萬像素、省不到一成五的都留原檔；出錯一律留原檔。
- 舊圖**原地換內容、編號不變**（`DB.replaceBlobAsset`，跟「還在不在」同一個交易），引用它的地方一行都不用改。小於 200 KB 的不看；捏人部件、表情包、氣泡裝飾、像素小屋引用的不壓（`RECOMPRESS_EXCLUDED_STORES`）。
- 跟孤兒清理、「優化資源存儲」共用 `maintenanceLock`；備份、還原進行中不開工，中途開始備份會自己停。
- 存圖的檔名副檔名照真的格式寫（`utils/shareExport.ts` 的 `imageFileNameFor`），呼叫端寫死 `.png` 沒關係。

## 2. 雲端備份

Liora 2027-01-02 的要求：

- 做不做由使用者自己選；自己填 key、有「測試連線」。
- 一鍵搬上去；可以再搬回來。
- 「上傳後釋放本機空間（剩縮圖）」的開關。

做法（第一家接 Supabase Storage，Cloudflare R2 排第二，Imgur 不做）。純邏輯都在 `utils/imageCloud/`，畫面是設置 → 備份與恢復 → 雲端 →「圖片雲端備份」（`components/settings/ImageCloudPage.tsx` 全螢幕頁，入口卡 `ImageCloudEntry.tsx`）：

- **編號不換成網址**。圖片都存在 `blob_assets`、欄位只放 `blobref:` 編號，讀取都過 `utils/blobStore.ts`，雲端接在這一層，換供應商或搬回來都不用改資料。
- **本機只剩縮圖的那幾列帶 `thumbOf`**（`{ dest, path, size, type }`：哪個專案哪個桶、檔名、原圖多大）。沒有新資料表、沒有升資料庫版本。換成縮圖、搬回來只走 `DB.swapBlobAssetForThumb`／`putBackBlobAssetOriginal`，`replaceBlobAsset`（壓縮舊圖片）不收縮圖。
- **兩種讀法**：列表、頭像這些平常的畫面走 `blobStore`，只讀本機、不連網；點開大圖、存圖、給模型看圖、導出單張走 `originalStore`（`getBlobForRef`、`resolveRefToDataUrl`、`useOriginalImageUrl`、`TokenImg` 的 `original`）。**新的「看大圖」畫面要帶 `original`，新的「整批掃圖」背景工作要用 `getLocalBlobForRef`**，不然會把整個雲端抓下來。
- **抓不到原圖就用縮圖頂著**（`original.ts`）：提醒一次、接下來一分鐘不再試；抓過的留 40 MB 在記憶體，聊天每輪重送同幾張圖不用重新下載。
- **釋放只動照片**（`photoRefs.ts` 的 `collectImageRefs`）：聊天、相簿、朋友圈、見面生成的圖；頭像、桌布、圖示、立繪、表情、小屋一律留原圖。同一張圖兩邊都用到就當要留的；後來才拿去當頭像的，下次跑會自己搬回原圖。小於 150 KB 的、縮了省不到三成的不動；縮圖長邊 960。
- **先讀回來、一個位元組都不差，才把本機換成縮圖**；一次一張，跟壓縮、孤兒清理共用 `maintenanceLock`，備份還原進行中不開工。
- **搬上去**（`job.ts` 的 `runImageCloudSync`，模組層級、離開頁面照跑、能停能接著傳）：先跟雲端對清單，缺的才傳，三張一起；斷線、太忙自己再試兩次，額度用完、key 不對、專案被暫停整批停下並講原因。哪些傳過記在 `assets` 的 `image_cloud_index_v1`，弄丟了照雲端清單重建。
- **搬回來**（`runImageCloudBringBack`）：先關掉釋放開關再搬；本機整張不見、還有地方在用的也補回來；雲端那份留著。
- **自動備份**（`auto.ts`，OSContext 掛一次）：App 開著每 5 分鐘看有沒有新圖；沒有新圖也一天對一次清單，早點發現連不上。失敗隔半小時再試，同一個原因只講一次。
- **手機刪圖，雲端不跟著刪**（手機資料出事時雲端那份還在）。只會刪自己傳過、後來換了副檔名的舊檔。
- **還有照片只剩縮圖時，不能換專案或桶、不能中斷連線**，要先搬回來。
- **備份檔**：連線設定（含 key，跟現有的其他 key 一樣）在 `imageCloudConfig`，圖片那一格帶 `thumbOf`；還原到新手機直接接得上，本機已經有原圖的不會被縮圖蓋掉。

Supabase 這邊查證過的（2027-01-02，官方文件與 `@supabase/storage-js` 2.121 原始碼）：

- 新式的 key（`sb_publishable_`）只能放 `apikey` 標頭，放進 Bearer 會被擋；舊的 anon 兩個都要帶。secret／service_role 一律不收。
- 桶是不公開的，設定頁給一段可以重跑的 SQL（開桶＋anon 對這個桶的讀、寫、改、刪四條規則）。拿到 key 的人就讀得到這個桶，所以備份檔不要給別人。
- 免費方案一週沒什麼動靜會被暫停（一年內可恢復）；額度用完時上傳和下載都會回 402。

## 3. 還沒試過的

- 真的 Supabase 專案：只用照官方端點寫的假伺服器跑過（含 CORS 預檢、`FormData` 上傳）。
- iPhone 真機：切到背景時上傳會中斷，回來會再試；沒在真機上看過。
- 第二家（Cloudflare R2）還沒做。
