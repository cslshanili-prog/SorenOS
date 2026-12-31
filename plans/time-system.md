# 時間系統：曆法掛世界、時鐘掛聊天線、時區給真實世界

> 狀態：**定案（Liora 2026-11-17）**，第 1～3 批做完（見第 7 節），第 4 批（日曆顯示）併進 `plans/calendar.md` 的第 1 批。三層怎麼拆、身份卡只留時區、架空曆法用「輕的」都照這份。兩個先修掉的 bug（時間感知關掉還精確到分、見面自定義時間不生效）在 #226、#229，不在這份的範圍。

## 1. 為什麼改

現在跟時間有關的設定全在神經鏈接的角色卡上，三個開關各管一截：

| 開關 | 管什麼 | 問題 |
|---|---|---|
| 聊天時間感知強化（`timeAwarenessEnabled`） | 「現在幾點」「距上次多久」 | 以前關了戳還在（#226 修掉） |
| 自定義時區（`customTimezone*`） | 角色那邊幾點 | 沒問題，但架空世界用不上 |
| 線下時間感知（`dateTimeAwarenessEnabled`） | 見面要不要帶時間 | 跟見面的「時間模式」疊在一起，兩個開關管同一件事 |

缺的東西：

- **架空時間線**：第三紀元 3019 年這種，現在只能寫在世界觀文字裡，提示詞的「現在是」照樣報公元 2026。
- **私聊的自定義時間**：見面有「真實／自定義 × 流動／靜止」，私聊沒有。
- **身份卡的時區**：你玩的身份在國外，時差和節假日現在只能拿設備時間算。

## 2. 定案：三層

把「時間」拆成三層，各掛在它該屬於的東西上。判斷一個設定該放哪，問一句：**這是「這個世界」的事、「這條對話」的事、還是「這個人」的事？**

### 2a. 曆法（時間線）掛在世界上

- 存在神經鏈接的「世界」（`CharacterGroup`）上，一個世界一條；沒分世界的角色就是現實曆法。
- 同一個世界裡的角色和身份卡**全部跟著走**，不用各選。理由：同一條線上的兩個人不可能活在兩條時間線，身份卡自己能選的話就會出現角色在第三紀元、你在公元 2026 同場聊天。
- 「輕的」架空曆法＝**對現實時間的重映射**，不自訂一年幾個月：
  - 一個對應點：現實 `2026-11-17 00:00` ＝ 時間線裡的 `3019-03-25 00:00`
  - 年份怎麼寫：`第三紀元 {年} 年`（`{年}`、`{月}`、`{日}` 幾個佔位）
  - 底下照公曆跑，日曆格子、日程 key、星期全部不動，只換顯示和提示詞裡的「現在是」
  - 真要十三個月的曆法再說，先不做
- 世界選了架空曆法，時區那格收起來（架空世界沒有時區這回事）。

### 2b. 時鐘（現在幾點）掛在聊天線上

- 就是見面已經有的那套（`DateStoryTime`：真實／自定義 × 流動／靜止＋起始時間），私聊**照搬同一份型別和同一個 util**（`utils/dateStoryTime.ts` 改名成通用的），別再造一套。
- 放在**聊天設定**，不是神經鏈接。它是「這條線現在幾點」：同一個角色對你的主線、對另一張卡的線，可以各停在不同時刻。欄位跟著線走，記進 `utils/chatLine.ts` 的清單。
- 「真實」＝跟著世界的曆法和時區；「自定義」＝從填的時間起，流動或靜止。填的時間照世界的曆法寫（架空世界就填 3019-03-25）。
- 跟見面的關係：見面那份照舊是「這場故事」的；私聊這份是「這條線」的。見面沒設就跟私聊的走，設了以自己的為準。

### 2c. 時區只給真實世界

- 角色的 `customTimezone*` 留在神經鏈接，照舊。
- **身份卡加「所在地（時區）」**，只有這一項。用來算你跟角色的時差、你那邊的節假日。沒設就跟設備。
- 世界上原本就有 `timezone` 覆蓋成員的設計（家園的 `WorldProfile.timezone`）；神經鏈接的 `CharacterGroup` 也加同一個，家園之後讀它，別留兩套。
- **2026-12-01 改**：神經鏈接的世界時區不再蓋過成員，改成預設值（角色自己設的 ＞ 世界的），因為同一個世界的人可能四散各地。見 [`location-weather.md`](./location-weather.md)。家園的照舊。

### 2d. 時間感知改三檔，留在神經鏈接

「聊天時間感知強化」是「這個角色對時間敏不敏感」，性格級的，留在角色卡，但從開關改成三檔：

| 檔 | 現在幾點 | 距上次多久 | 歷史時間戳 | 節假日 |
|---|---|---|---|---|
| 精確（默認） | 到分 | 給 | `[2026-11-16 23:41]` | 給 |
| 粗略 | 只有日期＋早中晚 | 只到「幾天」 | 只標日期 | 給 |
| 不知道 | 不給 | 不給 | 不標 | 不給 |

舊的布林值：`true`／沒設 → 精確，`false` → 不知道。

「線下時間感知」併掉：見面的時間模式加一檔「關閉」就是它。舊的 `dateTimeAwarenessEnabled === false` 載入時搬成那一檔。

## 3. 提示詞怎麼讀

所有「現在是」只從一個地方拿：`resolveClock(char, line, persona)` 之類的一個函式，回「這條線現在是幾點、照哪個曆法寫、時區是什麼」。順序：

1. 這條線（或這場故事）的時鐘：自定義就用它
2. 否則世界的曆法＋時區（角色自己的時區當退路）
3. 寫出來的字串照曆法：現實就是現在那樣，架空就「第三紀元 3019 年 3 月 25 日 03:00」

歷史訊息的時間戳、距上次多久、節假日，照 2d 的檔位決定給不給；給的話也照同一個曆法寫。`docs/character-timezone.md` 那兩把尺的規矩不變：給角色看的照角色（世界）那邊，給你看的照設備。

節假日只在現實曆法下有；架空曆法沒有節假日（之後想做「世界自己的節日」是另一回事）。

## 4. 介面放哪

| 設定 | 放哪 |
|---|---|
| 時間線（新增／編輯／刪除、對應點、年份寫法）、世界時區 | 神經鏈接 → 世界管理（`CharacterGroup` 編輯頁），全螢幕 |
| 聊天的時鐘（真實／自定義、流動／靜止、起始時間） | 聊天設定 |
| 見面的時鐘 | 見面設定（現狀），加「關閉」 |
| 時間感知三檔、角色時區 | 神經鏈接 → 角色編輯（現狀的位置） |
| 身份卡所在地 | 身份卡編輯 |

**日曆不放時間的設定。** 日曆是看「發生了什麼」，時鐘是「這條線的規則」。日曆可以**顯示**：每個人卡片上寫「他那邊現在幾點」（世界曆法＋時區算出來），架空世界的日期用那個世界的年份寫法標。日程搬進日曆、全員一起看、跟身份卡並列，是另一份計劃的事，開工前再寫。

## 5. 分批

1. **時間感知三檔＋線下開關併進時間模式**：改開關、搬舊值、提示詞照檔位給。最小的一批，先讓 #226 修的東西有個乾淨的落腳點。
2. **私聊的時鐘**：型別和 util 通用化、聊天設定加那一節、跟著線走。
3. **世界的曆法＋時區、身份卡所在地**：資料結構、世界管理頁、`resolveClock`、提示詞全部改成從它拿；家園讀同一份。
4. **日曆顯示**：日曆那份定了（`plans/calendar.md`），併進它的第 1 批（雙時間、架空曆法照曆法寫）。

每批做完給 Liora 看一次再合。

## 6. 待確認（Liora 2026-11-17 都定了）

- **架空曆法下的星期**：默認不寫，時間線上給一個開關要不要顯示。
- **見面沒設時鐘時跟私聊的走**：跟，少設一次；見面自己設了以自己的為準。
- **架空曆法上雲**：第 3 批先不動雲端，主動消息、即時對話照現實報時（fire pack 照舊只帶 `tzId`），本機收件後也不換算。之後要上雲再補對應點和年份寫法。
  - **2026-11-30 補上**：fire pack 多帶 `timeline`，雲端照世界的曆法寫「現在是」、不報現實節日（見第 7 節「雲端照聊天的時鐘」）。

## 7. 實況

### 第 1 批（2026-11-17 做完）：時間感知三檔＋線下開關併進時間模式

