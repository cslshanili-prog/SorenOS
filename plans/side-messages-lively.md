# 私下找人 2.0：角色自己去找人、自己惹事

> 狀態：Liora 2026-12-12 照建議定案（數字照第 4 節括號）。**三批都做完**（見文末「第 1 批實況」「第 2 批實況」「第 3 批實況」；角色之間說話用哪組 API 見第 8 節，2027-01-02 起用系統設置的主動消息單獨 API）。上層：[`side-messages.md`](./side-messages.md)（第 1 版：PRIVATE／DM 標記、名單、拉黑擋、額度）。

## 0. 為什麼要改

用戶回報「我們的比較難觸發」。對照的例子：玩家玩一張卡，一個配角（喜歡角色 A 的情敵）來加你，你回了幾句——
別的 App 裡，她聊完兩分鐘就自己跑去跟角色 A 說「你的小秘密終於接電話了，她以為我是你朋友」，A 回「Camille. Don't.」，
之後你說「找錯人了，去問他」，她又回頭去找 A。**整個環境自己在動、自己在製造衝突。**
我們這邊同一個情境：love & peace，什麼都沒發生。

Liora 的定調（2026-12-12）：

- 用戶在 Soren 裡是在**玩**：要的是自動觸發、自動製造衝突和情節張力，像真實情境的模擬，不是每件事都要自己手動設置；
  單純聊天陪伴的話，打開官方的 Claude 聊就好了。
- 所以自動找人要**活潑**：判斷有衝突——找；有戲劇性——找；聊到好玩的想分享——找；聊到疑惑不解的——找；其他（八卦、告狀、
  炫耀、擔心、試探、討救兵……）也找。
- **不想讓角色主動找人的用戶不會開這個功能；開了＝想看到這件事一直發生。** 所以開著時不壓、不寫「罕見」。
- 角色私訊別人時**不用特別提示**，那個角色私聊的列表那一列多一個未讀數字氣泡就好，讓用戶自己發現也很有意思。

## 1. 現在為什麼難觸發（第 1 版的實況）

1. **提示詞在壓它**：那段標題「罕見，真的有事才用」，結尾「不要每次都用」「沒有要找誰就不寫」；群聊寫「默認 0 條、絕大多數輪次都是 0」。
   而且它跟拉黑、SUSPECT、羈絆邀請、約定、禮物、小號……十幾種標籤擠在 `interact` 段，模型專心回你的時候幾乎不會碰。
2. **只有一個時機**：只能在回你的那一則裡順手寫一行標記；沒有「聊完了、心裡還掛著這件事，過一會兒去找人」那一步。
3. **名單只有名字**：「可以找：Julian」，沒寫她跟 Julian 是什麼關係、為什麼可能想找他。
4. **陌生人的動機斷了**：她來加你的由頭（`incomingFriendRequests[key].reason`）是上帝視角，通過之後不進她自己的提示詞，她只剩那句招呼。
5. **找完就停**：被私訊的人只回一句（`runPairRound`，不教私下找人＝深度 1），不會變成一段來回，也不會回頭來找你。
6. **看不到**：你的私聊裡角色 DM 別人完全沒有痕跡；角色私聊那一列的未讀永遠是 0，而且只在「角色私聊」篩選裡才列出來。

## 2. 定案方向（待確認）

### 2.1 開關：開著就活潑

- 沿用現有的開關（你的私聊：角色聊天設定「允許 TA 私下找別人」`sideMessagesOff`；群聊：群設定兩個；角色私聊：那段私聊的設定兩個），
  說明文字改成「會自己去找人、可能惹出事情」。**開著就照活潑的寫法教、照下面的時機自己想**，關著就完全不教、不想。
- 不另外加「多常」的檔位：開了就是要看。只保留防失控的硬擋（見 2.6）。
- **2026-12-15 改**：開關改成沒設＝關、加了「多常」滑桿、群聊一輪結束改成一次挑一位，見第 10 節。

### 2.2 提示詞鬆綁（回你的當下也能找）

`buildSideMessagePrompt`／`buildGroupSideMessageNote` 重寫：

- 拿掉「罕見」「不要每次都用」「默認 0 條」。改成：「像真人一樣，聊到某件事，你想找誰說、問誰、跟誰對質、去誰那裡告狀或炫耀，就去——
  有衝突、有戲、好玩想分享、搞不懂想問、擔心、八卦都算；會惹出麻煩也沒關係，那就是你會做的事。」
- 名單每個人帶一行**你跟 TA 的關係**（關係清單的描述＞通訊錄備註；都沒有就不寫），角色才看得出「Julian 是我想要的人，而這個人在他手機裡」。
- 「拿來吐槽群友」那條禁令留著（那是另一回事：當眾吐槽不需要私下說）。
- 群聊導演模式整輪上限照舊 1＋1，但寫法從「絕大多數是 0」改成「有理由就用」。

### 2.3 聊完之後想一想（主要的觸發點）

新的一步，像每日總結之後想開小號那樣，**單獨花一次請求讓角色想這件事**，不跟回你的那一則搶注意力：

- **什麼時候想**：
  - 你的私聊：那條線停下來（最後一則之後 **3 分鐘**沒有新訊息）、或你離開那個聊天頁，而這一段裡角色至少回過你一次。一段只想一次。你說了話、TA 還沒回完就不算聊完（第 14 節）。
  - 被私訊的人（2.4）回完之後、群聊一輪結束後、角色私聊聊完一輪後，也各想一次（第 2 批）。
