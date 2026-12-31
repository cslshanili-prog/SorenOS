/**
 * Soren 自己的更新日誌（使用幫助 → 更新日誌），2026-09-14 從上游分出來之後的部分。新的在前。
 *
 * 外層照日期一篇一篇（跟上游那些舊日誌同一個清單），每篇裡面照功能分節。頁面在 public/changelogs/，
 * 同一個樣板寫的；要加新的一篇就在最前面補一項、放一個 html。id 給「點通知直接打開這篇」用
 * （sessionStorage 的 FAQ_TARGET_SECTION_KEY），不要改舊的。
 */

export interface SorenChangelogEntry {
    id: string;
    title: string;
    subtitle: string;
    date: string;
    src: string;
    accent: string;
}

/** 更新提醒點「看看更新日誌」：打開使用幫助的更新日誌清單（不是某一篇） */
export const FAQ_TARGET_CHANGELOG_LIST = 'changelog-list';

export const CHANGELOG_SOREN_2026_12_31 = 'changelog-soren-2026-12-31';
export const CHANGELOG_SOREN_2026_12_31_TIME = 'changelog-soren-2026-12-31-time';
export const CHANGELOG_SOREN_2026_12_30 = 'changelog-soren-2026-12-30';
export const CHANGELOG_SOREN_2026_12_28 = 'changelog-soren-2026-12-28';
export const CHANGELOG_SOREN_2026_12_26 = 'changelog-soren-2026-12-26';
export const CHANGELOG_SOREN_2026_12_24 = 'changelog-soren-2026-12-24';
export const CHANGELOG_SOREN_2026_12_10 = 'changelog-soren-2026-12-10';
export const CHANGELOG_SOREN_2026_11_28 = 'changelog-soren-2026-11-28';
export const CHANGELOG_SOREN_2026_11_26 = 'changelog-soren-2026-11-26';
export const CHANGELOG_SOREN_2026_11_22 = 'changelog-soren-2026-11-22';
export const CHANGELOG_SOREN_2026_11_19 = 'changelog-soren-2026-11-19';
export const CHANGELOG_SOREN_2026_11_18_API = 'changelog-soren-2026-11-18-api';
export const CHANGELOG_SOREN_2026_11_18 = 'changelog-soren-2026-11-18';
export const CHANGELOG_SOREN_2026_11_16 = 'changelog-soren-2026-11-16';
export const CHANGELOG_SOREN_2026_11_15 = 'changelog-soren-2026-11-15';
export const CHANGELOG_SOREN_2026_11_14 = 'changelog-soren-2026-11-14';
export const CHANGELOG_SOREN_2026_11_11 = 'changelog-soren-2026-11-11';
export const CHANGELOG_SOREN_2026_11_10 = 'changelog-soren-2026-11-10';
export const CHANGELOG_SOREN_2026_11_09 = 'changelog-soren-2026-11-09';
export const CHANGELOG_SOREN_2026_10_22 = 'changelog-soren-2026-10-22';
export const CHANGELOG_SOREN_2026_09_30 = 'changelog-soren-2026-09-30';
export const CHANGELOG_SOREN_2026_09_23 = 'changelog-soren-2026-09-23';

