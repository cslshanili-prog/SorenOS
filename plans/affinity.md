# 好感度系統（關係紀錄）

> 狀態：2026-12-13 規劃，Liora 定案方向：**全部共用一套**；同日補定：自訂量表放在同一頁另一塊、設定放角色頁（不卡在聊天設定）。來源是 Liora 的《角色好感度系統規劃書 V3.0》，這份是照 Soren 現況調整後的落地版。分四批，目標是完整版。**四批都做完**（第 1～3 批 2026-12-13、第 4 批 2026-12-14，見文末各批「落地」）。

## 0. 為什麼要做

現在「好感」散在四個地方，各算各的、互相對不上：

| 在哪 | 怎麼算 | 問題 |
|---|---|---|
| 日程/情緒的「好感度」條目（`CharacterCustomMeter`，預設模板 `cm_starter_aff_affection_*`） | 每 10 輪叫模型看最近聊天，直接給 0～100 的分數，一次最多動 10 | 分數是模型自己給的，喜歡就往上加（量表本身是跟著線走的，`affinities` 在 `chatLine.ts` 的清單上） |
| 見面（預設裡有狀態欄的話） | 預設要模型在狀態欄寫數字，接著上一則往下寫 | 跟私聊那個完全不相干 |
| 羈絆的「親近與信任」（`bonds.feeling`＋`bond_feeling_log`，`utils/bond/feeling.ts`） | 照事件結算，有防刷、歸因、緩衝 | 設計比較好，但只有開了空間才有，又是第三套數字 |
| 劇情的 `<affinity_panel>`（`utils/storyTheater.ts`） | 預設那套五個維度，模型自己寫 | 只在劇情裡 |

再加上：有些模型不管角色卡和世界書怎麼寫，都會無緣無故愛得死去活來。慢熱的角色因此 OOC。

## 1. 原則（照規劃書，Soren 這邊的寫法）

- **模型只說發生了什麼、影響哪一項、多大的等級；數字、上限、階段、去重一律程式算。** 這是整套系統的核心。
- **分數不給角色看。** 提示詞只帶「關係分寸」：階段、哪些還沒驗證過、願不願意定義關係。跟現在好感度只帶狀態那句、不帶數字是同一個規矩。
- **有方向**：存的是「角色 → 對象」。你對角色怎麼想，系統不代填。
- **照關係線分開**：一條線一份。線的鍵沿用羈絆的 `bondIdForChar`（`charId::personaKey`），角色之間是 `pair~A~B` 的兩個方向（第 4 批）。
- **一件事只結算一次**：同一件事跨私聊、電話、見面、摘要都沿用同一筆。重新生成或刪掉訊息時，退回重算。
- **沒建檔的線，提示詞一字不差。**

## 2. 資料

### 2.1 一條線的狀態 `AffinityRecord`（新表 `affinity_records`，鍵 `id`＝線鍵＋方向）

```ts
interface AffinityRecord {
  id: string;                    // 'aff:' + lineKey（+ ':' + toId，角色之間才有）
  lineKey: string;               // bondIdForChar 的格式
  charId: string;                // 誰的看法
  toKind: 'persona' | 'char';
  toId: string;                  // 卡鍵或角色 id
  difficulty: 'easy' | 'normal' | 'hard' | 'hell';
  stage: 1..8;
  stageLog: Array<{ stage; fact; at; eventId?; messageId? }>;   // 每升一階留一句事實
  dims: Record<DimKey, { value: number; judged: boolean }>;     // 六維，-100～100，沒依據＝judged false
  weighted: number;              // 六維加權值（保留精度）
  actual: number;                // 實際好感（一位小數）
  indicators: { attraction?: number; desire?: number; curiosity?: number; romance?: number };  // 0～100，沒判定＝undefined
  conduct: string;               // 關係分寸（一兩句，提示詞只帶這個和階段）
  start: { how: 'estimate' | 'manual' | 'fresh'; at: number; snapshot: {...} };   // 重放的起點
  updatedAt: number;
}
type DimKey = 'admire' | 'ease' | 'values' | 'understood' | 'trust' | 'care';
```

- 角色層的設計參數存在角色卡 `CharacterProfile.affinity?: { enabled?: boolean; difficulty?: Difficulty; weights?: Record<DimKey, number>; weightsWhy?: string }`：
  - `enabled` 沒設＝開（Liora 要取代舊的，預設全開；關掉＝不結算、提示詞一字不差）。跟情緒評估開不開無關。
  - `weights` 沒有＝通用。規劃書說同一條線固定用同一組；換權重時照 5.2：用新權重重算基準、保留實際好感，不加不扣（寫一筆 `scene: 'manual'` 的事件）。
  - `difficulty` 是預設，沒設＝一般通用。
- 每條線自己的設定存在 record 的 `setup?: { difficulty?: Difficulty; start?: { stage: number; reason: string } }`：還沒建檔的線也可以先存（record 只有 `setup`、沒有 `start`），建檔時照它。

### 2.2 事件帳 `AffinityEvent`（新表 `affinity_events`，索引 `recordId`）

```ts
interface AffinityEvent {
  id: string;                    // 'A-…'
  recordId: string;
  at: number;
  scene: 'chat' | 'date' | 'call' | 'group' | 'story' | 'pair' | 'summary' | 'manual' | 'build';
  messageIds?: number[];         // 結算時那則回覆（重新生成／刪掉就靠它找回來）
  sameAs?: string;               // 模型說「這件已經記過了」→ 指回那筆，不再結算
  relates?: string;              // 事後得知真相等，關聯原事件、只算新影響
  fact: string;                  // 對方做了什麼、角色怎麼知道（一句）
  dims: Array<{ key: DimKey; level: Level; dir: 1 | -1; amount: number; why: string }>;
  stageUp?: { to: number; fact: string };
  indicators?: Partial<AffinityRecord['indicators']>;
  conduct?: string;
  before: Snapshot; after: Snapshot;        // 六維、加權、實際好感、階段
  change: number;                            // after.actual - before.actual
  limitedBy?: 'step' | 'room' | 'negCap';    // 哪一條擋住了
  deletedAt?: number;                         // 撤回／訊息被刪改
}
```