- **檔位**在 `utils/timeAwareness.ts`：`resolveTimeAwareness(char)` 讀（新欄位 `timeAwareness` 優先，沒有就舊布林 `false` → 不知道、其餘 → 精確）、`timeAwarenessPatch(level)` 寫（新欄位＋舊布林一起，none → false）、`hasTimeAwareness` 取代原本到處寫的 `timeAwarenessEnabled !== false`。雲端 tool_pack 照舊只收布林，**粗略在雲端等於精確**（主動消息、即時對話到點報時仍到分）。
- **粗略那檔長什麼樣**：核心上下文「現在是 2026年11月17日 週二 下午」沒有幾點幾分（`coarseNowText`）、實時感知那段的時間行同樣（`buildFullContext` 的 `coarseTime`）、日程注入不報鐘（`includeClock` 只在精確給）、距上次多久不滿一天不提、滿了只說「大概 N 天」（`interactionGapNote` / `getTimeGapHint` 的 `coarse`）、歷史時間戳只標日期 `[2026-11-16]`（`buildMessageHistory` 的 `timestampDetail`）、私聊裡帶的群聊片段同樣只標日期；節假日照給。
- **線下開關併掉**：`DateStoryTime.source` 多一種 `'off'`，見面設定的「時間來源」是真實／自定義／關閉；關閉時 `makeDateClock` 回一個 `off: true` 的時鐘（`storyClock()` 取「真的在走的故事時鐘」、`isDateTimeOn()` 判要不要帶時間），提示詞不帶時間、記錄不標時間戳、本輪末尾不寫幾點、自訂預設的 `time` 佔位是空的。舊的 `dateTimeAwarenessEnabled === false` 不搬資料：`isStoryTimeOff` 照關閉處理，見面設定顯示成「關閉」，改過一次來源就把舊開關清掉。角色編輯、配角編輯上那個開關拿掉了，提示文字指去見面設定。完結故事時「關閉」也跟著留給下一場（`nextStoryTimeAfter`）。
- 測試：`utils/timeAwareness.test.ts`、`utils/dateStoryTime.test.ts`「時間來源關閉」那組。

### 第 2 批（2026-11-17 做完）：私聊的時鐘

- **存哪**：`CharacterProfile.chatTime`，型別就是見面那個 `DateStoryTime`（真實／自定義 × 流動／靜止＋起始時間），跟著線走（`chatLine.ts` 的 `LINE_STATE_FIELDS`）。沒設＝真實＋流動。私聊沒有「關閉」那檔（角色要沒時間概念是角色卡的時間感知「不知道」），存成 off 也當沒設。
- **時鐘**：`utils/dateStoryTime.ts` 把「一份設定 → 時鐘」抽成 `clockFromTime`，見面的 `makeDateClock` 和私聊的 `makeChatClock` 都用它。
- **提示詞**：`buildSystemPromptParts` 算一次 `makeChatClock(char)`：核心上下文的時間塊照它說「現在是」並附那句話（`buildTimeAwarenessBlock` 的 `now`／`clockNote`）；實時那段不再報時、不報節日；用戶節假日那行自定義時不給（真實＋靜止照給）；日程照真實的今天讀，但「現在哪個時段」照時鐘。歷史：`chatHistoryTimeOptions` → `buildMessageHistory` 的 `mapTimestamp`，整條線一把尺換算、距離上次照換算後的算；靜止的不標時間戳、不算距離。雲端兩條路（fire pack、即時對話）照現實，不看這個。
- **見面跟私聊**（第 6 節定的）：`effectiveStoryTime` 在故事和角色都沒設時回 `char.chatTime`；見面設定顯示「沒另外設，跟著私聊的時間走」，在那裡改了就是自己的，有「改回跟著私聊的時間」。完結時見面沒自己設就什麼都不留，下一場照樣跟私聊。
- **介面**：欄位抽成 `components/common/TimeModeFields.tsx`（見面多一檔關閉），聊天設定加「時間 (TIME)」一節（`components/chat/ChatTimeSettings.tsx`），草稿跟著頁面按「完成」才存（2026-12-27 起存的時候不再改起算點，改動都是一段，見下面「只有一個時間」）。
- 電話 2026-12-26 接了（照這條線的私聊時鐘，見下面「電話的時間」）；群聊 2026-12-24 接了（自己一把時鐘，預設跟著成員的私聊，見下面「群聊的時間」）。
- 測試：`utils/dateStoryTime.test.ts`「私聊的時鐘」那組。
- 角色私聊（`pair~A~B`）也有自己的時鐘（2026-12-12）：存在那一對的設定、`utils/pairSettings.ts` 的 `pairClockFor`，見 `plans/persona-line-batch6.md`「這段私聊的時間」。2026-12-23 起沒設＝跟著兩人跟你私聊的時鐘（`pairTimeSource`：只有一位設了跟那位、都設了跟比較早的、都照現實才照現實；也能指定跟誰或自己設），見同一份「時間跟著角色」。

### 只有一個時間（2026-12-27，網友回報看不懂）

以前自定義那格是最早填的起點，底下另寫一行「現在是」（連同跳轉、流動走掉的），兩個時間看不出以哪個為準；改那格要按「完成」底下才變，切「靜止 → 流動」還會把時間打回舊起點（跳過的幾十次全白跳）。

- **欄位**（`components/common/TimeModeFields.tsx`）：自定義只有一格「現在是」＝這一刻故事裡是幾點（`timeModeView`，照 `clockFromTime` 這一刻那一段），流動的每 30 秒走一格，改到一半不被走動的時間蓋掉、失焦才算。來源、流動那兩排也照這一刻那一段顯示（切回真實過的就是真實）。
- **怎麼改**（純邏輯 `utils/timeModeEdit.ts`）：改「現在是」＝從現在起變成填的時間；切流動／靜止＝從現在的時間接著走；真實→自定義＝從現在的時間開始；自定義→真實＝從現在起照現實（停著就停在現實的現在）。**起點（source／flow／customStart／anchorAt）不動**，在 `jumps` 加一段 `kind: 'setting'`（切回真實是 `kind: 'real'`），跟時間跳轉同一套分段，之前的訊息照原本的時間，紀錄裡寫「在時間設定裡改了時間」「切成靜止」「切回真實」、能撤回；「跳過幾次」不算這些（`jumpCount`）。同一次打開設定改出來的段（`keepJumpIds` 以外的）再改就併成一筆，改回原樣就不留。
- **時鐘**：`clockFromTime` 的 `frozen`／`custom` 照這一刻那一段（`timeJump.ts` 的 `activeJump`；`kind: 'real'` 的段不算故事時間）；`followsRealNow` 判這一刻是不是照現實走，`chatHasStoryTime` 照它（私聊切回真實＋流動後，見面不再當私聊是故事時間線）。
- **例外**：下一場見面的範本（`template`，還沒開始、沒有以前的訊息）照舊直接改起點、不帶起算點與紀錄；見面跟著私聊時下一場的範本照私聊現在的樣子抄（`templateFromTime`），進行中的這場抄私聊整份（連同紀錄）；見面「關閉」照舊改起點，從關閉打開從那刻起照新設定。
- **存**：私聊按「完成」照草稿原樣存（不再把 `anchorAt` 蓋成存的那刻）；角色私聊、群聊的 `pairTimePatch`／`groupTimePatch` 也照原樣存；「跟著誰」換成「自己設」從現在的時間接著走（`pairOwnFromCurrent`／`groupOwnFromCurrent`，以前一律變回現實）。見面跳轉照私聊時鐘的 `frozen`（`chatFollowJump`），見面沒自己設時跳轉的底照私聊那份（不只演的那場）。
- **下一場**：`nextStoryTimeAfter` 照那場結束那刻的時鐘（自定義或真實、流動或靜止都照那一段）。
- 雲端不用改：Worker 照資料包的時鐘（`base`／`anchor`／`frozen`／`custom`）算，時鐘本來就照段給。
- 測試：`utils/timeModeEdit.test.ts`（截圖那個情境：自定義靜止＋跳過一次，切流動不打回、之前的訊息不動）。

### 第 3 批（2026-11-17 做完）：世界的曆法與時區、身份卡所在地