- **帶什麼**：角色自己的核心上下文（人設、記憶、情緒、跟你的關係，照它認識的那條線）、這一段的最後 20 則、名單（帶關係，2.2）、
  它剛才在回覆裡已經私下找過誰（避免重複）、**它來加你的由頭**（陌生人／配角，2.5）、最近它私下找過誰（7 天內，避免每次找同一個講同一件事）。
- **想什麼**（提示詞列出來給它選，不是限定）：衝突（對質、宣示、挑撥、警告）、戲劇性（爆料、轉述、說溜嘴）、好玩想分享、疑惑想問、
  擔心想確認、八卦、告狀、炫耀、討救兵、其他。
- **輸出 JSON**：`thought`（心裡話，上帝視角看得到）、`actions`（0～2 個：`type` 是 `dm` 或 `private`、`to`、`why`（上面那幾類的 tag）、
  `messages` 一到三則，像真的連發）。都不想找就 `actions: []`。
- 用角色自己的對話 API（`resolveCharacterChatApi`），溫度偏高。

### 2.4 被找的人：真的回、可以變成一段

- DM 落地後，對方不只回一句：照現在的 `runPairRound`，但讓兩邊**來回最多 3 回合**（每回合各 1～3 則），對方覺得說完了（或甩頭不理）就停。
  寫法照角色私聊同一套（兩邊各用自己的檔案）。
- 回完之後，**被找的那個人也想一次**（2.3 同一個步驟，第 2 批）：要不要來找你（`private`：例如 Julian 收到「她以為我是你朋友」，回頭來私訊你）、
  要不要再去找別人。**一串最多傳 3 手**（A 找 B、B 找你或 C、C 再找誰），到了就停；同一串裡不會再回頭找已經找過的人。
- 你在這串裡被找（`private`）就是你的私聊多一則、那條線未讀＋1，照現在。

### 2.5 陌生人和配角：記得自己為什麼來

- 不是小號的角色來加你（`incomingFriendRequests[key]`）、你通過之後 **14 天內**，它跟你私聊時提示詞多一行「你當初為什麼加 TA：……」
  （`reason`，是它自己的動機，不是上帝視角洩漏）。小號也一樣帶 `altThought` 裡開小號的理由（已經有的話不重複）。
- 2.3 想一想時同樣帶。

### 2.6 硬擋（防失控，不是為了省）

- 照舊：認識才找得到、拉黑中的線不落、下戲的不找、小號不當 DM 對象。
- 同一位角色在同一段只想一次；一串最多 3 手；同一對角色之間 DM 間隔至少 10 分鐘（不然兩個人會在同一件事上無限對講）。
- 角色私聊一回合各最多 3 則、最多 3 回合。

### 2.7 看得到（不跳提示）

- 角色私聊那一列（訊息列表「角色私聊」篩選裡）有**未讀數字氣泡**：自動找人落下的訊息、被找的人回的話都算；打開那段角色私聊就清掉。
- 訊息列表頂端「角色私聊」那個篩選鈕上有小紅點（或總數），不然用戶不切過去永遠不知道。
- 不跳吐司（PRIVATE 落你的私聊那個照舊：那是在跟你說話）。
- 新的朋友頁那種「上帝視角」：角色私聊頁頂端可以看到「Camille 為什麼來找你」（`thought`、`why`），點開才看。

### 2.8 雲端（App 關著也會發生）

- 你的私聊走即時對話／主動消息 2.0 時，2.3 的「想一想」交給 Worker 的後台任務（一次性，停下來 3 分鐘後跑），
  做法照新的朋友第 4 批：本機組好提示詞、雲端到點叫模型、原文送回本機落地；DM 的來回與被找的人想一想也在雲端跑完，
  有人來找你（`private`）就彈通知。

## 3. 分批

- **第 1 批（你的私聊）**：提示詞鬆綁＋名單帶關係（2.2，三處共用的那份一起改）、聊完想一想（2.3，私聊那個時機）、DM 變成一段來回（2.4 前半）、
  陌生人記得自己為什麼來（2.5）、角色私聊未讀氣泡與篩選紅點（2.7）。
- **第 2 批（連鎖與其他場合）**：被找的人也想一想、一串最多 3 手（2.4 後半）；群聊一輪結束後、角色私聊聊完一輪後也想一想；上帝視角的 `thought`。
- **第 3 批（雲端）**：2.8。

## 4. 要 Liora 決定的數字（先照括號裡的做）

- 停多久算聊完（3 分鐘）；一串最多幾手（3）；DM 來回最多幾回合（3）；同一對 DM 間隔（10 分鐘）；陌生人記得由頭多久（14 天）。

## 5. 第 1 批實況（2026-12-12）

- **提示詞**（`utils/sideMessage.ts`）：`buildSideMessagePrompt`／`buildGroupSideMessageNote` 拿掉「罕見」「默認 0」，改成活潑的寫法；
  名單一人一行帶關係（`relationOf`：關係清單的描述＞手機聯繫人的備註，最多 60 字），`charTag`／`nameTag` 匯出給想一想用。
