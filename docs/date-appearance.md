# 見面 · 畫面美化

見面設定 →「畫面美化」。設定存在角色的 `dateAppearance`（`types.ts` 的 `DateAppearance`），跟著角色走；沒設的項目一律照原本的樣子，舊用戶打開不會變。

邏輯都在 `utils/dateAppearance.ts`，介面是 `components/date/DateAppearanceSettings.tsx`，套用在 `components/date/DateSession.tsx`。

## 各項怎麼生效

| 項目 | 欄位 | 怎麼套 |
|------|------|--------|
| 底圖 | `dateBackground`（原有，blobref 令牌） | 照舊 |
| 遮罩濃度 | `backgroundDim` 0–100 | 沒設：原本的樣子（底圖 30% 糊在後面，閱讀區蓋深色 80%／淺色 90%）。設了：底圖 100% 顯示，閱讀區蓋一層這個濃度的遮罩（深色黑、淺色米白） |
| 底圖模糊 | `backgroundBlur` | 只在設了遮罩後才出現，預設模糊 |
| 字級 | `fontSize` 14–24 | 角色正文 `.date-line` 用這個字級，你說的話 `.date-line-user` 小兩級；預設 18 不存 |
| 字色 | `colors.light` / `colors.dark`，各有 `dialogue`、`narration` | 深淺兩套各記各的，設定頁改的是目前這套。只收 `#rgb`／`#rrggbb` |
| 裝飾卡片墊深色底 | `decorationDarkCard` | 只在淺色模式生效：裝飾 iframe 外面包一塊深色圓角底，iframe 裡也照深色模式的預設字色 |
| 自訂 CSS | `customCss` | 過 `scopeDateCss` 後注入，見下 |
| 跳轉鈕 | `scrollNav`：沒設＝捲動時出現、`always` 一直顯示、`off` 不要 | 見下「跳轉鈕」 |

字級、字色產生的 CSS 掛在 `.date-root` 底下（兩個 class 的權重），蓋得過 Tailwind 的單一 class；用戶自訂 CSS 排在它後面，同權重時用戶的贏。

## 自訂 CSS 的範圍

- `.date-root` 只包見面畫面本身（底圖、選單鍵、閱讀區、輸入框）。見面設定、換模型面板、彈窗都放在 `.date-root` 外面，用戶寫壞了也還能回設定頁改回來。
- `scopeDateCss` 把每條選擇器都加上 `.date-root`：`p{}` → `.date-root p{}`；`:root`／`html`／`body` 開頭的換成 `.date-root` 本身；已經寫了 `.date-root` 的不動。`@media`／`@supports`／`@container`／`@layer` 往裡限定，`@keyframes`／`@font-face` 原樣。註解先拿掉。
- 上限 5 萬字。
- 裝飾 iframe 是獨立文件，自訂 CSS 管不到裡面（只能管外框 `.date-decoration-card`）。
- 裝飾 iframe 只在離畫面一個螢幕高以內才掛，捲到三個螢幕高以外就拆掉、留一塊一樣高的空位（`.date-decoration-holder`，iframe 本身還是 `.date-decoration`）；iframe 裡的頁面不自己捲動（`overflow:hidden`），手指在卡片上滑也是捲整頁。
- 卡片裡你點開、收起、勾選過的區塊（`<details>`、勾選框、卡片腳本換 class／style）和捲到哪，卡片會自己記下回報，生成中換下一份、落進列表、拆掉再掛回都照它擺（`utils/decorationCardState.ts`，[`plans/date-performance.md`](../plans/date-performance.md) 第 8 節）。
- 每則訊息的顯示結果（顯示正則、拆裝飾、觀測塊、分段）算一次就記住（`utils/dateDisplayCache.ts`），訊息列表也記住、只在會改變畫面的值變了才重畫：串流每冒一段字、輸入框每打一個字不會整串重算。`{{random}}`、`{{time}}` 這類巨集因此畫出來就定了（跟 ST 一樣），不會每次重畫都變、把卡片拆掉重建（2026-12-11：以前 40 則帶卡片的見面打 20 個字要重建 439 個 iframe）。正則看深度（minDepth／maxDepth）時，新訊息進來才重算舊的。
- 閱讀區只往上下捲（`overflow-x-hidden`），正文行（`date-line`、`date-line-user`）帶 `min-w-0` 和 `overflow-wrap:anywhere`：一長串「——」或網址這種斷不開的字會自己折行，不會把整頁撐寬、上下滑時跟著左右跑（2026-12-11）。自訂 CSS 別把正文設成 `white-space: nowrap` 或固定寬度。