兩張表要照備份的規矩登記（`allStores`、`textOnlyFieldByStore`、匯出 `switch`、`importFullData`，`backupStoreCoverage.test.ts` 會擋）。提示詞同步讀登記表 `utils/affinity/registry.ts`（跟羈絆的 `registry.ts` 同一招）。

## 3. 結算（純邏輯，`utils/affinity/engine.ts`，零依賴）

照規劃書第 5 節，加三個調整：

1. **單維變動模型只選等級，程式換成幅度**（7.2 那張表）：
   - `tiny` ±1～3、`clear` ±4～8、`shift` ±9～20、`major` 只給負的（−21～−40，要寫實際後果）。
   - 模型可以在等級裡寫一個數字，程式把它夾進那一檔；沒寫就取那檔中間。
   - 這樣它沒辦法每次都給「被理解 +20」。
2. **防刷（從羈絆的親近與信任搬過來）**：
   - 同一類正向事件一天內第 2 次 ×0.5、第 3 次 ×0.2、之後 0。
   - 禮物、讚美、討好一天合計最多 +3（單維）。
   - 道歉沒有行動：第 1 次 +2、第 2 次 0、第 3 次 −2。
   - 已知優點再次出現、重述＝0（規劃書 7.2）。
3. **階段一次最多升一階**，升階一定要有 `fact`。升了會顯示在頭像卡，可以撤回那一筆。

結算順序（每筆事件）：

```
六維各自加上變動（先夾在 -100～100）→ 本輪加權值（照角色權重）
加權差額 = 本輪加權值 − 上輪加權值
若有升階：先開新上限（不補分）
差額 > 0：變化 = min(差額, 難度單次上限, max(0, 階段上限 − 上輪實際))
差額 = 0：變化 = 0
差額 < 0：變化 = max(差額, −10)
實際好感 = 上輪實際 + 變化，夾在 -100～100，四捨五入到一位
保存新六維（受限的差額不留待補）
```

- 難度單次上限：更容易 5、一般 3、更困難 1.5、地獄難 0.8。
- 階段上限照 4.2 的表。
- 換難度、補登前史、手動調高階段都不加不扣；舊分高過新上限就先留著、暫停正向成長，受傷照扣。
- **手動調低階段會扣到新上限**（2026-12-26，網友回報：估到⑤ +50、覺得高了手動改成④上限 35，好感還停在 +50、名片卻寫「先停在上限」）：調低階段就是覺得估高了，好感超過新一階上限的那截拿掉，記在那筆手動事件的 `change`（紀錄寫「上限變低了，好感降到…」，撤回就回來）；調高照舊不補分。以前調低過、還存著高過上限的紀錄，開機時 `fixOverCapAffinity` 照新規則重放一次（重放結果一樣就不寫，不靠旗子）。名片那句照實說：頂到上限才寫「先停在上限」，高過上限（換難度、角色卡寫明的分數）寫「先留著，暫停往上加」（`view.ts` 的 `weightedNote`）。
- **重估以前的紀錄撤回不了、紀錄一長串沒有刪除鍵**（2026-12-26，網友回報）：重估（或換起始關係重估）之後，起點以前的事件還留在 `affinity_events`，重放只看起點之後的，`markDeleted` 存的也只有重放回來的那些，起點以前那筆的撤回標記就沒存進去——按了撤回畫面不變，看起來像「有的角色可以撤、有的不行」。現在撤回標記照樣存（`markDeleted` 另外存起點以前被標的），畫面上起點以前的紀錄收到起點底下、不給撤回鍵（本來就不算分，`AffinityEventRow` 的 `readonly`），名片的最近三筆也只列起點之後的（`view.ts` 的 `isBeforeStart`）。紀錄不會自己消失：撤回、刪訊息、重新生成都靠起點之後的事件重算，所以這些不能刪；能清的是**起點以前的**和**撤回了的**（重放都不算，清掉好感不變，`store.ts` 的 `purgeAffinityHistory`，先問再清）。紀錄頁另外把「只更新了感覺」（`kind: 'state'`）預設收起、一次列 50 筆。
- 四項獨立指標照當下證據直接寫，不套任何上限，不進公式。
- 驗收：規劃書第 8 節八條全部寫成單元測試，六個案例（A～E）的數字逐一對得上。

**重放**：`replay(start, events)` 從起點照時間重算一遍。撤回一筆、訊息被刪、重新生成時，把那幾則訊息結算的事件標 `deletedAt`，然後重放。

## 4. 誰來判斷（模型那頭）

### 4.1 搭情緒評估的順風車

情緒評估每輪本來就會看這一輪對話，所以在同一份 JSON 裡加一段可選的 `affinity`，做法跟親近與信任的 `bondFeeling` 一樣：

```json
"affinity": {
  "events": [{
    "fact": "對方做了什麼、你怎麼知道的（一句）",
    "sameAs": "已經記過的事件 id，沒有就省略",
    "dims": [{ "key": "understood", "level": "shift", "dir": 1, "amount": 15, "why": "…" }],
    "stageUp": { "to": 3, "fact": "…" }
  }],
  "indicators": { "attraction": 90, "romance": 10 },
  "conduct": "願意再單獨約她，暫時不願對外定義兩人的關係。"
}
```