- **存哪**：`CharacterGroup.timezone`（現實曆法的世界：大家活在哪個時區，覆蓋成員各自的 `customTimezone`）、`CharacterGroup.timeline`（架空曆法：`epochLabel` 年份寫法「第三紀元 {年} 年」＋對應點 `anchorReal`／`anchorWorld`＋`showWeekday`）；`UserPersona.timezone`／`UserProfile.timezone`（身份卡所在地，`utils/userPersona.ts` 套用時跟著卡走）。
- **重映射**在 `utils/worldCalendar.ts`：日期＝現實的牆上日期平移「對應點差幾天」，月日照公曆、時分不動，年份套寫法；星期默認不寫（`showWeekday` 才寫）。`formatCalendarText`（給模型／給你看的那句）、`calendarStamp`／`calendarDateStamp`（記錄上的戳）、`formatCalendarClock`（設定頁預覽）、`calendarWallNow`（自定義時間的起點）、`worldWallClockToTimestamp`（照世界曆法填的時間換回現實）。`resolveCharCalendar(char)` 從世界登記表讀。
- **世界登記表**：`charNameRegistry.ts` 的 `setWorldRegistry`／`getWorld`（原本只登畫風，現在整份），OSProvider 分組變化時登記；`updateCharacterGroup(id, {timezone, timeline})` 存。
- **時區解析**：`resolveCharTimeZone` 改成先看世界——架空曆法 → 沒有時區（時分照設備）；世界設了時區 → 世界的；否則角色自己的。（**2026-12-01 後兩項倒過來**：角色自己的 ＞ 世界的，見 `location-weather.md`。）所有「角色那邊幾點」自動跟著，雲端 fire pack 的 `tzId` 也是。
- **提示詞**：核心上下文的「現在是」照曆法寫，架空多一句「這個世界用自己的曆法，日期一律照它寫」；歷史時間戳、群聊片段、見面的 Time 那行、故事時鐘的預覽與每輪那句、自訂預設的 `time` 佔位全走同一套格式；架空曆法下實時那段不報時不報節日、用戶節假日不給。時差那句（`tzAwarenessNote`）知道身份卡所在地就直說「對方在哪、那邊現在幾點」，同一個時區不提。
- **介面**：世界管理頁每個世界多「曆法 現實／架空」：現實選時區；架空填年份寫法、對應點、要不要寫星期，下面預覽「現在是 ……」。身份卡編輯多「所在地（時區）」，真實身份和每張卡各有各的。自定義時間在架空世界照世界的曆法填（欄位下面提示此刻是幾年幾月）。
- **沒接**：（電話 2026-12-26 接了：「現在是」走曆法、照私聊的時鐘，見下面「電話的時間」；群聊 2026-12-24 接了，見下面「群聊的時間」）家園（`WorldProfile.timezone`）照舊自己那套，之後再合；日程的日期 key 2026-12-23 起照故事的日子（見下）。
- **雲端照聊天的時鐘（2026-11-30，Liora 實測即時對話把自定義的凌晨報成現實的早上）**：`buildFirePack` 把私聊的時鐘換成 `clock`（`base`＝故事裡的時刻、`anchor`＝打包那一刻的現實、`frozen`、`custom`、`note`＝`describeClockNote`）和世界的 `timeline` 一起上雲；worker 用 `fireStoryNow` 算故事裡現在幾點，「現在是」（`formatFireStoryTime`，架空照曆法）、對方那邊的鐘、此刻在做什麼（日程日期照現實的今天、時段照故事時刻，`renderFireSceneBlock` 的 `slotNowMs`）都照它；自定義或架空時不報現實節日、用戶假日（`fireClockIsReal`）；主動消息模板裡最近對話的時間戳也照時鐘換算。排程（send_at、間隔、每日上限、連發）照舊用現實時間。兩個欄位都可選，舊客戶端沒帶就照現實，`FIRE_PACK_VERSION` 不升；Worker 要更新（`AMSG_BUNDLE_VERSION` 2026-11-30）。世界改時區或曆法時，同世界的人一起打髒、時區變了也刷遠端任務行。
- **雲端的「對方那邊現在幾點」照身份卡的所在地（2026-12-01，用戶回報）**：角色在洛杉磯、身份卡的所在地也設洛杉磯、人實際在台北，即時對話裡角色一直被告知「對方那邊是凌晨一點」。原因是這一行拿的是 `fire_pack.userTzId`，也就是打包那台手機的時區；身份卡的所在地只接了本機那條路（`tzAwarenessNote` 的 `userTz`）。修法：資料包多一個可選的 `userClockTzId`（身份卡的所在地，旅行中是目的地的；跟手機同一個時區就不帶），給角色看的那一行（主動消息模板的 `AMSG_SLOT_USER_CLOCK`、即時對話的系統信息塊）一律用 `fireUserClockTzId(pack)`＝所在地＞手機。`userTzId` 照舊是手機的時區，每日上限的「一天」還是照它切。要 Worker 更新到 `2026-12-01.2`；舊 Worker 照舊報手機的時區。聊天畫面上氣泡旁邊的時間是給人看的、照手機走，跟這個無關。
- **「距離上次多久」照故事時間線（2026-12-14，Liora：自定義 12/4 晚上、見面上次 12/4 上午，雲端主動消息卻說「兩天半沒你的消息」）**：原因是雲端拿現實的現在減這條線上你最後一句（見面裡說的也算），跟兩邊在故事裡各是幾點無關。改成同一條線上的訊息照各自的時鐘放回故事裡（`utils/lineStoryTime.ts` 的 `makeLineStoryTime`）：見面裡的話（`dateStoryId`）照那場見面的時間（沒設跟著私聊、明確設真實就是現實、關閉當私聊的），其餘照私聊的時鐘；「上次開口」取故事裡最晚、不晚於現在的那句（`lastUserStoryAt`）。本機私聊歷史改走 `chatHistoryTimeOptions(clock, line)` 的 `mapMessageTime`（讀見面在 `utils/lineStoryTimeLoad.ts`，私聊沒設時間不讀、輸出一字不差）；閃電的「現在是」和隔多久也照它（靜止的不提多久沒找你）；雲端資料包多一個可選的 `lastUserStoryAt`，worker 用 `fireTimeSinceUser` 拿故事裡的現在減它，時鐘靜止兩句都不寫（跟本機「靜止不算距離」一樣），沒帶照舊用現實。要 Worker 更新到 `2026-12-14.1`；`FIRE_PACK_VERSION` 不升。測試 `utils/lineStoryTime.test.ts`。
- **自定義心聲也照私聊的時鐘（2026-12-15，Liora：時鐘設 12/4 靜止，自定義心聲「撤回的心聲」「待辦行動」還在說「兩天零十四小時沒聯絡」、報現實的十二月十四日晚上）**：自定義心聲組提示詞（`utils/customMeterGenerator.ts` 的 `buildPersonaAndHistoryBlock`）以前不帶時鐘，「現在」是現實、記錄上的時間也是現實。改成跟私聊一樣：核心上下文帶 `makeChatClock` 的 `now`／`describeClockNote`，歷史交給 `formatChatHistoryForSchedule` 的第 5 個參數（`chatHistoryTimeOptionsFor`，見面裡的話照那場見面的時間）；私聊沒設時間一字不差。只在本機生成，不用更新 Worker。朋友圈照舊用現實時間；日程生成 2026-12-16 也接了（見下）。
- **重新生成閃電那一句也照現在重寫提示（2026-12-14 補）**：Liora 更新後重新生成，角色還是說「兩天沒找我」——閃電塞的那則隱藏提示（`metadata.proactiveHint`）寫著當初按下那一刻的「現在是」和「多久沒找你」，重新生成只刪角色的回覆、沿用那則舊提示。改成重新生成時從庫裡看最後一則是不是那則提示，是的話照現在、照故事時間線重寫（`apps/Chat.tsx` 的 `nudgeHintNow`，閃電本身也用它），並照閃電那樣帶 `nudge`。
- **情緒褪色也照故事時鐘（2026-12-16，Liora：聊天設定「日程／情緒」的當前情緒狀態沒照自定義時間算）**：情緒的強度、「幾小時前」、提示詞裡「這段情緒總結寫於多久前」、給評估模型看的「已持續」，以前全部拿現實的現在減現實的 `since`。`since`／`buffInjectionAt` 照舊存現實時刻，讀的時候照時鐘換算（跟訊息時間戳同一套）：`utils/emotionDecay.ts` 的每個函式都能吃 `EmotionTime`（`chatEmotionTime(char)`＝私聊這條線的時鐘、`dateEmotionTime(char, story)`＝那場見面的時鐘、`emotionTimeOf(clock)`），時間靜止就不褪、往後跳就照跳過去的時間褪；新情緒的 `since` 蓋現實時刻、哪些已淡掉照故事時間判斷。接的地方：核心上下文的情緒段（`timeOptions.emotionTime`，沒給照私聊時鐘；見面的 `buildPeekPayload`／`buildSessionPayload`／自訂預設傳那場的時鐘）、情緒評估（`evaluateEmotionBackground` 的 `emotionTime`、`landEmotionOnCharacter`、`settleEmotionEval`；見面在 `dateEmotion.ts` 照那場的時鐘）、畫面（情緒面板 `timeAt`、聊天頂端、角色名片、見面的情緒小字）。沒設時間（真實＋流動）一字不差；自定義＋流動經過多久跟現實一樣，差別只在靜止和跳轉。雲端不用更新（情緒段在本機組、評估結果回本機落地）。測試 `utils/emotionDecay.test.ts`「照故事時鐘褪」。
- **自訂心聲的「上一次」也照故事時鐘（2026-12-16）**：「日程／情緒」心聲、好感度重新生成時帶的「上一次的心聲（約幾小時前）」，和私聊易變段「你此刻的心裡話」每條後面的「約幾小時前」，照私聊的時鐘說（`utils/customMeterPrompt.ts` 的 `MeterTime`、`buildInnerStateBlock` 的 `now`＋`at`），時間靜止就是「剛剛」；人設與聊天記錄的時間 12-15 已經照時鐘。
- **記憶上的日期也照故事時鐘（2026-12-16，Liora：「好，按照私聊時鐘」）**：記憶宮殿召回的日期與「約幾天前的事」、內文「昨天」後面補的〔日期〕、事件盒的日期區間、核心上下文的月度總結與詳細回憶的日期，在私聊照私聊的時鐘、在見面照那場見面的時鐘換算。存的照舊是現實時刻，給模型看時才換（`utils/storyTimeMap.ts` 的 `StoryTimeMap`＋`storyDateLabel`）；時鐘拿 `utils/dateStoryTime.ts` 的 `memoryTimeOf(clock)`／`chatMemoryTime(char)`，私聊召回用 `utils/lineStoryTimeLoad.ts` 的 `chatMemoryTimeFor(char)`。**換算跟聊天記錄的時間戳同一把尺（時鐘的 `map`）**：時間停著時，以前的事都落在停住的那一刻；自定義＋流動照錨點平移；跳過之後照跳轉後的時鐘。**見面來的記憶**（`source.kind === 'date'`）照那場見面自己的時鐘（`StoryTimeMap.atStory`，挑哪把尺一律 `storyAtFor`），換出來晚於故事的「現在」就壓回現在。（第一版給時鐘加過 `past`：時間停著時把設定之前的事照現實間隔往回推。Liora 的私聊停在 12/4，現實十天前在見面裡發生的事被說成「十天前」，心聲跟著寫「十天沒聯絡」，跟聊天記錄對不上，當天拿掉。）接的地方：`injectMemoryPalace` 的 `storyTime`（→`retrieveMemories`→`expandAndFormat` 的 `recallDates`；私聊 `chatRequestPayload`、見面 `buildPeekPayload`／`buildSessionPayload`、自訂預設 `meetingPresetSession`）、`buildCoreSections` 的 `timeOptions.memoryTime`（私聊、心聲、見面）；交給雲端的私聊提示詞也換（雲端的「現在」本來就照 `pack.clock`）。沒設時間（真實＋流動、時間關閉）一字不差。**照舊是現實**：角色私聊（它有自己的一對時鐘；電話 2026-12-26 起照私聊的時鐘，見下面「電話的時間」）、其他 App 的記憶日期（群聊 2026-12-24 起照群的時鐘，見下面「群聊的時間」）；記憶宮殿的整理工具和畫面；問「昨天發生什麼」時召回照現實的日期範圍找（沒反過來換算）。不用更新 Worker。測試 `utils/storyTimeMap.test.ts`。
- **記憶寫進去時也照故事的時鐘（2026-12-21，Liora：「故意用過去時間測試一輪，然後總結… 故事發生在12/5，總結裡的時間是當下」——見面設在 12/5，進宮殿的劇情摘要卻寫「〈12月18日開始的故事〉」「2026年12月19日下午」「約2026年12月19日晚上」）**：上一條只管「想起來時」的換算，寫進去那一刻還是照現實。查到五個源頭，都改了，存的時間戳照舊是現實：
  - **存前把「今天、昨天」定成日期**（`utils/memoryPalace/relativeTime.ts` 的 `settleRelativeTime` 多一個 `at`）：以前照現實那天換，所以「今晚」變成「約2026年12月19日晚上」。現在照故事裡那天換；有原訊息來源的錨點寫的時候另記 `relativeTimeAnchor.storyDateKey`（故事裡說那句話的那天），召回補註也優先用它（`memoryContentForRecall`）。畫面上的紫色日期與編輯器照 `anchorDisplayKey`，編輯器會寫「（故事裡的日期，現實是 X）」。
  - **送去整理的原文寫故事裡的時刻**：行首 `[時間]`（`extractionLineText` 的 `timeOf`）、場景標頭的起訖（`sceneHeader` 的 `timeOf`）、多人視角那份（`perspectiveExtraction.ts`）。模型照行首寫的 `date` 由 `parseMemoryNodesFromBuffer` 對回現實（`ParseContext.timeOf`：那天有人說話就取那天的頭尾中點，沒人說話就從故事時間最近那則推同樣的天數，離這批超過一天當寫錯，回這批的中點）。
  - **時鐘從哪來**（`utils/storyTimeMap.ts` 的 `MemoryWriteClock`：`timeOf` 給原文、`atFor(node)` 給存前換算）：私聊整理 `utils/lineStoryTimeLoad.ts` 的 `lineMemoryWriteClock(char)`（見面的訊息照那場見面的時鐘、其餘照私聊的；**私聊照現實、只有見面設了時間也算**，`makeLineMemoryTime`），見面完結整理與多人見面 `meetingWriteClock(host, story)`，角色私聊 `writeClockOf(pairClockFor(a, b)?.map)`；交給 `vectorizeAndStore` 的 `clock`（`storeMemoriesForOwners`、`importDateStorySummary` 也帶）。`chatMemoryTimeFor` 現在也認「私聊照現實、見面設了時間」（以前私聊沒時鐘就整個不換）。
  - **一次看好幾條舊記憶的地方**（事件盒整合、消化、整理記憶）照每條記憶自己那條線：`loadMemoryNodeTime(charOrId)` 回 `MemoryNodeTime`（`at(node)`：見面來的照那場、其餘照那條線的私聊；`now(node)`），換一條用 `nodeStoryAt`。事件盒整合的碎片日期與〔〕、整合出來那段存前的換算（`summaryClock`，照最晚那條的線）、消化的日期與內文、整理記憶的「說這件事的那天／記憶日期」與補日期（`buildTidyTextPrompt`／`settleRewrite`／`autoTimeRewrites`／`buildTidyDupPrompt` 的 `time`）都照它。事件盒摘要沒有來源、成員又都是同一場見面時，召回照那場見面的時鐘（`formatter.ts` 的 `summaryTimeNode`）。
  - **見面的故事名與總結**：沒取名的見面叫「X月X日開始的故事」，以前照現實開始那天；現在 `dateStoryLabel(story, host)` 給了主角就照故事裡開始的那天（`storyStartedAt`），見面記錄、提示、總結進宮殿、匯入、演後筆記都帶主角。區間總結與完結回顧的提示詞多一行「這段劇情在故事裡的時間：…，寫到日期就照故事裡的，不寫今天昨天」（`storySpanText`，照那條線的時區與曆法）。
  - **總結的內文也照設定的時間**（同一天，Liora：「私聊＆角色私聊也有這問題」「記的日期當然是當下，不過我說的是總結內容記的日期不是設定時間是當下」）：存的日期（`MemoryFragment.date`、月份 key、記憶的 `createdAt`）照舊是現實，畫面也照舊；要照故事走的是送給模型、寫進內文的那些。
    - 聊天設定的「全量歸檔」（`apps/Chat.tsx` 的 `handleFullArchive`）、神經鏈接的「歸檔某日」與「批量總結」（`apps/Character.tsx`）：每天的 `${dateStr}` 和每行的時刻照這條線的時鐘（`utils/archiveStoryTime.ts` 的 `archiveDayView`，時鐘一樣是 `lineMemoryWriteClock`；現實一天跨到故事裡兩天就寫「A～B」）；核心上下文的「現在是」、月度總結與詳細回憶的日期、記憶宮殿召回也照它（`archiveTimeOptions`）。印象檔案的核心上下文與召回同一套。
    - 月度精煉（`handleRefineMonth`）：每日碎片行首的日期、這個月照 `storyDateLabel` 換成故事裡的。
    - 角色私聊：聊完一輪的自動日記、羈絆「讓某某寫一篇」的「今天是」照這一對的時鐘（`pairClockFor`；角色之間空間的 `todayKey` 也跟著，`components/bond/space.ts`），話題盒和記憶本來就跟記憶同一次請求、照同一把尺。
  - 沒有時鐘（真實＋流動、時間關閉）每一處都一字不差。**群聊**當時沒有故事時鐘，照舊現實（2026-12-24 起照群的時鐘，見下面「群聊的時間」）。**還是現實的**：存前查重的比對；記憶宮殿與神經鏈接畫面上的日期（存的就是現實，Liora 說這樣對）。~~私聊提示詞裡見面那幾則的時間戳；交換日記、外部匯入、他們的故事回寫進宮殿；角色私聊的記憶在私聊裡被想起時照私聊的時鐘換~~（2026-12-31 時間收尾做完，見第 10 節）。已經存進去的舊記憶不會改，但舊錨點想起來時的〔〕會照時鐘換；要改內文用「整理記憶」，那邊現在照故事時間換。測試 `utils/memoryStoryTimeWrite.test.ts`。
