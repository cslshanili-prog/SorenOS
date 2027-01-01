/**
 * 好幾個人的見面送出去的東西（plans/meeting-merge.md 第 4 節）：內建規則、自訂預設、感知開場。
 * 一輪只送一次請求、寫所有在場的角色；用主角的對話模型和主角選的預設（DateApp 決定）。
 *
 * - 每位在場的角色一塊檔案：照它認識的那張卡看在場的你（storyActorPresence，口徑跟劇情、群聊同一套）、
 *   核心人設（buildCoreSections；世界書跳過，在外面去重掃一次）、自己的記憶召回、自己這條線最近的私下往來
 *   （這場以外；條數照 DateStory.actorRecentLimit，沒設＝那個角色自己的上下文範圍）、怎麼看在場的其他角色。
 * - 這場的經過放在對話裡（主角那條線上的正本，照段標出名單變化）。
 * - 時間、場景、大綱、前情、文風、SAR 照主角（這場掛在 TA 的線上）。
 * 純文字的部分在 utils/meetingPrompt.ts；一對一不走這裡（utils/datePrompts.ts、utils/meetingPresetSession.ts）。
 */

import type { CharacterProfile, DateStory, Emoji, MeetingPlace, Message, StoryTheaterMask, UserProfile } from '../types';
import { ChatPrompts } from './chatPrompts';
import { ContextBuilder, ANTI_FILLER_BLOCK, formatUserProfileBlock, type CoreContextSections } from './context';
import {
    buildDateHistory, buildDateTurnTimeLine, buildExtraStyleBlock, DATE_FORMAT_RULES, DATE_VOICE_GUIDE, DIG_DEEPER_BLOCK,
    flattenHistoryToText, getRealTimeStr, getStylePreset, isDateTimeAwarenessOn, isDigDeeperOn, pickFocusHint, type ApiMessage,
} from './datePrompts';
import { applyClockToHistory, describeClockNote, formatStoryClock, historyTimeOptions, isDateTimeOn, memoryTimeOf, storyClock, clockTurnNote, type DateClock } from './dateStoryTime';
import { emotionTimeOf } from './emotionDecay';
import { buildDateLanguageRule } from './chatLanguage';
import { TIME_JUMP_RULE } from './timeJump';
import { buildLengthLine, buildScenarioBlock, presetLengthGlobals, scenarioText } from './dateExtras';
import { buildMeetingObserveBlock, isObserveOn } from './dateObserve';
import { buildBlockedMeetingNote } from './chatBlock';
import { buildTriggeredLinesPrompt } from './fixedLines';
import { EMPTY_OTHER_CHATS, loadOtherChats, otherChatsText, type OtherChatsBlocks } from './otherChatsContext';
import { formatDateUserInput, spokenPartOfDateInput } from './dateUserInput';
import { getVoicePromptOverride } from './ttsProvider';
import { resolveCharTimeZone } from './timezone';
import { formatCalendarClock, resolveCharCalendar } from './worldCalendar';
import type { StoryTimeMap } from './storyTimeMap';
import {
    MEETING_APART_SCENE_LINES, MEETING_APART_SPECTATE_SCENE_LINES, meetingActorMemoryTime, meetingApartBlock, meetingApartTurnNote,
    meetingClockTz, meetingLocalTimes, meetingPlaceOf, youPlaceOf, type MeetingLocalTime,
} from './meetingPlace';
import { formatWorldbookSection, injectWorldbookDepthEntries, resolveWorldbookDepthEntries, resolveWorldbookEntries, splitWorldbookSections, type WorldbookScanMessage } from './worldbook';
import { withGlobalWorldbooks } from './globalWorldbooks';
import { dedupeTheaterWorldbooks } from './storyTheater';
import { buildStoryKnownPeopleNote, storyActorLineView, storyActorPresence, storyPresentLinkLines } from './storyActorView';
import { memberPresence } from './groupChat/presence';
import { withLineFields } from './chatLine';
import { personaKeyForChar, personaNameForKey, profileForPersonaKey, resolveUserProfileForChar } from './userPersona';
import type { StoryPresent } from './storyPresence';
import {
    asTheaterWriterRows, lastMeetingPresent, meetingIdentityName, meetingLinePersonaKey, meetingPlayedCharacterIds, meetingPresenceChangeNote,
    meetingPresentPersonaKeys, meetingWriterMarker, resolveMeetingPresence,
} from './meetingPresence';
import { formatPersonaLinksBlock } from './personaLinks';
import { hasMeetingPresence, isFictionMeeting, meetingCast, meetingCastAuto, meetingOnStage, meetingReturnKnowledge } from './meetingCast';
import { meetingOffstageEnvelope, meetingPlayActorIntro, meetingPlayFrame, playCarriesMemory } from './meetingPlay';
import { meetingStoryIdOf } from './meetingCastMeta';
import { withMeetingEmotion } from './dateEmotion';
import { affinityMacroValues, presetMentionsAffinity, withAffinityStatusLine } from './affinity/presetMacros';
import { pairAffinityLines } from './affinity/promptBlock';
import { injectMemoryPalace } from './memoryPalace/pipeline';
import { prepareInspectRecall } from './memoryPalace/inspectRecall';
import { assembleMeetingPreset } from './meetingPreset/assemble';
import type { MeetingPresetDoc, MeetingPresetGeneration, MeetingPresetSlot } from './meetingPreset/types';
import {
    buildMeetingCastNote, buildMeetingJoinRule, buildMeetingTurnNote, meetingAffinityMacroValues, meetingAffinityStatusLine,
    meetingJoinPool, meetingMeetupLine, meetingMultiRules, meetingNamesLabel, meetingOpeningTask, meetingPerceptionRule,
    meetingActorIntro, meetingPovBlock, meetingPresenceNote, meetingProseIntro, meetingStrangerNote, meetingTranscriptMarkers, meetingVoiceGuide,
    type MeetingActorRef, type MeetingOpeningMode, type MeetingYou,
} from './meetingPrompt';

const join = (...parts: string[]) => parts.filter(part => part && part.trim()).map(part => part.trim()).join('\n\n');
const quote = (names: string[]): string => names.map(name => `「${name}」`).join('');

const flattenContent = (content: unknown): string => {
    if (typeof content === 'string') return content;
    if (Array.isArray(content)) return content.filter((part: any) => part?.type === 'text').map((part: any) => part.text).join('\n');
    return '';
};

// ── 讀資料（可以換掉，測試用） ──

export interface MeetingMultiDeps {
    /** 這位（照線的角色卡）最近的私下往來：這場以外、已整理過見面訊息；還沒截條數 */
    loadRecent: (view: CharacterProfile, story: DateStory) => Promise<Message[]>;
    /**
     * 記憶召回：結果寫在 view 上（memoryPalaceInjection／roomPlatesInjection）。
     * storyTime：記憶日期照哪把尺（gatherMeeting 照這場大家在哪算好，utils/meetingPlace.ts 的 meetingActorMemoryTime；沒設地方跟以前一樣）
     */
    recall: (view: CharacterProfile, query: Message[], userName: string, clock: DateClock | null, inspect: boolean, storyTime?: { value: StoryTimeMap | undefined }) => Promise<void>;
    /**
     * 這位在別處聊過的：角色私聊、近期群聊、別張卡那邊還沒整理的（utils/otherChatsContext.ts；跟私聊同一份，不然見面時會不記得角色私聊裡交代的事）。
     * presentKeys：這場在場的你（那幾張卡那條線的最近往來另外帶，別張卡那段不重複）
     */
    loadOtherChats: (view: CharacterProfile, profile: UserProfile, presentKeys?: string[]) => Promise<OtherChatsBlocks>;
}

