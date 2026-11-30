# 基本資料：生日、國籍、性別（2026-11-30）

Liora 要的：神經鏈接的角色頁加「生日」「國籍」「性別」三格，生日填了要出現在行事曆。她也同意了另外三件事：身份卡同樣加生日、國籍；羈絆的紀念日小卡帶上兩個人的生日；生日快到時角色知道。

## 資料

| 欄位 | 角色卡 `CharacterProfile` | 身份卡 `UserProfile`／`UserPersona` |
|------|------|------|
| 性別 `gender` | 新欄位，一行字（選單＋自己填，最多 12 字） | 本來就有（`UserGender` 固定選項） |
| 國籍 `nationality` | 新欄位，一行字（最多 24 字，有點選建議） | 新欄位 |
| 生日 `birthday` | 新欄位 | 新欄位 |

- 生日存 `'MM-DD'`（不知道年份）或 `'YYYY-MM-DD'`。有年份才算歲數。2/29 在平年照 2/28 過。
- 身份卡的兩個新欄位跟著卡走：`utils/userPersona.ts` 的 `applyActivePersona`、`applyPersonaOverride` 都會帶過去，不借真實身份的。
- 純邏輯都在 `utils/birthday.ts`：解析、顯示、下一次、歲數、身份段幾行、生日提醒段、誰的生日要給角色看。
- 畫面共用 `components/common/ProfileBasicsFields.tsx`。角色頁放在別名／身份／簡介下面；身份卡編輯頁換掉原本的性別選單。

## 提示詞

- 身份段：`basicsLines` 吐出「- 性別」「- 國籍」「- 生日: 12月2日（現在 26 歲）」，沒填的那行不出。
  - 角色的「你的身份」在 `utils/context.ts` 的 `buildCoreContext`，接在 `charIdentityLines` 後面。
  - 你的那段在 `formatUserProfileBlock`，群聊好幾個你也一樣。
  - 都沒填時跟以前一字不差。
- 生日提醒：`buildBirthdayInjection` 產出「### 🎂【生日】」，接在紀念日段後面（`utils/chatPrompts.ts`）。
  - 本機看 3 天內（含今天），寫「今天／明天／幾天後」。
  - 主動消息的 fire_pack 到點才渲染，相對說法會過期，所以看 7 天內，只寫絕對日期（跟紀念日同一招）。
- 誰的生日（`birthdayPeopleFor`）：自己、這條線的你、關係清單兩邊認識的人（自己記的有寫描述的、別人記到自己的），照角色卡現在的生日；小號不算。
- 排日程（`utils/scheduleGenerator.ts`、`utils/scheduleAutoCloud.ts`）：載入的事件多帶 `ownBirthdayEvents(person)`，角色和身份卡都知道自己哪天生日。

## 行事曆與羈絆

- 生日不存進 `calendar_events`，由 `utils/calendarBirthdays.ts` 現排成「每年重複的紀念日」：
  - id 是 `birthday~char~<id>`／`birthday~persona~<key>`，畫面靠 `isBirthdayEvent` 認；
  - 起點是生日那年，沒寫年份就用 2000 年（閏年，2/29 排得出來）；
  - `note` 放原始生日，算歲數用。
- 行事曆（`apps/CalendarApp.tsx`）：每天那列寫「滿 N 歲」。點了去改：角色開神經鏈接的角色頁（`characterLaunch`＋`appReturn` 回行事曆），身份卡就地開 `UserPersonaEditor`。
- 羈絆（`apps/BondApp.tsx`）：空間的事件多帶 `spaceBirthdayEvents`，參與者寫成這段關係的另一邊，所以 `anniversaryBelongs` 認得，首頁「下一個紀念日」、紀念日小卡、封存與送禮選日子都排得到。
  - 紀念日小卡（`components/bond/BondAnniversaryPage.tsx`）的生日卡：
    - 大數字只寫還有幾天；
    - 日期沒年份就不寫年；
    - 寫「這次滿 N 歲」；
    - 不能刪；點了去角色頁（返回回到小卡）或身份卡改；
    - 照片照樣能換，用 event id 記。
- 順手修：`utils/anniversary.ts` 的 `nextOccurrenceDate` 碰到 2/29 在平年會排出不存在的日期，現在落到 2/28；行事曆的 `eventOnDay` 也一樣。
