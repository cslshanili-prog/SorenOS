# API 中心與備援鏈

> 狀態：**定案（Liora 2026-11-18）**，還沒動工。附加機制：不改任何一處叫 API 的代碼，只在設定和全局攔截器上做。

## 1. 為什麼改

介面上有三個地方都叫「副 API」，其實是三組不同的設定，散在三個地方填：

| 叫什麼 | 在哪填 | 誰在用 | 現在的回落 |
|---|---|---|---|
| 記憶宮殿的副 API（`memoryPalaceConfig.lightLLM`） | 設置 → 記憶宮殿 | 記憶整理、月度總結、門牌整理（含雲端）、Sore 預設用它、回覆草稿 | 沒配就不跑（不回落主 API） |
| 情緒／意識流 API（角色卡 `emotionConfig.api`） | 聊天設定 → 日程／情緒 | 情緒評估、意識流、日程生成（行事曆一天／一週／批量／自動，雲端自動生成的憑據也是這一行）、已讀不回判定 | 角色沒配 → 全局聊天 API |
| 主動消息 2.0 的「使用副 API」（角色 `activeMsg2Config.secondaryApi`） | 主動消息設定 | 主動消息到點生成 | 角色沒開 → 全局聊天 API |

Liora 的用法：記憶那組用便宜的（笨一點沒關係）、情緒／日程用細膩的、主動消息介於中間。多數用戶用中轉站，常掛；掛了要一個一個角色點進去改，太麻煩。

## 2. 定案

- **API 中心**：系統設置裡一個段，主 API 照舊，底下三個**全局副槽**各自從「我的預設」選：**記憶副 API**（就是 `lightLLM`，搬 UI 不搬資料）、**情緒／日程 API**（新增全局值）、**主動消息單獨 API**（新增全局值）。角色身上原本那兩處設定留著當**覆蓋**：角色自己設了 > 全局槽 > 主 API。
- **備援鏈**：每個槽（主 API 和三個副槽）各排一條，從預設挑 3～5 個、拖順序。請求失敗就換下一個再發一次；掛掉的記冷卻，這段時間直接跳過。做在全局 fetch 攔截器裡（OSContext 的 `patchedFetch`，它已經認得 `/chat/completions` 和 `__sullyMeta`），**那 175 個叫 API 的地方一個都不改**。
- **什麼算掛**：網路錯、逾時、5xx、429、408。**401／403 不算**（那是 Key 錯，換別家只是拿別人的額度兜一個填錯的 Key），4xx 其他也不算（多半是請求體的問題，換家一樣錯）。**例外：額度／餘額用完算掛**（2026-12-11 Liora 回報：中轉回 `403 insufficient_user_quota`「余额或额度不足」，鏈排好了卻一直沒換）——402 一律算，401／403 要回應內容寫著額度、餘額、帳單（`isQuotaExhausted`，攔截器讀回應的副本判斷）才算，單純 Key 錯照舊不換。
- **串流**：HTTP 狀態就錯的能換；已經開始吐字再斷的不重來（會重複字），照舊報錯。
- **換了要說**：API 調用記錄標「備援：A → B」；系統日誌一條；同一個槽同一天第一次換家時 toast 一句「×× 掛了，先用 ××」。
- **雲端不做**（Liora 定的）：主動消息 2.0 到點、即時對話、後台任務在 worker 上拿憑據表那一行直接叫 LLM，是上游庫的事。能做的只有「上雲的那一行永遠是本機目前活著的那個」：本機換家之後把用到那個槽的角色打髒，憑據行重傳。介面上**提醒兩處**：備援鏈設定底下一行、主動消息 2.0 設定頁 API 那段。
- model 跟著預設走：換 API 時 URL、Key、model 一起換，各家模型名不一樣，這就是「排預設」而不是「排 URL」的理由。

## 3. 資料

