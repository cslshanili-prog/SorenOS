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

import type { CharacterProfile, DateStory, Emoji, Message, UserProfile } from '../types';
import { ChatPrompts } from './chatPrompts';
import { ContextBuilder, ANTI_FILLER_BLOCK, type CoreContextSections } from './context';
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
import { formatDateUserInput, spokenPartOfDateInput } from './dateUserInput';
import { getVoicePromptOverride } from './ttsProvider';
import { resolveCharTimeZone } from './timezone';
import { resolveCharCalendar } from './worldCalendar';
import { formatWorldbookSection, injectWorldbookDepthEntries, resolveWorldbookDepthEntries, resolveWorldbookEntries, splitWorldbookSections, type WorldbookScanMessage } from './worldbook';
import { withGlobalWorldbooks } from './globalWorldbooks';
import { dedupeTheaterWorldbooks } from './storyTheater';
import { buildStoryKnownPeopleNote, storyActorLineView, storyActorPresence } from './storyActorView';
import { withLineFields } from './chatLine';
import { personaKeyForChar, personaNameForKey, resolveUserProfileForChar } from './userPersona';
import { formatPersonaLinksBlock } from './personaLinks';
import { meetingCast, meetingCastAuto, meetingOnStage, meetingReturnKnowledge } from './meetingCast';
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
    meetingActorIntro, meetingPovBlock, meetingProseIntro, meetingStrangerNote, meetingTranscriptMarkers, meetingVoiceGuide, type MeetingActorRef, type MeetingOpeningMode,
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
    /** 記憶召回：結果寫在 view 上（memoryPalaceInjection／roomPlatesInjection） */
    recall: (view: CharacterProfile, query: Message[], userName: string, clock: DateClock | null, inspect: boolean) => Promise<void>;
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
    recall: async (view, query, userName, clock, inspect) => {
        if (inspect) await prepareInspectRecall(view, userName);
        else await injectMemoryPalace(view, query, undefined, userName, { storyTime: memoryTimeOf(clock) });
    },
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
    deps?: Partial<MeetingMultiDeps>;
}

export interface MeetingActorContext {
    /** 照它看你的那條線的角色卡（召回寫在這上面） */
    view: CharacterProfile;
    /** 它那條線上的你 */
    profile: UserProfile;
    isHost: boolean;
    /** 它認識在場的你（這場那張卡） */
    knowsUser: boolean;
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
}