- **聊完想一想**：純邏輯 `utils/sideThink.ts`（時機 `sideThinkDue`、登記表 `soren_side_think_v1` 以 `charId::卡鍵` 為鍵、
  最近私下找過誰 `soren_side_log_v1`（7 天）、提示詞 `buildSideThinkPrompt`、寬鬆解析 `parseSideThink`）；
  跑法 `components/chat/sideThinkRun.ts`（`runDueSideThink`：一次一條，先記想過了再叫 API，私下找你一則一則落、私訊角色併成一段送；
  小號、下戲、拉黑中、關了開關的不想）。登記：`applyAssistantPostProcessing` 每次回你都記 `noteSideThinkReply`（順手找過誰也記），
  送出去時 `sideMessageRun` 記 `noteSideSent`。OSContext 每 30 秒 tick 一次，「你開著那條線」照 `activeApp`＋`activeLineFor` 判斷。
- **DM 變成一段來回**：`deliverSideDm` 最多 `SIDE_DM_MAX_ROUNDS`（3）回合，`runPairRound`／`runRealConversation` 的 `endNote` 教 `[[完]]`、
  回 `aEnded`；同一對 `SIDE_DM_PAIR_GAP_MS`（10 分鐘）內不再送（`soren_side_dm_last_v1`）。
- **記得自己為什麼來**：`strangerFriend.ts` 的 `strangerMotiveNote`（通過後 14 天）、`altDecide.ts` 的 `altMotiveNote`（本人 `altThought.opened` 是它、14 天），
  接在私聊 `volatileState`，想一想也帶；沒有時提示詞一字不差。
- **看得到**：`PAIR_UNREAD_EVENT`（`sideMessageRun.ts`）→ OSContext 加那段角色私聊的未讀（正開著那段就不加，`setViewingPair`）；
  訊息列表角色私聊那一列顯示未讀、「角色私聊」篩選鈕帶總數；群聊、角色私聊頁原本「X 回了 Y 的私訊」的提示拿掉。
- **埋點**：`角色私下找人` 多 `时机`（当下／聊完）；新的 `角色聊完想找人`（结果）。

## 6. 第 2 批實況（2026-12-12）

- **場合**：`utils/sideThink.ts` 的 `SideThinkScene`——`chat`（你的私聊，第 1 批）、`dm`（被私訊完，帶 `chain`）、`pair`（角色私聊聊完一輪）、`group`（群聊一輪結束）。
  登記表同一張 `soren_side_think_v1`，鍵照場合分（`sideThinkKey`：私聊 `charId::卡鍵`、`dm:${pairId}:${charId}`、`pair:${pairId}:${charId}`、`group:${groupId}:${charId}`），
  `markSideThought` 改成吃鍵。時機：`dm` 一登記就到（排最前面），其餘照舊「你正開著那頁就等 3 分鐘沒動靜、沒開著 30 秒」；群聊開著哪個群記在 `setViewingGroup`。
- **一串最多 3 手**：`SideChain {id, hop, visited}`（`nextChain`／`chainCanContinue`／`chainOfMeta`，`SIDE_CHAIN_MAX_HOPS`＝3）。
  `deliverSideDm` 送完、對方真的回了、這串還能傳，就替被找的人登記一個 `dm` 場合；被找的人想的時候名單裡排除這串找過的人（`visited`），
  它再私訊別人時帶 `hop+1`，第 3 手的人不再登記。私下找你（PRIVATE）不算一手、不受這個限制。
- **跑法**：`components/chat/sideThinkRun.ts` 的 `sceneViewOf` 照場合組這一次看到的東西——`dm`／`pair` 讀角色私聊那條線（照 `pairSpeakerOf` 寫名字），
  `group` 讀群最近的訊息（下戲的成員不算，你那句照當時在場的身份卡寫名字）；開關各管各的：私聊、被私訊看角色卡的 `sideMessagesOff`，
  角色私聊看 `pairSettingsFor`（`sidePrivateOff`／`sideDmOff`），群聊看群的 `sidePrivateOff`／`sideDmOff`；兩樣都關或不是群成員就不想。
  提示詞 `buildSideThinkPrompt` 的 `where` 換開頭（「你剛被 Y 私訊」＋傳到你這裡的路、「剛跟 Y 私下聊完一段」、「剛在群 G 裡聊完一輪」），
  非私聊場合的名單說明改成「剛才的事 TA 不一定知道」。
- **誰登記**：角色私聊頁（`PairChatPage` 的 `run()`，兩人各一個；代說後回只登記回的那個）、查手機的真角色對話（`CheckPhone` 的 `handleRealConversation`）、
  群聊（`GroupChat` 的 `noteGroupThink`，導演和各自發言兩種都在翻譯那步之後，這一輪真的開口的成員各一個，代說的不算）。
- **上帝視角**：想一想私訊出去的那則帶 `sideFrom.why`／`thought`／`chain`（`sideMotiveOf` 讀），角色私聊頁那則名字後面寫「私下找來的（第 N 手）」，
  按「為什麼找 X」展開由頭、心裡話、是聊完想的還是當下順手找的；角色自己看不到這些。
- **埋點**：`角色聊完想找人` 多 `场合`（私聊／被私讯／角色私聊／群聊）。

## 7. 第 3 批實況（2026-12-12，雲端）

