
import { charAliases, charIdentityLines, normalizeAliases } from './charIdentity';
import { buildEmotionInjection, chatEmotionTime, type EmotionTime } from './emotionDecay';
import { emotionLineNote, withEmotionLineNote } from './emotionLine';
import { chatMemoryTime } from './dateStoryTime';
import { CharacterProfile, UserProfile, DailySchedule, MountedWorldbook } from '../types';
import { normalizeUserImpression } from './impression';
import { lineViewPersonaKey, personaNameForKey, REAL_IDENTITY_PERSONA_ID } from './userPersona';
import { personaExtraSetting } from './personaSetting';
import { formatPersonaLinksBlock, sameIdentityKeys } from './personaLinks';
import { formatCastRelationsBlock } from './castRelations';
import { getCharNameById, getCharRelations, getRegisteredCharacter } from './charNameRegistry';
import { altIdentityBlock, altMaskBlock, altPersonaView, isAltResolved } from './charAlt';

/**
 * 關係線（plans/persona-line-batch1-2.md 第 6 節）：記憶片段不是這條線的，標清楚是跟誰的。
 * char 是線視圖時知道現在是哪條線；片段沒標 personaKey 的算主線。只有一條線的角色永遠回空字串。
 */
function fragmentLineLabel(
    char: Pick<CharacterProfile, 'primaryPersonaKey' | 'knownPersonaKeys' | 'altKnowledge'>,
    fragment: { personaKey?: string; personaName?: string },
    user?: Pick<UserProfile, 'personaLinks'>,
): string {
    const current = lineViewPersonaKey(char) || char.primaryPersonaKey;
    const own = fragment.personaKey || char.primaryPersonaKey;
    if (!current || !own || current === own) return '';
    // 角色知道那張卡就是現在這個人（小號，plans/persona-line-batch4.md）
    if (user && sameIdentityKeys(char, user, current).includes(own)) {
        return `〔這是TA用「${fragment.personaName || '另一個身份'}」的身份跟你經歷的事〕`;
    }
    return `〔這是你跟「${fragment.personaName || '另一個人'}」之間的事，現在跟你說話的人不一定知道〕`;
}
import { isScheduleFeatureOn } from './scheduleFeature';
import { buildScheduleInjection as buildScheduleInjectionText } from './scheduleInjection';
import { renderTimeBlock } from './timeBlockCore';
import { resolveCharTimeZone, nowInTimeZone } from './timezone';
import { hasTimeAwareness, resolveTimeAwareness } from './timeAwareness';
import { resolveCharCalendar, isFictionalCalendar } from './worldCalendar';
import {
    expandWorldbookMacros,
    formatWorldbookSection,
    resolveWorldbookEntries,
    splitWorldbookSections,
    type WorldbookScanMessage,
} from './worldbook';
import { formatDialogueExamplesBlock, shouldIncludeDialogueExamples } from './dialogueExamples';
import { buildTriggeredLinesPrompt, formatSignatureLinesBlock, latestUserText } from './fixedLines';
import { buildSARModulePrompt } from './vrWorld/sarModuleRuntime';
import { getCachedUserHolidayReminder, type UserHolidayConfig } from './userHolidays';
import { withGlobalWorldbooks } from './globalWorldbooks';

import { bondForChar, bondForPair } from './bond/registry';
import { bondPromptBlock, pairRouteNote } from './bond/prompt';
import { diariesOfBondSync } from './bond/diaryRegistry';
import { bondLedgerOf } from './bond/ledgerRegistry';
import { giftOrdersOfLine } from './bond/giftOrderRegistry';
import { lineFor, lineKey } from './chatLine';
import { getLocalDateKey } from './localDate';
import { storyDateLabel, type StoryTimeMap } from './storyTimeMap';
import { fragmentDateLabel } from './memoryFragmentDate';
import { basicsLines } from './birthday';
import { bondEntriesOf } from './bond/entryRegistry';
import { bondIdForChar } from './bond/model';
import { affinityPromptBlock } from './affinity/promptBlock';
/**
 * 「互動對象 (User)」塊的唯一拼裝口徑，私聊/群聊共用——名字/設定/備註永遠顯示（備註留空顯示"無"），
 * 性別、補充設定選填，留空就不佔提示詞篇幅。補充設定是舊的「自定義設定」「其他補充」合起來的一行（utils/personaSetting.ts）。
 */
export function formatUserProfileBlock(user: UserProfile, holidayLine = ''): string {
    let block = `### 互動對象 (User)\n`;
    // 節假日感知（utils/userHolidays.ts）：用戶那邊今天放假／補班才有這一行，緊跟標題，雲端插的位置也是這裡
    if (holidayLine) block += `- ${holidayLine}\n`;
    block += `- 名字: ${user.name}\n`;
    // 別名（plans/character-identity-fields.md 第 3 批）：這張身份卡的其他名字，填了才出這行
    const aliases = normalizeAliases(user.aliases, user.name);
    if (aliases.length) block += `- 別名: ${aliases.join('、')}\n`;
    // 性別、國籍、生日（plans/profile-basics.md）：身份卡沒填就沒有；性別那行跟以前一字不差
    for (const line of basicsLines(user, getLocalDateKey())) block += `${line}\n`;
    block += `- 設定/備註: ${user.bio || '無'}\n`;
    const extra = personaExtraSetting(user);
    if (extra) block += `- 補充設定: ${extra}\n`;
    return block + `\n`;
}

/** buildCoreContext 的各段（每段自帶結尾換行，沒有就是空字串）。 */
export interface CoreContextSections {
    worldbookBeforeCharacter: string;
    header: string;
    identity: string;
    timeAwareness: string;
    selfInsights: string;
    worldview: string;
    worldbookAfterCharacter: string;
    worldbookBeforeExamples: string;
    dialogueExamples: string;
    signatureLines: string;
    worldbookAfterExamples: string;
    userProfile: string;
    impression: string;
    /** 你和這條線上的你的羈絆：路線、階段、鎖定、此刻的我們（plans/bond-batch1.md 2.1；沒設時空字串） */
    bond: string;
    /** 你對這條線上的你走到哪了（好感度，plans/affinity.md 第 5 節；沒開、沒建檔時空字串） */
    affinity: string;
    /** 你身邊的人（關係清單，雙向；utils/castRelations.ts） */
    relations: string;
    roomPlates: string;
    memoryBank: string;
    memoryPalace: string;
    emotionBuff: string;
    worldbookAuthorsNoteTop: string;
    worldbookAuthorsNoteBottom: string;
    antiFiller: string;
    triggeredLines: string;
}

/** buildCoreContext 接各段的順序 */
export const CORE_SECTION_ORDER: Array<keyof CoreContextSections> = [
    'worldbookBeforeCharacter', 'header', 'identity', 'timeAwareness', 'selfInsights', 'worldview',
    'worldbookAfterCharacter', 'worldbookBeforeExamples', 'dialogueExamples', 'signatureLines', 'worldbookAfterExamples',
    'userProfile', 'impression', 'bond', 'affinity', 'relations', 'roomPlates', 'memoryBank', 'memoryPalace', 'emotionBuff',
    'worldbookAuthorsNoteTop', 'worldbookAuthorsNoteBottom', 'antiFiller', 'triggeredLines',
];

/** 表達底線：私聊、見面等單人場景的角色塊都帶（群聊不帶）。私聊內建預設把它列成一條文風（utils/chatPresetSession.ts） */
export const ANTI_FILLER_BLOCK = `### 表達底線 (Anti-Filler)\n當你覺得"沒什麼可說"的時候，不要用空泛的感慨、萬能句式或華麗排比去填充——那是沒話找話，對方一眼就能看出來。素材永遠比你以為的多：對方的用詞、ta 怎麼說的、ta 沒說的部分、此刻的情境、你們的過去、你心裡閃過的念頭——挑一兩條往深處走就夠了。寧可一個具體的小細節，不要一句誰都能說的話。\n\n`;