export const defaultMeetingDeps: MeetingMultiDeps = {
    loadRecent: async (view, story) => {
        const [{ loadCharacterContextMessages }, { prepareMeetingHistory }] = await Promise.all([
            import('./chatContextRange'),
            import('./meetingHistoryView'),
        ]);
        const msgs = (await loadCharacterContextMessages(view)).filter(m => meetingStoryIdOf(m) !== story.id);
        return prepareMeetingHistory(msgs, view, undefined);
    },
    recall: async (view, query, userName, clock, inspect, storyTime) => {
        if (inspect) await prepareInspectRecall(view, userName);
        else await injectMemoryPalace(view, query, undefined, userName, { storyTime: storyTime ? storyTime.value : memoryTimeOf(clock, resolveCharTimeZone(view)) });
    },
    loadOtherChats: (view, profile, presentKeys) => loadOtherChats(view, profile, { scene: 'date', ...(presentKeys?.length ? { presentKeys } : {}) }),
};

// ── 收集這一輪要用的東西 ──

export interface MeetingMultiBase {
    story: DateStory;
    /** 主角（已套這場的大綱與情緒，照主角那條線；DateApp 的 storyChar）。會被改寫（召回），給副本 */
    host: CharacterProfile;
    /** 名單上主角以外的角色卡（原樣，這裡補線欄位與情緒）；拿不到的就不寫 */
    guests: CharacterProfile[];
    /** 全部角色（加人名單用）；不給就不教加人 */
    characters?: CharacterProfile[];
    /** 主角那條線上的你（DateApp 的 dateUserProfile） */
    userProfile: UserProfile;
    /** 沒套身份卡的用戶資料（找每位認識的卡用） */
    profileBase: UserProfile;
    /** 主角那條線的有效窗口（已過 prepareMeetingHistory），送出／重擲時最後一則是本輪的用戶訊息 */
    allMsgs: Message[];
    emojis: Emoji[];
    useVisionDescriptions?: boolean;
    /** 這場故事的前情提要 */
    recap?: string;
    /** 故事時鐘；真實＋流動是 null */
    clock?: DateClock | null;
    /** 只看不送：不做記憶宮殿召回 */
    inspect?: boolean;
    /** 教不教 [[加入|…]]（主角的 dateJoinSuggest 沒關） */
    joinSuggest?: boolean;
    /** 剛加進來、這一段要交代到場的人（meetingArrivalNote 寫好的那句）；貼在這一輪最後 */
    arrival?: string;
    /**
     * 這場在場的你（設過「在場的你」才看，plans/meeting-merge.md 7.1；照 resolveMeetingPresence 算好的）。
     * 沒給又設過：這裡照 characters／masks 自己算。沒設過＝這條線那張卡一位，跟以前一樣。
     */
    present?: StoryPresent[];
    /** 原創人物（演的那場才用得到） */
    masks?: StoryTheaterMask[];
    deps?: Partial<MeetingMultiDeps>;
}

export interface MeetingActorContext {
    /** 照它看你的那條線的角色卡（召回寫在這上面） */
    view: CharacterProfile;
    /** 它那條線上的你 */
    profile: UserProfile;
    isHost: boolean;
    /** 它認識在場的你（這場那張卡；設過在場的你時是：它檔案照著寫的那位在場） */
    knowsUser: boolean;
    /** 設過在場的你時：它認識、在場的卡（身份鍵，含檔案照著寫的那位） */
    knownKeys?: string[];
    /** 設過在場的你時：每張它認識、在場的卡那條線上的它（好感各算各：每條線各評一份） */
    lineViews?: Record<string, CharacterProfile>;
    sections: CoreContextSections;
    /** 檔案塊（內建規則用；已含最近的私下往來、在場的人、角色之間、拉黑說明） */
    block: string;
    /** 拆開的幾段（自訂預設照佔位用） */
    parts: {
        recent: string;
        presence: string;
        pairs: string;
        blocked: string;
        links: string;
        language: string;
        /** 演的那場、帶記憶：包好的「戲外記憶」（現實裡的記憶、關係、最近的私下往來、情緒）；其他情況是空的 */
        offstage: string;
        /** 它在別處聊過的（近期群聊＋角色私聊）；演的那場包進戲外記憶、這裡是空的 */
        others: string;
    };
}

export interface MeetingGathered {
    hostId: string;
    castRefs: MeetingActorRef[];
    onStage: MeetingActorContext[];
    onStageNames: string[];
    /** 這場的經過（這一窗，主角那條線上的正本） */
    rows: Message[];
    /** 這場的經過組成對話（插好名單那句；不含本輪的用戶訊息） */
    history: ApiMessage[];
    scan: WorldbookScanMessage[];
    /** 去重後的世界書（深度條目用） */
    worldbookBooks: ReturnType<typeof dedupeTheaterWorldbooks>;
    worldbook: {
        before: string; after: string; beforeExamples: string; afterExamples: string; notesTop: string; notesBottom: string;
    };
    /** 共用的「互動對象」：主角那條線上的你（主角的身份連結放回主角自己的檔案） */
    userBlock: string;
    /** 主角那份核心（時間感知等照 1 對 1 的寫法算的） */
    hostTime: string;
    castNote: string;
    knownPeopleNote: string;
    joinPool: CharacterProfile[];
    joinRule: string;
    clock: DateClock | null;
    timeOn: boolean;
    /** 大家在哪（utils/meetingPlace.ts）：沒設＝同一個地方、照主角那邊（跟以前一樣） */
    place?: MeetingPlace;
    /** 這場的鐘照哪個時區讀（同一個地方設了時區照它，其餘照主角那邊） */
    clockTz?: string;
    /** 各在各的地方：每位在場的人那邊現在幾點（角色照在場順序，你這一方在後面） */
    localTimes?: MeetingLocalTime[];
    /** 設過在場的你才有：這場在場的你（空的是旁觀） */
    present?: StoryPresent[];
    /** 給寫法函式看的在場的你（沒設過＝undefined，照舊） */
    you?: MeetingYou;
    /** 提示詞裡用戶側叫什麼（{{user}}）：沒設過照這條線那張卡的名字；好幾位用頓號接；旁觀是「作者」 */
    identityName: string;
    /** 在場的你這一輪換了：說一次（貼在這一輪最後）；沒換回空字串 */
    presenceNote: string;
    /** 演的那場：最前面那段「這場是演的」；不是演的回空字串 */
    playFrame: string;
}

/**
 * 設過在場的你時共用的「互動對象」那段：一位照私聊的寫法（### 互動對象 (User)），好幾位各一小段，旁觀寫用戶只當作者。
 * lineBlock：主角那條線的那張卡的寫法（含節假日那行）；在場的只有那張卡時直接用它。
 */