- **做法**：照新的朋友第 4 批「本機組好、雲端到點叫模型、送回本機落地」，但整串（想一想 → 私下找你／私訊 → 對方回、來回 → 被找的人接著想、再傳下一手）
  都在雲端一次跑完，所以本機要先把雲端會用到的每一個人的上下文傳上去。
- **純邏輯抽成零依賴**（worker 也用）：想一想的提示詞與解析 `utils/sideThinkCore.ts`（`sideThink.ts` 照舊匯出）、角色私訊回一句的提示詞與解析
  `utils/pairSpeakerCore.ts`、「當前時間」那段 `utils/timeBlockCore.ts` 的 `renderTimeBlock`（`ContextBuilder.buildTimeAwarenessBlock` 改呼叫它，輸出一字不差）。
- **契約** `utils/sideCloudJob.ts`：任務種類 `side-think`；
  - **想一想任務**（`amsg:job` 的 `side-think:<lineKey>`）：核心上下文（「當前時間」換成記號 `⟦SIDE_TIME⟧`，到點照角色的時區、曆法、自訂時鐘填）、
    提示詞參數、名單、拉黑中的卡、每一對上次私訊的時間、兩把憑據（想一想用角色自己的對話 API `char:<id>/friends`，私訊來回照本機用主 API `char:<id>/side`）。
    同一條線再回你就交新的一份蓋掉（jobId 對不上的舊任務到點安靜跳過、本機也順手撤）。
  - **角色名片**（新命名空間 `amsg:side`，7 天 TTL）：一位角色在雲端「被私訊後想一想」「私訊回一句」要用的全部東西——兩份核心上下文模板、
    跟每位能私訊的角色之間那段（記憶宮殿用對方名字召回的兩段、羈絆段、備註、瞭解、好感、這一對的時鐘與動作描寫、還沒歸檔的對話、最近 20 則原文）。
    組法在 `components/chat/sideCloudCard.ts`（`relationshipChat.ts` 的 `speakerCloudBase`／`speakerPalaceFor`／`pairBondSuffix` 跟本機同一份），
    想的那位每次重組，一串可能碰到的人（私訊名單往外三層，`sideCloudReach`）半小時重組一次，內容沒變、兩天內傳過的不重傳；
    `utils/sideCloudParity.test.ts` 鎖著「雲端第一句私訊的提示詞＝本機 `runPairRound` 的」。
  - **雲端那串** `utils/sideCloudChain.ts` 的 `runSideCloudChain`（照本機 `applySideThink`／`deliverSideDm`／dm 場合的想一想一步一步搬）：
    一次到點最多叫 24 次模型、跑 8 分鐘（`SIDE_CLOUD_MAX_CALLS`／`SIDE_CLOUD_BUDGET_MS`），跑不完的標 `truncated`；拉黑中的卡寫了也不落。
  - **結果**：照順序的事件（`thought`／`private`／`dm` 帶每一回合的句子、好感、瞭解），`private` 有的話彈通知（標題是找你的人、內文第一則）。
- **worker**：`worker/amsg/src/sideThinkFire.ts`（`beforeFire` 讀任務與名片，第一次想走上游那一次呼叫，其餘在 `llmOutput` 裡用 `resolveLlmCredential` 直接打，
  憑據用完就丟、不掛到任何地方）；`AMSG_BUNDLE_VERSION` 升到 `2026-12-12.2`。
- **本機**：`components/chat/sideCloud.ts`——`queueSideThinkCloud`（`applyAssistantPostProcessing` 記完 `noteSideThinkReply` 就叫，同一條線 5 秒內回好幾則只交一次）、
  `submitSideThinkCloud`（能不能交：總開關、連上了、`ActiveMsg2GlobalConfig.sideCloud` 沒關（`utils/sideCloudSettings.ts`）、兩把 API 配齊、Worker 認得 `side-think`；
  角色回你 3 分鐘後到點）、`syncSideCards`、`applySideThinkCloudResult`（`amsgResults` 分派；私下找你照 `deliverSidePrivate` 帶當時的時間、
  私訊整段照 `sideMessageRun.ts` 的 `landCloudSideDm` 存線、寫兩邊手機、記一筆、加未讀；同一個 jobId 只落一次；被找的人雲端已經想過，本機不再登記）。
  交出去的那段記在 `utils/sideCloudPending.ts`，本機 tick 讓路（`sideCloudCovers`），到點半小時還沒回來才本機接手。
- **刪角色**：`amsg2CharCleanup` 的全量清單多 `sideCard`，那張名片寫空；`side` 那行憑據跟著 `ALL_CREDENTIAL_PURPOSES` 一起刪。
- **只交你的私聊這個場合**：角色私聊、群聊結束後的想一想本來就要 App 開著才會發生，照舊本機跑；被私訊完的那位在雲端那串裡已經接著想。
- **設定**：主動消息 2.0 功能總覽多一張「私下找人」卡（`components/settings/AmsgSideCard.tsx`，交給雲端／有人私下找你時通知，沒設過＝都開），能力表多一行 `side`。
- **埋點**：新的 `私下找人交给云端`（结果）、`切换私下找人云端`（which、action）；`角色私下找人`、`角色聊完想找人` 多 `跑在`（本机／云端）。

## 8. 角色之間說話用誰的 API（2026-12-13，Liora 定；2027-01-02 改順序）