const emptyCoreSections = (): CoreContextSections =>
    Object.fromEntries(CORE_SECTION_ORDER.map(key => [key, ''])) as unknown as CoreContextSections;

/**
 * Memory Central
 * 負責統一構建所有 App 共用的基礎角色上下文 (System Prompt)。
 * 包含：身份設定、用戶畫像、世界觀、核心記憶、詳細記憶、以及角色內心看法。
 */
export const ContextBuilder = {

    /**
     * SAR 模塊的唯一上下文出口。調用方按自身輸出格式選擇 chat/date，避免把模塊規則
     * 複製進每個 App，也避免誤改基礎人設、記憶召回或情緒狀態本身。
     */
    buildSARModuleContext: (
        char: CharacterProfile,
        user: UserProfile,
        surface: 'chat' | 'date',
    ): string => buildSARModulePrompt(char, user, surface),

    /**
     * 構建角色設定+記憶上下文（角色名、核心指令、世界觀 + 月度總結 & 當月日度總結）
     * 用於情緒評估，不包含世界書、印象、用戶畫像等重型數據，不截斷
     *
     * @param options.skipMemories 跳過月度總結和日度記錄（開啟記憶宮殿時用向量記憶替代）
     * @param options.memoryTime 記憶上的日期照哪把尺（utils/storyTimeMap.ts）；不給＝照這張卡那條線的私聊時鐘
     *   （dateStoryTime.ts 的 chatMemoryTime：日度總結是照私聊寫的），給 null＝照現實。
     *   架空曆法的世界照時間線寫。私聊沒設時間、角色跟設備同一個時區、不在架空世界時一字不差（2026-12-31，時間收尾）
     */
    buildRoleSettingsContext: (char: CharacterProfile, options?: { skipMemories?: boolean; memoryTime?: StoryTimeMap | null }): string => {
        // 小號（關係線第 7 批）：本人的設定，名字寫清楚是誰在用小號，再加「你現在用的小號」
        if (char.altOf && !isAltResolved(char)) {
            const owner = getRegisteredCharacter<CharacterProfile>(char.altOf);
            if (owner) {
                const base = ContextBuilder.buildRoleSettingsContext(altPersonaView(char, owner), options)
                    .replace(`### 角色名\n${char.name}\n`, `### 角色名\n${owner.name}（現在用小號「${char.name}」）\n`);
                return `${base}\n${altMaskBlock(char, owner)}`;
            }
        }
        let context = `[System: Character Role Settings]\n\n`;

        // 1. 角色名
        context += `### 角色名\n`;
        context += `${char.name}\n\n`;

        // 2. 核心指令（完整，不截斷）
        context += `### 核心指令\n`;
        context += `${char.systemPrompt || '你是一個溫柔、擬人化的AI伴侶。'}\n\n`;

        // 2b. 自我領悟詞條（常駐自我認知，影響情緒評估）
        if (char.selfInsights && char.selfInsights.length > 0) {
            context += `### 內在認知\n`;
            char.selfInsights.forEach(insight => {
                context += `- ${insight}\n`;
            });
            context += `\n`;
        }

        // 3. 世界觀（完整，不截斷，不含世界書）
        if (char.worldview && char.worldview.trim()) {
            context += `### 世界觀與設定\n${char.worldview}\n\n`;
        }

        // 4. 記憶摘要（月度總結 + 當月日度總結）
        //    開啟記憶宮殿時 skipMemories=true，由調用方注入向量檢索結果替代
        if (!options?.skipMemories) {
            let memorySection = '';
            const memoryTime = options?.memoryTime === null ? undefined : (options?.memoryTime ?? chatMemoryTime(char));
            const memoryCalendar = resolveCharCalendar(char);
            const dateLabel = (text: string) => storyDateLabel(text, memoryTime, memoryCalendar);

            // 4a. 月度總結 (refinedMemories) — 全部輸出
            if (char.refinedMemories && Object.keys(char.refinedMemories).length > 0) {
                memorySection += `**月度總結 (Monthly Summaries)**:\n`;
                Object.entries(char.refinedMemories).sort().forEach(([date, summary]) => {
                    memorySection += `- [${dateLabel(date)}]: ${summary}\n`;
                });
                memorySection += `\n`;
            }

            // 4b. 當月日度總結 — 只取當前月份（存的日期是現實的，挑的時候照現實；寫給模型看的日期照上面那把尺）
            const now = new Date();
            const currentMonthKey = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`;
            if (char.memories && char.memories.length > 0) {
                const currentMonthLogs = char.memories.filter(m => {
                    let normDate = m.date.replace(/[\/年月]/g, '-').replace('日', '');
                    const parts = normDate.split('-');
                    if (parts.length >= 2) {
                        normDate = `${parts[0]}-${parts[1].padStart(2, '0')}`;
                    }
                    return normDate.startsWith(currentMonthKey);
                });
                if (currentMonthLogs.length > 0) {
                    memorySection += `**本月詳細記錄 [${dateLabel(currentMonthKey)}]**:\n`;
                    currentMonthLogs.forEach(m => {
                        const label = fragmentLineLabel(char, m);
                        memorySection += `- ${fragmentDateLabel(m, memoryTime, memoryCalendar)} (${m.mood || 'rec'})${label ? ` ${label}` : ''}: ${m.summary}\n`;
                    });
                    memorySection += `\n`;
                }
            }

            if (memorySection) {
                context += `### 記憶摘要 (Memory Reference)\n`;
                context += memorySection;
                context += `⚠️ 情緒可以被記憶觸發：如果記憶中存在未解決的矛盾、反覆出現的摩擦模式、或對方曾經傷害過你的事件，你可以在情緒評估中讓角色"翻舊帳"——即某個記憶片段突然浮上心頭，引發新的buff或加劇已有buff的強度。這種情緒湧現應當自然且有跡可循，不要憑空捏造不存在的記憶。\n\n`;
            }
        }

        return context;
    },

    buildCoreSections: (
        char: CharacterProfile,
        user: UserProfile,
        includeDetailedMemories: boolean = true,
        memoryPalaceContext?: string,
        groupOptions?: {
            skipUserProfile?: boolean;
            skipWorldview?: boolean;
            skipWorldbookIds?: Set<string>;
            headerOverride?: string;
        },
        timeOptions?: {
            /** 傳入「最後一次和用戶互動的時間戳」→ 統一注入「距離上次聯繫多久」（受 timeAwarenessEnabled 控制）。 */
            lastInteractionTs?: number;
            /** 「現在」不是現實時刻（私聊、角色私聊的時鐘）：絕對時間戳，照角色時區寫；見 buildTimeAwarenessBlock 同名字段 */
            now?: number;
            /** 時鐘那句話，接在「現在是」後面 */
            clockNote?: string;
            /** 抑制整段時間感知（當前時間/時差/距上次聯繫）。見面純架空（dateTimeAwarenessEnabled=false）時用。 */
            skipTimeAwareness?: boolean;
            /** 正有人在跟角色實時對話（私聊 / 見面）。見 buildTimeAwarenessBlock 同名字段。 */
            conversational?: boolean;
            /** 用戶（這張身份卡）所在地的時區（UserProfile.timezone）：時差那句用；不給就拿 user.timezone */
            userTz?: string;
            /** Recent messages used to activate keyword-based worldbook entries. */
            worldbookMessages?: WorldbookScanMessage[];
            /** 呼叫方自己把被觸發的固定台詞放在靠近開口的地方（見面、通話）：角色塊最後不再放一份 */
            ownFixedLines?: boolean;
            /**
             * 這段對話總共幾則（私聊／群聊傳）。用來判斷對話範例還要不要附上，見 utils/dialogueExamples.ts；
             * 不傳就一直附上（見面、通話、各種小 App），跟以前範例寫在人設裡一樣。
             */
            totalMessages?: number;
            /** 這份 prompt 交給 Worker 到點／即時生成：用戶假日那行由 Worker 照當天補，這裡不烤進去。 */
            skipUserHoliday?: boolean;
            /** 不傳就讀 localStorage 裡的實時感知設定。 */
            userHolidays?: UserHolidayConfig;
            /** 情緒照哪把尺褪（utils/emotionDecay.ts）：不傳照私聊這條線的時鐘；見面傳那場的時鐘 */
            emotionTime?: EmotionTime;
            /** 月度總結、詳細回憶的日期照哪個時鐘寫（utils/storyTimeMap.ts）：不傳照現實日期，一字不差 */
            memoryTime?: StoryTimeMap;
            /** 「現在是」照哪個時區寫（好幾個人的見面在同一個地方、設了那個地方的時區，utils/meetingPlace.ts）；不傳照角色那邊 */
            tzOverride?: string;
        },
        layout?: {
            /**
             * 把「每輪/每分鐘都會變」的三塊（當前時間、記憶宮殿召回、情緒 buff）從本函數輸出裡
             * 摘出去，由調用方通過 buildVolatileCoreState 拿到後放到消息數組末尾。
             * 目的：讓 system prompt 前綴穩定，吃到中轉的 prompt 前綴緩存（TTFT 直降）。
             * 只有聊天主路徑（chatPrompts.buildSystemPromptParts）用；其他 App 不傳，行為不變。
             */
            deferVolatile?: boolean;
        },
    ): CoreContextSections => {
        // 小號（關係線第 7 批，utils/charAlt.ts）：人設、記憶照本人的，對外的名字頭像簡介是小號的
        if (char.altOf && !isAltResolved(char)) {
            const owner = getRegisteredCharacter<CharacterProfile>(char.altOf);
            if (owner) {
                const sections = ContextBuilder.buildCoreSections(altPersonaView(char, owner), user, includeDetailedMemories, memoryPalaceContext, groupOptions, timeOptions, layout);
                sections.identity = altIdentityBlock(char, owner);
                return sections;
            }
        }
        const skipBookIds = groupOptions?.skipWorldbookIds;
        // 角色自己掛的＋全局啟用的（utils/globalWorldbooks.ts）
        const filteredBooks = withGlobalWorldbooks(char.mountedWorldbooks).filter(wb => !skipBookIds || !skipBookIds.has(wb.id));
        const worldbookSections = splitWorldbookSections(resolveWorldbookEntries(
            filteredBooks,
            timeOptions?.worldbookMessages || [],
            char.name,
            user.name,
        ));

        const sections = emptyCoreSections();
        sections.worldbookBeforeCharacter = formatWorldbookSection(worldbookSections.beforeCharacter, '世界書 · 角色設定前');
        sections.header = `${groupOptions?.headerOverride ?? '[System: Roleplay Configuration]'}\n\n`;

        // 1. 核心身份 (Identity)
        let identity = `### 你的身份 (Character)\n`;
        identity += `- 名字: ${char.name}\n`;
        // 別名、身份、簡介（plans/character-identity-fields.md）：沒填的那行不出。以前這裡把簡介標成「用戶備註／愛稱」，
        // 跟群聊、配角生成把同一格當「角色簡介」讀對不上；妳對 TA 的叫法另有 chatNickname（utils/chatRelationship.ts）
        for (const line of charIdentityLines(char)) identity += `${line}\n`;
        // 性別、國籍、生日（plans/profile-basics.md）：沒填就沒有這幾行；年齡照角色那邊的今天算
        for (const line of basicsLines(char, getLocalDateKey(nowInTimeZone(resolveCharTimeZone(char))))) identity += `${line}\n`;
        identity += `- 核心性格/指令:\n${char.systemPrompt || '你是一個溫柔、擬人化的AI伴侶。'}\n\n`;
        sections.identity = identity;

        // 1a. 真實時間感知 (Time Awareness) — 跟隨 timeAwarenessEnabled 設置，默認開啟。
        // 統一在 buildCoreContext 注入，讓所有調用方（私聊/查手機/人際關係/通話/約會…）都知道"現在"。
        // deferVolatile 時不在這裡輸出（時間精確到分鐘、每輪都變，會打斷 prompt 前綴緩存），
        // 改由調用方經 buildVolatileCoreState 放到消息數組末尾。
        if (!layout?.deferVolatile) {
            sections.timeAwareness = ContextBuilder.buildTimeAwarenessBlock(char, { ...timeOptions, userTz: timeOptions?.userTz ?? user.timezone });
        }

        // 1b. 自我領悟詞條 (Self Insights) — 消化過程中反芻產生的常駐自我認知
        // 像情緒底色一樣影響角色的行為和感受，注入在角色設定緊下方
        if (char.selfInsights && char.selfInsights.length > 0) {
            let insights = `### 內在認知 (Self Insights)\n`;
            insights += `以下是你在獨處反思中逐漸想明白的事，它們已經成為你的一部分：\n`;
            char.selfInsights.forEach(insight => {
                insights += `- ${insight}\n`;
            });
            sections.selfInsights = `${insights}\n`;
        }

        // 2. 世界觀 (Worldview) - New Centralized Logic
        if (char.worldview && char.worldview.trim() && !groupOptions?.skipWorldview) {
            sections.worldview = `### 世界觀與設定 (World Settings)\n${char.worldview}\n\n`;
        }

        sections.worldbookAfterCharacter = formatWorldbookSection(worldbookSections.afterCharacter, '擴展設定集 (Worldbooks)');
        sections.worldbookBeforeExamples = formatWorldbookSection(worldbookSections.beforeExamples, '世界書 · 示例消息前');
        if (shouldIncludeDialogueExamples(char, timeOptions?.totalMessages)) {
            sections.dialogueExamples = formatDialogueExamplesBlock(char.dialogueExamples, char.name, user.name, !!char.fixedLines?.length);
        }
        // 招牌台詞（固定台詞裡沒填「對方說」的）：不受範例門檻影響，一直都在（見 utils/fixedLines.ts）
        sections.signatureLines = formatSignatureLinesBlock(char.fixedLines, char.name, user.name);
        sections.worldbookAfterExamples = formatWorldbookSection(worldbookSections.afterExamples, '世界書 · 示例消息後');

        // 3. 用戶畫像 (User Profile)
        // 群聊場景下：用戶畫像已在共享場景塊頂部，這裡跳過避免重複
        if (!groupOptions?.skipUserProfile) {
            // 跟時間感知同一個開關：角色關了時間感知、見面純架空（skipTimeAwareness）都不給
            // 架空曆法的世界沒有節假日（plans/time-system.md 第 3 節）
            const holidayLine = hasTimeAwareness(char) && !timeOptions?.skipTimeAwareness && !timeOptions?.skipUserHoliday && !isFictionalCalendar(resolveCharCalendar(char))
                ? getCachedUserHolidayReminder(user.name, timeOptions?.userHolidays)
                : '';
            sections.userProfile = formatUserProfileBlock(user, holidayLine);
            // 身份連結（plans/persona-line-batch4.md）：同一世界的關係、角色知道的小號、否認過的懷疑
            const linksBlock = formatPersonaLinksBlock(char, user);
            if (linksBlock) sections.userProfile += `\n${linksBlock}`;
        }

        // 4. [NEW] 印象檔案 (Private Impression)
        // 這是角色對用戶的私密看法，只有角色知道
        const imp = normalizeUserImpression(char.impression);
        if (imp) {
            let impression = `### [私密檔案: 我眼中的${user.name}] (Private Impression)\n`;
            impression += `(注意：以下內容是你內心對TA的真實看法，不要直接告訴用戶，但要基於這些看法來決定你的態度。)\n`;
            impression += `- 核心評價: ${imp.personality_core.summary}\n`;
            impression += `- 互動模式: ${imp.personality_core.interaction_style}\n`;
            impression += `- 我觀察到的特質: ${imp.personality_core.observed_traits.join(', ')}\n`;
            impression += `- TA的喜好: ${imp.value_map.likes.join(', ')}\n`;
            if (imp.behavior_profile.emotion_summary) impression += `- TA的情緒模式: ${imp.behavior_profile.emotion_summary}\n`;
            if (imp.emotion_schema.triggers.positive.length) impression += `- 正向觸發點（什麼會讓ta開心）: ${imp.emotion_schema.triggers.positive.join(', ')}\n`;
            impression += `- 情緒雷區（負向觸發）: ${imp.emotion_schema.triggers.negative.join(', ')}\n`;
            if (imp.emotion_schema.stress_signals.length) impression += `- 壓力信號（ta狀態不對的徵兆）: ${imp.emotion_schema.stress_signals.join(', ')}\n`;
            impression += `- 舒適區: ${imp.emotion_schema.comfort_zone}\n`;
            impression += `- 最近觀察到的變化: ${imp.observed_changes ? imp.observed_changes.map(c => typeof c === 'string' ? c : (c as any)?.description ? `[${(c as any).period}] ${(c as any).description}` : JSON.stringify(c)).join('; ') : '無'}\n\n`;
            sections.impression = impression;
        }

        // 4-1. 羈絆：這條線上的你跟角色是什麼路線（plans/bond-batch1.md）。沒空間、全預設時是空字串
        // 第 2 批起也帶這段關係收存的片刻、角色收下的隨筆（空間沒存進 bonds 也算，id 照線算）
        sections.bond = bondPromptBlock({
            bond: bondForChar(char), selfName: char.name, otherName: user.name,
            entries: bondEntriesOf(bondIdForChar(char)), selfId: char.id,
            // 第 3 批：發布的日記（問答、紙條從 entries 挑，照知情範圍）
            diaries: diariesOfBondSync(bondIdForChar(char)),
            // 第 4 批：等級、約定這期做了沒（期照你裝置的日期）
            ledger: bondLedgerOf(bondIdForChar(char)), today: getLocalDateKey(),
            // 第 5 批：這條線的送禮單（禮物圖鑑從單＋卡現排；你打算送的不帶）
            giftOrders: giftOrdersOfLine(char.id, lineKey(lineFor(char, lineViewPersonaKey(char)))),
        });

        // 4-2. 好感度：走到哪了、分寸（plans/affinity.md 第 5 節）
        sections.affinity = affinityPromptBlock(char, user.name);

        // 4a. 你身邊的人：自己的關係清單＋別人記到你的（關係線第 6 批）
        const viewKey = lineViewPersonaKey(char);
        sections.relations = formatCastRelationsBlock({
            char, others: getCharRelations(), nameOf: getCharNameById, userName: user.name,
            aliasesOf: id => charAliases(getRegisteredCharacter<CharacterProfile>(id)),
            // 對象是身份卡的：它認識的每一張都列（每條線都知道全家），現在這條線的那張標出來
            persona: {
                primaryKey: char.primaryPersonaKey || REAL_IDENTITY_PERSONA_ID,
                currentKey: viewKey || char.primaryPersonaKey || REAL_IDENTITY_PERSONA_ID,
                knownKeys: char.knownPersonaKeys?.length ? char.knownPersonaKeys : [char.primaryPersonaKey || REAL_IDENTITY_PERSONA_ID],
                nameOf: key => personaNameForKey(user, key),
            },
            routeNoteOf: id => pairRouteNote(bondForPair(char.id, id)?.route),
        });

        // 4b. 底色認知（記憶宮殿門牌）— 常駐語義層
        // 與召回記憶不同：這是每輪都在的"你早已知道的背景"，不走相似度抽取。
        // 必須用 memoryPalaceEnabled 把關，理由同下方 5b：注入字段會被 saveCharacter
        // 持久化，宮殿關閉後 injectMemoryPalace 不再刷新它，不校驗就會注入殘留。
        if (char.memoryPalaceEnabled && char.roomPlatesInjection && char.roomPlatesInjection.trim()) {
            sections.roomPlates = `${char.roomPlatesInjection}\n`;
        }

        // 5. 記憶庫 (Memory Bank)
        let memoryContent = "";
        // 架空曆法的世界：記憶上的日期照時間線寫（utils/memoryCalendar.ts），沒有曆法一字不差
        const memoryCalendar = resolveCharCalendar(char);

        // 5a. 長期核心記憶 (Refined Memories)
        if (char.refinedMemories && Object.keys(char.refinedMemories).length > 0) {
            memoryContent += `**長期核心記憶 (Key Memories)**:\n`;
            Object.entries(char.refinedMemories).sort().forEach(([date, summary]) => { 
                memoryContent += `- [${storyDateLabel(date, timeOptions?.memoryTime, memoryCalendar)}]: ${summary}\n`; 
            });
        }

        // 5b. 激活的詳細記憶 (Active Detailed Logs)
        if (includeDetailedMemories && char.activeMemoryMonths && char.activeMemoryMonths.length > 0 && char.memories) {
            let details = "";
            char.activeMemoryMonths.forEach(monthKey => {
                // monthKey format: YYYY-MM
                // Robust Date Matching: Normalize memory date separators to '-' and compare prefix
                // This ensures compatibility with 'YYYY/MM/DD', 'YYYY年MM月DD日', and 'YYYY-MM-DD'
                const logs = char.memories.filter(m => {
                    // 1. Replace separators / or 年 or 月 with -
                    // 2. Remove '日'
                    // 3. Ensure single digit months/days are padded (e.g. 2024-1-1 -> 2024-01-01) for strict matching, 
                    //    but simplest is to just check startsWith after rough normalization.
                    let normDate = m.date.replace(/[\/年月]/g, '-').replace('日', '');
                    
                    // Basic fix for "2024-1-1" vs "2024-01" matching issues
                    const parts = normDate.split('-');
                    if (parts.length >= 2) {
                        const y = parts[0];
                        const mo = parts[1].padStart(2, '0');
                        normDate = `${y}-${mo}`;
                    }
                    
                    return normDate.startsWith(monthKey);
                });
                
                if (logs.length > 0) {
                    details += `\n> 詳細回憶 [${storyDateLabel(monthKey, timeOptions?.memoryTime, memoryCalendar)}]:\n`;
                    logs.forEach(m => {
                        const label = fragmentLineLabel(char, m, user);
                        details += `  - ${fragmentDateLabel(m, timeOptions?.memoryTime, memoryCalendar)} (${m.mood || 'rec'})${label ? ` ${label}` : ''}: ${m.summary}\n`;
                    });
                }
            });
            if (details) {
                memoryContent += `\n**當前激活的詳細回憶 (Active Recall)**:${details}`;
            }
        }

        if (!memoryContent) {
            memoryContent = "(暫無特定記憶，請基於當前對話互動)";
        }
        sections.memoryBank = `### 記憶系統 (Memory Bank)\n${memoryContent}\n\n`;

        // 5b. 記憶宮殿 (Memory Palace) — 向量檢索結果
        // 僅在 includeDetailedMemories 時注入，與詳細日誌同級
        // buildCoreContext(false) 的調用點（情緒評估、輕量上下文等）靠月度總結即可
        // 必須用 memoryPalaceEnabled 把關：injectMemoryPalace 在關閉時直接 return、
        // 既不刷新也不清空 char.memoryPalaceInjection，而該字段又會被 saveCharacter
        // 持久化。若此處不校驗總開關，關閉後舊的召回結果仍會被注入進 system prompt，
        // 表現為"宮殿已關、後台無召回，角色卻還在精準複述記憶"。與下方 Buff 注入同理。
        // deferVolatile：召回結果每輪都變 → 移交 buildVolatileCoreState。
        if (!layout?.deferVolatile && includeDetailedMemories && char.memoryPalaceEnabled) {
            const mpContext = char.memoryPalaceInjection || memoryPalaceContext;
            if (mpContext && mpContext.trim()) {
                sections.memoryPalace = `${mpContext}\n\n`;
            }
        }

        // 6. 情緒底色 Buff (Emotion Buff Injection)
        // 放在角色設定之後，使所有調用 ContextBuilder 的 App 都能感知情緒狀態
        // 總開關關閉時完全跳過，防止殘留 buff 繼續汙染 prompt
        // deferVolatile：buff 每輪情緒評估後都可能變 → 移交 buildVolatileCoreState。
        // 情緒會褪色：總結後面補一行此刻還剩什麼；全部淡掉就不帶（utils/emotionDecay.ts）
        // 褪了多少照這條線的故事時鐘（私聊照私聊的，見面傳那場的；沒設時間照現實）
        // 總結是跟別張身份卡聊完寫的：標題下面說一聲（utils/emotionLine.ts；只認識一張卡、就是這張卡寫的一字不差）
        const emotionInjection = withEmotionLineNote(buildEmotionInjection(char, timeOptions?.emotionTime ?? chatEmotionTime(char)), emotionLineNote(char, user));
        if (!layout?.deferVolatile && isScheduleFeatureOn(char) && char.emotionConfig?.enabled && emotionInjection) {
            sections.emotionBuff = `${emotionInjection}\n\n`;
            console.log(`🎭 [Context] Buff injected for ${char.name}:\n`, char.buffInjection);
            console.log(`🎭 [Context] Active buffs:`, JSON.stringify(char.activeBuffs || [], null, 2));
        }

        sections.worldbookAuthorsNoteTop = formatWorldbookSection(worldbookSections.authorsNoteTop, '世界書 · 作者註釋頂部');
        sections.worldbookAuthorsNoteBottom = formatWorldbookSection(worldbookSections.authorsNoteBottom, '世界書 · 作者註釋底部');

        // 7. 表達底線 (Anti-Filler) —— 全 App 通用的精簡版防套話提示。
        // 模型八股（空泛感慨、萬能句式）是"沒話找話"時的填充物，這裡只做正向引導
        // （去挖具體素材），不列任何禁語——把禁語寫進提示詞反而會激活它（粉色大象）。
        // 完整方法版在 datePrompts 的 DIG_DEEPER_BLOCK（見面模式專用，可按角色開關）。
        // 群聊流（groupOptions）跳過：多成員場景會重複注入 N 份，群聊側暫不接入。
        if (!groupOptions) {
            sections.antiFiller = ANTI_FILLER_BLOCK;
        }

        // 固定台詞被對方最新一句觸發：放在角色塊最後。私聊（deferVolatile）改放易變段尾，
        // 見面、通話由調用方自己放到更靠近開口的位置（ownFixedLines；它們也傳 worldbookMessages 給世界書掃描，
        // 2026-12-24 以前沒擋這裡，固定台詞會送兩份，角色塊這份還連旁白一起比對）。
        if (timeOptions?.conversational && !layout?.deferVolatile && !timeOptions.ownFixedLines && timeOptions.worldbookMessages?.length) {
            const triggered = buildTriggeredLinesPrompt(char, latestUserText(timeOptions.worldbookMessages as any), user.name);
            if (triggered) sections.triggeredLines = `\n${triggered}\n\n`;
        }

        return sections;
    },

    /**
     * 構建核心人設上下文：buildCoreSections 的各段照 CORE_SECTION_ORDER 接起來。
     * 見面的自訂預設模式（utils/meetingPresetSession.ts）直接拿各段分別放進預設的佔位。
     * @param char 角色檔案
     * @param user 用戶檔案
     * @param includeDetailedMemories 是否包含激活月份的詳細 Log (默認 true)
     * @param memoryPalaceContext 外部注入的記憶宮殿文本（優先級低於 char.memoryPalaceInjection）
     * @param groupOptions 群聊場景下的去重選項：避免和 buildGroupSharedScene 產出的共享塊重複
     * @returns 標準化的 Markdown 格式 System Prompt
     */
    buildCoreContext: (
        char: CharacterProfile,
        user: UserProfile,
        includeDetailedMemories: boolean = true,
        memoryPalaceContext?: string,
        groupOptions?: {
            skipUserProfile?: boolean;
            skipWorldview?: boolean;
            skipWorldbookIds?: Set<string>;
            headerOverride?: string;
        },
        timeOptions?: {
            /** 傳入「最後一次和用戶互動的時間戳」→ 統一注入「距離上次聯繫多久」（受 timeAwarenessEnabled 控制）。 */
            lastInteractionTs?: number;
            /** 「現在」不是現實時刻（私聊、角色私聊的時鐘）：絕對時間戳，照角色時區寫；見 buildTimeAwarenessBlock 同名字段 */
            now?: number;
            /** 時鐘那句話，接在「現在是」後面 */
            clockNote?: string;
            /** 抑制整段時間感知（當前時間/時差/距上次聯繫）。見面純架空（dateTimeAwarenessEnabled=false）時用。 */
            skipTimeAwareness?: boolean;
            /** 正有人在跟角色實時對話（私聊 / 見面）。見 buildTimeAwarenessBlock 同名字段。 */
            conversational?: boolean;
            /** 用戶（這張身份卡）所在地的時區（UserProfile.timezone）：時差那句用；不給就拿 user.timezone */
            userTz?: string;
            /** Recent messages used to activate keyword-based worldbook entries. */
            worldbookMessages?: WorldbookScanMessage[];
            /** 呼叫方自己把被觸發的固定台詞放在靠近開口的地方（見面、通話）：角色塊最後不再放一份 */
            ownFixedLines?: boolean;
            /**
             * 這段對話總共幾則（私聊／群聊傳）。用來判斷對話範例還要不要附上，見 utils/dialogueExamples.ts；
             * 不傳就一直附上（見面、通話、各種小 App），跟以前範例寫在人設裡一樣。
             */
            totalMessages?: number;
            /** 這份 prompt 交給 Worker 到點／即時生成：用戶假日那行由 Worker 照當天補，這裡不烤進去。 */
            skipUserHoliday?: boolean;
            /** 不傳就讀 localStorage 裡的實時感知設定。 */
            userHolidays?: UserHolidayConfig;
            /** 情緒照哪把尺褪（utils/emotionDecay.ts）：不傳照私聊這條線的時鐘；見面傳那場的時鐘 */
            emotionTime?: EmotionTime;
            /** 月度總結、詳細回憶的日期照哪個時鐘寫（utils/storyTimeMap.ts）：不傳照現實日期，一字不差 */
            memoryTime?: StoryTimeMap;
        },
        layout?: {
            /**
             * 把「每輪/每分鐘都會變」的三塊（當前時間、記憶宮殿召回、情緒 buff）從本函數輸出裡
             * 摘出去，由調用方通過 buildVolatileCoreState 拿到後放到消息數組末尾。
             * 目的：讓 system prompt 前綴穩定，吃到中轉的 prompt 前綴緩存（TTFT 直降）。
             * 只有聊天主路徑（chatPrompts.buildSystemPromptParts）用；其他 App 不傳，行為不變。
             */
            deferVolatile?: boolean;
        },
    ): string => ContextBuilder.buildCoreContextWithSections(char, user, includeDetailedMemories, memoryPalaceContext, groupOptions, timeOptions, layout).text,

    /** 同 buildCoreContext，另外把各段交出來（私聊自訂預設要分別放進 ST 佔位，見 utils/chatPresetSession.ts） */
    buildCoreContextWithSections: (
        char: CharacterProfile,
        user: UserProfile,
        includeDetailedMemories: boolean = true,
        memoryPalaceContext?: string,
        groupOptions?: {
            skipUserProfile?: boolean;
            skipWorldview?: boolean;
            skipWorldbookIds?: Set<string>;
            headerOverride?: string;
        },
        timeOptions?: {
            /** 傳入「最後一次和用戶互動的時間戳」→ 統一注入「距離上次聯繫多久」（受 timeAwarenessEnabled 控制）。 */
            lastInteractionTs?: number;
            /** 「現在」不是現實時刻（私聊、角色私聊的時鐘）：絕對時間戳，照角色時區寫；見 buildTimeAwarenessBlock 同名字段 */
            now?: number;
            /** 時鐘那句話，接在「現在是」後面 */
            clockNote?: string;
            /** 抑制整段時間感知（當前時間/時差/距上次聯繫）。見面純架空（dateTimeAwarenessEnabled=false）時用。 */
            skipTimeAwareness?: boolean;
            /** 正有人在跟角色實時對話（私聊 / 見面）。見 buildTimeAwarenessBlock 同名字段。 */
            conversational?: boolean;
            /** 用戶（這張身份卡）所在地的時區（UserProfile.timezone）：時差那句用；不給就拿 user.timezone */
            userTz?: string;
            /** Recent messages used to activate keyword-based worldbook entries. */
            worldbookMessages?: WorldbookScanMessage[];
            /** 呼叫方自己把被觸發的固定台詞放在靠近開口的地方（見面、通話）：角色塊最後不再放一份 */
            ownFixedLines?: boolean;
            /**
             * 這段對話總共幾則（私聊／群聊傳）。用來判斷對話範例還要不要附上，見 utils/dialogueExamples.ts；
             * 不傳就一直附上（見面、通話、各種小 App），跟以前範例寫在人設裡一樣。
             */
            totalMessages?: number;
            /** 這份 prompt 交給 Worker 到點／即時生成：用戶假日那行由 Worker 照當天補，這裡不烤進去。 */
            skipUserHoliday?: boolean;
            /** 不傳就讀 localStorage 裡的實時感知設定。 */
            userHolidays?: UserHolidayConfig;
            /** 情緒照哪把尺褪（utils/emotionDecay.ts）：不傳照私聊這條線的時鐘；見面傳那場的時鐘 */
            emotionTime?: EmotionTime;
            /** 月度總結、詳細回憶的日期照哪個時鐘寫（utils/storyTimeMap.ts）：不傳照現實日期，一字不差 */
            memoryTime?: StoryTimeMap;
        },
        layout?: {
            /**
             * 把「每輪/每分鐘都會變」的三塊（當前時間、記憶宮殿召回、情緒 buff）從本函數輸出裡
             * 摘出去，由調用方通過 buildVolatileCoreState 拿到後放到消息數組末尾。
             * 目的：讓 system prompt 前綴穩定，吃到中轉的 prompt 前綴緩存（TTFT 直降）。
             * 只有聊天主路徑（chatPrompts.buildSystemPromptParts）用；其他 App 不傳，行為不變。
             */
            deferVolatile?: boolean;
        },
    ): { text: string; sections: CoreContextSections } => {
        const sections = ContextBuilder.buildCoreSections(char, user, includeDetailedMemories, memoryPalaceContext, groupOptions, timeOptions, layout);
        const context = CORE_SECTION_ORDER.filter(key => key !== 'triggeredLines').map(key => sections[key]).join('');

        // Debug: warn about missing context sections
        const missing: string[] = [];
        if (!char.systemPrompt) missing.push('systemPrompt');
        if (!char.impression) missing.push('impression');
        if (!char.refinedMemories || Object.keys(char.refinedMemories).length === 0) missing.push('refinedMemories');
        if (!char.activeMemoryMonths || char.activeMemoryMonths.length === 0) missing.push('activeMemoryMonths');
        if (!char.mountedWorldbooks || char.mountedWorldbooks.length === 0) missing.push('worldbooks');
        if (!char.worldview) missing.push('worldview');
        if (missing.length > 0) {
            console.log(`⚠️ [Context] Missing/empty fields: ${missing.join(', ')} | context_chars=${context.length}`);
        } else {
            console.log(`✅ [Context] All fields present | context_chars=${context.length}`);
        }

        return { text: context + sections.triggeredLines, sections };
    },

    /**
     * 真實時間感知塊（原 buildCoreContext 1a 段，逐字一致）。
     * 單獨抽出來是為了讓聊天主路徑能把它挪到消息數組末尾（deferVolatile），
     * 其餘 App 仍由 buildCoreContext 內部調用、位置不變。
     */
    buildTimeAwarenessBlock: (
        char: CharacterProfile,
        timeOptions?: {
            lastInteractionTs?: number;
            skipTimeAwareness?: boolean;
            /** 「現在」不是現實時刻（私聊的時鐘）：絕對時間戳，照角色時區寫；lastInteractionTs 要是同一把尺上的（先 clock.map 過） */
            now?: number;
            /** 時鐘那句話，接在「現在是」後面 */
            clockNote?: string;
            /** 用戶（這張身份卡）所在地的時區（UserProfile.timezone）：時差那句直說對方在哪、現在幾點 */
            userTz?: string;
            /**
             * 這次注入是不是「正有人在跟角色說話」（私聊、見面這類實時對話）。
             * 只有這時才補那句語境框定，見下方註釋。默認 false：日程 / 歌單 / 攻略 /
             * 手冊 / 小劇場這些生成器同樣走 buildCoreContext，但那邊並沒有人在對話。
             */
            conversational?: boolean;
            /** 「現在是」照哪個時區寫（好幾個人的見面在同一個地方、設了那個地方的時區）；不傳照角色那邊 */
            tzOverride?: string;
        },
    ): string => {
        // skipTimeAwareness：見面純架空時由調用方傳入，徹底抑制時間注入（修「線下時間感知」關掉後仍漏時間）。
        const level = resolveTimeAwareness(char);
        if (level === 'none' || timeOptions?.skipTimeAwareness) return '';
        // 自定義時區（異國戀等）：開啟後這裡的"當前時間"按角色所在時區折算，並附時差提示，
        // 讓查手機/人際關係/通話等所有直連 buildCoreContext 的路徑都拿到正確的本地時間。
        // 架空曆法（utils/worldCalendar.ts）：日期照世界的時間線寫，時分照設備。
        // 寫法本體在 utils/timeBlockCore.ts（worker 也用，私下找人交給雲端時到點現寫）。
        return renderTimeBlock({
            level, tz: timeOptions?.tzOverride || resolveCharTimeZone(char), timeline: resolveCharCalendar(char),
            clockNote: timeOptions?.clockNote, conversational: timeOptions?.conversational,
            userTz: timeOptions?.userTz, lastInteractionTs: timeOptions?.lastInteractionTs,
        }, timeOptions?.now ?? Date.now());
    },

    /**
     * buildCoreContext(deferVolatile) 的另一半：時間 → 記憶宮殿召回 → 情緒 buff。
     * 三塊的開關判定與 buildCoreContext 內聯版完全一致，只是輸出位置交給調用方
     * （聊天主路徑放到消息數組末尾的"當前狀態" system 消息裡）。
     */
    buildVolatileCoreState: (
        char: CharacterProfile,
        options?: {
            includeDetailedMemories?: boolean;
            memoryPalaceContext?: string;
            timeOptions?: { lastInteractionTs?: number; skipTimeAwareness?: boolean; conversational?: boolean; now?: number; clockNote?: string; userTz?: string; emotionTime?: EmotionTime };
            /** 這條線上的你（套好身份卡的）：情緒總結是別張卡那邊寫的時說一聲（utils/emotionLine.ts） */
            profile?: UserProfile | null;
        },
    ): string => {
        let context = ContextBuilder.buildTimeAwarenessBlock(char, options?.timeOptions);

        const includeDetailedMemories = options?.includeDetailedMemories ?? true;
        if (includeDetailedMemories && char.memoryPalaceEnabled) {
            const mpContext = char.memoryPalaceInjection || options?.memoryPalaceContext;
            if (mpContext && mpContext.trim()) {
                context += `${mpContext}\n\n`;
            }
        }

        const emotionInjection = withEmotionLineNote(buildEmotionInjection(char, options?.timeOptions?.emotionTime ?? chatEmotionTime(char)), emotionLineNote(char, options?.profile));
        if (isScheduleFeatureOn(char) && char.emotionConfig?.enabled && emotionInjection) {
            context += `${emotionInjection}\n\n`;
            console.log(`🎭 [Context] Buff injected for ${char.name}:\n`, char.buffInjection);
            console.log(`🎭 [Context] Active buffs:`, JSON.stringify(char.activeBuffs || [], null, 2));
        }

        return context;
    },

    /**
     * 群聊場景共享塊。
     *
     * 單次調用裡如果給每個角色都重複貼一遍"用戶檔案+世界書+世界觀"，
     * 三人群就是 3 倍的佈景重複，把 token 燒光。這裡把"舞台"提前一次性鋪好：
     *
     *   - 用戶檔案：所有角色看到的都是同一個用戶，去重必然安全。
     *   - 世界書：按 id 統計，被 ≥2 個角色掛載的視為"群共有設定"，提到頂部一次。
     *     只有某個角色獨享的世界書仍留在該角色塊裡，避免別人看到本不該知道的設定。
     *   - 世界觀：僅當所有成員的 worldview 字符串完全一致時才視為共享。
     *
     * 返回的 sharedWorldbookIds / worldviewIsShared 用於配合 buildCoreContext
     * 的 skipUserProfile / skipWorldbookIds / skipWorldview 選項，避免重複輸出。
     *
     * 男朋友還是男朋友——這裡砍的只是"我們現在在這家餐廳"這種描述，
     * 沒有任何一段是把誰的人設、印象、記憶壓縮掉。
     */
    buildGroupSharedScene: (
        members: CharacterProfile[],
        user: UserProfile,
        worldbookMessages: WorldbookScanMessage[] = [],
        /**
         * 群裡在場的身份（關係線第 5 批）：presentUsers 兩位以上時每位各一份對外資料；
         * userAbsent（旁觀）時不放用戶資料。都不給就照舊一份 user。
         */
        presence?: { presentUsers?: UserProfile[]; userAbsent?: boolean },
    ): {
        text: string;
        sharedWorldbookIds: Set<string>;
        worldviewIsShared: boolean;
    } => {
        const sharedWorldbookIds = new Set<string>();
        let worldviewIsShared = false;

        if (members.length === 0) {
            return { text: '', sharedWorldbookIds, worldviewIsShared };
        }

        // 1. 找出共享的世界書（被 2+ 角色掛載，按 id 計），順帶記下是誰掛的
        const wbMounts = new Map<string, { memberNames: string[]; entry: MountedWorldbook }>();
        for (const m of members) {
            for (const wb of withGlobalWorldbooks(m.mountedWorldbooks)) {
                if (!wb.id) continue;
                const existing = wbMounts.get(wb.id);
                if (existing) existing.memberNames.push(m.name);
                else wbMounts.set(wb.id, { memberNames: [m.name], entry: wb });
            }
        }
        const sharedBooks: MountedWorldbook[] = [];
        wbMounts.forEach((v, id) => {
            if (v.memberNames.length >= 2) {
                sharedWorldbookIds.add(id);
                sharedBooks.push(v.entry);
            }
        });

        // 2. 共享 worldview：所有成員的非空 worldview 字符串完全一致
        if (members.every(m => m.worldview && m.worldview.trim())) {
            const first = members[0].worldview!.trim();
            if (members.every(m => m.worldview!.trim() === first)) {
                worldviewIsShared = true;
            }
        }

        // 3. 拼裝共享場景文本
        let text = `[System: 群聊場景共享設定 (Group Scene)]\n`;
        text += `（以下是群裡所有角色都共同感知到的"舞台"——用戶是誰、共有的世界設定。每位角色的個人卡、印象、記憶等仍在各自的"角色檔案"塊中保持完整。）\n\n`;

        if (presence?.userAbsent) {
            text += `### 互動對象 (User)\n（這一輪群裡沒有用戶在場。）\n\n`;
        } else if ((presence?.presentUsers?.length || 0) >= 2) {
            const users = presence!.presentUsers!;
            text += `### 群裡的真人成員（共 ${users.length} 位，是不同的人）\n`;
            for (const u of users) {
                text += `#### 「${u.name}」\n`;
                for (const line of basicsLines(u, getLocalDateKey())) text += `${line}\n`;
                text += `- 設定/備註: ${u.bio || '無'}\n`;
                const extra = personaExtraSetting(u);
                if (extra) text += `- 補充設定: ${extra}\n`;
            }
            text += `\n`;
        } else {
            text += formatUserProfileBlock(user);
        }

        if (worldviewIsShared) {
            text += `### 共有世界觀 (Shared World Settings)\n${members[0].worldview!.trim()}\n\n`;
        }

        // 共有條目只寫一次，{{char}} 換成掛了這條的幾位成員（「阿澈、小白」）
        const resolvedSharedBooks = resolveWorldbookEntries(sharedBooks, worldbookMessages, '', user.name)
            .map(entry => ({
                ...entry,
                content: expandWorldbookMacros(entry.content, wbMounts.get(entry.book.id)?.memberNames.join('、') || '', ''),
            }));
        text += formatWorldbookSection(resolvedSharedBooks, '共有擴展設定集 (Shared Worldbooks)');

        return { text, sharedWorldbookIds, worldviewIsShared };
    },

    /**
     * 構建日程注入文本。實現住在 utils/scheduleInjection.ts —— 那是個零依賴的純葉子，
     * 主動消息到點生成時 worker 也要渲染同一段（見 utils/amsgFireScene.ts），
     * 兩邊共用一份才不會出現「聊天裡說在健身房、主動消息裡說在睡覺」。
     */
    buildScheduleInjection: buildScheduleInjectionText,

    /**
     * 音樂氛圍注入：
     * 1) user 此刻真的在播放音樂 + char.canReadUserMusic 開 → 注入"對方正在聽 X + 當前歌詞窗口（前2當前後2）"
     *    + 同曲歌單命中提示（該歌也在 char 某個歌單裡）
     * 2) char 自己此刻在聽（Schedule 聽歌時段） → 注入"你此刻在聽 Y"（不含歌詞，char 知道自己聽什麼）
     *
     * 設計：
     * - 輸出的提示詞簡短克制，不引導 char 做具體動作；動作由 buildMusicActionGuide 單獨注入
     * - 純文本塊，完全可以為空字符串（無 listening 狀態時不汙染 prompt）
     * - char 自己的 currentListening 以 runtime 參數傳入（chatPrompts 層 recompute），
     *   不依賴 char.musicProfile.currentListening 的持久狀態
     */
    buildMusicAtmosphere: (
        char: CharacterProfile,
        userName: string,
        userListening: {
            songName: string;
            artists: string;
            lyricWindow: string[];      // 前2當前後2（共 ≤5 行）；可為空（沒歌詞）
            activeIdx: number;          // 在 lyricWindow 裡的高亮位置，-1 表示沒歌詞
        } | null,
        charListening?: {
            songId?: number;            // 用來回查這首歌是不是從 user 收來的
            songName: string;
            artists: string;
            vibe?: string;
            // schedule 層注入的一段穩定歌詞行（不含時間戳；Slot 內穩定，slot 一過就換）。
            // 作用是單方面豐富 char 的內心世界 —— 歌詞可以影響情緒 / 心境，
            // 但 char 沒有義務主動把這件事告訴 user。
            lyricSnippet?: string[];
        } | null,
        // char 是否已和 user "一起聽"（由 MusicContext.listeningTogetherWith 決定）。
        // 暫停 / 切歌 / 播放出錯 / user 顯式踢出 都會讓 char 從名單裡掉出來，
        // 走到這裡時就會退回 "對方在聽" 的旁觀措辭。
        isListeningTogether?: boolean,
        // 剛才一起聽途中歌被切了（本 char 在名單裡、還沒重新加入）。
        // 只在下一輪正常回復裡讓 char "察覺"到換歌，不觸發主動消息。
        recentTrackSwitch?: { songName: string; artists: string } | null,
    ): string => {
        const lines: string[] = [];

        // —— 塊 1: user 正在聽什麼 ——
        const canRead = char.musicProfile?.canReadUserMusic ?? true;
        if (canRead && userListening && userListening.songName) {
            lines.push(`### 【此刻的對話氛圍】`);
            if (isListeningTogether) {
                lines.push(`你正在和 ${userName || '對方'} 一起聽《${userListening.songName}》— ${userListening.artists}`);
            } else {
                lines.push(`${userName || '對方'} 正在聽《${userListening.songName}》— ${userListening.artists}`);
                if (recentTrackSwitch && recentTrackSwitch.songName !== userListening.songName) {
                    lines.push(`（你們剛才本來在一起聽《${recentTrackSwitch.songName}》— ${recentTrackSwitch.artists}，播放器切歌后那次"一起聽"自然結束了。你能察覺到歌換成了現在這首；想繼續陪 ${userName || '對方'} 聽下去就在回覆裡自然接上並重新加入，不想也不必勉強，順其自然。）`);
                }
            }
            if (userListening.lyricWindow.length > 0) {
                lines.push(`當前播放到（>> 標記正在播放這一行）:`);
                userListening.lyricWindow.forEach((l, i) => {
                    if (i === userListening.activeIdx) lines.push(`  >> ${l}`);
                    else lines.push(`  … ${l}`);
                });
            }

            // 歌單命中提示（按 songName 粗匹，避免在 context.ts 裡引 MusicContext）
            const profile = char.musicProfile;
            if (profile) {
                const hitPl = profile.playlists.find(pl =>
                    pl.songs.some(s => s.name === userListening.songName));
                if (hitPl) {
                    lines.push(`（這首歌也在你的歌單《${hitPl.title}》裡）`);
                }
            }
            lines.push(`（你只是自然地知道 ${userName || '對方'} 此刻在聽這首——像共處一室時隱約聽見的背景音。不用每次都評論歌名、歌詞或風格，多數時候安靜地陪著就好；只有真的被某句打動、或對方主動聊起時，再自然地接上。）`);
            lines.push('');
        }

        // —— 塊 2: char 自己此刻在聽（Schedule 觸發） ——
        // 原來只推歌名 + 藝人；現在順便帶一段穩定的歌詞片段，讓這首歌能真的
        // 影響 char 的心境（單方面豐富精神世界，不用非得對 user 說起）。
        if (charListening?.songName) {
            lines.push(`### 【你此刻的背景音】`);
            lines.push(`你正在聽《${charListening.songName}》— ${charListening.artists}`);
            if (charListening.vibe) lines.push(`（${charListening.vibe}）`);

            // user 來源標記 —— 如果這首歌是當初從 user 收進自己歌單的，
            // 讓 char 自然意識到這層關係（"這是 ta 聽過的歌"）。
            const profile = char.musicProfile;
            if (profile && charListening.songId != null) {
                let userSourcedPlTitle: string | null = null;
                for (const pl of profile.playlists) {
                    const hit = pl.songs.find(s => s.id === charListening.songId && s.source === 'user');
                    if (hit) { userSourcedPlTitle = pl.title; break; }
                }
                if (userSourcedPlTitle) {
                    lines.push(`（這首是當初從 ${userName || '對方'} 那裡聽到、收進《${userSourcedPlTitle}》的 — 此刻播到它，你自然會想到 ta）`);
                }
            }

            if (charListening.lyricSnippet && charListening.lyricSnippet.length > 0) {
                lines.push(`這段歌詞正在你腦子裡繞：`);
                for (const l of charListening.lyricSnippet) lines.push(`  · ${l}`);
                lines.push(`（這段旋律和文字會自然影響你此刻的心境 / 語氣 / 情緒細節。不必特地向 ${userName || '對方'} 提起，除非你本來就想說。）`);
            }
            lines.push('');
        }

        // —— 塊 3: char 自己的歌單清單 ——
        // 只在**有音樂上下文**（user 在聽 OR char 自己在 schedule 裡聽）時注入。
        // 沒音樂上下文時不往 prompt 裡塞這段 — 避免普通聊天被無關信息汙染、
        // 也避免 LLM 在沒提示 add 語法的場合主動聯想去操作歌單。
        const hasMusicContext = !!(userListening && userListening.songName) || !!charListening?.songName;
        const profile = char.musicProfile;
        if (hasMusicContext && profile && profile.playlists.length > 0) {
            lines.push(`### 【你的歌單】`);
            for (const pl of profile.playlists) {
                const desc = pl.description ? ` — ${pl.description}` : '';
                const moodTag = pl.mood ? ` [${pl.mood}]` : '';
                lines.push(`  · 《${pl.title}》(${pl.songs.length} 首)${moodTag}${desc}`);
            }
            // 列出每個歌單裡最近收進的幾首用戶來源歌，讓 LLM 聊起歌單時有料可講
            const userSongsPerPl: string[] = [];
            for (const pl of profile.playlists) {
                const fromUser = pl.songs
                    .filter(s => s.source === 'user')
                    .sort((a, b) => (b.addedAt || 0) - (a.addedAt || 0))
                    .slice(0, 3);
                if (fromUser.length > 0) {
                    const titles = fromUser.map(s => `《${s.name}》`).join('、');
                    userSongsPerPl.push(`  · 《${pl.title}》裡從 ${userName || '對方'} 那兒收的：${titles}`);
                }
            }
            if (userSongsPerPl.length > 0) {
                lines.push(`（從 ${userName || '對方'} 那兒收進來的歌 — 聊起這些歌時你會自然想到 ta）:`);
                for (const l of userSongsPerPl) lines.push(l);
            }
            lines.push('');
        }

        return lines.join('\n');
    },

    /**
     * 音樂行動指令（告訴 LLM 怎麼輸出 music_action 指令）
     * 這個塊**只在 user 正在聽歌**的時候注入，避免 char 在沒上下文時亂 call。
     *
     * 如果 char 已經和 user 處於"一起聽"狀態，隱藏 join / join_and_add 選項 —
     * 防止 LLM 重複插"加入"卡片。
     */
    buildMusicActionGuide: (isListeningTogether?: boolean): string => {
        // 把"加入歌單"那段說明抽出來 — 兩種狀態都用同一份
        const addUsage = `**加入歌單的語法**（如果用 \`add\` 系列）：
  - \`[[MUSIC_ACTION:add]]\` — 默認放進你的第一個歌單
  - \`[[MUSIC_ACTION:add|歌單標題]]\` — 放進你已經有的某個歌單（用"【你的歌單】"塊裡列出的標題）
  - \`[[MUSIC_ACTION:add_new|新歌單標題|描述]]\` — 現場新建一個歌單，把這首作為第一首（描述可省）
  請優先選**最貼合這首歌氣質**的現有歌單；如果都不合適、又確實想收，再考慮新建。
  收進來的歌會被打上"從對方那裡聽到"的標籤 —— 以後你單獨聽到這首時，會自然想起 ta。`;
        if (isListeningTogether) {
            return `### 【音樂互動工具】
你此刻已經在和對方一起聽這首，不用再"加入"。如果想把這首也收進自己的歌單，可以在這一輪**最多一次**用下面的指令:
- \`add\` 系列（見下）

${addUsage}

不要頻繁插卡；只有真的被這首歌打動、或和當前對話氣氛契合時才用。
`;
        }
        return `### 【音樂互動工具】
如果你真的想回應對方正在聽的這首歌，可以在這一輪**最多一次**用下面的指令（只插一條，放在文本任意位置，會被自動替換為卡片）:
- \`[[MUSIC_ACTION:join]]\` — 表示"我也一起聽這首"（會亮出"一起聽"狀態，直到歌曲結束 / 暫停 / 對方主動結束才解除）
- \`add\` 系列 — 把這首收進你自己的歌單
- \`[[MUSIC_ACTION:join_and_add(|歌單標題)]]\` 或 \`[[MUSIC_ACTION:join_and_add_new|新歌單標題|描述]]\` — 同時做兩件事

${addUsage}

這些是偶爾才用的工具，不是每首歌都要回應。絕大多數時候什麼都不做、安靜陪著才是最自然的反應；只有當你**真的**被這首歌打動、或它恰好貼合此刻的對話氣氛時，再插一次卡。不要把它當成"對方在聽歌"的默認回禮。
`;
    },
};