- **記憶這頭讀日期照角色那邊的時區（2026-12-28，Liora：「角色自訂日期，角色在歐美，紀錄到記憶宮殿時會+1日，但又不是100%+1日…角色在SF日期是12/12，紀錄時會記錄成12/13」）**：自訂的那格照角色的時區解讀，所以時鐘的 `map`／`now` 是絕對時間，聊天記錄用角色時區報時沒錯；但記憶寫進去（行首時間、場景標頭、存前定日期、`date` 對回現實）和想起來（召回日期、錨點、故事名）都用手機時區的 `getDate`／`getHours` 讀，SF 早上 8 點以後就是台北的隔天。改成記憶這頭一律先換成角色那邊的牆上時間：`utils/dateStoryTime.ts` 的 `clockWall`（故事時刻 → 角色時區的牆上時間）、`clockWallMap`（現實 → 換好的故事時刻），`DateClock` 帶 `tz`；`memoryTimeOf`、`makeLineMemoryTime`、`meetingWriteClock`、角色私聊兩條寫入與日記、群聊歸檔與群記憶時間、羈絆角色之間的今天、`dateStoryLabel` 都接了。給人看、自己帶時區的格式化（聊天記錄、`calendarStamp`、群聊歷史、角色私聊段）照舊吃生的 `map`，不能換兩次。手機跟角色同時區或沒設時區一字不差（`utils/memoryStoryTimeZone.test.ts` 把手機設成台北、角色在洛杉磯鎖著）。
- **照現實的角色也照自己那邊的日子（2026-12-28 第二件，Liora：「不同時區『照現實時間的角色』就按照他的時區比較合理」）**：沒設自訂時間的角色在跟手機不同的時區，記憶寫進去和想起來也照角色那邊的牆上時間（跟聊天記錄的時間戳同一套）。`dateStoryTime.ts` 的 `tzWallMap(tz)`（跟手機同一個時區或沒設回 undefined）、`memoryWallMap(clock, tz)`（有時鐘照時鐘、沒有照時區），`memoryTimeOf(clock, tz, realNow)` 多兩個參數；`chatMemoryTime`、`makeLineMemoryTime`（照現實的那段＝角色那邊）、`meetingWriteClock`（時間沒設或關著照主角那邊）、角色私聊兩條寫入（沒設時鐘照 A 那邊，跟日記的今天同一邊）、`dateStoryLabel`、見面三條組提示詞（一對一、自訂預設、多人每位照自己的時區）、日程、心聲都接了。群聊沒設時鐘時照舊（群頭本來就照手機的時間）；其他小 App（房間、手帳、學習…）召回記憶本來就沒帶時鐘，這次也沒動。
- **日程生成、心聲召回、情緒評估也照私聊的時鐘（2026-12-16 第二輪，Liora：記憶日期改好後，情緒還寫「十天空白」「十天沒說話」，心聲變成「12 天」，記憶宮殿裡其實只有日期）**：查到三個源頭。
  - **日程生成照現實寫**：「這天是 12/16」、聊天記錄和記憶都是現實時間，見面在現實 12/6、私聊在現實 12/16，模型就寫出「十天沒說話」；日程的意識流每一輪都帶進私聊、情緒評估、心聲。改成：`utils/scheduleGenerator.ts` 的 `buildCharContext` 照 `makeChatClock` 帶「現在是」（`now`／`describeClockNote`）、記憶日期（`memoryTimeOf`）、聊天記錄時間（`chatHistoryTimeOptionsFor`）、記憶宮殿召回（`chatMemoryTimeFor`，在角色卡的副本上召回，不改傳進來的卡）；給模型看的「這天」換成故事裡的日子（`utils/scheduleStoryDay.ts`：`scheduleStoryShift` 拿那天跟現在同一個時刻照時鐘換過去，`storyDayLabels` 換日期），存的 key 照舊是真實日子；待辦的截止日一起換（`buildTodosBlock` 的 `label`，過期照真實比）。一週一起排時整批用第一天的 shift（連續幾天），模型回的日期照 `parseMultiDayResult` 的 `labelOf` 換回真實日子。雲端 standing job 每天多帶可選的 `storyDate`（`utils/amsgScheduleJob.ts`），Worker 寫「這天是」時用它；舊 Worker 不認就照真實日子寫（`AMSG_BUNDLE_VERSION` 2026-12-16.3）。時間停著時每一天都落在停住的那天；自定義＋流動照錨點平移。
  - **心聲讀卡上別處留下的召回**：神經鏈接（印象、批次總結）、日程等路徑照現實日期召回、結果掛在卡上（`memoryPalaceInjection`），心聲直接讀。改成心聲自己在副本上照私聊的時鐘召回一次（`customMeterGenerator.ts` 的 `recallForMeter`）；召回失敗時設了時鐘的線不用卡上那份。
  - **情緒評估照著舊描述維護**：時間停著情緒不褪，評估又被要求「維護和演化」現有的情緒，「十天空白」就一直被抄。評估提示詞在「當前Buff狀態」後面多一句（`utils/emotionDecay.ts` 的 `EMOTION_STALE_TIME_NOTE`）：說明與情緒總結裡講到的時間照「現在是」和對話歷史核對，對不上就改寫、算有變化。情緒面板每條多一個「改」（名稱、表情、強度、說明，`editBuff`：強度換一檔就從現在重新褪）。
  - **還是現實的**：每日總結、印象檔案；~~朋友圈的生成~~（2026-12-31 做完，見第 10 節）；已經寫進文字裡的錯誤時間換算管不到，要手動改或刪。測試 `utils/scheduleStoryDay.test.ts`、`utils/emotionDecay.test.ts`「手動改一條情緒」。
