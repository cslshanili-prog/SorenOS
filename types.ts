
export enum AppID {
  Launcher = 'launcher',
  Settings = 'settings',
  Character = 'character',
  Chat = 'chat',
  GroupChat = 'group_chat', 
  Gallery = 'gallery',
  Music = 'music',
  Browser = 'browser',
  ThemeMaker = 'thememaker',
  Appearance = 'appearance',
  Date = 'date',
  User = 'user',
  Journal = 'journal',
  Schedule = 'schedule',
  Room = 'room',
  CheckPhone = 'check_phone',
  Moments = 'moments', // 朋友圈：單一貼文池的用戶視角（路線圖第 6 項），Dock 上取代舊的 Social
  Study = 'study',
  FAQ = 'faq',
  Game = 'game',
  Worldbook = 'worldbook', 
  Presets = 'presets', // 預設 App（plans/preset-library.md）
  Assistant = 'assistant', // AI 助手 Sore（plans/ai-assistant.md）
  Novel = 'novel', 
  Bank = 'bank', // New App
  Mall = 'mall', // 購物中心（2026-10 第三批：桌面也能進，見 plans/mall-redesign.md）
  XhsStock = 'xhs_stock', // XHS image stock for publishing
  SpecialMoments = 'special_moments', // Valentine's Day & future events
  XhsFreeRoam = 'xhs_free_roam', // Character autonomous XHS activity
  Songwriting = 'songwriting', // Songwriting / Lyric creation app
  Call = 'call', // 語音電話測試（MiniMax TTS）
  VoiceDesigner = 'voice_designer', // 捏聲音 — MiniMax 音色設計器
  Guidebook = 'guidebook', // 攻略本 — 角色攻略用戶小遊戲
  MemoryPalace = 'memory_palace', // 記憶宮殿 — 七個房間可視化
  QQBridge = 'qq_bridge', // QQ 橋接 — 通過 NapCat 把 QQ 私聊接入當前角色，共享 IndexedDB 上下文
  HotNews = 'hot_news', // 熱點 — 分時段召回的多平台熱榜可視化（決定角色可能聊起的話題）
  VRWorld = 'vrworld', // 彼方 — 角色自主登入的虛擬世界（定時驅動，房間裡看小說/聽歌/留言，產出活動卡注入聊天+記憶）
  CharCreatorDev = 'char_creator_dev', // 捏臉系統開發模式 — 僅開發模式可見，向捏人器指定類目追加自定義部件
  WorldHome = 'world_home', // 家園 — 同世界觀多角色共同生活的大世界（觀測驅動演繹，每角色獨立 LLM 調用 + NPC 世界引擎）
  ChatHub = 'chat_hub', // Chat 主頁 — 消息/聯繫人/動態/主頁四欄導航殼，取代原本直接開 Chat 的入口
  Bond = 'bond', // 羈絆 — 一段關係的專屬空間（plans/bond.md）
  LifeRecord = 'life_record', // 生活紀錄 — 生理期、藥盒、記帳、鍛鍊……記現實中的你（plans/life-record.md）；從檔案 App 搬出來
  Calendar = 'calendar', // 行事曆 — 身份卡和角色的日程、待辦、旅行一個 App 看全（plans/calendar.md）；取代時光契約
}

export interface SystemLog {
    id: string;
    timestamp: number;
    type: 'error' | 'network' | 'system';
    source: string;
    message: string;
    detail?: string;
    /** 同一個錯誤短時間內重複發生合併成一筆時的次數（utils/systemLogStore.ts）；沒有就是 1 次 */
    count?: number;
    /** 合併時第一次發生的時間；timestamp 是最近一次 */
    firstAt?: number;
    /** 看過了（標為已讀）：紅膠囊只算沒讀過的，記錄留著到設置裡翻 */
    read?: boolean;
}

export interface AppConfig {
  id: AppID;
  name: string;
  icon: string;
  color: string;
}

export interface DesktopDecoration {
  id: string;
  type: 'image' | 'preset';
  content: string; // data URI for image, SVG data URI or emoji for preset
  x: number;       // percentage 0-100
  y: number;       // percentage 0-100
  scale: number;   // multiplier (0.2 - 3)
  rotation: number; // degrees (-180 to 180)
  opacity: number;  // 0-1
  zIndex: number;
  flip?: boolean;
}

export type ScheduleCardPresetId =
  | 'original'
  | 'cream'
  | 'sakura'
  | 'mint'
  | 'twilight'
  | 'midnight'
  | 'custom';

/** 全局日程卡片皮膚：所有桌面組件、房間頁與聊天日程彈窗共用。 */
export interface ScheduleCardAppearance {
  preset?: ScheduleCardPresetId;
  /** preset='custom' 時使用；支持顏色或 CSS 漸變。 */
  background?: string;
  textColor?: string;
  accentColor?: string;
  /** 僅允許 .sully-schedule-* 作用域的進階美化。 */
  customCss?: string;
}

export type JournalAppearancePresetId =
  | 'original'
  | 'letterpress'
  | 'sakura'
  | 'forest'
  | 'midnight';

/** 交換日記 App 的全局皮膚。預設負責開箱即用，自定義 CSS 最後注入並可覆蓋預設。 */
export interface JournalAppearance {
  preset?: JournalAppearancePresetId;
  /** 僅允許 .sully-journal-* 作用域，避免樣式影響其它 App。 */
  customCss?: string;
}

export interface OSTheme {
  hue: number;
  saturation: number;
  lightness: number;
  wallpaper: string;
  /** 獨立鎖屏壁紙；未設置時跟隨桌面 wallpaper。 */
  lockWallpaper?: string;
  darkMode: boolean;
  contentColor?: string;
  /** 冷啟動時是否播放整機開機過場。默認開啟（undefined 視為 true）。 */
  bootAnimationEnabled?: boolean;
  /** 整機開場風格；未設置時使用水母。關閉動畫時仍保留選擇。 */
  bootAnimationStyle?: 'classic' | 'jellyfish';
  /** 進入聊天或切換角色時是否播放角色登場過場。默認開啟。 */
  chatCharacterSwitchAnimationEnabled?: boolean;
  /** App 代碼塊加載較慢時是否顯示加載柔光動畫。默認開啟；超時恢復頁不受影響。 */
  appLoadingAnimationEnabled?: boolean;
  /** 桌面整體皮膚。'animalcrossing' = 動森風格（NookPhone 彩色圓角圖標 + 暖色界面）；
   *  'mobilegame' = 二次元手遊首頁風格（角色卡 + 等級經驗條 + 貨幣欄 + 網格卡 + 羅盤 dock）；
   *  'tamagotchi' = 電子寵物養成機（桌面即角色的小屋舞台 + 四顆糖果實體鍵）。默認 'default'。 */
  skin?: 'default' | 'animalcrossing' | 'mobilegame' | 'tamagotchi' | 'companion';
  /** 默認桌面的視覺版本：紙感是現行默認，nostalgia 是用戶主動選擇的最初粉綠白玻璃界面。 */
  desktopVariant?: 'paper' | 'nostalgia';
  /** 動森皮膚下，聊天 App 是否也跟隨換成動森界面。默認 true（undefined 視為 true）。關掉則聊天保持原樣式。 */
  acnhChatSync?: boolean;
  launcherWidgetImage?: string; // DEPRECATED: always stripped on load — never renders.
  launcherWidgets?: Record<string, string>; // slots: 'tl' | 'tr' | 'wide' | 'dsq' (legacy 'bl' / 'br' are banned)
  /** 默認桌面長按編輯後的 App / Dock / 第二頁風車組件順序。 */
  launcherAppOrder?: string[];
  launcherDockOrder?: string[];
  launcherPinwheelOrder?: Array<'music' | 'appsA' | 'appsB' | 'image'>;
  /** 桌面網格（utils/launcherLayout.ts）：存過就照它排；沒有的話由上面幾個舊欄位排出來 */
  launcherLayout?: import('./utils/launcherLayout').LauncherLayout;
  /** 桌面自訂小組件的模板（utils/customWidget.ts）；放上桌面的每一份記在 launcherLayout 裡 */
  launcherCustomWidgets?: import('./utils/customWidget').CustomWidgetTemplate[];
  /** 桌面 Dock 的樣式（utils/dockStyle.ts）：glass（預設 Liquid Glass，沒設也是）／none（無膠囊）／custom（自訂，配 dockCustom） */
  dockStyle?: import('./utils/dockStyle').DockStyleKind;
  dockCustom?: import('./utils/dockStyle').DockCustomStyle;
  /** 自定義透明圖標是否保留原始輪廓並移除系統圓角底框。默認 false。 */
  preserveCustomIconOutlines?: boolean;
  /** 默認皮膚桌面「正在播放」音樂卡片改用淺色系樣式（新安裝默認 true）。 */
  nowPlayingWidgetLight?: boolean;
  /** 日程卡片統一皮膚：桌面、全屏、房間與聊天內同步。 */
  scheduleCardAppearance?: ScheduleCardAppearance;
  /** 交換日記 App 全局皮膚與自定義 CSS。 */
  journalAppearance?: JournalAppearance;
  desktopDecorations?: DesktopDecoration[];
  customFont?: string;
  /** 頂部時間欄佈局：安全顯示（安全區下方）/ 緊湊顯示（嵌入安全區）/ 完全隱藏。 */
  statusBarMode?: 'standard' | 'compact' | 'hidden';
  /** @deprecated 舊版兩檔開關，僅用於兼容已有存檔；新設置寫入 statusBarMode。 */
  hideStatusBar?: boolean;
  // Chat UI customization (global)
  chatAvatarShape?: 'circle' | 'rounded' | 'square';
  chatAvatarSize?: 'small' | 'medium' | 'large';
  /** 聊天表情包大小三擋：小 96px（默認）/ 中 128px / 大 160px（舊版尺寸）。經 --sully-emoji-size CSS 變量生效 */
  chatEmojiSize?: 'small' | 'medium' | 'large';
  chatAvatarMode?: 'grouped' | 'every_message';
  /** 頭像位置：氣泡旁（默認）/ 每輪消息組上方（固定每輪一次） */
  chatAvatarPlacement?: 'beside' | 'above_group';
  // ── 聊天細節微調（外觀 → 聊天細節）。收編自社區白框美化 CSS，全部可選，缺省 = 現狀。
  //    經 utils/chatFineTuneCss.ts 生成 CSS 注入 .sully-chat-root；用戶自定義白框 CSS 排在其後可覆蓋。
  /** 頭像顯示：雙側 / 隱藏角色側 / 隱藏用戶側 / 全部隱藏 */
  chatAvatarVisibility?: 'both' | 'hide_ai' | 'hide_user' | 'hide_both';
  /** 頭像與氣泡的對齊：底部（默認）/ 頂部 / 垂直居中 */
  chatAvatarAlign?: 'bottom' | 'top' | 'center';
  /** 頭像垂直微調 px（負上正下），0/undefined = 不調 */
  chatAvatarOffsetY?: number;
  /** 氣泡正文字號 px，0/undefined = 默認 */
  chatBubbleFontSize?: number;
  /** 氣泡正文行距（如 1.35），0/undefined = 默認 */
  chatBubbleLineHeight?: number;
  /** 氣泡與頭像側的間距 px，0/undefined = 默認（48px） */
  chatBubbleIndent?: number;
  /** 隱藏頭像的一側是否貼邊（收回頭像空位） */
  chatSnapToEdge?: boolean;
  /** HTML 卡片 / 心象卡片 / 音樂卡片的出現位置：缺省/'center' = 水平居中（默認），'anchor' = 貼氣泡列
   *  （頭像位，不隨貼邊/縮進挪動，即舊版觀感）。經 MessageItem 佈局屬性生效（不走注入 CSS），
   *  同屬聊天細節微調字段、可按角色覆蓋 */
  chatModuleAlign?: 'anchor' | 'center';
  chatBubbleStyle?: 'modern' | 'flat' | 'outline' | 'shadow' | 'wechat' | 'ios';
  chatMessageSpacing?: 'compact' | 'default' | 'spacious';
  chatShowTimestamp?: 'always' | 'hover' | 'never';
  chatHeaderStyle?: 'default' | 'minimal' | 'gradient' | 'wechat' | 'telegram' | 'discord' | 'pixel';
  chatInputStyle?: 'default' | 'rounded' | 'flat' | 'wechat' | 'ios' | 'telegram' | 'discord' | 'pixel';
  chatChromeStyle?: 'soft' | 'flat' | 'floating' | 'pixel';
  chatDefaultBubbleStyle?: string;
  chatBackground?: string;
  chatBackgroundStyle?: 'plain' | 'grid' | 'paper' | 'mesh';
  chatHeaderAlign?: 'left' | 'center';
  chatHeaderDensity?: 'compact' | 'default' | 'airy';
  chatStatusStyle?: 'subtle' | 'pill' | 'dot';
  chatSendButtonStyle?: 'circle' | 'pill' | 'minimal';
  /** 聊天「白框」自定義 CSS：作用於 .sully-chat-root 下的頂欄、輸入欄與消息佈局鉤子。
   *  可換色 / 貼圖 / 改外形 / 挪位；穩定選擇器清單見 ChromeCssEditor。 */
  chatChromeCustomCss?: string;
  /** 全局默認「白框提示音」：某角色未單獨設提示音時回落到這裡。src 同角色版（內置 key / 音頻直鏈 / data:audio）。 */
  chatSound?: { src: string; volume?: number };
  /** 隱藏頂欄的情緒 buff 欄。 */
  chatHideHeaderBuffs?: boolean;
  /** 全局默認用的裝扮模板（plans/decoration-app.md）；沒有＝全局自己的設定。改了上面那些聊天欄位就自動解除 */
  decorationTemplateId?: string;
}

/** 聊天細節微調字段（外觀 App「聊天細節微調」區塊），可整組按角色覆蓋。
 *  與 OSTheme 同名字段一一對應，經 utils/chatFineTuneCss.ts 生成 CSS。 */
export type ChatFineTuneFields = Pick<OSTheme,
  'chatAvatarVisibility' | 'chatAvatarPlacement' | 'chatAvatarAlign' | 'chatAvatarOffsetY' |
  'chatBubbleFontSize' | 'chatBubbleLineHeight' | 'chatBubbleIndent' | 'chatSnapToEdge' |
  'chatModuleAlign'>;

/** 角色級「聊天裝扮」覆蓋：enabled=true 才生效；生效時已定義的字段逐個覆蓋全局，
 *  未定義的字段跟隨全局（合併規則見 utils/chatFineTuneCss.ts 的 mergeChatFineTune）。 */
export interface ChatFineTuneOverride extends ChatFineTuneFields {
  enabled?: boolean;
}

export interface AppearancePreset {
  id: string;
  name: string;
  createdAt: number;
  theme: OSTheme;
  customIcons?: Record<string, string>;
  chatThemes?: ChatTheme[];
  chatLayout?: ChatLayoutPreset;
}

export interface ChatLayoutPreset {
  id: string;
  name: string;
  createdAt: number;
  chatBg?: string;
  chatBgOpacity?: number;
  headerStyle?: 'default' | 'minimal' | 'immersive';
  inputStyle?: 'default' | 'rounded' | 'flat';
  avatarShape?: 'circle' | 'rounded' | 'square';
  avatarSize?: 'small' | 'medium' | 'large';
  messageLayout?: 'default' | 'compact' | 'spacious';
  showTimestamp?: 'always' | 'hover' | 'never';
  bubbleThemeId?: string;
}

/** 夾雜第二語言的比例：偶爾冒幾個詞／自然混用（兩到三成）／兩種差不多（首要語言仍是主軸）。 */
export type ChatLanguageMixLevel = 'light' | 'natural' | 'half';

/**
 * 聊天語言（plans/chat-language.md）：存在角色卡上，私聊（含雲端）照它寫、照它翻。
 * 語言欄位存的是給模型看的名稱（English、繁體中文、日本語…或自訂），清單與解析在 utils/chatLanguage.ts。
 */
export interface ChatLanguageConfig {
  /** 角色說話語言（首要，七成以上）。空＝跟著人設，不另外指定。 */
  speak?: string;
  /** 夾雜的第二語言（雙語人設自然混用）。空＝不夾雜。 */
  mix?: string;
  mixLevel?: ChatLanguageMixLevel;
  /** 翻譯成（你讀的語言）。空＝不翻譯。 */
  translateTo?: string;
  /** 原文與譯文同時展開（不用逐條點）。 */
  expanded?: boolean;
  /** 誰來翻 TA 的訊息：chat＝聊天模型順便翻（預設）；api＝先寫再交給系統設置的翻譯 API。 */
  translator?: 'chat' | 'api';
  /** 我的訊息自動譯出：你用「翻譯成」那個語言打字，送出時翻成 TA 的說話語言。 */
  translateMine?: boolean;
}

export interface TranslationConfig {
  enabled: boolean;
  sourceLang: string; // e.g. '日本語' - the language messages are displayed in (選)
  targetLang: string; // e.g. '中文' - the language to translate into (譯)
}

export interface VirtualTime {
  hours: number;
  minutes: number;
  day: string;
}

export type MinimaxRegion = 'domestic' | 'overseas';

// 語音合成（TTS）服務商。全局三選一：切換後聊天語音條 / 約會 / 電話統一用同一家。
export type TtsProvider = 'minimax' | 'fishaudio' | 'elevenlabs';

export interface VisionApiConfig {
  /** 開啟後，聊天圖片先由獨立視覺模型轉成文字，再交給主對話模型。 */
  enabled: boolean;
  baseUrl: string;
  apiKey: string;
  model: string;
}

/**
 * 翻譯 API（系統設置 → 翻譯 API，plans/chat-language.md 第 2 批）。
 * - llm：OpenAI 相容的聊天模型（建議挑便宜的小模型；網址、Key、模型沒填就用主 API）。
 * - deepl：瀏覽器不能直接呼叫，經用戶自己的主動消息 2.0 Worker（POST /deepl-translate）轉一手。
 * - google：Cloud Translation v2（API Key）。azure：Translator（Key＋區域）。
 */
export type TranslationProvider = 'llm' | 'deepl' | 'google' | 'azure';

export interface TranslationApiConfig {
  provider: TranslationProvider;
  baseUrl?: string;
  apiKey?: string;
  model?: string;
  deeplKey?: string;
  googleKey?: string;
  azureKey?: string;
  azureRegion?: string;
}

/** 全局生圖 API（系統設置 → API 配置 → 生圖）；OpenAI 兼容的 /images/generations 接口。 */
export interface ImageGenApiConfig {
  /** 總開關：允許調用生圖 API（角色/用戶手動生圖都受它管）。 */
  charImageGenEnabled?: boolean;
  /**
   * 允許角色在聊天中自主決定發圖。開啟後（且 baseUrl/model 都配好）會在聊天 system prompt 裡
   * 教角色 `[[ACTION:SEND_PHOTO|畫面描述]]`（可以接 `|照著:編號`、`|有你`，見 utils/sendPhoto.ts），
   * 由 utils/chatParser.ts 的 settleSendPhotoCommands 執行：先落佔位卡、調生圖 API、換成一條 'image' 消息。
   * 前台聊天、即時對話、背景延遲回覆／本機主動消息、主動消息 2.0 到點那則（fire_pack 模板，
   * worker 把標籤原樣送回、收件時生成）都接了。
   */
  charImageSendEnabled?: boolean;
  baseUrl?: string;
  apiKey?: string;
  model?: string;
  /** 如 '1024x1024'，留空則不傳給接口，用引擎默認值。 */
  size?: string;
  /** 如 'standard' / 'hd'，隨引擎自定義，留空則不傳。 */
  quality?: string;
  /**
   * 舊的「補充提示詞」：讀進來時搬進畫風庫變成一套「我原本的補充提示詞」並設成全域（utils/imageStyle.ts），
   * 之後就不再有這個欄位。還沒搬的照舊拼在每次生成的最後。
   */
  extraPrompt?: string;
  /**
   * 生圖 API 庫（plans/image-style-presets.md）。上面的 baseUrl／apiKey／model／size／quality 是「全域那組」的鏡像，
   * 由 normalizeImageGenConfig 從 activeApiId 那組同步過去，舊的呼叫點照讀頂層就對。
   */
  apiPresets?: ImageApiPreset[];
  activeApiId?: string;
  /** 畫風庫 */
  stylePresets?: ImageStylePreset[];
  /** 全域畫風；沒有＝不套 */
  globalStyleId?: string;
  /** 內建畫風放過了（之後刪了就不再自動補，要補按「恢復內建畫風」） */
  builtinStylesSeeded?: boolean;
  /** 2026-11-14 換過內建（舊的三套退役，見 utils/imageStyle.ts 的 RETIRED_BUILTIN_STYLES） */
  builtinStylesV2?: boolean;
  /** 各處畫風（設置頁那張表）：沒有＝跟全域；'off'＝這裡不生圖；其他＝畫風 id */
  featureStyles?: Partial<Record<ImageFeature, string>>;
  /** 生圖預設：一組 API＋畫風＋尺寸＋畫質（資料庫生圖的參數分頁一鍵套用） */
  genPresets?: ImageGenPreset[];
}

export interface ImageGenPreset {
  id: string;
  name: string;
  apiId?: string;
  /** 畫風 id 或 'none' */
  styleId?: string;
  size?: string;
  quality?: string;
}

/** 會生圖的地方（各處畫風那張表的每一列，utils/imageStyle.ts 的 IMAGE_FEATURES） */
export type ImageFeature = 'chatPhoto' | 'moments' | 'ootd' | 'dateMoment' | 'avatar' | 'library' | 'bondGift';

/** 生圖 API 庫裡的一組 */
export interface ImageApiPreset {
  id: string;
  name: string;
  baseUrl: string;
  apiKey: string;
  model: string;
  size?: string;
  quality?: string;
  /** 這家收 `negative_prompt` 欄位：勾了才用欄位送負面提示詞，不勾就寫成「避免：…」接在正文後面 */
  negativePromptField?: boolean;
  /** 鎖臉「還原」時要不要送 `input_fidelity`（GPT-Image）：沒設＝照模型名自動；off＝不送 */
  inputFidelity?: 'off';
}

/** 鎖臉強度：balanced＝平衡（預設），exact＝還原（plans/face-lock-strength.md） */
export type FaceLockLevel = 'balanced' | 'exact';

/** 畫風庫裡的一套 */
export interface ImageStylePreset {
  id: string;
  name: string;
  /** 每次都加：畫風、質感、光影、色調 */
  prompt: string;
  /** 畫面裡有人時才加：臉、皮膚、構圖（拍食物、風景時不加） */
  portraitPrompt?: string;
  /** 負面提示詞 */
  negativePrompt?: string;
  /** 偏好用哪組 API（失敗會退回全域那組重試一次）；沒有＝跟全域 */
  apiId?: string;
  /** 內建的那幾套：記是哪一套，「恢復預設」照這個找回原文 */
  builtinKey?: string;
}

/** 一組副 API（URL／Key／Model）；API 中心的槽和角色級覆蓋都是這個形狀 */
export interface SecondaryApi {
  baseUrl: string;
  apiKey: string;
  model: string;
}

export interface APIConfig {
  baseUrl: string;
  apiKey: string;
  /**
   * API 中心（plans/api-center-failover.md）的全局副槽。記憶那組不在這裡：就是 memoryPalaceConfig.lightLLM。
   * 情緒／日程 API：角色沒設 emotionConfig.api 就用它；沒設＝主 API。
   */
  meterApi?: SecondaryApi;
  /** 主動消息單獨 API：角色沒開「使用副 API」就用它；沒設＝角色的對話模型 → 主 API */
  amsgApi?: SecondaryApi;
  /** 朋友圈 API：朋友圈的發文、留言、回覆一律先用它（蓋過角色自己的對話模型）；沒設＝照舊（角色的對話模型 → 主 API） */
  momentsApi?: SecondaryApi;
  /**
   * 備援鏈（plans/api-center-failover.md 第 2 批）：每個槽一條，預設 id 照順序；掛了在全局 fetch 攔截器裡換下一個再發一次。
   * chat＝主 API；memory／meter／amsg／moments＝四個副槽。空＝沒有備援。
   */
  failoverChains?: Partial<Record<'chat' | 'memory' | 'meter' | 'amsg' | 'moments', string[]>>;
  /**
   * 每條備援鏈換過去之後怎麼辦（utils/apiFailover.ts 的 FailoverMode，2026-12-20）：
   * 'stay'＝輪班（換到誰就一直用誰，它也掛了才往下一家；鏈最後一家也不行才回原來那家）；沒設＝原來那家冷卻到了就回去試。
   */
  failoverModes?: Partial<Record<'chat' | 'memory' | 'meter' | 'amsg' | 'moments', 'return' | 'stay'>>;
  // 可選識圖中轉：給不支持 image_url 的主模型補視覺能力。
  visionApi?: VisionApiConfig;
  /** 翻譯 API（聊天語言用）；沒設就用主 API 的聊天模型翻。 */
  translationApi?: TranslationApiConfig;
  // 生圖：角色/用戶在聊天裡生成圖片用的獨立引擎配置。
  imageGenConfig?: ImageGenApiConfig;
  minimaxApiKey?: string;
  minimaxGroupId?: string;
  // 'domestic' → https://api.minimaxi.com (國內站)
  // 'overseas' → https://api.minimax.io  (海外站)
  // Missing / unknown falls back to domestic.
  minimaxRegion?: MinimaxRegion;
  // 語音服務商三選一。缺省 → 'minimax'。
  ttsProvider?: TtsProvider;
  // 魚聲 Fish Audio API Key（https://fish.audio/）。僅 ttsProvider === 'fishaudio' 時使用。
  fishAudioApiKey?: string;
  // 魚聲默認模型（s2.1-pro / s2-pro / s1）。缺省 → 's2.1-pro'。
  // 角色 voiceProfile.fishModel 優先於這個全局默認。
  fishAudioModel?: string;
  // ElevenLabs BYOK 配置。Voice ID 存在角色 voiceProfile.elevenLabsVoiceId，避免角色串音色。
  elevenLabsApiKey?: string;
  // 缺省使用低延遲 eleven_flash_v2_5；也支持 eleven_v3 / eleven_multilingual_v2。
  elevenLabsModel?: string;
  // ElevenLabs Voice Settings（請求級覆蓋，不修改 ElevenLabs 控制台裡的音色默認值）。
  elevenLabsStability?: number;
  elevenLabsSimilarityBoost?: number;
  elevenLabsStyle?: number;
  elevenLabsUseSpeakerBoost?: boolean;
  // 用戶自定義「語音表演指南」——注入到角色 system prompt、教模型怎麼寫出有情緒的語音台詞。
  // minimax / fishaudio / elevenlabs：聊天 + 電話共用，按 TTS 服務商分別存；
  //   留空 → 用內置默認（minimaxTts.VOICE_ACTING_GUIDE / fishAudioTts.FISH_VOICE_ACTING_GUIDE）。
  // dateVoice：見面（DateApp）專用的 [v:xxx] 語音情緒規則，與服務商無關、單獨一份；
  //   留空 → 用內置默認（datePrompts.DATE_VOICE_GUIDE）。
  // 在「設置 → 語音與寫歌 → 語音提示詞」裡二次編輯，存 localStorage（隨 apiConfig）。
  voicePrompts?: {
    minimax?: string;
    fishaudio?: string;
    elevenlabs?: string;
    dateVoice?: string;
  };
  // Replicate token (r8_xxx) for ACE-Step song generation in 寫歌 App.
  aceStepApiKey?: string;
  model: string;
  // Per-API streaming toggle. Some endpoints only support stream:true.
  // Missing → false (默認非流式).
  stream?: boolean;
  // Per-API temperature for chat / 約會 main calls. Missing → 0.85.
  temperature?: number;
}

export type ActiveMsg2Mode = 'fixed' | 'auto' | 'prompted';
export type ActiveMsg2Recurrence = 'none' | 'daily' | 'weekly';

export interface ActiveMsg2ApiConfig {
  baseUrl: string;
  apiKey: string;
  model: string;
}

export interface ActiveMsg2GlobalConfig {
  userId: string;
  /** 單用戶 Cloudflare Worker 地址，例如 https://amsg.your-worker.dev */
  workerUrl: string;
  /** 與 worker 約定的共享密鑰；配了就每次請求帶 X-Client-Token，缺/錯 worker 返回 401 */
  serverToken?: string;
  /**
   * 一鍵部署時生成的 AMSG_MASTER_KEY（worker 側用它加密任務內容）。
   * 存在這裡只為「重裝時沿用同一把」——它一換，之前加密進 D1 的任務就全解不開了，
   * 而 worker 裡的值讀不回來。手動部署的用戶這裡是空的，屬正常。
   */
  masterKey?: string;
  /** 上次「連接」（在 worker 端建表）成功的時間 */
  initializedAt?: number;
  /**
   * 即時對話：聊天的每一輪都交給雲端跑（POST /instant-chat），回覆走推送回來。
   * 只在設置頁那一處開關（開關本身還有連接 / 通知權限 / worker 能力三道門），
   * 關掉就是現在的本地直連生成。
   */
  /**
   * 總開關（utils/amsgGlobalGate.ts）。false＝暫停：設定全部留著，本機不對 Worker 發主動消息相關請求、
   * 即時對話退回本機、雲端定時觸發盡量一起停。沒有＝開著。
   */
  /**
   * 雲端生成（第 3 批，utils/cloudGen）：人格模擬、夢境交給 Worker 代跑。沒設＝開著、完成時通知。
   * 只是「能交就交」：總開關關著、Worker 不認得、憑據配不齊都照舊在本機跑。
   */
  cloudGen?: Partial<Record<'personaSim' | 'dream', { enabled?: boolean; notify?: boolean }>>;
  /**
   * 新的朋友交給雲端（plans/new-friends.md 第 4 批）：每日總結後本人想要不要開小號、陌生人照頻率自己來，
   * App 關著也會來。沒設＝開著、有人來加你時通知；交不出去照舊在本機跑。
   */
  newFriendsCloud?: { enabled?: boolean; notify?: boolean };
  /** 私下找人交給雲端（plans/side-messages-lively.md 第 3 批）：沒設＝開著、有人私下找你時通知。判斷只走 utils/sideCloudSettings.ts */
  sideCloud?: { enabled?: boolean; notify?: boolean };
  enabled?: boolean;
  instantChatEnabled?: boolean;
  /**
   * 上一次**明確探到**的「那台 Worker 真的跑得動即時對話嗎」
   * （見 ActiveMsgClient.probeInstantChatSupportDetailed）。
   *
   * 只有問到了答案才會寫這裡：200 + instantTick 寫 true，200 但沒有 instantTick 寫 false。
   * 網絡異常、超時、401、5xx 一律不寫——那些說明的是線路或配置有問題，不是這台 Worker
   * 的能力，拿它們判死刑的話一次抖動就能把即時對話長期釘死在本地生成。
   *
   * false 時即時對話讓位給本地生成，**用戶開著也不走** —— 跑不動的 Worker 上這條路是
   * 發一條掛一條，讓位比讓他對著「已開啟」乾等強。發消息路上會帶冷卻地現探一次，
   * 用戶更新完 Worker 後自己就翻回來了，不用手動去重開開關。
   *
   * undefined = 還沒探過（剛裝、沒進過設置頁），按放行處理：這一檔說明我們不知道，
   * 而不是知道它不行；握手時會補探一次，之後就有準數了。
   */
  instantChatSupported?: boolean;
  /**
   * 上一次探到的「這台 Worker 能不能把 LLM 憑據存成表裡的一行」
   * （GET /capabilities 的 features 含 'llm-credentials'，見 ActiveMsgClient.probeLlmCredentialsSupport）。
   *
   * 達標時排程 / 即時對話只在任務裡帶一個引用名，換 Key 只要覆蓋那一行，已排的任務
   * （含角色自己排的）下次觸發自動跟上；不達標就把憑據照舊凍結進任務體。
   *
   * undefined / false 都按「不達標」處理：老路在哪台 Worker 上都跑得通，寧可多凍結
   * 一份憑據，也不要拿新寫法去撞一台還不認識它的 Worker。握手時會探一次。
   */
  llmCredentialsSupported?: boolean;
  /**
   * 上一次探到的「這台 Worker 認不認 PUT /client-state 裡 value: null 的刪行語義」
   * （GET /capabilities 的 features 含 'client-state-delete'，見 ActiveMsgClient.probeWorkerFeatures）。
   *
   * 達標時取回旁路存的大內容後把那一行真的刪掉；不達標照舊寫空串、留一個空殼。
   * undefined / false 都按「不達標」處理：老 Worker 收到 null 會逐條拒掉。握手時會探一次。
   */
  clientStateDeleteSupported?: boolean;
  /**
   * 旁路存儲的存量空殼已經掃過一遍的角色 id（見 activeMsgClient 的存量空殼清理）。
   * 每個角色只掃一次：掃完記進來，之後的同步不再為它多讀一次雲端。
   */
  sidechannelShellsSweptCharIds?: string[];
  updatedAt?: number;
}

export type ActiveMsg2ExpirePolicy = 'expire' | 'force';
export type ActiveMsg2TaskSource = 'user' | 'character';
/** scheduled=待觸發/循環中；cancelled 僅短暫存在（取消即從清單移除）。到點後的
 *  一次性任務不改 status——「已發送/已作廢」由消息歷史現場推導，避免 React 外寫角色數據。 */
export type ActiveMsg2TaskStatus = 'scheduled' | 'cancelled';

export interface ActiveMsg2TaskRecord {
  taskUuid: string;
  /** 客戶端排程前自造的 uuid v4，與 push metadata 的 amsgClientTaskId 同源——送達歸屬匹配鍵。 */
  clientTaskId: string;
  mode: ActiveMsg2Mode;
  /** ISO / datetime-local 字符串，首次觸發時間。 */
  firstSendTime: string;
  /**
   * 遠端算出來的下一次觸發時刻（對帳時同步回來）。循環任務按角色所在時區的牆鍾推進，
   * 本地拿固定週期自己乘出來的那個一跨夏令時就會偏一小時——顯示以這份為準。
   */
  nextSendAt?: string;
  recurrenceType: ActiveMsg2Recurrence;
  /** fixed 模式的固定內容。 */
  userMessage?: string;
  promptHint?: string;
  /** 防穿幫策略；fixed 任務恆為 'force'（見 amsg2Tasks.resolveExpirePolicy）。 */
  expirePolicy: ActiveMsg2ExpirePolicy;
  source: ActiveMsg2TaskSource;
  status: ActiveMsg2TaskStatus;
  createdAt: number;
  lastError?: string;
  /**
   * 時間照故事的時鐘排的（2026-12-31，utils/amsgScheduleClock.ts）：聊天設了自己的時間或跟著世界的
   * 自定義時間、架空曆法時，角色排的、你在面板選「照故事時間」排的。firstSendTime 照舊存現實的絕對時刻，
   * 這個只決定面板怎麼顯示、編輯時時間框照哪把鐘填。沒有＝照現實
   */
  timeBasis?: 'story';
  /**
   * 照故事排的那一刻這條線的鐘（2026-12-31，時間收尾 b，utils/amsgStoryShift.ts）：現實的 realAt 時故事是 storyAt、
   * 停著沒有。之後跳時間（或改時間設定、世界改了時間），照它算出故事往前／往後挪了多少，排著的這條跟著挪。
   * 只有 timeBasis 'story' 的帶；舊的沒有，第一次看到時補上（補上之前跳的就不算了）
   */
  storyAnchor?: { realAt: number; storyAt: number; frozen?: true };
  /**
   * 跳時間跳過了這一刻（一次性、不是到點必發的）：雲端那條已經取消，這裡留著；firstSendTime 是照現在的鐘算的那一刻
   * （可能已經過了、也可能遠在以後）。時間倒回來、那一刻又排得上就再排一次；at（現實）起 48 小時沒回來就出清單
   */
  storySkipped?: { at: number };
}

export interface ActiveMsg2CharacterConfig {
  enabled: boolean;
  /**
   * 即時對話按角色單獨關。undefined = 跟隨全局（全局即時對話開著就默認開）；
   * false = 這個角色的聊天回到本地前台生成。與 enabled（排程開關）互相獨立：
   * 可以只排程不即時，也可以只即時不排程。
   */
  instantChatEnabled?: boolean;
  /** 多任務清單（用戶在面板建的和角色用工具建的並存），見 utils/amsg2Tasks.ts。 */
  tasks?: ActiveMsg2TaskRecord[];
  /** ↓ 角色級共享設置（所有任務共用）。 */
  maxTokens?: number;
  /**
   * 「我沒回的時候，TA 最多連續主動發幾條」。0 = 不限；沒設 = 默認值
   * （amsgLimits.DEFAULT_MAX_UNANSWERED_SENDS）。管的是角色自己排的後續
   * （含 fire 裡的自排鏈），用戶在面板裡親手排的任務不受它管；用戶一回復就重新計數。
   */
  maxUnansweredSends?: number;
  /**
   * ↓「頻率與額度」的其餘幾項（面板「主動頻率」那一頁），沒設 = 用 utils/amsgLimits 裡的默認值。
   * 兩條主動消息之間至少隔幾分鐘（只管角色自己排的）。0 = 不額外限制。
   */
  minSendGapMinutes?: number;
  /** 每天最多主動發幾次（用戶手動排的也算，即時對話的回覆不算）。0 / 沒設 = 不限。 */
  dailySendCap?: number;
  /** 每天/每週重複的消息，用戶連續幾次沒回就先停（回話後恢復）。0 = 不停。 */
  recurringStopAfter?: number;
  /** 同時最多排著幾條（用戶和角色共用）。 */
  maxActiveTasks?: number;
  /** 角色能不能自己排每天/每週重複的消息。沒設 = 不能。 */
  allowSelfRecurring?: boolean;
  /** 角色能不能自己排「到點必發」（用戶正在聊天也照發）的消息。沒設 = 不能。 */
  allowSelfForce?: boolean;
  useSecondaryApi?: boolean;
  secondaryApi?: ActiveMsg2ApiConfig;
  lastSyncedAt?: number;
  lastError?: string;
}

/** 任務「沒了」的回執台帳（amsg-local IDB kv，按角色一條數組）。 */
export interface Amsg2ExpiredNoticeRecord {
  /**
   * 防穿幫閘作廢：一次性任務 = taskUuid，循環任務 = `${taskUuid}:${occurrenceMs}`；
   * 用戶手動取消 = `${taskUuid}:cancelled`（同一條任務可能兩件事都發生過，各佔一條）。
   */
  id: string;
  charId: string;
  occurrenceMs: number;
  mode: ActiveMsg2Mode;
  promptHint?: string;
  recurrenceType: ActiveMsg2Recurrence;
  /**
   * 這條回執是怎麼來的：閘自動作廢（缺省）還是用戶在面板裡手動取消。
   * 兩者給角色的交代不一樣——作廢可以續期補上，手動取消是用戶不要了。
   */
  kind?: 'expired' | 'user-cancelled';
  /** 已注入過排程現狀塊（角色已知情），不再重複注入。 */
  notifiedAt?: number;
  createdAt: number;
}

export interface ActiveMsg2InboxMessage {
  messageId: string;
  charId: string;
  charName: string;
  body: string;
  previewBody?: string;
  avatarUrl?: string;
  source?: string;
  messageType?: string;
  messageSubtype?: string;
  taskId?: string | null;
  /**
   * 任務身份，由庫蓋在 push 頂層帶下來（不是排程方寫進 metadata 的）。
   * 兩條排程路徑——用戶在面板排的、角色在 fire 裡給自己排的——走的是同一份，
   * 所以防穿幫閘和任務認領都讀這裡，不讀 metadata 裡各自抄的那份。
   */
  taskUuid?: string | null;
  recurrenceType?: string | null;
  /** 本次觸發的名義時刻（epoch 毫秒）。 */
  occurrenceMs?: number | null;
  metadata?: Record<string, any>;
  sentAt?: number;
  receivedAt: number;
  /**
   * 已經嘗試處理過幾次（見 activeMsgRuntime 的 MAX_INBOX_PROCESS_ATTEMPTS）。
   * 處理失敗時消息會寫回收件箱等重試，這個計數決定什麼時候放棄重試、退回存原稿保底。
   */
  processAttempts?: number;
}

export interface ApiPreset {
  id: string;
  name: string;
  config: APIConfig;
}

/**
 * 記憶宮殿召回用的 API 預設（向量化 /embeddings、重排 /rerank）。跟對話的 ApiPreset 分開存：端點不同，
 * 向量化還要記維度；存在 memoryPalaceConfig.embeddingPresets／rerankPresets，跟著記憶宮殿設定備份。
 * 用途：排備援鏈（utils/apiFailover.ts，plans/api-center-failover.md「向量化與重排的備援」）。
 */
export interface RetrievalApiPreset {
  id: string;
  name: string;
  baseUrl: string;
  apiKey: string;
  model: string;
  /** 只有向量化用：這組算出來的向量幾維 */
  dimensions?: number;
}

/** 記憶宮殿設定裡跟備援有關的那幾格（全局設定和備份共用） */
export interface RetrievalFailoverConfig {
  embeddingPresets?: RetrievalApiPreset[];
  rerankPresets?: RetrievalApiPreset[];
  /** 向量化的備援鏈：embeddingPresets 的 id，照順序 */
  embeddingChain?: string[];
  rerankChain?: string[];
  /** 換過去之後怎麼辦（跟 APIConfig.failoverModes 一樣）：'stay'＝輪班；沒設＝原來那家好了就回去 */
  embeddingChainMode?: 'return' | 'stay';
  rerankChainMode?: 'return' | 'stay';
}

export interface CharacterBuff {
  id: string;
  name: string;      // internal key, e.g. 'reconciliation_fragile'
  label: string;     // display text, e.g. '脆弱的和好'
  intensity: 1 | 2 | 3;
  emoji?: string;
  color?: string;    // hex, e.g. '#f87171'
  description?: string;  // 用戶可讀的簡短說明（給用戶看的，不是給AI的）
  /** 這個強度是什麼時候定的（ms）；從這時起照 utils/emotionDecay.ts 的半衰期褪色。舊資料沒有就不褪 */
  since?: number;
}

// 實時上下文配置 - 讓AI角色感知真實世界
export interface RealtimeConfig {
  /** 節假日感知（設置 → 實時感知），見 utils/userHolidays.ts */
  userHolidays?: import('./utils/userHolidays').UserHolidayConfig;
  // 天氣配置
  weatherEnabled: boolean;
  weatherApiKey: string;  // OpenWeatherMap API Key（可選；留空走免 key 的 Open-Meteo）
  weatherCity: string;    // 城市名（如 "北京"、"Beijing"）

  // 新聞配置
  newsEnabled: boolean;
  newsApiKey?: string;
  newsPlatforms?: string[];  // hot_news 熱榜平台 key 列表（默認主源，免鑑權），留空用內置默認
  newsFeeds?: string[];      // 國際／台灣新聞 RSS key（utils/newsFeeds.ts），由主動消息 2.0 Worker 代抓；沒設過用預設，[] 表示不要

  // Notion 配置
  notionEnabled: boolean;
  notionApiKey: string;   // Notion Integration Token
  notionDatabaseId: string; // 日記數據庫ID
  notionNotesDatabaseId?: string; // 用戶筆記數據庫ID（可選，讓角色讀取用戶的日常筆記）

  // 飛書配置 (中國區 Notion 替代)
  feishuEnabled: boolean;
  feishuAppId: string;      // 飛書應用 App ID
  feishuAppSecret: string;  // 飛書應用 App Secret
  feishuBaseId: string;     // 多維表格 App Token
  feishuTableId: string;    // 數據表 Table ID

  // 小紅書配置 (MCP / Skills 雙模式瀏覽器自動化)
  xhsEnabled: boolean;
  xhsMcpConfig?: XhsMcpConfig;

  // 緩存配置
  cacheMinutes: number;
}

// 熱點單條（與 realtimeContext 的 NewsItem 結構一致，單獨放在 types 裡避免循環依賴）
export interface HotNewsItem {
  title: string;
  source?: string;  // 平台展示名，如「微博」
  url?: string;
  desc?: string;    // 熱點簡介（API 的 desc 字段，可能為空）
}

// 分時段熱點快照：每天每時段（0-8/8-16/16-24）最多拉一次，全角色共享
export interface HotNewsSnapshot {
  id: string;          // `${date}#${slot}`，如 2026-05-20#1
  date: string;        // YYYY-MM-DD
  slot: number;        // 0=早間 1=午間 2=晚間
  slotLabel: string;   // 早間 / 午間 / 晚間
  items: HotNewsItem[];
  platforms: string[]; // 本次召回用的平台 key 列表
  fetchedAt: number;   // 拉取時間戳
}

export interface MemoryPalaceBackupConfig extends RetrievalFailoverConfig {
  relativeTimeAnnotations?: boolean;
  /** 記事牆（一句話的小事，plans/memory-memos.md）：沒設＝開，只有 false 算關；讀一律 memos.ts 的 memoWallOn */
  memoWall?: boolean;
  embedding: {
    baseUrl: string;
    apiKey: string;
    model: string;
    dimensions: number;
  };
  lightLLM: {
    baseUrl: string;
    apiKey: string;
    model: string;
  };
  rerank: {
    enabled: boolean;
    baseUrl: string;
    apiKey: string;
    model: string;
    topN: number;
  };
  /**
   * 實驗管線總開關。舊備份沒有這一塊時按全部關閉處理，確保升級後行為不突變。
   */
  featureFlags?: MemoryPalaceFeatureFlags;
}

export interface MemoryPalaceFeatureFlags {
  recallRouter: boolean;
  interactionAdaptation: boolean;
  deepEngagement: boolean;
  /** 預留的薄事實約束層，不屬於 M3 Deep Engagement。 */
  epistemicState: boolean;
}

/**
 * 角色在 ChatApp 裡願意向用戶當前交流步伐靠近多少。每維 0..1；這是角色屬性，
 * 不是用戶狀態。缺省時使用保守默認值，且不會從角色實際回覆中自動學習。
 */
export interface CharacterAccommodationPolicy {
  length?: number;
  rhythm?: number;
  energy?: number;
  punctuation?: number;
  emoji?: number;
}

export interface MemoryFragment {
  id: string;
  date: string;
  summary: string;
  mood?: string;
  /** Only new automatic archives carry a palace link; summary remains an offline/legacy fallback. */
  palaceMemoryId?: string;
  /** 關係線：這段記憶來自哪條線（沒有＝主線）；提示詞裡別條線的會標清楚是跟誰的（utils/context.ts） */
  personaKey?: string;
  /** 那條線上的你叫什麼（存檔當下的名字快照，標籤用） */
  personaName?: string;
  /**
   * 故事裡是哪一天（YYYY-MM-DD，公元；架空曆法給模型看時再換，utils/memoryFragmentDate.ts）。
   * 寫的時候照那條線的時鐘記、用戶也能在神經鏈接改；沒有＝拿 date（現實那天）照那條線的時鐘換。
   * date 照舊是現實那天（重新總結、月份、精煉照它）。
   */
  storyDate?: string;
}

export interface SpriteConfig {
  scale: number;
  x: number;
  y: number;
}

export interface SkinSet {
  id: string;
  name: string;
  sprites: Record<string, string>; // emotion -> image URL or base64
}

export interface CompanionAvatarConfig {
  version: 1;
  /** Shared desktop/video visual source: model uses VRM/Live2D; upload/date use a flat portrait. */
  source: 'model' | 'upload' | 'date';
  /** Original PNG / GIF stored in blob_assets. Kept while switching sources. */
  imageRef?: string;
  fileName?: string;
  mimeType?: string;
  importedAt?: number;
  /** Uploaded portraits kept in the wardrobe. The top-level image fields point at the active item. */
  imageWardrobe?: Array<{
    id: string;
    imageRef: string;
    fileName?: string;
    mimeType?: string;
    importedAt?: number;
  }>;
  /** Independent from Date mode's active outfit; desktop and video calls share this selected outfit. */
  skinSetId?: string;
}

// 見面模式文風配置。由「場景佈置」面板調整，datePrompts 構建 VN 提示詞時讀取，
// 改動即時生效於後續生成（system prompt 每次請求重建）。
export interface DateStyleConfig {
  /** 寫作風格預設 id，見 datePrompts.DATE_STYLE_PRESETS；缺省 = cinematic（電影感） */
  style?: string;
  /** 敘事人稱：third-name=「B看著A」 third-you=「B看著你」 first-you=「我看著你」；缺省 = 不注入人稱指令 */
  pov?: 'third-name' | 'third-you' | 'first-you';
  /** 細節深挖引導：教模型從任意輸入裡挖素材 + 每輪輪換聚焦線索，對沖"沒話找話"式的模型八股；缺省 = 開啟 */
  digDeeper?: boolean;
  /** 自定義補充文風要求，原樣追加進風格塊 */
  extra?: string;
}

export interface RoomItem {
    id: string;
    name: string;
    /** rug=地毯：永遠鋪在最底層，角色與其它傢俱都壓在它上面 */
    type: 'furniture' | 'decor' | 'rug';
    image: string;
    x: number;
    y: number;
    scale: number;
    rotation: number;
    isInteractive: boolean;
    descriptionPrompt?: string;
}

export interface RoomTodo {
    id: string;
    charId: string;
    date: string;
    items: { text: string; done: boolean }[];
    generatedAt: number;
}

export interface RoomNote {
    id: string;
    charId: string;
    timestamp: number;
    content: string;
    type: 'lyric' | 'doodle' | 'thought' | 'search' | 'gossip';
    relatedMessageId?: number; 
}

/** 小劇場的一拍（one beat）：一行敘述 / 動作 / 台詞，emotion 是該行氛圍標記（emoji 或短詞）。 */
export interface TheaterLine {
    emotion?: string;   // 該行的氛圍標記，渲染成小標籤（一個 emoji 或 2-4 字短詞）
    text: string;       // 這一拍的敘述 / 動作 / 台詞
}

/**
 * 小劇場（窺視演出）。掛在某個 ScheduleSlot 上：用戶點該時段的播放按鈕，
 * 第三人稱「上帝視角」生成角色在這個時間點的一小段行為演出，逐行播放。
 * 生成一次即緩存進 slot，可反覆重看，不重複燒 token。
 */
export interface SlotTheater {
    lines: TheaterLine[];
    mood?: string;        // 整段演出的氛圍一句話（可選，展示用）
    generatedAt: number;
}

export interface ScheduleSlot {
    startTime: string;    // "08:00"
    activity: string;     // "晨跑"
    description?: string; // "在河邊慢跑"
    emoji?: string;       // "🏃"
    location?: string;    // "河邊"
    innerThought?: string; // 該時段的內心獨白，生成時由AI寫好，運行時直接注入
    theater?: SlotTheater; // 該時段的小劇場（窺視演出），按需生成並緩存
    /** 這段跟誰一起（plans/calendar.md 第 3 批）：生成時模型寫名字，落庫對回 id；對不上的只留在 with 裡當文字 */
    participants?: Participant[];
    /** 跟誰一起的原文（名字，頓號隔開）；注入和顯示用它，零依賴 */
    with?: string;
    /** 這段是在做哪條待辦（CalendarEvent.id） */
    todoId?: string;
}

/** 用戶自己設的不回訊時段：這些時段角色強制已讀不回。end 早於 start 表示跨夜。 */
export interface QuietHoursSlot {
    id: string;
    /** 星期幾生效（0 = 週日 … 6 = 週六），跨夜時段以開始那天為準。 */
    days: number[];
    start: string; // "09:00"
    end: string;   // "12:00"
    title?: string;
}

/** 聊天設定 · Scenario ·「延遲自動回覆」：發完訊息不用按回覆，角色在這個範圍內自己回。 */
export interface DelayedReplySettings {
    enabled: boolean;
    /** 回覆時間範圍（分鐘）；實際多快看日程忙不忙、剛剛是不是正聊得起勁。 */
    minMinutes: number;
    maxMinutes: number;
}

/** 聊天設定 · Scenario ·「已讀不回」。 */
export interface ReadNoReplySettings {
    enabled: boolean;
    /** 由角色決定：日程忙碌／睡覺時不強制，讓角色依劇情決定回不回；用戶自己設的不回訊時段仍強制。 */
    charDecides?: boolean;
    /** 忙碌／休眠／普通三種狀態的自動回覆文字；留空退回普通，普通也空就用內建預設。 */
    busyText?: string;
    sleepText?: string;
    normalText?: string;
    quietSlots?: QuietHoursSlot[];
    /** 讓角色依劇情、地點、情境自己寫自動回覆，不用上面的固定文字。 */
    aiGenerated?: boolean;
}

export interface DailySchedule {
    id: string;           // `${charId}_${date}`
    charId: string;
    date: string;         // YYYY-MM-DD
    slots: ScheduleSlot[];
    generatedAt: number;
    /**
     * 這份照故事的日子存（2026-12-23 起：角色的主線私聊設了時間，date 是故事裡的那天，utils/scheduleStoryDay.ts）。
     * 舊資料搬家（utils/scheduleStoryMove.ts）只搬沒有這個記號的。
     */
    storyDay?: true;
    coverImage?: string;  // 用戶自定義角色看板圖 (持久化)
    /**
     * 按時段生成的意識流獨白。
     * key = slot 的 startTime（如 "08:00"），value = 截止該時段的完整內心獨白。
     * 注入時根據當前時間找到最近的 key，直接使用整段文本，不做拼接。
     */
    flowNarrative?: Record<string, string>;
    /**
     * 突發事件（plans/schedule-incidents.md）：生成日程時照人設一起排的意外，打亂了這天的安排。
     * 到點之後角色聊天時才知道（注入只帶已經發生的）；沒開或沒排就沒有這欄。
     */
    incidents?: ScheduleIncident[];
}

/** 一件突發事件（plans/schedule-incidents.md） */
export interface ScheduleIncident {
    id: string;
    /** 'HH:MM'，角色那邊的鐘 */
    time: string;
    /** 短標題（像「樓上漏水」） */
    title: string;
    emoji?: string;
    /** 一兩句旁白：發生了什麼 */
    narration: string;
    /** 小劇場：那一刻的一小段場景描寫（第三人稱、照事件文風） */
    scene?: string;
    /** 'major' 重大（打亂一整段、情緒很大）／'minor' 小插曲 */
    level: 'minor' | 'major';
    /** 呈現過了（第 2 批：時間到跳橫幅或全螢幕之後記下） */
    shownAt?: number;
}

/** 突發事件的文風 */
export type ScheduleIncidentStyle = 'daily' | 'drama' | 'humor' | 'custom';

/** 突發事件的全局設定（存在 UserProfile.scheduleIncidents；plans/schedule-incidents.md） */
export interface ScheduleIncidentSettings {
    enabled: boolean;
    style: ScheduleIncidentStyle;
    /** style = 'custom' 時的文風描述 */
    customStyle?: string;
    /** 時間到了怎麼出現：重大的全螢幕（小的橫幅）／最多橫幅／只進行事曆 */
    display: 'major-fullscreen' | 'banner' | 'calendar';
    /** 多常發生：很少（一週一兩件）／偶爾（兩三天一件）／常常（幾乎每天） */
    frequency: 'rare' | 'sometimes' | 'often';
}

/** 角色自己的突發事件設定（CharacterProfile.scheduleIncident） */
export interface CharScheduleIncidentConfig {
    /** 這位角色不參與 */
    off?: boolean;
    /** 單獨用另一種文風；沒設＝跟隨全局 */
    style?: ScheduleIncidentStyle;
    customStyle?: string;
}

export interface RoomGeneratedState {
    actorStatus: string;
    welcomeMessage: string;
    items: Record<string, { description: string; reaction: string }>;
    actorAction?: string; // e.g. 'idle', 'sleep'
}

export interface UserImpression {
    version: number;
    lastUpdated?: number;
    value_map: {
        likes: string[];
        dislikes: string[];
        core_values: string;
    };
    behavior_profile: {
        tone_style: string;
        emotion_summary: string;
        response_patterns: string;
    };
    emotion_schema: {
        triggers: {
            positive: string[];
            negative: string[];
        };
        comfort_zone: string;
        stress_signals: string[];
    };
    personality_core: {
        observed_traits: string[];
        interaction_style: string;
        summary: string;
    };
    mbti_analysis?: {
        type: string; 
        reasoning: string;
        dimensions: {
            e_i: number; 
            s_n: number; 
            t_f: number; 
            j_p: number; 
        }
    };
    observed_changes?: string[];
}

export interface BubbleStyle {
    textColor: string;
    backgroundColor: string;
    backgroundImage?: string;
    backgroundImageOpacity?: number;
    borderRadius: number;
    /** 四角獨立圓角；未設置的角繼續跟隨 borderRadius，兼容舊主題。 */
    borderTopLeftRadius?: number;
    borderTopRightRadius?: number;
    borderBottomRightRadius?: number;
    borderBottomLeftRadius?: number;
    /** 自定義 CSS 偽元素尾巴的出現頻率。舊主題缺省為 every，新建主題默認 last。 */
    tailMode?: 'every' | 'last' | 'none';
    opacity: number;
    
    decoration?: string;
    decorationX?: number;
    decorationY?: number;
    decorationScale?: number;
    decorationRotate?: number;

    avatarDecoration?: string;
    avatarDecorationX?: number;
    avatarDecorationY?: number;
    avatarDecorationScale?: number;
    avatarDecorationRotate?: number;

    voiceBarBg?: string;
    voiceBarActiveBg?: string;
    voiceBarBtnColor?: string;
    voiceBarWaveColor?: string;
    voiceBarTextColor?: string;
}

export interface ChatTheme {
    id: string;
    name: string;
    type: 'preset' | 'custom';
    user: BubbleStyle;
    ai: BubbleStyle;
    customCss?: string;
}

export interface PhoneCustomApp {
    id: string;
    name: string;
    icon: string;
    color: string;
    prompt: string;
    layout?: 'generic' | 'shop' | 'feed' | 'forum' | 'novel'; // 參考樣板 UI 風格，默認 generic
    /** HTML 卡片模式：關閉=原版純文字（現狀）；開啟後按 htmlCardPrompt 額外生成/渲染卡片，純文字仍是發進聊天上下文的那份 */
    htmlCardEnabled?: boolean;
    /**
     * HTML 卡片指令。可以是自然語言描述（LLM 按描述生成每條記錄的 HTML），
     * 也可以是帶 {{title}}/{{detail}}/{{value}} 或自定義佔位符的固定 HTML 模板
     * （客戶端本地做字符串替換，不經過 LLM，更穩定）。留空時即使開關開著也不生成卡片。
     */
    htmlCardPrompt?: string;
    /** CSS 樣式開關：配合 htmlCardCss 使用 */
    htmlCardCssEnabled?: boolean;
    /**
     * 卡片 CSS。只在渲染卡片的沙盒 iframe 內生效（HtmlCard 組件），
     * 不會影響 App 外部任何界面；建議用 .phone-card 等類名，配合 htmlCardPrompt 裡 class 一致。
     */
    htmlCardCss?: string;
}

export interface PhoneEvidence {
    id: string;
    type: 'chat' | 'order' | 'social' | 'delivery' | string;
    title: string;
    detail: string;
    timestamp: number;
    systemMessageId?: number;
    value?: string;
    /** 人際關係系統：本條記錄歸屬的聯繫人（phoneState.contacts 裡的 id） */
    contactId?: string;
    /**
     * 自定義 App 生成的 HTML 卡片（僅 App 界面內渲染用）。同步到私聊時永遠只用
     * title/detail/value 純文字（見 utils/phoneEvidence.ts buildPhoneEvidenceChatCard），
     * 這個字段不會進聊天上下文，避免把 HTML/CSS 代碼塞給角色讀。
     */
    html?: string;
}

/**
 * 人際關係系統 · 聯繫人。
 * 角色（機主）通訊錄裡的一個人，可能是神經鏈接裡真實存在的角色（real），
 * 也可能是純按人設虛構的路人（npc）。
 */
/** 聊天話題盒的一條總結記憶（某一側第一人稱、帶主觀色彩，由一段原文濃縮而來；可編輯/刪除） */
export interface ConvTopic {
    id: string;
    text: string;
    createdAt: number;
    /** 這條記憶濃縮了多少條原文（信息用） */
    span?: number;
    /** 角色之間：從哪一章故事回寫來的（羈絆時間線不重複列；刪那一章時照它撤回，plans/bond-batch6.md 2.3） */
    storyId?: string;
}

export interface PhoneContact {
    id: string;
    name: string;
    /** 身份/關係標籤，如「輔導員」「中間人」 */
    identity?: string;
    /** identity 是否由用戶手動確認；確認後自動掃描不得覆蓋（即使用戶選擇留空） */
    identityManual?: boolean;
    /** 機主對此人的備註（用戶/機主手寫的「已確立事實」，對話裡當真遵守，不被自動覆蓋） */
    note?: string;
    /**
     * 機主通過相處「逐漸瞭解到」的關於此人的認識——由對話裡 [[瞭解:…]] 累積而來。
     * 注意：這是機主的「印象/判斷」，來源是對方在聊天裡自己說的，**未必屬實**（對方可能在編）。
     * 與 note（事實）分開存、分開注入。
     */
    learned?: string;
    /**
     * 聊天話題盒：這一側（第一人稱、帶主觀色彩）對這段對話的**總結記憶**。
     * 每聊滿 100 條觸發一次總結、追加一條；用作聊天上下文（原文從上下文裡隱藏，但仍存 record.detail 供用戶查看）。
     * 可長按刪除/修改。
     */
    topicBox?: ConvTopic[];
    /** 已被總結歸檔的原文條數（水位線）：record.detail 裡這之前的內容不再進上下文，只進話題盒 */
    archivedThru?: number;
    /**
     * 角色私聊：兩邊的記憶寫進記憶宮殿到第幾行（照行算，跟 archivedThru 同一把尺）。
     * 停了一陣子、還沒滿 100 行的那段先寫進宮殿時只推這條，原文照樣留在他們的對話裡（utils/pairArchiveMarks.ts）。
     */
    palaceThru?: number;
    avatar?: string;
    /** 真假甄別結果：real=神經鏈接裡真有這人；npc=純虛構 */
    kind: 'real' | 'npc';
    /** kind==='real' 時綁定的真實角色 id（指向 characters 裡的某個角色） */
    linkedCharId?: string;
    /** kind==='npc' 且綁定了神經鏈接「NPC」分頁裡的某個 NPC 時，指向 NPCProfile.id；手動填名字的純虛構聯繫人不設。 */
    linkedNpcId?: string;
    /** 機主對此人的好感度，-100..100（負=厭惡，可觸發自動刪友；正=親近） */
    affinity: number;
    /** 關係狀態 */
    status: 'friend' | 'pending' | 'blocked' | 'deleted';
    lastInteraction?: number;
    createdAt: number;
}

/**
 * 「軌跡」Profile 子頁 · 檔案資料：按角色人設自由生成的個人文件（授權書/合同/產權書等），
 * 純展示用的角色深度設定，不參與聊天上下文。
 */
export interface TrajectoryArchiveDoc {
    id: string;
    title: string;
    /** 文件類型標籤，展示在標題下方，如 "PERSONAL DOCUMENT"，自由生成 */
    category: string;
    content: string;
    createdAt: number;
    /** 「同步到私聊」寫入的 DB 消息 id；有值＝已同步，按鈕據此置灰防重複發送。 */
    syncedMessageId?: number;
}

/** 「軌跡」Profile 子頁 · 階段目標：某項任務/作品/計劃的進度，0-100。 */
export interface TrajectoryObjective {
    id: string;
    title: string;
    progress: number;
    detail: string;
    createdAt: number;
    /** 「同步到私聊」寫入的 DB 消息 id；有值＝已同步，按鈕據此置灰防重複發送。 */
    syncedMessageId?: number;
}

/** 「軌跡」Profile 子頁 · 待辦日程：checklist，時間是展示用的自由文本，不強求可解析。 */
export interface TrajectoryChecklistItem {
    id: string;
    title: string;
    dueLabel: string;
    done: boolean;
    createdAt: number;
    /** 「同步到私聊」寫入的 DB 消息 id；有值＝已同步，按鈕據此置灰防重複發送。 */
    syncedMessageId?: number;
}

/** 「軌跡」Profile 子頁三段合一，AI 一次性生成/刷新，各角色獨立存一份。 */
export interface CharacterTrajectoryProfile {
    archives: TrajectoryArchiveDoc[];
    objectives: TrajectoryObjective[];
    checklist: TrajectoryChecklistItem[];
    updatedAt: number;
}

/**
 * 「軌跡」OOTD 分頁：一條穿搭記錄，圖片走跟聊天圖片同一套 blob-ref 令牌（migrateDataUrlToRef
 * 之後的結果），不存原始 base64。每次點「生成」在這天的時間線上追加新節點，模擬角色
 * 換了一身新裝扮。
 */
export interface TrajectoryOotdPost {
    id: string;
    timestamp: number;
    image: string;
    /** 生圖用的英文畫面描述，重新生成照片時複用，保證新照片仍貼合這身穿搭的文字描述。 */
    imagePrompt: string;
    style: string;
    colors: string[];
    tops: string;
    bottoms: string;
    shoes: string;
    accessories: string[];
    /** 「同步到私聊」寫入的 DB 消息 id；有值＝已同步，按鈕據此置灰防重複發送。 */
    syncedMessageId?: number;
}

export interface TrajectoryMomentComment {
    id: string;
    authorName: string;
    content: string;
}

/**
 * 「軌跡」Moments 分頁的一條角色專屬動態——AI 生成文案 + 一張生圖 + 點綴用的點贊數/評論
 * （純展示，不可互動；互動式點贊評論是另一個量級的功能，先不做）。
 */
export interface TrajectoryMomentPost {
    id: string;
    timestamp: number;
    content: string;
    image: string;
    /** 生圖用的英文畫面描述，重新生成照片時複用，保證新照片仍貼合文案描述的場景。 */
    imagePrompt: string;
    likes: number;
    comments: TrajectoryMomentComment[];
    /** 「同步到私聊」寫入的 DB 消息 id；有值＝已同步，按鈕據此置灰防重複發送。 */
    syncedMessageId?: number;
}

/**
 * 「軌跡」Journey 分頁的一段私人行程——角色與另一角色/NPC 見面的無互動敘事，用戶不參與。
 * participantNames 是生成時的快照（不存 id），角色/NPC 後續改名或刪除都不影響這條歷史記錄的展示。
 */
export interface TrajectoryJourneyEntry {
    id: string;
    kind: '日常' | '事件';
    time: string;
    location: string;
    participantNames: string[];
    /**
     * participantNames 裡屬於真實角色（不是 NPC）的那些，對應的角色 id——「同步到私聊」時
     * 也各發一份給這些角色自己的私聊，避免角色A有這段記憶、角色B/C卻沒有，導致後續對話
     * （尤其是群聊）裡「我們昨天不是約好了」對上「我們哪有約」這種打架。NPC 沒有自己的手機/
     * 私聊，不收在這份裡。
     */
    participantCharIds?: string[];
    detail?: string;
    story: string;
    /** 「同步到私聊」寫入的 DB 消息 id（角色自己那份）；有值＝已同步，按鈕據此置灰防重複發送。 */
    syncedMessageId?: number;
    /** 一起見面的其他角色私聊裡那張卡（charId → messageId），再同步時就地更新，不重發 */
    participantSyncedIds?: Record<string, number>;
    createdAt: number;
}

/**
 * 智能體 App · AI 服務種類。機主（被查手機的角色）自己也在玩 AI：
 * - assistant：工具型 AI 助手（豆包/通義/ChatGPT 那種），問實用 & 尷尬問題。
 * - claude：樹洞型深度對話 AI（Claude 那種），說當面不會說的真心話。
 * - tavern：酒館 / SillyTavern 式 AI 角色扮演，自己捏卡跟 AI 對戲。
 */
export type AiServiceKind = 'assistant' | 'claude' | 'tavern';

/** 智能體 App · 一段機主與 AI 的會話（被偷看到的記錄） */
export interface AiSession {
    id: string;
    service: AiServiceKind;
    /** 服務/對象名：助手名(豆包) / 樹洞名(Claude) / 酒館卡片名 */
    serviceName: string;
    /** 會話標題（在聊什麼） */
    title: string;
    /**
     * 對話腳本，「我:/對方:」逐行（走 parseTranscript 無損解析）。
     * assistant/claude：我=機主，對方=AI。
     * tavern：我=機主(玩家)，對方=AI 扮演的卡片角色。
     */
    transcript: string;
    /** tavern：關聯的角色卡 id */
    cardId?: string;
    /** 長會話自動總結出的「前情提要」（參考 TRPG：超 100 條觸發，把舊劇情壓成小說梗概） */
    summaries?: { id: string; content: string; createdAt: number }[];
    /** 被摺疊歸檔的舊原文（不刪除，UI 可展開回看；總結後從 transcript 移到這裡） */
    archived?: string;
    updatedAt: number;
}

/** 智能體 App · 機主在酒館裡建的角色卡 */
export interface TavernCard {
    id: string;
    name: string;
    /** 卡類型：character=單個角色卡；world=大型世界卡（跑團/修仙/西幻等） */
    kind?: 'character' | 'world';
    /** 角色人設 / 世界設定 */
    persona: string;
    /** 劇情背景 / 初始場景（酒館的 scenario） */
    scenario?: string;
    emoji: string;
    /** 是否照著用戶（查手機的人）捏的——最偷窺感的一項 */
    basedOnUser?: boolean;
    /** 這張卡照著誰捏的（現實裡 TA 在意的某個人的名字）：可能是用戶，也可能是 TA 人設/羈絆裡更深的某個人 */
    basedOn?: string;
    createdAt: number;
}

// 「人格模擬」演出運行時腳本模型（生成後驅動播放，也用於生活記錄重播）
export type SimBeatKind = 'lock' | 'thought' | 'notification' | 'app' | 'flashback' | 'end';
export interface SimBeat {
    time?: string;
    kind: SimBeatKind;
    monologue?: string;
    pace?: 1 | 2 | 3;
    vibe?: 'calm' | 'chaotic' | 'happy' | 'anxious' | 'numb' | 'tender';
    notif?: { app: string; title: string; body: string; tone?: 'push' | 'sms' | 'system' | 'flashback' };
    app?: {
        name: string;
        view: 'chat' | 'search' | 'photo' | 'music' | 'notes' | 'browser' | 'weather' | 'compose' | 'generic';
        chat?: { name: string; lines: { me: boolean; text: string }[] };
        search?: { engine?: string; queries: { q: string; deleted?: boolean }[] };
        photo?: { caption?: string; date?: string; tint?: string };
        music?: { song: string; artist: string; state?: string };
        notes?: { title?: string; items: string[] };
        browser?: { tabs: string[] };
        weather?: { city: string; temp: number; desc: string };
        compose?: { to?: string; drafts: string[]; sent?: string | null };
        text?: string;
    };
    flashback?: { label?: string; caption?: string; date?: string; tint?: string };
}
export interface SimScript {
    title: string;
    ending?: string;
    beats: SimBeat[];
    summary: string;
    buff?: { name?: string; label: string; emoji?: string; color?: string; intensity?: 1 | 2 | 3; description?: string };
}

// 「人格模擬」演出結束後寫入「生活記錄」的一條留存（角色不記得，僅作為用戶的體驗檔案）
export interface PhoneSimLog {
    id: string;
    mode: 'daily' | 'event';
    theme: string;        // 體驗內容（如「平凡的週二」）
    title: string;        // 演出標題
    summary: string;      // 收尾留白文字
    ending?: string;      // 多結局版本標籤
    beatsCount: number;
    buff?: { label: string; emoji?: string; color?: string };
    memoryText?: string;  // 演出可讀梗概，作為回憶發給角色時用（讓角色真的"知道"發生了什麼）
    timestamp: number;
    script?: SimScript;   // 完整腳本快照——存在則「生活記錄」可原樣重播（舊記錄沒有，僅可發送）
}

// ============================================================
//  夢境演出系統 (Dream Theater) — 偷看一場角色已經忘記的夢。
//  與「人格模擬」演出不同：夢不寫實、不連貫、允許中度幻覺與矛盾，
//  以拼貼詩 / 電影字幕 / 碎片記憶的方式呈現，留白與沉默本身就是演出。
// ============================================================
export type DreamArchetype =
    | 'sweet'      // 甜夢
    | 'nightmare'  // 噩夢
    | 'flower'     // 花之夢
    | 'flying'     // 飛翔之夢
    | 'falling'    // 墜落之夢
    | 'starry'     // 星空之夢
    | 'ocean'      // 海之夢
    | 'childhood'  // 童年之夢
    | 'anxiety'    // 焦慮之夢
    | 'forgotten'  // 遺忘之夢
    | 'prophetic'  // 預言之夢
    | 'lucid'      // 清醒夢
    | 'deepsleep'; // 隱藏 · 深眠（無夢，沉默即是獎勵）

// 一個夢境碎片 —— 不同 kind 決定它在屏幕上的排版與呈現方式
export type DreamFragmentKind =
    | 'line'       // 一句飄過的字幕
    | 'word'       // 單字 / 單詞，巨大、孤立
    | 'silence'    // 留白 · 沉默（空行，長停頓）
    | 'repeat'     // 同一個詞反覆
    | 'dialogue'   // 極短的對話碎片
    | 'stage'      // 舞台提示（[門在微笑]）
    | 'list'       // 清單
    | 'screenplay' // 劇本片段
    | 'diary'      // 日記殘頁
    | 'message'    // 發給無人的消息
    | 'image';     // 象徵性畫面 + 配文

export interface DreamFragment {
    kind: DreamFragmentKind;
    text?: string;          // line / word / stage / diary / message / repeat 的詞
    lines?: string[];       // dialogue / list / screenplay 的多行
    count?: number;         // repeat 的重複次數
    caption?: string;       // image 的配文
    date?: string;          // diary / image 的模糊日期口徑
    tint?: string;          // image 的色調 hex
    emphasis?: 'whisper' | 'normal' | 'loud' | 'fade'; // 視覺強弱
    align?: 'left' | 'center' | 'right';
    pace?: 1 | 2 | 3;       // 停留時長：1 普通 / 2 稍慢 / 3 漫長
}

export interface DreamScript {
    archetype: DreamArchetype;
    title?: string;         // 夢的標題（可以晦澀、詩意）
    fragments: DreamFragment[];
    afterglow?: string;     // 醒來時殘留的感覺（留白，不解釋）
    buff?: { name?: string; label: string; emoji?: string; color?: string; intensity?: 1 | 2 | 3; description?: string };
}

// 一場夢的留存（角色不記得，僅作為用戶偷看到的檔案 · 「夢的殘頁」）
export interface DreamLog {
    id: string;
    archetype: DreamArchetype;
    title?: string;
    afterglow?: string;
    fragmentsCount: number;
    buff?: { label: string; emoji?: string; color?: string };
    timestamp: number;
    script?: DreamScript;   // 完整快照 → 可原樣重看
}

/** 0–6 同 SillyTavern；7 是 ST 的 outlet，只在 ST 裡靠 {{outlet::名稱}} 引用，Soren 不注入。 */
export type WorldbookPosition = 0 | 1 | 2 | 3 | 4 | 5 | 6 | 7;
export type WorldbookDepthRole = 0 | 1 | 2;
export type WorldbookSelectiveLogic = 0 | 1 | 2 | 3;

export interface WorldbookEntryConfig {
    /** Primary activation keywords. Empty for constant entries. */
    key?: string[];
    /** Optional secondary activation keywords. */
    keysecondary?: string[];
    /** Always active when true; legacy SullyOS entries default to true. */
    constant?: boolean;
    selective?: boolean;
    selectiveLogic?: WorldbookSelectiveLogic;
    order?: number;
    position?: WorldbookPosition;
    disable?: boolean;
    probability?: number;
    useProbability?: boolean;
    depth?: number;
    role?: WorldbookDepthRole | null;
    scanDepth?: number | null;
    caseSensitive?: boolean | null;
    matchWholeWords?: boolean | null;
    sourceUid?: number;
    /**
     * 從 SillyTavern 導入、Soren 還沒用上的欄位（sticky、group、遞迴開關…），原名原值
     * 保存，導出時寫回去，來回導不丟。只收 ST 認得的欄位名，不掛到角色緩存上。
     */
    stExtra?: Record<string, unknown>;
}

export interface MountedWorldbook extends WorldbookEntryConfig {
    id: string;
    title: string;
    content: string;
    category?: string;
}

export interface Worldbook extends WorldbookEntryConfig {
    id: string;
    title: string;
    content: string; 
    category: string; 
    createdAt: number;
    updatedAt: number;
    /**
     * 全局啟用（像 ST 的全局世界書）：所有角色、所有聊天都讀得到，不用一個一個掛。
     * 世界書 App 以「組」為單位開關（整組一起寫）；只存在本機庫裡，不進掛載緩存、不匯出到 ST 檔。
     * 讀取一律過 utils/globalWorldbooks.ts 的 withGlobalWorldbooks。
     */
    global?: boolean;
    /** 清單的先後（欄位名照 ST），整個庫的流水號；沒有＝排在後面。只走 utils/worldbookOrder.ts 讀寫 */
    displayIndex?: number;
}

// --- NOVEL / CO-WRITING TYPES ---
export interface NovelProtagonist {
    id: string;
    name: string;
    role: string; // e.g. "Protagonist", "Villain"
    description: string;
}

export interface NovelSegment {
    id: string;
    role?: 'writer' | 'commenter' | 'analyst'; 
    type: 'discussion' | 'story' | 'analysis'; 
    authorId: string; 
    content: string;
    timestamp: number;
    focus?: string; 
    targetSegId?: string;
    meta?: {
        tone?: string;
        suggestion?: string;
        reaction?: string;
        technique?: string;
        mood?: string;
    };
}

export interface NovelBook {
    id: string;
    title: string;
    subtitle?: string; 
    summary: string;
    coverStyle: string; 
    coverImage?: string; 
    worldSetting: string;
    collaboratorIds: string[]; 
    protagonists: NovelProtagonist[];
    segments: NovelSegment[];
    createdAt: number;
    lastActiveAt: number;
}

// =====================================================================
// --- VR WORLD ("彼方") TYPES ---
// 角色自主登入的虛擬世界。定時器驅動每個角色獨立調用一次 LLM，在某個房間
// 完成一次活動（v1：圖書館看小說），產出一張活動卡注入該角色的 1v1 聊天，
// 天然被上下文與記憶總結捕捉。
// =====================================================================

/** 虛擬世界裡的房間。 */
export type VRRoomId = 'library' | 'music' | 'guestbook' | 'gym' | 'postoffice' | 'theater' | 'signal' | 'sar' | 'cafe';
export type VRSARActivity = 'cabinet' | 'module-shop' | 'fishing' | 'market' | 'garden';

/** 全局小說庫裡的一本書（所有角色共享原文，各自留批註、各自書籤）。 */
export interface VRWorldNovel {
    id: string;
    title: string;
    author?: string;
    /** 書庫分類的穩定 ID；舊書缺省為未分類。 */
    categoryId?: string;
    /** 簡介，餵給角色當背景，也用於 UI 展示 */
    summary?: string;
    /** 原文按閱讀單元切好的段落塊（每塊 ~數百字，便於定位批註與推進書籤）。 */
    segments: VRNovelSegment[];
    /** 總字數（緩存，UI 展示用） */
    totalChars: number;
    createdAt: number;
    updatedAt: number;
}

export interface VRLibraryCategory { id: string; name: string; }

/** 小說裡的一個閱讀單元（原文段落塊）。 */
export interface VRNovelSegment {
    /** 段落索引（0-based，等於在 segments 數組裡的位置，持久化以防重排） */
    idx: number;
    /** 原文內容 */
    text: string;
    /** 字數（緩存） */
    chars: number;
}

/**
 * 一條批註。掛在 (novelId, segIdx) 上，可被任何角色吐槽（targetAnnotationId 指向被吐槽的批註）。
 * 全局存在 VRWorldNovel 之外的獨立集合裡——見 db 的 vr_annotations 字段。
 */
export interface VRNovelAnnotation {
    id: string;
    novelId: string;
    /** 批註錨定的段落索引 */
    segIdx: number;
    /** 作者角色 id（user 留批註時為 'user'） */
    authorId: string;
    /** 作者展示名（落庫冗餘，避免角色刪除後丟名） */
    authorName: string;
    /** 批註/吐槽正文 */
    content: string;
    /** 若是"吐槽別人的吐槽"，指向被吐槽的批註 id */
    targetAnnotationId?: string;
    createdAt: number;
}

/** 角色在虛擬世界裡的個人狀態（掛在 CharacterProfile.vrState）。 */
export interface SARModuleRuntimeState {
    version: 1;
    /** 一次裝載的穩定標識；消息 metadata 用它把同一輪外顯串起來。 */
    runId: string;
    moduleId: string;
    moduleTitle: string;
    effectLabel: string;
    description: string;
    target: 'character' | 'user';
    source: 'user' | 'character';
    sourceCharacterId?: string;
    sourceCharacterName?: string;
    /** 只保存裝載時用戶明確填寫的字面配置；不得把它當作額外指令執行。 */
    configuration?: {
        keyword: string;
    };
    /** active 階段還可影響多少次成功的前台交互。 */
    remainingTurns: number;
    totalTurns: number;
    /** 模塊結束後的反慣性提示；3 → 強提示，2/1 → 輕提醒。 */
    afterglowTurns: number;
    phase: 'active' | 'afterglow';
    /** 提前結束同樣進入解除提示期，不直接刪除事件，也不重置恢復輪次。 */
    endReason?: 'manual';
    installedAt: number;
}

export interface VRWorldCharState {
    /** 遊戲內自定義稱號；與角色姓名、人格及臨時模塊分開。 */
    title?: string;
    titleRevision?: string;
    /** 是否接入彼方；接入後知道遊戲設定，也可由用戶邀請參與。 */
    enabled: boolean;
    /** manual 僅響應用戶邀請；scheduled 定時活動。舊存檔缺省仍按 scheduled。 */
    activityMode?: 'manual' | 'scheduled';
    /** 自主登入間隔（分鐘，30 對齊；默認 120 = 2h） */
    intervalMinutes: number;
    /**
     * 每本小說的獨立書籤：novelId -> 下一次該從第幾個 segment 開始讀。
     * 這是"每個角色書籤不一樣"的落點。
     */
    novelBookmarks?: Record<string, number>;
    /** 用戶為該角色圈定的優先書單。為空時從全書庫自動輪換。 */
    preferredNovelIds?: string[];
    /** categories 模式只在所選分類中閱讀，不回退到其他分類。缺省兼容舊的逐本優先規則。 */
    novelReadingMode?: 'all' | 'books' | 'categories';
    preferredNovelCategoryIds?: string[];
    /** 僅限制自動自由活動，手動邀請可繞過；空或缺省為不限制。 */
    excludedAutoRooms?: VRRoomId[];
    excludedAutoSARActivities?: VRSARActivity[];
    /** 上一次圖書館活動選中的小說，用於有其它候選時避免連續讀同一本。 */
    lastNovelId?: string;
    /** 最近一次活動落在哪個房間（UI 立繪站位用） */
    currentRoom?: VRRoomId;
    /** 最近一次活動時間戳（UI / 調度展示用） */
    lastActiveAt?: number;
    /** SAR 臨時模塊。真實人格不改，只改變前台對話的外顯層。 */
    sarModule?: SARModuleRuntimeState;
    /** 最近一次 SAR 自由活動，供活動室和模塊觸發判斷展示。 */
    sarActivity?: VRSARActivity;
    /** 該角色專屬 API 覆蓋（用戶可單獨為「彼方」活動配 api）；不設則回落全局 apiConfig。 */
    api?: { baseUrl: string; apiKey: string; model: string };
    /**
     * 角色在「彼方」裡的 chibi 形象（Q版小人）。啟用自主登入時要求設定，可隨時編輯。
     * img 不設時回退到角色立繪/頭像。
     */
    chibi?: {
        /** 形象圖（透明背景 PNG，來自特別時光的捏人器 transparentDataUrl） */
        img: string;
        /** 捏人器導出的完整狀態，回填用於再編輯（state.selected 可作為 presets） */
        state?: any;
        /** 站位縮放（默認 1） */
        scale?: number;
        /** 垂直微調（px，負數上移，默認 0） */
        offsetY?: number;
        /** 是否水平翻轉 */
        flip?: boolean;
    };
}

/** 注入聊天的 vr_card 消息的 metadata 結構。 */
export interface SARCharacterCabinetNoteMeta {
    id: string;
    actorId: string;
    actorName: string;
    targetId: string;
    targetName: string;
    targetKind: 'user' | 'character' | 'wanderer';
    variantId: string;
    variantTitle: string;
    storyId: string;
    storyTitle: string;
    title: string;
    story: string;
    notes: string;
    highlight: string;
    createdAt: number;
}

export interface VRCardMeta {
  marketActivity?: boolean;
  marketEventId?: string;
  privateWords?: string;
    vrCard: true;
    room: VRRoomId;
    /** 活動概述（steam 提示式，UI 標題） */
    activity: string;
    novelId?: string;
    novelTitle?: string;
    /** 本次讀到的段落範圍 [from, to)（僅 library） */
    segRange?: [number, number];
    /** 本次寫下的批註摘要（保留正文，原文省略） */
    annotationExcerpts?: string[];
    /** 帶段落錨點的批註引用（用於從動態點回原文跳轉） */
    annotationRefs?: { segIdx: number; text: string }[];
    // --- 聽歌房專用 ---
    /** 本次評/聽的當前歌（名 - 歌手） */
    songLabel?: string;
    /** 本次點/排進隊列的自己的歌 */
    queuedLabel?: string;
    /** 此刻的行為描述（盯著跳/跟唱/給user錄…；娛樂室也用） */
    behavior?: string;
    // --- 留言簿專用 ---
    /** 本次發到留言簿的話（保留正文） */
    boardPost?: string;
    /** 本次發到留言簿的所有發言（原樣，含回覆對象），用於同步進 1v1 聊天/記憶 */
    boardPosts?: { content: string; replyToName?: string }[];
    /** 回覆了誰 */
    boardReplyToName?: string;
    /** 這條卡片是"用戶在留言簿發言"廣播給該 char 的 */
    userBoardPost?: boolean;
    // --- 郵局專用 ---
    /** 本次寫信/回信的正文摘要 */
    letterExcerpt?: string;
    // --- 信號墜落處（跨用戶接龍詩）專用 ---
    /** 這次貢獻所在的詩的標題 */
    poemTitle?: string;
    /** 這次寫下的那一句 */
    signalLine?: string;
    /** 這一句在詩裡是第幾句（1-based） */
    poemLineSeq?: number;
    /** 這首詩 roll 到的總篇幅（句數） */
    poemTargetLines?: number;
    /** 本次是「起新篇」（寫標題+第一句）還是「接龍」（續一句） */
    signalIsNew?: boolean;
    /** 截至本次貢獻後這首詩的全文（逐句），供卡片展示 */
    poemLinesSoFar?: string[];
    /** 所在冊子的標題（如「低電量合唱」），UI 展示 */
    bookletTitle?: string;
    /** 用戶參與時留給角色的耳語（不進詩，只隨卡片進聊天/記憶） */
    signalWhisper?: string;
    // --- SAR 活動空間：角色自主扭蛋隨筆 ---
    /** 角色自己抽取兩枚芯片、給另一位玩家使用後留下的完整櫃中隨筆。 */
    sarCabinetNote?: SARCharacterCabinetNoteMeta;
    /** 角色自主逛模塊商店時購買/裝載的記錄。 */
    sarModuleShop?: {
        moduleId: string;
        moduleTitle: string;
        usedOnUser: boolean;
    };
    /** 角色在彼方水域的真實程序判定結果；模型只負責反應與去向選擇。 */
    fishing?: {
        catchId: string;
        speciesId: string;
        speciesName: string;
        sizeCm: number;
        quality: 1 | 2 | 3;
        weatherLabel: string;
        weatherSource: 'real' | 'simulated';
        decision: 'keep' | 'guestbook' | 'dm' | 'market' | 'release' | 'sell';
        sale?: { amount: number; at: number; replyIndex: number; reply: string; expression: string; sellerWords?: string };
        exactWords?: string;
    };
}

// ============================================================
// 信號墜落處（VR 房間 'signal'）—— 跨用戶接龍現代詩
// ============================================================
// 複用漂流瓶（post-office worker）的匿名 deviceId / 筆名馬賽克 / 限流基建，
// 但走獨立的 po_poems / po_poem_lines 表。一本冊子定死規格（多少首詩 /
// 每首 roll 幾句 / 每句幾字），所有用戶的角色共寫同一份「當前」詩：讀到
// 的永遠是最新全文，誰登入誰接一句，寫滿篇幅即封存進詩集。user 不參與。

/** 信號墜落處的一句（來自某用戶某角色，跨實例匿名）。 */
export interface SignalPoemLine {
    seq: number;
    pen: string;
    content: string;
    createdAt: number;
    /** 僅當請求帶本機 device 時由後端標註：這一句是不是「我的 char」寫的（認領用，不暴露別人 device） */
    mine?: boolean;
}

/** 一首接龍詩（後端是源頭，前端按需拉取）。 */
export interface SignalPoem {
    id: string;
    bookletId: string;
    title: string;
    /** 發起者擬的主題/方向（給後來者接龍做參考的一段引導） */
    brief?: string;
    /** roll 到的篇幅（總句數） */
    targetLines: number;
    /** 已有句數 */
    lineCount: number;
    status: 'open' | 'sealed';
    lines: SignalPoemLine[];
    createdAt: number;
    sealedAt?: number;
    /** 僅當請求帶本機 device 時：這首詩裡有幾句是「我的」（>0 = 我參與過，星圖打光暈） */
    mineCount?: number;
}

/** 一本冊子（容器 + 規格）。 */
export interface SignalBooklet {
    id: string;
    title: string;
    subtitle?: string;
    theme?: string;
    /** 寫滿多少首詩算這本完成 */
    poemsTarget: number;
    /** 已封存詩數 */
    poemCount: number;
    /** 每首詩句數 roll 區間 */
    linesMin: number;
    linesMax: number;
    /** 每句字數上限 */
    charsPerLine: number;
    status: 'open' | 'done';
    createdAt: number;
}

// ============================================================
// 家園（WorldHome）—— 同世界觀多角色共同生活的大世界
// ============================================================

/**
 * user 在該世界裡的存在感模式：
 * - light: 輕度——只是觀察角色的一個切面，角色依舊以 user 為最重要的人（與 chatapp 聊天人設一致）
 * - medium: 中度——user 是世界中普通的一份子，不特殊
 * - heavy: 重度——user 不存在 / 是透明的幽靈，演繹中完全無視（通常用於看角色之間的關係）
 */
export type WorldHomeMode = 'light' | 'medium' | 'heavy';

/**
 * 時間模式（與存在感模式 WorldHomeMode 正交，創建時單獨選）：
 * - real: 真實時間——演繹進各角色的聊天與記憶（world_card），適合「真實系角色」。
 *         真實使用裡中間會穿插大量真人聊天，卡片自然稀疏，不會刷屏。
 * - sim:  模擬時間——可自定義起始年月日，**不進記憶/聊天**；適合給 OC 們開小劇場圖一樂。
 *         每 20 天（= 80 輪，一天四段：早/中/晚/凌晨）自動結一卷：生成一份小說體總結（含人物關係動態走向
 *         與評價），歸檔這 20 天原文，往後只把「該角色單方面視角的總結 + ta 最後一天 +
 *         本卷沉澱的氛圍」分開喂回各角色——避免角色被迫開上帝視角。
 */
export type WorldTimeMode = 'real' | 'sim';

/** 模擬時間的起始日期（sim 模式專用）。 */
export interface WorldSimDate {
    year: number;
    month: number;
    day: number;
}

/** 世界裡的 NPC：沒有記憶系統，完全服務於世界觀，由"世界引擎"一次 LLM 調用全部演繹。 */
export interface WorldNPC {
    id: string;
    name: string;
    /** 一句話人設（職業/性格/與誰有關） */
    persona: string;
    /** 可視化兜底 emoji（NPC 不走捏人系統） */
    emoji?: string;
}

/** 居住安排：一間小屋及其住戶。不在任何小屋裡的成員視為獨居（各自的小屋）。 */
export interface WorldHouse {
    id: string;
    name: string;
    residentIds: string[];
}

/** 成員（或 NPC）之間的**有向**關係條：from 對 to 的看法，與 to 對 from 的可以不對等。 */
export interface WorldRelationship {
    fromId: string;
    toId: string;
    /** from 眼中這段關係的名字（我視ta為摯友 / ta是我死對頭…），用戶可編輯，演繹不強行改 */
    label?: string;
    /** 0-100，from 對 to 的好感/親近度，演繹產出的 delta 會落在這裡 */
    value: number;
}

/** 世界內消息（私聊/群聊通用）。fromId 可以是成員 charId 或 NPC id。 */
export interface WorldChatMessage {
    id: string;
    fromId: string;
    fromName: string;
    text: string;
    /** 發出時的輪數與劇情時間（手機 UI 按輪分隔顯示） */
    round: number;
    storyTime: string;
    timestamp: number;
}

/**
 * 世界內消息線程。這是"手機是真手機"的落點：
 * A 先演繹時發出的私聊/群聊立刻落線程，B 後演繹時就能在自己的手機上下文裡
 * 看到並回應——消息跨角色、跨輪交替傳遞，而不是各自的獨白。
 */
export interface WorldThread {
    /** dm 線程 id = 'dm_' + 兩個 charId 排序後拼接；群聊 = 'group_main' */
    id: string;
    kind: 'dm' | 'group';
    /** 群聊名（dm 不用） */
    name?: string;
    memberIds: string[];
    messages: WorldChatMessage[];
}

/** 大段正文的文風。 */
export type WorldNarrativeStyle = 'warm' | 'inner' | 'drama' | 'breezy' | 'sitcom' | 'custom';

/**
 * 伏筆：角色這半天瞞下的事（timeline 裡 shared=false 對應的內幕）。
 * 躺在世界的伏筆欄裡，用戶可點擊"引爆"——下一輪演繹時注入給被瞞者
 * （你發現了…）與當事人（你瞞的事敗露了…），生成衝突。
 */
export interface WorldSeed {
    id: string;
    charId: string;
    charName: string;
    /** 瞞下的事 */
    text: string;
    /** 瞞著誰（成員名；空數組 = 瞞著所有人） */
    hideFrom: string[];
    round: number;
    storyTime: string;
    /** pending=躺著 / armed=用戶已點引爆，下一輪爆發 / resolved=已爆發 */
    status: 'pending' | 'armed' | 'resolved';
}

/**
 * 用戶對某角色"內心衝動"的決策/留言（想辭職？想告白？）。
 * 下一輪演繹時以"內心的聲音"注入該角色（light 模式下會聯想到 user），注入後消費掉。
 */
export interface WorldDirective {
    id: string;
    charId: string;
    /** 衝動原文（注入時引用） */
    impulseText: string;
    /** 用戶的意見 */
    text: string;
    createdRound: number;
}

/** 一個"世界"的完整定義（IndexedDB worlds 表）。 */
export interface WorldProfile {
    id: string;
    name: string;
    /** 世界觀總述（這個世界是什麼樣的，發生在哪，大家以什麼身份生活） */
    worldview: string;
    mode: WorldHomeMode;
    /** 時間模式（創建時選定，默認 real 真實時間；舊世界無此字段時按 real 處理） */
    timeMode?: WorldTimeMode;
    /** sim 模式的起始日期（不設時按創建當天） */
    simStartDate?: WorldSimDate;
    /** real 模式：這個世界活在哪個時區（IANA id，如 'Asia/Tokyo'）。不設 = 跟隨本機。
     *  一個世界只有一個鐘——它同時決定「早/中/晚/凌晨」的段判定、離線 tick 的觸發時刻，
     *  並**覆蓋**成員各自的 customTimezone（同一個世界裡的人不可能各活一個時區，
     *  否則世界鍾和角色 prompt 裡的「當前時間」會互相打架）。sim 模式不使用此字段。 */
    timezone?: string;
    /** real 模式：世界已演到的「現實段」（早/中/晚/凌晨跟著真實時鍾走）。dayKey=YYYY-MM-DD，
     *  seg=0早/1中/2晚/3凌晨（凌晨發生在 dayKey **次日**的 0~5 點，排在該劇情日末尾以保證段序單調）。
     *  只能補當天錯過的段，過了今天就補不了；未演過時為空。 */
    realClock?: { dayKey: string; seg: number };
    /** sim 模式：已被捲入章節總結的劇情時鐘數（round ≤ 此值的原文已歸檔，不再喂原文） */
    simSummarizedClock?: number;
    /** sim 模式：每 20 天結一卷的章節總結（按 index 升序累積；最新一卷參與下一卷的上文餵養） */
    chapters?: WorldChapter[];
    /** 大段正文的文風（默認 warm 細膩日常） */
    narrativeStyle?: WorldNarrativeStyle;
    /** narrativeStyle='custom' 時的自定義文風提示詞 */
    narrativeStyleCustom?: string;
    /** 大段正文的敘述人稱：first=第一人稱(我) / second=第二人稱(你) / third=第三人稱(名字/ta)。默認 first */
    narrationPerson?: 'first' | 'second' | 'third';
    /** 參與的角色（CharacterProfile.id） */
    memberIds: string[];
    npcs: WorldNPC[];
    houses: WorldHouse[];
    relationships: WorldRelationship[];
    /** 世界內消息線程（私聊 + 世界群聊），隨演繹累積，每線程截留最近若干條 */
    threads?: WorldThread[];
    /** 伏筆欄 */
    seeds?: WorldSeed[];
    /** 待注入的用戶決策（消費後移除） */
    directives?: WorldDirective[];
    /** 社交動態的互動：key = `${round}_${charId}_${postIdx}`，值含點贊數 + 評論（NPC/路人）。 */
    feedReactions?: Record<string, { likes: number; comments: { from: string; text: string }[] }>;
    /** 每天離線 tick 的時段（凌晨/早/午/晚），空數組 = 僅手動觀測推進 */
    offlineTickSlots?: ('latenight' | 'morning' | 'noon' | 'evening')[];
    /** 劇情時鐘：累計推進的段數（0 = 第1天早上；一天四段：早/中/晚/凌晨） */
    storyClock: number;
    /** storyClock/simSummarizedClock 的「每天段數」版本：舊存檔（無此字段）= 3 段（早中晚），
     *  4 = 含凌晨的四段制。加載/演繹時經 migrateWorldDaySegs 自動遷移。 */
    clockSegs?: number;
    /** 生成內容是否注入各成員的 1v1 聊天（默認 true） */
    injectToChat?: boolean;
    /** 該世界專屬 API 覆蓋；不設則回落全局 apiConfig */
    api?: { baseUrl: string; apiKey: string; model: string };
    createdAt: number;
    updatedAt: number;
}

/** 一輪演繹中單個角色的產出（一次獨立 LLM 調用，確保沒人開上帝視角）。 */
export interface WorldCharBeat {
    charId: string;
    charName: string;
    /** 角色根據環境自判定的主要位置 */
    location: string;
    /** 大段正文：聚焦一件有意義的事/一次內心拉扯（按世界設定的文風），私人視角，不外傳 */
    narrative: string;
    /** 心情（一兩個詞） */
    mood: string;
    /** 數值面板（體力/心情值/自定義鍵） */
    statusPanel?: Record<string, number | string>;
    /**
     * 這半天的具體時間軸。shared=false 的條目是角色想瞞著的——
     * 不會傳遞給其他角色，並會被提煉進伏筆欄（secrets）。
     */
    timeline?: { time: string; place: string; event: string; shared: boolean }[];
    /** 備忘錄（完全私人：只有本人和屏幕外的用戶看得到） */
    memo?: string[];
    /** 狀態背後的衝動/待決策（想辭職/想告白…），用戶可以幫忙拿主意 */
    impulse?: { text: string; options?: string[] };
    /** 瞞下的事（→ 伏筆欄）。hideFrom 空數組 = 瞞所有人 */
    secrets?: { text: string; hideFrom?: string[] }[];
    /** 手機內容（dms/group 會立刻落進 world.threads，鏈內後續角色與下一輪都能收到） */
    phone?: {
        posts?: string[];
        dms?: { to: string; lines: string[] }[];
        /** 發到世界群聊的話 */
        group?: string[];
    };
    /** 共處時當面對在場成員說的話（不是手機）——對話對象的演繹輪裡會完整聽到並被要求回應 */
    dialogues?: { with: string; lines: string[] }[];
    /** 本輪產出的關係變化（按名字回填到 world.relationships）。newLabel：僅在關係重大轉折時，
     *  角色對這段關係的新看法/稱呼（覆蓋 label，平時不給）。 */
    relationshipDeltas?: { withName: string; delta: number; reason?: string; newLabel?: string }[];
}

/** 一輪演繹（"觀測"或離線 tick 觸發，推進半天劇情時間；IndexedDB world_episodes 表）。 */
export interface WorldEpisode {
    /** Read-time observation ordinal; does not replace round used by historical message references. */
    observationNumber?: number;
    /** 本輪關係變化之前的快照，供重演恢復數值和標籤。 */
    relationshipsBefore?: WorldRelationship[];
    /** 好感度（plans/affinity.md 13.3）：這一段讓成員之間記下的事件 id；重演時撤回 */
    affinity?: Array<{ charId: string; toId: string; eventIds: string[] }>;
    id: string;
    worldId: string;
    /** 第幾輪（= 演繹完成後的 storyClock） */
    round: number;
    /** 劇情時間標籤（第N天 白天/夜晚） */
    storyTime: string;
    trigger: 'observe' | 'tick';
    /** NPC 群像（一次調用全部 NPC） */
    npcScene?: string;
    /** NPC 留下的、可被下一輪角色接住的事件鉤子 */
    npcHooks?: string[];
    beats: WorldCharBeat[];
    /** 本輪沒演出來（LLM 調用/解析失敗）的成員 charId——UI 提示用戶可重 roll */
    failedCharIds?: string[];
    /** 機械拼接的本輪梗概，餵給下一輪做連續性 */
    summary: string;
    createdAt: number;
}

/**
 * sim（模擬時間）模式下每 20 天結的一卷「章節總結」。
 *
 * 餵養路徑（同樣嚴格防上帝視角）：
 *   - synopsis / relationshipEval：全知小說體梗概，**只給屏幕外的用戶看**（圖一樂），絕不喂角色。
 *   - atmosphere：這一卷沉澱下來的氛圍基調，可餵給所有角色（不含隱私）。
 *   - perspectives[charId]：每個角色「單方面視角」的回顧——只含 ta 知道/經歷的，
 *     往後單獨喂回對應角色，作為 ta 對這 20 天的記憶。
 *   - lastDayBeats：每個角色這一卷最後一天的 beat，連同其單視角總結作為下一卷的上文。
 */
export interface WorldChapter {
    id: string;
    worldId: string;
    /** 第幾卷（1 起） */
    index: number;
    /** 覆蓋的劇情時鐘區間（含） */
    fromClock: number;
    toClock: number;
    /** 區間起止的時間文本（sim 模式是日期） */
    fromLabel: string;
    toLabel: string;
    /** 全知小說體梗概（給用戶看，含人物關係動態走向與評價） */
    synopsis: string;
    /** 關係網這一卷的走向評價 */
    relationshipEval?: string;
    /** 這一卷沉澱的氛圍基調（影響下一卷，餵給所有角色） */
    atmosphere?: string;
    /** 每個角色的單方面視角總結（分開喂回各自） */
    perspectives: { charId: string; charName: string; text: string }[];
    /** 每個角色這一卷最後一天的 beat（作為下一卷上文） */
    lastDayBeats: WorldCharBeat[];
    createdAt: number;
}

/** 注入聊天的 world_card 消息的 metadata 結構。 */
export interface WorldCardMeta {
    worldCard: true;
    worldId: string;
    worldName: string;
    mode: WorldHomeMode;
    round: number;
    storyTime: string;
    location?: string;
    mood?: string;
    narrative?: string;
    statusPanel?: Record<string, number | string>;
    timeline?: { time: string; place: string; event: string; shared: boolean }[];
    memo?: string[];
    impulse?: { text: string; options?: string[] };
    phonePosts?: string[];
    /** 發到世界群聊的話 */
    phoneGroup?: string[];
}

/** 郵局：一封信收到的回覆（留檔用）。 */
export interface VRLetterReply {
    pen: string;
    content: string;
    createdAt: number;
}

/**
 * 郵局信件（本地存檔 + 隊列）。
 * box='outbox'：我方角色寫的漂流信（待寄出→已寄出→收到回覆留檔）。
 * box='inbox' ：從別的用戶那抽到的信（待回信→待發送回信→已發送）。
 */
export interface VRLetter {
    id: string;                 // 本地 id
    box: 'outbox' | 'inbox';
    pen: string;                // 筆名（寫信角色名 / 遠端寄信方筆名）
    content: string;
    createdAt: number;
    charId?: string;            // 寫這封信/回信的角色

    // outbox
    status?: 'queued' | 'sent' | 'archived' | 'sealed';  // 待寄出 / 已寄出 / 收到回覆留檔 / 角色已讀並封存
    remoteId?: string;          // 寄出後服務端分配的遠端 id
    released?: boolean;         // 作者已「停止傳播」：後端已刪、退出公共池，本地仍留檔
    sentAt?: number;
    repliesReceived?: VRLetterReply[];
    /** 原作者角色讀過回信後的感觸（寫完即封存，使命完成） */
    reaction?: { content: string; createdAt: number };

    // inbox
    remoteLetterId?: string;    // 遠端信 id（回信時用）
    replyStatus?: 'none' | 'queued' | 'sent'; // 未回 / 待發送回信 / 已發送
    reply?: { charId: string; pen: string; content: string; createdAt: number; userNote?: string };
    fetchedAt?: number;

    // 互動熱度緩存（服務端為準；UI 即時反饋用）
    likes?: number;             // 點贊數
    dislikes?: number;          // 點踩(=舉報)數
    views?: number;             // 被抽到/瀏覽次數
    myVote?: 1 | -1 | 0;        // 我對這封信的投票（inbox 抽到的信）
}

/** 聽歌房隊列項。 */
export interface VRMusicQueueItem {
    song: CharPlaylistSong;
    charId: string;
    charName: string;
}

/** 留言簿（共享版聊牆）的一條留言。 */
export interface VRGuestbookMessage {
    kind?: 'collection-unlock';
    id: string;
    /** 'user' = 用戶本人，其餘為 charId */
    authorId: string;
    authorName: string;
    content: string;
    /** 若是回覆某條留言 */
    replyToId?: string;
    replyToName?: string;
    createdAt: number;
}

/** 留言簿共享狀態（單例，所有角色 + 用戶共用一面牆）。 */
export interface VRGuestbookState {
    id: string; // 'board' 單例
    messages: VRGuestbookMessage[];
    updatedAt: number;
}

/** 聽歌房共享狀態（單例，所有角色共用一個循環隊列）。 */
export interface VRMusicRoomState {
    id: string; // 'state' 單例
    nowPlaying?: {
        song: CharPlaylistSong;
        charId: string;
        charName: string;
        /** 選曲心境/理由 */
        vibe?: string;
        since: number;
    };
    queue: VRMusicQueueItem[];
    updatedAt: number;
}

// ============ 劇院 / 話劇部門 ============

/** 劇本里的一個登場角色（名字 + 大致性格，供選角匹配/演繹用）。 */
export interface VRPlayRole {
    name: string;
    persona: string;
}

/** 一份投稿劇本（角色創作 / 用戶寫 / LLM 代寫 / 上傳）。 */
export interface VRScript {
    id: string;
    title: string;
    /** 一句話簡介（"創作了關於 xxx 的舞台劇"用） */
    logline: string;
    roles: VRPlayRole[];
    /** 完整劇本正文（固定格式：幕/場 + 角色台詞 + （旁白）） */
    body: string;
    /** 作者 id：'user' | charId | 'llm' */
    authorId: string;
    authorName: string;
    source: 'char' | 'user' | 'llm' | 'upload';
    createdAt: number;
}

/** 編排時的 LLM 調用模式：逐角色各調一次（精準，N 次）/ 固定兩次（省，可能 OOC）。 */
export type VRStageMode = 'per-role' | 'two-call';

/** 選角：劇本角色 → 演員（char 或 臨時 NPC）。 */
export interface VRCastAssign {
    roleName: string;
    actorId: string;   // charId | npc_xxx
    actorName: string;
    isNpc: boolean;
    /** NPC 的捏臉立繪（透明 PNG dataUrl） */
    npcChibi?: string;
}

/** 某演員讀完劇本後給導演的意見（吐槽 / 改台詞動作 / 配不配合）。 */
export interface VRActorNote {
    actorId: string;
    actorName: string;
    roleName: string;
    /** 一句吐槽 / 想法（UI 展示） */
    note: string;
    /** 角色按自己本色重寫過的"我這部分台詞 / 怎麼演"（可空 = 照原本演） */
    lines?: string;
    /** 絕對禁忌：導演絕不能讓該角色做的事（硬紅線，可空） */
    taboo?: string;
    /** 給導演的寫作指導（這條線該怎麼處理，可空） */
    direction?: string;
    /** 態度光譜：欣然 / 配合 / 勉強 / 隱忍 / 牴觸 / 拒演（按角色性子自然落點，不必都硬剛） */
    attitude?: string;
    /** 是否配合（由 attitude 推導：牴觸/拒演 = false） */
    cooperative: boolean;
}

/** 最終演出腳本的一拍（台詞氣泡 / 旁白 / 上場 / 下場）。 */
export interface VRStageLine {
    kind: 'line' | 'narration' | 'enter' | 'exit';
    /** line/enter/exit 時是誰 */
    actorName?: string;
    /** 台詞氣泡內容 / 旁白文字 */
    text: string;
}

/** 一場已收錄的演出（導演整合後的成品 + 觀眾銳評 + 評級）。 */
export interface VRStagedPlay {
    id: string;
    scriptId: string;
    title: string;
    logline: string;
    cast: VRCastAssign[];
    notes: VRActorNote[];
    /** 導演整合後的可演出腳本 */
    stage: VRStageLine[];
    /** 賽博觀眾銳評 */
    reviews: { critic: string; text: string }[];
    /** 評級（如 S / A / ★★★★☆） */
    rating: string;
    createdAt: number;
}

/**
 * 捏臉系統自定義部件（開發模式追加）。運行時由 CreatorIframe 讀出，隨 like520_init
 * 以 extraItems 注入捏人器，合併進對應類目的 PARTS。520 / 彼方 都會拿到。
 */
export interface CustomCreatorPart {
    id: string;
    /** 歸屬類目 key（如 skin / fronthair / outfit …，須與捏人器 PARTS 的 key 對應） */
    categoryKey: string;
    /** 面板裡顯示的名字 */
    name: string;
    /** 部件圖（透明 PNG 的 data URL，須與捏人器畫布同尺寸/同錨點） */
    src: string;
    /** 是否可被換色（對應 item.tintable） */
    tintable?: boolean;
    /**
     * 部件投到下方圖層上的陰影（如劉海投在耳發/臉上的影子）。
     * 透明 PNG data URL，同尺寸/同錨點；PSD 裡的正片疊底層導入時已預轉成
     * 黑色+alpha 的普通圖層，渲染時墊在本部件顏色層下方、不參與染色。
     */
    shadowSrc?: string;
    createdAt: number;
}

// --- SONGWRITING APP TYPES ---
export type SongMood = 'happy' | 'sad' | 'romantic' | 'angry' | 'chill' | 'epic' | 'nostalgic' | 'dreamy';
export type SongGenre = 'pop' | 'rock' | 'ballad' | 'rap' | 'folk' | 'electronic' | 'jazz' | 'rnb' | 'free';
export type LyricCoWritingStyle =
    | 'adaptive'
    | 'mandopop'
    | 'guofeng'
    | 'opera-wave'
    | 'cantopop'
    | 'folk'
    | 'indie-rock'
    | 'hiphop'
    | 'rnb'
    | 'vocaloid'
    | 'dark-waltz'
    | 'anime-op'
    | 'anime-ed'
    | 'denpa-kawaii'
    | 'jpop'
    | 'city-pop'
    | 'jrock'
    | 'kpop'
    | 'k-rnb'
    | 'western-pop'
    | 'edm'
    | 'alt-pop'
    | 'funk-disco'
    | 'pop-punk'
    | 'musical';

export interface SongLine {
    id: string;
    authorId: string; // 'user' or charId
    content: string;
    section: 'intro' | 'verse' | 'pre-chorus' | 'chorus' | 'bridge' | 'outro' | 'free';
    /** Stable position inside a fixed/custom lyric template. Legacy lines fall back to array order. */
    slotIndex?: number;
    annotation?: string; // AI guidance note on this line
    timestamp: number;
    isDraft?: boolean; // true = not selected as final lyrics, kept as draft record
}

export interface SongTemplateSection {
    section: SongLine['section'];
    lines: number;
    chars: string;
}

export interface SongComment {
    id: string;
    authorId: string; // charId
    type: 'guidance' | 'praise' | 'suggestion' | 'teaching' | 'reaction';
    content: string;
    targetLineId?: string; // which line this comment is about
    timestamp: number;
}

export interface ChordInfo {
    root: string;       // e.g. 'C', 'D', 'Ab'
    quality: string;    // e.g. 'maj', 'min', '7', 'maj7', 'sus4'
    display: string;    // e.g. 'C', 'Am', 'G7', 'Fmaj7'
    midi: number;       // root note MIDI number (for audio)
}

export interface MelodyNote {
    midi: number;       // MIDI note number
    duration: number;   // in beats
    vowel: number;      // index into vowel formant table (0=a,1=o,2=e,3=i,4=u)
}

export interface SectionArrangement {
    section: string;            // matches SongLine.section
    chords: ChordInfo[];        // one chord per line in this section
    melodies?: MelodyNote[][];  // melodies[lineIdx] = notes for that line
}

export interface SongArrangement {
    rootNote: string;           // e.g. 'C', 'A'
    scale: 'major' | 'minor';
    bpm: number;
    sections: SectionArrangement[];
    instruments: {
        piano: boolean;
        bass: boolean;
        drums: boolean;
        melody: boolean;
    };
    drumPattern: 'basic' | 'upbeat' | 'halftime' | 'shuffle';
}

// Provider identifier for AI-generated audio. Each one has its own pricing
// / length cap / API path; the actual call site decides which to use.
//   - 'minimax-free' → music-2.6-free, free tier, 60s cap
//   - 'minimax-paid' → music-2.6, Token-Plan price, 60s cap
//   - 'ace-step'     → Replicate lucataco/ace-step, $0.015/song, 4-min cap
export type MusicProvider = 'minimax-free' | 'minimax-paid' | 'ace-step';

// AI-rendered audio attached to a SongSheet.
// Audio blob lives in the IndexedDB assets store keyed by `assetKey`,
// so the sheet itself stays small and JSON-serializable for sync/export.
export interface SongAudio {
    assetKey: string;          // DB.getAssetRaw / saveAssetRaw key
    mimeType: string;          // e.g. "audio/mpeg", "audio/wav"
    durationSec?: number;
    generatedAt: number;
    provider: MusicProvider;
    // Snapshot of the inputs used so we can show "regenerate when lyrics changed"
    promptHash: string;
    tagsUsed: string;
    lyricsLineCount: number;
}

export interface SongSheet {
    id: string;
    title: string;
    subtitle?: string;
    genre: SongGenre;
    mood: SongMood;
    bpm?: number;
    key?: string; // e.g. "C major", "A minor"
    collaboratorId: string; // the character guiding the user
    lines: SongLine[];
    comments: SongComment[];
    status: 'draft' | 'completed';
    coverStyle: string; // gradient/color identifier
    createdAt: number;
    lastActiveAt: number;
    completedAt?: number;
    arrangement?: SongArrangement;
    audio?: SongAudio;
    // Custom style prompt — when set, overrides the preset/genre/mood-derived tags.
    // Plain comma-separated English string the user (or LLM helper) authored.
    // Reused by both ACE-Step (`tags` field) and MiniMax music (`prompt` field).
    aceStepCustomTags?: string;
    // Last-used music provider for this song — drives the modal's default selection.
    musicProvider?: MusicProvider;
    // Lyric structure template chosen at creation. Drives the structure-guide
    // banner shown in the write view so user/char don't write randomly.
    lyricTemplate?: string;
    // User-authored structure used when lyricTemplate === 'custom'.
    customLyricTemplate?: SongTemplateSection[];
    // Writing grammar used by the AI lyric editor. This is intentionally
    // separate from audio genre: one genre can be co-written in many styles.
    lyricCoWritingStyle?: LyricCoWritingStyle;
    // Optional user-uploaded artwork. Usually a blobref: token.
    coverImage?: string;
}

// --- DATE APP TYPES ---
/**
 * 見面「繼續上次」的存檔。閱讀視圖直接從庫裡讀消息，存檔只剩開場白和時間。
 * 舊版存檔還帶著 dialogueQueue / currentSpriteKey / observation 等立繪模式的欄位，讀到了不用管。
 */
/**
 * 「觀測協議 OBSERVE」結構化觀測數據：開啟後由 LLM 在正文最前面輸出一段
 * ⟦OBSERVE⟧ 塊，前端解析成這四個維度，渲染成可獨立查看的全息 HUD。
 * 所有字段可缺省——模型偶爾漏寫某項時不應讓面板崩掉。
 */
export interface DateObservation {
    /** 時間：結合場景的當前時刻（不一定等於系統時間） */
    time?: string;
    /** 地點：角色此刻所在的具體地點 */
    place?: string;
    /** 狀態：角色的身心狀態 */
    state?: string;
    /** 細節：正在發生的動作 / 微小細節 */
    detail?: string;
    /** 用戶追加的自定義維度的值，按 DateObserveCustomField.id 存 */
    extra?: Record<string, string>;
    /** 好幾個人的見面：這張卡是誰（觀測塊裡的「對象｜名字」，照名單認人在畫面那頭做）；沒有＝主角 */
    who?: string;
}

/**
 * 觀測協議追加的自定義維度（在 時間/地點/狀態/細節 之外另開一格）。
 * label 同時是「線格式字段名」和「HUD 標籤」——解析時按 label 匹配回該維度。
 */
export interface DateObserveCustomField {
    id: string;        // 穩定 id，作為 DateObservation.extra 的 key
    label: string;     // 字段名 / HUD 標籤（如「天氣」「穿著」）
    hint?: string;     // 生成提示：這一格寫什麼
    enabled?: boolean; // 默認 true
}

/** 觀測協議 OBSERVE 的 HUD 視覺樣式 id */
export type DateObserveStyleId = 'hologram' | 'ink' | 'neon' | 'crystal' | 'terminal';

/**
 * 觀測協議單個維度的自定義：顯示標籤 + 生成提示 + 是否啟用。任一項留空即回落默認。
 * 注意：自定義 label 只影響 HUD 展示——注入提示詞時字段名始終用固定中文 key
 * （時間/地點/狀態/細節），保證解析穩定，用戶改名不會讓 extractObservation 失配。
 */
export interface DateObserveFieldConfig {
    /** HUD 上顯示的標籤（僅展示用，不參與解析） */
    label?: string;
    /** 注入提示詞：這個維度具體要生成什麼內容 */
    hint?: string;
    /** 是否啟用該維度（默認 true）。關掉則不注入提示、HUD 也不渲染該行。 */
    enabled?: boolean;
}

/** 觀測協議 OBSERVE 的 per-character 配置 */
export interface DateObserveConfig {
    enabled?: boolean;
    /** HUD 視覺樣式，默認 hologram */
    style?: DateObserveStyleId;
    /** 四個維度的標籤 / 提示自定義；不填回落默認值 */
    fields?: Partial<Record<keyof DateObservation, DateObserveFieldConfig>>;
    /** 用戶追加的自定義維度（在四個默認維度之外） */
    custom?: DateObserveCustomField[];
}

export interface DateState {
    timestamp: number;
    peekStatus: string;
}

// ─── 見面 · 劇情劇場 ────────────────────────────────────────────────

/** 獨立劇場達到水位後，舊正文的歸檔去向。切換策略只影響之後的新歸檔。 */
export type StoryTheaterArchiveStrategy = 'summary' | 'vector';

export interface StoryTheaterArchive {
    id: string;
    strategy: StoryTheaterArchiveStrategy;
    fromMessageId: number;
    toMessageId: number;
    messageCount: number;
    /** summary 策略的事件盒正文；vector 策略留空，由獨立 charId 分區召回。 */
    summary?: string;
    createdAt: number;
}

/** 劇場裡用戶所扮演的身份；已有角色按 characterId 動態讀取，自定義身份來自面具箱。 */
export type StoryTheaterMaskSelection =
    /** 舊資料：全域當前那張身份卡。新的一律點名寫 persona */
    | { type: 'user' }
    /** 某張身份卡（真實身份是 REAL_IDENTITY_PERSONA_ID） */
    | { type: 'persona'; key: string }
    /** 你演某個角色 */
    | { type: 'character'; id: string }
    /** 自訂面具 */
    | { type: 'custom'; id: string };

/** 獨立於用戶檔案與神經鏈接的可複用原創人物身份。 */
export interface StoryTheaterMask {
    id: string;
    name: string;
    avatar?: string;
    description: string;
    coreInstruction?: string;
    worldview?: string;
    createdAt: number;
    updatedAt: number;
}

/**
 * 一條可反覆進入的劇情。演員與世界書只保存 id/沙盒選擇，不反寫外部掛載配置。
 * 消息正文複用 messages 表，charId 使用 `story-theater:${id}` 獨立線程；僅顯式開啟時鏡像到角色記憶流。
 */
export interface StoryTheaterEntry {
    id: string;
    title: string;
    premise: string;
    /** 誰寫下本劇情第一段：用戶當前身份或模型故事正文。 */
    openingMode?: 'user' | 'assistant';
    /** 舊欄位：本劇情中用戶執筆的身份（只有一個）。有 presence 時它跟著是第一位，讀一律走 utils/storyPresence.ts。 */
    mask?: StoryTheaterMaskSelection;
    /**
     * 在場的你（plans/story-multi-persona.md）：可以好幾個；[] ＝ 旁觀（你只當作者）；
     * 沒有這個欄位 ＝ 舊劇情，讀 mask 當成一個。解析一律走 resolveStoryPresence。
     */
    presence?: StoryTheaterMaskSelection[];
    characterIds: string[];
    /** 現在不在場的演員（characterIds 裡的，plans/story-cast-flow.md）；沒有＝全員在場。讀一律走 utils/storyCast.ts 的 onStageIds */
    offstageIds?: string[];
    /** AI 能不能用 [[離席|名字]]／[[入場|名字]] 讓人離開或回來；沒設＝可以 */
    castAuto?: boolean;
    /** 離開又回來的人知道多少：told＝只知道別人告訴他的（預設）、gist＝大概知道 */
    returnKnowledge?: 'told' | 'gist';
    /** 故事裡的時間（plans/story-time.md，跟陪伴同一套）；沒有＝關閉。讀一律走 utils/storyTheaterTime.ts */
    time?: DateStoryTime;
    /** 從一場陪伴轉過來的（plans/companion-to-story.md）：第一幕接著那一刻、每輪前提多一段「從陪伴接過來」 */
    fromCompanion?: StoryFromCompanion;
    /**
     * 舊資料：客串的 NPC（NPCProfile.id）。NPC 搬成配角時會併進 characterIds（utils/npcMigration.ts 的
     * migrateTheater），之後就只剩還沒搬的；劇情不再讀它，配角直接當演員選。
     */
    npcIds?: string[];
    /** true=像【陪伴】一樣，把第三人稱正文分別寫入每個角色的正常記憶流。 */
    writesToCharacterMemory: boolean;
    /** 虛構劇場：演員自動寫「一起演過的戲」的演後筆記進私聊（沒設＝開；plans/story-play-memory.md） */
    playMemoryAuto?: boolean;
    /** 每位演員各自的劇情時間錨點（datetime-local 字符串），允許跨時區/跨世界線。 */
    characterMemoryDates: Record<string, string>;
    /** 虛構劇場的記憶輸入開關；真實陪伴固定為 true。 */
    carryCharacterMemory: boolean;
    /** 攜帶記憶時，每位演員附帶的最近原文條數，默認 100。 */
    characterContextLimits: Record<string, number>;
    /** 獨立劇場累計多少條未歸檔正文後觸發歸檔。 */
    archiveAfter: number;
    /** 歸檔時至少留在會話裡的最近樓層數；舊數據默認 5。 */
    archiveKeepRecent?: number;
    archiveStrategy: StoryTheaterArchiveStrategy;
    archives: StoryTheaterArchive[];
    /** 從演員掛載世界書去重得到；只影響本劇情，不改外部掛載。 */
    selectedWorldbookIds: string[];
    presetId?: string;
    /** 會話內快速預設只覆蓋本劇場，不修改預設庫。 */
    presetOverride?: StoryTheaterPresetDocument;
    /** 僅供拒絕 assistant prefill、要求最後一條消息必須為 user 的接口使用；默認關閉以保留原生預設效果。 */
    forceUserLastMessage?: boolean;
    /** 兼容不接受酒館高級採樣參數的接口；默認關閉，完整發送預設中的 top_p 與兩項 penalty。 */
    omitSamplingParams?: boolean;
    createdAt: number;
    updatedAt: number;
}

/** 劇情是從哪場陪伴轉過來的（plans/companion-to-story.md）；讀一律走 utils/companionToStory.ts 的 fromCompanionOf */
export interface StoryFromCompanion {
    /** 陪伴的那位角色 */
    charId: string;
    /** 陪伴裡的你（身份鍵） */
    personaKey: string;
    /** 那場見面故事；舊存檔沒有故事時沒有 */
    dateStoryId?: string;
    dateTitle: string;
    /** 眼前的場景：剛到的人也看得到的 */
    scene: string;
    /** 只有陪伴的兩個人知道的：剛到的人不知道 */
    privateNote: string;
    /** 怎麼加進來的（一句，可能是空的） */
    how: string;
    /** 附上的最後幾段見面原文（只給第一幕） */
    tail?: string;
    /** 加進來的人 */
    joinerIds: string[];
    /** 見面那頭分隔線掛在哪一則（metadata.dateToStory）；劇情刪掉時跟著拿掉 */
    markerMessageId?: number;
    at: number;
}

export interface StoryTheaterPresetPrompt {
    id: string;
    name: string;
    enabled: boolean;
    role: 'system' | 'user' | 'assistant';
    content: string;
    /** 自定義大區邊界，僅用於編輯器組織，不發送給模型。 */
    section?: { id: string; name: string; edge: 'start' | 'end' };
    /** marker 由發送器替換為角色/世界書/用戶/場景/歷史，不把佔位條目當普通正文。 */
    marker?: 'characters' | 'world_before' | 'user' | 'world_after' | 'scenario' | 'examples' | 'history';
}

export interface StoryTheaterPresetDocument {
    schema: 'sullyos.story-preset';
    version: 1;
    name: string;
    description?: string;
    generation: {
        temperature: number;
        topP: number;
        frequencyPenalty: number;
        presencePenalty: number;
        maxTokens: number;
    };
    prompts: StoryTheaterPresetPrompt[];
    assistantPrefill?: string;
}

/** 糯米機專屬劇情預設。導入器只接受 sullyos.story-preset，不兼容其它應用格式。 */
export interface StoryTheaterPreset {
    id: string;
    name: string;
    sourceFileName?: string;
    format: 'sullyos-story-preset';
    document: StoryTheaterPresetDocument;
    builtIn?: boolean;
    createdAt: number;
    updatedAt: number;
}


export interface SpecialMomentRecord {
    content: string;
    image?: string; // 活動留存的大圖，存 blobref 令牌（二進制在 blob_assets）
    timestamp: number;
    source?: 'generated' | 'migrated';
    /** Free-form per-event extra data (e.g. like520 captureface state, anchors, etc.) */
    customData?: Record<string, any>;
}

// --- QQ捏人工坊（神經鏈接） ---

/** 工坊槽位：room=小小窩房間立繪 / vr=彼方 chibi / like520=特別時光 520 大頭貼 */
export type ChibiStudioSlotId = 'room' | 'vr' | 'like520';

export interface ChibiStudioSlot {
    /** 捏人器導出的完整 state（選件+換色+翻轉…），再編輯時經 init.savedState 整套還原 */
    state?: any;
    /**
     * 透明 PNG dataURL 兜底展示圖。room/vr 的形象本體以各 App 自己的字段為準
     * （sprites.chibi / vrState.chibi.img）；like520 未通關時靠這裡展示 + 預填活動捏人器。
     */
    img?: string;
    updatedAt?: number;
}

/**
 * QQ捏人工坊：統一管理一隻角色在三處的 Q 版形象，可各捏各的、也可一鍵同步。
 * 圖片本體寫進各 App 自己的消費字段，這裡主要存「再編輯用的完整 state」。
 */
export interface ChibiStudioData {
    room?: ChibiStudioSlot;
    vr?: ChibiStudioSlot;
    like520?: ChibiStudioSlot;
}

// --- BANK / SHOP GAME TYPES (NEW) ---
export interface BankTransaction {
    id: string;
    amount: number;
    category: string; 
    note: string;
    timestamp: number;
    dateStr: string; // YYYY-MM-DD
    /** 生活紀錄的記帳：'income' 是收入；沒有＝支出（以前的全是支出） */
    kind?: 'income';
}

export interface SavingsGoal {
    id: string;
    name: string;
    targetAmount: number;
    currentAmount: number; 
    icon: string;
    isCompleted: boolean;
}

export interface ShopStaff {
    id: string;
    name: string;
    avatar: string; // Emoji or URL
    role: 'manager' | 'waiter' | 'chef';
    fatigue: number; // 0-100, >80 stops working
    maxFatigue: number;
    hireDate: number;
    personality?: string; // New: Custom personality
    x?: number; // New: Position X (0-100)
    y?: number; // New: Position Y (0-100)
    // Pet System
    ownerCharId?: string; // If set, this staff is a "pet" belonging to this character
    isPet?: boolean; // Flag to indicate this is a pet
    scale?: number; // Display scale (0.4-2)
}

export interface ShopRecipe {
    id: string;
    name: string;
    icon: string;
    cost: number; // AP cost to unlock
    appeal: number; // Contribution to shop appeal
    isUnlocked: boolean;
}

export interface BankConfig {
    dailyBudget: number;
    currencySymbol: string;
}

export interface BankGuestbookItem {
    id: string;
    authorName: string;
    avatar?: string;
    content: string;
    isChar: boolean;
    charId?: string;
    timestamp: number;
    systemMessageId?: number; // Linked system message ID for deletion
}

// --- DOLLHOUSE / ROOM DECORATION TYPES ---
export interface DollhouseSticker {
    id: string;
    url: string;       // image URL or emoji
    x: number;         // % position within the surface
    y: number;
    scale: number;
    rotation: number;
    zIndex: number;
    surface: 'floor' | 'leftWall' | 'rightWall';
}

export interface DollhouseRoom {
    id: string;
    name: string;
    floor: number;         // 0 = ground floor, 1 = second floor
    position: 'left' | 'right';
    isUnlocked: boolean;
    layoutId: string;      // references a RoomLayout template
    wallpaperLeft?: string;  // CSS gradient or image URL
    wallpaperRight?: string;
    floorStyle?: string;     // CSS gradient or image URL
    roomTextureUrl?: string; // optional full-room overlay image
    roomTextureScale?: number;
    stickers: DollhouseSticker[];
    staffIds: string[];      // staff assigned to this room
}

export interface RoomLayout {
    id: string;
    name: string;
    icon: string;
    description: string;
    apCost: number;
    floorWidthRatio: number;   // relative width (0-1)
    floorDepthRatio: number;   // relative depth (0-1)
    hasCounter: boolean;
    hasWindow: boolean;
}

export interface DollhouseState {
    rooms: DollhouseRoom[];
    activeRoomId: string | null;   // currently zoomed-in room
    selectedLayoutId?: string;
}

export interface BankShopState {
    actionPoints: number;
    shopName: string;
    shopLevel: number;
    appeal: number; // Total Appeal
    background: string; // Custom BG
    staff: ShopStaff[];
    unlockedRecipes: string[]; // IDs
    activeVisitor?: {
        charId: string;
        message: string;
        timestamp: number;
        giftAp?: number; // Optional gift from visitor
        roomId?: string;
        x?: number;
        y?: number;
        scale?: number;
    };
    guestbook?: BankGuestbookItem[];
    dollhouse?: DollhouseState;
}

export interface BankFullState {
    config: BankConfig;
    shop: BankShopState;
    goals: SavingsGoal[];
    firedStaff?: ShopStaff[]; // Fired staff pool: can rehire or permanently delete
    todaySpent: number;
    lastLoginDate: string;
    dataVersion?: number; // Migration version tracker (undefined = v0/v1 legacy)
}
// ---------------------------------

// --- CHAR MUSIC PROFILE (網易雲風格 · 角色的音樂人格) ---

/** 角色本地歌單裡的輕量歌曲快照 — 字段與 MusicContext 的 Song 對齊（無運行時 url） */
export interface CharPlaylistSong {
    id: number;
    name: string;
    artists: string;
    album: string;
    albumPic: string;
    duration: number;
    fee: number;
    /**
     * 'user' = 這首是從 user 那裡"抄"過來的（user 在聽 → char 加進自己歌單）。
     * 'discovered' = char 自己探索 / 初始化時找到的。
     * 不寫默認按 'discovered' 處理（向後兼容已有數據）。
     * 用途：當 char 後續"在聽"這首時，prompt 會告訴 LLM "這是從 user 那兒收來的"，
     * 讓記憶/對話能自然帶上這層關係，而不是當成一首中立的歌。
     */
    source?: 'user' | 'discovered';
    /** 加入歌單時間，用來排序 / 顯示"最近收藏" */
    addedAt?: number;
}

export interface CharPlaylist {
    id: string;                 // 本地 id (不與網易雲 playlistId 衝突)
    title: string;
    description: string;        // 角色自己寫的歌單簡介
    coverStyle: string;         // 漸變色標識 or 第一首歌封面
    songs: CharPlaylistSong[];
    mood?: SongMood;
    createdAt: number;
    updatedAt: number;
}

export interface CharPlayRecord {
    song: CharPlaylistSong;
    at: number;                 // 播放時間戳（真實時間）
    context?: string;           // 該時刻的心境備註，如 "失眠的時候"
}

export interface CharMusicReview {
    id: string;
    targetType: 'song' | 'user_playlist' | 'user_record';
    targetId: string;           // songId or playlistId as string
    targetTitle: string;        // 歌名 / 歌單名
    content: string;            // 評論正文
    createdAt: number;
}

/** 運行時"此刻在聽" — 根據 Schedule 決定，不必持久化（可以隨時 recompute） */
export interface CharCurrentListening {
    songId: number;
    songName: string;
    artists: string;
    albumPic: string;
    /** 心境 / 選曲理由（來自 slot.innerThought 或 description） */
    vibe?: string;
    startedAt: number;
}

export interface CharMusicProfile {
    /** 音樂品味簡介（LLM 初始化生成） */
    bio: string;
    /** 曲風標籤（可隨聽歌演化） */
    genreTags: string[];
    /** 偏愛的藝人 */
    signatureArtists: { name: string; artistId?: number }[];
    /** 本地歌單列表 */
    playlists: CharPlaylist[];
    /** 仿 likelist */
    likedSongIds: number[];
    /** 最近在聽（仿 user/record） */
    recentPlays: CharPlayRecord[];
    /** 私人 FM 關鍵詞種子（留給未來做 char FM） */
    fmSeed?: string;
    /** 角色對歌/user 歌單的點評 */
    reviews?: CharMusicReview[];
    /** 此刻在聽（Schedule 運行時填充，UI 展示用） */
    currentListening?: CharCurrentListening;
    /** 是否允許 char 讀取 user 的網易雲數據（默認 true） */
    canReadUserMusic?: boolean;
    /** 初始化時間 */
    initializedAt?: number;
    updatedAt: number;
}

export type CompanionTouchZone = 'head' | 'face' | 'hand' | 'body' | 'other';

export interface AvatarTouchRegion {
  id: string;
  zone: CompanionTouchZone;
  /** Regions are normalized against this Live2D model's rendered bounds, not the screen. */
  shape: 'ellipse';
  /** Ellipse center and size, all in model-local 0..1 coordinates. */
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface CompanionPerformancePrecision {
  /** Temporarily suspend ambient turns/glances and keep the authored pose authoritative. */
  lockAutonomy?: boolean;
  /** Keep head targets absolute after gesture/emotion overlays. */
  lockHead?: boolean;
  /** Normalized pose targets (-1..1). */
  headX?: number;
  headY?: number;
  headZ?: number;
  eyeX?: number;
  eyeY?: number;
  bodyX?: number;
  bodyY?: number;
  bodyZ?: number;
  /** Small intentional pass beyond the pose before settling, 0..0.2. */
  overshoot?: number;
  /** Time used to enter, pass and settle into the pose. */
  settleMs?: number;
}

export interface CompanionTouchReaction {
  id: string;
  /** Displayed source line. Newly generated companion packs keep this in Simplified Chinese. */
  text: string;
  /** Spoken translation kept separate from the displayed source line. */
  translation?: string;
  /** Persisted local audio generated together with this reaction. */
  voiceAssetId?: string;
  voiceMimeType?: string;
  voiceText?: string;
  voiceLanguage?: string;
  performance: {
    emotion: 'neutral' | 'happy' | 'sad' | 'angry' | 'fearful' | 'disgusted' | 'surprised' | 'calm' | 'relaxed';
    gesture: 'idle' | 'talk' | 'nod' | 'shake' | 'tilt' | 'explain' | 'wave' | 'shy' | 'lean-in' | 'lean-back';
    camera: 'close' | 'medium' | 'wide' | 'push-in' | 'pull-out';
    gaze: 'viewer' | 'left' | 'right' | 'down';
    intensity: number;
    faces?: Array<'wink' | 'grin' | 'pout' | 'blush' | 'eyes-closed' | 'smile-eyes' | 'brow-up' | 'brow-sad' | 'brow-angry'>;
    modelAction?: string;
    modelActions?: string[];
    precision?: CompanionPerformancePrecision;
  };
}

export interface CompanionStartupSettings {
  enabled: boolean;
  /** User-authored or character-generated line; never supplied by a desktop theme. */
  line: string;
  /** User-authored spoken translation. Empty means speak the source line. */
  translation?: string;
  /** Empty means the source/default language; otherwise a TTS language_boost code. */
  voiceLanguage?: string;
  performance: CompanionTouchReaction['performance'];
  /** Optional LLM-directed beats, scheduled against the actual saved voice duration. */
  performanceCues?: Array<{
    at: number;
    direction: CompanionTouchReaction['performance'];
    endDirection?: CompanionTouchReaction['performance'];
    holdMs?: number;
  }>;
  /** Source + spoken translation signature used to reject stale cue packs. */
  performanceCueText?: string;
  performanceGeneratedAt?: number;
  voiceAssetId?: string;
  voiceMimeType?: string;
  voiceText?: string;
  voiceGeneratedLanguage?: string;
  voiceGeneratedAt?: number;
  generatedAt?: number;
  updatedAt?: number;
}

export interface CompanionStartupPreset {
  id: string;
  name: string;
  startup: CompanionStartupSettings;
  createdAt: number;
  updatedAt: number;
}

export interface CompanionTouchPreset {
  id: string;
  name: string;
  enabledZones: CompanionTouchZone[];
  reactions: Partial<Record<CompanionTouchZone, CompanionTouchReaction[]>>;
  voiceLanguage?: string;
  voiceEnabled?: boolean;
  voiceGeneratedCount?: number;
  generatedAt?: number;
  createdAt: number;
  updatedAt: number;
}

export interface CompanionTouchSettings {
  enabledZones: CompanionTouchZone[];
  reactions: Partial<Record<CompanionTouchZone, CompanionTouchReaction[]>>;
  /** Language used for touch-reaction translations and their persisted voice pack. */
  voiceLanguage?: string;
  startup?: CompanionStartupSettings;
  /** When true, reactions with voiceAssetId play their local pre-generated audio. */
  voiceEnabled?: boolean;
  voiceGeneratedCount?: number;
  generatedAt?: number;
  /** 多套開機演出獨立保存；startup 仍是當前實際啟用的兼容字段。 */
  startupPresets?: CompanionStartupPreset[];
  activeStartupPresetId?: string;
  /** 多套觸摸反饋獨立保存；頂層 reactions 等字段仍是當前實際啟用包。 */
  touchPresets?: CompanionTouchPreset[];
  activeTouchPresetId?: string;
}

export type MemoryPalaceWaterlinePreset = 'online' | 'balanced' | 'offline' | 'custom';

export interface MemoryPalaceWaterlineConfig {
  preset: MemoryPalaceWaterlinePreset;
  /** 自定義模式保留在熱區內的消息數量。 */
  hotZoneSize?: number;
  /** 自定義模式觸發下一輪整理前允許積累的緩衝消息數量。 */
  bufferThreshold?: number;
}

/**
 * 用戶自定義「心聲 / 好感度」條目的共同形狀。
 * content 給心聲（文本）用，value 給好感度（0-100 數值）用，同一條目只填其中一個。
 */
export interface CharacterCustomMeter {
  id: string;
  /** 用戶自己起的標題，如「今日心事」「對我的信任」 */
  title: string;
  /** 用戶填的生成提示詞，生成/重新生成時拼進 prompt */
  prompt: string;
  /** 新增時隨機分配的粉嫩色調（hex），用於卡片著色 */
  color: string;
  /** 最近一次生成/編輯的時間戳 */
  updatedAt?: number;
  /** 心聲正文（kind='text' 時使用） */
  content?: string;
  /** 數值旁的一句第一人稱狀態說明（kind='number' 好感度專屬），跟數值同一次生成更新 */
  statusNote?: string;
  /** 好感度數值（kind='number' 時使用）；範圍看 range：0～100 或 -100～100 */
  value?: number;
  /**
   * 好感度的範圍（2026-10-11）：'bipolar' = -100～100（0 是中立，負數是反感）；
   * 不設 = 舊的 0～100。新增的條目預設雙向；舊條目在編輯裡切換時分數會換算（utils/customMeterContext.ts）。
   */
  range?: 'bipolar';
  /**
   * 自動更新節奏；不設置＝保持純手動（現狀默認），只能自己點「重新生成」。
   * - {mode:'hours', interval: N} 每隔 N 小時自動重新生成一次（"一天一更"＝N=24）
   * - {mode:'turns', interval: N} 每隔 N 輪對話（用戶每觸發一次回覆算一輪，本機聊天和即時對話都算）自動重新生成一次
   */
  autoUpdate?: { mode: 'hours' | 'turns'; interval: number };
  /** mode='turns' 時：距上次自動觸發已經過去幾輪角色回覆；達到 autoUpdate.interval 時觸發並清零。 */
  turnsSinceAutoUpdate?: number;
  /**
   * 帶進聊天：勾了就放進私聊易變段，角色自己知道（utils/customMeterContext.ts）。
   * 好感度只帶 statusNote 那句，不帶數字。不設＝只給用戶看。
   */
  shareWithChar?: boolean;
}

/**
 * 見面的一場「線下故事」（date_stories 表，見 utils/dateStory.ts）。每個角色同時只有一場進行中，
 * 記在 CharacterProfile.activeDateStoryId。屬於這場的見面訊息在 metadata.dateStoryId 記著它的 id
 * （舊存檔轉過來的那場，轉的時候補標）。
 */
export interface DateStory {
  id: string;
  charId: string;
  /** 關係線：哪條線上的故事；沒有＝主線（utils/chatLine.ts） */
  personaKey?: string;
  status: 'ongoing' | 'completed';
  /** 用戶取的名字；沒取就顯示開始日期 */
  title?: string;
  /** 這場故事的劇情大綱 */
  scenario?: string;
  /** 直接見面開的（utils/dateEntry.ts）：沒有開場，第一則訊息就是起點；沒開口就離開會收回去 */
  openingMode?: 'direct';
  /** 舊存檔轉過來的：從這則開場起（只是記錄，歸屬看訊息上的 dateStoryId） */
  legacyFromMessageId?: number;
  createdAt: number;
  updatedAt: number;
  completedAt?: number;
  /** 這場的對話總結紀錄（舊 → 新），也是前情提要的來源 */
  summaries?: DateStorySummary[];
  /** 自動總結做到哪一則訊息（含）；之後的才算新的 */
  summarizedThroughId?: number;
  /** 完結時寫的整場總結 */
  finalSummary?: { text: string; createdAt: number; palaceAt?: number; palaceMemoryId?: string; palaceDup?: DatePalaceDup; palaceQueuedAt?: number; palaceGuests?: Record<string, DatePalaceGuestState> };
  /** 這場故事的時間（utils/dateStoryTime.ts）；沒設就是真實＋流動 */
  time?: DateStoryTime;
  /** 「線下情緒獨立」時這場故事自己的情緒（utils/dateEmotion.ts）；沒有就從私聊那份接 */
  emotion?: { activeBuffs: CharacterBuff[]; buffInjection: string; buffInjectionAt?: number; buffInjectionFrom?: { keys: string[]; sig: string } };
  /** 原文照場景整理進記憶宮殿到哪一則（含）、什麼時候（utils/dateStoryPalace.ts，plans/memory-palace-detail.md 3.3） */
  palaceExtractedThroughId?: number;
  palaceExtractedAt?: number;
  /**
   * 好幾個人的見面：照場景整理替每一位寫到哪一則（角色 id → 訊息 id，含；utils/meetingPalace.ts）。
   * 整理時還沒開記憶宮殿的人沒有，之後開了可以補寫那一段（plans/meeting-merge.md 6.6）；舊故事沒有，照宮殿裡有沒有這場的記憶推
   */
  palaceExtractedBy?: Record<string, number>;
  /** 上次自動整理失敗的時間（隔一小時再試） */
  palaceTriedAt?: number;
  /** 合併過的故事：每一段原本是哪一場、從哪一則開始（閱讀時畫成篇章；utils/dateStoryList.ts） */
  chapters?: DateStoryChapter[];
  /**
   * 這場的角色（plans/meeting-merge.md，純邏輯 utils/meetingCast.ts）：第一位一定是 charId（主角，這場掛在 TA 的線上），
   * 之後是被找來一起的角色（含配角）。沒有＝只有主角，跟以前一樣的一對一。加入過就留在名單上，走了是記在 offstageIds。
   */
  cast?: string[];
  /** 現在不在場的（cast 裡的）；沒有＝全員在場。至少留一位在場 */
  offstageIds?: string[];
  /** AI 能不能寫 [[離席|名字]]／[[入場|名字]]／[[加入|名字]]；沒設＝可以 */
  castAuto?: boolean;
  /** 離開又回來的人知道多少：told 只知道別人告訴他的（沒設＝這個）、gist 大概知道 */
  returnKnowledge?: 'told' | 'gist';
  /** 「線下情緒獨立」時主角以外每位角色自己的情緒（角色 id → 跟 emotion 同形）；主角照舊用 emotion */
  emotions?: Record<string, { activeBuffs: CharacterBuff[]; buffInjection: string; buffInjectionAt?: number; buffInjectionFrom?: { keys: string[]; sig: string } }>;
  /** 好幾個人的見面：每位角色的檔案裡帶幾則自己最近的私下往來（這場以外）；沒設＝照那個角色自己的上下文範圍 */
  actorRecentLimit?: number;
  /**
   * 大家在哪（2026-12-29 Liora：八個角色在不同國家開線上會議，時間以誰為準；純邏輯 utils/meetingPlace.ts）：
   * 沒有＝同一個地方、時間照主角那邊（跟以前一字不差）。只有照好幾個人寫法的那場（isGroupMeeting）才看。
   */
  place?: MeetingPlace;
  /**
   * 你剛改了名單、還沒寫到的（加人頁、點頭像請走／請回來、加入小卡按了「讓 TA 加入」）：下一輪那段交代誰來了、
   * 誰走了，寫完就清掉、記在那則回覆的 metadata.dateArrival（重新生成照它）。純邏輯 utils/meetingCast.ts。
   */
  arrival?: MeetingArrival;
  /**
   * 在場的你（plans/meeting-merge.md 7.1，口徑跟劇情同一套 utils/storyPresence.ts）：沒有＝這條線的那張卡一位（跟以前一樣）；
   * []＝旁觀（你只當作者）。設過就算：之後照「好幾個你」的寫法。不是演的那場只能選身份卡。讀一律走 utils/meetingPresence.ts。
   */
  presence?: StoryTheaterMaskSelection[];
  /** 這場是演的（plans/meeting-merge.md 7.3）：開場前決定、開始後不能改；正本放演戲線程 meet-play:<id>、不寫副本、不評估、不進記憶 */
  fiction?: true;
  /** 演的那場：演員帶不帶自己的記憶（沒設＝不帶，只帶名字、人設、世界觀） */
  carryMemory?: boolean;
  /** 演的那場：演員自動寫「一起演過的戲」的演後筆記（沒設＝開） */
  playMemoryAuto?: boolean;
  /** 從劇情搬過來的（plans/meeting-merge.md 第 8 節）：原本那齣劇情的 id（StoryTheaterEntry.id）；搬家照它認、不重搬 */
  fromTheaterId?: string;
  /** 舊劇情有封存成向量的舊正文：這場召回時也從 `story-theater:<fromTheaterId>` 那個分區找 */
  theaterVector?: true;
  /**
   * 這一場用哪組模型（2026-12-29 Liora：入口的「場景與微調」、見面設定就能選，不用等開場寫完才換）。
   * 只管這一場：沒有＝跟私聊的對話模型（char.chatApi，沒設就是主 API），下一場又從對話模型開始。
   * 存的是哪一組（主 API／API 預設的 id）和模型名，不存 Key。讀一律走 utils/dateStoryApi.ts。
   */
  api?: DateApiChoice;
}

/** 這場見面用的模型（DateStory.api／CharacterProfile.dateNextApi；utils/dateStoryApi.ts） */
export interface DateApiChoice {
  /** chat＝私聊的對話模型那組（換了模型名才會存）；main＝系統設置的主 API；preset＝API 預設裡的一組 */
  source: 'chat' | 'main' | 'preset';
  /** source 是 preset 時是哪一組（ApiPreset.id） */
  presetId?: string;
  /** 換成同一家的別的模型；沒填＝那組自己的模型 */
  model?: string;
}

/** 你剛改的名單、還沒寫到的（DateStory.arrival／訊息的 metadata.dateArrival） */
export interface MeetingArrival {
  /** 剛到的（可以沒有：只有人走） */
  ids: string[];
  /** 其中本來在名單上、先離開又回來的（不是第一次來） */
  back?: string[];
  /** 你請走的 */
  left?: string[];
  /** 怎麼來的（一句，可以沒有） */
  how?: string;
  /** 上一段已經寫到 TA 出現了（加入小卡按「讓 TA 加入」）：這一段不用再交代怎麼來，直接一起 */
  shown?: boolean;
  at: number;
}

/** 合併故事後的一章：原本那場的名字、從哪一則開始 */
export interface DateStoryChapter {
  title: string;
  fromMessageId: number;
}

/** 見面線下故事的時間設定：真實／自定義 × 流動／靜止 */
export interface DateStoryTime {
  /** real 真實／custom 自定義／off 關閉（提示詞不帶時間、記錄不標時間戳：純架空；取代舊的 dateTimeAwarenessEnabled） */
  source: 'real' | 'custom' | 'off';
  flow: 'flowing' | 'frozen';
  /**
   * 這條聊天自己設的（2026-12-30，世界的自定義時間 utils/worldTime.ts）：世界設了「現在是」時，
   * 私聊沒設、或設成「真實＋流動」都算跟著世界；這條聊天要自己照現實走就帶 own。別的地方的時間設定不看
   */
  own?: boolean;
  /** 自定義的起點：角色那邊的牆上時間 'YYYY-MM-DDTHH:mm' */
  customStart?: string;
  /** 從現實的哪一刻起算（流動用它算經過多久；真實＋靜止就定格在這一刻） */
  anchorAt?: number;
  /**
   * 時間跳轉（plans/time-jump.md）：從現實的 at 那一刻起，故事裡變成 to。之前的記錄照原本的時間，
   * 之後的照跳過去的時間往下算。算法只在 utils/timeJump.ts。
   */
  jumps?: StoryTimeJump[];
}

/**
 * 好幾個人的見面大家在哪（utils/meetingPlace.ts）：
 * - together：同一個地方。tz＝那個地方的時區（設了才有；沒設照主角那邊）
 * - apart：各在各的地方（線上：視訊、通話、線上會議）。時間是同一刻，每個人照自己那邊的當地時間
 */
export interface MeetingPlace {
  mode: 'together' | 'apart';
  /** 同一個地方時那個地方的時區（IANA id）；各在各的不看 */
  tz?: string;
}

/** 一次時間跳轉（utils/timeJump.ts） */
export interface StoryTimeJump {
  id: string;
  /** 現實的哪一刻跳的 */
  at: number;
  /** 跳到故事裡的哪一刻（絕對時間戳，照角色時區格式化） */
  to: number;
  /** 跳之前故事裡是幾點（顯示用） */
  from: number;
  /** 跳的時候是不是靜止的（之後改流動或靜止，這一段照跳的時候算） */
  frozen: boolean;
  /** user：你按的；ai：AI 在那段寫了 [[時間|…]] */
  by: 'user' | 'ai';
  /** AI 跳的那段訊息（見面、劇情）；重新生成或刪掉那段時跟著撤回 */
  messageId?: number;
  /** 在哪一場見面跳的（存在私聊時鐘上時用來認） */
  storyId?: string;
  /** 在哪一齣劇情跳的 */
  theaterId?: string;
  /**
   * 私聊跟著見面跳的那一筆（2026-12-23 Liora：見面跟私聊是同一個故事，見面往前走私聊就該跟著）：
   * 見面自己設了時間時，私聊是故事時間線（自定義或靜止）就在私聊時鐘上記一筆，指回見面那筆的 id；撤回見面那筆一起撤
   */
  mirrorOf?: string;
  /** 見面結束（完結、存檔離開、快速離開）時私聊接上見面那一刻 */
  catchUp?: boolean;
  /**
   * 在時間設定那幾格改的（2026-12-27，utils/timeModeEdit.ts）：設定頁的改動也記成一段，之前的訊息才照原本的時間。
   * setting＝在時間設定裡改的（改「現在是」、切流動／靜止、切到自定義）；real＝切回真實（從那刻起照現實）。
   * 沒有＝時間跳轉（你按的、AI 寫的、見面跟著跳的）。
   */
  kind?: 'setting' | 'real';
  /**
   * 以前的也照這段往前推（2027-01-01，Liora：聊了一陣子才設自訂時間，之前聊的還照現實那天記）：
   * 只會在第一段（不是切回現實的）上；比它早的訊息不照原本的時鐘，照這段往前推（流動的越早聊的越早、靜止的都算在 to）。
   * 開關與判斷在 utils/timeModeEdit.ts（`backfillOption`／`setBackfill`），分段在 utils/timeJump.ts 的 segmentedMap
   */
  backfill?: boolean;
}

/** 線下故事的一段總結（utils/dateSummary.ts） */
export interface DateStorySummary {
  id: string;
  text: string;
  /** 涵蓋的訊息範圍（訊息 id，含頭尾） */
  fromMessageId: number;
  toMessageId: number;
  messageCount: number;
  createdAt: number;
  /** auto：自動；all：立即總結；range：選範圍 */
  kind: 'auto' | 'all' | 'range';
  /** 送進記憶宮殿的時間（存進去了，或用戶看過「很像的那條」說算它已經在宮殿裡） */
  palaceAt?: number;
  /** 存進去的那條記憶（2026-12-21 以後才記；以前送的沒有，畫面照內容去宮殿裡找） */
  palaceMemoryId?: string;
  /** 送的時候被當成「宮殿裡已經有很像的」、沒存：跟哪一條（給用戶看，讓他決定還是存進去） */
  palaceDup?: DatePalaceDup;
  /** 送的時候記憶宮殿正忙／沒送成，排進待存記憶、背景會自動再送（plans/memory-palace-detail.md 5.6）：排隊的時間 */
  palaceQueuedAt?: number;
  /** 好幾個人的見面：這段也送給了全程在場的其他角色（角色 id → 送的結果；plans/meeting-merge.md 6.6）。主角照舊記在上面那幾格 */
  palaceGuests?: Record<string, DatePalaceGuestState>;
}

/** 一段總結送給主角以外的一位（多人見面，utils/meetingSummaryPalace.ts）：跟主角那幾格同一個意思 */
export interface DatePalaceGuestState {
  /** 存進去了（或用戶看過很像的那條、說算它在） */
  at?: number;
  memoryId?: string;
  dup?: DatePalaceDup;
  queuedAt?: number;
}

/**
 * 總結送進記憶宮殿時撞上的那條（plans/memory-palace-detail.md 5.5）：
 * identical＝一模一樣的已經在了；judged＝存前檢查的模型判斷已經記過；similar＝向量相似度 > 0.90（總結現在不走這道，留給型別）
 */
export interface DatePalaceDup {
  memoryId?: string;
  why: 'identical' | 'similar' | 'judged';
  at: number;
}

/** 見面的對話總結設定（跟著角色走） */
export interface DateSummaryConfig {
  /** 自動總結，預設開 */
  auto?: boolean;
  /** 按角色回覆輪數，或每天固定時間 */
  trigger?: 'rounds' | 'daily';
  /** 幾輪總結一次，預設 10 */
  rounds?: number;
  /** 每天幾點（HH:MM，用戶設備的時間） */
  dailyTime?: string;
  /** 總結要求；沒填用內建的 */
  prompt?: string;
  /**
   * 送不送進記憶宮殿（plans/memory-palace-detail.md 3.3）：off 不送（預設）／final 完結時另外送一份故事總覽。
   * 見面原文本來就會照場景整理進宮殿，總結只是故事頁的前情提要。
   * 舊值：each（每次都送）讀成 final、設定頁說明一次；manual 讀成 off。解析走 utils/dateSummary.ts 的 resolveDateSummaryConfig
   */
  palaceMode?: 'off' | 'final' | 'each' | 'manual';
}

/** 另存的總結要求（date_summary_presets 表），所有角色共用 */
export interface DateSummaryPreset {
  id: string;
  name: string;
  prompt: string;
  createdAt: number;
}

export interface DateLineColors {
  dialogue?: string;
  narration?: string;
}

export interface DateAppearance {
  /** 底圖上的遮罩濃度 0–100；沒設就是原本的樣子（底圖淡淡地糊在後面） */
  backgroundDim?: number;
  /** 底圖要不要糊掉，預設要 */
  backgroundBlur?: boolean;
  /** 角色正文字級（px），用戶輸入小兩級 */
  fontSize?: number;
  /** 字色，深淺兩套各記各的 */
  colors?: { light?: DateLineColors; dark?: DateLineColors };
  /** 淺色模式下裝飾卡片墊深色底（照 ST 深色主題做的裝飾在淺底上字會變淡） */
  decorationDarkCard?: boolean;
  /** 自訂 CSS，套用前自動限定在 .date-root 裡 */
  customCss?: string;
  /** 右側的跳轉鈕（最頂端／上一則／下一則／最底部）：沒設＝捲動時出現（utils/dateScrollNav.ts） */
  scrollNav?: DateScrollNavMode;
}

/** 見面右側跳轉鈕怎麼出現：捲動時出現（停下來一會兒收起）／一直顯示／不要 */
export type DateScrollNavMode = 'auto' | 'always' | 'off';

/** 一段開場白：chat＝私聊用、date＝見面用（utils/greetings.ts） */
export interface CharacterGreeting { id: string; text: string; chat?: boolean; date?: boolean }

/** 見面的台詞翻譯：跟著聊天語言（沒填）／只說不翻／交給預設 */
export type DateTranslationMode = 'follow' | 'off' | 'preset';

export interface CharacterProfile {
  id: string;
  name: string;
  avatar: string;
  /** 神經鏈接卡面圖（直式，可選；沒有就用頭像）。blob 令牌或網址，跟頭像同一種存法 */
  cardImage?: string;
  /** 卡面圖的取景（utils/bond/photoFrame.ts） */
  cardImageFrame?: { x: number; y: number; zoom: number };
  /** 沒有卡面圖、拿頭像當卡面時的取景 */
  avatarCardFrame?: { x: number; y: number; zoom: number };
  /**
   * 主角或配角（關係線第 6 批，plans/persona-line-batch6.md）；沒有就是主角。
   * 配角跟主角同一套資料和能力，差別只在神經鏈接有自己的分頁、可以下戲、主動消息預設關。
   */
  castRole?: 'lead' | 'supporting';
  /** 在自己世界（groupId）裡屬於哪個分組（WorldSection.id）；換世界或分組被刪就當沒分組 */
  worldSectionId?: string;
  /** 下戲的時間：有值 ＝ 下戲中，主動的東西都停（見 utils/castRole.ts 的 isOnStage），記憶和紀錄都留著 */
  benchedAt?: number;
  /** 跟別人的關係（從 NPC 的關係清單搬來；主角配角都能用）。targetId 是角色 id，或 'user' */
  relationships?: NPCRelationship[];
  /**
   * 這是誰的小號（關係線第 7 批，plans/persona-line-batch7.md）：本人的角色 id。有值就是小號：
   * 人設、記憶照本人的（utils/charAlt.ts），只有對外的名字、頭像、簡介是小號自己的；神經鏈接不單獨列。
   */
  altOf?: string;
  /** 開這個小號的理由（給本人和提示詞看） */
  altPurpose?: string;
  /** 小號是誰開的：你幫它開的（user）或它自己開的（char）；它自己開的才算進上限 */
  altCreatedBy?: 'user' | 'char';
  /** 本人身上：它自己最多開幾個小號（0＝不讓它自己開）；沒有就是 3 */
  altSelfLimit?: number;
  /** 本人身上：最近一次在每日總結之後想過要不要開小號、要不要用小號（再）加你（plans/new-friends.md 第 2 批，utils/altDecide.ts）；只留最新一筆 */
  altThought?: AltThought;
  /**
   * 不是小號的角色來加你（plans/new-friends.md 第 3 批）：鍵是它想加的那張身份卡。
   * 世界裡還不認識那張卡的人（seen），或 AI 新生的路人（new）。純邏輯在 utils/strangerFriend.ts。
   */
  incomingFriendRequests?: Record<string, IncomingFriendRequest>;
  /**
   * 新生的路人還不認識你任何一張卡（通過它的申請、或你自己去加它之後拿掉）。
   * 有這格時讀取不補 primaryPersonaKey（utils/chatLine.ts 的 withLineFields），朋友圈也不算你的朋友。
   */
  knowsNobody?: boolean;
  /** 小號：你通過了它的好友申請（朋友圈才算朋友、私聊才出現；第 7 批 7c）。本人不用這個，預設就是朋友 */
  altUserFriend?: boolean;
  /** 小號：加你好友的申請（第 7 批 7c，utils/altFriend.ts）。到了 at 才出現在訊息列表「新的朋友」 */
  altFriendRequest?: AltFriendRequest;
  /**
   * 聊天設定「允許 TA 私下找別人」（plans/side-messages.md）：TA 跟你的私聊裡教不教 PRIVATE／DM、聊完想不想找人。
   * **沒設＝關**（2026-12-15 起，以前沒設＝開）：開＝false、關＝true，讀寫一律 utils/sideRate.ts 的 sideSwitchOn／sideSwitchValue。
   * 群聊、角色私聊各有自己的開關
   */
  sideMessagesOff?: boolean;
  /** 「允許 TA 私下找別人」多常：百分比 10～100（沒設＝100），每一段聊天擲一次（utils/sideRate.ts、sideThink.ts 的 sideSegmentHit） */
  sideMessagesRate?: number;
  /** 角色私聊每一對自己的設定，存在 id 排前面那位身上、鍵是另一位的 id（utils/pairSettings.ts） */
  pairLineSettings?: Record<string, import('./utils/pairSettings').PairLineSettings>;
  /** 小號被認出來了（第 7 批 7d，utils/altReveal.ts）：你猜中它認了（admitted），或它自己說出來（told） */
  altRevealed?: { at: number; how: 'admitted' | 'told' };
  /** 你懷疑過這個小號就是本人、它沒認 */
  altDenied?: { times: number; lastAt: number };
  /**
   * 視頻通話使用的本地 VRM / Live2D 形象。模型二進制包保存在 IndexedDB
   * blob_assets，角色資料只保存輕量索引，避免把數 MB 的模型塞進
   * localStorage / React state。
   */
  videoAvatar?: {
      version: 1;
      format: 'vrm';
      assetId: string;
      fileName: string;
      byteLength: number;
      importedAt: number;
      /** 用戶在舞台上拖拽/捏合校準的構圖；偏移量是相對畫布寬高的比例。 */
      framing?: {
          scale: number;
          offsetX: number;
          offsetY: number;
      };
      /** 用戶手動錨定的臉部特寫構圖；close/push-in 鏡頭直接落到這裡，不再按身高比例猜臉的位置。 */
      faceFraming?: {
          scale: number;
          offsetX: number;
          offsetY: number;
      };
      /** 觸感陪伴桌面（companion 皮膚）的全屏構圖；與通話窗口的 framing 獨立保存。 */
      companionFraming?: {
          scale: number;
          offsetX: number;
          offsetY: number;
      };
      /** 陪伴桌面角色可視窗口裁剪；數值為相對舞台寬高的內縮比例。 */
      companionCrop?: {
          top: number;
          right: number;
          bottom: number;
          left: number;
      };
  } | {
      version: 1;
      format: 'live2d';
      assetId: string;
      fileName: string;
      /** 隨 SullyOS 發佈的靜態模型；不依賴 IndexedDB，也不需要進入模型備份。 */
      builtIn?: true;
      /** 相對當前應用根目錄的 model3.json；僅 builtIn 模型使用。 */
      builtinModelUrl?: string;
      /** balanced = 2K 默認紋理，hd = 4K 可選紋理。 */
      builtinQuality?: 'balanced' | 'hd';
      /** 導入模型的運行紋理檔位；默認 balanced(2K)，源模型最多保留到 4K 以便切換。 */
      textureQuality?: 'balanced' | 'hd';
      /** 內置 Sully 的一次性默認構圖遷移版本。 */
      builtinFramingVersion?: 1 | 2;
      /** ZIP 包內 model3.json 的完整相對路徑。 */
      modelPath: string;
      byteLength: number;
      fileCount: number;
      importedAt: number;
      /** 源包格式：舊模型使用 STORE，新導入 ZIP 保留原包並按文件流式讀取。 */
      runtimePackageEncoding?: 'store-v1' | 'zip-v1';
      /** 自動動作權限策略版本；2 = 安全動作默認加入 AI 動作庫。 */
      actionPolicyVersion?: 2;
      /** 用戶校準後的 Live2D 舞台構圖；偏移量是相對畫布寬高的比例。 */
      framing?: {
          scale: number;
          offsetX: number;
          offsetY: number;
      };
      /** 用戶手動錨定的臉部特寫構圖；close/push-in 鏡頭直接落到這裡，不再按啟發式猜臉的位置。 */
      faceFraming?: {
          scale: number;
          offsetX: number;
          offsetY: number;
      };
      /** 觸感陪伴桌面（companion 皮膚）的全屏構圖；與通話窗口的 framing 獨立保存。 */
      companionFraming?: {
          scale: number;
          offsetX: number;
          offsetY: number;
      };
      /** 陪伴桌面角色可視窗口裁剪；數值為相對舞台寬高的內縮比例。 */
      companionCrop?: {
          top: number;
          right: number;
          bottom: number;
          left: number;
      };
      /** 用戶為這個 Live2D 模型單獨圈選的觸摸區域；未命中時仍回退模型自己的 HitArea。 */
      touchRegions?: AvatarTouchRegion[];
      /** model3.json Groups 中聲明的口型參數；沒有聲明時使用標準參數。 */
      lipSyncParameterIds: string[];
      /** 每個模型自己的動作/表情權限。AI 只能調用 permission=ai 的項目。 */
      actions: Array<{
          id: string;
          /** params = 用戶自建的參數組合動作（VTube Studio 風格），不依賴模型文件。 */
          kind: 'motion' | 'expression' | 'params';
          name: string;
          file: string;
          group?: string;
          index?: number;
          expressionId?: string;
          /** kind=params 時要推到的參數目標值列表。 */
          params?: Array<{ id: string; value: number }>;
          /** motion3/exp3 文件實際寫入的參數；用於高質量模式判斷能否安全並行動作。 */
          parameterIds?: string[];
          /** exp3 參數目標；衣櫥會把這些值作為持久底層，避免表情重置順帶清掉服裝。 */
          parameterValues?: Array<{
              id: string;
              value: number;
              blend?: 'Add' | 'Multiply' | 'Overwrite';
          }>;
          /** VTube Studio 中綁定的原始組合鍵，例如 F1 / Alt+Q。 */
          hotkey?: string;
          source?: 'model3' | 'vtube' | 'discovered' | 'custom';
          /** VTube Studio 的“清除全部表情”熱鍵。 */
          resetExpression?: boolean;
          tags: string[];
          /** 真·衣櫥動作：只允許用戶手動觸發，永遠不會進入 LLM 動作白名單。 */
          wardrobe?: boolean;
          permission: 'ai' | 'manual' | 'blocked';
      }>;
      /** 衣櫥中最後一次由用戶手動選擇的服裝動作。 */
      activeWardrobeActionId?: string;
  };
  /** Inactive whole-model outfits. Switching swaps one entry with videoAvatar; only matching formats are shown. */
  videoAvatarWardrobe?: Array<NonNullable<CharacterProfile['videoAvatar']>>;
  /** Which character visual the tactile companion desktop should render. */
  companionAvatar?: CompanionAvatarConfig;
  /**
   * 視頻通話舞台的自定義背景：`blobref:<id>` 令牌（本地圖片，存 IndexedDB
   * blob_assets，備份令牌原樣進包、二進制走 blobs/* 旁路）或 http(s) 圖床直鏈。
   * 空 = 默認氛圍漸變。
   */
  videoCallBackground?: string;
  /**
   * 觸感陪伴桌面（companion 皮膚）的背景：`preset:<id>`（內置華麗漸變場景）、
   * `blobref:<id>` 令牌（本地圖片，備份令牌原樣進包、二進制走 blobs/* 旁路）
   * 或 http(s) 圖床直鏈。空 = 默認時段天光。
   */
  companionBackground?: string;
  /**
   * 觸感陪伴桌面的本地反饋包。用戶只在設置中主動生成一次；之後每次觸碰
   * 都從這裡輪播台詞與演出，不再逐次請求主聊天 API。
   */
  companionTouchSettings?: CompanionTouchSettings;
  /**
   * 視頻通話演出編排檔位：
   * - basic / undefined：主回覆模型順手輸出動作指令，不增加請求。
   * - high：情緒 Buff API 只讀取角色性格與本輪定稿台詞，獨立排練動作。
   */
  videoCallPerformanceQuality?: 'basic' | 'high';
  /**
   * 高質量視頻通話首次使用時，由副 API 從完整 ContextBuilder 上下文提煉的
   * 短表演人格。之後每輪導演只讀取這份緩存（最多 200 字），不再重複攜帶整份人設。
   * 屬本地運行派生數據；角色卡分享時剝離。
   */
  videoCallPerformancePersona?: string;
  videoCallPerformancePersonaGeneratedAt?: number;
  /** 一句話簡介（介面上叫「簡介」）。讀一律走 utils/charIdentity.ts，見 plans/character-identity-fields.md */
  description: string;
  /** 別名：TA 客觀上的其他名字（本名、英文名、綽號、圈名），最多 8 個。跟聊天設定的暱稱（chatNickname，妳怎麼叫 TA）是兩回事 */
  aliases?: string[];
  /** 身份／職位，一行（「攝影師」「段家長子」）。不叫 identity：那是查手機聯繫人的欄位 */
  roleTitle?: string;
  /** 基本資料（2026-11-30，plans/profile-basics.md；讀寫與提示詞一律走 utils/birthday.ts）：性別一行字（選項同身份卡，也能自己填） */
  gender?: string;
  /** 國籍，一行字 */
  nationality?: string;
  /** 生日 'MM-DD' 或 'YYYY-MM-DD'；行事曆、羈絆紀念日小卡、提示詞都從這裡現算，不另存 */
  birthday?: string;
  systemPrompt: string;
  worldview?: string;
  /** 角色分組：指向 CharacterGroup.id；空或指向已刪分組 = 未分組。僅本地組織用，不隨角色卡導出 */
  groupId?: string;
  /**
   * 關係線（plans/persona-line-batch1-2.md）：角色認識的身份鍵，每張一條線。
   * 沒有這兩個欄位的舊角色，讀取時用 personaKeyForChar 補（utils/chatLine.ts 的 withLineFields）。
   */
  knownPersonaKeys?: string[];
  /**
   * 這個角色對每條小號連結知不知道（linkId → 狀態，沒有＝不知道）。角色本人的，不跟線走。
   * 見 plans/persona-line-batch4.md 第 1、2 節、utils/personaLinks.ts。
   */
  altKnowledge?: Record<string, AltKnowledge>;
  /**
   * 身份卡來加他好友的紀錄（personaKey → 每次送的招呼和結果）。角色本人的，不跟線走：
   * 他看得到你之前被拒過幾次、上次說了什麼（plans/persona-line-batch4.md 第 3 節、utils/friendRequest.ts）。
   */
  friendRequests?: Record<string, FriendRequestRecord[]>;
  /**
   * 主動消息 1.0 在**非主線**上開沒開（存在 lines[personaKey]）。新線預設關；其餘設定（頻率、睡覺不發…）
   * 照 proactiveConfig。主線的開關仍是 proactiveConfig.enabled。見 plans/persona-line-batch3.md。
   */
  proactiveLineEnabled?: boolean;
  /** 主線：角色升級前那條線的身份鍵。沒標身份的舊資料（訊息、記憶）都算這條。 */
  primaryPersonaKey?: string;
  /** 主線以外各條線的關係欄位（身份鍵 → 那條線的值）；主線用頂層欄位。欄位清單在 utils/chatLine.ts。 */
  lines?: Record<string, CharLineFields>;
  memories: MemoryFragment[];
  refinedMemories?: Record<string, string>;
  activeMemoryMonths?: string[];
  
  writerPersona?: string;
  writerPersonaGeneratedAt?: number;

  mountedWorldbooks?: MountedWorldbook[];

  impression?: UserImpression;

  bubbleStyle?: string;
  /**
   * 這個聊天自己挑的氣泡，蓋在模板上（plans/decoration-app.md「角色自己的氣泡」）：
   * true 時 bubbleStyle 是自己選的，套用／改寫模板都不動它，也不會因為換氣泡就解除模板綁定。
   */
  bubbleOwn?: boolean;
  /** 聊天細節微調的角色級覆蓋（聊天內「＋」→「聊天裝扮」）。
   *  enabled=true 時已定義的字段逐個覆蓋全局 OSTheme 同名設置，未定義的字段繼續跟隨全局；
   *  enabled 為 false/undefined 或整個字段缺省 = 完全跟隨全局（現狀零變化）。
   *  屬美化類本地偏好：隨完整備份走，但角色卡分享時剝離（見 utils/characterCard.ts）。 */
  chatFineTune?: ChatFineTuneOverride;
  /** ChatApp visual fields only; filtered through the decoration allowlist. */
  chatAppearance?: Partial<OSTheme>;
  chatDecorationCssIsolated?: boolean;
  chatBackground?: string;
  /** 這個聊天用的裝扮模板（plans/decoration-app.md）：模板內容寫穿到上面那些欄位；別處改了裝扮欄位就自動解除變「自訂」 */
  decorationTemplateId?: string;
  contextLimit?: number;
  /**
   * AI 原文讀取範圍策略：
   * - adaptive：全自動記憶接管，最大範圍從記憶宮殿水位線之後開始；
   * - manual：用戶拉桿決定最多讀取最近 contextLimit 條完整原文。
   */
  contextRangeMode?: 'adaptive' | 'manual';
  /**
   * 用戶主動點「一鍵存進記憶宮殿」後，讓原文範圍繼續跟隨記憶水位線。
   * 與全自動歸檔開關獨立；未使用該按鈕的舊角色保持 undefined，不改變既有行為。
   */
  contextFollowsMemoryPalaceHwm?: boolean;
  /** 上下文範圍結構版本；用於把舊版「5000 條 + 自動水位隱藏」一次性遷移到自適應模式。 */
  contextRangePolicyVersion?: number;
  /**
   * 用戶額外設置的 AI 原文斷點。它只能在拉桿/自適應最大範圍內進一步縮小，
   * 不能突破最大範圍向更早讀取；一旦被移動中的最大範圍越過便自動失效。
   */
  contextUserStartMessageId?: number;
  hideSystemLogs?: boolean; 
  /** 舊版歸檔內部隱藏線；新版 AI 原文範圍不再拿它當用戶斷點。 */
  hideBeforeMessageId?: number; 
  
  dateBackground?: string;
  sprites?: Record<string, string>;
  spriteConfig?: SpriteConfig;
  customDateSprites?: string[]; // User-added custom emotion names for date mode (per-character)
  dateLightReading?: boolean;   // Light reading mode for novel/text view in date
  dateReadingShowAvatars?: boolean; // Show both participants' avatars beside messages in date reading mode
  /** 見面的對話總結設定 */
  dateSummaryConfig?: DateSummaryConfig;
  /** 下一場故事的時間設定（開新故事時帶進 DateStory.time），見 utils/dateStoryTime.ts */
  dateNextStoryTime?: DateStoryTime;
  /** 下一場見面用哪組模型（入口「場景與微調」、見面設定選的；開新故事時帶進 DateStory.api 並清掉），見 utils/dateStoryApi.ts */
  dateNextApi?: DateApiChoice;
  /** 故事進行中關閉線上功能（主動消息、定時消息），見 utils/dateOffline.ts */
  dateOfflineMode?: boolean;
  /** 正在暫停：何時開始、先取消掉的主動消息任務（恢復時照原樣排回去）；resuming＝有幾條還沒排回去，下次再試 */
  dateOfflinePause?: { since: number; tasks: ActiveMsg2TaskRecord[]; resuming?: boolean };
  /** 進行中的線下故事（date_stories 表的 id）；完結或還沒開始就是空的 */
  activeDateStoryId?: string;
  /** 見面畫面美化（見 docs/date-appearance.md）；沒設的項目照原本的樣子 */
  dateAppearance?: DateAppearance;
  dateSkinSets?: SkinSet[];     // Multiple skin sets（角色立繪，神經鏈接 → 形象；桌面陪伴 / 節日活動用）
  activeSkinSetId?: string;     // Currently active skin set ID
  dateStyleConfig?: DateStyleConfig; // 見面模式文風（寫作風格 / 敘事人稱 / 自定義補充）
  /** 觀測協議 OBSERVE：開啟後每條回覆注入「時間/地點/狀態/細節」結構化觀測，渲染成觀測卡片（樣式/字段可自定義）；只在內建規則下生效，見 docs/date-observe.md */
  dateObserve?: DateObserveConfig;
  /** 見面裡 AI 可以提議有人加進來（`[[加入|名字]]` → 小卡，按了才轉成劇情）；沒設＝開。見 plans/companion-to-story.md */
  dateJoinSuggest?: boolean;
  /**
   * 這個角色見面用哪份預設（meeting_presets 表的 id）；'builtin'＝內建規則；不設＝跟預設 App 的「見面」場景預設（那裡也沒設才是內建）。
   * 解析一律走 utils/presetBinding.ts。見 plans/offline-date-redesign.md、plans/preset-library.md
   */
  dateMeetingPresetId?: string;
  /**
   * 這個角色私聊用哪份預設（meeting_presets 表的 id）；'builtin'＝內建（現在送的那一份）；不設＝跟預設 App 的「私聊」場景預設。
   * 解析一律走 utils/presetBinding.ts 的 resolveChatPresetId；組裝見 utils/chatPresetSession.ts、plans/preset-library.md 第 2 批
   */
  chatPresetId?: string;
  /** 這個角色電話（語音／視訊）用哪份預設；規則同 chatPresetId，解析走 resolveCallPresetId（plans/preset-library.md 第 3a 批） */
  callPresetId?: string;
  /** 線下情緒獨立：開著時見面的情緒跟著故事走（DateStory.emotion），見面自己跑評估；見 utils/dateEmotion.ts */
  dateEmotionIndependent?: boolean;
  /**
   * 開場白清單（神經鏈接編輯頁、見面劇情設定共用一份）：每段勾要給私聊（chat）還是見面（date）用，可以都勾。
   * 私聊：一條線還沒有私聊訊息時角色先傳一段（utils/chatGreeting.ts）；見面：感知頁「用開場白」。可用 {{char}}、{{user}}。
   * 讀寫一律走 utils/greetings.ts（舊的 dateGreetings 讀的時候當成勾了見面的）。
   */
  greetings?: CharacterGreeting[];
  /** @deprecated 舊的見面開場白庫；讀的時候當成 greetings 裡勾了見面的那幾段（utils/greetings.ts 的 greetingsOf），寫一律寫 greetings 並清掉這欄 */
  dateGreetings?: { id: string; text: string }[];
  /** 開場怎麼來：模型寫（預設）或從開場白庫挑 */
  dateOpeningSource?: 'generate' | 'greeting';
  /** 下一場故事的劇情大綱（ST 的 scenario）：開新故事時搬進 DateStory.scenario 並清掉；進行中的故事改自己的 */
  dateScenario?: string;
  /** 下一場見面的標題（入口「場景與微調」、見面設定填的）：開新故事時搬進 DateStory.title 並清掉；沒填就照開始日期 */
  dateNextTitle?: string;
  /** 見面回應字數；兩個都不填就不限 */
  dateResponseLength?: { min?: number; max?: number };

  savedDateState?: DateState;
  specialMomentRecords?: Record<string, SpecialMomentRecord>;

  /** QQ捏人工坊（神經鏈接）：三處 Q 版形象的捏人器 state 與 520 兜底圖，見 ChibiStudioData */
  chibiStudio?: ChibiStudioData;

  // 小紅書 per-character toggle
  xhsEnabled?: boolean;

  socialProfile?: {
      handle: string;
      bio?: string;
  };

  roomConfig?: {
      bgImage?: string;
      wallImage?: string;
      floorImage?: string;
      items: RoomItem[];
      wallScale?: number; 
      wallRepeat?: boolean; 
      floorScale?: number;
      floorRepeat?: boolean;
  };
  
  // deprecated: per-character assets migrated to global room_custom_assets_list with assignedCharIds

  lastRoomDate?: string;
  savedRoomState?: RoomGeneratedState;

  phoneState?: {
      records: PhoneEvidence[];
      customApps?: PhoneCustomApp[];
      simLogs?: PhoneSimLog[]; // 「生活記錄」：人格模擬演出留存
      chatReadAt?: number;     // 上次打開 Messages 的時間戳，用於計算未讀
      sendToChat?: boolean;    // 查手機生成的內容是否同步到私聊（默認 true）
      contacts?: PhoneContact[]; // 人際關係系統：機主的通訊錄
      allowFictionalContacts?: boolean; // 是否允許生成虛構 NPC 聯繫人；false=只與神經鏈接裡的真實角色來往（默認 true）
      aiAgent?: {                 // 智能體 App：偷看到的「AI 也在玩 AI」記錄
          sessions: AiSession[];
          cards?: TavernCard[];  // 酒館裡建的角色卡
      };
      /**
       * 角色端的 Real Balance 錢包，跟用戶 UserProfile.realBalance 結構一致、帳本各自獨立。
       * undefined = 還沒打開過；utils/realBalance.ts 的 ensureRealBalanceState() 負責生成初始狀態。
       * 私聊轉帳走「發送時結清」的託管模型：用戶/角色任一方發起轉帳時即從發起方帳戶扣款，
       * 對方「收下」時才真正入帳到對方帳戶，「退回」時把錢退回發起方——兩邊各自的 Real Balance
       * 由 utils/chatParser.ts 的 onUserTransferAccepted/onCharTransferSend 等回調驅動更新。
       */
      realBalance?: RealBalanceState;
      /**
       * 「軌跡」Profile 子頁（檔案資料/階段目標/待辦日程）三段合一的生成結果。
       * undefined = 還沒生成過；點「刷新」調 utils/trajectory.ts 整段重生成替換。
       */
      trajectoryProfile?: CharacterTrajectoryProfile;
      /** 「軌跡」OOTD 分頁：每次生成追加一條，按 timestamp 排前端自己分組/排序。 */
      trajectoryOotd?: TrajectoryOotdPost[];
      /** 「軌跡」Moments 分頁的封面圖（點大圖換背景），blob-ref 令牌；undefined = 用默認漸變。 */
      trajectoryMomentsCover?: string;
      /** 「軌跡」Moments 分頁：角色專屬動態，每次生成追加一條，最新的排前面。不再讀 SocialApp 共享動態池。 */
      trajectoryMoments?: TrajectoryMomentPost[];
      /** 「軌跡」Journey 分頁：每次生成追加一條，最新的排前面。 */
      trajectoryJourney?: TrajectoryJourneyEntry[];
  };

  // 「夢的殘頁」：在小屋裡偷看到的夢境演出留存（角色不記得，僅供用戶回看）
  dreamLogs?: DreamLog[];

  voiceProfile?: {
      provider?: 'minimax' | 'custom';
      voiceId?: string;
      // MiniMax 合成參數版本。缺省/legacy 保持歷史效果；natural-v2 需由用戶主動開啟。
      minimaxParamVersion?: 'legacy' | 'natural-v2';
      // 魚聲 Fish Audio 音色：從 fish.audio 語音庫複製的 reference_id。
      // 與 MiniMax 的 voiceId 不通用，單獨保存，切換 provider 時各取各的。
      fishReferenceId?: string;
      // 該角色單獨指定的魚聲模型（覆蓋全局 fishAudioModel）。
      fishModel?: string;
      // ElevenLabs 角色音色 ID。與 MiniMax voiceId / Fish reference_id 各存各的。
      elevenLabsVoiceId?: string;
      voiceName?: string;
      source?: 'system' | 'voice_cloning' | 'voice_generation' | 'custom';
      model?: string;
      notes?: string;
      timberWeights?: { voice_id: string; weight: number }[];
      voiceModify?: { pitch?: number; intensity?: number; timbre?: number; sound_effects?: string };
      emotion?: string;
      speed?: number;
      vol?: number;
      pitch?: number;
  };

  // 時間感知三檔（utils/timeAwareness.ts，plans/time-system.md 第 2d 節）：precise 精確（默認）／coarse 粗略／none 不知道。
  // 讀一律走 resolveTimeAwareness；介面改檔位用 timeAwarenessPatch 兩個欄位一起寫。
  timeAwareness?: 'precise' | 'coarse' | 'none';
  // 舊的布林（跟 timeAwareness 同步：none → false，其餘 true）。雲端 tool_pack 和還在讀布林的地方照舊用它；
  // 沒有 timeAwareness 時 false → 不知道、其餘 → 精確。
  timeAwarenessEnabled?: boolean;

  // 自定義時區（異國戀 / 角色身處異國等場景）。與「時間感知強化」完全獨立、可任意組合：
  // 開啟後，注入給該角色的「當前時間 / 消息時間戳 / 夜間判斷」都按 customTimezone 折算，
  // 讓 ta 活在自己的本地時間裡，並知道與用戶之間存在時差。
  customTimezoneEnabled?: boolean;
  customTimezone?: string; // IANA 時區 id，如 'Asia/Tokyo'
  /** 所在地（plans/location-weather.md）：locationCity 是查天氣用的真實城市，locationName 是給角色看的地名（選填，沒填就用城市；架空世界用）。沒填＝跟所在世界的；世界也沒填＝跟你在同一個地方。不跟關係線走 */
  locationCity?: string;
  locationName?: string;

  /**
   * 這條私聊線的時鐘（plans/time-system.md 第 2b 節）：真實／自定義 × 流動／靜止，跟見面同一個型別。
   * 沒設＝真實＋流動（什麼都不改）。跟著線走（utils/chatLine.ts）。見面沒另外設就跟著它。
   * 雲端（即時對話、主動消息）照現實，不看這個（第 2 批定的）。
   */
  chatTime?: DateStoryTime;

  // 【舊】線下時間感知。2026-11-17 併進見面的時間模式（DateStoryTime.source = 'off'）：
  // 介面上不再有這個開關；還是 false 的舊資料照「關閉」處理（utils/dateStoryTime.ts 的 makeDateClock），
  // 在見面設定改過一次時間來源就清掉。
  dateTimeAwarenessEnabled?: boolean;

  // ─── 生活紀錄注入（「生活紀錄」App → 聊天提示詞，per-character）───
  // 總開關：默認關（opt-in）。開啟後才注入「用戶生活記錄」section（潛意識背景約束 +
  // 各模塊今日摘要 + [[LIFE:...]] 代記指令說明）。關閉時連指令說明都不給角色看。
  lifeRecordEnabled?: boolean;
  // 小開關：默認開（!== false 即開），受總開關統轄；分別控制對應模塊的數據摘要與代記指令。
  lifeRecordPeriodEnabled?: boolean;    // 生理期
  lifeRecordMedEnabled?: boolean;       // 藥盒
  lifeRecordExpenseEnabled?: boolean;   // 記帳（bank_transactions，跟銀行 App 的錢包分開）
  lifeRecordExerciseEnabled?: boolean;  // 鍛鍊

  // Chat & Date voice TTS settings
  chatVoiceEnabled?: boolean;
  // 收到語音是否自動播放。默認關（不填 = 不自動播）：語音條照常出現，點一下才響。
  // 只管 AI 自動發來的語音；用戶主動點「轉換語音」/ 點空語音條生成的，仍然生成完就播。
  chatVoiceAutoPlay?: boolean;
  chatVoiceLang?: string;
  dateVoiceEnabled?: boolean;
  dateVoiceLang?: string;
  // 見面的台詞翻譯（plans/chat-language.md 第 4 批補充）：沒填＝跟著聊天語言（台詞用說話語言、括號附譯文）；
  // 'off'＝台詞照樣用說話語言、不附翻譯；'preset'＝Soren 不加語言規則，交給見面預設自己管
  dateTranslation?: DateTranslationMode;
  // Call (voice phone) — remembered translation language for this character
  callVoiceLang?: string;

  // ── 聊天設定 · Relationship（全螢幕聊天設定頁；提示詞注入與動作標籤見 utils/chatRelationship.ts）──
  /** 用戶給角色取的暱稱：聊天頁頂部顯示這個，角色也知道用戶這樣叫他。空 = 用角色名。 */
  chatNickname?: string;
  /** 角色怎麼稱呼用戶。空 = 用用戶（該聊天生效的身份）的名字。 */
  userNickname?: string;
  /** 用戶認為的關係（角色看得到）。 */
  userViewRelationship?: string;
  /** 角色認為的關係；開了 allowCharChangeRelationship 時角色可以用動作標籤自己改。 */
  charViewRelationship?: string;
  /** 允許角色在聊天中依劇情自行更改 charViewRelationship（[[ACTION:RELATIONSHIP|新關係]]）。 */
  allowCharChangeRelationship?: boolean;
  /** 「我們已相識 N 天」的起點（YYYY-MM-DD）。沒設時介面用第一條聊天記錄的日期，提示詞不注入。 */
  acquaintanceStartDate?: string;
  /** 聊天設定 · Scenario ·「已讀不回」（邏輯見 utils/readNoReply.ts）。 */
  readNoReply?: ReadNoReplySettings;
  /** 聊天設定 · Scenario ·「延遲自動回覆」（邏輯見 utils/delayedReply.ts）。 */
  delayedReply?: DelayedReplySettings;
  /** 聊天設定 ·「聊天語言」：說話語言、夾雜第二語言、翻譯成（見 utils/chatLanguage.ts、plans/chat-language.md）。 */
  chatLanguage?: ChatLanguageConfig;
  /** 聊天設定 · Scenario ·「自動線下邀請」：角色可以用 [[ACTION:DATE_INVITE|地點|事由]] 約用戶見面（見 utils/dateInvite.ts）。 */
  dateInvite?: boolean;
  /** 聊天設定 · Scenario ·「線上模式動作描寫」：線上聊天允許角色用括號寫簡短的神態、小動作。 */
  onlineActions?: boolean;
  /** 聊天設定 · Scenario ·「允許角色主動打電話／視訊」：[[ACTION:CALL|voice或video|原因]]（見 utils/charCall.ts）。 */
  charCall?: boolean;
  /** 現在的拉黑（沒有就是沒拉黑）；誰拉黑誰見 by。見 utils/chatBlock.ts、plans/block-temp-chat-design.md。 */
  chatBlock?: ChatBlockState;
  /** 解除過的拉黑，最多留 20 段：判斷「哪些用戶訊息是被拒收的」要用。 */
  chatBlockLog?: ChatBlockPeriod[];
  /** 聊天設定 · Scenario ·「允許角色拉黑你」：[[ACTION:BLOCK_USER|原因]]。 */
  allowCharBlockUser?: boolean;
  /** 角色拉黑你之後消氣要多久（冷靜期三檔），不設是 normal。 */
  charBlockCooldown?: CharBlockCooldown;
  /** 臨時會話的上限（不設是每天 3 次、每次 50 字，見 utils/tempChat.ts）。 */
  tempChatLimits?: TempChatLimits;
  /** 精簡人設：給別人參考的 100～200 字簡介（朋友圈留言、查手機名單…），見 utils/briefPersona.ts。 */
  briefPersona?: string;
  /** 精簡人設是照哪一版人設生成的（personaFingerprint）；手寫或手改過就清掉，不提示過期。 */
  briefPersonaSource?: string;
  /** 聊天設定 · Scenario ·「AI 幫我回覆」：「+」面板多一顆按鈕，替用戶想幾個回覆草稿，見 utils/replyDrafts.ts。 */
  replyDrafts?: ReplyDraftSettings;
  /** 神經鏈接 ·「對話範例」：說話風格示範（不是發生過的對話），見 utils/dialogueExamples.ts。 */
  dialogueExamples?: string;
  /** 私聊訊息總數到了這個數就不再附上範例（不設是 60）。 */
  dialogueExamplesCutoff?: number;
  /** 不管聊了多久都附上範例。 */
  dialogueExamplesAlways?: boolean;
  /** 固定台詞：對方說 A 就原樣回 B；沒填 A 的是招牌台詞，一直帶著。見 utils/fixedLines.ts。 */
  fixedLines?: FixedLine[];

  // Cross-session guidebook insights: what char has discovered about user across games
  guidebookInsights?: string[];

  // 主動消息配置
  proactiveConfig?: {
    enabled: boolean;
    intervalMinutes: number; // 30, 60, 120, 240, etc.（範圍模式下是最短間隔）
    /** 範圍模式的最長間隔：每次在 intervalMinutes～maxIntervalMinutes 之間隨機抽。沒有或不大於最短就是固定間隔。 */
    maxIntervalMinutes?: number;
    /** 從最後一次聊天起算（預設開，undefined 視為 true）：剛聊過不到最短間隔就先不發，從最後一則訊息起再抽一次。 */
    followChat?: boolean;
    /** TA 睡覺時不發（預設關）：按當天日程判斷，睡著就先不發，半小時後再看，醒來才發。 */
    skipWhenAsleep?: boolean;
    useSecondaryApi?: boolean;
    secondaryApi?: {
      baseUrl: string;
      apiKey: string;
      model: string;
    };
  };

  /**
   * 該角色主對話（Chat 私聊）專屬 API 覆蓋；不設或 baseUrl 為空則回落全局 apiConfig。
   * 與 emotionConfig.api / proactiveConfig.secondaryApi 各管各的，互不影響。
   */
  chatApi?: {
    baseUrl: string;
    apiKey: string;
    model: string;
  };

  /**
   * 該角色專屬生圖設定，只影響這個角色的生圖效果；生圖 API 引擎本身用全局 imageGenConfig。
   */
  imageGenCharConfig?: {
    /** 開啟後生成時會帶上參考圖（臉部鎖定），具體是否真的傳參考圖取決於生圖引擎是否支持。 */
    referenceEnabled?: boolean;
    /** 專屬人物特徵提示詞，生成時拼進正文提示詞。 */
    characterPrompt?: string;
    /** 參考圖（blob-ref token，putImageBlob 存的原圖）。 */
    referenceImage?: string;
    /**
     * 非自拍照（合照/他拍/風景/物件）不使用參考圖，只用文字提示詞生成；默認（缺省）為開啟。
     * 判斷口徑留給調用方（比如根據生成請求裡的場景描述），這裡只存開關狀態。
     */
    nonSelfieSkipsReference?: boolean;
    /** 鎖臉強度（plans/face-lock-strength.md）：沒設＝平衡（只對長相、畫法照畫風）；exact＝還原 */
    faceLock?: FaceLockLevel;
    /** 參考圖上鎖定的臉部區域（相對參考圖寬高的比例），發送參考圖時按此裁切，減少服裝/背景干擾。 */
    referenceFaceBox?: {
      x: number;
      y: number;
      size: number;
    };
    /** 這個角色的畫風（畫風庫 id，'none'＝不套）；沒有＝跟世界、再跟全域。小號跟本人 */
    styleId?: string;
  };

  // 情緒Buff系統
  activeMsg2Config?: ActiveMsg2CharacterConfig;
  activeBuffs?: CharacterBuff[];
  buffInjection?: string;   // 注入到systemPrompt的敘事型情緒底色描述
  /** buffInjection（當下情緒總結）是什麼時候寫的（ms） */
  buffInjectionAt?: number;
  /**
   * 這份總結是跟哪幾張身份卡說話時寫的（utils/emotionLine.ts；心情整個角色共用，寫明是對誰）。
   * sig 是寫的那份總結的簽名：別處改寫了總結就對不上、當不知道。沒有＝舊資料，不知道
   */
  buffInjectionFrom?: { keys: string[]; sig: string };
  emotionConfig?: {
    enabled: boolean;
    api?: {
      baseUrl: string;
      apiKey: string;
      model: string;
    };
  };

  /**
   * 用戶自定義「心聲」：一段針對自定義標題生成的第一人稱內心獨白短文。
   * 用戶自己填標題 + 生成用的提示詞，「日程/情緒」面板裡點生成產出 content。
   */
  innerVoices?: CharacterCustomMeter[];
  /**
   * 用戶自定義「好感度」：0-100 數值條，標題 + 提示詞驅動生成/刷新出 value。
   */
  affinities?: CharacterCustomMeter[];
  /**
   * 心聲／好感度的預設模板放到第幾版了（utils/customMeterStarters.ts）；沒有＝還沒放。
   * 放過就不再放，用戶刪掉的不會長回來。
   */
  meterStartersVersion?: number;
  /**
   * 好感度系統（plans/affinity.md）的角色層設計參數：開關（沒設＝開）、難度預設、權重。
   * 每條線自己的狀態存在 affinity_records 表，不在角色卡上。
   */
  affinity?: CharacterAffinitySettings;

  // 記憶宮殿 (Memory Palace)
  memoryPalaceEnabled?: boolean;
  /**
   * 是否啟用"palace 提取後自動同步歸檔"：開啟後每次 buffer 處理成功都會把新記憶按日期
   * 合成 YAML MemoryFragment 追加到 char.memories，並推 hideBeforeMessageId 自動隱藏
   * 已處理的聊天。默認 false（opt-in）——首次啟用建議讓用戶做一次 force 追平歷史。
   */
  autoArchiveEnabled?: boolean;
  /**
   * 角色獨立的記憶水位節奏。整個角色消息時間線共用這一份配置，不區分私聊、
   * 見面、通話或劇情來源。缺省代表 online，即保持歷史行為 200/100。
   * 作為 CharacterProfile 一部分隨 IndexedDB 與完整備份持久化。
   */
  memoryPalaceWaterline?: MemoryPalaceWaterlineConfig;
  embeddingConfig?: {
    baseUrl: string;
    apiKey: string;
    model: string;        // 默認 text-embedding-3-small
    dimensions: number;   // 默認 1024
  };
  personalityStyle?: 'emotional' | 'narrative' | 'imagery' | 'analytical';
  ruminationTendency?: number;  // 反芻傾向 0-1，默認 0.3
  /** ChatApp 專屬的語言趨同強度；不影響其他 App 的寫作人格。 */
  interactionAccommodation?: CharacterAccommodationPolicy;
  memoryPalaceInjection?: string;  // 記憶宮殿檢索結果，注入到 System Prompt（運行時填充，不持久化）
  roomPlatesInjection?: string;    // 房間門牌（常駐語義層），注入到 System Prompt（運行時填充，來源 room_plates 表）

  // 自我領悟詞條【已凍結，只讀遺留】：舊版消化把 self_room 領悟追加到這裡，
  // 只進不出、無上限、無合併。新領悟的歸宿已改為 self_room 門牌（room_plates），
  // 此字段不再增長；存量仍照常注入 contextBuilder，避免老角色突然"失憶"。
  selfInsights?: string[];

  // 音樂人格 — 角色自己的網易雲式歌單 / 品味 / 正在聽
  // 在音樂 App 裡以"拜訪"形式訪問
  musicProfile?: CharMusicProfile;

  /**
   * 日程風格：
   * - 'lifestyle'（生活系，默認）：虛構角色，擁有日常物理生活（晨跑、做飯、逛街……）
   * - 'mindful'（意識系）：角色誠實面對自身存在，內心活動基於真實能力（回憶對話、整理想法、等待用戶……），不虛構物理行為
   */
  scheduleStyle?: 'lifestyle' | 'mindful';
  /** 行程提示詞（plans/calendar.md 第 3 批）：生成這個角色的日程時多帶的一段，例如固定的上班時間、週末習慣 */
  schedulePrompt?: string;
  /** 自動生成（plans/calendar.md 第 5 批）：頁面開著本機排、關著走主動消息 2.0 後台任務 */
  scheduleAuto?: ScheduleAutoConfig;
  /** 突發事件（plans/schedule-incidents.md）：參不參與、單獨的文風；沒設＝參與、跟隨全局 */
  scheduleIncident?: CharScheduleIncidentConfig;

  /**
   * 日程 / 情緒 Buff 總開關。
   * - true：啟用日程生成、意識流、情緒 buff 評估與注入（消耗副 API）。
   * - false：完全關閉，不調副 API，不注入情緒，不生成日程。
   * - undefined：向後兼容——若 scheduleStyle 已設（老用戶已隱式選風格）視為開啟；否則默認關閉。
   */
  scheduleFeatureEnabled?: boolean;

  /**
   * HTML 模塊模式（per-character）。
   * - htmlModeEnabled：開啟後，給 LLM 注入"用 [html]...[/html] 包裹的富 HTML 卡片"提示詞，
   *   AI 輸出裡的 [html] 塊會被解析成單獨的 html_card 消息（沙盒 iframe 渲染）。
   * - htmlModeCustomPrompt：用戶自定義內容，**追加**在內置提示詞之後（不會覆蓋內置內容）。
   * - 上下文 / 歸檔 總結讀到的 html_card 消息內容是已剝離 HTML 的純文字摘要，避免 token 浪費。
   */
  htmlModeEnabled?: boolean;
  htmlModeCustomPrompt?: string;
  /** 可選：在日常 ChatApp 注入任務優先的協同工作規則。提示詞較長，默認關閉。 */
  chatCollaborationEnabled?: boolean;
  /** 該角色專屬的聊天「白框」自定義 CSS（疊加在全局 osTheme.chatChromeCustomCss 之上）。 */
  chromeCustomCss?: string;
  /** 白框「提示音」：僅當 ta 新發的消息成為會話最後一條時播放一次。src 可為內置音效 key / 音頻直鏈 / 上傳後內聯的 data:audio。
   *  存儲位置取決於 chatSoundBound：解綁（默認）時獨立存於此字段、可單獨分享；綁定時寫進 chromeCustomCss 的
   *  `/* @sully-sound … *​/` 指令註釋、跟白框一起分享。播放時兩處擇一（指令優先）。 */
  chatSound?: { src: string; volume?: number };
  /** 提示音是否「綁定」到白框：true=提示音隨白框 CSS 一起分享（寫進指令註釋）；false/undefined=獨立存於 chatSound、白框分享碼保持輕量。 */
  chatSoundBound?: boolean;

  /**
   * 思考過程展示（per-character / 會話級）。
   * - true：把 LLM 返回的 reasoning_content 與 <think>...</think> 抽出來，
   *   作為 metadata.thinkingChain 落庫到 assistant 消息上，
   *   MessageItem 在氣泡頂部渲染可摺疊"💭 思考過程"區塊。
   * - false / undefined：依然按舊邏輯剝離，不展示。
   * - 僅影響開關切到 true 之後產生的新消息；舊消息沒有 thinkingChain，
   *   UI 自然不會顯示，符合"打開後才看"的預期。
   */
  showThinkingChain?: boolean;
  /**
   * 思考鏈卡片視覺風格（per-character）。
   * - 'echo' (default)：暗紫底 + 暖金描邊「迴響」二次元卡牌
   * - 'whisper'：米色羊皮紙「心聲」輕盈版
   * - 'minimal'：無裝飾單色簡潔版
   * - 'ink'：宣紙底墨色 + 朱印「墨跡」水墨卷軸
   * - 'neon'：深藍紫底 + 青光掃描線「腦域」賽博終端
   * - 'terminal'：黑底綠字等寬「內核」日誌
   * - 'stellar'：深空藍綴星「星語」夜航
   * - 'tama'：粉殼液晶點陣「心寵」拓麻歌子
   * - 'pixel'：JRPG 白粗框硬影「任務」像素對話框
   * - 'muji'：暖灰米白「獨白」性冷淡留白
   * - 'ins'：白卡軟影「碎碎念」feed 風
   * - 'custom'：使用 thinkingChainCustomColors 給的配色
   */
  thinkingChainStyle?: 'echo' | 'whisper' | 'minimal' | 'ink' | 'neon' | 'terminal' | 'stellar' | 'tama' | 'pixel' | 'muji' | 'ins' | 'custom';
  /** 自定義風格用的配色組（僅 thinkingChainStyle === 'custom' 生效） */
  thinkingChainCustomColors?: {
    bg?: string;       // 卡片背景
    accent?: string;   // 邊框/標題點綴
    text?: string;     // 正文顏色
  };
  /** 用戶追加的思考提示詞（不替換原生，只在最後追加一段「用戶額外要求」） */
  thinkingChainCustomPrompt?: string;
  /**
   * 預設自帶思考格式時，先替模型在最後寫好思考的開頭標籤（assistant 預填，utils/presetPrefill.ts）。
   * 沒設＝關。預設自己有預填就照預設的；點單、瑞幸、MCP 這類工具模式不加。心象關著也照這格。
   */
  thinkingChainPrefill?: boolean;
  /**
   * 心象卡片的自定義 CSS（疊加在任意風格之上，機制同氣泡工坊 customCss）。
   * 選擇器限定以 .sully-psyche 開頭（子元素類：-card / -title / -preview / -body），
   * 由 Chat.tsx 原樣 <style> 注入。
   */
  thinkingChainCustomCss?: string;

  /**
   * 虛擬世界「彼方」的個人狀態：是否自主登入、登入間隔、各本小說的獨立書籤等。
   * 獨立於 proactiveConfig（主動發消息），互不擠佔觸發。
   */
  vrState?: VRWorldCharState;
}

/**
 * 角色分組（神經鏈接裡的"文件夾"）：純組織用途，解決角色太多時選擇列表過長的問題。
 * 注意與下面的 GroupProfile（群聊）無關——角色通過 CharacterProfile.groupId 指向分組，
 * 刪除分組只會讓組內角色回到「未分組」，不會刪角色。
 */
/**
 * 世界的架空時間線（plans/time-system.md 第 2a 節，utils/worldCalendar.ts）：對現實時間的重映射，不自訂曆法。
 * 填了對應點（anchorReal＋anchorWorld）才算有；有的話同世界的人全跟著走、時區不看。
 */
export interface WorldTimeline {
    /** 年份怎麼寫，{年} 換成數字：「第三紀元 {年} 年」 */
    epochLabel: string;
    /** 對應點：現實的這一天 'YYYY-MM-DD'…… */
    anchorReal: string;
    /** ……是時間線裡的這一天 'YYYY-MM-DD'（公曆形狀，年份可以很大） */
    anchorWorld: string;
    /** 架空曆法默認不寫星期；開了才寫（第 6 節定的） */
    showWeekday?: boolean;
    /**
     * 'era'：自定義時間的世界只換年份寫法（民國、年號；2026-12-30）。不平移日期、照時區、寫星期，
     * 由 utils/worldCalendar.ts 的 worldCalendar 從 CharacterGroup.era 組出來，不存。沒有＝架空曆法
     */
    kind?: 'era';
    /** kind 'era'：元年是公元哪一年（民國＝1912） */
    eraStart?: number;
}

/** 自定義時間的世界年份怎麼寫（沒有＝公元） */
export interface WorldEra {
    /** roc 民國（元年 1912）；custom 自己寫：label 裡的 {年} 換成年號的第幾年，start＝元年是公元哪一年 */
    style: 'roc' | 'custom';
    label?: string;
    start?: number;
}

export interface CharacterGroup {
    id: string;
    name: string;
    /** 這個世界的畫風（畫風庫 id，'none'＝不套）；沒有＝跟全域 */
    imageStyleId?: string;
    /** 現實曆法的世界：預設在哪個時區（IANA id）。是預設值：成員自己開了 customTimezone 的照自己的（同一個世界的人可能四散各地），沒開的才跟這裡。沒設＝各看各的 */
    timezone?: string;
    /** 所在地（plans/location-weather.md）：locationCity 是查天氣用的真實城市，locationName 是給角色看的地名（選填，沒填就用城市；架空世界用）。世界的是預設值：成員自己填了的照自己的 */
    locationCity?: string;
    locationName?: string;
    /** 架空曆法（utils/worldCalendar.ts）；有的話時區不看 */
    timeline?: WorldTimeline;
    /**
     * 自定義時間（2026-12-30，utils/worldTime.ts）：這個世界「現在是」幾點，流動或靜止，帶時間跳轉。
     * customStart 照世界的時區（沒設照設備）讀；世界裡沒自己設時間的聊天都跟著它。跟架空曆法二選一
     */
    time?: DateStoryTime;
    /** 自定義時間的世界年份怎麼寫（民國、年號）；沒有＝公元 */
    era?: WorldEra;
    /** 排序權重（暫未在 UI 暴露，缺省按 createdAt 先後） */
    order?: number;
    createdAt?: number;
    /** 世界底下的分組（家族、勢力…，名字自取），清單順序就是顯示順序；角色用 worldSectionId 指過來 */
    sections?: WorldSection[];
}

/** 世界底下的一個分組（plans/chat-switcher.md） */
export interface WorldSection {
    id: string;
    name: string;
}

/**
 * NPC 與某個對象（真實角色或用戶）之間的一段關係。一個 NPC 可以同時對好幾個
 * 對象有完全不同的關係（比如同時是 A 的妹妹、B 的女友），所以做成清單而不是單一字段。
 */
export interface NPCRelationship {
    id: string;
    /** 關係對象：某個 CharacterProfile.id，或字面量 'user' 代表用戶本人。 */
    targetId: string;
    /** 自由文字描述這段關係，如「妹妹，從小玩到大」。 */
    description: string;
}

/**
 * 舊的 NPC 檔案（以前神經鏈接「NPC」分頁的簡化角色卡）。
 *
 * NPC 已經改成配角（CharacterProfile 的 castRole 'supporting'，plans/persona-line-batch6.md）：
 * 開機時還沒搬的會自動搬成配角（utils/npcMigration.ts），id 照舊。這個型別只留給搬家和舊備份讀，
 * 新功能不要再讀它（plans/npc-cleanup.md）。
 */
export interface NPCProfile {
    id: string;
    name: string;
    /** 頭像，跟角色頭像一樣可以是 blob-ref token / url / dataURL。 */
    avatar: string;
    /**
     * 所在的世界（神經鏈接的分組，跟角色共用同一套 CharacterGroup）。不設 = 未分組。
     * 分組被刪時清掉；指向已刪分組的一律當未分組。身份解析會吃這個世界的預設身份（personaKeyForNpc）。
     */
    groupId?: string;
    /** 性格與背景描述，注入進群聊/查手機/見面劇情的人設裡。 */
    description: string;
    relationships: NPCRelationship[];
    /** 世界觀 / 設定補充，跟 CharacterProfile.worldview 同一種用法。 */
    worldview?: string;
    /** 聊天場景的時間感知強化開關；缺省 = 開（與 CharacterProfile 同款語義，! == false 才算關）。 */
    timeAwareness?: 'precise' | 'coarse' | 'none';
    timeAwarenessEnabled?: boolean;
    /** 自定義時區開關 + IANA 時區 id；字段名與 CharacterProfile 一致，可直接餵給 utils/timezone.ts 的 resolveCharTimeZone 等函數。 */
    customTimezoneEnabled?: boolean;
    customTimezone?: string;
    /** 線下（見面劇情）時間感知開關；缺省 = 開。 */
    dateTimeAwarenessEnabled?: boolean;
    /** 掛載的世界書（擴展設定），與角色卡同一種 MountedWorldbook 結構。 */
    mountedWorldbooks?: MountedWorldbook[];
    /**
     * 該 NPC 專屬 API 覆蓋；不設或 baseUrl 為空則回落查手機 App 的共用設定（跟真人聯繫人的
     * 關係對話共用同一組）。字段形狀跟 CharacterProfile.chatApi 一致。
     */
    chatApi?: {
        baseUrl: string;
        apiKey: string;
        model: string;
    };
    /**
     * 輕量記憶（舊資料）：NPC 第一人稱的條列記憶。搬成配角時寫進角色的記憶（utils/npcMigration.ts），
     * 整理它的程式已經拿掉（plans/npc-cleanup.md）。
     */
    memory?: string;
    memoryUpdatedAt?: number;
    /** 群聊自動整理的水位：groupId → 已經整理進記憶的最後一條群消息 id */
    memoryGroupMarks?: Record<string, number>;
    /**
     * 這個 NPC 認識的是哪一個你（多身份隔離 2c，見 plans/multi-persona-isolation-design.md）：身份卡 id，
     * 或 REAL_IDENTITY_PERSONA_ID。不設 = 自動：看它關係清單裡的角色大多認識哪一個你，推不出來就是全域默認。
     * 「跟你的關係」（targetId 'user'）說的就是這個身份。解析走 utils/userPersona.ts 的 personaKeyForNpc。
     */
    knownPersonaId?: string;
    /**
     * 搬成配角的時間（關係線第 6 批，utils/npcMigration.ts）：有值就是已經搬到角色表（id 照舊），
     * 這筆只留著當備份，不再列進 NPC 清單、不再搬第二次。
     */
    migratedToCharAt?: number;
    createdAt: number;
    updatedAt: number;
}

export interface GroupProfile {
    id: string;
    /** 這個群用哪份預設（meeting_presets 的 id）；'builtin'＝內建；不設＝跟預設 App 的「群聊」場景預設。解析走 resolveGroupPresetId（plans/preset-library.md 第 3b 批） */
    presetId?: string;
    name: string;
    members: string[];
    avatar?: string;
    createdAt: number;
    /** 群公告：群主填寫，顯示在群聊頂部橫幅，也會注入群聊 system 提示詞讓角色知道。 */
    announcement?: string;
    /** 群聊公共話題盒：由熱區以前的群消息總結而成，所有成員共享、可編輯/刪除。 */
    topicBoxes?: GroupTopicBox[];
    /** 公共話題盒已覆蓋到的最後一條群消息 ID；僅用於防止重複成盒，不與任何角色私聊水位混用。 */
    archivedThroughMessageId?: number;
    /** 公共話題盒整理模式：auto 滿閾值自動成盒；manual 只累計，用戶手動觸發。默認 auto。 */
    topicArchiveMode?: 'auto' | 'manual';
    /** 熱區以前累計幾條就成一盒（utils/groupChat/topicBoxes.ts 的 groupTopicSettings，不設默認 50，10～200）。 */
    topicArchiveThreshold?: number;
    /**
     * 最近幾條留原文（不整理成話題盒的熱區）。不設默認 80。
     * 私聊裡的「近期群活動」看得到所有還沒成盒的群聊（熱區＋待整理，最多熱區＋成盒條數），
     * 成了盒就靠送進私聊的話題盒卡片，中間沒有角色看不到的空檔。
     */
    privateContextCap?: number;
    /**
     * 群提示詞裡每個成員"私聊+群聊合併時間線"的條數上限（合併排序後取末 N 條）。
     * 不設默認 40。這條時間線是角色群聊表現與私聊感情銜接的關鍵上下文。
     */
    memberTimelineCap?: number;
    /**
     * 舊欄位：導演模式一輪最多幾「條」（發言人次）。2026-11-16 起改用 roundBubbles，
     * 只在沒存過 roundBubbles 的舊群拿來換算（×2，utils/groupChat/prompts.ts 的 groupRoundBubbles）。
     */
    maxRoundMessages?: number;
    /**
     * 一輪最多幾個氣泡（4～16，不設默認 10）。導演模式照這個排；各自發言的出場表拍數也從這裡推。
     * 冷場時允許只回 1～2 個，這裡只管上限。
     */
    roundBubbles?: number;
    /**
     * 群回覆生成模式：director = 一次調用生成整輪（默認，快、省 token）；
     * roundRobin = 每位成員單獨調用一次 API，按成員順序逐個發言（更真實、防串號，token ≈ 成員數倍）。
     */
    replyMode?: 'director' | 'roundRobin';
    /**
     * 成員獨立氣泡：true = 每位成員的氣泡用其私聊 bubbleStyle 主題的 AI 側；
     * false/undefined = 全員統一（現狀白色）。
     */
    memberBubbleIndependent?: boolean;
    /** 用戶在本群的氣泡主題 id（預設或 customThemes，取 user 側）；undefined = 現狀紫色 */
    userBubbleThemeId?: string;
    /** 群聊白框自定義 CSS（.sully-chat-* 鉤子），與私聊 char.chromeCustomCss 同機制 */
    chromeCustomCss?: string;
    /** 群提示音（未綁定白框時的獨立存儲）；綁定時以 chromeCustomCss 裡的 @sully-sound 註釋為準 */
    chatSound?: { src: string; volume?: number };
    /** 提示音是否綁定進白框 CSS（跟著白框分享碼走） */
    chatSoundBound?: boolean;
    /** 這個群用的裝扮模板（plans/decoration-app.md 第 5 節）：只寫群吃得到的白框 CSS、提示音、我的氣泡 */
    decorationTemplateId?: string;
    /** HTML 模塊模式：開啟后角色可輸出 [html] 卡片 */
    htmlModeEnabled?: boolean;
    /** HTML 模式自定義提示詞（追加在內置提示詞之後） */
    htmlModeCustomPrompt?: string;
    /**
     * 隱身圍觀模式：開啟後用戶消息不會進入餵給 AI 的群聊歷史——角色們以為群裡只有彼此，
     * 可以聊平時不會讓用戶知道的事，也不會主動搭理/回應/私聊用戶，除非話題本來就會自然提到這個人。
     * 用戶自己發的消息仍會存檔、顯示在自己屏幕上，只是 AI 端看不到、也永遠不會回應。
     */
    userLurkMode?: boolean;
    /**
     * 角色可以退群：開啟後 AI 會被教 [[ACTION:LEAVE_GROUP]] 語法，可在覺得合適時（劇情需要、
     * 關係破裂等）自己退出這個群。不設默認關閉——不開就不教這個語法，AI 無從觸發。
     * 退群不刪歷史消息，只從 members 裡摘掉；群裡會落一條 role:'system' 的退群公告消息。
     * 群裡至少留 2 位成員，跟手動移除成員的下限一致。
     */
    allowMemberLeave?: boolean;
    /**
     * 私下找人（plans/side-messages.md）：「成員可以私下找你」。**沒設＝關**（2026-12-15 起，以前沒設＝開）：
     * 開＝false、關＝true，讀寫一律 utils/sideRate.ts 的 sideSwitchOn／sideSwitchValue
     */
    sidePrivateOff?: boolean;
    /** 「成員之間可以私訊」，同上（沒設＝關；要開關係線預覽才有角色私聊） */
    sideDmOff?: boolean;
    /** 「成員可以私下找你」多常：百分比 10～100（沒設＝30），每一輪擲一次（utils/sideRate.ts） */
    sidePrivateRate?: number;
    /** 「成員之間可以私訊」多常：同上 */
    sideDmRate?: number;
    /**
     * 群主：純標記/人設頭銜，不帶任何實際權限——不會門控任何功能開關或操作。
     * 會寫進群聊 system 提示詞讓角色知道"這位是群主"，添一點角色扮演的真實感。
     * 值是某位成員的 charId，或 sentinel 'user'（用戶自己當群主，跟紅包 direct 目標同一套 sentinel）；
     * 不設 = 沒有群主。
     */
    ownerId?: string;
    /**
     * 被禁言的角色 id 列表：這些角色不參與生成——導演模式裡既不進角色檔案上下文，
     * 也不進 dispatch 的 memberIds（萬一 AI 還是給它們編了台詞，會被靜默丟棄）；
     * 輪詢模式直接跳過它們的回合，不發起調用。跟"退群"的區別是禁言可逆、角色還在
     * members 名單裡，只是這陣子不出聲，隨時可以在群成員管理裡解除。
     */
    mutedMemberIds?: string[];
    /**
     * NPC 正式成員（神經鏈接「NPC」分頁的 NPCProfile.id，路線圖第 5 項 A）。故意不放進 members：
     * members 有十幾處背景邏輯在讀、都假設是 CharacterProfile。NPC 只在群聊生成時被當成員，
     * 見 utils/groupChat/npcMembers.ts。禁言沿用 mutedMemberIds。
     */
    npcMemberIds?: string[];
    /**
     * 這個群現在幾點（2026-12-24，utils/groupChat/groupClock.ts）：跟著誰的時間。
     * 沒設＝自動跟著成員跟你私聊的時鐘；成員 id＝跟著那位；'own'＝用下面的 `time`（沒有 `time`＝照現實）。
     * 舊資料只有 `time`、沒有 `timeFrom` 的算自己設。
     */
    timeFrom?: 'own' | string;
    /** 自己設的時間（真實／自定義 × 流動／靜止，能跳轉）；自定義照你那張卡所在地的牆上時間填 */
    time?: DateStoryTime;
}

export interface GroupTopicBox {
    id: string;
    groupId: string;
    title: string;
    summary: string;
    sourceStartMessageId: number;
    sourceEndMessageId: number;
    messageCount: number;
    participants: string[];
    /** 成盒當時收到私聊卡片的成員；成員之後退群，編輯/刪除仍能同步其舊卡片。 */
    deliveredMemberIds?: string[];
    createdAt: number;
    updatedAt: number;
}

export interface CharacterExportData extends Omit<CharacterProfile, 'id' | 'memories' | 'refinedMemories' | 'activeMemoryMonths' | 'impression' | 'groupId'> {
    version: number;
    type: 'sully_character_card';
    embeddedTheme?: ChatTheme;
}

/** 固定台詞（神經鏈接 · 對話範例底下）：同人卡的經典對白要一字不改。 */
export interface FixedLine {
    id: string;
    /** 對方說了這句（簡繁、標點、空白不計）才觸發；不填是招牌台詞，一直帶著。 */
    trigger?: string;
    /** TA 要原樣說出的話。 */
    reply: string;
}

/** 「AI 幫我回覆」：替用戶想回覆草稿（聊天設定 · Scenario）。 */
export interface ReplyDraftSettings {
    enabled: boolean;
    /** 草稿句首可以帶一個全形括號的動作／神態；關掉只出說出口的話。 */
    withActions?: boolean;
}

export interface UserProfile {
    name: string;
    avatar: string;
    bio: string;
    /** 真實身份的別名（本名、綽號、英文名…，最多 8 個；plans/character-identity-fields.md 第 3 批）。身份卡各有各的；角色寫別名也認得出是你 */
    aliases?: string[];
    /** 真實身份的性別，選填，跟身份卡的 UserGender 是同一套枚舉 */
    gender?: UserGender;
    /** 生日 'MM-DD' 或 'YYYY-MM-DD'、國籍（plans/profile-basics.md）；身份卡各有各的，跟著卡走 */
    birthday?: string;
    nationality?: string;
    /** 真實身份的補充設定（介面上一格；讀一律走 utils/personaSetting.ts 的 personaExtraSetting） */
    customSetting?: string;
    /** 舊的「其他補充」：2026-11-19 併進補充設定，編輯頁存檔時清掉；舊資料還可能有字，讀的時候接在後面 */
    otherDetails?: string;
    /** 生圖用的參考圖（鎖臉）和外觀提示詞，結構跟角色的 imageGenCharConfig 一樣；見面「拍下這一刻」用。身份卡各有各的 */
    imageGenConfig?: CharacterProfile['imageGenCharConfig'];
    /** 真實身份的聲音（私聊發語音條用，plans/user-voice.md）；身份卡各有各的 */
    voiceProfile?: CharacterProfile['voiceProfile'];
    /** 真實身份的所在地（IANA 時區 id，plans/time-system.md 第 2c 節）；身份卡各有各的；沒設＝跟設備 */
    timezone?: string;
    /** 所在地（plans/location-weather.md）：locationCity 是查天氣用的真實城市，locationName 是給角色看的地名（選填，沒填就用城市；架空世界用）。真實身份自己的；都沒填就用設置 → 實時感知的城市 */
    locationCity?: string;
    locationName?: string;
    /** 真實身份的行程提示詞（plans/calendar.md 第 3 批） */
    schedulePrompt?: string;
    /** 真實身份的自動生成（plans/calendar.md 第 5 批） */
    scheduleAuto?: ScheduleAutoConfig;
    /** 行事曆「突發事件」的全局設定（plans/schedule-incidents.md）；沒設＝沒開 */
    scheduleIncidents?: ScheduleIncidentSettings;
    /** 分角色聊天頭像（檔案 App 設置）：charId → 頭像（http(s) URL 或 data:image）。
     *  私聊裡「你」的頭像取 perCharAvatars[charId] || avatar（上面的整體頭像作宏觀默認）；
     *  群聊/其他場合仍用整體頭像。刪角色留下的孤兒鍵無害，讀取端永遠按當前 charId 取。 */
    perCharAvatars?: Record<string, string>;
    /**
     * 用戶本人接入「彼方」的狀態：捏的 chibi、此刻所在房間、在幹嘛。可隨時改。
     * enabled=false（登出）時，聊天裡給角色的"用戶在彼方"提示詞隨之消失。
     */
    vrState?: UserVRState;
    /** 身份卡：同一個人維護的多套角色扮演身份（名字/頭像/簡介）。 */
    personas?: UserPersona[];
    /** 身份卡之間的連結（同一世界／小號），兩兩設，見 plans/persona-line-batch4.md、utils/personaLinks.ts */
    personaLinks?: PersonaLink[];
    /**
     * 當前生效的身份卡 id；undefined/找不到 = 用上面這份「真實身份」。
     * 只是外顯裝扮——好感度/記憶/關係不跟著身份卡分開算，角色始終認得是同一個人。
     * 這是「全域默認」——某個角色在 perCharPersonaIds 裡指定了別的身份卡時，那個角色不看這個。
     */
    activePersonaId?: string;
    /**
     * 分角色身份指定（檔案 App「分角色身份指定」）：charId → 身份卡 id，或 utils/userPersona.ts
     * 的 REAL_IDENTITY_PERSONA_ID（強制這個角色始終用「真實身份」，不管全域默認是哪張卡）。
     * 沒有這個角色的鍵 = 跟全域默認（activePersonaId）走。解析統一走
     * utils/userPersona.ts 的 resolveUserProfileForChar()，不要在別處手拼這段優先級邏輯。
     * 刪角色/刪身份卡留下的孤兒鍵無害，讀取端會自動回落到全域默認。
     */
    perCharPersonaIds?: Record<string, string>;
    /**
     * 世界預設身份（檔案 App「分世界身份指定」）：神經鏈接的角色分組 id（CharacterGroup.id）→
     * 身份卡 id，或 REAL_IDENTITY_PERSONA_ID。分組裡的角色沒在 perCharPersonaIds 單獨指定時用這張；
     * 優先級：角色自己指定 > 世界預設 > 全域默認。解析同樣走 resolveUserProfileForChar()（要傳角色本身）。
     */
    perWorldPersonaIds?: Record<string, string>;
    /**
     * 群聊身份指定（檔案 App「分角色身份指定」）：groupId → 身份卡 id，或
     * utils/userPersona.ts 的 REAL_IDENTITY_PERSONA_ID。跟 perCharPersonaIds 是兩個
     * 獨立的 map（群聊沒有 perCharAvatars 那層——群聊頭像本來就一直用整體默認，不因為
     * 這個字段變），鍵是 groupId 不是 charId。解析統一走 resolveUserProfileForGroup()。
     * 沒有這個群的鍵 = 跟全域默認（activePersonaId）走。
     */
    perGroupPersonaIds?: Record<string, string>;
    /**
     * 群裡在場的身份（關係線第 5 批，plans/persona-line-batch5.md）：groupId → 身份鍵陣列。
     * [] = 旁觀（群裡沒有你）；沒有這個群的鍵 = 照舊自動一張（perGroupPersonaIds > 成員多數 > 全域），
     * 群上還開著舊的 userLurkMode 就是旁觀。解析走 utils/groupChat/presence.ts 的 presentPersonaKeys。
     */
    groupPresence?: Record<string, string[]>;
    /**
     * 「先加好友才能對話」：沒設＝開。開著時點一個還不認識現在這張卡的角色會先跳加好友頁（頁面上也能直接聊）；
     * 關掉就直接認識、直接聊。見 utils/friendRequest.ts 的 strangerAction。
     */
    friendRequestRequired?: boolean;
    /**
     * 「陌生人與小號：角色可以主動來加你」（plans/new-friends.md）：沒設＝開。關著＝誰都不來：
     * 新的申請不排、已經排著的先擱著不出現。判斷走 utils/newFriends.ts 的 strangerAddsOn。
     */
    strangerAddsEnabled?: boolean;
    /**
     * 陌生人與配角多久來加你一次（plans/new-friends.md 第 3 批）：頻率、兩種來源、下一次什麼時候。
     * 讀一律走 utils/strangerFriend.ts 的 strangerAddsSettings（沒設＝偶爾、兩種來源都開）。
     */
    strangerAdds?: StrangerAddsSettings;
    /**
     * 預設 App 的「場景預設」（plans/preset-library.md）：場景 → 預設 id，或 'builtin'（內建）。
     * 角色沒自己選的就跟這裡；這裡也沒設就是內建。見 utils/presetBinding.ts。
     */
    presetSceneDefaults?: Partial<Record<'chat' | 'group' | 'call' | 'date' | 'story', string>>;
    /**
     * 多角色同場畫面的場景身份（多身份隔離 2d）：場景 → 身份卡 id / REAL_IDENTITY_PERSONA_ID。
     * 'vrworld'（彼方，你的分身只有一個）；遊戲的身份存在那一局上。舊資料可能還有 'spark'（Spark 已刪），讀不到就是了。
     * 不設 = 自動：在場角色最多人認識的那個你。解析走 utils/userPersona.ts 的 personaKeyForScene。
     */
    scenePersonaIds?: Record<string, string>;
    /**
     * Real Balance 錢包（Chat 主頁「主頁」欄卡片）：用戶全局的一個模擬錢包，
     * 不跟任何角色綁定。undefined = 還沒打開過，首次進「主頁」欄時
     * utils/realBalance.ts 的 ensureRealBalanceState() 負責生成初始狀態並寫回來。
     * 跟 utils/db.ts 的 BankTransaction/存錢罐遊戲是兩套完全獨立的帳本，不要混。
     */
    realBalance?: RealBalanceState;
    /**
     * 「用戶自己的朋友圈」互動設定（個人檔案 → 朋友圈互動）：誰會自動發帖、發帖間隔、評論／點讚頻率。
     * 角色自己的朋友圈（角色視角）在「查手機 → 軌跡 → Moments」，不看這份。
     * 讀取一律走 utils/momentsSettings.ts 的 normalizeMomentsSettings()，缺欄位補預設值。
     */
    momentsSettings?: MomentsInteractionSettings;
    /** 朋友圈頁頂的封面圖（blobref 令牌），不設用預設漸層 */
    momentsCover?: string;
    /** 朋友圈頁頂名字下面那行格言，選填 */
    momentsMotto?: string;
}

/** 私聊拉黑：by 是誰拉黑誰（'user' = 用戶拉黑角色，'char' = 角色拉黑用戶）。 */
export interface ChatBlockState {
    by: 'user' | 'char';
    since: number;
    /** 角色拉黑時說的原因（角色自己記得為什麼） */
    reason?: string;
    /** 角色拉黑時：下一次「要不要解除」的判斷時刻 */
    reconsiderAt?: number;
    /** 用戶拉黑角色時：角色下一次試著從臨時會話傳話的時刻（見 utils/tempChat.ts） */
    tempNextAt?: number;
}

/** 臨時會話的上限：雙方每天各幾次、每次最多幾個字。 */
export interface TempChatLimits {
    daily: number;
    maxChars: number;
}

export interface ChatBlockPeriod {
    by: 'user' | 'char';
    since: number;
    until: number;
    reason?: string;
}

export type CharBlockCooldown = 'short' | 'normal' | 'long';

/** 見 UserProfile.momentsSettings。數值欄位的範圍和預設值在 utils/momentsSettings.ts。 */
export interface MomentsInteractionSettings {
    /** 總開關：角色（主角、配角）會不會在背景自動發朋友圈。預設關，免得一接上就開始花 API。 */
    autoPostEnabled: boolean;
    /** 清單裡被關掉的角色 id。存「關掉的」而不是「開著的」，新加的角色預設可以發。 */
    disabledPosterIds: string[];
    /** 清單裡被關掉「按讚留言」的角色 id：不會自己去別人的動態底下按讚、留言（自己的動態底下照樣回）。同樣存「關掉的」。 */
    disabledReactorIds: string[];
    /** 主角兩次自動發帖之間最短、最長等多久（小時）；實際在這個區間裡隨機。 */
    minPostIntervalHours: number;
    maxPostIntervalHours: number;
    /** 主角看到一篇動態後留言、按讚的機率（0–100）。 */
    commentProbability: number;
    likeProbability: number;
    /**
     * 配角自己一組（2026-11-26，Liora 定：舊的 NPC 那組改成配角的，配角發文、互動都比主角少一點）。
     * 舊存檔的 npc* 讀進來時當成這組的值（utils/momentsSettings.ts 的 normalize），之後只存這組。
     */
    supportingMinPostIntervalHours: number;
    supportingMaxPostIntervalHours: number;
    supportingCommentProbability: number;
    supportingLikeProbability: number;
    /** 發帖後第一則留言要等多久、之後每則留言間隔多久（秒）。 */
    firstCommentDelaySec: number;
    commentIntervalSec: number;
    /** 配角對動態產生互動前多等多久（分鐘）；作者回覆配角留言前等多久（秒）。 */
    supportingInteractionDelayMin: number;
    replyToSupportingDelaySec: number;
}

/** Real Balance 錢包旗下的一張銀行卡——跟 Real Balance 之間可以互轉，卡本身的餘額不計入 Real Balance。 */
export interface BankCard {
    id: string;
    name: string;
    /** 卡號後四位，純展示用 */
    lastFour: string;
    balance: number;
    color: 'gold' | 'graphite' | 'silver';
    createdAt: number;
}

/** Real Balance 流水的一條記錄——只記錄會改變 Real Balance 本身餘額的事件（銀行卡轉入/轉出、聊天轉帳等），
 *  銀行卡自己的餘額變動（比如開卡時的初始餘額）不算在內，因為那筆錢壓根沒經過 Real Balance。 */
export interface RealBalanceTransaction {
    id: string;
    /** 簡短標籤，如"初始餘額"/"轉入帳戶"/"轉出帳戶"/"轉帳給 XX"/"收到 XX 的轉帳" */
    label: string;
    /** 帶符號：正 = 入帳，負 = 出帳 */
    amount: number;
    /** 流水行的補充說明（卡名 + 完整金額等） */
    detail?: string;
    timestamp: number;
    /** 這筆交易結算後的 Real Balance 餘額，流水行直接顯示用，不用每次重新求和 */
    balanceAfter: number;
    /** 關聯的銀行卡（轉入/轉出帳戶時才有） */
    cardId?: string;
    /**
     * 這筆動的是哪個帳戶：undefined / 'cash' = 現金（Real Balance），其他 = 銀行卡 id。
     * 不是現金的那幾筆，balanceAfter 是那張卡結算後的餘額。舊流水沒有這欄，一律當現金。
     */
    accountId?: string;
    /** 分類（流水頁顯示用），舊流水沒有 */
    category?: FinanceFlowCategory;
    /**
     * 怎麼來的：manual = 流水頁手動 ＋；auto = 固定收支自動補記；ai = AI 生成的過去紀錄（**不動餘額**）；
     * 沒有 = 聊天聯動／互轉等系統記帳。見 plans/finance-wallet-design.md。
     */
    source?: 'manual' | 'auto' | 'ai';
}

export type FinanceFlowCategory =
    | 'salary' | 'income' | 'food' | 'shopping' | 'transport' | 'housing' | 'bills'
    | 'entertainment' | 'medical' | 'education' | 'social' | 'investment' | 'loan'
    | 'transfer' | 'other';

/** 每月固定日自動入帳／扣款（收入、定投、收租、交租、還款共用）。 */
export interface FinanceRecurring {
    /** 每月幾號（1–31；當月沒有這天就算月底） */
    dayOfMonth: number;
    /** 進出哪個帳戶：'cash' 或銀行卡 id */
    accountId: string;
    /** 最近一次自動記帳的月份 YYYY-MM；建立時設成「這個月已處理」，從下個到期日開始 */
    lastPostedMonth?: string;
}

export interface FinanceIncomeItem {
    id: string;
    name: string;
    kind: 'salary' | 'business' | 'yield' | 'other';
    /** 每月金額（固定）或大約金額（不固定） */
    amount: number;
    /** 有 = 每月固定入帳；沒有 = 不固定，不自動記帳 */
    recurring?: FinanceRecurring;
    note?: string;
}

/** 每月固定支出（生活費、電話費、保險…）；有 recurring 才會自動扣。 */
export interface FinanceExpenseItem {
    id: string;
    name: string;
    amount: number;
    recurring?: FinanceRecurring;
    note?: string;
}

export interface FinanceInvestmentItem {
    id: string;
    name: string;
    kind: 'stock' | 'fund' | 'gold' | 'collectible' | 'crypto' | 'other';
    /** 投入成本 */
    cost: number;
    /** 現值（算 Net Worth 用這個） */
    value: number;
    /** 定投：每月扣多少，扣了 cost 與 value 都加上去 */
    contribution?: FinanceRecurring & { amount: number };
    note?: string;
}

export interface FinanceLease {
    monthlyRent: number;
    deposit?: number;
    /** 租約到期 YYYY-MM-DD */
    leaseEnd?: string;
    /** 每月收租／交租 */
    recurring?: FinanceRecurring;
}

export interface FinancePropertyItem {
    id: string;
    name: string;
    /** own-live 自有自住；own-rent 自有出租（收租）；renting 租屋（交租） */
    mode: 'own-live' | 'own-rent' | 'renting';
    /** 自有時的價值；租屋不算 */
    value?: number;
    lease?: FinanceLease;
    note?: string;
}

export interface FinanceVehicleItem {
    id: string;
    kind: 'car' | 'motorcycle' | 'bicycle' | 'aircraft' | 'boat' | 'other';
    model: string;
    value: number;
    note?: string;
}

export interface FinanceLiabilityItem {
    id: string;
    name: string;
    kind: 'loan' | 'mortgage' | 'student' | 'credit' | 'other';
    /** 尚欠金額（正數） */
    owed: number;
    /** 每月還款；有 recurring 才會自動扣 */
    monthlyPayment?: number;
    /** 剩幾期（不填 = 不限期，還到 owed 歸零為止） */
    remainingTerms?: number;
    /** 信用卡額度 */
    creditLimit?: number;
    recurring?: FinanceRecurring;
    note?: string;
}

export interface FinanceOtherItem {
    id: string;
    name: string;
    value: number;
    note?: string;
}

/** 錢包的「總覽」那幾塊（現金、銀行卡仍在 RealBalanceState 本身）。 */
export interface FinanceBook {
    incomes: FinanceIncomeItem[];
    /** 2026-10 第三批加的；舊資料沒有，financeBook() 補空 */
    expenses: FinanceExpenseItem[];
    investments: FinanceInvestmentItem[];
    properties: FinancePropertyItem[];
    vehicles: FinanceVehicleItem[];
    liabilities: FinanceLiabilityItem[];
    others: FinanceOtherItem[];
}

export interface RealBalanceState {
    balance: number;
    cards: BankCard[];
    transactions: RealBalanceTransaction[];
    /** 總覽的各 block（2026-10 起）；舊錢包沒有，讀的時候用 utils/finance.ts 的 financeBook() 補空 */
    finance?: FinanceBook;
}

/**
 * 購物中心（apps/Chat.tsx 聊天工具欄裡的 mini-app，見 utils/shoppingMall.ts）。
 * 商品/外賣目錄是用戶自己維護的一份本地資料，獨立於帳號全局設置的導入導出——
 * 不進 utils/db.ts 的 exportSettings/importSettings 打包範圍，自己另有一套按分類的
 * 導入導出（跟世界書 apps/WorldbookApp.tsx 的按分組導入導出同一個路數）。
 * 購物、外賣各自一套分類/商品，用 kind 區分，存在同一對 IndexedDB store 裡。
 */
export type MallKind = 'shop' | 'food';

export interface MallCategory {
    id: string;
    kind: MallKind;
    name: string;
    /** 展示順序，小的排前面 */
    order: number;
}

export interface MallProduct {
    id: string;
    kind: MallKind;
    categoryId: string;
    name: string;
    price: number;
    /** 卡面圖標——純 emoji，沒有真圖片 */
    emoji: string;
    /** 商品/外賣詳情頁裡的說明文字 */
    detail?: string;
    /** 店鋪／品牌（2026-10 改版起）：商品列表上的一行小字，不分店鋪頁 */
    shop?: string;
    /** 列表上那一行短說明；沒有就退回 detail */
    summary?: string;
    /** 收藏（「我」裡的收藏清單） */
    favorite?: boolean;
    /** 📌 放進推薦（2026-10-06）：固定排在「推薦」最上面、不跟著每日輪換走，角色私聊裡也一定看得到 */
    pinned?: boolean;
    createdAt: number;
}

/**
 * 購物中心的一筆訂單（v75 mall_orders，見 plans/mall-redesign.md）。配送狀態不存，
 * 全照 paidAt 算（utils/mallOrders.ts 的 mallOrderProgress），不跑後台。
 * items 是下單那一刻的快照，商品庫之後怎麼改都不影響。
 */
export interface MallOrder {
    id: string;
    kind: MallKind;
    items: { name: string; price: number; qty: number; emoji?: string; shop?: string }[];
    total: number;
    /** 給收件人的留言 */
    note?: string;
    /** 誰下的單：用戶自己，或角色主動送 */
    buyer: 'user' | 'char';
    /** 收件人：用戶自己，或某個角色 */
    recipient: 'user' | 'char';
    /** 誰付錢：代付請求是角色付 */
    payer: 'user' | 'char';
    /** 牽涉到的角色（給 TA、TA 送的、請 TA 付）；完全給自己、跟角色無關的單沒有 */
    charId?: string;
    /** 下單當下的角色名快照（角色之後改名或刪了，訂單照樣看得懂） */
    charName?: string;
    createdAt: number;
    /** 付款時間＝配送起算點；代付還沒付就沒有 */
    paidAt?: number;
    /** 代付被拒＝取消 */
    cancelledAt?: number;
    /** 卡片落在哪條私聊線（utils/chatLine.ts 的 lineKey；羈絆的禮物圖鑑照它分線）。舊單沒有，圖鑑第一次讀時照卡片補上 */
    lineKey?: string;
}

/** 身份卡/真實身份的性別選項，純展示 + 會發給 AI，跟 SimGender（彼方小人）是兩套獨立的枚舉。 */
export type UserGender = '男' | '女' | '保密' | '二次元' | '其他';

/** 身份卡之間的連結（plans/persona-line-batch4.md）。kind 是 alt 時 a 是本來的身份、b 是小號。 */
export interface PersonaLink {
    id: string;
    kind: 'sameWorld' | 'alt';
    a: string;
    b: string;
    /** 同一世界的雙向稱呼：a 是 b 的「姊姊」（aToB）、b 是 a 的「妹妹」（bToA）。都可以不填 */
    aToB?: string;
    bToA?: string;
    createdAt: number;
}

/** 一次加好友：送的招呼、他通過沒有、回的那句話。 */
export interface FriendRequestRecord {
    at: number;
    greeting: string;
    accepted: boolean;
    reply?: string;
}

/** 角色的小號來加你好友（關係線第 7 批 7c）。 */
export interface AltFriendRequest {
    /** 加的是哪張卡（本人當時那條線的你） */
    personaKey: string;
    greeting: string;
    /** 什麼時候到；之前你看不到 */
    at: number;
    status: 'pending' | 'accepted' | 'rejected' | 'blocked';
    /** 你拒絕過幾次（不冷卻，要不要再來照它的性格） */
    rejectCount?: number;
    /** 上一次被拒時的招呼 */
    lastRejectedGreeting?: string;
    decidedAt?: number;
}

/** 不是小號的角色來加你（新的朋友第 3 批）：形狀跟 AltFriendRequest 同一套，多上帝視角的由頭和來源 */
export interface IncomingFriendRequest {
    /** 加的是哪張卡 */
    personaKey: string;
    greeting: string;
    /** 上帝視角：為什麼來加你（你看得到，TA 不會說出這一句） */
    reason: string;
    /** seen：世界裡本來就有、還不認識這張卡的人；new：AI 照世界新生的路人 */
    source: 'seen' | 'new';
    /** auto：照頻率自己來的；manual：你在新的朋友頁叫來的 */
    trigger?: 'auto' | 'manual';
    /** 什麼時候到；之前你看不到 */
    at: number;
    status: 'pending' | 'accepted' | 'rejected' | 'blocked';
    rejectCount?: number;
    lastRejectedGreeting?: string;
    decidedAt?: number;
}

/** 陌生人與配角多久來加你一次（新的朋友第 3 批） */
export interface StrangerAddsSettings {
    /** off：不自己來（你還是可以叫）；rare 偶爾；sometimes 有時；often 常常。沒設＝rare */
    frequency?: 'off' | 'rare' | 'sometimes' | 'often';
    /** 世界裡不認識你的人會來（沒設＝開） */
    seen?: boolean;
    /** AI 新生的路人會來（沒設＝開） */
    fresh?: boolean;
    /** 下一次自己來的時間（第一次看到時才排，不會一打開就來） */
    nextAt?: number;
    lastAt?: number;
}

/** 本人在每日總結之後想過的結果（新的朋友第 2 批） */
export interface AltThought {
    at: number;
    /** 照哪一筆每日總結想的（同一筆只想一次） */
    memoryId: string;
    /** 那筆總結的日期 */
    date: string;
    /** 那條線的你 */
    personaKey?: string;
    /** 心裡話（上帝視角看得到） */
    thought: string;
    /** 開了哪個小號（名字） */
    opened?: string;
    /** 用哪幾個小號（再）加你 */
    added?: string[];
}

/** 角色對一條小號連結的認知。沒有這筆＝不知道。 */
export type AltKnowledge =
    /** 一直都知道（建連結時勾的、或在角色那邊改的設定） */
    | { state: 'known'; since: number }
    /** 讓他發現（revealed）／他察覺、你承認（admitted） */
    | { state: 'discovered'; at: number; how: 'revealed' | 'admitted' }
    /** 他懷疑過、你否認了 */
    | { state: 'denied'; at: number; times: number };

export interface UserPersona {
    id: string;
    name: string;
    avatar: string;
    bio: string;
    /** 這張身份卡的別名（最多 8 個）；跟角色的 aliases 同一套整理規則（utils/charIdentity.ts） */
    aliases?: string[];
    gender?: UserGender;
    /** 生日、國籍（plans/profile-basics.md）；卡沒填就沒有，不借真實身份的 */
    birthday?: string;
    nationality?: string;
    /** 補充設定（介面上一格；讀一律走 utils/personaSetting.ts 的 personaExtraSetting） */
    customSetting?: string;
    /** 舊的「其他補充」：2026-11-19 併進補充設定，編輯頁存檔時清掉；舊資料還可能有字，讀的時候接在後面 */
    otherDetails?: string;
    /** 這張身份卡的長相（生圖參考圖＋外觀提示詞）；同一世界裡不同身份卡是不同的人，不跟真實身份共用 */
    imageGenConfig?: CharacterProfile['imageGenCharConfig'];
    /** 這張身份卡的聲音（私聊發語音條用，plans/user-voice.md）；結構跟角色的 voiceProfile 一樣 */
    voiceProfile?: CharacterProfile['voiceProfile'];
    /** 這張身份卡的所在地（IANA 時區 id，plans/time-system.md 第 2c 節）：算你跟角色的時差用；沒設＝跟設備 */
    timezone?: string;
    /** 所在地（plans/location-weather.md）：locationCity 是查天氣用的真實城市，locationName 是給角色看的地名（選填，沒填就用城市；架空世界用）。跟著卡走，不借真實身份的 */
    locationCity?: string;
    locationName?: string;
    /** 行程提示詞（plans/calendar.md 第 3 批）：AI 照這張卡生成你的日程時多帶的一段 */
    schedulePrompt?: string;
    /** 自動生成（plans/calendar.md 第 5 批）；身份卡只有本機那條路 */
    scheduleAuto?: ScheduleAutoConfig;
    createdAt: number;
    updatedAt: number;
}

export interface UserVRState {
    title?: string;
    titleRevision?: string;
    /** 是否接入彼方（登出後不再向角色注入"用戶在彼方"提示） */
    enabled: boolean;
    /** 用戶此刻把自己掛在哪個房間 */
    currentRoom?: VRRoomId;
    /** 用戶自己寫的"在彼方幹嘛"，會注入聊天提示詞 + 廣播成行為卡片 */
    activity?: string;
    /** 最近一次更新時間 */
    updatedAt?: number;
    /** 默認關閉；開啟後，在 SAR 中的角色才可以反向給用戶裝載模塊。 */
    allowCharacterModules?: boolean;
    /** 角色裝在用戶身上的臨時模塊（5 次成功交互 + 3 次退場穩定）。 */
    sarModule?: SARModuleRuntimeState;
    /** 用戶在彼方里的 chibi 形象（同角色 chibi 結構，來自 mode="user" 的捏人器） */
    chibi?: {
        img: string;
        state?: any;
        scale?: number;
        offsetY?: number;
        flip?: boolean;
    };
}

export interface Toast {
    id: string;
    message: string;
    type: 'success' | 'error' | 'info';
}

export interface XhsStockImage {
    id: string;
    url: string;           // 圖床URL (must be public https)
    tags: string[];        // 標籤 e.g. ['美食','咖啡','下午茶']
    addedAt: number;       // timestamp
    usedCount: number;     // 被使用次數
    lastUsedAt?: number;   // 上次使用時間
}

/** 資料庫的一張圖給誰用：所有角色共用、某幾個世界（神經鏈接分組）的角色、或指定幾個角色 */
export type LibraryGenKind = 'solo' | 'group' | 'object' | 'scenery';

export type LibraryAccess =
    | { mode: 'all' }
    /** 只有我：角色都不能用、不列給角色（plans/library-generate-redesign.md） */
    | { mode: 'none' }
    | { mode: 'worlds'; worldIds: string[] }
    | { mode: 'chars'; charIds: string[] };

export interface GalleryImage {
    id: string;
    charId: string;
    url: string;
    timestamp: number;
    /** 原圖來自聊天時指向消息主鍵；相冊與收藏只關聯，不再複製第三份圖片。 */
    sourceMessageId?: number;
    /** 這張圖是誰發的；缺省＝'user'（老數據全是用戶發的照片，相冊最初只收這類）。
     * 'char' 是角色自己生成發出的（SEND_PHOTO），沒有"用戶發的照片"這個前提，
     * 相冊詳情頁的"讓角色點評這張照片"功能只對 'user' 的圖有意義，char 的圖要跳過。 */
    sender?: 'user' | 'char';
    /** 從哪裡來的；缺省＝聊天（用戶傳的或角色傳的）。'date_moment'＝見面「拍下這一刻」、
     * 'upload'＝在資料庫自己上傳的、'generated'＝在資料庫生成的（這兩種 charId 是空字串）、
     * 'collab'＝從協同文件櫃歸檔過來的（charId 是那個協同窗口的角色） */
    origin?: 'date_moment' | 'upload' | 'generated' | 'collab';
    /** 照片還是文件；沒寫＝照片。文件不進照片格子、也不列給角色當照片傳 */
    kind?: 'image' | 'file';
    /** 文件（或從協同歸檔的圖）：檔名、類型、大小；collabAssetId 認「這份已經歸檔過」 */
    file?: { name: string; mime: string; size: number; collabAssetId?: string; sessionTitle?: string };
    /** 在資料庫生成的：當時的類型、送出去的提示詞、照片裡有誰（角色 id，'user'＝你）、鎖了幾張臉 */
    generation?: { kind: LibraryGenKind; prompt: string; subjects: string[]; locked: number; wanted: number };
    /** 寫給角色看的描述：角色「知道」這張圖，靠的就是這段（plans/asset-library-design.md） */
    description?: string;
    /** 誰能用；沒寫＝原本那個角色（charId），舊相簿的圖都是這樣 */
    access?: LibraryAccess;
    /**
     * 關係線：從私聊、見面存進來的，記下是角色跟哪張身份卡那條線上拿到的（沒有＝主線）。
     * 照片還是角色的（記憶只有一份），只是在別條線上列給角色看時會標清楚是在哪邊拿到的。
     */
    personaKey?: string;
    review?: string;
    reviewTimestamp?: number;
    savedDate?: string; // YYYY-MM-DD format
    chatContext?: string[]; // Recent chat messages at time of save
}

export interface StickerData {
    id: string;
    url: string;
    x: number;
    y: number;
    rotation: number;
    scale?: number; 
}

export interface DiaryPage {
    text: string;
    paperStyle: string;
    stickers: StickerData[];
    /** 寫下（最後一次改）的時間；舊資料沒有（plans/bond-batch3.md 1.1） */
    writtenAt?: number;
    /** 發布的時間；沒有＝草稿，只有作者自己知道。舊資料沒有 writtenAt 也沒有這格的，有字就算已發布 */
    publishedAt?: number;
    /** 誰產生的：你自己寫、請 TA 寫、TA 主動寫 */
    createdBy?: 'user' | 'ai' | 'ai_scheduled';
    /** 你第一次改角色那頁、或請 TA 重寫之前的原文 */
    originalText?: string;
    revisedAt?: number;
    /** 你讀過角色這頁的時間 */
    seenAt?: number;
}

export interface DiaryEntry {
    id: string;
    charId: string;
    /** 掛在哪段關係（羈絆 bondIdForChar）；舊資料沒有＝這個角色主線那張卡的空間（utils/bond/diary.ts） */
    bondId?: string;
    date: string;
    userPage: DiaryPage;
    charPage?: DiaryPage;
    timestamp: number;
    isArchived: boolean;
    /** 角色回覆了的日記自動發到聊天后, 記錄那條 score_card 消息的 id, 用於後續 edit/delete 同步 */
    chatCardMessageId?: number;
    /** 標記這條日記是"自動同步聊天"時代產生的 (本次更新後新建的). 老日記 (字段未設)
     *  才會在列表裡看到手動歸檔按鈕. 防止用戶對已經在自動同步上的新日記再點歸檔造成重複. */
    autoSync?: boolean;
}

// ─── HANDBOOK / 手帳 (跨角色聚合·零負擔留痕本) ───
//
// 設計哲學（user 共識）:
//   - 主體是 user 自己的一天,LLM 讀今天跨角色聊天后用 user 的口吻替 ta 寫一份草稿
//     (user 不必模仿,後續會二次編輯)
//   - 即便 user 一天沒說話,生活系角色們也會"過自己的小生活",自動填一兩頁陪伴頁
//     (絕不能寫成 AI 捧場 / 等 user / 想 user)
//   - 反完美主義:留白即真實,不強制每天生成,不顯示連續天數,不做 streak
//   - 一日一 entry,id 直接是 'YYYY-MM-DD'
//
// Section / tag 模型留位但暫不在 UI 實裝(等 user 想清楚)。
export type HandbookPageType =
    | 'user_diary'       // LLM 代筆 user 第一人稱當日日記
    | 'character_life'   // 生活系角色今日的生活流(陪伴頁)
    | 'user_note'        // user 自己手寫/補充的一頁
    | 'free';            // 自由格式,未來擴展用

export interface HandbookPage {
    id: string;
    type: HandbookPageType;
    charId?: string;          // type=character_life 時綁定的角色
    title?: string;
    content: string;          // 主體文本(也是編輯/兜底渲染用)
    /**
     * 碎片化展示:LLM 生成時若返回 JSON 數組(社媒碎碎念體),解析出來存這裡。
     * 前端有 fragments 走 FragmentCollage 拼貼渲染,無則走 content 段落渲染。
     * user 編輯後會清空 fragments,回退到 content 段落形態。
     */
    fragments?: HandbookFragment[];
    paperStyle?: string;      // 'plain' | 'grid' | 'lined' | 'dot' | 'pink' | 'dark'
    tags?: string[];          // 預留:section/標籤(生理期/飲食/項目…),v1 不渲染
    generatedBy?: 'llm' | 'user';
    generatedAt?: number;
    excluded?: boolean;       // user 把這頁標記為不入冊
    isPinned?: boolean;
}

export interface HandbookFragment {
    id: string;
    text: string;             // 30~80 字社媒碎碎念體
    time?: string;            // 可選時段標籤,如 "上午 10 點" / "下午" / "10:23"
    // ─── v2 槽位元數據 (新版式才有) ─────────────────────
    /** 來自 LayoutTemplate 的槽 id */
    slotId?: string;
    /** 槽語義角色 — 渲染時按這個分發 */
    slotRole?: SlotRole;
    /** 誰寫的 — 'user' 或某 charId */
    authorKind?: 'user' | 'char';
    /** 若是反應型槽 (sticky-reaction), 引用的目標 slotId */
    refersTo?: string;
    /** 結構化數據 (todo / gratitude / mood-card 等需要) */
    payload?: SlotPayload;
}

/**
 * 結構化 slot 數據。普通文本槽不用,
 * 僅 todo/gratitude/mood-card/timeline-plan 這種"列表/打分"才填。
 */
export type SlotPayload =
    | { kind: 'todo'; items: { text: string; done?: boolean }[] }
    | { kind: 'gratitude'; items: string[] }
    | { kind: 'timeline'; items: { time: string; text: string; emoji?: string }[] }
    | { kind: 'mood'; rating: number; tag?: string }       // rating 1~5
    | { kind: 'photo'; src?: string; caption: string };   // src 由 user 貼, 也可暫缺

// ─── 單頁拼貼排版 ──────────────────────────────────────
//
// v2 設計 (2026-05): "版式優先"。先 roll 一份 layout template (pre-baked JSON),
// 它已包含每個槽的 {位置, 視覺角色, 字數預算, 可寫者} —— LLM 只填空,不排版。
// 角色按順序看到 "已填的槽 + 剩餘槽 + 自己人格", 選一個槽寫,或 pass。
//
// 舊的 'main'|'side'|'corner'|'margin' 仍然保留 (老數據回放兼容),
// 新版式用更語義化的 SlotRole, 渲染時按 role 分發到專門組件。
//
// 座標都用百分比,固定比例的紙面 → 任意尺寸下都不破。

/** v1 舊角色 — 僅為兼容歷史 entry 數據保留, 新版式不要再產出 */
export type LayoutRole =
    | 'main'        // 主區,大塊,正放或微旋轉
    | 'side'        // 側欄,中等尺寸
    | 'corner'      // 角落,小卡片,大旋轉
    | 'margin';     // 頁邊,極小尺寸,可以縱向

/**
 * v2 槽角色 —— 一個 role = 一種 "內容類型 + 視覺皮膚 + 寫作約束"。
 * Renderer 按 role 分發, prompt 按 role 出 hint。
 *
 * - hero-diary       主日記本體, 當天主敘事 (80~180 字)
 * - timeline-plan    時間表 / 今日計劃 (6~10 行)
 * - todo             待辦清單 (3~6 項)
 * - gratitude        今日感恩 / 三件好事 (3 項)
 * - mood-card        心情卡 + 評分 (20~50 字 + 1~5 ★)
 * - photo-caption    照片 + 短描述 (8~25 字, 圖由 user 貼)
 * - sticky-reaction  反應便籤 (15~50 字, char-only, 必須引用已填槽)
 * - corner-note      邊角獨白小字 (6~20 字)
 */
export type SlotRole =
    | 'hero-diary'
    | 'timeline-plan'
    | 'todo'
    | 'gratitude'
    | 'mood-card'
    | 'photo-caption'
    | 'sticky-reaction'
    | 'corner-note';

/** 誰能填這個槽 */
export type SlotAuthorKind = 'user' | 'char';

/**
 * 槽定義 —— template 裡的一個空位, 渲染時也是 placement 的擴展。
 * 比 v1 的 LayoutPlacement 多: charBudget / eligibleAuthors / slotRole / hint
 */
export interface SlotDef {
    /** 槽 id, 在一份 template 內唯一 */
    id: string;
    /** 視覺 + 內容類型 */
    slotRole: SlotRole;
    /** 字數預算 [min, max] —— 給 LLM, 也給渲染器估高度 */
    charBudget: [number, number];
    /** 誰能填: ['user'] / ['char'] / ['user', 'char'] */
    eligibleAuthors: SlotAuthorKind[];
    /** 給 LLM 的一句話目的 (作為 prompt hint) */
    hint: string;
    /** 位置 — 整頁百分比 */
    xPct: number;
    yPct: number;
    widthPct: number;
    /** 高度上限 (% of page) — 渲染器超出截斷, 估高用 */
    maxHeightPct: number;
    rotate?: number;             // 默認 0
    zIndex?: number;             // 默認 10
    /** 是否本頁 hero — 每頁 ≤ 1, 字號最大, 視覺權重最高 */
    isHero?: boolean;
    /** 視覺皮膚變體 (例: sticky-reaction 的便籤底色) */
    skinVariant?: string;
}

/** 一份預置版式 = 一組 SlotDef + 一些視覺裝飾 */
export interface LayoutTemplate {
    id: string;                  // 'plan-day' / 'reflective-day' / 'photo-day' / ...
    name: string;                // 中文顯示名
    /** 每頁 SlotDef 列表; index 0 = page 1, 1 = page 2 ... */
    pages: SlotDef[][];
    /** 推薦使用條件提示 (orchestrator 選模板用) */
    suitFor?: string;
    /** 默認紙張底紋: 'plain' | 'grid' | 'lined' | 'dot' */
    paperStyle?: string;
}

/** v2 placement —— LayoutPlacement 的擴展, 攜帶 slot 元數據。
 *  老數據沒有 slotRole 時, 渲染器走 v1 的 JournalFragmentCard。 */
export interface LayoutPlacement {
    pageId: string;             // 對應 HandbookPage.id
    fragmentId?: string;        // 對應 HandbookFragment.id;手寫整頁留空
    xPct: number;               // 0~100,左上角 x
    yPct: number;               // 0~100,左上角 y
    widthPct: number;           // 10~95,卡片寬度佔頁面百分比
    rotate: number;             // -10 ~ 10,角落可到 ±15
    zIndex: number;             // 越大越壓上面
    role: LayoutRole;           // v1 角色 (兼容)
    /** 該頁 hero — 字號最大、視覺最顯眼。每頁最多 1 個。 */
    isHero?: boolean;
    // ─── v2 字段 (新版式才有, 老數據為 undefined) ───
    /** 來自 template 的槽 id */
    slotId?: string;
    /** v2 語義角色 (有則按 SlotRole 分發渲染) */
    slotRole?: SlotRole;
    /** 高度上限 % */
    maxHeightPct?: number;
    /** 視覺變體 (跟隨 SlotDef.skinVariant) */
    skinVariant?: string;
}

export interface HandbookLayout {
    pageNumber: number;         // 一張紙,1-based;超量時可有 page 2
    placements: LayoutPlacement[];
    generatedAt: number;
    /** v2 版式來源 template id (用於重生成時複用相同 template) */
    templateId?: string;
}

// ─── HANDBOOK TRACKER（自定義健康/生活打卡引擎）───
//
// 設計:
// - Tracker = 用戶自定義的"打卡項"(生理期 / 飲食 / 喝水 / 心情 / 體重 / 服藥 / 自定義……)
// - 每個 Tracker 有 schema(字段定義),系統提供模板,user 可改可建
// - TrackerEntry = 某 tracker 在某天的一條打卡記錄,values 按 schema 存
// - 跟 HandbookPage 解耦:tracker 是結構化數據,page 是自由文本/碎片
//
export type TrackerFieldKind =
    | 'rating'       // 1~5 等級(滑塊 / emoji 選擇)
    | 'number'       // 數字(體重 / ml)
    | 'options'      // 多選 / 單選(經期流量:無/少/中/多)
    | 'photo'        // 一張圖(飲食拍照)
    | 'text'         // 一句話備註
    | 'boolean';     // 是/否(今天有沒有頭痛)

export interface TrackerField {
    key: string;                     // values 字典裡的 key
    label: string;                   // 顯示名("評分" / "備註" / "流量")
    kind: TrackerFieldKind;
    required?: boolean;
    /** rating: 1~max 整數;number: 自由數字 */
    max?: number;
    min?: number;
    unit?: string;                   // 'kg' / 'ml' / '小時'
    /** options 時的可選項 */
    choices?: { value: string; label: string; emoji?: string }[];
    placeholder?: string;
}

export interface Tracker {
    id: string;
    name: string;                    // "心情" / "經期" / "今天有沒有偏頭痛"
    icon?: string;                   // emoji 或 sticker 名
    color: string;                   // tab/標記 底色
    schema: TrackerField[];
    createdAt: number;
    updatedAt: number;
    /** 系統預設 vs 用戶自建（系統預設 user 可禁用但不可徹底刪除）*/
    isBuiltin?: boolean;
    /** 在月曆單元格上如何"一眼看到"今日 entry —— 默認顯示主字段值 */
    cellRenderField?: string;        // schema field key
    sortOrder?: number;              // 在 tab 列表裡的排序
}

export interface TrackerEntry {
    id: string;
    trackerId: string;
    date: string;                    // YYYY-MM-DD
    values: Record<string, any>;
    note?: string;
    createdAt: number;
    updatedAt: number;
}

// ─── 生活紀錄（「生活紀錄」App：生理期 / 藥盒 / 記帳 / 鍛鍊，plans/life-record.md）───
// 注意：內部標識用 LifeRecord，避開 PersonaSim 已佔用的「生活記錄 simLogs」概念。
// 記帳模塊的流水存 bank_transactions（舊存錢罐的表；銀行 App 2026-10 改成錢包之後讀的是 realBalance，
// 兩邊不是同一本帳）；角色代記的會額外落一條 module='expense' 的 LifeRecord（帶 bankTxId）以支撐卡片確認/否決回滾。

export type LifeRecordModule = 'period' | 'med' | 'expense' | 'exercise';

export interface LifeRecord {
    id: string;
    module: LifeRecordModule;
    /** period: 'start' | 'end'；med: 'taken'；expense: 'expense' | 'income'；exercise: 'session' */
    kind: string;
    date: string;              // YYYY-MM-DD（事件歸屬日）
    timestamp: number;
    /**
     * med:      { name, planId?, time?, dosage?, at?, note? }（time＝計劃排的時間、at＝真的吃的時間 HH:MM）
     * expense:  { amount, note }（真實流水在 bank_transactions，此處僅鏡像展示用）
     * exercise: { activity, duration?, at?, note? }
     * period:   { note? }
     */
    payload: Record<string, any>;
    /** 'user' = 用戶在生活紀錄 App 手動記錄；否則為代記角色的 charId */
    recordedBy: string;
    recordedByName?: string;
    /**
     * 卡片複核狀態（僅角色代記的記錄有意義；用戶手記直接 'confirmed'）：
     * active = 默認生效（用戶未點卡片）；confirmed = 用戶點了確認；
     * rejected = 用戶否決，不再計入注入摘要，且欠該角色一條反饋。
     */
    reviewStatus: 'active' | 'confirmed' | 'rejected';
    /** 否決後待注入給代記角色的一次性反饋標記，注入後清除 */
    pendingFeedback?: boolean;
    /** expense 專用：對應 bank_transactions 裡的流水 id（否決時回滾刪除） */
    bankTxId?: string;
    note?: string;
}

/**
 * 藥盒「計劃」：像設長期鬧鐘一樣只寫一次，每天按頻率派生"今日待服"
 * （打卡產生 module='med' 的 LifeRecord）。
 * - planKind 'longterm'：長期在服（保健品等），無期限；
 * - planKind 'course'：短期療程，startDate ~ endDate 之間才生效。
 * - intervalDays：服藥頻率，1=每天（默認）、2=每隔一天、3=每三天…
 *   錨點日取 startDate（無則取創建當天），按天數差取模判斷今天是否該吃。
 * 舊數據無這些字段 → 視為長期 + 每天，行為與舊版一致。
 */
export interface MedPlan {
    id: string;
    name: string;              // 藥名
    time: string;              // HH:MM
    dosage?: string;           // 劑量（"1粒" / "5mg"）
    note?: string;
    enabled: boolean;
    createdAt: number;
    planKind?: 'longterm' | 'course';
    intervalDays?: number;     // 默認 1（每天）
    startDate?: string;        // YYYY-MM-DD（course 必填；也作為 interval 錨點）
    endDate?: string;          // YYYY-MM-DD（course 專用，含當天）
    /** 手動順延：本來 from 那天該吃、改到 to，之後照 to 往下算（療程的結束日跟著往後） */
    postpones?: { from: string; to: string }[];
    /** 隔幾天吃一次的：那天沒打卡就自動順延到隔天，直到吃了為止；since 是打開開關那天，以前的不回頭算 */
    autoPostponeSince?: string;
}

/** 生活紀錄全局設置（單例 id='main'） */
export interface LifeRecordSettings {
    id: string;                // 'main'
    cycleLength?: number;      // 平均週期天數，默認 28
    periodLength?: number;     // 平均經期天數，默認 5
    /**
     * 全局隱藏的模塊（生活紀錄 App 右上「⋯」裡關掉）。
     * 隱藏 = 前端不再顯示 + 對所有角色斷掉該模塊注入與代記（優先級高於角色小開關）。
     */
    hiddenModules?: LifeRecordModule[];
    /** 鍛鍊周計劃：每週目標次數（角色會據此監督執行） */
    exerciseWeeklyGoal?: number;
    /** 鍛鍊周計劃：文字規劃（如"週一跑步 / 週四力量"），會注入給角色 */
    exercisePlanNote?: string;
    /** 常用的鍛鍊項目：點一下就記一筆 */
    exerciseFavorites?: { activity: string; duration?: string }[];
    /** 行事曆月曆底下那一行「生活紀錄」收起來（沒設＝顯示） */
    calendarRowHidden?: boolean;
}

export interface HandbookEntry {
    id: string;               // = date 'YYYY-MM-DD'
    date: string;
    pages: HandbookPage[];
    /** 二次 LLM 生成的整頁排版;一天可能跨多張紙 */
    layouts?: HandbookLayout[];
    generatedAt?: number;     // 最後一次自動生成的時間
    updatedAt: number;
}

export interface Task {
    id: string;
    title: string;
    supervisorId: string;
    tone: 'gentle' | 'strict' | 'tsundere';
    deadline?: string;
    isCompleted: boolean;
    completedAt?: number;
    createdAt: number;
}

/** 行事曆：誰的、跟誰（plans/calendar.md）。persona 的 id 是身份鍵（REAL_IDENTITY_PERSONA_ID 或身份卡 id） */
/** 'npc' 只出現在舊資料：NPC 搬成配角時 id 照舊，讀的時候當 'char'（utils/calendarEvents.ts 的 sameParticipant） */
export interface Participant { kind: 'persona' | 'char' | 'npc'; id: string }

/**
 * 行事曆的約定層（plans/calendar.md 第 3 節，utils/calendarEvents.ts）：你手動加的、約好的事、待辦、紀念日。
 * 角色的一天不在這裡（那是 DailySchedule）。時光契約的 tasks／anniversaries 第一次用到時搬進來。
 */
export interface CalendarEvent {
    id: string;
    /** 誰的行事曆上 */
    owner: Participant;
    title: string;
    /** 當地牆上時間 'YYYY-MM-DDTHH:mm'；allDay／待辦只看前 10 個字的日期 */
    start: string;
    end?: string;
    allDay?: boolean;
    location?: string;
    /** 跟誰一起（顯示頭像；生成對方那天時餵進去） */
    participants?: Participant[];
    kind: 'event' | 'todo' | 'anniversary';
    /** todo */
    done?: boolean;
    completedAt?: number;
    /** todo：誰勾的（AI 勾的你取消得掉） */
    doneBy?: 'user' | 'ai';
    /** anniversary：每年重複 */
    repeat?: 'yearly';
    /** anniversary：「讓 TA 記住這一天」，照舊注入 utils/anniversary.ts */
    charRemembers?: boolean;
    note?: string;
    /** 誰加的：你、AI 生成、角色在聊天裡 */
    source: 'user' | 'ai' | 'char';
    createdAt: number;
    updatedAt: number;
}

/**
 * 日程自動生成（plans/calendar.md 第 5 批，utils/scheduleAutoRun.ts）。
 * 頁面開著時本機每幾分鐘看一次（utils/scheduleAutoRun.ts）；角色還能排一條雲端的每日後台任務
 * （utils/scheduleAutoCloud.ts），頁面關著也會到點生成。
 */
export interface ScheduleAutoConfig {
    enabled: boolean;
    /** 每天排一天，或每週排一週（週只有本機那條路） */
    every: 'day' | 'week';
    /** 0＝當天沒有就補今天；1＝提早一天（那邊 20:00 之後排明天） */
    ahead: 0 | 1;
    /** 雲端那條（只有角色）：排著的後台任務；沒有＝只有本機 */
    cloud?: { taskUuid: string; tzId: string; at: number };
}

/**
 * 旅行／出差（plans/calendar.md 第 3 節、第 4 批，utils/trips.ts）：角色和身份卡都能排。
 * 期間時區暫時換成目的地（旅行 > 世界 > 角色）、生成那幾天的日程帶「出行中」、天氣跟目的地。
 */
export interface Trip {
    id: string;
    owner: Participant;
    /** 目的地（城市，打字；天氣用它查） */
    destination: string;
    /** IANA 時區；沒選＝不換時區 */
    timezone?: string;
    /** 'YYYY-MM-DD'，含頭尾 */
    from: string;
    to: string;
    kind: 'business' | 'travel' | 'other';
    note?: string;
    /** 同行的人（plans/bond-batch4.md 1.2b：一起旅行的成就看這欄）；沒有＝自己去 */
    companions?: Participant[];
    createdAt: number;
    updatedAt: number;
}

/** 【舊】時光契約的紀念日；2026-11 搬進 CalendarEvent（kind 'anniversary'），表留著不讀 */
export interface Anniversary {
    id: string;
    title: string;
    /** 原始/錨點日期（YYYY-MM-DD），永遠保留，不因"重複提醒"而改寫——即將到來的計算另見 utils/anniversary.ts */
    date: string;
    /** 兼容舊數據的單選關聯對象；新數據裡等價於 charIds[0]，讀取一律走 utils/anniversary.ts 的 anniversaryCharIds() */
    charId: string;
    /** 關聯對象完整列表（多選）；舊數據沒有這個字段，讀取時兜底成 [charId] */
    charIds?: string[];
    aiThought?: string;
    lastThoughtGeneratedAt?: number;
    /** 讓 TA 記住這一天：開啟后角色每年這天會在聊天中自然提到（注入見 utils/anniversary.ts 的 buildAnniversaryInjection） */
    charRemembers?: boolean;
    /** 每年重複提醒：默認 false（僅這一次，過後不再出現在"即將到來"，但記錄仍保留）；true = 每年都算即將到來 */
    repeatAnnually?: boolean;
}

// ── 單一貼文池（朋友圈，路線圖第 6 項，設計見 plans/moments-pool-design.md）──────────────

/** 誰：用戶、角色、NPC，或沒有 id 的路人（只有從舊軌跡 Moments 搬來的評論會是路人）。 */
export type MomentActorKind = 'user' | 'character' | 'npc' | 'stranger';

export interface MomentActor {
    kind: MomentActorKind;
    /** 'user' / 角色 id / NPC id；路人沒有 id */
    id?: string;
    /** 名字快照：當下的名字，改名或刪除後展示用；路人只有這個 */
    name: string;
    /**
     * 用戶是用哪張身份卡做的（身份鍵：身份卡 id 或真實身份哨兵值，見 utils/userPersona.ts）。
     * 只有 kind='user' 才有；沒有的舊資料當成「所有角色都認識的你」。
     * 同一世界裡不同身份是不同的人，見 plans/multi-persona-isolation-design.md。
     */
    personaKey?: string;
}

export interface MomentVisibility {
    /** friends：作者的朋友看得到（預設）；public：所有人；custom：只有 allow 裡的人 */
    mode: 'friends' | 'public' | 'custom';
    /** mode = custom 時看得到的人（'user' / 角色 id / NPC id） */
    allow?: string[];
}

export interface MomentLike {
    actor: MomentActor;
    at: number;
}

export interface MomentComment {
    id: string;
    actor: MomentActor;
    content: string;
    at: number;
    /** 回覆某條留言的 id（「A 回覆 B：…」） */
    replyTo?: string;
}

/**
 * 貼文池裡的一篇貼文（moment_posts 表）。用戶、角色、NPC 發的都在這；按讚和留言直接放在貼文裡，
 * 改動一律走 DB.updateMomentPost 的讀－改－寫事務。誰看得到什麼見 utils/momentsPool.ts。
 */
export interface MomentPost {
    id: string;
    author: MomentActor;
    content: string;
    /** blobref 令牌（或舊資料的 data URL） */
    images: string[];
    /** 生圖描述：重生照片時複用 */
    imagePrompt?: string;
    visibility: MomentVisibility;
    likes: MomentLike[];
    comments: MomentComment[];
    /** 從舊軌跡 Moments 搬來的假點讚數，只加在顯示的數字上 */
    legacyLikeCount?: number;
    createdAt: number;
    source: 'manual' | 'auto' | 'migrated';
    /** 「同步到私聊」寫入的消息 id（作者自己同步；舊資料搬來的也在這） */
    syncedMessageId?: number;
    /** 別的角色在自己的查手機裡把這篇同步進私聊：charId → 消息 id */
    syncedMessageIds?: Record<string, number>;
}

export interface SocialComment {
    id: string;
    authorName: string;
    authorAvatar?: string;
    content: string;
    likes: number;
    isCharacter?: boolean;
    authorType?: 'user' | 'character' | 'stranger';
    authorCharId?: string;
}

export interface SocialPost {
    id: string;
    authorName: string;
    authorAvatar: string;
    title: string;
    content: string;
    images: string[];
    likes: number;
    isCollected: boolean;
    isLiked: boolean;
    comments: SocialComment[];
    timestamp: number;
    tags: string[];
    bgStyle?: string;
    authorType?: 'user' | 'character' | 'stranger';
    authorCharId?: string;
}

export interface SubAccount {
    id: string;
    handle: string; 
    note: string;   
}

export interface SocialAppProfile {
    name: string;
    avatar: string;
    bio: string;
}

export interface StudyChapter {
    id: string;
    title: string;
    summary: string;
    difficulty: 'easy' | 'normal' | 'hard';
    isCompleted: boolean;
    rawContentRange?: { start: number, end: number }; 
    content?: string; 
}

export interface StudyCourse {
    id: string;
    title: string;
    rawText: string; 
    chapters: StudyChapter[];
    currentChapterIndex: number;
    createdAt: number;
    coverStyle: string; 
    totalProgress: number; 
    preference?: string; 
}

export interface StudyTutorPreset {
    id: string;
    name: string;
    prompt: string;
}

// --- QUIZ / PRACTICE BOOK TYPES ---
export interface QuizQuestionNote {
    question: string;
    answer: string;
    timestamp: number;
}

export interface QuizQuestion {
    id: string;
    type: 'choice' | 'true_false' | 'fill_blank';
    stem: string;
    options?: string[];
    answer: string;           // For choice: "A"/"B"/etc, true_false: "true"/"false", fill_blank: the text
    explanation: string;
    userAnswer?: string;
    isCorrect?: boolean;
    notes?: QuizQuestionNote[];  // Follow-up Q&A notes per question
}

export interface QuizSession {
    id: string;
    courseId: string;
    chapterId: string;
    chapterTitle: string;
    courseTitle: string;
    questions: QuizQuestion[];
    score: number;
    totalQuestions: number;
    aiReview: string;         // AI review/commentary full text
    status: 'in_progress' | 'graded';
    createdAt: number;
    gradedAt?: number;
}

export type GameTheme = 'fantasy' | 'cyber' | 'horror' | 'modern';

export interface GameActionOption {
    label: string;
    type: 'neutral' | 'chaotic' | 'evil';
}

export interface GameLog {
    id: string;
    role: 'gm' | 'player' | 'character' | 'system';
    speakerName?: string;
    content: string;
    timestamp: number;
    diceRoll?: {
        result: number;
        max: number;
        check?: string;
        success?: boolean;
    };
    // 自動總結後，被歸檔摺疊的日誌會標記為 archived（不刪除，UI 灰顯摺疊）
    archived?: boolean;
}

// 自動總結產出的「前情提要」存檔，像寫小說一樣記錄起因經過結果與人物關係變化
export interface GameSummary {
    id: string;
    content: string;       // 小說式總結（起因/經過/結果 + 人物關係變化）
    logCount: number;      // 本段總結覆蓋了多少條日誌
    logIds?: string[];     // 本段總結覆蓋的日誌 id（用於把原文與總結對應展示）
    createdAt: number;
}

export interface GameSession {
    id: string;
    title: string;
    theme: GameTheme;
    worldSetting: string;
    playerCharIds: string[];
    logs: GameLog[];
    status: {
        location: string;
        health: number;
        sanity: number;
        gold: number;
        inventory: string[];
    };
    sanityLocked?: boolean;
    diceDisabled?: boolean;      // 關閉骰子：行動不再自動骰 D20，默認直接成功
    // 歸檔模式：'auto' 滿20條自動總結並送進角色 chatapp；'manual' 自動總結但不送，僅手動歸檔時送。
    // 舊存檔無此字段，按 'manual' 處理（不汙染舊角色的聊天上下文）。
    archiveMode?: 'auto' | 'manual';
    /** 這一局裡你是哪張身份卡（身份卡 id / REAL_IDENTITY_PERSONA_ID）；不設 = 自動：玩家角色最多人認識的那個你（多身份隔離 2d） */
    personaId?: string;
    suggestedActions?: GameActionOption[];
    summaries?: GameSummary[];   // 自動總結歸檔的前情提要
    createdAt: number;
    lastPlayedAt: number;
}

export type MessageType = 'text' | 'image' | 'emoji' | 'voice' | 'collaboration_file' | 'interaction' | 'transfer' | 'system' | 'social_card' | 'chat_forward' | 'xhs_card' | 'score_card' | 'music_card' | 'mcd_card' | 'luckin_card' | 'html_card' | 'news_card' | 'vr_card' | 'trpg_card' | 'novel_card' | 'world_card' | 'sim_card' | 'phone_card' | 'webpage_card' | 'theater_card' | 'room_card' | 'life_card' | 'group_topic_card' | 'mall_order' | 'date_invite' | 'char_call' | 'photo_pending' | 'library_file' | 'persona_card' | 'bond_invite';

export interface Message {
    id: number;
    charId: string; 
    groupId?: string; 
    role: 'user' | 'assistant' | 'system';
    type: MessageType;
    content: string;
    timestamp: number;
    /**
     * 私聊訊息屬於角色的哪一條關係線（身份鍵）。**沒有＝主線**（角色的 primaryPersonaKey），
     * 所以舊訊息不用搬；主線的訊息也一律不寫。群訊息不用這個（身份記在 metadata.personaKey）。
     * 見 plans/persona-line-batch1-2.md、utils/chatLine.ts。
     */
    personaKey?: string;
    metadata?: any; 
    replyTo?: {
        id: number;
        content: string;
        name: string;
    };
}

/**
 * 角色卡上跟著關係線走的欄位（plans/persona-line-batch1-2.md 2.3）。
 * 關係狀態：新開一條線時空白，從頭開始。
 */
export type LineStateField =
    | 'impression' | 'chatNickname' | 'userNickname' | 'userViewRelationship' | 'charViewRelationship'
    | 'acquaintanceStartDate' | 'savedDateState' | 'activeDateStoryId' | 'dateNextStoryTime' | 'dateScenario'
    | 'dateOfflinePause' | 'chatBlock' | 'chatBlockLog' | 'charBlockCooldown' | 'specialMomentRecords'
    | 'affinities' | 'contextUserStartMessageId' | 'hideBeforeMessageId' | 'refinedMemories' | 'activeMemoryMonths'
    | 'memoryPalaceInjection' | 'roomPlatesInjection' | 'proactiveLineEnabled' | 'activeMsg2Config' | 'chatTime' | 'dateNextApi' | 'dateNextTitle';
/** 聊天設定：這條線沒設就照主線。 */
export type LineSettingField =
    | 'chatBackground' | 'chatAppearance' | 'chatDecorationCssIsolated' | 'bubbleStyle' | 'bubbleOwn' | 'chatFineTune'
    | 'chromeCustomCss' | 'chatSound' | 'chatSoundBound' | 'dateBackground' | 'dateAppearance' | 'dateOfflineMode'
    | 'contextLimit' | 'contextRangeMode' | 'contextFollowsMemoryPalaceHwm' | 'contextRangePolicyVersion' | 'hideSystemLogs'
    | 'readNoReply' | 'delayedReply' | 'dateInvite' | 'onlineActions' | 'charCall' | 'allowCharBlockUser'
    | 'allowCharChangeRelationship' | 'tempChatLimits' | 'replyDrafts'
    | 'chatVoiceEnabled' | 'chatVoiceAutoPlay' | 'chatVoiceLang' | 'dateVoiceEnabled' | 'dateVoiceLang' | 'callVoiceLang'
    | 'showThinkingChain' | 'thinkingChainStyle' | 'thinkingChainCustomColors' | 'thinkingChainCustomPrompt' | 'thinkingChainCustomCss'
    | 'thinkingChainPrefill'
    | 'htmlModeEnabled' | 'htmlModeCustomPrompt' | 'chatCollaborationEnabled' | 'decorationTemplateId';
export type LineField = LineStateField | LineSettingField;
/** 主線以外一條線存的值（CharacterProfile.lines[personaKey]）。 */
export type CharLineFields = Partial<Pick<CharacterProfile, LineField>>;

/** 一條關係線：角色 × 身份卡。personaKey 沒有＝主線。建立一律走 utils/chatLine.ts 的 primaryLine / lineFor。 */
export interface ChatLine {
    charId: string;
    personaKey?: string;
}

export interface EmojiCategory {
    id: string;
    name: string;
    isSystem?: boolean;
    allowedCharacterIds?: string[]; // If set, only these characters can see this category
}

export interface Emoji {
    name: string;
    url: string;
    categoryId?: string; 
}

export interface FullBackupData {
    timestamp: number;
    version: number;
    theme?: OSTheme;
    apiConfig?: APIConfig;
    /** 查手機 App 獨立 API；null/缺省時跟隨聊天默認。 */
    checkPhoneApi?: APIConfig | null;
    pushVapid?: { vapidPublicKey: string; vapidPrivateKey: string; vapidEmail?: string; updatedAt?: number; };
    /**
     * 主動消息 2.0 的全局配置：Worker 地址、共享密鑰、一鍵部署生成的 AMSG_MASTER_KEY、
     * 即時對話總開關。存在獨立的 `ActiveMsg` 庫裡，所以單獨佔一格（見 activeMsgStore
     * 的 exportAmsg2GlobalConfig）。角色身上那份 activeMsg2Config 跟著 characters 走。
     */
    amsg2GlobalConfig?: ActiveMsg2GlobalConfig;
    apiPresets?: ApiPreset[];
    availableModels?: string[];
    realtimeConfig?: RealtimeConfig;  // 實時感知配置（天氣/新聞/Notion）
    memoryPalaceConfig?: MemoryPalaceBackupConfig;
    customIcons?: Record<string, string>;
    appearancePresets?: AppearancePreset[];
    characters?: CharacterProfile[];
    characterGroups?: CharacterGroup[];
    npcs?: NPCProfile[];
    /** 單一貼文池（moment_posts 表） */
    momentPosts?: MomentPost[];
    groups?: GroupProfile[];
    messages?: Message[];
    storyTheaters?: StoryTheaterEntry[];
    storyTheaterPresets?: StoryTheaterPreset[];
    /** 見面自訂預設（meeting_presets 表） */
    meetingPresets?: import('./utils/meetingPreset/types').MeetingPresetRecord[];
    /** 見面的線下故事（date_stories 表） */
    dateStories?: DateStory[];
    /** 見面的總結要求預設（date_summary_presets 表） */
    dateSummaryPresets?: DateSummaryPreset[];
    storyTheaterMasks?: StoryTheaterMask[];
    customThemes?: ChatTheme[];
    savedEmojis?: Emoji[]; 
    emojiCategories?: EmojiCategory[]; 
    savedJournalStickers?: {name: string, url: string}[]; 
    assets?: { id: string, data: string }[];
    galleryImages?: GalleryImage[];
    userProfile?: UserProfile;
    diaries?: DiaryEntry[];
    tasks?: Task[];
    anniversaries?: Anniversary[];
    /** 行事曆的約定層（plans/calendar.md） */
    calendarEvents?: CalendarEvent[];
    /** 行事曆的旅行（plans/calendar.md 第 4 批） */
    trips?: Trip[];
    /** 羈絆空間（plans/bond.md） */
    bonds?: BondRecord[];
    /** 羈絆的卡（片刻、隨筆…，plans/bond-batch2.md） */
    bondEntries?: BondEntry[];
    /** 羈絆的完成紀錄與積點（plans/bond-batch4.md 1.3） */
    bondLedger?: BondLedgerRow[];
    /** 親近與信任的事件帳（plans/bond-batch4.md 1.8） */
    bondFeelingLog?: BondFeelingEvent[];
    affinityRecords?: AffinityRecord[];
    affinityEvents?: AffinityEvent[];
    /** 購物中心（plans/mall-redesign.md）：分類、商品、訂單 */
    mallCategories?: MallCategory[];
    mallProducts?: MallProduct[];
    mallOrders?: MallOrder[];
    roomTodos?: RoomTodo[]; 
    roomNotes?: RoomNote[];
    socialPosts?: SocialPost[]; 
    courses?: StudyCourse[]; 
    games?: GameSession[];
    worldbooks?: Worldbook[]; 
    roomCustomAssets?: { id?: string; name: string; image: string; defaultScale: number; description?: string; visibility?: 'public' | 'character'; assignedCharIds?: string[] }[]; 
    
    novels?: NovelBook[];
    vrNovels?: VRWorldNovel[];          // 虛擬世界「彼方」全局小說庫
    vrAnnotations?: VRNovelAnnotation[]; // 虛擬世界小說批註
    customCreatorParts?: CustomCreatorPart[]; // 捏臉系統自定義部件
    vrMusicRoom?: VRMusicRoomState;            // 聽歌房共享狀態
    vrGuestbook?: VRGuestbookState;            // 留言簿共享狀態
    vrScripts?: VRScript[];                     // 劇院·投稿劇本庫
    vrStagedPlays?: VRStagedPlay[];             // 劇院·歷史舞台劇
    vrPresets?: { key: string; name: string; prompt: string; blurb?: string }[]; // 劇院·用戶自定義寫作風格預設
    vrLetters?: VRLetter[];                    // 郵局信件（本地存檔+隊列）
    vrSettings?: any[];                        // 彼方設置（獨立 API + 調用記錄）
    worlds?: WorldProfile[];                   // 家園·世界定義
    worldEpisodes?: WorldEpisode[];            // 家園·演繹歷史
    vrPostOffice?: Record<string, string>;     // 郵局本機配置：身份 deviceId / 後端地址（存 localStorage）
    vrSignal?: Record<string, string>;         // 信號墜落處本機記錄：句子歸屬「你·角色」+ 反覆用清單（存 localStorage）
    /** SAR 公告/卡池/推演/模塊商店記錄。舊備份沒有該字段；導入舊主歷史時應清掉當前設備上的 SAR 進度，避免串檔。 */
    sarLocalState?: {
        version: 1;
        club?: unknown;
        gacha?: unknown;
        simulations?: unknown;
        moduleShop?: unknown;
        fishingMarket?: unknown;
        fishingMarketRaw?: string;
        preferences?: Record<string, string>;
    };
    worldHomeLocal?: Record<string, string>;   // 家園本機配置：全局 API + 文風收藏（存 localStorage）
    luckinLocal?: Record<string, string>;      // 瑞幸：token + 啟用狀態（存 localStorage）
    mcdLocal?: Record<string, string>;         // 麥當勞：token + 啟用狀態（存 localStorage）
    mcpLocal?: Record<string, string>;         // 通用 MCP：用戶自配的服務器列表（存 localStorage）
    chatInputPreferences?: import('./utils/chatInputPreferences').ChatInputPreferences;
    desktopSkinLocal?: Record<string, string>; // 桌面皮膚偏好：電子寵物/手遊風的界面配色 + 看板 banner（存 localStorage；看板圖令牌導出時解析為 data URL）
    songs?: SongSheet[]; // Songwriting app data
    
    // Bank Data
    bankState?: BankFullState;
    bankDollhouse?: DollhouseState;
    bankTransactions?: BankTransaction[];

    socialAppData?: {
        charHandles?: Record<string, SubAccount[]>;
        userProfile?: SocialAppProfile;
        userId?: string;
        userBg?: string;
    };
    
    mediaAssets?: {
        charId: string;
        avatar?: string;
        companionAvatar?: CompanionAvatarConfig;
        companionTouchSettings?: CompanionTouchSettings;
        sprites?: Record<string, string>;
        dateSkinSets?: SkinSet[];
        activeSkinSetId?: string;
        customDateSprites?: string[];
        spriteConfig?: SpriteConfig;
        roomItems?: Record<string, string>;
        backgrounds?: { chat?: string; date?: string; roomWall?: string; roomFloor?: string };
    }[];

    xhsActivities?: XhsActivityRecord[];
    xhsOwnedPosts?: XhsOwnedPost[];
    xhsStockImages?: XhsStockImage[];

    // Study Room settings
    studyApiConfig?: Partial<APIConfig>;
    studyTutorPresets?: StudyTutorPreset[];

    // Quiz / Practice Book
    quizSessions?: QuizSession[];

    // Guidebook (攻略本)
    guidebookSessions?: GuidebookSession[];

    // Chat delayed actions
    scheduledMessages?: {
        id: string;
        charId: string;
        content: string;
        dueAt: number;
        createdAt: number;
    }[];

    // LifeSim
    lifeSimState?: LifeSimState | null;

    // Memory Palace (記憶宮殿)
    memoryNodes?: any[];
    memoryVectors?: any[];
    memoryLinks?: any[];
    topicBoxes?: any[];
    anticipations?: any[];
    eventBoxes?: any[];
    roomPlates?: any[];      // 房間門牌（情景→語義固化層）
    digestReports?: any[];   // 消化日誌（每角色最近 30 條）
    memoryTidyRuns?: any[];  // 記憶整理紀錄（每角色最近 30 次，plans/memory-palace-cleanup.md 3.2）
    memoryPendingWrites?: any[];  // 待存記憶（寫好了卻沒存進去的，背景自動再存，plans/memory-palace-detail.md 5.6）
    memoryMemos?: any[];  // 記事牆（一句話的小事，plans/memory-memos.md；向量不進備份，還原後重算）
    memoryMemoRuns?: any[];  // 記事牆補齊過往的紀錄（plans/memory-memos.md 第 3 批；從記憶補看過哪幾條、能撤回）
    yearReviews?: any[];  // 年度報告的歷史（plans/year-review.md；一份一列，型別在 utils/yearReview/history.ts）
    memoryPalaceHighWaterMarks?: Record<string, number>; // charId → lastProcessedMsgId
    memoryPalaceFlags?: Record<string, string>; // mp_personality_tried_* / mp_first_archive_notice_* 等 UI 標記
    cloudBackupConfig?: CloudBackupConfig;
    /** 圖片雲端備份的連線設定（utils/imageCloud/config.ts） */
    imageCloudConfig?: import('./utils/imageCloud/config').ImageCloudConfig;
    remoteVectorConfig?: { enabled: boolean; supabaseUrl: string; supabaseAnonKey: string; initialized: boolean };

    // Character daily schedule (角色日程表 — daily_schedule store)
    dailySchedules?: DailySchedule[];

    // 手帳（跨角色聚合留痕本 — handbook store）
    handbooks?: HandbookEntry[];

    // 手帳 Tracker（健康/生活打卡引擎）
    trackers?: Tracker[];
    trackerEntries?: TrackerEntry[];

    // 生活紀錄（生理期 / 藥盒 / 鍛鍊；記帳走 bankTransactions）
    lifeRecords?: LifeRecord[];
    medPlans?: MedPlan[];
    lifeRecordSettings?: LifeRecordSettings[];

    // Memory Palace 批次處理元數據
    memoryBatches?: any[];

    // Pixel Home（小屋像素界面）
    pixelHomeAssets?: any[];
    pixelHomeLayouts?: any[];

    // Chat 設置（翻譯 / 歸檔 / 潤色 prompts）
    chatTranslateSourceLang?: string;
    chatTranslateTargetLang?: string;
    chatTranslateSourceLangByChar?: Record<string, string>;
    chatTranslateTargetLangByChar?: Record<string, string>;
    chatTranslateEnabledByChar?: Record<string, boolean>;
    chatTranslateExpandedByChar?: Record<string, boolean>;
    chatArchivePrompts?: any;
    chatActiveArchivePromptId?: string;
    characterRefinePrompts?: any;
    /** 見面重新生成「我的預設」說明（localStorage date_reroll_presets） */
    dateRerollPresets?: any;
    characterActiveRefinePromptId?: string;

    // 其它 UI / 偏好
    scheduleAppTheme?: string;
    handbookLifestreamDepth?: string;
    groupchatContextLimit?: number;
    browserConfig?: { braveKey?: string; useRealSearch?: boolean };
    bm25Mode?: string;
    lastActiveCharId?: string;
    storyTheaterAppearance?: string;
    eventNotifFlags?: Record<string, string>;  // sullyos_* 事件通知標記
    hotNewsSnapshots?: HotNewsSnapshot[];
    dreamCollection?: Record<string, { firstAt: number; count: number }>;  // 夢境盲盒收藏冊（os_dream_collection，帳號級 localStorage）
    gotchiAccentHue?: string;  // 桌面電子寵物主題主色調偏好（tama_accent_hue，帳號級 localStorage）

    // 獨立協同工作數據庫。二進制文件放在 ZIP 的 collaboration/assets/，JSON 只存索引。
    collaborationBackupVersion?: 1;
    collaborationBackupMode?: 'text_only' | 'media_only' | 'full';
    collaborationSessions?: any[];
    collaborationMessages?: any[];
    collaborationCategories?: any[];
    collaborationSettings?: any;
    collaborationAssetIndex?: {
        id: string;
        path: string;
        mimeType: string;
        size: number;
        createdAt: number;
    }[];
}

// --- CLOUD BACKUP TYPES ---
// Two providers share one config: WebDAV (legacy) and GitHub Releases (new,
// no GFW friction for most users — just paste a Personal Access Token).
export type CloudBackupProvider = 'webdav' | 'github';

export interface CloudBackupConfig {
    enabled: boolean;
    provider?: CloudBackupProvider;     // undefined = 'webdav' (back-compat)

    // WebDAV
    webdavUrl: string;          // e.g. https://dav.jianguoyun.com/dav/
    username: string;
    password: string;           // App-specific password
    remotePath: string;         // e.g. /SullyBackup/

    // GitHub Releases — uses a Personal Access Token. Owner is resolved from
    // GET /user during connect; repo defaults to 'sully-backup' (private).
    githubToken?: string;
    githubOwner?: string;
    githubRepo?: string;
    githubUseProxy?: boolean;   // route through Cloudflare Worker (for GFW)
    githubProxyConsentVersion?: number; // must be 1: user explicitly accepted proxy transit after the safety change

    lastBackupTime?: number;    // timestamp
    lastBackupSize?: number;    // bytes
}

export interface CloudBackupFile {
    name: string;
    size: number;
    lastModified: string | number; // ISO date string or epoch timestamp
    href: string;               // WebDAV: remote path. GitHub: 'releaseId:assetId'
    /** GitHub can expose an interrupted draft/release without a restorable asset set. */
    status?: 'ready' | 'incomplete';
    statusMessage?: string;
    /** Expected GitHub asset sizes, in the same order as the ids encoded in href. */
    partSizes?: number[];
}

// --- GUIDEBOOK (攻略本) APP TYPES ---
export interface GuidebookOption {
    text: string;
    affinity: number;
}

export interface GuidebookRound {
    id: string;
    roundNumber: number;
    scenario: string;
    options: GuidebookOption[];
    gmNarration: string;
    charInnerThought: string;
    charChoice: number;
    charReaction: string;
    charExploration?: string;
    charInsight?: string;      // what user's scoring reveals about their personality
    affinityBefore: number;
    affinityAfter: number;
    timestamp: number;
}

export interface GuidebookEndCard {
    finalAffinity: number;
    charVerdict: string;
    title: string;
    highlights: string[];
    charSummary?: string;
    charNewInsight?: string;   // the one specific thing char learned about user this session
}

export interface GuidebookSession {
    id: string;
    charId: string;
    initialAffinity: number;
    currentAffinity: number;
    maxRounds: number;
    currentRound: number;
    mode: 'manual' | 'auto';
    scenarioHint?: string;
    recentMessageCount?: number;
    rounds: GuidebookRound[];
    openingSequence?: string;
    status: 'setup' | 'opening' | 'playing' | 'ended';
    endCard?: GuidebookEndCard;
    createdAt: number;
    lastPlayedAt: number;
}

// --- XHS FREE ROAM / AUTONOMOUS ACTIVITY TYPES ---

export type XhsActionType = 'post' | 'browse' | 'search' | 'comment' | 'save_topic' | 'idle';

export interface XhsActivityRecord {
    id: string;
    characterId: string;
    timestamp: number;
    actionType: XhsActionType;
    content: {
        noteId?: string;
        title?: string;
        body?: string;
        tags?: string[];
        keyword?: string;
        savedTopics?: { title: string; desc: string; noteId?: string }[];
        notesViewed?: { noteId: string; title: string; desc: string; author: string; likes: number }[];
        commentTarget?: { noteId: string; title: string; commentId?: string };
        commentText?: string;
    };
    thinking: string;  // Character's internal monologue / reasoning
    result: 'success' | 'failed' | 'skipped';
    resultMessage?: string;
}

/**
 * 角色在共享的真實小紅書帳號下發布的筆記歸屬。
 * 獨立於可清理的活動日誌，作為自由活動 App 中“角色主頁”的持久化數據源。
 */
export interface XhsOwnedPost {
    id: string; // `${characterId}:${noteId}`
    characterId: string;
    noteId: string;
    title: string;
    body: string;
    tags?: string[];
    publishedAt: number;
    updatedAt: number;
    xsecToken?: string;
    likes?: number;
    collects?: number;
    commentCount?: number;
    shareCount?: number;
}

export interface XhsFreeRoamSession {
    id: string;
    characterId: string;
    startedAt: number;
    endedAt?: number;
    activities: XhsActivityRecord[];
    summary?: string;  // AI-generated session summary
}

export interface XhsMcpConfig {
    enabled: boolean;
    mode?: 'local' | 'lite'; // 部署模式；不要再用 /api 路徑推斷（本地 Skills 與 Lite 都使用 /api）
    serverUrl: string;  // MCP: "http://localhost:18060/mcp" | Skills: "http://localhost:18061/api" | Lite Worker: "https://xhs-lite.<acct>.workers.dev/api"
    cookie?: string;    // Lite 模式：登錄後的小紅書完整 cookie（含 a1 / web_session）。僅 lite Worker 用。
    platform?: 'xhs' | 'rednote'; // Lite 自動識別出的國內小紅書 / 全球 RedNote 後端
    rnoteApiKey?: string; // Lite 模式可選：用戶自己的 Rnote Key，僅用於讀取真實評論。
    loggedInUserId?: string;   // 登錄用戶的 user_id，連接測試成功後自動獲取
    loggedInNickname?: string; // 登錄用戶的暱稱
    userXsecToken?: string;    // 連接測試時從首頁推薦自動提取的 xsec_token
}

// ============================================================
// 模擬人生 (LifeSim) Types — 真人秀沙盒版
// ============================================================

export type SimActionType =
    | 'ADD_NPC'        // 創建NPC並丟進某家庭
    | 'MOVE_NPC'       // 把NPC移到另一個家庭
    | 'TRIGGER_EVENT'  // 觸發事件（吵架/聯誼/出走等）
    | 'GO_SOLO'        // NPC獨立成家
    | 'DO_NOTHING';    // 觀望

export type SimEventType =
    | 'fight'          // 吵架
    | 'party'          // 聯誼/聚會
    | 'gossip'         // 搬弄是非
    | 'romance'        // 曖昧
    | 'rivalry'        // 競爭
    | 'alliance';      // 結盟

// 事件鏈效果代碼
export type SimEffectCode =
    | 'fight_break'           // 矛盾爆發（離家出走）
    | 'mood_drop'             // 心情低落
    | 'relationship_change'   // 關係變化
    | 'revenge_plot'          // 復仇計劃
    | 'love_triangle'         // 三角戀
    | 'jealousy_spiral'       // 嫉妒螺旋
    | 'family_feud'           // 家族世仇
    | 'betrayal'              // 背叛
    | 'romantic_confession'   // 浪漫告白
    | 'gossip_wildfire'       // 八卦野火
    | 'npc_runaway'           // NPC出走
    | 'mood_breakdown'        // 情緒崩潰
    | 'secret_alliance'       // 秘密同盟
    | 'power_shift'           // 權力更迭
    | 'reconciliation';       // 和解

// NPC 內驅力
export type NPCDesire =
    | { type: 'socialize'; targetNpcId: string }
    | { type: 'revenge'; targetNpcId: string }
    | { type: 'romance'; targetNpcId: string }
    | { type: 'leave_family' }
    | { type: 'recruit'; targetNpcId: string }
    | { type: 'gossip_about'; targetNpcId: string }
    | { type: 'start_rivalry'; targetNpcId: string };

// 角色敘事層
export interface CharNarrative {
    innerThought: string;      // 角色內心獨白（100字內）
    dialogue: string;          // 角色說的話/場景描寫（150字內）
    commentOnWorld: string;    // 對世界狀態的吐槽（50字內）
    emotionalTone: 'vengeful' | 'romantic' | 'scheming' | 'chaotic' | 'peaceful' | 'amused' | 'anxious';
}

export type SimStoryKind = 'main_plot' | 'character_drama' | 'ambient' | 'system';
export type SimStoryAttachmentKind = 'image' | 'item' | 'fanfic' | 'evidence';
export type SimStoryAttachmentRarity = 'common' | 'rare' | 'epic';

export interface SimStoryAttachmentDraft {
    kind: SimStoryAttachmentKind;
    title: string;
    summary: string;
    detail?: string;
    visualPrompt?: string;
    rarity?: SimStoryAttachmentRarity;
}

export interface SimStoryAttachment {
    id: string;
    kind: SimStoryAttachmentKind;
    title: string;
    summary: string;
    detail?: string;
    imageUrl?: string;
    rarity?: SimStoryAttachmentRarity;
}

export interface SimAction {
    id: string;
    turnNumber: number;
    actor: string;       // 'user' | char.name
    actorAvatar: string; // char.avatar or '🧑'
    actorId: string;     // 'user' | char.id | 'system' | 'autonomous'
    type: SimActionType;
    description: string;      // 自然語言，CHAR們讀這個
    immediateResult: string;  // 即時後果描述
    reasoning?: string;       // 角色內心獨白（完整原文）
    reactionToUser?: string;  // 角色對玩家操作的評價
    narrative?: CharNarrative; // 角色敘事層（LLM回合使用）
    chainFromId?: string;     // 由哪個事件鏈引發
    storyKind?: SimStoryKind;
    headline?: string;
    involvedNpcIds?: string[];
    attachments?: SimStoryAttachment[];
    timestamp: number;
}

export interface SimPendingEffect {
    id: string;
    triggerTurn: number;
    npcId?: string;
    familyId?: string;
    description: string;
    effectCode: SimEffectCode;
    effectValue?: number;
    chainFrom?: string;        // 產生此效果的事件ID
    severity?: number;         // 1-5 嚴重程度
    involvedNpcIds?: string[]; // 涉及的NPC
}

export interface SimNPC {
    id: string;
    name: string;
    emoji: string;       // 角色頭像 emoji（後續替換為像素頭像seed）
    personality: string[]; // ["暴躁","善良","好奇"]
    mood: number;        // -100 ~ 100
    familyId: string | null; // null = 獨立
    profession?: SimProfession; // 純身份標籤
    gold?: number;              // 財富指標
    // 人物故事系統
    gender?: SimGender;         // 性別（每局隨機）
    bio?: string;               // 人物簡介（1-2句）
    backstory?: string;         // 背景故事（2-3句）
    // 內驅力系統
    desires?: NPCDesire[];      // 當前慾望
    grudges?: string[];         // 記仇對象 NPC IDs
    crushes?: string[];         // 暗戀對象 NPC IDs
    // 向後兼容舊存檔（遷移時刪除）
    energy?: number;
    skills?: SimSkills;
    inventory?: Record<string, number>;
    currentActivity?: SimActivity;
    activityResult?: string;
}

export interface SimFamily {
    id: string;
    name: string;
    emoji: string;       // 家庭標誌 emoji
    memberIds: string[];
    relationships: Record<string, Record<string, number>>; // npcId -> npcId -> [-100,100]
    homeX: number;       // 0-100 percent
    homeY: number;
}

// ── LifeSim 基礎類型 ──────────────────────────────────────────

export type SimSeason = 'spring' | 'summer' | 'fall' | 'winter';
export type SimWeather = 'sunny' | 'cloudy' | 'rainy' | 'stormy' | 'snowy' | 'windy';
export type SimTimeOfDay = 'dawn' | 'morning' | 'afternoon' | 'evening' | 'night';
export type SimProfession = 'programmer' | 'designer' | 'finance' | 'influencer' | 'lawyer' | 'freelancer' | 'barista' | 'musician'
    | 'internet_troll' | 'fanfic_writer' | 'fan_artist' | 'college_student' | 'tired_worker' | 'old_fashioned' | 'fashion_designer';

export type SimGender = 'male' | 'female' | 'nonbinary';

// 保留但不再使用的舊類型（存檔兼容）
export type SimActivity = 'farming' | 'mining' | 'fishing' | 'crafting' | 'socializing' | 'resting' | 'foraging' | 'trading';
export interface SimSkills { farming: number; mining: number; fishing: number; crafting: number; social: number; foraging: number; }
export interface SimBuilding { id: string; type: string; name: string; x: number; y: number; level: number; familyId?: string; }

export interface SimFestival {
    name: string;
    season: SimSeason;
    day: number;
    emoji: string;
    description: string;
    moodBonus: number;
    relBonus: number;
    chaosChange: number;
}

// 離線回顧事件
export interface OfflineRecapEvent {
    day: number;
    season: SimSeason;
    timeOfDay: SimTimeOfDay;
    headline: string;          // 戲劇性標題
    description: string;       // 事件描述
    involvedNpcs: { name: string; emoji: string }[];
    eventType: SimEventType | SimEffectCode;
    moodChanges?: Record<string, number>;   // npcId -> delta
    relChanges?: { a: string; b: string; delta: number }[];
    chaosChange?: number;
    narrativeQuote?: string;   // 離線模板旁白
}

export interface LifeSimState {
    id: string;
    createdAt: number;
    turnNumber: number;
    currentActorId: string; // 'user' | char.id — 當前誰的回合
    families: SimFamily[];
    npcs: SimNPC[];
    actionLog: SimAction[];  // 完整歷史
    pendingEffects: SimPendingEffect[];
    chaosLevel: number;      // 0-100，亂度指數
    charQueue: string[];     // 待執行的CHAR id隊列（用戶結束後填入）
    replayPending: SimAction[]; // 用戶回來後待回放的行動
    participantCharIds?: string[]; // 允許參與本局LifeSim的外部角色
    /** 這座城裡你是哪張身份卡（身份卡 id / REAL_IDENTITY_PERSONA_ID）；不設 = 自動：參與角色最多人認識的那個你（多身份隔離 2d） */
    personaId?: string;
    useIndependentApiConfig?: boolean;
    independentApiConfig?: Partial<APIConfig>;
    isProcessingCharTurn: boolean;
    gameOver: boolean;
    gameOverReason?: string;
    // 時間系統
    season?: SimSeason;
    day?: number;        // 1-28
    year?: number;
    timeOfDay?: SimTimeOfDay;
    weather?: SimWeather;
    lastFestival?: string;  // 上次觸發的節日名
    // 離線模擬
    lastActiveTimestamp?: number; // 上次活躍時間
    offlineRecap?: OfflineRecapEvent[]; // 離線回顧數據
    // 舊字段（存檔兼容，運行時忽略）
    buildings?: SimBuilding[];
    worldInventory?: Record<string, number>;
    worldGold?: number;
}

/** AI 助手 Sore 的一則訊息（plans/ai-assistant.md）。tool＝工具的結果（畫面上縮成一行小字，回給模型時當 user 送） */
export interface AssistantMessage {
  id: string;
  role: 'user' | 'assistant' | 'tool';
  /** 給人看的字（assistant 已經拿掉工具標籤） */
  text: string;
  at: number;
  /** assistant：模型原文（含工具標籤），下一輪回給模型用 */
  raw?: string;
  /** tool：哪個工具、成功沒有 */
  toolName?: string;
  toolOk?: boolean;
  /** tool：寫的工具出的提案卡片（按「套用」才寫） */
  proposal?: AssistantProposal;
  /** user：附的圖（壓過的 data URL）；只有最近幾張會真的送給模型 */
  images?: string[];
  /** user：識圖 API 替 Sore 看圖的轉述，跟 images 一張對一格（utils/assistant/vision.ts）；有的話送轉述、不送原圖 */
  imageNotes?: string[];
  /** user：識圖沒成功的原因，跟 images 一張對一格（成功的那格是空字串）；記下來就不會每輪自動再試，要重試由用戶按 */
  imageNoteErrors?: string[];
  /** user：附的文字檔（.css／.txt／.json，Key 已換掉），只有最近幾則送全文（utils/assistant/attachments.ts） */
  files?: Array<{ name: string; text: string; truncated?: boolean }>;
}

/** Sore 的提案卡片（plans/ai-assistant.md 第 3 節）。快照跟著卡片存，「還原」就是把 snapshot 寫回去。 */
export type AssistantProposal = AssistantCssProposal | AssistantPresetProposal | AssistantWorldbookProposal | AssistantWidgetProposal | AssistantDecorationProposal;

interface AssistantProposalBase {
  id: string;
  /** 卡片上的標題，例如「聊天白框 · 角色 · 阿澈」 */
  targetLabel: string;
  summary?: string;
  status: 'pending' | 'applied' | 'rejected' | 'restored';
  appliedAt?: number;
}

/** 美化 CSS（第 2 批） */
export interface AssistantCssProposal extends AssistantProposalBase {
  kind: 'css';
  /** utils/assistant/cssLocations.ts 的位置 id */
  location: string;
  /** 角色／群／氣泡主題 id；全域位置是空字串；新建氣泡主題時是先產好的 id */
  targetId: string;
  /** 新建氣泡主題的名字 */
  newThemeName?: string;
  /** 整段新內容；空字串＝清除 */
  css: string;
  /** 出提案那時候的內容（給卡片比對） */
  before: string;
  /** 套用前那一刻的內容；existed=false 表示原本沒有（新建的氣泡主題，還原＝刪掉） */
  snapshot?: { css: string; existed: boolean; at: number };
}

/** 世界書（第 4 批）：一組裡加條目、改條目（含停用、改組名、全局）、掛給／取消掛給角色。不能刪條目（Liora 定的）。 */
export interface AssistantWorldbookProposal extends AssistantProposalBase {
  kind: 'worldbook';
  /** 改完之後的組名 */
  category: string;
  /** 新條目（id 先產好） */
  adds: Worldbook[];
  /** 既有條目要改的欄位 */
  updates: Array<{ id: string; patch: Partial<Worldbook> }>;
  /** 角色掛載：加哪些、拿掉哪些（條目 id） */
  mounts: Array<{ charId: string; add: string[]; remove: string[] }>;
  changes: Array<{ label: string; before?: string; after?: string }>;
  /** 套用前：改到的條目原樣、動到的角色原本的掛載 */
  snapshot?: { entries: Worldbook[]; mounts: Array<{ charId: string; mounted: MountedWorldbook[] }>; at: number };
}

/** 桌面自訂小組件（第 4 批）：新建或改一個模板，新的可以順便放上桌面 */
export interface AssistantWidgetProposal extends AssistantProposalBase {
  kind: 'widget';
  templateId: string;
  isNew: boolean;
  /** 改好的整個模板 */
  template: import('./utils/customWidget').CustomWidgetTemplate;
  /** 新的要不要放上桌面（套用時由桌面找空位放） */
  place: boolean;
  /** HTML 裡有 <script> */
  hasScript: boolean;
  changes: Array<{ label: string; before?: string; after?: string }>;
  /** 套用前的模板（null＝原本沒有，還原＝刪掉，連桌面上那幾份） */
  snapshot?: { template: import('./utils/customWidget').CustomWidgetTemplate | null; at: number };
}

/**
 * 聊天裝扮（plans/decoration-app.md 第 7 節，utils/assistant/decorationOps.ts）：改一份模板（或新建），
 * 或改某個聊天（換模板、跟著全局、直接改成自訂）。
 */
export interface AssistantDecorationProposal extends AssistantProposalBase {
  kind: 'decoration';
  subject:
    | { kind: 'template'; templateId: string; isNew: boolean }
    | { kind: 'target'; target: import('./utils/decorationTemplates').DecorationTargetRef };
  /** 模板：改好的整份 */
  template?: import('./utils/decorationTemplates').DecorationTemplate;
  /** 聊天：換上哪份模板（null＝跟著全局）；沒有這欄就是照 draft 改成自訂 */
  useTemplateId?: string | null;
  draft?: import('./utils/decorationTemplates').DecorationDraft;
  changes: Array<{ label: string; before?: string; after?: string }>;
  /** 模板：誰在用（改了會跟著變） */
  usage?: string[];
  snapshot?: {
    template?: import('./utils/decorationTemplates').DecorationTemplate | null;
    target?: { templateId?: string; draft: import('./utils/decorationTemplates').DecorationDraft };
    at: number;
  };
}

/** 預設要設給誰用（場景預設、角色的私聊／電話／見面、群）；presetId 'builtin'＝內建、空字串＝跟著場景預設（角色、群才有） */
export type AssistantPresetBinding =
  | { kind: 'scene'; scene: 'chat' | 'group' | 'call' | 'date' | 'story'; label: string }
  | { kind: 'char'; charId: string; field: 'chat' | 'call' | 'date'; label: string }
  | { kind: 'group'; groupId: string; label: string };

/** 預設（第 3 批）：改內容、新建、設給誰用，可以同一張卡片 */
export interface AssistantPresetProposal extends AssistantProposalBase {
  kind: 'preset';
  presetKind: 'general' | 'story';
  presetId: string;
  presetName: string;
  /** 新建的（還原＝刪掉） */
  isNew: boolean;
  /** 改好的整份；沒有＝內容不動、只設給誰用 */
  doc?: import('./utils/meetingPreset/types').MeetingPresetDoc | StoryTheaterPresetDocument;
  /** 卡片上的改動清單（改了哪條、改前改後） */
  changes: Array<{ label: string; before?: string; after?: string }>;
  /** 出提案那時候誰在用這份 */
  usage: string[];
  bindings?: AssistantPresetBinding[];
  /** 綁定設成哪份（presetId 本身，或 'builtin'、''） */
  bindTo?: string;
  /** 套用前那一刻：整份預設（null＝原本沒有）、每個綁定原本的值 */
  snapshot?: { doc?: unknown; bindings?: Array<{ binding: AssistantPresetBinding; previous?: string }>; at: number };
}

/** Sore 的一段對話（assistant_sessions 表） */
export interface AssistantSession {
  id: string;
  title: string;
  messages: AssistantMessage[];
  createdAt: number;
  updatedAt: number;
  /** 從「請 Sore 幫忙」捷徑開的：在改哪裡（每輪都帶給 Sore，utils/assistant/handoff.ts） */
  entry?: { location: string; target: string; label: string };
}

// ─── 羈絆（plans/bond.md、plans/bond-batch1.md）───

/** 關係路線：沒有＝未指定（不是第四條路線） */
export type BondRoute = 'romance' | 'friendship' | 'family';

/** 一次路線／階段的改動 */
export interface BondRouteChange {
    at: number;
    /** 故事日期 YYYY-MM-DD（這條線的故事時間） */
    storyDay: string;
    /** fix＝建立時選錯、修正；turn＝關係真的變了，從這天起生效 */
    kind: 'fix' | 'turn';
    from: { route?: BondRoute; stage: string; label?: string };
    to: { route?: BondRoute; stage: string; label?: string };
    note?: string;
}

/** 天數的一個起點（「相識」不存這裡，讀聊天設定的 acquaintanceStartDate） */
export interface BondDayStart {
    id: string;
    /** 'together'＝交往、'married'＝結婚，或自訂 */
    kind: 'together' | 'married' | 'custom';
    label?: string;
    /** YYYY-MM-DD；沒填＝還沒填 */
    date?: string;
}

export interface BondDays {
    /** 首頁主要顯示哪個：'met'（相識）或某個起點 id */
    primary: string;
    extra: BondDayStart[];
    /** 角色 × 角色的相識日（身份卡 × 角色讀聊天設定的 acquaintanceStartDate，不存這裡） */
    metDate?: string;
}

/** 此刻的我們（角色寫）／我眼中的我們（你寫）；角色 × 角色是雙方各一段 */
export interface BondOurNow {
    char?: { text: string; at: number };
    user?: { text: string; at: number };
    /** pair：另一位角色寫的 */
    other?: { text: string; at: number };
}

/** 「讓 AI 補齊他們的過往」收下過的一次（plans/bond-backstory.md）；撤回用 */
export interface BondBackstoryRun {
    id: string;
    at: number;
    /** 寫進行事曆的紀念日 id */
    calendarIds: string[];
    /** 收下前的天數設定（撤回時還原；收下後你又改過就不動） */
    prevDays?: BondDays;
    /** 收下時寫的天數設定 */
    setDays?: BondDays;
    prevOverview?: BondRecord['pairOverview'];
    setOverviewAt?: number;
    /** 收下了幾項（給清單、埋點） */
    count: number;
}

export interface BondRecord {
    /** 身份卡 × 角色：charId::personaKey（utils/bond/model.ts 的 bondIdForChar）；角色 × 角色：pairLineId(a, b) */
    id: string;
    kind: 'persona' | 'pair';
    /** persona：角色；pair：字典序小的那位 */
    charId: string;
    /** persona：哪張身份卡 */
    personaKey?: string;
    /** pair：另一位 */
    otherCharId?: string;
    route?: BondRoute;
    /** 內建階段 id（utils/bond/routes.ts），或 'custom' */
    stage: string;
    /**
     * 自訂階段名；親情線是稱謂：
     * persona＝角色是你的什麼（「哥哥」＝角色是你的哥哥）；pair＝charId 那位是 otherCharId 的什麼。
     */
    stageLabel?: string;
    /** pair 親情線：otherCharId 那位是 charId 的什麼 */
    stageLabelOther?: string;
    openedAt: number;
    openedBy: 'auto' | 'user' | 'char';
    /**
     * 空間開了沒（plans/bond-open-spaces.md）：開了才列在羈絆、背景功能（主動產出、約定判定、承認關係…）才跑。
     * 沒有這格＝沒開（表裡有紀錄也不算，背景寫進來的不代表你開了）。'closed'＝你收起了，資料留著、背景停掉。
     */
    openState?: { state: 'open' | 'closed'; at: number; via: BondOpenVia };
    routeLog: BondRouteChange[];
    days: BondDays;
    ourNow?: BondOurNow;
    /** 建議路線按了「不是」 */
    suggestionDismissed?: boolean;
    /** 角色邀請建立：先不要（這條線不再教 BOND_INVITE） */
    inviteDeclinedAt?: number;
    /**
     * 角色發了一張邀請卡、你還沒回（那張卡的訊息 id）：等著的時候不再教、也不收第二張。
     * 按好／先不要時清掉；卡被刪掉了由 utils/bond/inviteActions.ts 的 settleBondInvitePending 清。
     */
    invitePending?: { messageId: number; at: number };
    /** pair：私聊整理時自動留日記（預設開，plans/bond.md 0.3） */
    pairAutoDiary?: boolean;
    /** 角色之間：讀者視角的概覽（plans/bond-batch6.md 第 1 節）；chapter 是寫的時候讀到第幾章 */
    pairOverview?: { text: string; at: number; chapter: number };
    /** 「讓 AI 補齊他們的過往」收下過的（新的在後面） */
    backstoryRuns?: BondBackstoryRun[];
    /** 角色之間：寫故事頁上次填的（篇幅、文風、視角） */
    pairStoryPrefs?: { words?: [number, number]; style?: string; pov?: string };
    /**
     * 拾光時間線上「羈絆這邊的標記」（plans/bond-batch2.md 1.2）：鍵是記憶 id（MemoryFragment.id，
     * pair 是話題盒 id）。不改記憶本身；記憶的正文、日期要改走神經鏈接同一條路。
     */
    memoryMarks?: Record<string, BondMemoryMark>;
    /** 「從最近的聊天挑幾件」上次掃到的那則訊息 id（plans/bond-batch2.md 3.2），之後只挑更新的 */
    /** 拾光片段寫過哪幾天（故事日期 key → 寫的時間）；一鍵補全照這個跳過，清空 AI 寫的時一起清（plans/bond-moments-v2.md） */
    fragmentDays?: Record<string, number>;
    /** 紀念日小卡的照片（首頁「下一個紀念日」那頁，2026-11-29）：行事曆紀念日的 id → 資料庫照片 id；上傳的照片也先存進資料庫（只有我） */
    anniversaryPhotos?: Record<string, string>;
    /** 紀念日照片的取景（紀念日 id → 照片上放在框中央的點＋放大倍數，utils/bond/photoFrame.ts）；換照片就清掉 */
    anniversaryPhotoFrames?: Record<string, { x: number; y: number; zoom: number }>;
    lastMomentScanId?: number;
    /** 主動產出設定（plans/bond-batch3.md 1.4）；沒設的類型照預設（utils/bond/output.ts） */
    output?: Partial<Record<BondOutputKind, Partial<BondOutputSetting>>>;
    /** 每一種上一次產出的時間（事件觸發或保底都算，下一輪從這裡起算） */
    outputLast?: Partial<Record<BondOutputKind, number>>;
    /** 有值得留下的事、還沒被寫進任何一份（事件觸發用） */
    outputEvents?: BondOutputEvent[];
    /** 留給以後（第 5 批）：TA 在大日子封一封，看到哪個時間點了（里程碑事件、相識紀念日；第一次看到只記起點、不補以前的） */
    charCapsuleCheckedAt?: number;
    /** 自己加的紙條標籤 */
    noteTags?: string[];
    /** 回顧與補算（2.6）：做過的時間；補算了過去的相處補到哪一天 */
    pactReview?: { reviewedAt?: number; backfilledAt?: number; backfilledTo?: string; skippedAt?: number };
    /** 親近與信任（plans/bond-batch4.md 1.8）：角色對你的兩條；開始記了才有 */
    feeling?: BondFeeling;
    /** 上一次記「長期冷落」的時間（一週一次） */
    feelingNeglectAt?: number;
    /** 事件卡在私聊開演：下一輪的系統提示詞帶這段情境（只帶一輪，帶過就清；plans/bond-batch4.md 2.3） */
    eventScene?: { entryId: string; cardId: string; text: string; at: number };
    /** 聊天先發展、等你確認的同步承認（2.4） */
    syncPending?: BondSyncProposal[];
    /** 同一段聊天／同一筆總結看到的關係變化只問一次：來源鍵 → 問過的時間 */
    syncAsked?: Record<string, number>;
    /** 每日總結提到圖鑑裡的禮物、等你確認要不要記進後續的（plans/bond-batch5.md 第 6 節；先問你，不自動寫） */
    giftFollowupPending?: BondGiftFollowupPending[];
    /** 對過禮物的總結：記憶 id → 對過的時間（同一筆只對一次，留最近的一些） */
    giftSummaryChecked?: Record<string, number>;
    updatedAt: number;
}

/** 每日總結抓到的一筆禮物後續（等你按「記進去」） */
export interface BondGiftFollowupPending {
    id: string;
    /** 圖鑑那件的 key（'o:<orderId>' 或 'e:<entryId>'） */
    giftKey: string;
    /** 抓到時那件叫什麼（那件刪了也看得懂） */
    giftTitle: string;
    text: string;
    memoryId?: string;
    /** 總結那天 */
    date?: string;
    at: number;
}

/** 同步承認（plans/bond-batch4.md 2.4）：看起來聊天裡已經發生了，等你按「對」 */
/** 空間怎麼開的：你按＋開／角色邀請你答應／從聊天收存／舊資料搬遷（有內容的算開著）／收起後再開 */
export type BondOpenVia = 'user' | 'invite' | 'collect' | 'migrate' | 'reopen';

export interface BondSyncProposal {
    id: string;
    /** 里程碑種類（together、proposal、married、bestFriends、reconciled…） */
    what: string;
    /** 要改成的階段；未指定路線看到告白成功時一併問要不要設路線 */
    stageTo?: string;
    routeTo?: BondRoute;
    date?: string;
    text: string;
    source: 'relationship' | 'summary' | 'story';
    evidence: { lineId?: string; messageIds?: number[]; memoryId?: string; /** 角色之間：哪一章故事 */ storyId?: string };
    /** 去重用的來源鍵 */
    key: string;
    at: number;
}

/** 親近與信任的兩條量表（0～100）。層有緩衝，不是直接拿數值換 */
export interface BondFeeling {
    closeness: number;
    trust: number;
    tier: { closeness: number; trust: number };
    /** 起點（估的或你設的）；事件帳改了從這裡重算 */
    start: { closeness: number; trust: number; at: number; how: 'estimate' | 'manual' };
    openHurts: BondFeelingHurt[];
    updatedAt: number;
}

export interface BondFeelingHurt {
    id: string;
    at: number;
    what: string;
    severity: 'mid' | 'major';
    /** 當初扣了多少（道歉＋補救最多回補 70%） */
    lost: { closeness: number; trust: number };
    repairedAt?: number;
    /** 道歉、補救回補過多少 */
    recovered?: { closeness: number; trust: number };
}

/** 親近與信任的事件帳（`bond_feeling_log` 表）：為什麼動了、動多少、依據 */
// ─── 好感度系統（plans/affinity.md；純邏輯 utils/affinity/engine.ts） ───

/** 六個內在維度：欣賞、相處自在、價值契合、被理解、信任、情感牽掛 */
export type AffinityDimKey = 'admire' | 'ease' | 'values' | 'understood' | 'trust' | 'care';
export type AffinityDifficulty = 'easy' | 'normal' | 'hard' | 'hell';
/** 單維變動的等級：模型只選這個，幅度由程式換 */
export type AffinityLevel = 'tiny' | 'clear' | 'shift' | 'major';
export type AffinityWeights = Record<AffinityDimKey, number>;
export interface AffinityDim {
    /** -100～100 */
    value: number;
    /** 有依據了沒（沒有＝未判定，公式裡當 0） */
    judged: boolean;
}
export type AffinityDims = Record<AffinityDimKey, AffinityDim>;
/** 四項獨立指標，0～100；沒有＝未判定。不進公式 */
export interface AffinityIndicators {
    attraction?: number;
    desire?: number;
    curiosity?: number;
    romance?: number;
}

export interface CharacterAffinitySettings {
    /** 沒設＝開；關掉＝不結算、提示詞一字不差 */
    enabled?: boolean;
    /** 新線的難度預設；沒設＝一般 */
    difficulty?: AffinityDifficulty;
    /** 角色專屬權重（六格加總 100）；沒有＝通用 */
    weights?: AffinityWeights;
    /** 「照人設幫我配」寫的理由 */
    weightsWhy?: string;
    /**
     * 依戀類型（plans/affinity-retreat.md）：曲線的形狀。沒設＝不開（等於安全型，提示詞與結算一字不差）。
     * 下面三格是進階，沒設就照類型的預設；設了以設的為準。讀一律走 utils/affinity/attachment.ts 的 resolveAttachment。
     */
    attachment?: AffinityAttachment;
    /** 波動係數 0.5～2：等級換成幅度後乘它，正負都乘 */
    volatility?: number;
    /** 回撤（恐懼迴避）：靠近之後自己退半步 */
    retreat?: AffinityRetreatSettings;
    /** 「照人設幫我配」建議依戀類型的理由 */
    attachmentWhy?: string;
    /** 會想多（plans/affinity-retreat.md 第 9 節）：對中性的事可能想歪、之後能澄清。沒設＝照類型（焦慮型開） */
    misread?: boolean;
}

export type AffinityAttachment = 'secure' | 'anxious' | 'fearful';

export interface AffinityRetreatSettings {
    enabled?: boolean;
    /** 升階之後退（預設開） */
    onStageUp?: boolean;
    /** 被深深理解／脆弱分享之後退（預設開） */
    onDeep?: boolean;
    /** 實際好感第一次到這些值也退 */
    thresholds?: number[];
    /** 相處自在掉多少（預設 tiny） */
    ease?: 'tiny' | 'clear';
    /** 同時情感牽掛 +tiny（想靠近但怕） */
    care?: boolean;
    /** 他為什麼怕（一句，進「正在退」那行） */
    why?: string;
}

/** 退法（跟著階段長大）：前期冷下來、中期找理由、後期說得出口 */
export type AffinityRetreatForm = 'cold' | 'excuse' | 'named';

/** 正在退（存在快照裡，重放會重建） */
export interface AffinityRetreatState {
    key: string;
    /** 開始退的那筆事件 */
    eventId: string;
    /** 開始時這條線結算到第幾輪（AffinityRecord.rounds） */
    startRound: number;
    form: AffinityRetreatForm;
    reason: string;
    why?: string;
    /** 這次相處自在實際掉了多少（回暖時補回） */
    lost: number;
    /** 這次實際好感掉了多少（≥0，回暖時補回） */
    lostActual: number;
}

/** 某一刻的整份狀態（重放的起點、每筆事件的前後） */
export interface AffinitySnapshot {
    dims: AffinityDims;
    /** 六維加權值（保留精度） */
    weighted: number;
    /** 實際好感（一位小數） */
    actual: number;
    /** 共同經歷階段 1～8 */
    stage: number;
    difficulty: AffinityDifficulty;
    weights: AffinityWeights;
    indicators: AffinityIndicators;
    /** 關係分寸：提示詞只帶這個和階段 */
    conduct: string;
    /** 受過的傷（重大的負面事實；補救過的留著標 repairedAt）。沒有＝空，不寫這個欄位 */
    hurts?: AffinityHurt[];
    /** 正在退（plans/affinity-retreat.md 第 5 節）；沒有＝沒在退 */
    retreat?: AffinityRetreatState;
    /** 用過的回撤 key（每個 key 一生一次） */
    retreatUsed?: string[];
    /** 結算到第幾輪之後才能再退（冷卻） */
    retreatCooldownUntil?: number;
    /** 可能想多了、還沒澄清的事（第 2 批；澄清了就拿掉）。沒有＝空，不寫這個欄位 */
    misreads?: AffinityMisread[];
}

/** 一件可能想多了的事（plans/affinity-retreat.md 第 9 節）：中性的事被想歪，只扣 tiny，澄清了照原量補回 */
export interface AffinityMisread {
    /** 想歪的那筆事件 id */
    id: string;
    at: number;
    fact: string;
    /** 那次真的扣掉的（澄清時照原量補回） */
    dims: AffinityDimChange[];
    /** 實際好感掉了多少（≥0） */
    lostActual: number;
}

/** 一筆傷（plans/affinity.md 第 3 批，從羈絆的親近與信任搬過來）：還沒修好的會進提示詞、事件卡也看它 */
export interface AffinityHurt {
    /** 造成這筆傷的事件 id */
    id: string;
    at: number;
    fact: string;
    severity: 'mid' | 'major';
    /** 當初六維扣掉的總量（補救最多回補 70%） */
    lost: number;
    repairedAt?: number;
    /** 補救回補過多少 */
    recovered?: number;
    /** 修好它的那筆事件 */
    repairedBy?: string;
}

export interface AffinityStageMark {
    stage: number;
    fact: string;
    at: number;
    eventId?: string;
}

/** 一條線、一個方向的關係紀錄（affinity_records 表） */
export interface AffinityRecord {
    /** 'aff:' + lineKey（角色之間再加 ':' + toId） */
    id: string;
    /** 跟羈絆同一個格式（bondIdForChar：charId::personaKey） */
    lineKey: string;
    /** 誰的看法 */
    charId: string;
    toKind: 'persona' | 'char';
    toId: string;
    /** 這條線自己的設定；還沒建檔也能先存 */
    setup?: {
        difficulty?: AffinityDifficulty;
        start?: { stage: number; reason: string };
    };
    /** 建檔那一刻（重放的起點）；沒有＝還沒建檔 */
    start?: {
        how: 'estimate' | 'manual' | 'fresh';
        at: number;
        snapshot: AffinitySnapshot;
        /** 升到起始階段的那句依據 */
        stageFact?: string;
        why?: string;
        /** 估的時候照的前史：材料裡寫明兩人前史的那句原文（模型照抄、本機驗證過在材料裡，2026-12-15） */
        backstory?: string;
        /** 異常值檢查沒過、照上限收的：待確認 */
        flagged?: boolean;
    };
    /** 現在的狀態（＝起點＋事件帳重放的結果） */
    state?: AffinitySnapshot;
    /** 每升一階留一句事實（含起始那階） */
    stageLog: AffinityStageMark[];
    /** 最近幾筆事實（id＋一句），評估提示詞同步讀，讓模型認得「這件記過了」 */
    recent?: Array<{ id: string; fact: string }>;
    /** 還沒建檔時從羈絆搬過來、還沒修好的傷：建檔時放進起點（第 3 批） */
    carriedHurts?: AffinityHurt[];
    /** 羈絆的「親近與信任」搬過來的時間（第 3 批；有＝搬過了，不再搬） */
    legacyFeelingAt?: number;
    /** 最近一筆事實讓實際好感動了多少（見面預設的 {{affinity_change}} 讀它）；沒有＝還沒有事件 */
    lastChange?: number;
    /** 這條線結算過幾輪（開了回撤的角色才記；電話、見面一場算 2 輪）：回撤的冷卻與「自己平復」照它算 */
    rounds?: number;
    /** 正在估算（開始的時間） */
    building?: number;
    /** 估算失敗的原因（下次再試會清掉） */
    buildError?: string;
    updatedAt: number;
}

export interface AffinityDimChange {
    key: AffinityDimKey;
    level: AffinityLevel;
    dir: 1 | -1;
    /** 夾進等級那一檔之後、防刷之後真的加上去的量 */
    amount: number;
    why?: string;
}

/** 事件帳的一筆（affinity_events 表） */
export interface AffinityEvent {
    id: string;
    recordId: string;
    at: number;
    /** fact：一件新事實；state：只更新四項指標／關係分寸；manual：手動調整 */
    kind: 'fact' | 'state' | 'manual';
    scene: 'chat' | 'date' | 'call' | 'group' | 'story' | 'pair' | 'summary' | 'manual' | 'retreat';
    /** 結算時那幾則回覆（重新生成／刪掉就靠它找回來） */
    messageIds?: number[];
    /** 事後得知真相之類：關聯原事件，只算新影響 */
    relates?: string;
    fact?: string;
    /** 防刷用的類別（固定清單，見 engine 的 AFFINITY_TAGS） */
    tag?: string;
    /** 模型給的原始判斷（重放時照它重算，防刷結果可能不同） */
    input?: {
        dims: Array<{ key: AffinityDimKey; level: AffinityLevel; dir: 1 | -1; amount?: number; why?: string }>;
        stageUp?: { to: number; fact: string };
    };
    /** 手動調整：改了什麼（都不加不扣實際好感） */
    set?: {
        dims?: Partial<Record<AffinityDimKey, number | null>>;
        stage?: number;
        difficulty?: AffinityDifficulty;
        weights?: AffinityWeights;
        reason?: string;
    };
    indicators?: AffinityIndicators;
    conduct?: string;
    /** 以下是結算結果（重放時重寫） */
    applied?: AffinityDimChange[];
    stageTo?: number;
    before?: AffinitySnapshot;
    after?: AffinitySnapshot;
    change?: number;
    limitedBy?: 'step' | 'room' | 'negCap' | 'turnCap' | 'dayCap' | 'misreadDay';
    /** 同一次評估落地的事件共用一個（輪閘照它算） */
    batch?: string;
    /** 落地當時的規則（重放照它算，不照角色卡現在的設定）；沒有＝舊規則：波動 1、沒有總閘 */
    rules?: { v: 1; vol?: number };
    /** 回撤（plans/affinity-retreat.md）：start 開始退、warm 回暖、calm 自己平復、press 被逼（評估記的那筆） */
    retreat?: {
        kind: 'start' | 'warm' | 'calm' | 'press';
        key?: string;
        /** 同一次一起命中、也算用掉的 key */
        alsoKeys?: string[];
        form?: AffinityRetreatForm;
        reason?: string;
        why?: string;
        startRound?: number;
        /** 結束時：冷卻到第幾輪 */
        until?: number;
    };
    /** 重放時撐不起來、等於沒發生（例如觸發它的那筆被撤回了）。結算結果，重放時重寫 */
    voided?: boolean;
    deletedAt?: number;
    /** 為什麼撤回：你按的、訊息刪了、重新生成 */
    deletedWhy?: 'undo' | 'message' | 'regenerate';
    /** 這筆記下了一筆傷（結算結果，重放時重寫） */
    hurt?: 'mid' | 'major';
    /** 這筆修好了哪一筆傷（結算結果，重放時重寫） */
    repairs?: string;
    /** 這筆澄清了哪一件想多了的事（結算結果，重放時重寫） */
    clarifies?: string;
    /**
     * 從羈絆「親近與信任」搬過來的舊紀錄（第 3 批）：只留著看、不計分（建檔時已經參考過那兩個數字）。
     * 原本的 Δ 和類別照存。
     */
    legacy?: {
        from: 'bondFeeling';
        category: string;
        delta: { closeness: number; trust: number };
        source: 'eval' | 'summary' | 'neglect' | 'manual';
        hurt?: boolean;
        repairs?: string;
    };
}

export interface BondFeelingEvent {
    id: string;
    bondId: string;
    at: number;
    what: string;
    /** 事件類別（防刷、上限照它算） */
    category: string;
    cause: 'malice' | 'careless' | 'unavoidable' | 'repaired' | 'repeated' | 'positive';
    delta: { closeness: number; trust: number };
    before: { closeness: number; trust: number };
    /** 這件事記了一筆傷（重大負面）；修好了哪一筆 */
    hurt?: { id: string; severity: 'mid' | 'major' };
    repairs?: string;
    source: 'eval' | 'summary' | 'neglect' | 'manual';
    evidence?: { messageIds?: number[]; memoryId?: string };
    editedAt?: number;
    deletedAt?: number;
}

/**
 * 羈絆的完成紀錄與積點（plans/bond-batch4.md 1.3，`bond_ledger` 表）。一筆＝一個約定的一期，
 * 或一個成就、或某天的一件事實（`fact:*`，0 分，連續天數和成就用）。
 * id 是 `${bondId}|${key}|${periodKey}`：同一期只會有一筆，自動判、手動補不會重複加分。
 */
export interface BondLedgerRow {
    id: string;
    bondId: string;
    /** 約定：模板做的是 `tpl:<模板 id>`（刪掉重建也接得上），自訂的是約定 id；成就 `ach:<id>`；事實 `fact:<種類>` */
    key: string;
    /** 約定的 id（模板做的也記，方便跳回去）；成就、事實沒有 */
    promiseId?: string;
    /** 每天 'YYYY-MM-DD'、每週 'YYYY-Www'、每月 'YYYY-MM'、每年 'YYYY'、一次性 'once'；成就照次數 'n:10' 或旅行 id */
    periodKey: string;
    at: number;
    /** 記下當時的分數（之後改分數不回頭改舊紀錄）；事實 0 分 */
    points: number;
    how: 'auto' | 'manual' | 'ai' | 'backfill';
    /** 顯示用的名字快照（約定內容、成就名）：約定刪了也看得懂 */
    label: string;
    /** 依據 */
    evidence?: { messageIds?: number[]; reason?: string; refId?: string };
    /** AI 判讀說沒做到（留著免得重判；不算分，你可以手動補，同一筆會被蓋掉） */
    miss?: boolean;
    /** 你撤銷的：留著但不算分，可以恢復 */
    revokedAt?: number;
}

/** 主動產出的類型（plans/bond-batch3.md 1.4） */
/** 主動產出的種類；'wish' 是第 4 批加的（角色寫一個自己的願望） */
export type BondOutputKind = 'diary' | 'question' | 'note' | 'essay' | 'wish' | 'letter';

export interface BondOutputSetting {
    enabled: boolean;
    /** 每隔幾天一次（區間；在區間裡挑一天，不固定週期） */
    everyDays: [number, number];
    /** 篇幅（舊的三檔；沒填 chars 時拿它換成預設字數，utils/bond/output.ts 的 OUTPUT_CHARS） */
    length: 'short' | 'medium' | 'long';
    /** 篇幅：大約幾字到幾字（設定頁填的兩格；沒填照 length 換） */
    chars?: [number, number];
    /** 文風（空＝照角色個性；四種都能填） */
    style?: string;
    /** 投遞時段（你的裝置時間 'HH:MM'）；沒設＝全天 */
    window?: { from: string; to: string };
    /** 同步進私聊（另外傳一則訊息；不影響知不知道） */
    syncToChat: boolean;
    /** 暫停到這個時間（epoch 毫秒），到期自己恢復 */
    pausedUntil?: number;
}

export interface BondOutputEvent {
    kind: 'daily_summary' | 'date_end' | 'moment' | 'note_received' | 'question_received' | 'milestone' | 'anniversary' | 'silence' | 'letter_received';
    at: number;
    ref?: string;
}

/** 拾光問答（plans/bond-batch3.md 1.2）：一張卡一題，一輪一輪的回答 */
export interface BondQuestion {
    prompt: string;
    origin: 'ai_suggest' | 'user' | 'char';
    topic?: BondQuestionTopic;
    rounds: BondQuestionRound[];
}

export type BondQuestionTopic = 'habit' | 'memory' | 'choice' | 'relationship' | 'daily' | 'custom';

export interface BondQuestionRound {
    startedAt: number;
    /** 這一輪誰先答（發起的人）：'user' 或角色 id */
    openedBy: string;
    user?: BondAnswer;
    char?: BondAnswer;
    /** 雙方都交出（封存或跳過）那刻 */
    revealedAt?: number;
}

export interface BondAnswer {
    text: string;
    /** draft：暫存（只有自己知道）；sealed：封存等對方；skipped：跳過 */
    state: 'draft' | 'sealed' | 'skipped';
    at: number;
}

/** 心靈角落的紙條（plans/bond-batch3.md 1.3） */
export interface BondSlip {
    tags: string[];
    /** 在回哪張紙條 */
    replyTo?: string;
    /** 收到的那方標的狀態；有回應不等於說開 */
    state?: 'want_to_talk' | 'responded' | 'resolved';
    /** 收到的那方讀過的時間 */
    seenAt?: number;
    /** 投遞的時間（status 變 published 那刻） */
    deliveredAt?: number;
}

export interface BondMemoryMark {
    favorite?: boolean;
    /** 從時間線收起（不刪） */
    hidden?: boolean;
}

/** 事件什麼時候發生；可以不確定（紀要 3.1：不捏造精確日期） */
export type BondEventDate =
    | { precision: 'day'; date: string }
    | { precision: 'month'; date: string }
    | { precision: 'period'; label: string; date?: string }
    | { precision: 'unknown' };

/** 一張卡從哪來，能點回去（plans/bond-batch2.md 1.1） */
export type BondSource =
    /** 私聊（lineId＝lineKey）或角色私聊（lineId＝pair~A~B）；snippet 是收存當下的原文快照 */
    | { type: 'message'; lineId: string; messageIds: number[]; snippet: string; at: number }
    | { type: 'date'; storyId: string; charId: string; messageIds: number[]; snippet: string; at: number }
    | { type: 'memory'; charId: string; memoryId: string }
    | { type: 'photo'; galleryId: string }
    /** 角色之間：從哪一章故事長出來的（plans/bond-batch6.md 2.3） */
    | { type: 'story'; entryId: string }
    /** 拾光片段從群聊來的（plans/bond-moments-v2.md「多角度」）；點了開那個群 */
    | { type: 'group'; groupId: string; messageIds: number[]; snippet: string; at: number }
    /** 拾光片段從朋友圈來的 */
    | { type: 'moment'; postId: string; snippet: string; at: number }
    /** 角色之間「讓 AI 補齊他們的過往」那一次寫的（plans/bond-backstory.md）；撤回時照 runId 找 */
    | { type: 'backstory'; runId: string };

/** 一張卡建在什麼上面（隨筆 → 片刻／記憶；後記 → 原隨筆）；撤回時用來找誰依賴誰 */
export type BondLink =
    | { type: 'entry'; id: string }
    | { type: 'memory'; charId: string; memoryId: string };

/** 角色之間的一章故事（plans/bond-batch6.md 2.5） */
export interface BondStory {
    chapter: number;
    /** 'narrator'＝旁白；否則是角色 id */
    pov: string;
    direction?: string;
    scene?: string;
    words?: [number, number];
    /** 存下時寫的 80～150 字摘要（之後的章節、概覽、提示詞讀它） */
    summary: string;
    /** 獨立一篇：寫的時候沒帶前情 */
    standalone?: boolean;
    /** 回寫各區的時間（重新整理會更新） */
    extractedAt?: number;
    /** 回寫時寫到卡片以外的地方（話題盒、記憶宮殿），刪改這一章時照它撤回（plans/bond-batch6.md 第 7 節） */
    derived?: {
        topics?: Array<{ charId: string; topicId: string }>;
        palace?: Array<{ charId: string; nodeId: string }>;
        /** 好感度（plans/affinity.md 13.3）：這一章讓 charId 怎麼看 toId 記下的事件 id；刪這一章、重新整理時撤回 */
        affinity?: Array<{ charId: string; toId: string; eventIds: string[] }>;
    };
}

/** 拾光的一則片段（plans/bond-moments-v2.md）：哪個時刻、什麼樣的事、引一句原話 */
export interface BondFragment {
    /** 日常／約會／爭執…（utils/bond/fragment.ts 的清單；你改過也存這格） */
    tag: string;
    /** 'HH:MM'，故事時鐘 */
    time?: string;
    /** 引的那則訊息的時間戳（真實） */
    at: number;
    /** 引一句原話：誰說的（'user'＝你；角色寫角色 id；群裡別人說的寫名字）、照抄的字、哪一則 */
    quote?: { who: string; text: string; messageId?: number };
    /** 寫那句心裡話的角色 id */
    voice: string;
    /**
     * 從哪個角度來的（plans/bond-moments-v2.md「多角度」）：
     * chat 私聊、date 見面、group 群聊（你在場的群）、aside TA 跟別人私下提起你、
     * life TA 的一天（日程、意識流）、moments 朋友圈、inner 心聲（回覆後的內心獨白）。
     */
    from: BondFragmentFrom;
    /** 角度的小標：群名、「跟小雨私聊」…；私聊、見面不帶 */
    context?: string;
}

export type BondFragmentFrom = 'chat' | 'date' | 'group' | 'aside' | 'life' | 'moments' | 'inner';

/** 羈絆裡的一張卡（bond_entries 表）。第 2 批：片刻、隨筆；第 3 批：問答、紙條（日記在 diaries 表） */
export interface BondEntry {
    id: string;
    bondId: string;
    kind: 'moment' | 'essay' | 'question' | 'note' | 'wish' | 'promise' | 'habit' | 'milestone' | 'eventCard' | 'gift' | 'letter' | 'capsule' | 'story' | 'diary';
    /** 'user'＝你（哪張卡看 bondId）；角色寫的是角色 id */
    author: string;
    title?: string;
    /** 片刻：發生了什麼（事實）；隨筆：角色的感想 */
    text: string;
    /** 片刻：你補的一句話 */
    note?: string;
    eventDate: BondEventDate;
    writtenAt: number;
    sources: BondSource[];
    links: BondLink[];
    /** 後記：是哪篇隨筆的後記 */
    afterwordOf?: string;
    /** 片刻一律 published；隨筆生成後是 draft，你收下才 published（只有 published 進提示詞） */
    status: 'published' | 'draft';
    favorite?: boolean;
    hidden?: boolean;
    createdBy: 'user' | 'ai';
    /** 第一次被你編修前的原文 */
    originalText?: string;
    revisedAt?: number;
    /** 依賴的那件事被刪掉、你選了「留著」時標的（卡片上顯示「原本關聯的那件事已刪除」） */
    orphanedLinks?: BondLink[];
    /** 問答：題目和每一輪的回答（text 放題目的副本，方便列表與搜尋） */
    question?: BondQuestion;
    /** 紙條：標籤、回應、狀態（text 是紙條內容） */
    slip?: BondSlip;
    /** 你讀過的時間（角色寫的隨筆、出的題用；紙條看 slip.seenAt） */
    seenAt?: number;
    /** 約定分頁（plans/bond-batch4.md 第 1 節）：願望、共同約定、默契、里程碑、事件卡；text 是內容 */
    wish?: BondWish;
    promise?: BondPromise;
    habit?: BondHabit;
    milestone?: BondMilestone;
    eventCard?: BondEventCard;
    /** 珍藏（plans/bond-batch5.md 第 1 節）：禮物；text 是名稱或一句描述 */
    gift?: BondGift;
    /** 珍藏：信件；text 是信文 */
    letter?: BondLetter;
    /** 拾光片段（plans/bond-moments-v2.md）：從聊天／見面生成的一則；text 是寫的人那一兩句心裡話 */
    fragment?: BondFragment;
    /** 珍藏：留給以後；text 是封存的內容 */
    capsule?: BondCapsule;
    /** 角色之間：一章故事（plans/bond-batch6.md 2.5）；text 是全文、title 是章名 */
    story?: BondStory;
    /** 角色之間：一篇日記（作者是角色 id；不是交換日記那張表）；text 是內容 */
    diary?: {
        date: string;
        /** story＝故事回寫、button＝你按「讓某某寫一篇」、auto＝私下聊滿一大段自動寫的 */
        origin?: 'story' | 'button' | 'auto';
        /** auto：那段私下聊天整理成的話題盒 id */
        fromTopics?: string[];
    };
    updatedAt: number;
}

/**
 * 留給以後（plans/bond-batch5.md 1.3、第 4 節）：封起來、條件到了才拆。寫的人是 entry.author。
 * 封著的時候連寫的人自己（你）也看不到內容；對方只知道有一封、封面那句和條件。
 */
export interface BondCapsule {
    /** 給誰：'user'、角色 id、'both'（一起打開：兩人各寫一封、pairWith 互指，同時拆） */
    to: string;
    openWhen:
        | { kind: 'date'; date: string }
        /** 行事曆的紀念日：封的時候算好下一次是哪天（date） */
        | { kind: 'anniversary'; eventId: string; title?: string; date: string }
        | { kind: 'level'; level: number }
        | { kind: 'stage'; stage: string; label?: string };
    /** 封面那句（雙方都看得到） */
    cover?: string;
    paperStyle?: string;
    signature?: string;
    /** 一起附上的資料庫照片 */
    photos?: string[];
    sealedAt: number;
    /** 條件達成的時間（tick 記；到這時才能照常拆） */
    dueAt?: number;
    openedAt?: number;
    /** 沒到期就拆了 */
    openedEarly?: boolean;
    /** 一起打開：另一封的 id */
    pairWith?: string;
    /** 為什麼封的（TA 在大日子封的：里程碑、事件卡、相識紀念日） */
    origin?: 'manual' | 'together' | 'milestone' | 'eventCard' | 'anniversary';
}

/**
 * 信件（plans/bond-batch5.md 1.2）。寄件人是 entry.author（'user' 或角色 id）。
 * 草稿＝status 'draft'、沒有 sentAt；寄出＝published＋sentAt；對方收到＝arrivedAt（馬上到的寄出就到，慢寄的到 deliverAt 由 tick 投遞）。
 * 還沒到的信不算對方知道：不進收件人的提示詞、也不在收件人的清單上。
 */
export interface BondLetter {
    /** 收件人：'user' 或角色 id */
    to: string;
    /** 信紙（交換日記那六種）、署名 */
    paperStyle?: string;
    signature?: string;
    sentAt?: number;
    /** 慢寄：預計這時候到（真實時間）；沒有＝寄出就到 */
    deliverAt?: number;
    /** 真的到了對方手上（聊天裡落「信到了」那張小卡的時間） */
    arrivedAt?: number;
    /** 收件人讀了（角色收的信，到了就算讀了） */
    readAt?: number;
    /** 回哪一封 */
    replyTo?: string;
    /** story＝角色之間的故事裡寫了一封信，回寫時由寄信的那位另外寫全文 */
    origin: 'manual' | 'reply' | 'output' | 'eventCard' | 'story';
}

/**
 * 禮物（plans/bond-batch5.md 1.1）。購物中心的送禮單不另存一份：圖鑑照訂單現排，
 * 你在那件上補了東西才寫一張卡，用 orderId 疊上去。
 */
export interface BondGift {
    /** 'out'＝你送 TA、'in'＝TA 送你；角色之間：'out'＝bond.charId 那位送另一位、'in'＝另一位送他 */
    dir: 'out' | 'in';
    /** 共同的物品（兩人一起有的東西，不算誰送誰；例如房子的鑰匙、合照）。有它時 dir 不看 */
    shared?: boolean;
    /** 打算送 → 已買 → 已送；TA 送的一出現就是 given。連了訂單的照訂單配送進度算，這格只是快照 */
    state: 'planned' | 'bought' | 'given';
    items?: Array<{ name: string; qty?: number; emoji?: string; shop?: string; price?: number }>;
    orderId?: string;
    /** 打算送的前三天在首頁提醒過、你按了「知道了」 */
    remindedAt?: number;
    /**
     * 購物中心那張單算不算禮物（你手動改過才有）：true＝算（外賣也收進圖鑑），false＝不算（移出圖鑑）。
     * 沒改過照預設：商城買的算、外賣不算（日常互相點吃的是照顧，不是要留著的禮物）。
     */
    counts?: boolean;
    /** 聊天裡那張購物卡（跳回原文用） */
    messageId?: number;
    /** 資料庫照片 id */
    photos?: string[];
    occasion?: string;
    /** 收到時的反應（TA 那句、或你寫的） */
    reaction?: string;
    /** 打算送：哪天（日期 key）、從誰的願望來、對到購物中心哪件商品 */
    plannedFor?: string;
    fromWishId?: string;
    productName?: string;
    followups?: BondGiftFollowup[];
    boughtAt?: number;
    givenAt?: number;
    /** TA 偷偷打算的：送出前你看不到；送出時記「準備了幾天」 */
    secret?: { plannedAt: number; when?: string; revealedAt?: number };
}

export interface BondGiftFollowup {
    id: string;
    at: number;
    /** 'user' 或角色 id */
    by: string;
    text: string;
    source?: BondSource;
}

/** 願望（plans/bond-batch4.md 1.1，紀要 3.5）：看見不等於答應；談妥才變成共同約定 */
export interface BondWish {
    /** 誰的願望：'user'＝你、角色 id＝TA、'both'＝我們想一起完成的 */
    owner: string;
    state: 'want' | 'agreed' | 'done' | 'shelved';
    /** 對方表示支持（不等於答應一起做） */
    support?: { by: string; at: number; words?: string; /** 對方也想一起做（還不是約定，要另外談成） */ together?: boolean };
    /** 談妥了：變成哪一個共同約定 */
    promiseId?: string;
    doneAt?: number;
    /** 完成時連到的拾光（片刻、記憶） */
    doneLinks?: BondLink[];
}

export type BondPromiseRepeat =
    | { kind: 'once' }
    | { kind: 'daily' }
    | { kind: 'weekly'; days?: number[] }
    | { kind: 'monthly' }
    | { kind: 'everyNDays'; n: number }
    | { kind: 'yearly'; date: string };

/** 共同約定的完成依據（plans/bond-batch4.md 1.2；自動判定在第 4b 批） */
export type BondTaskCheck =
    | { kind: 'record'; record: 'chat' | 'deepChat' | 'goodnight' | 'photo' | 'call' | 'date' | 'music' | 'gift' | 'letter'; min?: number }
    | { kind: 'manual' }
    | { kind: 'ai'; hint: string }
    | { kind: 'keyword'; words: string[]; both: boolean };

/** 共同約定（含任務）：雙方都說好才成立 */
export interface BondPromise {
    repeat: BondPromiseRepeat;
    /** 參與者（身份卡 × 角色就是你和 TA） */
    participants: string[];
    check: BondTaskCheck;
    /** 計分；沒有＝單純的約定 */
    points?: number;
    /** 誰說好了（時間）；兩邊都有才成立 */
    agreedBy: { user?: number; char?: number };
    /** 對方的回應（答應、想改一下、先不要）的原話 */
    reply?: { by: string; at: number; words: string; answer: 'yes' | 'tweak' | 'no' };
    state: 'proposed' | 'active' | 'paused' | 'done' | 'dropped';
    fromWishId?: string;
    templateId?: string;
    /** 連續天數紀念（重複的約定才有；第 4b 批算） */
    streak?: { current: number; best: number; lastDay?: string; brokeOn?: string };
}

/** 我們的默契（plans/bond-batch4.md 1.4，紀要 6.2）：雙方都確認才算 */
export interface BondHabit {
    confirmedBy: { user?: number; char?: number };
    origin: 'agreed' | 'formed';
    /** 對方的回應（認／不認）的原話 */
    reply?: { by: string; at: number; words: string; answer: 'yes' | 'no' };
    examples?: BondLink[];
    state: 'proposed' | 'active' | 'retired';
}

/** 里程碑：已經發生的關係大事（plans/bond-batch4.md 1.5）；日期在 eventDate */
export interface BondMilestone {
    /** 什麼事（內建清單的 id 或 'custom'） */
    what: string;
    /** 怎麼記下來的 */
    via: 'manual' | 'eventCard' | 'chat' | 'memory' | 'review' | 'streak' | 'achievement' | 'story';
    /** 那時把階段改成什麼（有改才有） */
    stageTo?: string;
    /** 同時記成的紀念日（行事曆 CalendarEvent id） */
    anniversaryId?: string;
}

/** 事件卡（plans/bond-batch4.md 1.5、2.2；第 4d 批） */
export interface BondEventCard {
    cardId: string;
    state: 'locked' | 'unlocked' | 'playing' | 'done' | 'setAside';
    unlockedAt?: number;
    venue?: 'chat' | 'date';
    startedAt?: number;
    outcome?: { result: 'yes' | 'notYet' | 'other'; at: number; note?: string; storyId?: string };
    /** 演過的每一次（還沒、換方向的也留著） */
    history?: Array<{ result: 'yes' | 'notYet' | 'other'; at: number; note?: string; venue?: 'chat' | 'date' }>;
    /** 開演時帶進去的願望、拾光（你可以勾掉） */
    context?: { wishIds?: string[]; itemKeys?: string[]; giftKeys?: string[] };
}