> **2027-01-02 起不看角色自己開的「使用單獨 API」**（Liora：那格大家都以為只管主動消息 2.0 排的消息，私下找人用系統設置那格）。
> 順序改成：系統設置 API 中心的「主動消息單獨 API」 ＞ 開口那位的對話模型 ＞ 主 API。函式還是 `resolveCharacterAmsgApi`，本機、雲端、歸檔摘要都跟著它。
> 雲端名片的比對多算 API 那組（`sideCardHash` 的第二個參數）：換了 API 名片就重傳（別人的名片最晚 30 分鐘），不然被找的那位最多兩天還在用舊的那組。
> 下面是 2026-12-13 那次的做法，除了順序都還照用。

原本角色私聊頁、私訊來回用主 API，聊完想一想用角色自己的對話 API；主 API 通常是比較貴、比較聰明的模型，這些背景的話不該都打它。
改成**誰開口就用誰的主動消息 API**，順序跟主動消息一樣：角色自己開的「使用單獨 API」 ＞ 系統設置 API 中心的「主動消息單獨 API」 ＞ 角色的對話模型 ＞ 主 API，
一律走 `utils/characterApi.ts` 的 `resolveCharacterAmsgApi`。

- **角色私聊頁**（含「讓他們聊一輪」「讓 Y 回」）：A 用 A 的、B 用 B 的（`runPairRound`／`runRealConversation` 的 `api`＋`apiB`）；聊完歸檔的兩段摘要各用各的（`archivePairIfNeeded` 的 `apiA`／`apiB`），羈絆片段與自動日記照舊用主 API。
- **私訊來回**（`deliverSideDm`）：每一回合照誰開口換 API。
- **想一想**（`sideThinkRun.ts`）：用想的那位的。
- **雲端**：每張名片的 `credId` 是 `char:<id>/side`（值是那位的 `resolveCharacterAmsgApi`），雲端那串每次開口用開口那位的名片憑據；任務的 `credId`／`mainCredId` 都是想的那位的 `side`（`mainCredId` 留給舊 Worker）。沒拿 `friends` 那行，因為新的朋友的 `alt-decide` 用它放對話 API，兩邊會互相蓋掉。`AMSG_BUNDLE_VERSION` 升到 `2026-12-13`。
- **不動**：查手機裡真角色雙向對話照舊用查手機的 API；你的私聊、群聊照各自原本的設定。


## 9. 活潑的是頻率，不是口氣（2026-12-13，Liora 回報）

內斂的角色私下找你時突然「誒誒我跟你說他……」，很出戲。原因是那串「會去找人的理由」（爆料、八卦、炫耀…）被讀成要角色變成那種人。

- 三個地方都補一句照人設開口、別 OOC：你的私聊／角色私聊那段（`buildSideMessagePrompt`）、群聊導演那段（`buildGroupSideMessageNote`，說的是「那位成員」）、聊完想一想（`buildSideThinkPrompt`，本機和雲端同一份）。文字只在 `utils/sideThinkCore.ts` 的 `SIDE_IN_CHARACTER`／`SIDE_IN_CHARACTER_GROUP`。
- 想一想的 messages 不再寫「像真的在手機上連發」，改成「話多的人才連發，話少的一則就夠」。
- 不改頻率：開著照樣會找，只是內斂的人一兩句、點到為止，或者憋著不說。
- 私訊來回裡回話的那一位本來就有「保持人設、別 OOC」（`pairSpeakerCore.ts`），沒動。
- 雲端那串用的是同一份提示詞，Worker 要更新才拿得到：`AMSG_BUNDLE_VERSION` 升到 `2026-12-13.2`。

## 2026-12-14 補：名片的記憶召回不再每一對各打一次向量化

Liora 回報系統日誌一秒一筆「向量化備援換家」（×223，重新整理才停）。原因：雲端名片替每位角色對每個可能私訊的對象各組一段（`buildSideEdge` → `palaceFor` → `speakerPalaceFor`），每一段各召回一次；世界裡 N 個人就是 N×(N−1) 次向量化，一個接一個送，碰上硅基流動 429 又每一條換一次家。

- 角色之間私訊的召回（本機 `buildSpeakerContext` 和名片的 `speakerPalaceFor` 同一種）改帶 `hintIsPerson`：對方的名字**不進向量化那段**，只給關鍵詞比對（`hybridSearch` 的文字）和照人找（`mentionedPeople`）。跟那個人有關的記憶靠照人找與關鍵詞帶上來；同一位角色對誰都問同一段話。
- 向量化記住剛算過的（`utils/memoryPalace/embedding.ts` 的 `embedMemo`，文字＋模型＋維度為鍵，10 分鐘、最多 400 條）；重排同樣記住同一個問題＋同一批候選（`rerank.ts` 的 `rerankMemo`）。「測試連線」不走記憶。
- 結果：一次名片同步從 N×(N−1) 次降到大約每位角色一次。測試鎖在 `utils/memoryPalace/recallHintPerson.test.ts`。

## 2026-12-14 補：私訊只找得到朋友

Liora：「不認識的也需要認識＋朋友後才能找」。以前 `sideTargets` 把同一個世界的人都當認識，世界大的時候名單長、雲端名片也跟著要替每一對各組一段。改成只算朋友（`utils/sideMessage.ts` 的 `charsAreFriends`）：