- 那段提示詞帶上：目前階段與成立依據、各維度的**等級描述**（不是數字）、最近 8 筆事件（id＋一句），讓它認得「這件記過了」。
- 明講：沒有新事實就不寫 events（絕大多數輪都不需要）；禮貌、送禮、外貌、正常拒絕、忙、意見不同都不自動加扣；只有角色確實知道的事才算。
- **雲端也通**：即時對話的評估提示詞是本機組好的模板（`emotionEvalCore`），結果原文回本機，由 `applyEmotionEvalRaw` 落地。所以結算全在本機，worker 不用改。
- 落地統一走 `utils/affinity/store.ts` 的 `landAffinityFromEval(raw, char, lineKey, messageIds)`。私聊、雲端收件、主動消息收件都在 `applyEmotionEvalRaw` 叫它；見面的 `applyRaw` 也要叫。

### 4.2 沒開情緒評估的角色

照樣要結算。回覆落庫後（本機）或收件後（雲端），用同一個情緒／日程 API 單獨跑一次「只有 affinity」的評估，提示詞同一份。

### 4.3 第一次建檔

- 新的線、沒有前史：第一次評估時順便建檔，套①、用第一印象（`how: 'fresh'`）。
- 已經聊過的線：背景裡跑一次估算。讀這些材料：角色卡、關係清單、記憶宮殿與月度總結、最近聊天。也把舊數字當參考：日程/情緒的好感度舊分、羈絆的親近與信任。
  - 輸出：階段＋成立依據、六維（附 judged）、四項指標、關係分寸。程式算 `actual = min(加權值, 階段上限)`。
  - 估完標「自動估的」，頭像卡上可以進全螢幕頁調整：改階段、六維、難度、重估。
- 角色卡上寫明了起始關係或分數的，以它為準（規劃書 5.2）。
- **異常值檢查**：陌生人六維全高、或沒前史卻填⑤以上，退回重估一次。還是一樣就照①的上限收，並標記待確認。
- **2026-12-14 改成照相處的量檢查**（Liora：Julian 人設寫了感情迴避、才聊一個晚上，卻被估成④、六維五六十；她指定了③之後，以前的檢查整個跳過）：
  - 先算「實際相處了多少」（`engine.ts` 的 `estimateEvidence`）：訊息照 3 小時空檔切成幾段（不到 4 則不算一段；只載入最近一截、更早還有的多算一段），記憶照日子算，兩邊取大的。角色之間：他們的故事一章算一段；角色卡寫了對方的關係描述＝有前史（`backstory`），不照量限制（2026-12-15 起人設提到對方的名字也算，見下）。
  - 這個量寫進建檔提示詞（`estimateEvidenceLines`）：幾則、幾段、幾條記憶；沒指定階段時說「只相處過一段的最多②、六維多半 -10～30、不要從人設想像沒發生過的經歷」；指定了說「那段前史當真，六維照依據估」；人設慢熱、迴避的從更低的地方起算。不給量時提示詞一字不差。
  - 檢查（`anomalyReason`，本機算、不打 API）照量給上限（`evidenceLimits`）：0 段＝最多①、平均 15、單項 40；1 段＝②、30、50；2 段＝③、45、65；3～4 段＝④、60、80；更多不限，只擋六維全滿。相處 ≤ 1 段時吸引力／性慾／戀愛意願兩項 ≥ 80 或戀愛意願 ≥ 70 也擋。
  - 用戶指定的階段：階段照用、不檢查，六維照「那一階代表的相處量」檢查（③＝兩段、④＝三段，⑤以上不限）。
  - 擋下來才多問一次（帶上原因）；還是一樣就照量往下收（`fitEstimateToEvidence`：階段收到撐得起的最高、指定的不動；單項收到上限、平均超過就把正的等比例往下壓；相處太少時吸引力 ≤70、性慾 ≤60、戀愛意願 ≤50），標待確認，紀錄頁寫「跟你們相處的量對不上，先往下收了」。
- **2026-12-15 寫明的前史也算**（Liora：B 是 A 的大學好友、A 的卡寫「難得信任、無條件投資他開公司」，只因為角色私聊沒聊過就估成①、六維個位數；A 和父親沒互動過、卡上寫「父親只給物質」，結果六維全負、連情感牽掛都是負的）：
  - 相處的量只是聊天和記憶的量。提示詞改成：人設、角色卡、關係欄、世界設定裡寫明的兩人之間的前史（家人、認識多年、一起經歷過什麼、把什麼交給過對方）也是真的共同經歷，照它判階段和六維，並把寫明前史的那句**照抄**在 `backstory`；只寫個性、沒寫到跟對方發生過什麼的不算。階段那行改成「聊天、記憶、材料裡寫明的前史都算；什麼都沒有才是①」。
  - **本機驗證**（`engine.ts` 的 `backstoryQuoteHolds`，不打 API）：那句要真的在材料裡（去掉空白標點比對，或其中一截 ≥ 8 字對得上），而且要提到對方的名字／別名或關係字眼（父母、兄弟、同學、室友、好友、從小、多年…；單字的「女」「夫」不算，免得「獨立的女性」過關）。驗過了才當有前史、不照量限制；Julian 那種只寫個性的照舊照量擋。擋下來重問時會說「backstory 寫的那句不算」。
  - 角色之間：A 的人設或簡介提到 B 的名字／別名（≥ 2 字）也當有前史（`pairHasBackstory`），不只看關係欄；角色私聊建檔的人設材料從 4000 字放寬到 8000 字（`pairMaterials.ts`），長人設後面寫的前史才讀得到。
  - **六維分開判**：提示詞多三行——在乎不等於喜歡、負的只放在有反向依據的那一面；情感牽掛（care）很少是負的，家人、認識多年的人被冷落、渴望對方認可的那一方 care 反而偏高，不滿寫在 ease、understood、trust，只有材料寫明不在乎、斷絕、恨對方才給負；寫明前史的家人、多年好友 trust 就高。
  - **第二眼**（`mixedFeelingsReason`，本機算）：有前史、六維判了三項以上全是負的、連 care 都是負的，帶著原因再問一次；第二次沒被照量擋就收下（不收就留第一次的）。
  - 驗過的那句存在紀錄的 `start.backstory`，紀錄頁起點那張卡寫「照角色卡寫的前史估：「…」」。用戶指定了階段時，提示詞改成「那段前史當真，六維照那種關係該有的樣子判，跟這一階相稱」（以前是「不要因為階段就往高寫」）。
  - **重估本來就是六維一起重估**（`applyAffinityBuild` 整個換起點：階段＋六維＋指標，之前記的事留著不重放）；以前看起來沒變，是因為同一套照量的限制又把它壓下去。