## 可用的 class

清單在 `DATE_CSS_HOOKS`，設定頁「可用 class」顯示的就是它，要加鉤子兩邊一起改：

| class | 是什麼 |
|-------|--------|
| `.date-root` | 整個見面畫面；同時帶 `.date-theme-light` 或 `.date-theme-dark` |
| `.date-background` | 底圖 |
| `.date-reading` | 閱讀區（可捲動那塊，遮罩也在這） |
| `.date-opening` | 還沒開始對話時顯示的開場 |
| `.date-emotion-line` | 左上角那行當下情緒（點開看完整列表） |
| `.date-message`（＋`-ai`／`-user`） | 一則訊息 |
| `.date-line` | 角色正文的每一行；台詞再帶 `.date-line-dialogue`，旁白帶 `.date-line-narration` |
| `.date-line-user` / `.date-line-name` | 你說的話／後面那個名字 |
| `.date-decoration-card` | 裝飾卡片外框 |
| `.date-photo` | 拍下這一刻的照片（`figure`，圖片下面一行鎖臉說明） |
| `.date-reply-tags` / `.date-reply-trace` | 回覆上面那行 #／字數／時間／預設，和展開的思考過程、原文 |
| `.date-observe-card` | 觀測協議開著時每則回覆上方的觀測卡片（只在內建規則下出現，見 `docs/date-observe.md`） |
| `.date-live-reply` | 開了串流時，生成中那一塊；裡面還在寫的裝飾卡片外框多一個 `.date-decoration-live` |
| `.date-jump-latest` | 生成中往上捲時底下那顆「回到最新 ↓」 |
| `.date-scroll-nav` / `.date-scroll-nav-btn` | 右側跳轉鈕那排／其中一顆，`data-dir` 是 `top`／`prev`／`next`／`bottom`（例：`.date-scroll-nav-btn[data-dir="top"]`） |
| `.date-input-bar` / `.date-input` | 輸入框外殼／輸入框 |
| `.date-reply-drafts-button` / `.date-reply-drafts` / `.date-reply-draft` | 「幫我回覆」：輸入框左邊的燈泡／輸入框上方的草稿條／條裡的一個草稿 |
| `.date-direct-empty` | 直接見面、還沒人開口時閱讀區那段「TA 就在你面前」 |

原本的底色、遮罩是 Tailwind class 或 inline style，要蓋得加 `!important`。

選見面方式的票券頁（`DateEntryPage`，class 前綴 `date-entry`）在進見面畫面之前，不在 `.date-root` 裡，自訂 CSS 管不到；它的底圖跟著見面的底圖走，沒設就用內建的雨窗。

## 跳轉鈕

閱讀區右側一排四顆：最頂端、上一則、下一則、最底部（2026-12-29，Liora）。算法在 `utils/dateScrollNav.ts`（純邏輯，`dateScrollNav.test.ts`），畫面在 `components/date/DateScrollNav.tsx`，見面畫面和見面記錄的閱讀頁都有。

- 一則＝閱讀區裡的 `[data-date-msg-id]`，你說的、角色說的都算；生成中那塊（`date-live-reply`）也算一則。
- 「讀到哪」是閱讀區頂端往下 `padding-top` 那條線（選單鍵、演員列蓋住的那段不算），跳到一則＝把那則的開頭對齊這條線。
- 上一則：線上方最近的一則；正在讀一則長回覆的中間，先回到這則的開頭。下一則：線下方最近的一則；後面沒有了就到底。
- 最頂端是已經載入的最上面，再早的照舊按「加載更早見面記錄」。
- 最底部（或下一則到底）在見面畫面走「回到最新」那套：捲到底、接著跟著生成中的字；往上跳之前先叫 `useStickToBottom` 的 `detach`（平滑捲動剛起步還在底部附近，一秒內不因此又跟上去）。
- 捲動時出現：手指或滾輪捲了才冒出來，停 2.5 秒收起；跟著生成中的字自動捲不算。內容沒比畫面高就不出現；選單打開時收起。「一直顯示」時閱讀區右邊的內距從 2rem 加到 3rem，按鈕不壓字。

## 預覽

設定頁上方的小預覽用同一套 class，草稿裡還沒存的 CSS 也套上。設定頁的樣式不在 `.date-root` 裡，不受影響。