- **日程照故事的日子存、照故事的日子讀（2026-12-23，Liora：「日程只能生成當日及未來七天，可以生成過去的某一日嗎？」「玩過去的時間，日程也是按照今天當日在生成，對不上」）**：12/16 那版只換了給模型看的日子，存的 key 還是現實的——時間停在 12/4 的角色，現實每過一天就排一份「12/4」放在現實的 12/17、12/18…，行事曆的「TA 的今天」也是現實的今天。改成：
  - **今天是故事的今天**：主線私聊設了時間（自定義、靜止、有跳轉）的角色，日程的今天＝主線私聊時鐘的今天、「現在哪個時段」照故事的鐘點（`utils/scheduleStoryDay.ts`：`scheduleClockFor`／`scheduleTodayKey`／`scheduleStoryAt`／`scheduleWallAt`／`scheduleUsesStoryDays`）。非主線的線也跟主線的時鐘；身份卡的日程照現實；沒設時間（真實＋流動）一字不差。
  - **讀的地方都跟著**：聊天（`getDailyScheduleForChar`、`getScheduleWallClock`）、名片、桌面小組件、房間、陪伴首頁、睡覺時不發主動消息（照故事的鐘點）、突發事件跳出來（`incidentAlertRun.ts` 照故事的這一刻比，記的 `shownAt` 是現實）、羈絆片段、角色待辦沒寫截止日時記在故事的今天（`todoTag.ts`）。行事曆「TA 的」照那位的故事今天（標「故事裡的今天」、回到故事裡的今天），故事的今天換了天也跟著換。
  - **自動生成**：照故事的今天排；時間跳轉換了天就補那天；時間停著不會每天重排同一天（失敗的話照現實的日子每天最多再試兩次，`attemptKey` 帶現實的日子）。
  - **雲端**：standing job 照現實到點，每天帶 `storyDate`（那天的內容照它寫、照它存），故事日子已經有了、或兩個現實日子落在同一個故事日子就不排（不花 API）；結果帶回 `storyDate`（`buildScheduleGenerateResult`／`scheduleJobStoryDate`），沒帶的照本機的時鐘換。主動消息的「此刻在做什麼」：故事日子的表標 `storyDay`，worker 照聊天的時鐘比日期（`sceneWalls`），時間停著過了現實午夜也照用；舊 Worker 照現實比、對不上就整段不用（`AMSG_BUNDLE_VERSION` 2026-12-23）。
  - **任何一天都能生成**：生成頁多「選一天生成」（過去、以後都行），行事曆空的那天有「生成這天」；過去的日子多一段「這天已經過去了」（`buildPastDayBlock`：照聊天記錄和記憶裡那天的事寫、不跟記得的事矛盾、沒提到就照人設合理補）。
  - **舊資料搬家**：12/16～12/23 照現實日子存、內容照故事日子寫的，由 `utils/scheduleStoryMove.ts` 搬一次（每個角色一次，日程 tick 和進聊天時）：只看那版上線之後、而且是現在這份時間設定之後生成的，照生成那一刻的時鐘（跳轉只算那時已經跳過的）算當初寫的是哪天；目標那天空著才搬，好幾份落在同一天只搬最晚的那份，其他留在原地；照故事日子新存的標 `storyDay`，搬家不碰。
  - 測試 `utils/scheduleStoryDay.test.ts`、`utils/scheduleStoryMove.test.ts`。