## 5. 給角色看的（提示詞）

- 私聊核心上下文加一段 `affinity`（`ChatPrompts.buildSystemPromptParts` 的 `segments` 要跟著加，`chatPrompts.segments.test.ts` 和上下文統計的分類表要改）。
- 寫法是質性的，不出現數字：
  - 「你們目前在『首次相處』：……（成立依據）」
  - 「你還沒見過 TA 處理大事，信任還沒驗證」（低或未判定的維度轉成一句）
  - 「現在不願意把關係定義成戀愛」（戀愛意願低的時候才寫，高的時候不寫）
  - 關係分寸那一兩句
  - 一句底線：「照這個分寸說話做事，不要因為一時心動就跳過階段。」
- 雲端：即時對話吃同一串 messages；主動消息 fire_pack 的【角色系統設定】也帶這段。改了要打髒用到它的角色。
- 見面（第 2 批）、電話、群聊各自的提示詞也要接。

## 6. 畫面

### 6.1 頭像卡「關係」分頁（`components/chat/CharacterCard.tsx`）

分頁變成 現在／**關係**／今天／設定。內容照目前聊天的那條線，由上到下：

1. **實際好感**大字（雙向，正的帶「+」），旁邊小字是「看法」（六維加權值），兩個不一樣時才顯示。
2. 階段 chip（「② 首次相處 · 上限 20」）、難度、權重方案。下面一行是升到這一階的那句事實。
3. **六邊形能力圖**：
   - 六個角依序是欣賞、相處自在、價值契合、被理解、信任、情感牽掛，每個角旁邊有分數小牌。
   - 範圍 −100～100：中心是 −100，**虛線那圈是 0（中性）**，最外圈是 100。負的會縮進虛線裡，一眼看得出來。
   - 未判定的點畫空心、小牌寫「未判定」。
4. **此刻**：四項獨立指標的橫條，未判定的寫「—」。
5. **關係分寸**：註明「TA 知道的只有這段」。
6. **最近**：最近 3 筆事件。每筆寫事實、場景、哪幾維怎麼動、實際變化，被擋住的註明是哪一條（例如「地獄難單次上限」），每筆都能撤回。另有一個「全部紀錄」連到全螢幕頁。
7. 還沒建檔的線：一顆「開始記」，或者顯示「正在估算」。
8. **心裡的溫度**（同一頁另一塊，Liora 2026-12-13 定）：這條線的自訂數值量表（佔有慾、焦慮值、醋意值、用戶自己加的），標「自訂」，可以就地重新生成。照提示詞每 N 輪重打一次，跟上面那套分開，不進公式、不受上限。文字的心聲留在「現在」分頁。

2026-12-13 給 Liora 看過樣張（Julian 案例 B、地獄難），版面照它做。

### 6.2 全螢幕頁（`components/affinity/`）

- 全部紀錄：照時間排，可撤回、可篩選場景。
- 調整：改階段（附理由）、手動改六維、改難度、重估。一律寫成 `scene: 'manual'` 的事件，可以撤回。
- 權重：通用／這個角色專屬，六格加總要 100；「照人設幫我配」叫 AI 從角色卡建議一組並寫理由，存之前不寫入。
- **說明**（2026-12-23，網友問「共同經歷階段的升級標準是什麼」，希望有說明可以看）：全螢幕頁第三個分頁。這條線現在在哪一階、走到這一階的那件事、下一階要什麼；八個階段的條件與上限（照這條線的難度，四種難度的上限另有一張表）、每一階是靠哪件事走到的（`stageLog`，開始記時就越過的那幾階註明）；怎麼升（一次一階、要有新的、說得出來的事，跨日、換場景、聊得久、生日不算，升了不補分）、上限是什麼、不會自己往下掉、為什麼漲得慢（單次上限、更困難和地獄難的總閘、重複打折、禮物讚美討好一天合計、道歉）、想自己改去哪裡。還沒建檔也能看（只列規則）。資料與數字在 `utils/affinity/stageGuide.ts`，一律讀 `engine.ts` 的常數（`REPEAT_FACTOR`、`CAPPED_TAGS`、`CAPPED_DAILY`、`APOLOGY_*` 為此匯出），`stageGuide.test.ts` 鎖著說明裡的數字跟引擎真的算法一致；畫面 `components/affinity/AffinityStageGuide.tsx`。入口：名片「關係」分頁點階段 chip（帶「？」）、紀錄頁「調整」的「各階段怎麼升？」、角色頁「關係」每條線「設定」裡起始關係旁的「各階段要什麼？」。

### 6.3 設定的位置（不用開聊天）

- **神經鏈接角色頁多一個分頁「關係」**（`apps/Character.tsx` 的 `detailTab`，跟 設定／記憶／印象… 並排；頭像卡的「設定」分頁嵌的就是角色頁，所以聊天裡也改得到）：
  - 角色層：記錄好感（開關）、難度預設、權重（通用／專屬，「照人設幫我配」）。
  - 每條線一列：他認識的每張身份卡（`knownPersonaKeys`）。每列顯示階段和實際好感（還沒建檔就寫「還沒開始」）。可以另外設這條線的難度、起始關係（照人設估＝預設／指定階段＋一句理由），也能點進全螢幕頁，跟頭像卡「關係」分頁的「全部紀錄」是同一頁。
- 聊天設定 → 日程/情緒：原本「好感度」那一區只留一行說明和連結（開角色頁的「關係」分頁），不在那裡設定。
- 佔有慾、焦慮值、醋意值這些自訂數值量表照舊在日程/情緒裡新增、改提示詞。