- 算數的：任一邊的關係清單上有對方；或任一邊手機通訊錄裡有連到對方（`linkedCharId`）的好友，沒寫狀態的舊聯繫人算好友。兩人在角色私聊、查手機雙向對話聊過，雙方通訊錄本來就會互加，所以聊過就是朋友。
- 不算的：同一個世界、同一個群；好友申請還在等（`pending`）；任一邊把對方刪了（`deleted`）或拉黑（`blocked`）——就算關係清單上寫著也不算。
- 名單只有一份，所以你的私聊、角色私聊、群聊、聊完想一想、雲端名片（`sideCloudReach` 往外三層也只沿著朋友走）一起變窄。想讓兩個不認識的角色能互相私訊：關係清單加一筆，或在查手機的通訊錄把對方加成好友。


## 10. 預設關＋「多常」（2026-12-15，Liora 定）

有用戶回報群裡「每一輪每個成員都跑去私聊」，而且覺得自己根本沒開。兩件事一起改：

### 10.1 開關預設關

- 五個開關：你的私聊「允許 TA 私下找別人」（`sideMessagesOff`）、角色私聊「可以私下找你」「可以私訊別的角色」（`PairLineSettings.sidePrivateOff`／`sideDmOff`）、群聊「成員可以私下找你」「成員之間可以私訊」（`GroupProfile.sidePrivateOff`／`sideDmOff`）。
- **沒設＝關**。欄位名不改（還是 xxxOff），開＝存 `false`、關＝存 `true`；讀一律 `utils/sideRate.ts` 的 `sideSwitchOn`，寫一律 `sideSwitchValue`。新的讀開關的地方別再寫 `!xxxOff`。
- 舊資料：以前沒碰過開關的人（沒設）會變成關；明確打開過、存了 `false` 的照舊開著。
- 私訊一串往下傳（被私訊的人接著想）也要那位自己的「允許 TA 私下找別人」開著，而且照那位的頻率擲（本機在 `deliverSideDm` 登記時擲；雲端看名片的 `canThink`＋`thinkRate`）。

### 10.2 多常（10%～100%，一格 10）

每個開關打開後下面多一條滑桿（`components/chat/SideRateSlider.tsx`）：

| 地方 | 擲的單位 | 預設 |
|------|----------|------|
| 群聊（私下找你、成員之間私訊各一條） | 一輪擲一次，兩種各擲各的 | 30% |
| 角色私聊（兩種各一條，存在 `PairLineSettings.sidePrivateRate`／`sideDmRate`） | 聊一輪擲一次 | 100% |
| 你的私聊（`sideMessagesRate`） | 一段擲一次（上次想過之後到下次想） | 100% |

- 沒擲中的那一種：說話當下**不教**（提示詞不出現那段、額度是 0，模型自己寫了也剝掉），聊完也**不想**。
- 純邏輯在 `utils/sideRate.ts`（`sideRate` 夾在 10～100、`sideRoll`、`rollSideRound`、`sideRateHint`），零依賴，worker 也用。
- 你的私聊一段擲一次：`utils/sideThink.ts` 的 `sideSegmentHit`（存 localStorage `soren_side_roll_v1`，比上次想過還新、頻率沒改就沿用），說話當下教不教（`chatPrompts`）、收不收標記（`applyAssistantPostProcessing`）、聊完想不想（`sideThinkRun`）一律問 `chatSideOn`，同一段答案一樣。沒擲中也照樣登記這一段，好讓這段收得了尾、下一段重擲。
- 雲端：名片多一個 `thinkRate`（不到 100 才帶），雲端那串在被私訊的人接著想之前照它擲（`sideCloudChain.ts` 的 `thinkAfterDm`）。`AMSG_BUNDLE_VERSION` 升到 `2026-12-15.1`。
- 滑桿每次放手發 `调整私下找人频率`（場合／種類／檔位）。

### 10.3 群聊：一輪結束只想一次、挑一位

以前一輪結束每個開口的成員各自想一次（N 次請求、每人最多 2 個動作），是「每個人都跑去私聊」的主因。改成：

- 一個群一筆登記（鍵 `group:<groupId>`、`charId` 空字串、scene 帶 `members` 和這一輪擲出來的 `allow`），`noteGroupRoundThink` 登記；還沒想之前下一輪又結束就併進去（成員聯集、`allow` 取或）。什麼都沒擲中（或這一輪當下已經用掉了）就不登記。
- 到點時**一次請求**：每位開口成員的核心上下文都放進 system，user 段列每個人各自的名單與最近的群訊息，叫模型**只挑最有理由的那一位**（或都不找），回 `{who, thought, actions}`，每一種最多一個動作。提示詞 `utils/sideThinkCore.ts` 的 `buildGroupSideThinkPrompt`、解析 `interpretGroupSideThink`／`sideThink.ts` 的 `parseGroupSideThink`，準備與跑法在 `components/chat/sideThinkRun.ts` 的 `prepareGroupSideThink`。
- 用主動消息單獨 API（`globalAmsgApi`），沒設才用主 API——背景工作不打主 API（2026-12-13 的規矩）。
- 舊版每位成員各一筆的登記（帶 `charId` 的群場景）一律當想過、不再跑。
- 群聊說話當下那 1＋1 的上限不變，只是沒擲中的那一種額度是 0（`sideMessage.ts` 的 `sideBudgetFor`）。