- **延遲自動回覆、本機主動消息的隱藏提示也照私聊的時鐘（2026-12-16，Liora：「時間那個也改」）**：這條背景路徑（OSContext 的 `runProactive`：私聊延遲自動回覆、本機的主動消息）每次塞一則隱藏提示（`metadata.proactiveHint`），以前寫的是現實的「現在是 2026-12-16 13:00」、現實算的「已經 X 天沒找你」、現實三小時內才算「剛見完面」，跟系統提示裡照私聊時鐘寫的「現在是」打架。改成照這條線的故事時間線（`utils/proactiveHintTime.ts`，讀見面照舊 `loadLineStoryTime`）：「現在是」用私聊時鐘的現在、照角色時區與世界曆法寫（跟「### 當前時間」同一個寫法）；「多久沒找你」用故事裡的現在減你在故事時間線上最後一次開口，時鐘靜止就不寫（跟閃電、雲端一樣）；「剛見完面」看最後一句是不是見面裡說的、而且故事裡離現在不到 3 小時。私聊沒設時間照現實、一字不差（測試照抄舊寫法比對）。雲端主動消息本來就照 `fireTimeSinceUser`，不用更新 Worker。測試 `utils/proactiveHintTime.test.ts`。
- **這則提示照時間感知三檔（2026-12-17，Liora：「設成「不知道」的角色，這則提示還是會寫「現在幾點」」）**：以前不管角色時間感知設哪檔，延遲自動回覆／本機主動消息那則隱藏提示都寫完整的日期、幾點幾分和「已經 X 天沒找你」，閃電那則（`buildManualNudgeHint`）也一樣。改成照 `resolveTimeAwareness`：精確照舊；粗略只寫日期＋早中晚（`coarseNowText`），隔多久只說滿幾天、不滿一天不提；不知道不寫「現在是」、也不寫隔多久（「剛見完面」照舊，那是發生過的事不是鐘點）。順手修兩件：沒設私聊時間時「現在是」以前拿設備的鐘，改成角色時區的鐘（`docs/character-timezone.md` 列的缺口）；「挺久沒找你」以前用 `parseInt(timeSinceUser) > 2`，30 分鐘被當成久、2 天反而不算，改成真的滿 3 小時（`longAway`，粗略那檔是滿一天）。
- **時間跳轉（2026-12-15）**：時間設定多一串 `jumps`，時鐘照現實時間分段（跳之前照原設定、跳之後從跳到的那刻起算；之後又改設定就從改的那刻起照新設定），一律在 `clockFromTime` 裡算，所以私聊、見面、劇情、雲端資料包、故事時間線都跟著走、Worker 不用更新。見面跳哪個時鐘、AI 的 `[[時間|…]]`、介面見 [`time-jump.md`](./time-jump.md)。
- **群聊的時間（2026-12-24，Liora：「目前群聊也還沒接上自訂時間」，照建議做）**：群有自己一把時鐘，規則與時鐘在 `utils/groupChat/groupClock.ts`（`groupClockFor`）。
  - **跟著誰**（`GroupProfile.timeFrom`＋`time`，跟角色私聊的 `pairTimeSource` 同一個想法）：沒設＝自動，跟著成員跟你私聊的時鐘，看的是群裡那張卡的那條線（`memberGroupLine`：成員認識在場的哪張卡就看那條線、群身份那張優先；旁觀時看主線；一張都不認識的成員不算）——只有一位設了時間就跟那位、好幾位不一樣跟最早的那位、都照現實就照現實。成員 id＝跟著那位（那位退群了回到自動）；`'own'`＝自己設（`time`，欄位同私聊；自定義照群裡那張卡所在地的牆上時間填，曆法只有全員同一個世界才用那個世界的）。舊資料只有 `time` 沒 `timeFrom` 的算自己設。
  - **跟著走的**：群頭「群裡現在是」（取代「當前系統時間」，跟著誰會寫出來、附那句時鐘提醒；時間停著不寫「時間流逝感知」，深夜照時鐘那個時區判斷）、群裡記錄的「多久以前」與「這裡隔了」（`buildGroupHistoryBlock` 的 `time`，停著不標）、每位成員的「現在是」與記憶日期（`buildCoreContextWithSections` 的 `now`／`clockNote`／`memoryTime`，召回 `injectMemoryPalace` 的 `storyTime`，記憶照它那條線換、那條線照現實的照群的，`groupMemoryTime`）、「距離上次私聊」（上一則照那條線的故事時間線、現在照群的）、成員的私聊＋群聊時間線（`buildMemberTimeline` 的 `stampOf`：群的照群的時鐘、私聊的照那條線自己的）、話題盒原文的時間（`buildGroupTopicPrompt` 的 `timeLabel`）、群記憶寫進宮殿（`processGroupPalace` 的 `clock`，待存記憶也帶）、私聊裡看到的「近期群聊」（每個群照自己的時鐘，`groupClockForGroup`）、群聊一輪結束的想一想（「現在」與成員檔案）。組請求一律 `utils/groupChat/requestBuild.ts` 的 `groupClockOf(env)`，角色頁「上下文」統計走同一條路。
  - **不跟著的**：訊息旁邊顯示的時間照現實；群裡沒有 AI 的 `[[時間|…]]`；群裡跳時間只動群，成員的私聊不跟著跳（跳的時候跟著成員的群會先改成自己設、從群裡現在的時刻接著走，`groupTimeWithJump`）。
  - **畫面**：群組設置「時間」（`components/chat/GroupTimeSection.tsx`）：自動／跟著每位成員／自己設、時間欄位、群裡現在幾點、時間跳轉（全螢幕，跳了馬上存、可撤回）。
  - 沒有時鐘（全員照現實、自己設成真實＋流動）每一處都一字不差。測試 `utils/groupChat/groupClock.test.ts`、`utils/groupChat/groupClockPrompt.test.ts`。
- **私下找人的「想一想」照私聊的時鐘（2026-12-24，Liora：「好，照私聊的時間改吧」）**：你的私聊停 3 分鐘、或你離開聊天頁後，角色單獨想一次要不要私下找人；以前這次請求的核心上下文與提示詞的「現在是」都照現實，私聊設在過去的話角色會看到今天的日期。改成：跟你私聊那段照那條線的私聊時鐘（`makeChatClock`，核心上下文帶 `now`／`clockNote`／`memoryTime`，自定義的不帶你那邊的節假日，跟私聊同一套）；被私訊、角色私聊之後那段照那一對的時鐘（`pairClockFor`，跟角色私聊說話那條路同一套）；提示詞的「現在是」照時間感知三檔（`sideThinkCore.ts` 的 `sideNowTextFor`：不知道不寫、粗略只寫日期和早中晚、有架空曆法照那個世界寫）。雲端同一份：任務的時間那段帶「跟現實差多少」或「停在哪一刻」（`thinkCoreTemplate` 的 `clock`），「現在是」照它寫（`sideCloudChain.ts` 的 `sideCloudNowText`），被私訊的人接著想照名片上那一對的時間（`edgeThinkTime`）。沒設時間、精確那檔一字不差。Worker 要更新到 `2026-12-24`（舊的照現實寫「現在是」）。測試 `utils/sideThinkClock.test.ts`（本機與雲端逐字一樣）。
- **電話的時間（2026-12-26，Liora：「好，那開始「電話跟著私聊時鐘」」）**：電話（語音、視訊）以前每一處「現在」都照現實，私聊設了自定義、靜止或跳過的時間，電話裡角色照樣報現實的幾點、記錄的時間戳和「隔了多久」也照現實算，跟私聊對不上。改成照這條線的私聊時鐘（CallApp 用的是線上的樣子，`chatTime` 就是這條線的）：
  - **算一次**：`utils/callRequest.ts` 的 `buildCallRequest` 開頭 `callTimeOf(char)`（`utils/callTime.ts`：時鐘、時間感知三檔、時區、曆法、這一刻），歷史、系統段、記憶都用同一刻。
  - **系統段**：核心上下文的「### 當前時間」照時鐘（`now`／`clockNote`），多帶身份卡所在地的時差那句（`userTz`，跟私聊一樣）、自定義的時間不給用戶節假日（`skipUserHoliday`）、月度總結與詳細回憶的日期照時鐘換（`memoryTime: chatMemoryTime(char)`）。電話自己那兩行【當前時間】【今日特殊】改成 `utils/callPrompt.ts` 的 `buildCallTimeContext`：照時鐘的現在、時間感知「不知道」不寫、「粗略」只寫日期和早中晚、架空曆法照世界的日期寫；有時鐘或架空曆法時不報現實的節日（跟私聊的實時那段一樣）。
  - **歷史與現場這句**：記錄的時間戳照 `chatHistoryTimeOptionsFor`（見面裡說的照那場見面的時鐘、其餘照私聊；時間停著不標）；現場這句的時間戳 `callInputStamp`（跟歷史同一種寫法；不知道時間、時間停著不標；粗略只標日期）；「距離上一條消息多久」照換過的上一則和時鐘的現在算、照角色時區判深夜、粗略只說幾天、不知道時間或時間停著不說。
  - **記憶召回**：`injectMemoryPalace` 帶 `storyTime: chatMemoryTimeFor(char)`（跟私聊同一份）。掛斷後寫進宮殿本來就走 `processNewMessages` 的 `lineMemoryWriteClock`，不用改。
  - **順手修的**：以前電話的【當前時間】和現場這句的時間戳不看時間感知三檔，「不知道」的角色在電話裡照樣知道幾點幾分；架空曆法的世界在電話裡被報公元日期；角色自訂時區時現場這句的時間戳照設備的鐘、「隔了多久」照設備判深夜。現在都跟私聊同一套。
  - **不跟著的**：通話記錄列表顯示的時間照現實；角色打來的冷卻（`utils/charCall.ts`）照現實的間隔。
  - 照現實、時間感知精確、沒有自訂時區與曆法的角色送出去的字一字不差（測試照抄舊寫法比對）。不用更新 Worker（電話不上雲）。測試 `utils/callTime.test.ts`。
- 測試：`utils/worldCalendar.test.ts`。

