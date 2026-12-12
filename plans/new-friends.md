# 陌生人與小號：新的朋友

> 狀態：設計定案 2026-12-12（Liora：「沒問題，按照你建議」）。**第 1、2、3 批做完**，第 4 批（雲端）待做。
> 上層：[`persona-line-batch7.md`](./persona-line-batch7.md)（角色自己開小號）、[`persona-line-batch4.md`](./persona-line-batch4.md)（加好友、先加好友才能對話）、[`persona-line-batch6.md`](./persona-line-batch6.md)（配角、AI 生成配角）。

## 0. 為什麼要做

第 7 批把「角色有小號」做完了，但實際上幾乎沒用到：

- **看不到誰有小號**：只有進某個角色的編輯頁、翻到「小號」那一區才看得到，沒有一眼看完的地方。
- **角色幾乎不會自己開**：唯一教它開的地方是私聊提示詞裡一段寫著「這很少用」的話，而且時機是它正在跟你聊天——在跟你說話的當下偷偷開小號回頭加你，本來就不自然。朋友圈、角色私聊都沒教。
- **只有小號會來加你**：配角、陌生人都不會主動加你；小號也要先寫好招呼才會來。

參考 Liora 給的截圖（別的 App 的「新消息」頁）：一個「陌生人與小號：角色可以主動來加你」的總開關，旁邊一個「＋」，下面是「新對話預設先加好友」。

## 1. 定案

1. **「新的朋友」一頁收全部**：訊息列表頂端一列「新的朋友」（有申請時帶數字和頭像），點進去是全螢幕頁：
   - **兩個開關**：「陌生人與小號」（角色可以主動來加你，沒設＝開）、「先加好友才能對話」（從「我的檔案」主頁搬過來，欄位不變 `friendRequestRequired`）。
   - **好友申請**：到了、等你回的（通過／拒絕／封鎖）。
   - **小號總覽**（上帝視角）：誰開了哪些小號、誰開的、為什麼、跟你的狀態；「現在就來」「解除封鎖」；點進去開那個小號的角色頁。
   - **＋**：叫某個角色現在開一個小號（選本人 → 同一份小號表單：自己填或 AI 想、可畫頭像、可寫招呼）；第 3 批起多一項「叫一個陌生人來加你」。
2. **總開關關掉＝誰都不來**：新的申請不排（ALT_ADD 不生效、OPEN_ALT 的招呼不排、提示詞不教來加你）、已經排著的先擱著不出現（不跳提示、列表不顯示），頁面寫「有 N 則申請先擱著，打開就會出現」。角色照樣可以開小號（在朋友圈用），只是不來加你。
3. **角色自己開小號有自己的時機**（第 2 批）：不在跟你聊天的當下，而是**每日總結寫好之後**，照它的人設、那天的總結、最近的朋友圈和你們的關係，判斷一次要不要開；開了寫下理由、要不要來加你和招呼。被拒絕過的小號要不要再來，也在這時候判斷。角色私聊（角色 × 角色）也教。名額照舊是 `altSelfLimit`。
4. **陌生人與配角來加你**（第 3 批），兩種來源都要：
   - 已經在世界裡、但**還不認識你這張身份卡**的角色（主角或配角、在戲裡的）：在朋友圈看到你、在群裡見過你、配角關係裡寫著跟你有關……要有由頭。
   - **AI 照世界設定新生的路人**：生出來就是一張配角卡（走第 6 批 `buildCastCharacters`，`castRole: 'supporting'`），帶著一個來加你的由頭。
   - 招呼要有由頭（「在 XX 的貼文底下看到你」）；通過之後照配角的規矩聊（主動消息預設關）。
5. **頁面關著也要能來**（第 4 批）：第 2、3 批的判斷搬上主動消息 2.0 的後台任務。

## 2. 資料

- `CharacterProfile.altThought?: AltThought`（第 2 批）：本人最近一次在每日總結之後想過的結果，只留一筆。
- `UserProfile.strangerAddsEnabled?: boolean`：「陌生人與小號」總開關，沒設＝開。判斷只走 `utils/newFriends.ts` 的 `strangerAddsOn`。
- 小號的申請照舊存在小號身上 `altFriendRequest`（第 7 批 7c）。
- 第 3 批：不是小號的角色來加你，存在那個角色身上 `incomingFriendRequests?: Record<personaKey, IncomingFriendRequest>`（一個角色可以分別加你好幾張卡；形狀跟 `AltFriendRequest` 同一套：招呼、到的時間、狀態、拒絕次數、上次的招呼，多一格上帝視角的 `reason` 和 `source`：`seen`（世界裡的人）／`new`（新生的路人））。通過＝那張卡加進它認識的卡（沒有主線就當主線），招呼落在那條線。

## 3. 分批