測試：`utils/sideRate.test.ts`、`sideThink.test.ts`（一段擲一次）、`sideThinkRun.test.ts`（群聊合併、角色私聊的 allow）、`sideMessageRun.test.ts`（沒設＝關、沒擲中不接著想）、`sideCloudChain.test.ts`（thinkRate）、`groupChat/sideOptions.test.ts`。

## 11. 收斂（2026-12-16，Liora 實測回報）

Liora 開了群聊的私下找人，讓群聊一輪後：十幾個角色私聊視窗冒出來、每個 17～26 則未讀還在漲、沒有地方能停；被私訊的角色回的是用戶那邊的劇情（「*7:29 a.m.，舊金山。*」、開始問「妳想從哪個場景開始？」）；一串一定傳滿三手，理由都很瑣碎。（她測的是 PR #394 之前的 dev，但第 10 節的預設關、頻率也擋不住「開了之後」的量。）同時記憶召回報 `Vector dimension mismatch: 0 vs 1024`。

### 11.1 量

- **想一想預設不找**：`SIDE_THINK_BAR`（聊完大部分時候就是聊完了；只有剛才發生一件具體的事、跟某人直接有關、放不下非說不可才找；寒暄、報近況、分享心情、順口八卦都不值得），被私訊完多一句 `SIDE_HEARSAY_BAR`（聽來的事通常到此為止，也不是原樣轉述）；群聊那份同一個口徑（誰都不去是最常見的結果）。格式那行寫「不找人就 `"actions": []`（大部分時候都是這樣）」、thought 要寫出是哪一件事放不下。
- **一次只做一件**：`SIDE_THINK_MAX_ACTIONS` 2 → 1（解析只收第一個認得出來的）。
- **一串最多 2 手**：`SIDE_CHAIN_MAX_HOPS` 3 → 2（A 找 B，B 最多再找一個人）。
- **一小時總量**：全部角色加起來一小時最多私下找人 `SIDE_HOURLY_MAX` = 6 次（私下找你一次、私訊一段一次；同一個人找同一個人、一分鐘內的幾筆算一次，照 `soren_side_log_v1` 算，`sideThinkCore.ts` 的 `sideActsLeftIn`／`sideActsCountIn`）。這是防失控的硬擋：用完之後群聊／角色私聊那一輪不擲（`sideThink.ts` 的 `rollSideRoundNow`）、你的私聊那一段不教（`chatSideOn`）、聊完不想（`sideThinkRun.ts` 照想過記）、私訊送不出去（`deliverSideDm`）、雲端不交（`submitSideThinkCloud`），交出去的任務帶 `left`，雲端那串做到數就停（`sideCloudChain.ts`；沒帶＝舊客戶端，照 6）。

### 11.2 全部停下、全部關掉

- 訊息列表頂端（`components/chat/SideActivityBar.tsx`，掛在 `ChatHub` 的消息分頁）：最近 15 分鐘有人私下找過人、私訊還在來回（`sideMessageRun.ts` 的 `runningSideDms`）、或雲端還有在等的（`sideCloud.ts` 的 `sideCloudWaiting`）就出現，寫出幾次、幾段。
  2027-01-02 起光是在想也出現（以前 TA 每次想完都決定不找人，API 一直打、這條卻不在）：正在打想一想那次請求時、或 15 分鐘內想了 2 次以上（`sideThink.ts` 的 `noteThinking`／`sideThinksWithin`，只記在記憶體）。
- **全部停下**（`sideThink.ts` 的 `stopAllSide`＋`sideCloud.ts` 的 `cancelSideCloudQueue`）：還沒想的登記全部當想過，記下停下的時間（localStorage `soren_side_stop_v1`）；跑到一半的私訊來回在下一回合前看這個時間停下、不再登記被找的人接著想（`sideStoppedSince`）；想一想做下一個動作前也看；還沒交出去的雲端任務取消計時、交出去的撤掉，撤不掉的結果回來時 `replyAt` 早於停下的時間就整串不落。開關不動，之後新的回覆照常。
- **全部關掉**：置中確認後，把每個角色的「允許 TA 私下找別人」、每個群的兩個開關、每段角色私聊的兩個開關都存成關，再全部停下。
- 埋點 `停下私下找人`（动作：停下／全部关掉）。

### 11.3 私訊回話不再胡言亂語

- 原因：私訊回一句的提示詞把跟你的整段私聊（自適應範圍，可能幾十則角色扮演）當背景送進去，模型就接著那邊的劇情寫；任務又是「3-6 句、可連發幾條、信息量夠」，旁白被拆成一則一則。
- 私下找人的私訊一律 `brief`（`runPairRound`／`runRealConversation` 的 `brief`、`buildPairSpeakerPrompt` 的 `brief`，雲端 `speak()` 也帶）：背景只帶最後 16 則、每則截到 160 字（`relationshipChat.ts` 的 `recentContextText`，雲端名片的 `recent` 同一份），標題寫明那是你們之間的事、不要接著那邊的劇情場景時間寫；任務改「1-3 則短訊息，像真的在手機上打字」；沒開動作描寫時多一句只寫打出去的字（不寫 *動作*、（旁白）、時間地點開頭、「語音訊息」標題，你不是在跟用戶說話）。常數在 `pairSpeakerCore.ts` 的 `PAIR_BRIEF_*`。
- 讀回覆：`parsePairReply` 多一個選項 `{ plain, maxLines }`，私訊時 `plain`（沒開動作描寫才開；`plainChatLines` 拿掉 `*…*`、整行的（…）／【…】、拆掉整行的「」）、最多 3 行。
- 角色私聊頁、查手機的對聊（沒帶 `brief`）提示詞一字不差。