## 8. 世界的自定義時間與年份寫法（2026-12-30，Liora：玩民國、某個年份的卡，每個角色都要一一調時間）

- **定案**：世界的曆法多一個選項，現實／**自定義**／架空。自定義＝這個世界「現在是」幾點（流動或靜止、能跳轉），世界裡**沒自己設時間的聊天都跟著**（主線、別張身份卡那條都算）；私聊跟著，見面、群聊、角色私聊、電話、主動消息、記憶日期、日程、情緒褪色本來就讀私聊的時鐘，全部一起跟。架空照舊（下一趴再改它的記憶日期，見 `todo.md`）。
- **存哪**：`CharacterGroup.time`（`DateStoryTime`，只存 `source: 'custom'`；`customStart` 照世界的時區解讀）、`CharacterGroup.era`（年份寫法 `{ style: 'roc' | 'custom'; label?; start? }`）。世界登記表 `setWorldRegistry` 一起登。
- **時區**：世界的「現在是」照世界「時區」那格填，沒設照手機的時區；成員自己開了自定義時區的，照他那邊換算成當地時間（同一刻，`worldTimeForTz`）。欄位底下寫「照哪裡的時間填」。
- **讀**：私聊的時鐘設定一律 `utils/worldTime.ts` 的 `lineChatTime(char)`：這條聊天自己設了（`hasOwnChatTime`：自定義、靜止、有跳轉、或 `own`）用自己的，沒設用世界的（換到這位的時區），世界也沒設照舊。`makeChatClock`／`effectiveStoryTime`／`isStoryTimeOff`／`chatHasStoryTime`、`needsLineStories`、群聊的 `lineClockSet`、角色私聊的 `chatClockSet`、日程的 `scheduleClockFor` 都接了。架空的世界不看 `time`（`worldTimeOf` 回 undefined）。
- **「自己照現實走」要明說**：世界設了時間時，這條聊天想照現實要存 `{ source: 'real', flow: 'flowing', own: true }`；`undefined` 或沒有 `own`、沒有跳轉的真實＋流動＝跟著世界。聊天設定的時間多一個「跟著世界／自己設」（`ChatTimeSettings` 的 `ownOf`），選自己設時從世界現在的樣子抄一份接著改。
- **跳轉＝那條聊天自己往前走**：在私聊（或見面裡私聊跟著跳）跳時間，從那條線現在照的那份（`lineChatTime`，可能是世界的）加一段跳轉存成那條自己的（`withJump(lineChatTime(x), j)`，`timeJumpRun.ts` 所有寫入點），世界和其他人不動。撤回一律過 `settleLineChatTime`：撤完跟世界那份一樣就收回成跟著世界（`undefined`），還有自己的東西就留著。
- **世界自己的跳轉**：世界頁「時間跳轉」開全螢幕的跳轉頁，寫進 `world.time.jumps`，跟著世界的聊天一起往前；自己設了時間的不動。世界頁列出「N 條聊天自己設了時間」，能一鍵全部改回跟著世界（`linesWithOwnTime`，小號不列）。
- **年份寫法**（只在自定義底下）：公元／民國／自己寫（寫法帶 `{年}`、元年是公元哪一年，例「昭和 {年} 年」＋1926）。`utils/worldCalendar.ts` 的 `eraCalendar` 把它變成一份只換年份的時間線（`kind: 'era'`，不平移日子、寫星期），`worldCalendar`／`resolveCharCalendar` 不是架空時回它；元年以前照公元寫「1911 年」。給模型看的日期（`formatCalendarText`）寫「民國 20 年 3 月 25 日」，「現在是」那段多一句 `eraYearNote`（就是公元幾年、說到日期照這個寫）；**記錄上的時間戳照舊是公元**（`calendarStamp`）。是不是架空一律 `isFictionalCalendar(t)`，別再拿「有沒有時間線」判斷（節日、假日、見面時區、電話的特別日子、行事曆的標籤都換了）。
- **拿掉「民國」那顆**（2026-12-31，Liora：有些用戶對這兩個字很敏感）：畫面只剩公元／自己寫，自己寫的範例換成虛構的「星曆 {年} 年」＋2000（也拿掉昭和）。舊資料存的 `style: 'roc'` 照舊讀得到（`eraCalendar` 不動），編輯時用 `eraEditFields` 攤成自己寫、填好原本的寫法與元年，用戶改了才存成 `custom`。型別與雲端欄位不動，不用更新 Worker。Sore 的知識也不再拿民國舉例。
- **雲端**：年份寫法另外放 `era`（fire_pack 的 `era`、私下找人名片時間段的 `era`），交出去一律 `cloudCalendarFields(t)`，worker 讀 `firePackCalendar(pack)`／`calendarFromCloud`；放進 `timeline` 的話舊 Worker 會寫成「民國 1931 年」，分開放舊的就照公元寫（對，只是沒有民國）。`AMSG_BUNDLE_VERSION` 2026-12-30。世界的自定義時間本來就是本機算好時鐘再上雲，不用更新 Worker 也跟得上；改世界的時間或年份時同世界的人一起打髒。
- **副作用**（已跟 Liora 說過）：日程的「今天」變成世界裡的日子，之前照現實日子排的日程要重新生成。
- **旅行照故事的日子**（2026-12-30 第二件，Liora：世界設 12/17，在舊金山的 Julian 時區卻變成北京、日程照北京時間）：行事曆排了 12/22 起去杭州，`resolveCharTimeZone` 卻拿**現實**的 12/30 判斷在不在旅行。現在「這天在不在旅行」一律 `utils/timezone.ts` 的 `activeCharTrip`：主線私聊設了時間（跟著世界也算）照故事裡的那天（`utils/scheduleStoryDay.ts` 的 `charTripDayKey`，跟日程、行事曆排旅行的日子同一個），沒設照現實；照原本那邊的時區（不看旅行）讀，所以不會繞回 `resolveCharTimeZone`（跟著世界的換算用 `lineChatTimeInTz`）。天氣的城市（`utils/location.ts`）同一份；沒排旅行的角色不用算（`hasTripsFor`）。身份卡的旅行照舊照現實（身份卡的日程照現實）。
- **標出角色那邊的時區**（同一天，Liora：跟著世界時看不出角色在哪個時區、換算了沒）：`charTimeZoneLabel`（`utils/timezone.ts`，地名用 `tzPlaceLabel`「洛杉磯 / 舊金山」、旅行中寫「旅行中・杭州」、沒設寫「跟你手機一樣，台北」）。聊天設定的時間寫「X 那邊（…）現在是…」，跟世界的時區不同時多一句世界那邊幾點；世界頁自定義那塊多「成員那邊現在幾點」（跟著世界的人照各自的時區分組、同一刻寫成各地的時間）；日程卡角上旅行中寫目的地。
- **介面**：`components/character/WorldTimeEditor.tsx`（世界卡片的曆法三選、自定義那塊 `WorldCustomTime`、年份寫法 `EraField`）；`TimeModeFields` 多 `hideSource`（世界只有自定義）。聊天設定、見面設定（「私聊跟著世界」那句）、群聊與角色私聊的「跟著某位跟你私聊的時間」都會說那條私聊跟著世界。
- 測試：`utils/worldTime.test.ts`、`utils/tripStoryDay.test.ts`。

## 9. 架空曆法的記憶日期（2026-12-31，Liora 2026-12-30「架空安排下一趴再改」；順便修照日期找的召回）

- **起因**：架空曆法的世界「現在是」寫「第三紀元 3019 年 3 月 25 日」，記憶宮殿的召回、核心上下文、記事牆、整理時的行首時間卻還是公元（現實那天）——模型同時看到兩套日子。年份寫法（民國、年號）的世界，記憶寫成字的日期也還是公元。
- **定案**：只換**給模型看的字**，存的東西（`createdAt`、`dateKey`、`storyDateKey`、記事的 `storyDateKey`／`dueDateKey`、每日／月度總結的日期鍵）一律照舊是公元。
  - 架空曆法：日期照時間線平移，日期戳寫 `3019-03-25`（跟記錄上的時間戳同一套），寫成字的寫「第三紀元 3019 年 3 月 25 日」。
  - 年份寫法：日期戳照舊公元（記錄上的戳也是公元），寫成字的換年份「民國 115 年 11 月 17 日」，跟「現在是」那句同一個寫法。
  - 沒有曆法時每個函式吐出來的字跟以前一字不差。