## 7. 退休與合併

- **日程/情緒的「好感度」預設條目退休**：建檔時拿它的舊分當參考，之後拿掉那一條（只拿 `cm_starter_aff_affection_*`；用戶自己加的條目不動）。新角色的模板不再放它。
- **羈絆的親近與信任併進來（第 3 批）**：
  - 信任＝六維的信任，親近改看實際好感。
  - 羈絆首頁、`BondNowCard`、提示詞的 `feelingPromptLines`、情緒評估的 `bondFeeling` 段全改讀這套。
  - 舊的 `bond_feeling_log` 轉成事件帳，`scene: 'summary'`，保留原文與時間。
  - 等級（積點）不動，那是另一回事。
- **見面預設的狀態欄（第 2 批）**：
  - 提供巨集給匯入的預設用，例如 `{{affinity}}`、`{{affinity_stage}}`、`{{affinity_change}}`。
  - 預設裡寫了好感狀態欄的，在最後補一句「好感照系統給的數字顯示，不要自己算」，讓兩邊一致。
- **劇情的 affinity panel（第 4 批）**：角色對在場的你改讀這套；你對角色那半照劇情原本的 `u_affinity_updates`，因為那是你自己填的。

## 8. 分批

| 批 | 內容 |
|---|---|
| **1** | 引擎（結算、防刷、階段、重放，八條驗收＋六個案例測試）；兩張表與備份；私聊本機＋雲端即時對話＋主動消息收件的結算；沒開情緒評估時的單獨結算；建檔（新線、估算、異常值）；重新生成／刪除／撤回重放；私聊提示詞（含雲端）；頭像卡「關係」分頁（六邊形＋心裡的溫度）；全螢幕紀錄／調整頁；角色頁「關係」分頁（開關、難度、權重、每條線的起始關係）；日程/情緒那區換成連結、舊好感度條目退休；Sore 知識、埋點、文件 |
| **2** | 見面（評估帶段、`applyRaw` 落地、巨集、狀態欄一致）；電話（通話結束時照逐字稿結算一次）；見面與電話的提示詞 |
| **3** | 併羈絆的親近與信任（搬資料、羈絆首頁、事件卡、承認卡、提示詞） |
| **4** | 群聊（逐人，只有知道那件事的成員才結算）；劇情；角色之間（角色私聊、他們的故事、`WorldRelationship` 那條） |

## 9. 還要邊做邊確認的

- 階段③「在另一個獨立情境中主動延續互動」：程式只擋「一次一階」，剩下靠模型判斷加上你撤回。之後看實際用起來，再決定要不要加時間間隔的硬閘。
- 「看法」和「實際好感」兩個數字一起顯示會不會太複雜：先照樣張做，你看了再說。

## 10. 第 1 批落地（2026-12-13）

- 純邏輯：`utils/affinity/engine.ts`（結算、防刷、階段、重放）、`prompt.ts`（評估段、建檔、權重建議的提示詞與解析）、`view.ts`（畫面用的字）。測試 `engine.test.ts`（八條驗收＋案例）、`store.test.ts`、`view.test.ts`、`retire.test.ts`。
- 資料：`affinity_records`／`affinity_events`（DB 88），讀寫一律走 `utils/affinity/store.ts`（每條線排隊寫、改完發 `AFFINITY_CHANGE_EVENT`），提示詞讀同步登記表 `registry.ts`（開機刷一次）。刪角色時 `deleteAffinityOfChar`。
- 結算：開了情緒評估就在同一次評估多帶一段（`evalRun.ts` 的 `affinityEvalSectionFor`，本機和雲端即時對話的模板都帶），落地在 `applyEmotionEvalRaw` → `landAffinityFromEval`；沒開情緒評估時 `runAffinityOnlyEval` 另外叫一次角色的情緒 API（私聊、即時對話送出後、主動消息收件）。`messageIds` 記的是這一來一回（尾端的回覆＋前面 15 分鐘內你說的話），重新生成退掉碰到這些 id 的事件、刪訊息只退全部 id 都沒了的。
- 建檔：`components/affinity/buildRun.ts`。沒建檔的線第一次要結算時發 `AFFINITY_BUILD_REQUEST_EVENT`，OSContext 接到才跑（用私聊只看不送組出來的系統提示詞＋最近 40 則＋這條線的記憶）；估出來不合理重試一次，還是不合理退回第一階並標待確認；建好就把那條線的舊好感度條目拿掉。失敗 30 分鐘內不自動再試。
- 提示詞：核心上下文多一段 `affinity`（緊跟 `bond`），私聊、電話、見面、群聊、劇情的分段接回去都帶它。那幾處共用核心上下文，所以私聊建了檔的線在電話、見面裡也會帶到分寸（照那時的線讀），只是還不結算（第 2、4 批）；沒建檔時一字不差。改了就打髒主動消息的狀態。
- 畫面：名片「關係」分頁 `components/affinity/AffinityPanel.tsx`（六邊形 `AffinityRadar.tsx`），全螢幕頁 `AffinityRecordsPage.tsx`（全部紀錄／調整），角色頁「關係」分頁 `CharacterRelationTab.tsx`（權重在這裡設，不在全螢幕頁；每條線的「設定」是共用的 `LineSetup`，身份卡那條和「對其他角色」都有（2026-12-15 起角色之間也能設難度、起始關係）；已經建檔的線改起始關係預設「存下並重估」：存設定再 `force` 跑一次建檔，階段照指定的、六維照前史重估；另一顆「只換階段」走 `rebaseAffinityStart`：同一個時間點換掉起點、原本估的六維留著、之後的事件照新起點重放，跟「調整」的改階段不同——那個是寫一筆手動事件、實際好感不動）；聊天設定「日程／情緒」的數值那區改叫「心裡的溫度」，上面一行說明連去角色頁「關係」分頁。