- **第 1 批：新的朋友頁、總開關、小號總覽、＋開小號（做完）**
  - 純邏輯 `utils/newFriends.ts`：`strangerAddsOn`、`visibleFriendRequests`（開關關著回空）、`heldFriendRequestCount`、小號總覽的分組 `altOverview`。
  - 頁面 `components/chat/NewFriendsPage.tsx`（全螢幕）；訊息列表的入口列 `components/chat/NewFriendsEntry.tsx` 取代原本的 `AltRequestsBlock`（申請的通過／拒絕／封鎖搬進頁面）。
  - 小號表單抽成 `components/character/AltDraftForm.tsx`，角色頁「小號」那一區和新頁面的「＋」共用。
  - 總開關接進：OSContext 的小號標籤（ALT_ADD 不生效、OPEN_ALT 照開但不排申請）、到了提一聲那段、`buildOwnerAltPrompt`（關著不教來加你）。
  - 「我的檔案」主頁的「先加好友才能對話」搬走，原處換成一列「新的朋友」連過去（Chat 的主頁分頁由 ChatHub 開那一頁；桌面「檔案」App 由 `UserProfileHome` 自己開）。
  - 從總覽點小號＝開它的角色頁（`characterLaunch` 的 `backToCaller`），按返回由 `appReturn` 回原本的 App、`newFriendsLaunch` 字條讓那一頁重新打開。
  - 你自己在表單寫了招呼：總開關關著也照排，先擱著、打開才出現（AI 寫的 ALT_ADD 關著時不生效）。
  - 埋點：`改陌生人与小号开关`（开关）、`打开新的朋友页`（来源）、`帮角色开小号` 多一個 `来源`。
- **第 2 批：角色自己開小號的時機（做完）**
  - **跟你聊天的當下不再教開小號、不再教用小號加你**：私聊的「你的小號」那段只列小號和狀態、教 ALT_REVEAL（親口說出來本來就在跟你說話的時候）。標籤照舊認得，寫了照樣生效（舊的雲端快照、模型自己寫的）。
  - **每日總結寫好之後想一次**（OSContext 記憶多了一筆那段）：純邏輯 `utils/altDecide.ts`，跑法 `components/chat/altDecideRun.ts`。
    - 誰會想：不是小號、在戲裡（`isOnStage`）、關係線開著；還能自己開（`altSelfRoom` > 0），或總開關開著而且有小號可以（再）來加你（還沒加過、被拒絕過；等回覆中的、封鎖的、已經是好友的不算）。都沒有就不叫 AI。
    - 一次補好幾天的總結只看最新那天，而且那天離今天超過 3 天就不想（補舊帳不是「今天」）。同一筆總結只想一次（`altThought.memoryId`）。
    - 想的時候帶：角色自己的核心上下文（`buildCoreContext`，那條線的你）、那天的總結、最近的朋友圈（`getMomentsContextForChar`）、小號清單與狀態（含上次被拒時說的話）、還能開幾個、上次想的結果和隔了幾天。用角色自己的對話 API（`resolveCharacterChatApi`）。
    - 輸出 JSON：`thought`（心裡話）、`open`（開一個：網名、簡介、理由、頭像畫什麼、招呼）、`add`（哪個小號、招呼）。照舊走 `ALT_ACTION_EVENT`（同一條路：名額、撞名、總開關、預設頭像、背景畫頭像、排申請都一樣），小號的頭像照 `appearance` 畫。
    - 結果記在本人身上 `altThought`（只留最新一次：什麼時候、哪天的總結、開了什麼、加了誰、心裡話），新的朋友頁「角色最近想過」上帝視角看得到（7 天內的）。
  - **角色私聊也教**：`runRealConversation` 多 `altNoteA`／`altNoteB`（`buildOwnerAltPrompt` 的 `scene: 'pair'`：列小號、教 OPEN_ALT 和 ALT_ADD、不教 ALT_REVEAL），兩邊回覆裡的小號標籤一律剝掉，有教才收進 `altA`／`altB`；角色私聊頁和查手機「讓他們聊一輪」送出去（`personaKey` 是那位認識的你那張卡）。被私訊後回的那句不教。
  - 埋點：`角色想过开小号`（结果：开了／加了／都没有），`角色自己开小号` 多一個 `时机`（每日总结／角色私聊／聊天）。
