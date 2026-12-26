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
- **列表結構不動**：世界分組、分組小標題、可收起、主角／配角分頁、分頁（沒分世界時一頁 6 張）都照舊。（2026-12-26 加了小卡與世界裡的「全部」，見下面那節）
- **延遲載入**：列表裡的卡等快滑進畫面（`rootMargin` 320px）才去讀圖，blob 令牌不會一進列表就全部從資料庫讀出來；看過一次就不再收回。設定頁的預覽直接讀。
- 只改神經鏈接列表；其他選角色的地方（切換聊天、群成員…）不動。

## 小卡與世界裡的「全部」（2026-12-26）

Liora：兩張大圖並排想多一個三張小卡的版本；世界裡照分組列，配角一組很多人沒問題，主角常常一人一組，一張卡一條小標題很浪費，要一個「All」。

- **卡的大小**：「主角／配角」那排最右邊一顆兩格的切換（兩條直槓＝大卡一排兩張，三條＝小卡一排三張），記在這台裝置（localStorage `soren_char_tile_layout_v1`，只存 `small`，沒存＝大卡）。小卡是同一個 `CharacterTile` 帶 `compact`：圓角小一號、「聊天中／下戲中」標籤小一號、名字照卡寬縮（字級下限 10.5cqw）、身份／簡介那條字級放大到 8.6cqw（不然三欄時太小讀不到）。新建空卡也有小卡。沒建世界時的分頁大卡一頁 6 張、小卡 12 張（`tilePageSize`）。
- **世界裡怎麼看**：展開的世界建了分組、而且這一頁的人分在兩塊以上（某組＋沒分組也算），世界條下面多一排篩選：「依分組」（原本，每組一條小標題，預設）、「全部 N」（攤平成一張表、沒有小標題，照分組順序排、主角在前配角在後）、每一組「名字 n」（只看那一組，沒分組的叫「其他」放最後）。只有一塊就不給篩選，照原本畫。
- **記在哪**：照「主角／配角」分頁 × 世界各記各的（localStorage `soren_world_list_filter_v1`，`{ "characters:<世界 id>": "all", "supporting:<世界 id>": "sec:<分組 id>" }`，依分組不存）。同一個世界主角那頁看全部、配角那頁照分組，互不影響。記的那組被刪了、或這一頁那組沒人，就回到依分組。
- 純邏輯 `utils/characterListView.ts`（測試 `utils/characterListView.test.ts`），分組照舊由 `utils/worldSections.ts` 的 `groupForSwitcher` 排好再切塊（`worldListBlocks`）。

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
| 純邏輯（卡的大小、世界裡的篩選與切塊） | `utils/characterListView.ts`（測試 `utils/characterListView.test.ts`） |
| 卡片、長按選單、新建空卡 | `components/character/CharacterTile.tsx` |
| 設定頁卡面、取景頁 | `components/character/CardFaceField.tsx` |
| 列表 | `apps/Character.tsx` |
| 欄位 | `CharacterProfile.cardImage`／`cardImageFrame`／`avatarCardFrame`（`types.ts`） |

- 首次使用引導的 `data-guide="sully-card"` 留在 Sully 那張卡上。
- 卡面圖跟頭像一樣是角色卡上的欄位，備份照舊跟著角色走（blob 令牌從序列化的文字裡收）。
- 順手修了 `FramedPhoto`：快取裡的圖在元件掛上之前就載完時，原本「換圖就歸零」會把量到的尺寸清掉、圖永遠透明；現在先看元素本身載完沒。羈絆紀念日小卡也受惠。