規劃書裡兩處對不上，照這樣做：案例裡的階段上限（① 25／20／17／15、② 35／25／22／20）跟 4.2 那張表不同，引擎照 4.2 的表，案例測試用案例自己的上限；Julian 的權重原本加起來 95，測試裡信任算 20。

## 11. 第 2 批落地（2026-12-13）

- 見面：每一輪都結算。開了見面的情緒評估（`utils/dateEmotion.ts` 的 `runDateEmotionEval`）就在同一次評估多帶好感那段（`evaluateEmotionBackground` 不再因為有 `applyRaw` 就不帶），落地在見面的 `applyRaw` 裡接 `landAffinityFromEval(raw, char, { scene: 'date', messageIds })`；沒開情緒評估（或獨立情緒沒有故事可寫）就走 `runAffinityOnlyEval`。`messageIds` 由 `DateApp` 直接給（你那則＋這則回覆），不再往回找。重擲在生成成功、刪舊回覆之前 `rollbackAffinityForMessages(…, 'regenerate')`；刪單則、多選刪、歷史裡刪都接 `'message'`。
- 電話：掛斷（`CallApp` 的 `finishCall`）時照整通電話的逐字稿算一次（`utils/affinity/callSettle.ts`，`scene: 'call'`），電話本來沒有情緒評估，所以一律單獨評、用角色的情緒 API；背景是這通電話最後一輪的系統提示詞（沒有就用核心上下文），逐字稿最多 160 則、標題寫明是剛掛斷的整通。事件記這通電話全部的訊息 id；刪掉那筆通話記錄就撤回。
- 巨集（`utils/meetingPreset/macros.ts`，值由 `utils/affinity/presetMacros.ts` 的 `affinityMacroValues` 給）：`{{affinity}}` 實際好感（一位小數）、`{{affinity_stage}}` 階段（「③ 再度往來」）、`{{affinity_change}}` 最近一筆事實動了多少（帶正負號，存在紀錄的 `lastChange`，重放時跟 `recent` 一起重算）。見面、電話、私聊三種自訂預設的組裝和見面的正則（送出前、顯示）都帶；沒開、沒建檔時三個都是空字串。
- 狀態欄一致：預設裡開著的條目寫到「好感」或 affinity（`presetMentionsAffinity`），送出時最後補一句【好感狀態欄】照系統的數字寫、不要自己加減、不沿用上一則（`affinityStatusLine`；有 assistant 預填時插在預填前面，`withAffinityStatusLine`）。內建預設不提好感，所以送出的字跟以前一樣；分數照舊不進內建提示詞。
- 提示詞：見面、電話的內建與自訂預設本來就讀核心上下文的 `affinity` 段（第 1 批接好的），這批沒改。
- 測試：`utils/affinity/batch2.test.ts`（見面的 id 與重擲、巨集、狀態欄那句、預填前插入、電話預設、電話逐字稿）。

## 12. 第 3 批落地（2026-12-13）：羈絆的親近與信任併進來

- **對應**：親近＝實際好感（−100～100，旁邊寫階段），信任＝六維的信任（沒判定寫「未判定」）。羈絆首頁的「我們現在」（`components/bond/BondNowCard.tsx`）讀這條線的好感度紀錄（`affinityIdForLine(space.id)`），還沒建檔的顯示「還沒建檔——去看看」。
- **還沒修好的事（傷）搬進引擎**：快照多一個 `hurts`（`AffinityHurt`：哪件事、什麼時候、扣了多少、修好沒）。一筆事實裡有負向的 `shift`／`major` 就記一筆傷（背叛、劈腿或有 `major` 的算重大），扣掉的量＝那幾維負向加起來。`tag: 'repair'` 的事實修一筆傷（模型在 `repairs` 寫是哪一筆，沒寫就最近那筆），這筆的正向最多補回那筆傷扣掉的 70%（`REPAIR_RATIO`，減掉已經補過的）。傷擋不了升階，靠提示詞（「還沒修好的事」那句，評估段也列出來讓模型知道可以修哪一筆）。重估、改起點時開著的傷照樣帶進新起點。撤回那筆傷或那筆補救，照重放算回來。
- **怎麼修**：聊天裡真的補救了模型自己記（評估段的 `repairs`）；好感度紀錄頁最上面列「還沒修好的事」，按「好好談過、也補救了」寫一筆 repair（`repairAffinityHurt`，信任 shift＋牽掛 clear 的正向，照上限收）；羈絆的事件卡「好好談一次」演完選成了、承認卡「和好了」也叫它（事件卡記那幾則訊息的 id，刪掉就撤回）。
- **搬資料**（`utils/affinity/legacyFeeling.ts`＋`store.ts` 的 `importLegacyFeeling`，開機時 `components/affinity/legacyFeelingRun.ts` 跑，OSContext 在 `refreshAffinityRegistry` 之後叫）：
  - 只搬身份卡 × 角色、有 `bonds.feeling` 或有舊事件帳的線；搬過的紀錄記 `legacyFeelingAt`，不再搬。這條線還沒有好感度紀錄就開一筆（沒建檔）。
  - 舊的 `bond_feeling_log` 每一筆變成一筆 `kind: 'state'`、`scene: 'summary'` 的事件（id `legacy_<舊 id>`），原文、時間、類別照存，原本的 Δ 放在 `legacy`；撤回過的照樣標撤回；不帶訊息 id（刪訊息不會動到它）。**不計分**：建檔時已經拿那兩個數字當參考，第 1 批以後兩套又並行，再算一次就重複了。紀錄頁照時間列著，寫「舊的親近與信任紀錄（不另計）」，不能撤回。
  - 還沒修好的傷帶過來（id `legacy_hurt_<舊 id>`，扣掉的量＝當初親近和信任扣的加起來、補過的記在 `recovered`）：建檔了的放進起點再重放；沒建檔的先記在紀錄的 `carriedHurts`，建檔時放進起點。
  - 羈絆那邊的 `bonds.feeling`、`bond_feeling_log` 不刪（表照舊備份），只是沒人再讀寫；刪角色、刪身份卡、刪關係時照舊一起清。