/** 這一位的「最近的私下往來」：照見面那把時鐘、照私聊的格式，寫成一段文字 */
function renderActorRecent(view: CharacterProfile, profile: UserProfile, msgs: Message[], emojis: Emoji[], vision: boolean, clock: DateClock | null, knowsUser: boolean, presentName: string): string {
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
        : `以下是「${view.name}」跟 TA 私下認識的「${who}」之間的事；「${who}」不在這場見面，在場的「${presentName}」不是 TA。`;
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

    // 名單：主角第一位；拿不到角色卡的人不寫
    const guestById = new Map(input.guests.filter(g => g.id !== hostId).map(g => [g.id, g]));
    const castIds = meetingCast(story).filter(id => id === hostId || guestById.has(id));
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
    const decorate = (m: Message): Message => {
        const marker = markers.get(m.id);
        return marker && typeof m.content === 'string' ? { ...m, content: `${marker}\n${m.content}` } : m;
    };
    // buildDateHistory 會把最後一則當成本輪要重發的那則排掉；開場沒有那則，補一個不會送出去的佔位
    const historyRows = opts.opening
        ? [...rows, { id: Number.MAX_SAFE_INTEGER, charId: hostId, role: 'user', type: 'text', content: '', timestamp: Date.now(), metadata: { source: 'date', dateStoryId: story.id } } as Message]
        : rows;
    const history = historyRows.length > (opts.opening ? 1 : 0)
        ? buildDateHistory(historyRows, host, userProfile, input.emojis, input.useVisionDescriptions === true, rawClock, decorate)
        : [];
    const scan: WorldbookScanMessage[] = [...history, ...(userText ? [{ role: 'user', content: userText }] : [])];

    // 角色卡：主角照原樣（已在主角的線上）；其他人照它認識的卡看在場的你
    const personaKey = story.personaKey || host.primaryPersonaKey || personaKeyForChar(profileBase, host);
    const presentKeys = personaKey ? [personaKey] : [];
    const presentName = userName || (personaKey ? personaNameForKey(profileBase, personaKey) : '') || '對方';
    const actorsRaw = stageIds.map(id => {
        if (id === hostId) return { view: { ...host }, profile: userProfile, isHost: true, knowsUser: true };
        const actor = withLineFields(profileBase, guestById.get(id)!);
        const seen = storyActorPresence(actor, presentKeys, []);
        const view = withMeetingEmotion({ ...storyActorLineView(actor, seen.focalKey) }, story);
        return { view, profile: resolveUserProfileForChar(profileBase, view), isHost: false, knowsUser: !!seen.focalKey };
    });
    const stageChars = actorsRaw.map(a => a.view);

    // 世界書：在場每位掛的（含全局）去重掃一次；各自的核心裡跳過
    const worldbookBooks = dedupeTheaterWorldbooks(stageChars);
    const allBookIds = new Set(stageChars.flatMap(c => withGlobalWorldbooks(c.mountedWorldbooks).map(book => book.id)));
    const resolved = splitWorldbookSections(resolveWorldbookEntries(worldbookBooks, scan, meetingNamesLabel(onStageNames), userName));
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
    const recents = await Promise.all(actorsRaw.map(async actor => {
        const loaded = await deps.loadRecent(actor.view, story).catch(() => [] as Message[]);
        const recent = limit === undefined ? loaded : limit === 0 ? [] : loaded.slice(-limit);
        await deps.recall(actor.view, rows.length ? rows : recent, actor.profile.name, rawClock, input.inspect === true).catch(() => {});
        return recent;
    }));

    const seenWorldviews: string[] = [];
    let userBlock = '';
    let hostTime = '';
    const onStage: MeetingActorContext[] = actorsRaw.map((actor, index) => {
        const { view, profile } = actor;
        const worldview = (view.worldview || '').trim();
        const skipWorldview = !!worldview && seenWorldviews.includes(worldview);
        if (worldview) seenWorldviews.push(worldview);
        const sections = ContextBuilder.buildCoreSections(view, profile, true, undefined, {
            skipUserProfile: !actor.isHost,
            skipWorldview,
            skipWorldbookIds: allBookIds,
            headerOverride: `### 【${view.name}】\n${meetingActorIntro(view.name, profile.name, actor.knowsUser ? presentName : undefined)}`,
        }, {
            // 時間只算主角那份（放在共用的地方）；其他人不重複
            skipTimeAwareness: actor.isHost ? (!timeOn || !!clock) : true,
            conversational: actor.isHost,
            emotionTime: emotionTimeOf(rawClock),
            memoryTime: memoryTimeOf(rawClock),
        });
        const links = actor.knowsUser ? formatPersonaLinksBlock(view, profile) : '';
        if (actor.isHost) {
            // 主角那份的「互動對象」當成共用的；主角的身份連結放回主角自己的檔案
            userBlock = links && sections.userProfile.endsWith(`\n${links}`) ? sections.userProfile.slice(0, -(links.length + 1)) : sections.userProfile;
            hostTime = sections.timeAwareness;
        }
        const recent = renderActorRecent(view, profile, recents[index], input.emojis, input.useVisionDescriptions === true, rawClock, actor.knowsUser, presentName);
        const presence = actor.knowsUser ? '' : meetingStrangerNote(view.name, presentName, profile.name);
        const pairLines = stageChars.filter(other => other.id !== view.id).flatMap(other => pairAffinityLines(view, other.id, other.name));
        const pairs = pairLines.length ? `### 【${view.name}】怎麼看在場的其他人\n${pairLines.map(line => (line.startsWith('-') ? line : `- ${line}`)).join('\n')}` : '';
        const blocked = buildBlockedMeetingNote(view, profile.name).trim();
        const language = buildDateLanguageRule(view.chatLanguage, view.dateTranslation).split('{{char}}').join(view.name).trim();
        const core = [
            sections.header, sections.identity, sections.selfInsights, sections.worldview,
            sections.dialogueExamples, sections.signatureLines,
            sections.impression, sections.bond, sections.affinity, sections.relations,
            sections.roomPlates, sections.memoryBank, sections.memoryPalace, sections.emotionBuff,
        ].join('');
        const block = [core.trim(), links.trim(), recent, presence, pairs, blocked].filter(Boolean).join('\n\n');
        return { view, profile, isHost: actor.isHost, knowsUser: actor.knowsUser, sections, block, parts: { recent, presence, pairs, blocked, links, language } };
    });

    const castNote = buildMeetingCastNote({
        cast: castRefs, onStage: stageIds, hostId, rows: textRows,
        knowledge: meetingReturnKnowledge(story), teachTags: meetingCastAuto(story),
    });
    const knownPeopleNote = buildStoryKnownPeopleNote(stageChars, profileBase);
    const joinPool = input.joinSuggest === false || !input.characters ? [] : meetingJoinPool(
        stageIds.map(id => input.characters!.find(c => c.id === id) || stageChars.find(c => c.id === id)).filter((c): c is CharacterProfile => !!c),
        input.characters,
        castIds,
    );
    return {
        hostId, castRefs, onStage, onStageNames, rows, history, scan, worldbookBooks, worldbook, userBlock, hostTime,
        castNote, knownPeopleNote, joinPool, joinRule: buildMeetingJoinRule(joinPool), clock: rawClock, timeOn,
    };
}