export const SOREN_CHANGELOG_ENTRIES: SorenChangelogEntry[] = [
    // S5.0（11/28～12/31 這一個月）一共七篇：見面是主打，其餘照主題各一篇
    {
        id: CHANGELOG_SOREN_2026_12_31,
        title: '2026 年 12 月 31 日 · S5.0 見面可以好幾個人',
        subtitle: '一場見面可以好幾個角色、人可以來去 · 每位照自己認識的你看你、只記得自己在場的事，情緒好感一次評、語音照說話的人、合照 · 好幾個你同場或旁觀 · 演一場戲與演後筆記 · 大家在哪 · 劇情搬進見面，舊劇情自動搬家 · 三張票與直接見面、場景與微調、這一場用哪個模型 · 幫我回覆接住剛才 · 見面記錄一場一列、可合併 · 變快、邊寫邊照最後的樣子、跳轉鈕 · 拍照重洗改圖 · 台詞翻譯、重新生成語音 · 總結改用記憶副 API',
        date: '2026-12-31',
        src: 'changelogs/2026-12-31.html',
        accent: 'from-orange-50 to-rose-50 border-orange-200',
    },
    {
        id: CHANGELOG_SOREN_2026_12_31_TIME,
        title: '2026 年 12 月 31 日 · 時間：故事裡的鐘走到每個角落',
        subtitle: '時間設定只剩一格「現在是」，流動時寫從幾點起走了多久 · 時間跳轉：見面、私聊、群聊、世界都能跳，見面裡 AI 會自己跳、私聊跟著走 · 世界能設自己的時間和年份寫法，沒設時間的聊天都跟著 · 角色自己的時區優先、所在城市與兩邊的天氣、旅行照故事的日子 · 角色私聊、群聊、電話、日程、情緒、心聲、記憶、朋友圈、主動消息排程都照故事的鐘 · 沒設時間的照舊',
        date: '2026-12-31',
        src: 'changelogs/2026-12-31-time.html',
        accent: 'from-sky-50 to-cyan-50 border-sky-200',
    },
    {
        id: CHANGELOG_SOREN_2026_12_30,
        title: '2026 年 12 月 30 日 · 角色之間與好幾張身份卡',
        subtitle: '新的朋友：陌生人與小號收進一頁，小號在每天總結後自己想、陌生人帶著由頭來加你（App 關著也會來）· 私下找人預設關、有「多常」、一次一件、一小時有上限、可以全部停下 · 角色私聊能刪改清空、給劇情方向、代說連發，照各自的聊天語言說話並補譯文 · 關係每條線都知道全家 · 跟別張卡剛聊的也記得、情緒寫明是對誰 · 角色現拍能照著資料庫的照片、畫進你',
        date: '2026-12-30',
        src: 'changelogs/2026-12-30.html',
        accent: 'from-emerald-50 to-teal-50 border-emerald-200',
    },
    {
        id: CHANGELOG_SOREN_2026_12_28,
        title: '2026 年 12 月 28 日 · 記憶宮殿與記事牆',
        subtitle: '記憶照場景一場一場寫、寫得完整，人稱一律是角色自己的「我」、日期不寫「昨天」 · 很像的交給副 API 看，一件事只記一條 · 群聊、角色私聊、見面也照場景寫，好幾個人一次請求寫完 · 看得到來源、跳得回原文、照人找 · 整理舊記憶、照新寫法重整一段 · 總結不再被誤判重複 · 寫好沒存成的進待存記憶 · 記事牆：一句話的小事、約定做到了沒 · 鍵盤開著滑不動、別的時區日期多一天修好了',
        date: '2026-12-28',
        src: 'changelogs/2026-12-28.html',
        accent: 'from-indigo-50 to-violet-50 border-indigo-200',
    },
    {
        id: CHANGELOG_SOREN_2026_12_26,
        title: '2026 年 12 月 26 日 · 好感度：角色怎麼看你',
        subtitle: '好感度換成系統記：模型只說發生了什麼，分數、上限、階段由程式算，分數不給角色看 · 六個面向、八個共同經歷階段、四檔難度 · 私聊、見面、電話、群聊、角色之間都會記，很久沒來不扣分 · 依戀類型：焦慮型會想多、恐懼迴避型會退半步 · 起點照相處的量和角色卡寫明的前史估 · 紀錄頁多「說明」分頁 · 羈絆的親近與信任併進來 · 第④階一對一升得上去、調低階段降到上限、紀錄可以清',
        date: '2026-12-26',
        src: 'changelogs/2026-12-26.html',
        accent: 'from-rose-50 to-pink-50 border-rose-200',
    },
    {
        id: CHANGELOG_SOREN_2026_12_24,
        title: '2026 年 12 月 24 日 · 備援、主動消息 2.0、思考格式',
        subtitle: 'API 備援補齊：額度用完也換、上下文裝不下只換那一條、冷卻分整把 Key 和那個模型、連著掛越躲越久（5 到 60 分鐘）· 每條鏈可選「好了就回去」或輪班 · 角色自己設的 API 掛了先退一層 · 向量化、重排也能排鏈 · 看得出換了誰 · 主動消息 2.0 設定頁改版：引導、三個分頁、能力表、排著的任務、總開關、人格模擬與夢境交給雲端 · 聊天的消息排期常駐 · 預設自帶思考條目時思考不再漏成氣泡',
        date: '2026-12-24',
        src: 'changelogs/2026-12-24.html',
        accent: 'from-slate-50 to-zinc-100 border-slate-200',
    },
    {
        id: CHANGELOG_SOREN_2026_12_10,
        title: '2026 年 12 月 10 日 · 拾光改版、名片與行事曆',
        subtitle: '拾光改成從你們的聊天寫片段（群聊、TA 的一天、朋友圈、心聲多角度，好幾天一次寫、不重複）· 角色之間讓 AI 補齊過往 · 紀念日小卡 · 角色名片分頁移到左上、設定在卡裡改 · 角色頁「上下文」看每次送出去的東西 · 生日、國籍、性別 · 神經鏈接大圖卡面 · 行事曆一次排一週、先預覽再套用、突發事件、日程能逐段改 · 私聊按表情 · 動作描寫不進氣泡 · 查手機 App 一次裝給好幾人 · 備份進度視窗與 iPhone 修正',
        date: '2026-12-10',
        src: 'changelogs/2026-12-10.html',
        accent: 'from-amber-50 to-yellow-50 border-amber-200',
    },
    {
        id: CHANGELOG_SOREN_2026_11_28,
        title: '2026 年 11 月 28 日 · S4.9 羈絆',
        subtitle: '新 App「羈絆」：你的身份卡和角色、或兩位角色之間的專屬空間，開了才有 · 路線與階段（友情／親情不會被帶成戀愛）· 拾光時間線、收存片刻、角色隨筆、帶去聊聊 · 心意：日記搬進來、盲答問答、紙條 · 約定：願望、約定、默契、里程碑、積點等級、事件卡、親近與信任 · 珍藏：禮物圖鑑、慢寄的信、留給以後 · 他們的故事 · 角色自己寫（本機＋雲端）· 淺色／深色',
        date: '2026-11-28',
        src: 'changelogs/2026-11-28.html',
        accent: 'from-pink-50 to-purple-50 border-pink-200',
    },
    {
        id: CHANGELOG_SOREN_2026_11_26,
        title: '2026 年 11 月 26 日 · 角色名片、朋友圈 API、備份不再被關掉',
        subtitle: '點角色頭像看心聲、此刻、情緒和今天的日程 · 朋友圈可以單獨指定一組 API · 設置頁同類收成一張卡、彈窗放大、調用記錄不再記錯人 · 備份邊壓邊寫，iPhone 不再跑到最後被關掉，還原也一段一段讀；補上漏打包的表 · 配角取代 NPC · iPhone 匯出回來放大、小屋生活動態出不來修好了',
        date: '2026-11-26',
        src: 'changelogs/2026-11-26.html',
        accent: 'from-teal-50 to-emerald-50 border-teal-200',
    },
    {
        id: CHANGELOG_SOREN_2026_11_22,
        title: '2026 年 11 月 22 日 · S4.3 角色的別名、身份、簡介',
        subtitle: '角色頁「描述」拆成別名、身份、簡介三格，有「AI 幫我填」· 清單小字改成「身份 · 簡介」· 角色寫別名也認得出是誰（私下找人、群聊紅包、日程、查手機、家園、Sore）· 批次補別名與身份 · 身份卡也有別名 · Sore 看得到圖、識圖沒成功不卡住、回覆能複製、輸入框會長高 · 見面中那條換顏色 · 聊天頁彈窗不再被白框 CSS 弄歪',
        date: '2026-11-22',
        src: 'changelogs/2026-11-22.html',
        accent: 'from-orange-50 to-amber-50 border-orange-200',
    },
    {
        id: CHANGELOG_SOREN_2026_11_19,
        title: '2026 年 11 月 19 日 · S4.2 劇情裡好幾個你同場',
        subtitle: '面具箱多選：身份卡、你演的角色、原創人物一起在場，也能旁觀，開始之後照樣能改 · 每個角色照自己認識的卡看你 · 真實時間陪伴能好幾張身份卡同場，正文照線寫進記憶 · 關係溫度每個角色對每個你各一格 · 身份卡補充設定合成一格 · 見面開場生成中可以離開',
        date: '2026-11-19',
        src: 'changelogs/2026-11-19.html',
        accent: 'from-emerald-50 to-teal-50 border-emerald-200',
    },
    {
        id: CHANGELOG_SOREN_2026_11_18_API,
        title: '2026 年 11 月 18 日 · S4.1 副 API 中心與備援鏈',
        subtitle: '三組副 API（記憶、情緒／日程、主動消息）搬到系統設置集中填，從預設選 · 角色頁「跟系統設置」· 備援鏈：主用的掛了照順序換下一家再發一次、冷卻 5 分鐘、調用記錄標出來 · 雲端憑據跟著換',
        date: '2026-11-18',
        src: 'changelogs/2026-11-18-api.html',
        accent: 'from-sky-50 to-cyan-50 border-sky-200',
    },
    {
        id: CHANGELOG_SOREN_2026_11_18,
        title: '2026 年 11 月 18 日 · S4.0 行事曆與時間',
        subtitle: '行事曆取代時光契約（月曆／我的／TA 的，配角也能看）· 約定、待辦（角色自己記、自己勾）、紀念日 · 一天／一週／所有人生成，身份卡也能 · 旅行期間換時區 · 自動生成（本機＋雲端）· 時間系統：曆法掛世界、聊天線有自己的鐘、身份卡所在地、時間感知三檔',
        date: '2026-11-18',
        src: 'changelogs/2026-11-18.html',
        accent: 'from-rose-50 to-pink-50 border-rose-200',
    },
    {
        id: CHANGELOG_SOREN_2026_11_16,
        title: '2026 年 11 月 16 日 · 裝扮、聊天語言與你的聲音',
        subtitle: '裝扮 App 取代氣泡工坊（模板綁定、寫穿、預覽、Sore 能改）· 聊天語言：說話語言、夾雜、翻譯（雙語或 DeepL）· 身份卡音色＋私聊語音條 · 群聊你一句我一句、旁觀 ▸ · 切換聊天全螢幕、世界底下分組',
        date: '2026-11-16',
        src: 'changelogs/2026-11-16.html',
        accent: 'from-violet-50 to-fuchsia-50 border-violet-200',
    },
    {
        id: CHANGELOG_SOREN_2026_11_15,
        title: '2026 年 11 月 15 日 · S3.0 Sore 與預設',
        subtitle: 'AI 助手 Sore（答疑、美化、預設、世界書、小組件，按套用才寫、可還原）· 預設 App 與場景預設，私聊／群聊／電話／見面都能用 · 匯入 ST 角色卡、別家聊天、ST 聊天，私聊與見面匯出 · 世界書全局啟用 · 開場白清單 · 先加好友才能對話開關',
        date: '2026-11-15',
        src: 'changelogs/2026-11-15.html',
        accent: 'from-amber-50 to-orange-50 border-amber-200',
    },
    {
        id: CHANGELOG_SOREN_2026_11_14,
        title: '2026 年 11 月 14 日 · S2.0 關係線',
        subtitle: '一個角色認識好幾張身份卡、每張一條線 · 互相認識與小號 · 群聊裡好幾個你 · NPC 變配角、角色私聊、AI 生成配角 · 角色自己開小號 · 私下找人 · 畫風庫與鎖臉強度 · 資料庫生圖改版 · 編輯框全螢幕',
        date: '2026-11-14',
        src: 'changelogs/2026-11-14.html',
        accent: 'from-indigo-50 to-violet-50 border-indigo-200',
    },
    {
        id: CHANGELOG_SOREN_2026_11_11,
        title: '2026 年 11 月 11 日 · 桌面',
        subtitle: '自由排版（4×6 格、拖到哪放哪、往下擠）· Dock 能跟桌面互換、三種樣式 · 內建小組件換尺寸 · 八個範本 · 自己做小組件、匯入匯出 .widget.json',
        date: '2026-11-11',
        src: 'changelogs/2026-11-11.html',
        accent: 'from-amber-50 to-rose-50 border-amber-200',
    },
    {
        id: CHANGELOG_SOREN_2026_11_10,
        title: '2026 年 11 月 10 日 · 資料庫',
        subtitle: '相簿改成資料庫 · 描述、AI 寫與批次 AI 寫 · 分配給角色 · 角色原樣傳手邊的照片（含雲端）· 在資料庫生成 · 文件歸檔 · 私聊從資料庫發照片／文件',
        date: '2026-11-10',
        src: 'changelogs/2026-11-10.html',
        accent: 'from-sky-50 to-indigo-50 border-sky-200',
    },
    {
        id: CHANGELOG_SOREN_2026_11_09,
        title: '2026 年 11 月 9 日 · 見面改版',
        subtitle: '只留閱讀模式 · 匯入 SillyTavern 預設（巨集、正則、裝飾、編輯、匯出）· 一場一場的故事（大綱、總結、完結、時間）· 情緒褪色與線下情緒獨立 · 畫面美化 · 拍下這一刻 · 觀測協議回歸',
        date: '2026-11-09',
        src: 'changelogs/2026-11-9.html',
        accent: 'from-orange-50 to-amber-50 border-orange-200',
    },
    {
        id: CHANGELOG_SOREN_2026_10_22,
        title: '2026 年 10 月 22 日 · 銀行與購物中心',
        subtitle: '銀行改版（Net Worth、流水、固定收支）· 購物中心改版、角色主動下單 · 節假日與國際／台灣新聞 · 主動消息間隔與睡眠 · 好感度可正可負 · 見面分清說出口與旁白 · 世界書對齊 SillyTavern',
        date: '2026-10-22',
        src: 'changelogs/2026-10-22.html',
        accent: 'from-emerald-50 to-teal-50 border-emerald-200',
    },
    {
        id: CHANGELOG_SOREN_2026_09_30,
        title: '2026 年 9 月 30 日 · 朋友圈與多身份',
        subtitle: '共用的朋友圈貼文池 · NPC 正式入群與旁觀欄 · 雙向拉黑與臨時會話 · 同世界多身份隔離 · 精簡人設、對話範例、固定台詞 · 角色主動打電話 · AI 幫我回覆',
        date: '2026-09-30',
        src: 'changelogs/2026-9-30.html',
        accent: 'from-violet-50 to-indigo-50 border-violet-200',
    },
    {
        id: CHANGELOG_SOREN_2026_09_23,
        title: '2026 年 9 月 23 日 · Soren 起步',
        subtitle: '改名 Soren、全面繁體 · Chat 主頁 · 身份卡 · 群聊 NPC 客串、禁言、公告 · 錢包與購物中心初版 · 查手機「軌跡」· 角色自己傳照片 · 聊天設定全螢幕',
        date: '2026-09-23',
        src: 'changelogs/2026-9-23.html',
        accent: 'from-lime-50 to-stone-100 border-lime-200',
    },
];