- **冷落不照現實時間記**：羈絆以前「一週沒說話記一筆冷落」的規則不搬過來（Liora 2026-12-13：很多人不會天天玩，現實裡沒開 App 不等於故事裡冷落 TA）。故事裡真的冷落了（聊天裡說了、做了），照樣由評估記 `tag: 'neglect'` 的事實。
- **拿掉的**：情緒評估的 `bondFeeling` 段（本機、雲端即時對話模板）與落地、每日總結後的親近與信任結算、「開始記」與起點估算、親近與信任的詳細頁（羈絆裡同一個入口改開好感度紀錄頁）、`utils/bond/feeling.ts`、`components/bond/feelingRun.ts`、`BondFeelingPage.tsx`。`utils/bond/feelingStore.ts` 只剩刪舊帳的三個函式。
- **提示詞**：羈絆的關係段不再帶親近與信任（`bondPromptBlock`；只有 `feeling` 沒有別的內容的空間，這段就不出現了）。好感段（`affinityPromptBlock`）多兩句：還沒修好的事；羈絆開著又定了路線的那句規範（友情不獨佔不曖昧、戀愛可以要專一但不能控制、親情不情緒勒索，`AFFINITY_ROUTE_LINE`）。沒有傷、沒有路線時跟第 2 批一字不差。
- **事件卡**：「先把沒修好的事談開」的擋法和提早開的判斷都讀好感度（`lineHasOpenHurt`）。
- 測試：`utils/affinity/batch3.test.ts`（傷的記法、70% 上限、重放、評估段與解析、讀寫流程、重估保留、搬資料兩種情況、提示詞）。舊的 `utils/bond/bondFeeling.test.ts` 跟著程式拿掉。

## 13. 第 4 批：群聊、劇情、角色之間（2026-12-14 規劃、同批落地）

口徑先講好，底下各節是落點。

- **紀錄照「誰對誰」**：store 的讀寫多一個 `AffinityTarget`（`registry.ts`：id、lineKey、誰的看法、對象種類、對象）。身份卡那種照舊從角色卡的線視圖來（`personaTarget`），角色之間是 `pairTarget(from, to)`，id `aff:pair~A~B:<to>`，兩個方向各一筆、各自建檔、各自的難度權重（照看的那一方的角色層設定）。
- **一則訊息可能被好幾個人結算**：群聊、劇情、角色私聊撤回時不限角色（`rollbackAffinityForMessages(null, …)`）。他們的故事、家園沒有訊息 id，事件 id 記在來源上（`onLanded`），撤回走 `undoAffinityEventIds`。
- **一律單獨評估**：這幾處本來沒有情緒評估，所以全走 `runAffinityOnlyEval`，用看的那一方的情緒 API（`resolveCharacterMeterApi`）。說話的人不只兩個，對話由呼叫端排好名字（`historyText`），場合的特別說明放 `sceneNote`。
- **分數不給角色看**：角色之間原本的「你對 TA 的當前好感度：N」在建了檔之後換成跟私聊同一套分寸（`pairAffinityLines`），也不再要它寫 `[[Δ]]`；手機聯絡人的好感改成跟著好感度的實際值走。

### 13.1 群聊
- 一輪（導演、各自發言）結束時，每位**沒被禁言、看得到這輪你說的話、也認識說話那張身份卡**的成員，各算一次自己對那張卡的看法（`scene: 'group'`）。不認識的卡（陌生人）沒有那條線、不算；旁觀那輪你沒說話、不算；`offstage` 的話成員看不到、不算。
- 背景是成員自己那條線的核心上下文；對話是這一輪（你說的＋成員們的回覆，標名字）加前面一小段；`sceneNote` 說明「群裡別人之間的事，除非也改變了你對 TA 的看法，不然不寫」。
- 事件記這一輪全部的訊息 id。重新生成（刪尾端那串回覆）在刪之前撤回；刪訊息、多選刪照「全部 id 都沒了才撤回」。清空記錄、解散群跟私聊的清空一樣不撤回（清的是記錄，不是那些事沒發生過）。

### 13.2 劇情
- 只算**真實時間陪伴**（`writesToCharacterMemory`）。虛構劇場的戲不是真的經歷，面板照舊是那場戲自己的分數。
- 每段回覆存好後，這一段在場的演員 × 他認識的在場身份卡各算一次（`scene: 'story'`）；對話是最近幾段，標誰寫的。
- 面板「角色對你」那半改讀這套：演員對那張卡建了檔，面板顯示的分數換成系統的實際好感、變化是這一段結算動了多少（存在那段的 `theaterAffinityLanded`）；你對角色那半照舊是你自己填的。
- 重新生成在換掉內容之前撤回那段；刪一層照「全部 id 都沒了才撤回」。

### 13.3 角色之間
- **角色私聊、私訊來回、查手機的對聊、雲端私訊落地**：每一輪存好之後，兩個方向各算一次（`scene: 'pair'`），事件記這一輪新存的訊息 id。背景是 `pairAffinityContext`（人設、角色卡上的關係、聯絡人的備註與瞭解、話題盒、羈絆段；你不在場，跟你的事不放）。
- 建檔（`runPairAffinityBuild`）：材料同上，加角色私聊最近 60 則、他們的故事每章摘要；舊的聯絡人好感、家園關係值只當參考。
- 刪改角色私聊（`utils/pairLineEdit.ts`）：刪掉、從這裡重來照訊息 id 撤回；清空整條跟私聊的清空一樣不撤回。
- **他們的故事**：整理回寫時兩個方向各算一次（對話換成這一章的正文），清單裡多一組「好感度」給你看、勾了才落，事件 id 記在 `story.derived.affinity`；一起刪、重新整理這一章時撤回（「留著」照舊算）。
- **家園**：成員之間的 `WorldRelationship` 跟這套接上——每拍結束，模型寫的關係變化改成兩人之間的事實，照同一個引擎算（`scene: 'pair'`），值顯示系統的實際好感；那一拍的事件 id 記在 `WorldEpisode`，退回那一拍時撤回。NPC 不是角色卡，照舊用家園自己的數字。