// ── 內建規則 ──

const meetingTimeLine = (host: CharacterProfile, rawClock: DateClock | null): string => {
    if (!isDateTimeAwarenessOn(host, rawClock)) return '';
    const clock = storyClock(rawClock);
    return clock
        ? `1. **Time**: 當前時間 ${getRealTimeStr(host, clock.now)}。${describeClockNote(clock)}\n   ${TIME_JUMP_RULE}\n`
        : `1. **Time**: 當前時間 ${getRealTimeStr(host)}。\n   ${TIME_JUMP_RULE}\n`;
};

const MEETING_SCENE_LINES = `- **Location**: 大家現在**面對面**，在同一個地方。
- **Context**: 參考這場的經過。如果剛剛才看到開場白（Opening），請自然接話。`;

/** 好幾個人同場的散文塊（對應 datePrompts 的 buildMeetingProseBlock）：文風、人稱、大綱、前情、字數照主角 */
function buildMultiProseBlock(host: CharacterProfile, g: MeetingGathered, userName: string, recap: string): string {
    const styleConfig = host.dateStyleConfig;
    const preset = getStylePreset(styleConfig);
    const languages = [...new Set(g.onStage.map(a => a.parts.language).filter(Boolean))];
    const language = languages.length ? `\n${languages.join('\n\n')}\n` : '';
    const voice = host.dateVoiceEnabled ? `\n${meetingVoiceGuide(getVoicePromptOverride('dateVoice') ?? DATE_VOICE_GUIDE)}\n` : '';
    const dig = isDigDeeperOn(styleConfig) ? `${DIG_DEEPER_BLOCK}\n` : '';
    return `${meetingProseIntro(g.onStageNames, userName)}

${DATE_FORMAT_RULES}

${meetingMultiRules(userName)}
${language}${voice}
${preset.block}

${dig}${meetingPovBlock(styleConfig, g.onStageNames, userName)}${buildExtraStyleBlock(styleConfig)}${meetingPerceptionRule(userName)}
${buildScenarioBlock(host, userName)}${recap}${buildLengthLine(host)}### 場景上下文
${meetingTimeLine(host, g.clock)}${MEETING_SCENE_LINES}
${isObserveOn(host) ? buildMeetingObserveBlock(host, g.onStageNames) : ''}`;
}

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
    const userName = input.userProfile?.name || '';
    const shared = [
        g.worldbook.before,
        `[System: Roleplay Configuration · 好幾個人的見面]\n\n`,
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

    const note = buildMeetingTurnNote(input.variant, !!host.dateVoiceEnabled, isDigDeeperOn(host.dateStyleConfig) ? pickFocusHint() : '', g.onStageNames, buildDateTurnTimeLine(host, g.clock));
    const fixed = fixedLinesFor(g, input.userText, userName);
    const turn = `${formatDateUserInput(input.userText)}\n\n${note}${fixed ? `\n${fixed}` : ''}${input.arrival ? `\n${input.arrival}` : ''}`;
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
    const userName = input.userProfile?.name || '對方';
    const invite = input.openingMode === 'invite';
    const clock = storyClock(g.clock);
    const timeStr = getRealTimeStr(host, clock?.now);
    const preset = getStylePreset(host.dateStyleConfig);
    const extra = buildExtraStyleBlock(host.dateStyleConfig);
    const shared = [g.worldbook.before, `[System: Roleplay Configuration · 好幾個人的見面]\n\n`, g.hostTime, g.worldbook.after, g.worldbook.beforeExamples, g.worldbook.afterExamples, g.userBlock].join('');
    const actors = g.onStage.map(a => a.block).join('\n\n---\n\n');
    const tail = [g.knownPeopleNote, g.worldbook.notesTop.trim(), g.worldbook.notesBottom.trim()].filter(Boolean).join('\n\n');
    const recentText = g.history.length ? flattenHistoryToText(g.history) : '';
    const scenario = buildScenarioBlock(host, userName);
    const meetup = meetingMeetupLine(input.meetup, host.name, g.onStageNames, userName, invite);
    const blockedNotes = g.onStage.map(a => a.parts.blocked).filter(Boolean).join('\n');
    const instructions = `
### 場景：感知 (Sense Presence)
${g.timeOn ? `當前時間: ${timeStr}${clock ? `（${describeClockNote(clock) || '故事裡的時間'}）` : ''}\n` : ''}
### 任務
${meetingOpeningTask(input.openingMode, g.onStageNames, userName)}
請用**第三人稱**描寫一段話，在場的角色有${quote(g.onStageNames)}，每個人照自己的檔案，有自己的樣子和心思；台詞要看得出是誰說的。${meetup ? `\n${meetup}` : ''}${scenario ? `\n${scenario}` : ''}

### 邏輯檢查
1. **上下文連貫性**: 每位角色只知道自己檔案裡的事（自己的記憶、自己跟${userName}的私下往來）；參考各自最近的私下往來決定此刻的狀態和情緒。
2. **狀態一致性**: 不要寫成同一個人換名字，也不要大家一起圍著${userName}附和。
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
    const userName = input.userProfile?.name || '';
    const clock = storyClock(g.clock);
    const timeOn = isDateTimeOn(g.clock) && host.dateTimeAwarenessEnabled !== false;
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
        scenario: join(scenarioBase, `這場見面在場的角色：${quote(g.onStageNames)}。`),
        personaDescription: join(g.userBlock, perActor(g, a => join(a.parts.links, a.parts.presence))),
        memory: perActor(g, a => join(a.sections.roomPlates, a.sections.memoryBank, a.sections.memoryPalace, a.parts.recent)),
        recap: input.recap || '',
        emotion: perActor(g, a => a.sections.emotionBuff),
        time: !timeOn ? ''
            : clock
            ? `當前時間（故事裡）：${formatStoryClock(clock, resolveCharTimeZone(host), resolveCharCalendar(host))}。${describeClockNote(clock)}`
            : g.hostTime,
        length: lengthGlobals.mapped ? '' : buildLengthLine(host),
        voice: host.dateVoiceEnabled ? meetingVoiceGuide(getVoicePromptOverride('dateVoice') ?? DATE_VOICE_GUIDE) : '',
        soren: join(
            perActor(g, a => join(a.sections.impression, a.sections.bond, a.sections.affinity, a.sections.relations, a.parts.pairs, a.parts.blocked)),
            g.knownPeopleNote,
            meetingMultiRules(userName),
            g.castNote,
            sar, fixed, languages.join('\n\n'), timeOn ? TIME_JUMP_RULE : '', g.joinRule,
        ),
    };

    const turnTime = clock && timeOn ? `\n\n(${clockTurnNote(clock, resolveCharTimeZone(host), resolveCharCalendar(host))})` : '';
    const withDepth = injectWorldbookDepthEntries(
        [...g.history, { role: 'user', content: `${userText}${turnTime}${input.arrival ? `\n\n${input.arrival}` : ''}` }],
        resolveWorldbookDepthEntries(g.worldbookBooks, g.scan, names, userName),
    );
    const presetHistory = withDepth
        .map(message => ({
            role: (message.role === 'assistant' ? 'assistant' : message.role === 'system' ? 'system' : 'user') as 'user' | 'assistant' | 'system',
            content: flattenContent(message.content),
        }))
        .filter(message => message.content.trim());
    const last = (role: string) => [...presetHistory].reverse().find(message => message.role === role)?.content;
    const affinityEntries = g.onStage.map(a => ({ name: a.view.name, values: affinityMacroValues(a.view) }));
    const affinity = meetingAffinityMacroValues(affinityEntries);
    const { messages: assembled } = assembleMeetingPreset({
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
            timeZone: resolveCharTimeZone(host),
            ...(clock ? { now: new Date(clock.now) } : {}),
            ...(affinity ? { affinity } : {}),
        },
    });
    const messages = withAffinityStatusLine(assembled, meetingAffinityStatusLine(presetMentionsAffinity(preset), affinityEntries));
    return {
        messages,
        generation: preset.generation,
        gathered: g,
        ...(input.inspect ? { inspection: { slots, history: presetHistory } } : {}),
    };
}

/** 好幾個人的見面最後那句關係底線：在場的角色跟你、角色跟角色之間的友情／親情線（對應 bondFinalLock） */
export { sceneBondNote as meetingBondLock } from './bond/scene';