```ts
/** 一個槽的備援鏈：預設 id 照順序 */
interface ApiFailoverChain {
  /** 預設 id，第一個是主用的；空＝沒有備援 */
  presetIds: string[];
}

/** 系統設置 → API 中心（存 settings，跟 apiPresets 一起） */
interface ApiCenterConfig {
  /** 全局情緒／日程 API（角色沒設就用它；沒設＝主 API） */
  meter?: APIConfig;
  /** 全局主動消息單獨 API（角色沒開就用它；沒設＝主 API） */
  amsg?: APIConfig;
  /** 記憶那組不另存：就是 memoryPalaceConfig.lightLLM */
  chains?: { chat?: ApiFailoverChain; memory?: ApiFailoverChain; meter?: ApiFailoverChain; amsg?: ApiFailoverChain };
}
```

- 冷卻只在記憶體（`utils/apiFailover.ts` 模組級 Map：`${baseUrl}|${apiKey}` → 冷卻到幾點），重開頁面歸零。預設 5 分鐘。
- 攔截器認槽的方法：請求的 `baseUrl`＋`Authorization` 對到哪個槽的主用預設（或鏈裡任何一個），就用那條鏈。對不到（角色自己填的、別處硬寫的）就照舊不管。
- 重發一次就是一次：鏈裡每個最多試一輪，全掛才把最後一個錯誤拋回去。

## 4. 介面

- 設置 → API 中心：主 API 那格照舊；底下三格副槽，每格「選預設 ▾」＋「備援鏈 ▸」。備援鏈開全螢幕頁（不要半窗）：勾預設、拖順序、每個旁邊顯示「活著／冷卻中 n 分」。底下一行：「雲端（主動消息 2.0 到點、即時對話）用的是本機目前活著的這家，不會自己換下一家。」
- 聊天設定 → 日程／情緒 → 副 API 配置：標題改「情緒／日程 API（角色自己的，不設就跟系統設置）」，加一個「跟系統設置」按鈕清掉角色自己那份。
- 主動消息設定 → 使用副 API：同樣加「跟系統設置」，API 那段底下加雲端提醒。
- 記憶宮殿設定頁裡那格留著，跟 API 中心是同一份資料。

## 5. 分批

1. **API 中心**：三個全局槽＋從預設選＋角色級「跟系統設置」；`resolveCharacterMeterApi`、主動消息的 `resolveApiConfig`／`buildCharChatCredRow` 多一層全局槽；記憶那格搬 UI。
2. **備援鏈**：`utils/apiFailover.ts`（純判斷：什麼算掛、挑下一個、冷卻）＋攔截器接線＋備援鏈全螢幕頁＋調用記錄標記＋兩處雲端提醒＋換家後打髒重傳憑據。

每批做完給 Liora 看一次再合。

## 6. 實況

### 第 1 批（2026-11-18 做完）：API 中心

- `APIConfig` 多兩格：`meterApi`（情緒／日程）、`amsgApi`（主動消息單獨），形狀是 `SecondaryApi`；記憶那格就是 `memoryPalaceConfig.lightLLM`。存法照舊跟 `apiConfig` 走（localStorage `os_api_config`）。
- 解析只在 `utils/apiCenter.ts` 寫一次（`globalMeterApi`／`globalAmsgApi`／`isUsableSecondaryApi`／`describeMeterApiSource`），接到三處：`resolveCharacterMeterApi`（角色自己的 > 全局情緒槽 > 主 API）、主動消息 2.0 的 `resolveApiConfig` 與憑據行 `buildCharChatCredRow`、1.0 主動消息（OSContext 到點那段；回覆照舊走對話模型）、雲端情緒憑據行 `buildCharEmotionCredRow`（角色自己的 > 全局情緒槽 > 主 API）。
- 介面：系統設置多一段「副 API 中心」（`components/settings/ApiCenterPanel.tsx`）：三格各自從「我的預設」選或手填、測連線、清掉；標籤寫現在是哪個預設。角色的「日程／情緒」面板改名「角色自己的情緒／日程 API」、寫出現在用的是哪一層、多「跟系統設置」把角色那份清掉；主動消息 1.0／2.0 設定頁的回落說明改成三層。Sore 的知識更新。
- 沒做：備援鏈（第 2 批）。

### 第 2 批（2026-11-18 做完）：備援鏈

