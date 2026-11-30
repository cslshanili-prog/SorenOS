# 神經鏈接卡面（2026-11-30 做完）

Liora 拿一張「圖片當主視覺、名字壓在圖上」的卡片參考圖，要神經鏈接的角色列表改成這種呈現方式（不照圖設計、不要 SSR 那些字樣）。

## 定案

- **一排兩張、直式 2:3**。圖片鋪滿整張卡，底部一段漸層，名字大字壓在上面（襯線字），底下一條半透明膠囊寫 `charSubtitle`（身份・簡介）。
- **用哪張圖**（`utils/characterTile.ts` 的 `tileImage`）：卡面圖（`cardImage`，可選）＞頭像；都不是圖（空的、emoji）就畫漸層底＋名字第一個字當淡淡的大字，漸層照名字挑（`fallbackGradient`，同一個人每次一樣）。
- **取景**：卡面圖存 `cardImageFrame`、拿頭像當卡面時存 `avatarCardFrame`，兩格分開，換卡面圖不會弄亂頭像的取景。取景、拖動、兩指縮放跟羈絆紀念日小卡同一套：`utils/bond/photoFrame.ts`＋`components/bond/FramedPhoto.tsx`。
- **名字字級**（`nameFontCqw`）：卡片開 CSS container（`container-type: inline-size`），字級用 `cqw`，跟著卡寬縮放。短名字大（上限 19cqw）、長的縮（下限 9cqw）、最多兩行。英文照單字換行、不從字中間切開（最長那個字要放得下一行）；中文超過 6 個字分兩行。
- **狀態**：正在聊的那位外框發光＋右上「聊天中」（框畫在卡片裡面，列表頂端才不會切掉）；下戲中的整張變灰＋左上「下戲中」。
- **刪除改長按**：卡上不再有 ×。點一下進設定頁；長按（480ms，手指移動超過 10px 就不算）或滑鼠右鍵跳置中小選單：打開設定／去聊天／刪除…／取消。刪除照舊走原本的確認框。
- **新建**是列表最後一張虛線空卡（分世界顯示時照舊是底下一條虛線按鈕，因為新角色還沒有世界）。
- **列表結構不動**：世界分組、分組小標題、可收起、主角／配角分頁、分頁（沒分世界時一頁 6 張）都照舊。
- **延遲載入**：列表裡的卡等快滑進畫面（`rootMargin` 320px）才去讀圖，blob 令牌不會一進列表就全部從資料庫讀出來；看過一次就不再收回。設定頁的預覽直接讀。
- 只改神經鏈接列表；其他選角色的地方（切換聊天、群成員…）不動。

## 設定頁「卡面」

角色設定頁最上面（別名／身份／簡介之前）一塊「卡面」（`components/character/CardFaceField.tsx`）：

- 左邊是這張卡現在的樣子（同一個 `CharacterTile`，`noMenu`），點了開取景。
- 「上傳卡面圖」：跟頭像同一條路（`processImage` 最寬 1600 → `migrateDataUrlToRef` 存成 blob 令牌），上傳完直接開取景。
- 「調整取景」：全螢幕頁，中間一個 2:3 的框、框外變暗，拖動、兩指、滾輪或拉桿縮放，「置中」回預設；下面 34% 用虛線標「名字和簡介在這裡」。
- 「拿掉卡面圖，改用頭像」。

## 程式

| 東西 | 位置 |
|---|---|
| 純邏輯（用哪張圖、名字字級、漸層） | `utils/characterTile.ts`（測試 `utils/characterTile.test.ts`） |
| 卡片、長按選單、新建空卡 | `components/character/CharacterTile.tsx` |
| 設定頁卡面、取景頁 | `components/character/CardFaceField.tsx` |
| 列表 | `apps/Character.tsx` |
| 欄位 | `CharacterProfile.cardImage`／`cardImageFrame`／`avatarCardFrame`（`types.ts`） |

- 首次使用引導的 `data-guide="sully-card"` 留在 Sully 那張卡上。
- 卡面圖跟頭像一樣是角色卡上的欄位，備份照舊跟著角色走（blob 令牌從序列化的文字裡收）。
- 順手修了 `FramedPhoto`：快取裡的圖在元件掛上之前就載完時，原本「換圖就歸零」會把量到的尺寸清掉、圖永遠透明；現在先看元素本身載完沒。羈絆紀念日小卡也受惠。