- **照誰的曆法**：記憶照**角色所在世界**（`utils/memoryCalendar.ts` 的 `memoryCalendarFor(charId)`，從登記表找角色的世界 → `resolveCharCalendar`）。不管這條線有沒有設故事時鐘——架空的世界照現實流動時「現在是」也是時間線的日子。進來的時刻都已經是記憶那頭的牆上時間（`storyTimeMap.ts` 換過），這裡只換寫法、不碰時區。
- **哪些地方換了**：召回的日期與「多久以前」（`formatter.ts` 的 `recallDates`、`memoryDate.ts`）、舊記憶裡的「昨天、去年、上個月」補的日期（`relativeTime.ts`，預設照記憶主人的世界）、核心上下文的長期記憶與詳細回憶（`context.ts` 的 `storyDateLabel` 帶曆法）、月度精煉（`apps/Character.tsx`）、記事召回（`formatMemoBlock` 的 `calendar`）與已有記事的短日期／約定狀態；整理那頭：行首時間與場景時間（`extractionLineText`／`buildConversationText`／`sceneHeader`／`sceneTimeRange`）、好幾個人一起寫（`perspectiveCalendar`：大家同一套曆法才照它，不一樣照公元，行首只有一份）、記到記事牆與補齊過往、事件盒整合、消化、整理記憶、存前查重的記憶日期。
- **模型寫回來的日期**：模型照行首寫，記憶的 `date`、記事說好的那天（`due_date`）都照同一套換回公元（`memoryWorldYmdToStory`；記事只寫月日時照答應那天在時間線上的年份）。解析的 context 沒有 `calendar` 欄位＝照這個角色的世界找，明寫 `undefined`＝公元（好幾個人一起寫、世界不同時）。
- **照日期找的召回**（todo 那條「問『昨天發生什麼』照現實日期找」）：`dateResolver.ts` 的 `resolveDateReferences(query, now, calendar)`：「今天」照角色那邊故事裡的今天（`storyTime.now`），架空曆法照時間線算完再挪回公元、年份寫法先換成公元年（`normalizeEpochYears`，「民國 115 年 3 月」→「2026年 3 月」）；比的時候每條記憶照自己那條線的尺（`storyAtFor(storyTime, node.source)`，見面來的照那場見面的鐘），`loadMemoriesByDateRanges` 多 `timeOf`。沒有時鐘也沒有曆法時一模一樣。
- **不動**：記憶宮殿、記事牆、整理頁這些給你看的畫面照舊寫公元（那是現實裡哪天整理的）；Sore 的記憶修補工具照舊。不用更新 Worker（雲端沒有讀這幾個檔）。
- 測試：`utils/memoryCalendar.test.ts`。

## 10. 時間收尾（2026-12-31，Liora：「好，照你的建議先做時間收尾」）

把前幾輪記下「還是現實的」那幾處補齊。沒有時鐘（照現實、跟手機同一個時區）時每一處都一字不差（`utils/timeWrapUp.test.ts`）。

- **朋友圈**：發文、留言、回覆的「現在是」照這張卡跟你私聊的時鐘（`utils/momentsGenerate.ts` 的 `momentNowText`，時間感知三檔照舊），私聊記錄的時間戳照 `chatHistoryTimeOptionsFor`，人設段的記憶日期照 `buildRoleSettingsContext` 的 `memoryTime`；私聊提示詞裡的朋友圈段每則照那條線的時鐘標日子（`utils/momentsContext.ts` 的 `momentStampFor`，`getMomentsContextForChar` 帶 viewer）。已經寫進貼文的字不回頭改。
- **私聊提示詞裡見面那幾則**：私聊照現實、只有見面設了時間時，見面的那幾則照那場見面的時鐘報時（`utils/lineStoryTime.ts` 的 `makeMeetingOnlyLineTime`、讀 `lineStoryTimeLoad.ts` 的 `loadMeetingOnlyLineTime`）；`chatHistoryTimeOptionsFor` 沒有私聊時鐘時退到它，所以主動消息、別條線、日程、自訂量表讀私聊歷史的地方一起對。
- **交換日記、外部匯入、他們的故事回寫進宮殿**：`ingestDiaryToPalace`／`importExternalMemoryText` 多一個 `clock`（`MemoryWriteClock`，沒給就照那位角色的私聊時鐘 `lineMemoryWriteClock`），日記的那天、場景標頭、模型寫的日期照它；外部匯入的原文日期照舊，只有補的註記照時鐘。角色私聊的日記與他們的故事回寫走 `sendPairMemoriesToPalace`，最後一個參數是時鐘，沒給就照那一對（`pairClockFor`）。
- **角色私聊的記憶在私聊裡被想起**：`StoryTimeMap.atPair`（`storyAtFor` 認角色私聊來的那條），`chatMemoryTimeFor` 帶 `pairMemoryAtLookup`（照記憶那一對的時鐘換），一次看好幾條的 `loadMemoryNodeTime` 也照一對換。角色之間說話時召回照那一對的時鐘（`utils/relationshipChat.ts` 的 `pairRecallTime`，本機 `buildSpeakerContext` 與雲端名片 `speakerPalaceFor` 同一份）。
- **小 App（房間、手帳、學習、節日活動、查手機…）召回**：`injectMemoryPalace` 沒指定 `storyTime` 時自己照這張卡的私聊時鐘算（`chatMemoryTimeFor`）；明寫 `storyTime: undefined` 的照現實。
- **主動消息 2.0 排好之後再跳時間**：照故事排的任務記 `storyAnchor`（`scheduleAnchorOf`），故事挪了就跟著挪，純邏輯 `utils/amsgStoryShift.ts`（`planStoryShift`、`storyDriftMs`），跑法 `utils/amsgStoryShiftRun.ts`（OSContext 每 5 分鐘、聊天設定變了 4 秒後）：
  - 還沒到的照差挪：往前跳兩小時，五小時後那條就三小時後送；倒回去就晚送。取消再排，換新的 uuid。
  - 每天／每週的照故事的鐘點落到下一次（跳整天不用動）。
  - 一次性的跳過了那一刻：一般的收起來（`storySkipped`，雲端那條取消，面板寫「跳時間跳過了」），時間倒回來（重擲、撤回跳轉）這一刻又排得上就排回去，48 小時沒回來就清掉；到點必發（`force`、固定內容）的馬上送；推到一年以後的也收起來。
  - 快到點（75 秒內）的不碰、差不到一分鐘不算；以前排的沒有錨點，第一次看到時補上。照現實排的任務不動。
  - Worker 續排的任務也記錨點，要更新到 2026-12-31.2。

## 11. 神經鏈接記憶的故事日子、寫入時鐘讀不到時不再悄悄照現實（2026-12-31，Liora：Julian 私聊設在 12/2，整理完成那條寫「12月26日晚上十點多」；神經鏈接「記憶」也照現實那天分組）

- **寫入的時鐘**：自動整理（`processNewMessages` → `extractAndStoreMemories`）本來就照 `lineMemoryWriteClock` 寫，測過私聊自己設、跟著世界、事後才改時間三種都對。但讀時鐘那一步一出事（讀見面的時間失敗、某一場見面的時間讀不懂）以前整把尺一起不見、整批照現實寫，也不留記錄。現在：
  - `makeLineMemoryTime`：私聊的時鐘、每一場見面的時鐘各自 try；某一場讀不懂，那場的話跟著私聊的時鐘，其餘照常。
  - `lineMemoryWriteClock`：讀見面那邊失敗時退成只照私聊的時鐘（`makeLineMemoryTime(char, [], now)`）。
  - 都寫進錯誤記錄（來源「記憶的故事時間」，只寫角色名和哪一段，不帶設定內容）；自動整理那一步再出事也寫。
- **還照現實的另一個原因**（設計如此）：時間設定一律「從改的那一刻起」（第 8 節、`utils/timeModeEdit.ts`），改成自定義、世界開自定義時間以前聊的那幾則照舊是現實的時間。
- **神經鏈接「記憶」的故事日子**：`MemoryFragment.storyDate`（YYYY-MM-DD，公元），讀寫只走 `utils/memoryFragmentDate.ts`：
  - 寫：自動歸檔（`buildAutoArchiveFragments` 的 `storyAtOf`，照 `loadMemoryNodeTime` 每條記憶那條線的鐘；照天歸檔取那天第一條）、全量歸檔與歸檔某日、批量總結（`archiveDayView` 回傳 `storyAt`，那天第一則的故事時刻），都用 `storyDateFields`：有時鐘就一定記（之後改時間設定，這條照寫的那一刻算），沒時鐘不記＝一字不差。
  - 讀：`fragmentStoryDay`（有 storyDate 照它，沒有就把現實那天中午照這條線的 `chatMemoryTime` 換）、`fragmentDateLabel`（給模型看的「本月詳細記錄」「詳細回憶」，沒有 storyDate 跟 `storyDateLabel` 一字不差）、`fragmentDayLabel`（檔案室標題，架空曆法照世界的寫）。
  - 畫面：檔案室照故事的日子分天，跟現實不同天時寫「現實 12/26」；編輯框多「故事裡的日期」（`withStoryDate`：跟照時間設定算的一樣就不存）；重新總結照那一組的現實日子一天一天跑。
  - 月度精煉送出去的每日碎片：行首日期由檔案室照故事的日子寫好（改過的照改的、架空照世界的寫），`handleRefineMonth` 不再照行首換第二次（以前在那裡換）。
  - 不動：`date` 照舊是現實那天——重新總結照它讀原文、月份資料夾、月度精煉與激活月份都照它（「本月」也是現實的月份）。宮殿那條的日期在宮殿裡改。
- 測試：`utils/memoryFragmentDate.test.ts`、`utils/lineStoryTime.robust.test.ts`。不用更新 Worker。