- `APIConfig.failoverChains`：每個槽（`chat`／`memory`／`meter`／`amsg`）一條預設 id 清單。
- 純判斷在 `utils/apiFailover.ts`：什麼算掛（網路錯、408、429、5xx；4xx 其他不算）、從 URL＋Authorization 認請求、認槽（主用的先認、鏈裡的也認）、冷卻（記憶體 Map，5 分鐘）、挑下一個、改寫請求（URL 前綴、Authorization、`body.model`）、換家記號（`setFailoverOverride`／`applyFailoverOverride`）、同槽同天只 toast 一次。
- 接線在 OSContext 的全局 fetch 攔截器：`originalFetch` 丟網路錯、或回來的狀態值得換家，就 `tryFailover`：認槽 → 把掛的那家記冷卻 → 照鏈順序換家重發，拿到不是「值得換家」的回應就用它（成功或 4xx 都算定案）。換了家：toast、系統日誌一條、調用記錄的用途後面標「（備援 主 API：甲 → 乙）」、`syncAmsgLlmCredentials` 把雲端憑據行重傳。沒排鏈的槽跟以前一樣不重發。串流只有狀態就錯才換（還沒吐字）。
- 憑據行：`buildCharChatCredRow`／`buildCharEmotionCredRow`／`buildCharMemoryCredRow` 挑好來源後都問一聲 `applyFailoverOverride`，冷卻期內指到換到的那家。
- 介面：副 API 中心每格底下「備援鏈 ▸」（主 API 也有一格只排鏈），開全螢幕 `components/settings/FailoverChainPage.tsx`：勾預設、▲▼ 排順序、每個只在出事時標（「剛掛過，n 分內先跳過」「正在代班」，2026-11-24 改：原本沒事也標「活著」，看起來像測過連線，拿掉），這格選的那組標「這格現在用的」（原本叫「主用」），頁首有一段圖例；底下寫明雲端不會自己換。
- 用戶自己按停不算掛（2026-11-19 補）：`isUserAbort` 認 `AbortError`，攔截器遇到就原樣丟回去，不記冷卻、不換家、不重發；換家途中按停也一樣。逾時是帶理由的中止，照樣換家，重發時用 `failoverInit` 拿掉那個已經中止的 signal（不然下一家會立刻又失敗、整條鏈被記成掛了）。
- 沒做：雲端到點自己換家（要改上游）。

### 補：朋友圈 API（2026-11-24，Liora 定）

- 第四個全局副槽 `APIConfig.momentsApi`（形狀 `SecondaryApi`），備援鏈也多一條 `failoverChains.moments`，攔截器認得它。
- **跟另外三槽相反**：這一槽設了就蓋過角色自己的對話模型（Liora：「跟朋友圈相關的就用朋友圈這一槽」，設它就是要朋友圈跟私聊分開）。沒設照舊。
- 解析只有 `utils/apiCenter.ts` 的 `resolveMomentsApi(apiConfig, 原本挑好的那組)`，接到：
  - 角色發文 `generateCharacterMoment`（自動、↻ 重整、查手機軌跡的生成；軌跡傳進來的查手機那組也被蓋過）
  - 配角／舊 NPC 發文 `generateNpcMoment`
  - 一批留言（`utils/momentsAutoRuntime.ts`，原本寫死主 API）
  - 作者回留言 `replyAsAuthor`、角色去留言 `commentAsCharacter`
- 不算朋友圈的：查手機裡「社交動態」那一類記錄（那是角色手機裡的假資料，照查手機的 API）。
- 介面：副 API 中心第四格「朋友圈 API」；朋友圈互動設定頁頂端一行寫現在用哪組。
- 雲端不跑朋友圈，不用上憑據行。

### 補：副 API 中心收起來（2026-11-24，Liora）

- 每格的「從我的預設選」平常收成一行，只寫選了哪個（預設名 · 模型／手填的／還沒選）和預設總數，點開才列出全部；選一個就收回去。
- URL／Key／Model 三格：選的是某個預設時收起來（「手動填 URL／Key／Model ▾」點開）；沒有任何預設、或填的不是任何一個預設時一定攤開。

### 補：換家紀錄認錯人、調用記錄看不出換了誰（2026-12-06，用戶回報）