### 13.4 第 4 批落地（2026-12-14）
- **核心**：`AffinityTarget`／`pairTarget`／`affinityIdForPair`（`registry.ts`），store 的建檔、設定、落地都帶 `target`（沒給＝身份卡那條線），落地的 `onLanded` 回寫下的事件 id，`undoAffinityEventIds` 照 id 撤回，`rollbackAffinityForMessages(null, …)` 不限角色。刪角色時別人對它的看法一起刪。`lineHasOpenHurt` 對 `pair~A~B` 看兩個方向。
- **建檔**：角色之間跟你的私聊一樣，第一次有事要記時才建（`components/affinity/pairSettleRun.ts` 的 `ensurePairBuilt` 發 `{ charId, toCharId }`，OSContext 跑 `buildRun.ts` 的 `runPairAffinityBuild`）；角色頁「關係」分頁的「對其他角色」也能按「開始記」，也能設這個方向的難度與起始關係（`saveAffinitySetup(char, setup, pairTarget(...))`，建檔時照它；建好了存下去就重估）。
- **群聊**：`utils/affinity/groupSettle.ts`（純邏輯：誰算、哪幾則）＋`components/affinity/groupSettleRun.ts`，`GroupChat` 一輪結束叫；刪、多選刪、重新生成撤回。
- **劇情**：`components/affinity/storySettleRun.ts`（在場且認識的你、結算、面板改寫），面板換算 `utils/storyTheater.ts` 的 `storyPanelScoreOf`／`overrideStoryCToUScores`，送出前加 `buildStorySystemScoreNote` 叫模型照抄；那段記 `metadata.theaterAffinityLanded`，回覆下方一行小字。
- **角色之間**：`settlePairRound`（兩個方向，背景 `components/affinity/pairMaterials.ts`）接在角色私聊頁（你代說的那幾句算同一輪，`trailingImpersonatedIds`）、私訊來回（`deliverSideDm` 整段結束一次）、雲端私訊落地（`landCloudSideDm` 帶 `apiConfig`）、查手機的雙向對話；結算完 `mirrorPairContact` 把聯絡人的好感改成實際好感。建了檔的方向：提示詞（`pairSpeakerCore.ts` 的 `pairAffinityText`／`pairDeltaAsk`，本機與 worker 同一份；雲端名片 `SideEdge.affinityLines`）給分寸、不要 `[[Δ]]`，`commitPairToPhones`／查手機不加 Δ；查手機聯絡人的好感滑桿換成唯讀。刪、從這裡重來在 `applyPairEdit` 撤回。
- **他們的故事**：`components/bond/storyWriteback.ts` 整理時 `askAffinityOnly`（只問不落），清單項目 `kind: 'affinity'`（`utils/bond/storyExtract.ts`），收下時 `landAffinity` 帶 `pairTarget`；撤回在 `components/bond/storyRetract.ts`。
- **家園**：`components/affinity/worldSettleRun.ts`——一拍碰到誰（給了關係變化或提到名字）、各自結算、`syncWorldRelationValues` 把建好檔的邊改成實際好感；`utils/worldHome/engine.ts` 三條路（演一段、重演一拍、整段重演）都接，事件記 `WorldEpisode.affinity`、重演先撤回；建好檔的邊 `applyRelationshipDeltas` 不再加 delta（label 照舊）、提示詞（`prompts.ts` 的 `describeRelationsFor`）給分寸不給數字。
- **畫面**：角色頁「關係」分頁多「對其他角色」（有紀錄的＋手機裡連著真角色的聯絡人）；全螢幕紀錄頁帶 `toChar` 就是角色對角色；羈絆「他們現在」兩條好感讀這套（沒建檔的方向照舊讀聯絡人），能開兩邊的紀錄頁，列還沒修好的事。

## 14. 各階段怎樣算（2026-12-24）

網友回報（Liora 轉）：玩得單純、沒有配角、都是一對一的線，卡在③升不上④。原因是升不升階全交給評估模型照那一句條件判斷——④原本寫「跨場合反覆相處，有選擇時仍願意優先找對方」，模型把「有選擇時」讀成要有第三個人可以選；評估規則另一條又寫了跨日、換場景不算升階，前半句也撐不起來。Liora 也點出「比別人優先」帶著戀愛的排他味道，朋友、家人不該靠「我比別人重要」來證明。

- ④改成「反覆主動回來找對方，相處成了習慣，有事會先想到對方」。要比的是自己的時間、休息和別的事——明明可以不找，還是找了。
- 八階都補一句「算／不算」，放在 `engine.ts` 的 `STAGE_EVIDENCE`（`stageEvidenceText` 寫成一句）：
  - 評估段：`stageUp` 那條後面只接**下一階**那句（`- 下一階怎樣算：…不算：…`），已經是⑧就不帶。
  - 建檔：八階的條件底下各一行（①只有第一印象、不帶）。
  - 說明頁：`stageGuideRows` 每列帶 `evidence`，下一階的框和還沒走過的每一階都列「算」「不算」，「怎麼升一階」多一條「不需要配角、第三個人或世界大事」。
- 寫法的規矩：一對一、沒有配角、朋友家人戀人都要走得通；「對方」兩邊都適用（身份卡和角色、角色和角色）。④寫明不用第三個人、不是比誰更重要、誰主動都算但另一方要樂意接住；⑦寫明兩個人之間的分歧與和好也算、不用世界大事。
- 引擎沒動（一次一階、要有事實、不補分），只改模型看到的字；已經卡在③的人可以先在紀錄頁「調整」手動改成④（不加分，只放寬上限）。
- 測試 `utils/affinity/stageEvidence.test.ts`。