export function buildMeetingPresentBlock(present: StoryPresent[], profileBase: UserProfile, lineKey?: string, lineBlock?: string): string {
    if (present.length === 0) {
        return [
            '### 用戶（作者）',
            '- 這場見面沒有用戶那一方的人物在場。用戶只當作者：給出的是旁白與導演指示，不是故事裡某個人說的話或做的事。',
            '- 不要在故事裡憑空寫出一個「用戶」或「你」；照作者給的方向，讓在場的角色過自己的這一段。',
        ].join('\n') + '\n\n';
    }
    const blockOf = (p: StoryPresent): string => {
        if (p.personaKey) return p.personaKey === lineKey && lineBlock ? lineBlock : formatUserProfileBlock(profileForPersonaKey(profileBase, p.personaKey));
        // 原創人物、你演的角色（演的那場）
        const lines = [
            `- 名字: ${p.name || '未命名'}`,
            ...(p.aliases?.length ? [`- 別名: ${p.aliases.join('、')}`] : []),
            `- 設定/備註: ${p.description || '無'}`,
            ...(p.coreInstruction?.trim() ? [`- 核心性格與行動邊界: ${p.coreInstruction.trim()}`] : []),
            ...(p.worldview?.trim() ? [`- 所屬世界觀: ${p.worldview.trim()}`] : []),
        ];
        return `### 互動對象 (User)\n${lines.join('\n')}\n\n`;
    };
    if (present.length === 1) return blockOf(present[0]);
    const body = (p: StoryPresent) => blockOf(p).replace(/^### 互動對象 \(User\)\n/, '').trim();
    return [
        `### 在場的你（用戶這一方，共 ${present.length} 位，是不同的人）`,
        ...present.flatMap(p => [`#### 「${p.name || '未命名'}」`, body(p)]),
        '- 以上每一位都由用戶自己寫，不是你要生成的角色。用戶這一段沒寫到的那幾位照樣在場：可以被看見、被搭話，但他們怎麼回應、做什麼決定，留給用戶寫。',
    ].join('\n') + '\n\n';
}

/** 這一位的「最近的私下往來」：照見面那把時鐘、照私聊的格式，寫成一段文字 */
function renderActorRecent(view: CharacterProfile, profile: UserProfile, msgs: Message[], emojis: Emoji[], vision: boolean, clock: DateClock | null, knowsUser: boolean, presentLabel: string | null): string {
    if (msgs.length === 0) return '';
    const timed = applyClockToHistory(msgs, view, clock);
    const formatted = timed.messages.map(message => (message.role === 'user' && message.type === 'text' && message.metadata?.source === 'date' && typeof message.content === 'string'
        ? { ...message, content: formatDateUserInput(message.content) }
        : message));
    const { apiMessages } = ChatPrompts.buildMessageHistory(formatted, Math.max(1, formatted.length), timed.char, profile, emojis, undefined, {
        useVisionDescriptions: vision, ...historyTimeOptions(timed.char, clock),
    });
    const who = profile.name || '對方';
    const lines = apiMessages.map(m => `${m.role === 'user' ? who : m.role === 'assistant' ? view.name : '系統'}：${flattenContent(m.content)}`);
    const whose = knowsUser
        ? `以下只屬於「${view.name}」和「${who}」之間（私聊、通話、其他時候的見面），同場的其他人不知道，除非誰在現場說出來。`
        : presentLabel
            ? `以下是「${view.name}」跟 TA 私下認識的「${who}」之間的事；「${who}」不在這場見面，在場的${presentLabel}不是 TA。`
            : `以下是「${view.name}」跟 TA 私下認識的「${who}」之間的事；「${who}」不在這場見面。`;
    return `### 【${view.name}】最近的私下往來（這場見面以外，${apiMessages.length} 則）\n${whose}\n${lines.join('\n')}`;
}

/**
 * 收集好幾個人的見面這一輪要用的東西：每位在場角色的檔案、這場的經過、世界書、名單那段。
 * 會讀資料庫（最近的私下往來、記憶召回；每位同時跑），可以用 deps 換掉。
 * opening：開場（感知頁、預設開場）沒有本輪的用戶訊息，這場的經過全部進歷史。
 */
export async function gatherMeeting(input: MeetingMultiBase, userText: string, opts: { opening?: boolean } = {}): Promise<MeetingGathered> {
    const deps: MeetingMultiDeps = { ...defaultMeetingDeps, ...input.deps };
    const { story, userProfile, profileBase } = input;
    const rawClock = input.clock ?? null;
    const clock = storyClock(rawClock);
    const host = input.host;
    const hostId = host.id;
    const userName = userProfile?.name || '';
    const timeOn = isDateTimeAwarenessOn(host, rawClock);
    // 大家在哪（utils/meetingPlace.ts）：沒設＝同一個地方、照主角那邊，下面每一處都跟以前一字不差
    const place = meetingPlaceOf(story);
    const apart = place?.mode === 'apart';
    const clockTz = meetingClockTz(story, host);
    const placeTz = place?.mode === 'together' && clockTz !== resolveCharTimeZone(host) ? clockTz : undefined;

    // 名單：主角第一位；拿不到角色卡的人不寫
    const guestById = new Map(input.guests.filter(g => g.id !== hostId).map(g => [g.id, g]));
    // 演的那場（plans/meeting-merge.md 7.3）：你演的角色不當演員；不帶記憶時只給人設
    const fiction = isFictionMeeting(story);
    const carry = !fiction || playCarriesMemory(story);
    const played = meetingPlayedCharacterIds(story);
    const castIds = meetingCast(story).filter(id => (id === hostId || guestById.has(id)) && !played.includes(id));
    const onStageIds = meetingOnStage(story).filter(id => castIds.includes(id));
    const stageIds = onStageIds.length ? onStageIds : [hostId];
    const cardOf = (id: string) => (id === hostId ? host : guestById.get(id));
    const castRefs: MeetingActorRef[] = castIds.map(id => ({ id, name: cardOf(id)?.name || '', aliases: cardOf(id)?.aliases }));
    const names = new Map(castRefs.map(ref => [ref.id, ref.name]));
    const onStageNames = stageIds.map(id => names.get(id) || '').filter(Boolean);

    // 這場的經過：主角那條線上這場的正本；主角那句「同場還有誰」不用（這裡是全知的旁白），名單變化另外插
    const rows = input.allMsgs
        .filter(m => meetingStoryIdOf(m) === story.id && m.metadata?.source === 'date')
        .map(m => (m.metadata?.dateSceneNote ? { ...m, metadata: { ...m.metadata, dateSceneNote: undefined } } : m));
    const textRows = rows.filter(m => !m.type || m.type === 'text');
    const markers = meetingTranscriptMarkers(textRows, hostId, names);

    // 在場的你（設過才看；沒設＝這條線那張卡一位，跟以前一樣）
    const lineKey = meetingLinePersonaKey(story, host, profileBase);
    const present = hasMeetingPresence(story)
        ? (input.present ?? resolveMeetingPresence(story, lineKey, profileBase, input.characters || [], input.masks || []))
        : undefined;
    const you: MeetingYou | undefined = present ? { names: present.map(p => p.name) } : undefined;
    const identityName = present ? meetingIdentityName(present) : userName;
    // 這一輪的那則（送出／重擲時最後一則）不算「上一段」
    const priorRows = opts.opening ? rows : rows.slice(0, -1);
    const presenceNote = present ? meetingPresenceChangeNote(lastMeetingPresent(priorRows), present) : '';

    const decorate = (m: Message): Message => {
        // 名單變了那句＋（好幾個你、旁觀時）這段是誰寫的
        const marker = [markers.get(m.id) || '', present ? meetingWriterMarker(m) : ''].filter(Boolean).join('\n');
        return marker && typeof m.content === 'string' ? { ...m, content: `${marker}\n${m.content}` } : m;
    };
    // buildDateHistory 會把最後一則當成本輪要重發的那則排掉；開場沒有那則，補一個不會送出去的佔位
    const historyRows = opts.opening
        ? [...rows, { id: Number.MAX_SAFE_INTEGER, charId: hostId, role: 'user', type: 'text', content: '', timestamp: Date.now(), metadata: { source: 'date', dateStoryId: story.id } } as Message]
        : rows;
    const history = historyRows.length > (opts.opening ? 1 : 0)
        ? buildDateHistory(historyRows, host, userProfile, input.emojis, input.useVisionDescriptions === true, rawClock, decorate, placeTz ? { tz: placeTz } : undefined)
        : [];
    const scan: WorldbookScanMessage[] = [...history, ...(userText ? [{ role: 'user', content: userText }] : [])];

    // 角色卡：主角照原樣（已在主角的線上）；其他人照它認識的卡看在場的你
    const personaKey = story.personaKey || host.primaryPersonaKey || personaKeyForChar(profileBase, host);
    const presentKeys = present ? meetingPresentPersonaKeys(present) : (personaKey ? [personaKey] : []);
    const presentName = userName || (personaKey ? personaNameForKey(profileBase, personaKey) : '') || '對方';
    const writerRows = present ? asTheaterWriterRows(rows) : [];
    type RawActor = {
        view: CharacterProfile; profile: UserProfile; isHost: boolean; knowsUser: boolean;
        /** 原本的角色卡（補過線欄位），照別條線看用 */
        base: CharacterProfile;
        known: string[]; extraKeys: string[]; strangers: string[];
        /** 檔案照著寫的那張卡（view 就在這條線上） */
        focal?: string;
    };
    const actorsRaw: RawActor[] = stageIds.map(id => {
        if (id === hostId) {
            // 主角那份一律照這場那條線（正本在那裡）；設過在場的你時，看那張卡在不在、還認識誰
            const base = withLineFields(profileBase, input.characters?.find(c => c.id === hostId) || host);
            if (!present) return { view: { ...host }, profile: userProfile, isHost: true, knowsUser: true, base, known: presentKeys, extraKeys: [], strangers: [] };
            const { known, strangers } = memberPresence(base, presentKeys);
            const knowsUser = !!lineKey && known.includes(lineKey);
            return { view: { ...host }, profile: userProfile, isHost: true, knowsUser, base, known, extraKeys: known.filter(k => k !== lineKey), strangers, focal: lineKey };
        }
        const actor = withLineFields(profileBase, guestById.get(id)!);
        const seen = storyActorPresence(actor, presentKeys, writerRows);
        const view = withMeetingEmotion({ ...storyActorLineView(actor, seen.focalKey) }, story);
        return {
            view, profile: resolveUserProfileForChar(profileBase, view), isHost: false, knowsUser: !!seen.focalKey,
            base: actor, known: seen.known, extraKeys: seen.extraKeys, strangers: seen.strangers, focal: seen.focalKey,
        };
    });
    const stageChars = actorsRaw.map(a => a.view);

    // 世界書：在場每位掛的（含全局）去重掃一次；各自的核心裡跳過
    const worldbookBooks = dedupeTheaterWorldbooks(stageChars);
    const allBookIds = new Set(stageChars.flatMap(c => withGlobalWorldbooks(c.mountedWorldbooks).map(book => book.id)));
    const resolved = splitWorldbookSections(resolveWorldbookEntries(worldbookBooks, scan, meetingNamesLabel(onStageNames), identityName));
    const worldbook = {
        before: formatWorldbookSection(resolved.beforeCharacter, '世界書 · 角色設定前'),
        after: formatWorldbookSection(resolved.afterCharacter, '擴展設定集 (Worldbooks)'),
        beforeExamples: formatWorldbookSection(resolved.beforeExamples, '世界書 · 示例消息前'),
        afterExamples: formatWorldbookSection(resolved.afterExamples, '世界書 · 示例消息後'),
        notesTop: formatWorldbookSection(resolved.authorsNoteTop, '世界書 · 作者註釋頂部'),
        notesBottom: formatWorldbookSection(resolved.authorsNoteBottom, '世界書 · 作者註釋底部'),
    };

    // 每位最近的私下往來＋記憶召回（同時跑）；召回的線索是這場的經過，開場還沒有就用它自己最近的
    const limit = typeof story.actorRecentLimit === 'number' && story.actorRecentLimit >= 0 ? Math.floor(story.actorRecentLimit) : undefined;
    const cut = (loaded: Message[]) => (limit === undefined ? loaded : limit === 0 ? [] : loaded.slice(-limit));
    const recents = await Promise.all(actorsRaw.map(async actor => {
        if (!carry) return [] as Message[];
        const recent = cut(await deps.loadRecent(actor.view, story).catch(() => [] as Message[]));
        await deps.recall(actor.view, rows.length ? rows : recent, actor.profile.name, rawClock, input.inspect === true,
            place ? { value: meetingActorMemoryTime(rawClock, story, host, actor.view) } : undefined).catch(() => {});
        return recent;
    }));
    // 它也認識、也在場的其他卡：那條線最近的私下往來（召回只有一份，跨線本來就在裡面）
    const extraRecents = await Promise.all(actorsRaw.map(actor => Promise.all((carry ? actor.extraKeys : []).map(async key => {
        const lineActor = storyActorLineView(actor.base, key);
        return { key, lineActor, recent: cut(await deps.loadRecent(lineActor, story).catch(() => [] as Message[])) };
    }))));
    // 每位在別處聊過的（近期群聊、角色私聊）：跟私聊同一份；演的那場不帶記憶就不給
    const otherChats = await Promise.all(actorsRaw.map(actor => carry
        ? deps.loadOtherChats(actor.view, actor.profile, presentKeys).catch(() => EMPTY_OTHER_CHATS)
        : Promise.resolve(EMPTY_OTHER_CHATS)));
    const presentLabel = present && present.length ? present.map(p => `「${p.name}」`).join('') : null;

    const seenWorldviews: string[] = [];
    let userBlock = '';
    let hostTime = '';
    const onStage: MeetingActorContext[] = actorsRaw.map((actor, index) => {
        const { view, profile } = actor;
        const worldview = (view.worldview || '').trim();
        const skipWorldview = !!worldview && seenWorldviews.includes(worldview);
        if (worldview) seenWorldviews.push(worldview);
        const intro = !carry
            ? meetingPlayActorIntro(view.name)
            : present
            ? meetingActorIntro(view.name, profile.name, actor.knowsUser ? profile.name : undefined, !actor.knowsUser)
            : meetingActorIntro(view.name, profile.name, actor.knowsUser ? presentName : undefined);
        const sections = ContextBuilder.buildCoreSections(view, profile, true, undefined, {
            skipUserProfile: !actor.isHost,
            skipWorldview,
            skipWorldbookIds: allBookIds,
            headerOverride: `### 【${view.name}】\n${intro}`,
        }, {
            // 時間只算主角那份（放在共用的地方）；其他人不重複。各在各的地方：共用的是「大家在哪」那段，主角這份也不要
            skipTimeAwareness: actor.isHost ? (!timeOn || !!clock || apart) : true,
            conversational: actor.isHost,
            emotionTime: emotionTimeOf(rawClock),
            memoryTime: place ? meetingActorMemoryTime(rawClock, story, host, view) : memoryTimeOf(rawClock, resolveCharTimeZone(view)),
            // 同一個地方設了時區：照那邊報時，你也在那裡（不寫時差）
            ...(placeTz ? { tzOverride: placeTz, userTz: placeTz } : {}),
        });
        const links = actor.knowsUser ? formatPersonaLinksBlock(view, profile) : '';
        if (actor.isHost) {
            // 主角那份的「互動對象」當成共用的；主角的身份連結放回主角自己的檔案
            userBlock = links && sections.userProfile.endsWith(`\n${links}`) ? sections.userProfile.slice(0, -(links.length + 1)) : sections.userProfile;
            hostTime = sections.timeAwareness;
        }
        const recentOwn = renderActorRecent(view, profile, recents[index], input.emojis, input.useVisionDescriptions === true, rawClock, actor.knowsUser, present ? presentLabel : `「${presentName}」`);
        // 設過在場的你：它也認識的其他在場卡，各補那條線的印象、長期記憶與最近的私下往來
        const extras = extraRecents[index].map(({ lineActor, recent: lineRecent }) => {
            const lineProfile = resolveUserProfileForChar(profileBase, lineActor);
            const lineSections = ContextBuilder.buildCoreSections(lineActor, lineProfile, true, undefined, {
                skipUserProfile: true, skipWorldview: true, skipWorldbookIds: allBookIds,
            }, { skipTimeAwareness: true, conversational: false, emotionTime: emotionTimeOf(rawClock), memoryTime: place ? meetingActorMemoryTime(rawClock, story, host, lineActor) : memoryTimeOf(rawClock, resolveCharTimeZone(lineActor)) });
            // 這條線沒有記憶時那段只是一句佔位，不放
            const about = [lineSections.impression, lineSections.bond, lineSections.affinity, lineSections.memoryBank.includes('暫無特定記憶') ? '' : lineSections.memoryBank]
                .join('').trim().split('\n').filter(Boolean).map(line => `  ${line}`).join('\n');
            const block = renderActorRecent(lineActor, lineProfile, lineRecent, input.emojis, input.useVisionDescriptions === true, rawClock, true, presentLabel);
            return { name: lineProfile.name, about, block };
        });
        const recent = [recentOwn, ...extras.map(e => e.block)].filter(Boolean).join('\n\n');
        const others = otherChatsText(otherChats[index]).trim();
        const presence = present
            ? meetingPresenceNote({
                actorName: view.name,
                focalName: actor.knowsUser ? profile.name : undefined,
                multi: present.length >= 2,
                extras: extras.map(e => ({ name: e.name, about: e.about })),
                strangerNames: actor.strangers.map(key => personaNameForKey(profileBase, key)),
                absentKnownName: actor.knowsUser ? undefined : profile.name,
                spectate: present.length === 0,
                linkLines: storyPresentLinkLines(actor.base, profileBase, presentKeys),
            })
            : actor.knowsUser ? '' : meetingStrangerNote(view.name, presentName, profile.name);
        const pairLines = stageChars.filter(other => other.id !== view.id).flatMap(other => pairAffinityLines(view, other.id, other.name));
        const pairs = pairLines.length ? `### 【${view.name}】怎麼看在場的其他人\n${pairLines.map(line => (line.startsWith('-') ? line : `- ${line}`)).join('\n')}` : '';
        const blocked = buildBlockedMeetingNote(view, profile.name).trim();
        const language = buildDateLanguageRule(view.chatLanguage, view.dateTranslation).split('{{char}}').join(view.name).trim();
        if (fiction) {
            // 演的那場：人設照帶；帶記憶時其餘全部包進「戲外記憶」，不帶就都不給
            const persona = [
                sections.header, sections.identity, sections.selfInsights, sections.worldview,
                sections.dialogueExamples, sections.signatureLines,
            ].join('').trim();
            const memory = [
                sections.impression, sections.bond, sections.affinity, sections.relations,
                sections.roomPlates, sections.memoryBank, sections.memoryPalace, sections.emotionBuff,
            ].join('').trim();
            const offstage = carry ? meetingOffstageEnvelope({
                owner: view.name,
                content: [memory, links.trim(), recent, others, presence, pairs, blocked].filter(Boolean).join('\n\n'),
                originalUserName: profile.name,
                presentNames: present?.map(p => p.name),
                absent: !actor.knowsUser,
            }) : '';
            const bare: CoreContextSections = {
                ...sections, impression: '', bond: '', affinity: '', relations: '', roomPlates: '', memoryBank: '', memoryPalace: '', emotionBuff: '',
            };
            return {
                view, profile, isHost: actor.isHost, knowsUser: actor.knowsUser,
                sections: bare,
                block: [persona, offstage].filter(Boolean).join('\n\n'),
                parts: { recent: '', presence: '', pairs: '', blocked: '', links: '', language, offstage, others: '' },
            };
        }
        const core = [
            sections.header, sections.identity, sections.selfInsights, sections.worldview,
            sections.dialogueExamples, sections.signatureLines,
            sections.impression, sections.bond, sections.affinity, sections.relations,
            sections.roomPlates, sections.memoryBank, sections.memoryPalace, sections.emotionBuff,
        ].join('');
        const block = [core.trim(), links.trim(), recent, others, presence, pairs, blocked].filter(Boolean).join('\n\n');
        return {
            view, profile, isHost: actor.isHost, knowsUser: actor.knowsUser,
            ...(present ? {
                knownKeys: actor.known,
                lineViews: Object.fromEntries(actor.known.map(key => [key, key === actor.focal ? view : withMeetingEmotion({ ...storyActorLineView(actor.base, key) }, story)])),
            } : {}),
            sections, block, parts: { recent, presence, pairs, blocked, links, language, offstage: '', others },
        };
    });

    // 設過在場的你：共用的「互動對象」換成在場的你（只有這條線那張卡時就是原本那段）
    if (present) userBlock = buildMeetingPresentBlock(present, profileBase, lineKey, userBlock);

    const castNote = buildMeetingCastNote({
        cast: castRefs, onStage: stageIds, hostId, rows: textRows,
        knowledge: meetingReturnKnowledge(story), teachTags: meetingCastAuto(story),
    });
    // 不帶記憶的戲：演員之間現實裡認不認識不說
    const knownPeopleNote = carry ? buildStoryKnownPeopleNote(stageChars, profileBase) : '';
    const joinPool = input.joinSuggest === false || !input.characters ? [] : meetingJoinPool(
        stageIds.map(id => input.characters!.find(c => c.id === id) || stageChars.find(c => c.id === id)).filter((c): c is CharacterProfile => !!c),
        input.characters,
        [...castIds, ...played],
    );
    const playFrame = fiction ? meetingPlayFrame({ actors: onStageNames, you: present?.map(p => p.name), carry }) : '';

    // 各在各的地方：共用的時間換成「大家在哪」那段（每位在場的人那邊幾點）
    let localTimes: MeetingLocalTime[] | undefined;
    if (apart) {
        const youPlaces = !present
            ? [youPlaceOf(userProfile, identityName)]
            : present.map(p => (p.personaKey ? youPlaceOf(profileForPersonaKey(profileBase, p.personaKey), p.name) : { name: p.name }));
        localTimes = meetingLocalTimes({ now: clock ? clock.now : Date.now(), host, actors: stageChars, you: youPlaces, timeOn });
        hostTime = `${meetingApartBlock({
            rows: localTimes, hostName: host.name,
            clockNote: timeOn && clock ? describeClockNote(clock) : '',
            jumpRule: timeOn, castTags: !!castNote && meetingCastAuto(story) && castIds.length > 1,
            spectate: !!present && present.length === 0,
        })}\n\n`;
    }
    return {
        hostId, castRefs, onStage, onStageNames, rows, history, scan, worldbookBooks, worldbook, userBlock, hostTime,
        castNote, knownPeopleNote, joinPool, joinRule: buildMeetingJoinRule(joinPool), clock: rawClock, timeOn,
        ...(place ? { place, clockTz } : {}), ...(localTimes ? { localTimes } : {}),
        ...(present ? { present, you } : {}), identityName, presenceNote, playFrame,
    };
}

// ── 內建規則 ──

/** 這場的「現在」寫成字：沒設地方照主角那邊（getRealTimeStr，一字不差）；設了照這場的鐘（utils/meetingPlace.ts） */
const meetingNowText = (host: CharacterProfile, g: Pick<MeetingGathered, 'place' | 'clockTz'>, at?: number): string =>
    g.place ? formatCalendarClock(at ?? Date.now(), g.clockTz, resolveCharCalendar(host)) : getRealTimeStr(host, at);

const meetingTimeLine = (host: CharacterProfile, g: MeetingGathered): string => {
    const rawClock = g.clock;
    if (!isDateTimeAwarenessOn(host, rawClock)) return '';
    const clock = storyClock(rawClock);
    // 各在各的地方：每個人那邊幾點在共用的「大家在哪」那段
    if (g.place?.mode === 'apart') return `1. **Time**: 大家各在各的地方，每個人那邊現在幾點見「大家在哪」那段。\n   ${TIME_JUMP_RULE}\n`;
    return clock
        ? `1. **Time**: 當前時間 ${meetingNowText(host, g, clock.now)}。${describeClockNote(clock)}\n   ${TIME_JUMP_RULE}\n`
        : `1. **Time**: 當前時間 ${meetingNowText(host, g)}。\n   ${TIME_JUMP_RULE}\n`;
};

/** 每輪最後那句的時間：沒設地方照 buildDateTurnTimeLine（一字不差）；各在各的列各自那邊，同一個地方照那邊 */
const meetingTurnTimeLine = (host: CharacterProfile, g: MeetingGathered): string => {
    if (!g.place) return buildDateTurnTimeLine(host, g.clock);
    if (!isDateTimeAwarenessOn(host, g.clock)) return '';
    const sc = storyClock(g.clock);
    if (g.place.mode === 'apart') return meetingApartTurnNote(g.localTimes || [], !!sc);
    return sc ? clockTurnNote(sc, g.clockTz, resolveCharCalendar(host)) : `現在是 ${meetingNowText(host, g)}。`;
};

const MEETING_SCENE_LINES = `- **Location**: 大家現在**面對面**，在同一個地方。
- **Context**: 參考這場的經過。如果剛剛才看到開場白（Opening），請自然接話。`;

/** 旁觀時的場景那兩行：沒有「面對面」的你 */
const MEETING_SPECTATE_SCENE_LINES = `- **Location**: 在場的角色現在在同一個地方；用戶這一方沒有人在場。
- **Context**: 參考這場的經過。如果剛剛才看到開場（Opening），請自然接下去。`;

/** 好幾個人同場的散文塊（對應 datePrompts 的 buildMeetingProseBlock）：文風、人稱、大綱、前情、字數照主角 */
function buildMultiProseBlock(host: CharacterProfile, g: MeetingGathered, userName: string, recap: string): string {
    const styleConfig = host.dateStyleConfig;
    const preset = getStylePreset(styleConfig);
    const languages = [...new Set(g.onStage.map(a => a.parts.language).filter(Boolean))];
    const language = languages.length ? `\n${languages.join('\n\n')}\n` : '';
    const voice = host.dateVoiceEnabled ? `\n${meetingVoiceGuide(getVoicePromptOverride('dateVoice') ?? DATE_VOICE_GUIDE)}\n` : '';
    const dig = isDigDeeperOn(styleConfig) ? `${DIG_DEEPER_BLOCK}\n` : '';
    const apart = g.place?.mode === 'apart';
    const spectate = !!g.you && g.you.names.length === 0;
    const sceneLines = apart
        ? (spectate ? MEETING_APART_SPECTATE_SCENE_LINES : MEETING_APART_SCENE_LINES)
        : (spectate ? MEETING_SPECTATE_SCENE_LINES : MEETING_SCENE_LINES);
    return `${meetingProseIntro(g.onStageNames, userName, g.you, apart || undefined)}

${DATE_FORMAT_RULES}

${meetingMultiRules(userName, g.you)}
${language}${voice}
${preset.block}

${dig}${meetingPovBlock(styleConfig, g.onStageNames, userName, g.you)}${buildExtraStyleBlock(styleConfig)}${meetingPerceptionRule(userName, g.you)}
${buildScenarioBlock(host, userName)}${recap}${buildLengthLine(host)}### 場景上下文
${meetingTimeLine(host, g)}${sceneLines}
${isObserveOn(host) ? buildMeetingObserveBlock(host, g.onStageNames) : ''}`;
}

/** 這一輪那則（最後一則你寫的）是誰寫的那句；只有一位在場、沒記回空字串 */
const currentWriterMarker = (g: MeetingGathered): string => {
    const last = g.rows[g.rows.length - 1];
    return last && last.role === 'user' ? meetingWriterMarker(last) : '';
};

/** 這一輪在場每位被踩中的固定台詞（只拿說出口的部分比對） */
const fixedLinesFor = (g: MeetingGathered, userText: string, userName: string): string =>
    g.onStage.map(a => buildTriggeredLinesPrompt(a.view, spokenPartOfDateInput(userText), userName || '用戶')).filter(Boolean).join('\n');

export interface MeetingSessionInspection {
    gathered: MeetingGathered;
    prose: string;
    sar: string;
    turn: string;
}

/** 好幾個人的見面：內建規則的 send／reroll（對應 DatePrompts.buildSessionPayload） */
export async function buildMultiSessionPayload(input: MeetingMultiBase & {
    userText: string;
    variant: 'send' | 'reroll';
}): Promise<{ messages: ApiMessage[]; gathered: MeetingGathered; inspection?: MeetingSessionInspection }> {
    const g = await gatherMeeting(input, input.userText);
    const host = input.host;
    const userName = g.you ? g.identityName : (input.userProfile?.name || '');
    const shared = [
        g.worldbook.before,
        `[System: Roleplay Configuration · 好幾個人的見面]\n\n`,
        g.playFrame ? `${g.playFrame}\n\n` : '',
        g.hostTime,
        g.worldbook.after,
        g.worldbook.beforeExamples,
        g.worldbook.afterExamples,
        g.userBlock,
    ].join('');
    const actors = g.onStage.map(a => a.block).join('\n\n---\n\n');
    const tail = [g.knownPeopleNote, g.worldbook.notesTop.trim(), g.worldbook.notesBottom.trim(), ANTI_FILLER_BLOCK.trim()].filter(Boolean).join('\n\n');
    const prose = buildMultiProseBlock(host, g, userName, input.recap || '');
    const rules = [g.castNote, g.joinRule].filter(Boolean).join('\n\n');
    const sar = ContextBuilder.buildSARModuleContext(host, input.userProfile, 'date');
    const systemPrompt = `${shared}${actors}\n\n${tail}\n\n${prose}\n${rules}\n${sar}`;

    const note = buildMeetingTurnNote(input.variant, !!host.dateVoiceEnabled, isDigDeeperOn(host.dateStyleConfig) ? pickFocusHint() : '', g.onStageNames, meetingTurnTimeLine(host, g), g.you);
    const fixed = fixedLinesFor(g, input.userText, userName);
    const writer = g.you ? currentWriterMarker(g) : '';
    const turn = `${writer ? `${writer}\n` : ''}${formatDateUserInput(input.userText)}\n\n${note}${fixed ? `\n${fixed}` : ''}${input.arrival ? `\n${input.arrival}` : ''}${g.presenceNote ? `\n\n${g.presenceNote}` : ''}`;
    const messages: ApiMessage[] = [
        { role: 'system', content: systemPrompt },
        ...injectWorldbookDepthEntries(
            [...g.history, { role: 'user', content: turn }],
            resolveWorldbookDepthEntries(g.worldbookBooks, g.scan, meetingNamesLabel(g.onStageNames), userName),
        ),
    ];
    return { messages, gathered: g, ...(input.inspect ? { inspection: { gathered: g, prose, sar, turn } } : {}) };
}

// ── 感知開場（內建） ──

/** 好幾個人的見面：感知頁的開場（對應 DatePrompts.buildPeekPayload）。你走近他們／他們一起來找你 */
export async function buildMultiPeekPayload(input: MeetingMultiBase & {
    openingMode?: MeetingOpeningMode;
    meetup?: { place?: string; plan?: string };
}): Promise<{ messages: ApiMessage[]; gathered: MeetingGathered }> {
    const g = await gatherMeeting(input, '', { opening: true });
    const host = input.host;
    const userName = (g.you ? g.identityName : input.userProfile?.name) || '對方';
    const spectate = !!g.you && g.you.names.length === 0;
    const invite = input.openingMode === 'invite';
    const clock = storyClock(g.clock);
    const apart = g.place?.mode === 'apart';
    const timeStr = meetingNowText(host, g, clock?.now);
    const preset = getStylePreset(host.dateStyleConfig);
    const extra = buildExtraStyleBlock(host.dateStyleConfig);
    const shared = [g.worldbook.before, `[System: Roleplay Configuration · 好幾個人的見面]\n\n`, g.playFrame ? `${g.playFrame}\n\n` : '', g.hostTime, g.worldbook.after, g.worldbook.beforeExamples, g.worldbook.afterExamples, g.userBlock].join('');
    const actors = g.onStage.map(a => a.block).join('\n\n---\n\n');
    const tail = [g.knownPeopleNote, g.worldbook.notesTop.trim(), g.worldbook.notesBottom.trim()].filter(Boolean).join('\n\n');
    const recentText = g.history.length ? flattenHistoryToText(g.history) : '';
    const scenario = buildScenarioBlock(host, userName);
    const meetup = spectate ? '' : meetingMeetupLine(input.meetup, host.name, g.onStageNames, userName, invite);
    const blockedNotes = g.onStage.map(a => a.parts.blocked).filter(Boolean).join('\n');
    const instructions = `
### 場景：感知 (Sense Presence)
${g.timeOn ? (apart ? '大家各在各的地方，每個人那邊現在幾點見「大家在哪」那段。\n' : `當前時間: ${timeStr}${clock ? `（${describeClockNote(clock) || '故事裡的時間'}）` : ''}\n`) : ''}
### 任務
${meetingOpeningTask(input.openingMode, g.onStageNames, userName, g.you, apart || undefined)}
請用**第三人稱**描寫一段話，在場的角色有${quote(g.onStageNames)}，每個人照自己的檔案，有自己的樣子和心思；台詞要看得出是誰說的。${meetup ? `\n${meetup}` : ''}${scenario ? `\n${scenario}` : ''}

### 邏輯檢查
1. **上下文連貫性**: 每位角色只知道自己檔案裡的事（自己的記憶、${g.you ? '自己私下跟誰的往來' : `自己跟${userName}的私下往來`}）；參考各自最近的私下往來決定此刻的狀態和情緒。
2. **狀態一致性**: 不要寫成同一個人換名字，${spectate ? '也不要寫出一個「用戶」或「你」在現場' : `也不要大家一起圍著${userName}附和`}。
${blockedNotes ? `${blockedNotes}\n` : ''}3. **描寫風格**: ${preset.peekHint}。${isObserveOn(host) ? '先按下方「觀測協議」替每位在場的角色各輸出一塊觀測，再開始描寫內容（描寫本身不要加任何前綴）。' : '不要輸出任何前綴，直接輸出描寫內容。'}
${extra ? `\n${extra}` : ''}${isObserveOn(host) ? `\n${buildMeetingObserveBlock(host, g.onStageNames)}` : ''}`;
    const castNote = g.castNote ? `\n\n${g.castNote}` : '';
    const peekMsg: ApiMessage = {
        role: 'user',
        content: `${recentText ? `[這場到目前為止 (Previous Context)]:${recentText}\n\n` : ''}${castNote.trim() ? `${castNote.trim()}\n` : ''}${instructions}\n\n(Start sensing...)`,
    };
    return {
        messages: [
            { role: 'system', content: `${shared}${actors}${tail ? `\n\n${tail}` : ''}` },
            ...injectWorldbookDepthEntries([peekMsg], resolveWorldbookDepthEntries(g.worldbookBooks, g.history, meetingNamesLabel(g.onStageNames), userName)),
        ],
        gathered: g,
    };
}

// ── 自訂預設 ──

export interface MeetingMultiPresetPayload {
    messages: ApiMessage[];
    generation: MeetingPresetGeneration;
    gathered: MeetingGathered;
    /** 預設的預填（messages 最後一則，同一個物件）：之後補的東西插在它前面（utils/presetPrefill.ts） */
    prefill?: ApiMessage;
    inspection?: { slots: Partial<Record<MeetingPresetSlot, string>>; history: Array<{ role: string; content: string }> };
}

/** 照佔位接每位的那段：每段前面標【名字】；只有空的就不帶 */
const perActor = (g: MeetingGathered, pick: (a: MeetingActorContext) => string): string =>
    g.onStage
        .map(a => ({ name: a.view.name, text: pick(a).trim() }))
        .filter(item => item.text)
        .map(item => `【${item.name}】\n${item.text}`)
        .join('\n\n');

/** 好幾個人的見面：自訂預設（對應 buildMeetingPresetPayload）。每位的人設照佔位接起來 */
export async function buildMultiMeetingPresetPayload(input: MeetingMultiBase & {
    preset: MeetingPresetDoc;
    /** 本輪給模型看的用戶輸入（「繼續」時是那段指示；開場時是開場指示） */
    userText: string;
    model?: string;
    /** 開場：沒有本輪用戶訊息要排除 */
    opening?: boolean;
}): Promise<MeetingMultiPresetPayload> {
    const { preset, userText } = input;
    const g = await gatherMeeting(input, userText, { opening: input.opening });
    const host = input.host;
    const userName = g.you ? g.identityName : (input.userProfile?.name || '');
    const clock = storyClock(g.clock);
    const timeOn = isDateTimeOn(g.clock) && host.dateTimeAwarenessEnabled !== false;
    const apart = g.place?.mode === 'apart';
    const names = meetingNamesLabel(g.onStageNames);
    const lengthGlobals = presetLengthGlobals(preset.globalVars, host);
    const fixed = fixedLinesFor(g, userText, userName);
    const sar = ContextBuilder.buildSARModuleContext(host, input.userProfile, 'date');
    const languages = [...new Set(g.onStage.map(a => a.parts.language).filter(Boolean))];
    const scenarioBase = scenarioText(host, userName);
    const slots: Partial<Record<MeetingPresetSlot, string>> = {
        worldInfoBefore: g.worldbook.before,
        charDescription: perActor(g, a => a.sections.identity),
        charPersonality: perActor(g, a => a.sections.selfInsights),
        worldInfoAfter: join(perActor(g, a => a.sections.worldview), g.worldbook.after, g.worldbook.notesTop, g.worldbook.notesBottom),
        dialogueExamples: join(g.worldbook.beforeExamples, perActor(g, a => join(a.sections.dialogueExamples, a.sections.signatureLines)), g.worldbook.afterExamples),
        scenario: join(g.playFrame, scenarioBase, `這場見面在場的角色：${quote(g.onStageNames)}。${apart ? '大家各在各的地方，在線上見（視訊、通話、線上會議）。' : ''}`, apart && !timeOn ? g.hostTime : ''),
        personaDescription: join(g.userBlock, perActor(g, a => join(a.parts.links, a.parts.presence))),
        memory: perActor(g, a => join(a.sections.roomPlates, a.sections.memoryBank, a.sections.memoryPalace, a.parts.recent, a.parts.others, a.parts.offstage)),
        recap: input.recap || '',
        emotion: perActor(g, a => a.sections.emotionBuff),
        time: !timeOn ? ''
            // 各在各的地方：「大家在哪」那段（每個人那邊幾點）
            : apart ? g.hostTime
            : clock
            ? `當前時間（故事裡）：${formatStoryClock(clock, g.place ? g.clockTz : resolveCharTimeZone(host), resolveCharCalendar(host))}。${describeClockNote(clock)}`
            : g.hostTime,
        length: lengthGlobals.mapped ? '' : buildLengthLine(host),
        voice: host.dateVoiceEnabled ? meetingVoiceGuide(getVoicePromptOverride('dateVoice') ?? DATE_VOICE_GUIDE) : '',
        soren: join(
            perActor(g, a => join(a.sections.impression, a.sections.bond, a.sections.affinity, a.sections.relations, a.parts.pairs, a.parts.blocked)),
            g.knownPeopleNote,
            meetingMultiRules(userName, g.you),
            // 好幾個你、旁觀：你寫的段落怎麼讀（標了誰寫的、作者的指示）
            g.you && g.you.names.length !== 1 ? meetingPerceptionRule(userName, g.you) : '',
            g.castNote,
            sar, fixed, languages.join('\n\n'), timeOn ? TIME_JUMP_RULE : '', g.joinRule,
        ),
    };

    const apartTurn = apart && timeOn ? meetingApartTurnNote(g.localTimes || [], !!clock) : '';
    const turnTime = apartTurn ? `\n\n(${apartTurn})`
        : clock && timeOn ? `\n\n(${clockTurnNote(clock, g.place ? g.clockTz : resolveCharTimeZone(host), resolveCharCalendar(host))})` : '';
    const writer = g.you && !input.opening ? currentWriterMarker(g) : '';
    const withDepth = injectWorldbookDepthEntries(
        [...g.history, { role: 'user', content: `${writer ? `${writer}\n` : ''}${userText}${turnTime}${input.arrival ? `\n\n${input.arrival}` : ''}${g.presenceNote ? `\n\n${g.presenceNote}` : ''}` }],
        resolveWorldbookDepthEntries(g.worldbookBooks, g.scan, names, userName),
    );
    const presetHistory = withDepth
        .map(message => ({
            role: (message.role === 'assistant' ? 'assistant' : message.role === 'system' ? 'system' : 'user') as 'user' | 'assistant' | 'system',
            content: flattenContent(message.content),
        }))
        .filter(message => message.content.trim());
    const last = (role: string) => [...presetHistory].reverse().find(message => message.role === role)?.content;
    // 不帶記憶的戲：好感巨集與狀態欄不給（戲裡的不算數，現實的也不帶）
    const affinityEntries = isFictionMeeting(input.story) && !playCarriesMemory(input.story) ? [] : g.onStage.map(a => ({ name: a.view.name, values: affinityMacroValues(a.view) }));
    const affinity = meetingAffinityMacroValues(affinityEntries);
    const { messages: assembled, prefill } = assembleMeetingPreset({
        doc: preset,
        slots,
        history: presetHistory,
        globalVars: lengthGlobals.overrides,
        env: {
            charName: names,
            userName,
            charDescription: slots.charDescription,
            charPersonality: slots.charPersonality,
            scenario: slots.scenario,
            persona: slots.personaDescription,
            mesExamples: slots.dialogueExamples,
            lastMessage: presetHistory[presetHistory.length - 1]?.content,
            lastUserMessage: last('user'),
            lastCharMessage: last('assistant'),
            input: userText,
            model: input.model,
            timeZone: g.place ? g.clockTz : resolveCharTimeZone(host),
            ...(clock ? { now: new Date(clock.now) } : {}),
            ...(affinity ? { affinity } : {}),
        },
    });
    const messages = withAffinityStatusLine(assembled, meetingAffinityStatusLine(presetMentionsAffinity(preset), affinityEntries), prefill ?? null);
    return {
        messages,
        generation: preset.generation,
        ...(prefill ? { prefill: prefill as ApiMessage } : {}),
        gathered: g,
        ...(input.inspect ? { inspection: { slots, history: presetHistory } } : {}),
    };
}

/** 好幾個人的見面最後那句關係底線：在場的角色跟你、角色跟角色之間的友情／親情線（對應 bondFinalLock） */
export { sceneBondNote as meetingBondLock } from './bond/scene';