用戶主 API 用 A 模型、備援鏈排了 b／c／d，跑見面時錯誤記錄一直跳「備援換家：主 API：（同一家中轉另一個模型的預設）→ b」，可是他主 API 和備援都沒選那個預設，調用記錄也只看得到 A。三個原因：
- **冒名**：攔截器給原請求取名字時只比 URL 和 Key，同一家中轉、同一把 Key 底下只差模型的預設會被當成「原來那家」。改成 URL、Key、model 都對上才用預設的名字（`presetNameForRequest`），認不出就寫網址和模型（`describeSwitch` 多收 `model`）。「API 調用記錄」的預設名字原本也有「只對 baseUrl」的退路，一樣會冒名，拿掉了，認不出就寫網域
- **調用記錄只記 A**：換家成功那筆照的是原本的網址和請求體，所以寫的是 A。改成記真正回話的那家（換過的網址、改過 model 的請求體），掛掉的那次另記一筆失敗（用途後面寫「HTTP 503，換備援」之類）
- **看不出為什麼換**：錯誤記錄多一行「為什麼換」（HTTP 狀態、逾時或網路錯，`failureReason`）
- 順手：換到的那家回 401／403（那家的 Key 有問題）不再當成換成功，記冷卻、換下一家；其他 4xx 照舊原樣交回
- 2026-12-11：額度用完也換家（見「什麼算掛」）；換到的那家回 402 也換下一家。**認槽**：好幾個槽用同一組 API 時，先挑排了鏈的那個（以前固定先認成主 API，主 API 沒排鏈、朋友圈排了，朋友圈的請求就換不了家）；朋友圈發的請求（調用記錄的 App 是「朋友圈」，`preferredSlotForApp`）優先用朋友圈那條鏈，朋友圈槽沒另外設 API 時也算

### 補：本機的情緒評估跳過了系統設置的情緒／日程 API（2026-12-06，Liora）

API 中心第 1 批說「情緒評估照 `resolveCharacterMeterApi`」，實際只有雲端那條（憑據行 `buildCharEmotionCredRow`）照做；本機的私聊（`hooks/useChatAI.ts`）、背景延遲回覆（OSContext）、見面（`utils/dateEmotion.ts`）、電話的演出導演（`CallApp`）、記憶潛水（`MemoryDiveMode`）、陪伴的演出導演（`utils/companionPerformanceDirector.ts`）都自己寫「角色沒設就打主 API」，系統設置的情緒／日程槽被跳過。全部改成 `resolveCharacterMeterApi`（角色自己的 ＞ 系統設置的 ＞ 主 API），串流照舊：角色自己的情緒 API 帶 `stream` 就照它，其他跟著聊天的開關。`utils/emotionApiResolve.wiring.test.ts` 鎖著這幾處

### 補：向量化與重排的備援（2026-12-12，Liora）

起因：Liora 的錯誤記錄一直跳 `[Embedding] API 401 … Token is invalid`、`[Retrieve] 檢索記憶失敗`——硅基流動的 Key 失效，記憶宮殿從 13:03 起每一輪都召回不到，可是什麼都沒換：攔截器只認 `/chat/completions`，向量化（`/embeddings`）、重排（`/rerank`）根本不在任何一條鏈裡。定案（Liora：「按照你建議」）：