- **第 3 批：陌生人與配角來加你（做完）**
  - **資料**：申請存在來的那個角色身上 `incomingFriendRequests[personaKey]`（`IncomingFriendRequest`：招呼、由頭 `reason`（上帝視角）、來源 `source`（`seen` 世界裡的人／`new` 新的路人）、`trigger`（`auto` 照頻率／`manual` 你叫的）、到的時間、狀態、拒絕次數、上次的招呼）。頻率存 `UserProfile.strangerAdds`（`frequency`：off／rare／sometimes／often，沒設＝rare；`seen`／`fresh` 兩種來源，沒設＝開；`nextAt`／`lastAt`），讀一律走 `strangerAddsSettings`。
  - **新生的路人誰都不認識**：`CharacterProfile.knowsNobody`。有這格時 `withLineFields` 不補主線（不然讀取時會被塞成現在那張卡）、`knowsPersona` 一律不認識、朋友圈 `buildFriendGraph` 不算你的朋友（看不到你朋友可見的貼文和你的留言）。開始認識一張卡一律走 `utils/chatLine.ts` 的 `meetPersona`：誰都不認識就把那張當主線，不然加一條線；`knowPersonaDirectly`（你自己去加它：加好友頁它通過了、直接聊、聊天設定「認識的你」勾一張、角色頁「主線是跟誰」選一張）也走它，而且它正好排著要來加那張卡的申請算通過；加好友頁通過時那幾則訊息落的線照 `meetPersona` 之後的主線算。
  - **純邏輯 `utils/strangerFriend.ts`**：
    - 誰能來 `canSeekPersona`：不是小號、在戲裡（`isOnStage`）、還不認識這張卡；沒有等你回的、沒被封鎖、沒加過（拒絕過的可以再來）。
    - 由頭 `strangerClues`（只算它看得到的，近 60 天）：同一個群且那張卡在場（3）、它在你那張卡的貼文底下留言／按讚（4）、你在它的貼文底下留言（4）／按讚（3）、你那張卡公開的貼文（2，最多兩則）、你在它朋友的貼文底下的留言（2，最多兩則）、認識你的共同朋友（1，最多三位）、它關係清單裡寫著跟你有關的那條（1，提示詞註明不一定是這一位）。
    - 自動走哪個來源 `pickAutoSource`：世界裡有由頭分量 ≥ 2 的人就六成是 TA，不然生路人；只開一種就只走那種。挑人 `pickSeenCandidate` 照分量加權、被拒過的減半、沒由頭的不挑。
    - 提示詞：世界裡的人 `buildSeekPrompt`（system 只給它的角色設定 `buildRoleSettingsContext`，它還不認識你；user 給這張卡對外的樣子（名字、別名、性別、簡介）、由頭、被拒過幾次與上次的招呼；自動時它自己決定來不來，你叫的一定來）；新的路人 `buildFreshStrangerPrompt`（跟「AI 生成配角」同一份人設段落 `CAST_PERSONA_SECTIONS_GUIDE`，帶那位角色的世界、同一個世界的人、這張卡在世界留下的痕跡 `personaTraces`；不寫跟你的關係、人設裡不寫成已經認識你；多一格 `reason`、`greeting`）。解析兩層容錯：`parseSeekDecision`（要有招呼才算來；你叫的寫了招呼就算）、`parseFreshStranger`（走 `normalizeDraft`）。
    - 申請 `planIncomingRequest`：自動第一次 10～40 分鐘後到、被拒之後再來 5～20 分鐘、你叫的馬上到；加過、封鎖了不排；還在等的換招呼不動時間。`decideIncomingRequest`／`unblockIncomingRequest` 跟小號同一套。
    - 頻率 `strangerAutoStep`：總開關關、頻率關、兩種來源都關＝不跑；還沒排過先排（`nextStrangerAt`：偶爾 10～18 天、有時 4～8 天、常常 1.5～3 天），不會一打開就來；到了才來。
  - **跑法 `components/chat/strangerRun.ts`**：`runSeek`（用它自己的對話 API）、`runFresh`（主 API，`buildCastCharacters` 建卡後拿掉主角的線、標 `knowsNobody`、帶申請；關係照名字連到世界裡的人、兩邊通訊錄各加一筆；頭像在背景照它住的世界的畫風畫，沒畫成留預設的）、`runStrangerAuto`（照頻率那一輪，目標是現在用的那張卡；那張卡還有陌生人的申請沒回就先不叫新的）。生路人照誰的世界 `pickFreshLead`：認識這張卡的角色優先（路人才碰得到你），沒有就一位在戲裡的主角。
  - **OSContext**：每 5 分鐘看一次 `strangerAutoStep`，到了先把下一次排好再跑（失敗也不會一直重試）；到了提一聲那段改用 `friendInbox`（小號和陌生人一起）。
  - **回覆 `utils/strangerFriendActions.ts` 的 `answerIncomingRequest`**：通過＝`meetPersona`，招呼和「你通過了」落在那張卡的線上（路人是主線、不寫 personaKey；世界裡的人是新的一條線）；之後照配角或主角原本的規矩聊（新線的主動消息從關開始）。
  - **頁面**：`utils/newFriends.ts` 的 `friendInbox`（取代 `visibleFriendRequests` 給畫面用：小號和陌生人一起、新的在前；總開關關著回空）、`heldFriendRequestCount` 也算陌生人的；入口列、「我的檔案」、新的朋友頁都用它。新的朋友頁多「陌生人多久來一次」（四檔＋兩種來源，總開關開著才顯示）、申請卡片上的「上帝視角：由頭」、「陌生人與配角」一區（誰來加過哪張卡、由頭、狀態，封鎖的可以解除，點進角色頁；通過超過 7 天的不列）；右上「＋」改成先選「叫一個陌生人來加你」或「幫角色開一個小號」（全螢幕），前者是 `components/chat/StrangerCallForm.tsx`（加哪張卡、世界裡的誰（列出由頭）或照誰的世界生路人、方向）。
  - 埋點：`陌生人来加你`（来源、方式、第几次）、`回复陌生人好友申请`（结果、来源）、`改陌生人来加你频率`（频率）。
- **第 4 批：雲端**（第 2、3 批的判斷變成主動消息 2.0 的後台任務，頁面關著也會來）。