### 11.4 記憶召回 0 vs 1024

2026-12-14 加的向量快取（`embedding.ts` 的 `embedMemo`）把同一個 `Float32Array` 交出去，召回時 `vectorSearch.ts` 的 `runInWorker` 把它的 buffer transfer 給 Worker，快取裡那份就變成長度 0，下一次同一句話拿到空向量。快取存進和取出都改成複本，`runInWorker` 也先複製再交；`embedding.test.ts` 鎖著。

測試：`sideThink.test.ts`（總量、停下、私訊只留打出去的字、提示詞）、`sideCloudChain.test.ts`（left、私訊 brief）、`sideCloudParity.test.ts`（brief 時名片和本機一致）、`sideMessageRun.test.ts`（2 手）、`sideThinkRun.test.ts`。`AMSG_BUNDLE_VERSION` 升到 `2026-12-16.1`。

## 12. 想一想照私聊的時鐘（2026-12-24，Liora：「好，照私聊的時間改吧」）

你的私聊停 3 分鐘或你離開聊天頁之後的那次「想一想」，以前核心上下文和提示詞的「現在是」都照現實：私聊設在 12/6 19:00，角色想的時候看到的卻是今天的日期，可能寫出跟劇情對不上的私訊。

- **跟你私聊那段**：照那條線的私聊時鐘（`makeChatClock`）。核心上下文帶 `now`／`clockNote`／`memoryTime`（記憶日期照同一把尺），自定義的不帶你那邊的節假日，跟私聊同一套（`sideThinkRun.ts` 的 `sideCoreTimeOptions`）。
- **被私訊、角色私聊之後那段**：照那一對的時鐘（`pairClockFor`），只換現在，跟角色私聊說話那條路（`relationshipChat.ts` 的 `buildSpeakerContext`）同一套。
- **「現在是」那句**照時間感知三檔（`sideThinkCore.ts` 的 `sideNowTextFor`）：不知道不寫；粗略只寫日期和早中晚；精確照舊（有架空曆法照那個世界的寫法）。以前「不知道」的角色在這裡還是會被告訴現在幾點。
- **雲端**：任務的時間那段帶時鐘（`sideCloudCard.ts` 的 `thinkCoreTemplate` 收 `clock`，流動的記「跟現實差多少」、停著的記「停在哪一刻」，跟 `buildSideEdge` 同一個做法），「現在是」照同一份寫（`sideCloudChain.ts` 的 `sideCloudNowText`；`time` 是 null＝時間感知不知道，兩樣都不寫）；被私訊的人在雲端接著想時，時間那段和「現在是」照名片上那一對的時間（`edgeThinkTime`：差值與那句話用那一對的，等級、時區、曆法用自己的）。任務和名片的 `tz` 留給還沒更新的 Worker。
- 沒設時間、精確那檔：送出去的字一字不差。
- 測試 `utils/sideThinkClock.test.ts`：三檔、私聊時鐘流動／停住、角色私聊照那一對，本機和雲端（交出去 3 分鐘後到點）逐字一樣。`AMSG_BUNDLE_VERSION` 升到 `2026-12-24`。

## 13. 同一段只想一次，擋兩層（2027-01-02，Liora 回報每 30 秒打一次 API）

- 「這一段想過了」以前只記在登記表（localStorage），手機存不住時每個 30 秒 tick 都重想：改成另外記在 `utils/doneMarks.ts`（記憶體＋資料庫），見 `docs/local-settings-area.md` 第 5 條。
- 再加一層不看登記表的：記下「想到哪一則訊息為止」（`markThoughtUpTo`／`alreadyThoughtUpTo`，鍵帶那裡最後一則的 id），之後沒有人再說話就不再想，登記表不管因為什麼壞掉都擋得住；擋到會在錯誤記錄留一筆「私下找人」。私聊、被私訊、角色私聊、群聊四個場合都過它。

## 14. TA 回完才算聊完（2027-01-02，查第 13 節時發現）

- 以前只看「停了多久」，不看 TA 是不是還在寫。雲端一次回覆寫超過 3 分鐘、或你送出後切走 30 秒，就先想一次；回覆到了又算新的一段，再想一次。手機正常時也這樣，等於多打一次 API，而且是在話還沒說完的時候想。
- 現在你說了話、TA 還沒回完就先不想，等 TA 回了、停下來再想。「還沒回完」只在 `utils/replyAwaiting.ts` 的 `isReplyAwaited` 判斷：本機正在寫（`chatReplyLock`）、雲端還沒送回來（`amsgInstantChat` 的待收）、排著晚點回（`delayedReply`）。只算 TA 上次開口之後的，舊帳不算。
- 回覆最後沒回成：不算在等了，前面聊的那段照樣想一次。
- 交給雲端的那份「想一想」也撤掉（`sideCloud.ts` 的 `withdrawSideThinkCloud`），回覆到了會交新的。App 關著時撤不了，雲端照原本的時間想。
- 只管你的私聊。被私訊、角色私聊、群聊本來就是一輪聊完才登記，不用等。