- **兩個新槽** `embedding`／`rerank`（`utils/apiFailover.ts` 的 `RetrievalFailoverSlot`；對話那五個叫 `ChatFailoverSlot`，`FAILOVER_SLOTS` 是全部七個）。認請求先看端點（`failoverRequestKind`：對話／向量化／重排），攔截器只把那一種的槽交給 `identifySlot`——同一把 Key 打對話不會被認成向量化。`ai.siliconflow.cn` 跟 `api.siliconflow.cn` 認 API 時當同一家（`fixSiliconflowHost`，向量化那頭發請求前本來就會換），換家改寫向量化／重排的網址時也換成 `api.`。
- **預設與鏈存在記憶宮殿設定**：`memoryPalaceConfig.embeddingPresets`／`rerankPresets`（`RetrievalApiPreset`：名字、URL、Key、模型、向量化多一格維度）、`embeddingChain`／`rerankChain`（預設 id）。對話的 `ApiPreset` 沒有維度、端點也不同，分開存；記憶宮殿設定本來就跟著備份走（`text_only`／`full`），還原照舊 `updateMemoryPalaceConfig`。整理（壞的丟掉、鏈裡指不到的 id 丟掉）在 `utils/retrievalFailover.ts` 的 `normalizeRetrievalFailover`，四格都沒有時設定一字不差。`updateMemoryPalaceConfig` 改從 ref 取最新值（同一個動作連改兩回不會互相蓋）。
- **Key 被拒也換**（`isKeyRejected`）：向量化、重排回 401／403 就換家，toast 寫「Key 被拒了，先用某某頂著；記得去記憶宮殿換 Key」、系統日誌多一行「Key 要換」。理由：召回失敗是悄悄的（只進錯誤記錄），不換的話記憶會好幾天召回不到都沒人發現；這兩種請求便宜、不是生成，換家不會白花錢。對話的槽照舊：單純 Key 錯不換。
- **向量化只收同模型同維度**（`embeddingPresetBlock`）：不同模型算的向量不在同一個空間，拿去跟已經存好的記憶比會亂抓、還不報錯。模型名只比最後一段（`BAAI/bge-m3`、`Pro/BAAI/bge-m3`、`bge-m3` 算同一個，可以排別家提供的同一個模型；改寫請求時 `body.model` 換成那家的寫法）。維度兩邊都有填才比。對不上的排不進鏈，之後在記憶宮殿換了模型，鏈裡對不上的由 `retrievalChain` 自動跳過、頁面上標出來。重排什麼模型都行（分數不存）。
- **測試連線不換家**：`NO_FAILOVER_FLAG`（`__sullyNoFailover`，掛在 fetch 的 init 上），攔截器看到就不換家、不記冷卻。以前測試也會被攔，主用那組壞了會被備援頂過去、測成成功。所有「🧪 測試」（`utils/apiConnectionTest.ts`）、記憶宮殿的向量化／重排測試、備援頁的測試都帶。
- **介面**：副 API 中心最底下兩格「向量化 API」「重排 API」，寫現在用的模型（和維度），只有「備援鏈 ▸」——API 本身照舊在記憶宮殿設。鏈的頁面是全螢幕 `components/settings/RetrievalChainPage.tsx`：記憶宮殿現在用的那組（一鍵存成預設）、備援順序（勾、▲▼、改、刪）、預設列表（排不進的寫為什麼）、新增一組（名字、URL、Key、模型、維度；測試向量化會回報幾維、跟填的對不上會警告，維度沒填時測完自動填）。新增的能用就直接排到鏈尾。改了馬上存。
- 雲端不用動：向量化、重排只在本機跑，換家後也不重傳憑據行。

## 2026-12-14 補：上下文裝不下也換、冷卻中直接送去換到的那家

Liora 回報兩件：情緒／日程 API 回 `400 Context window is full`，鏈排好了卻沒換；向量化那家回 429 之後，冷卻期間每一條還是先打它，一條 429、換一次家、記一筆日誌，系統日誌一秒一筆（×223）。

- **對話的 400 類讀內容再判斷**（`rejectedKind`，只看對話；400／404／413／422）：
  - `context`：這一條太長、這家的上下文裝不下（`Context window is full`、`context_length_exceeded`、`prompt is too long`、「上下文」「超出長度」…，413 一律算）。別家的窗口可能比較大，**只換這一次**：原來那家不記冷卻、不記換家記號（雲端憑據不跟著換），下一條短的照用它。toast 寫「這一條太長，某槽裝不下，這次改用某某」。
  - `model`：這家沒有這個模型、沒有可用渠道（`model … does not exist`、`No endpoints found`、「無可用渠道」「模型不存在」…）。跟掛了一樣，換家並記冷卻。
  - 其他 4xx（參數錯、格式錯）照舊不換。向量化、重排的 400 不歸這裡（`embedding.ts` 自己逐條降級）。
  - 換到的那家也裝不下就再往下一家試（不記它冷卻）；也沒這個模型就記冷卻、往下試。
- **冷卻中直接送去換到的那家**（`isApiDown`）：請求打的那組還在冷卻，攔截器不先打它，直接照鏈換（`tryFailover` 的 `preRouted`）；不延長冷卻、不 toast、不記系統日誌（換家那一下已經記過），調用記錄照舊標「（備援 …）」。鏈裡也都不行才照舊打原來那家。冷卻到了自然回去試原來那家。
- **429 是「太頻繁」，不是掛了**（同日 Liora：「API 連結沒問題，測試也成功，429 是請求太頻繁，不需要換備援」）：
  - 向量化、重排碰到 429，先照 `Retry-After` 等一下（最多 5 秒，沒說就 1.5 秒）再打同一家一次，過了就不換家、不記日誌；要等更久或還是 429 才換（`rateLimitWaitMs`）。
  - 429 換了家，原來那家只冷卻對方說的時間（10 秒～5 分鐘，沒說 1 分鐘，`rateLimitCooldownMs`），不是 5 分鐘；對話的 429 也一樣。其他掛法（網路錯、5xx、額度、沒這個模型）照舊 5 分鐘。
  - 這次的 429 是「私下找人交給雲端」的名片一口氣召回兩百多次打出來的，源頭見 `plans/side-messages-lively.md` 文末。


## 2026-12-19 補：冷卻分「整把 Key」和「那個模型」

網友傳來兩張「記憶副 API 的備援鏈」截圖：好幾個他**沒排進鏈**的預設一起亮「這格現在用的」「剛掛過，2 分內先跳過」「正在代班」。原因是冷卻、換家記號、鏈頁的三個標記都只認網址＋Key、不看模型（12-06「冒名」那次只修了預設名字）——同一家中轉、同一把 Key 底下只差模型的預設全被當成同一個。不只是畫面：

- 一個模型回 503，整家所有模型一起躲 5 分鐘；
- 鏈裡排了同一家的別的模型，換家時被當成「剛失敗的那家」跳過，排了也輪不到；
- 記憶副 API 和主 API 同一家同一把 Key、只差模型時，記憶的請求被認成主 API、用主 API 那條鏈。

改法（Liora 定）：

- **冷卻照失敗原因分範圍**（`CooldownScope`，`failureScope` 判斷）：
  - `key`：那把 Key 本身不能用——網路錯（連不上）、額度或餘額用完、401／402／403（含向量化、重排的 Key 被拒）。同一家同一把 Key 的模型一起躲。
  - `model`：只是那個模型出事——429、5xx、408、逾時、這家沒這個模型。同一家的別的模型照樣能排、輪得到。
  - 讀不出原請求的模型（請求體不是 JSON）就只能整把 Key 記。
  - 換到的那家失敗也照這套：401／402／403 整把 Key，沒這個模型、408／429／5xx 只躲那個模型（429 照對方說的時間），連不上整把 Key、逾時只躲那個模型。
- **同一個＝網址、Key、模型都對上**（`sameApiModel`）；比模型時去掉 Soren 開思考時自己加的 `-thinking` 後綴（主 API 選 claude-x、請求體寫 claude-x-thinking 是同一個預設），`presetNameForRequest` 也照這個認。
- **候選**（`nextCandidates`）只跳過跟失敗那個一模一樣的，加上還在冷卻的（整把 Key 在躲、或那個模型在躲）。
- **冷卻中直接走鏈**（`preRouted`）也帶模型問：只是同一家的別的模型在冷卻，這條照常先打原來那家。
- **換家記號帶範圍**：`setFailoverOverride` 多收 `scope`，`from` 記原請求的模型；`applyFailoverOverride`（雲端憑據行）整把 Key 出事時同一把 Key 的都換，只是那個模型出事時模型也對上才換。
- **認槽**（`identifySlot`）好幾個槽同一家同一把 Key 時，先認模型也對上、而且排了鏈的那個；模型對上的那個沒排鏈才照舊用同一組有排鏈的那個。都不是主用、只在鏈裡時，模型對上的那條鏈先。
- **畫面**：備援鏈頁（`FailoverChainPage`，`current` 多帶 `model`）、向量化／重排的鏈頁（`RetrievalChainPage`）的「這格現在用的」「剛掛過」「正在代班」都照網址＋Key＋模型；API 中心每格「備援鏈」按鈕上的冷卻小點也帶模型問。說明文字寫清楚：429、5xx、逾時只躲那個模型，連不上、額度用完是整把 Key 一起標。
- **系統日誌**那句寫清楚是「原來那家的這個模型冷卻」還是「原來那家（這把 Key）冷卻」。
