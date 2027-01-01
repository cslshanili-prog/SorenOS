/**
 * 角色頁「上下文」統計：拿真的組提示詞那條路只看不送跑一次（plans/context-insight.md）。
 * 私聊走 buildChatRequestPayload（inspect），日程走 buildSchedulePrompt（inspect），見面走 DatePrompts／見面預設，
 * 電話走 utils/callRequest.ts，群聊走 utils/groupChat/requestBuild.ts（都 inspect）；都不叫模型、
 * 不做記憶宮殿召回、不連網抓天氣新聞。分類與計算在 utils/contextInsight.ts。
 */
import { buildJoinRule, joinProposalPool } from './companionToStory';
import { prepareMeetingHistory } from './meetingHistoryView';
import type { APIConfig as ApiConfig, ApiPreset, CharacterProfile, GroupProfile, Message, UserProfile } from '../types';
import { DB } from './db';
import { buildChatRequestPayload } from './chatRequestPayload';
import { loadCharacterContextRange, type ContextRangeSnapshot } from './chatContextRange';
import { buildSchedulePrompt, personTodayKey } from './scheduleGenerator';
import { charSchedulePerson } from './schedulePerson';
import { globalWorldbookEntries, withGlobalWorldbooks } from './globalWorldbooks';
import { inspectWorldbookRows, summarizeChatInsight, summarizeSceneInsight, summarizeScheduleInsight, contentChars, type ContextInsight, type HistoryInsight, type LoggedCall, type RawPart } from './contextInsight';
import { DatePrompts } from './datePrompts';
import { buildMeetingPresetPayload } from './meetingPresetSession';
import { hasMeetingPresence, isFictionMeeting, meetingGuests, meetingThreadOf } from './meetingCast';
import { meetingGroupPrompt, meetingLinePersonaKey, resolveMeetingPresence } from './meetingPresence';
import { buildMultiMeetingPresetPayload, buildMultiSessionPayload, type MeetingGathered, type MeetingMultiBase } from './meetingMultiPayload';
import { loadActiveDateStory, withStoryScenario } from './dateStory';
import { withStoryEmotion } from './dateEmotion';
import { buildDateRecap } from './dateSummary';
import { makeDateClock } from './dateStoryTime';
import { BUILTIN_PRESET, sceneDefault } from './presetBinding';
import { dateChatApiFor } from './dateStoryApi';
import { buildCallRequest } from './callRequest';
import { callLanguagePlan } from './chatLanguage';
import { activeGroupMembers, buildGroupDirectorRequest, buildGroupHistory, buildGroupTurnRequest, type GroupMemberBlock, type GroupPromptEnv } from './groupChat/requestBuild';
import { memberVisibleGroupMessages, presentPersonaKeys } from './groupChat/presence';
import { DEFAULT_MEMBER_TIMELINE_CAP } from './groupChat/timeline';
import { privateGroupContextWindow } from './groupChat/topicBoxes';
import { personaKeyForGroup, profileForPersonaKey } from './userPersona';
import type { CoreContextSections } from './context';
import { EMPTY_OTHER_CHATS, loadOtherChats, otherChatsText } from './otherChatsContext';

/** 副本：組提示詞會把召回結果寫在角色身上，不能動到畫面上那份 */
const copyOf = (char: CharacterProfile): CharacterProfile => ({ ...char });

const historyMeta = (range: ContextRangeSnapshot): Omit<HistoryInsight, 'chars' | 'sources'> => ({
    count: range.messages.length,
    firstId: range.messages[0]?.id,
    lastId: range.messages[range.messages.length - 1]?.id,
    mode: range.mode,
    hwm: range.hwm,
    userStartMessageId: range.userStartMessageId,
});

const globalIds = () => new Set(globalWorldbookEntries().map(b => b.id));

/** 私聊：跟 useChatAI 送出去那份同一條路（這條線、這個角色現在的設定） */
export async function inspectChatContext(char: CharacterProfile, userProfile: UserProfile, deps: { groups: GroupProfile[]; apiConfig: ApiConfig }): Promise<ContextInsight> {
    const c = copyOf(char);
    const range = await loadCharacterContextRange(c);
    const [emojis, categories] = await Promise.all([DB.getEmojis().catch(() => []), DB.getEmojiCategories().catch(() => [])]);
    const payload = await buildChatRequestPayload({
        char: c, userProfile, groups: deps.groups, emojis, categories,
        historyMsgs: range.messages,
        contextLimit: Math.max(1, range.messages.length),
        contextHighWaterMark: range.hwm,
        chatLanguage: c.chatLanguage,
        htmlMode: { enabled: !!(c as any).htmlModeEnabled, customPrompt: (c as any).htmlModeCustomPrompt },
        thinkingChain: { enabled: !!(c as any).showThinkingChain, customPrompt: (c as any).thinkingChainCustomPrompt, prefill: !!c.thinkingChainPrefill },
        visionApiConfig: deps.apiConfig.visionApi,
        imageGenConfig: deps.apiConfig.imageGenConfig,
        libraryPhotos: true,
        recallEntryPoint: 'chat_app',
        inspect: true,
    });
    const ins = payload.inspection;
    const books = withGlobalWorldbooks(c.mountedWorldbooks);
    // 角色設定裡的世界書照最近的聊天掃關鍵詞（跟 buildSystemPromptParts 一樣），深度條目照送出去的那串掃
    const worldbook = inspectWorldbookRows(books, range.messages, c.name, userProfile.name, globalIds());
    if (!ins) {
        // 開發開關把組提示詞整個跳過了：只剩聊天記錄
        return summarizeChatInsight({
            fullMessages: payload.fullMessages, core: {} as any, segments: {} as any, modesBlock: '', liveExtras: '', bondLock: '',
            historyMessages: payload.cleanedApiMessages, worldbook, history: historyMeta(range), rawHistory: range.messages,
        });
    }
    return summarizeChatInsight({
        fullMessages: payload.fullMessages,
        core: ins.parts.coreSections,
        segments: ins.parts.segments,
        modesBlock: ins.modesBlock,
        liveExtras: ins.liveExtras,
        bondLock: ins.bondLock,
        thinkingLock: ins.thinkingLock,
        replyTurn: ins.replyTurn,
        historyMessages: payload.cleanedApiMessages,
        worldbook,
        history: historyMeta(range),
        rawHistory: range.messages,
        presetActive: payload.flags.chatPresetActive,
    });
}

/** 生成當日日程：跟 generateScheduleFor 同一條路（角色那邊的今天） */
export async function inspectScheduleContext(char: CharacterProfile, userProfile: UserProfile): Promise<ContextInsight> {
    const c = copyOf(char);
    const person = charSchedulePerson(c);
    const range = await loadCharacterContextRange(c);
    const build = await buildSchedulePrompt(person, userProfile, { dateKey: personTodayKey(person) }, { inspect: true });
    const ctx = build.charContext!;
    const worldbook = inspectWorldbookRows(withGlobalWorldbooks(c.mountedWorldbooks), ctx.historyMessages, c.name, userProfile.name, globalIds());
    return summarizeScheduleInsight({
        prompt: build.prompt,
        core: ctx.sections,
        chatHistoryBlock: ctx.chatHistoryBlock,
        extra: build.extra,
        worldbook,
        history: historyMeta(range),
        rawHistory: ctx.historyMessages,
    });
}

/** 見面這個角色用哪份預設：跟 DateApp 的 loadPresetFor 同一套（自己選的 > 見面場景預設 > 內建；選的被刪了往下退） */
async function loadDatePreset(char: CharacterProfile, userProfile: UserProfile) {
    const tryLoad = async (id: string | undefined) => (id ? (await DB.getMeetingPreset(id).catch(() => undefined)) || null : null);
    const own = char.dateMeetingPresetId;
    if (own === BUILTIN_PRESET) return null;
    const fromOwn = await tryLoad(own);
    if (fromOwn) return fromOwn;
    const def = sceneDefault(userProfile, 'date');
    return def && def !== BUILTIN_PRESET ? tryLoad(def) : null;
}

/** 見面：跟 DateApp 送出去那份同一條路（這場進行中的故事、它的劇情大綱、前情提要、故事時鐘；你這句當成空的） */
export async function inspectDateContext(char: CharacterProfile, userProfile: UserProfile, deps: { apiConfig: ApiConfig; characters?: CharacterProfile[]; profileBase?: UserProfile; apiPresets?: ApiPreset[] }): Promise<ContextInsight> {
    const c = copyOf(char);
    const loaded = await loadCharacterContextRange(c);
    const story = await loadActiveDateStory(c).catch(() => null);
    // 演的那場（plans/meeting-merge.md 7.3）：這場的訊息在演戲線程，補進來；原創人物從面具表讀
    const fiction = isFictionMeeting(story);
    const playRows = fiction && story ? await DB.getRecentMessagesByCharIdAndSource(meetingThreadOf(story), 'date', 2000).catch(() => [] as Message[]) : [];
    const masks = fiction ? await DB.getStoryTheaterMasks().catch(() => []) : [];
    const withPlay = playRows.length ? [...loaded.messages, ...playRows.sort((a, b) => a.timestamp - b.timestamp || a.id - b.id)] : loaded.messages;
    // 見面送出去前會把以前完結、整理過的那幾場收起來（utils/meetingHistoryView.ts），統計也看收過的
    const range = { ...loaded, messages: await prepareMeetingHistory(withPlay, c, userProfile.name, { regex: false, skipStoryId: story?.id }) };
    const storyChar = copyOf(withStoryEmotion(withStoryScenario(c, story), story));
    // 這一場用的模型（utils/dateStoryApi.ts，沒選＝對話模型）：預設的 {{model}} 照它填
    const dateModel = dateChatApiFor(c, story, deps.apiConfig, deps.apiPresets || []).api.model;
    const recap = buildDateRecap(story);
    const clock = makeDateClock(c, story);
    const emojis = await DB.getEmojis().catch(() => []);
    const preset = await loadDatePreset(c, userProfile);
    const books = withGlobalWorldbooks(c.mountedWorldbooks);
    const meta = historyMeta(range);
    // 好幾個人的那場、設過在場的你、旁觀（plans/meeting-merge.md 第 4 節、7.1）：照多人版組（components/date/meetingTurnRun.ts 同一套）
    const profileBase = deps.profileBase || userProfile;
    const lineKey = story ? meetingLinePersonaKey(story, c, profileBase) : undefined;
    const present = story && hasMeetingPresence(story) ? resolveMeetingPresence(story, lineKey, profileBase, deps.characters || [], masks) : undefined;
    if (story && meetingGroupPrompt(story, present, lineKey)) {
        const characters = deps.characters || [];
        const base: MeetingMultiBase = {
            story, host: storyChar,
            guests: meetingGuests(story).map(id => characters.find(x => x.id === id)).filter((x): x is CharacterProfile => !!x),
            characters, userProfile, profileBase, allMsgs: range.messages, emojis, present, masks,
            useVisionDescriptions: deps.apiConfig.visionApi?.enabled === true, recap, clock, inspect: true,
            joinSuggest: c.dateJoinSuggest !== false,
        };
        const others = (g: MeetingGathered): RawPart[] => [
            ...g.onStage.filter(a => !a.isHost)
                .map(a => ({ group: 'members' as const, key: `date.member.${a.view.id}`, label: a.view.name, text: '', chars: a.block.length })),
            // 主角在別處聊過的（近期群聊＋角色私聊）；其他人的算在各自的檔案裡
            ...g.onStage.filter(a => a.isHost && a.parts.others)
                .map(a => ({ group: 'memory' as const, key: 'date.otherChats', label: '親歷的近期群聊、私下跟別人聊的（角色私聊）、別張身份卡那邊最近聊的', text: a.parts.others })),
        ];
        if (preset) {
            const payload = await buildMultiMeetingPresetPayload({ ...base, preset: preset.doc, userText: '', model: dateModel });
            const g = payload.gathered;
            return summarizeSceneInsight({
                scene: 'date', fullMessages: payload.messages, core: g.onStage[0].sections,
                parts: [
                    ...others(g),
                    { group: 'rules', key: 'date.cast', label: '這場見面有誰', text: g.castNote },
                    { group: 'memory', key: 'date.recap', label: '這場故事的前情提要', text: payload.inspection?.slots.recap || '' },
                ],
                historyMessages: payload.inspection?.history,
                worldbook: inspectWorldbookRows(g.worldbookBooks, g.scan, g.onStageNames.join('、'), userProfile.name, globalIds()),
                history: meta, rawHistory: range.messages, presetActive: true,
            });
        }
        const payload = await buildMultiSessionPayload({ ...base, userText: '', variant: 'send' });
        const ins = payload.inspection!;
        const g = ins.gathered;
        return summarizeSceneInsight({
            scene: 'date', fullMessages: payload.messages, core: g.onStage[0].sections,
            parts: [
                ...others(g),
                { group: 'task', key: 'date.prose', label: '見面的寫法（好幾個人同場、文風、視角、格式、場景規則）', text: '', chars: ins.prose.length },
                { group: 'rules', key: 'date.cast', label: '這場見面有誰', text: g.castNote },
                { group: 'life', key: 'date.sar', label: '彼方', text: ins.sar },
                { group: 'task', key: 'date.turn', label: '這一輪的註記與固定台詞', text: '', chars: ins.turn.length },
            ],
            historyChars: payload.messages.slice(1).reduce((n, m) => n + contentChars(m.content), 0) - ins.turn.length,
            worldbook: inspectWorldbookRows(g.worldbookBooks, g.scan, g.onStageNames.join('、'), userProfile.name, globalIds()),
            history: meta, rawHistory: range.messages,
        });
    }
    // 跟 DateApp 的 joinPlanFor 同一套：AI 能提議誰加進來（plans/companion-to-story.md）
    const joinRule = c.dateJoinSuggest === false ? '' : buildJoinRule(joinProposalPool(c, deps.characters || []));
    // 在別處聊過的（近期群聊＋角色私聊）：跟 meetingTurnRun 一對一那份同一條路
    const others = await loadOtherChats(storyChar, userProfile, { scene: 'date' }).catch(() => EMPTY_OTHER_CHATS);
    const otherChats = otherChatsText(others);
    const otherParts: RawPart[] = [
        { group: 'memory', key: 'date.groupContext', label: '你親歷的近期群聊', text: others.group.trim() },
        { group: 'memory', key: 'date.pairContext', label: '你私下跟別人聊的（角色私聊）', text: others.pair.trim() },
        { group: 'memory', key: 'date.crossLine', label: '你最近跟別張身份卡聊的（還沒整理進記憶）', text: (others.lines || '').trim() },
    ];
    if (preset) {
        const payload = await buildMeetingPresetPayload({
            preset: preset.doc, char: storyChar, userProfile, allMsgs: range.messages, emojis, userText: '',
            useVisionDescriptions: deps.apiConfig.visionApi?.enabled === true,
            model: dateModel, recap, clock, inspect: true, otherChats, joinRule,
        });
        const ins = payload.inspection!;
        const parts: RawPart[] = [
            ...otherParts,
            { group: 'task', key: 'date.scenario', label: '這場故事的劇情大綱', text: ins.slots.scenario || '' },
            { group: 'memory', key: 'date.recap', label: '這場故事的前情提要', text: ins.slots.recap || '' },
            { group: 'live', key: 'date.time', label: '故事裡的時間', text: ins.slots.time && ins.slots.time !== ins.core.timeAwareness ? ins.slots.time : '' },
            { group: 'rules', key: 'date.length', label: '回覆長度', text: ins.slots.length || '' },
            { group: 'rules', key: 'date.voice', label: '語音', text: ins.slots.voice || '' },
        ];
        return summarizeSceneInsight({
            scene: 'date', fullMessages: payload.messages, core: ins.core, parts,
            historyMessages: ins.history,
            worldbook: inspectWorldbookRows(books, ins.scan, c.name, userProfile.name, globalIds()),
            history: meta, rawHistory: range.messages, presetActive: true,
        });
    }
    const payload = await DatePrompts.buildSessionPayload({
        char: storyChar, userProfile, allMsgs: range.messages, emojis, userText: '', variant: 'send',
        useVisionDescriptions: deps.apiConfig.visionApi?.enabled === true, recap, clock, inspect: true, otherChats, joinRule,
    });
    const ins = payload.inspection!;
    const proseRest = Math.max(0, ins.prose.length - ins.scenario.length - ins.recap.length);
    const parts: RawPart[] = [
        ...otherParts,
        { group: 'task', key: 'date.prose', label: '見面的寫法（文風、視角、格式、場景規則）', text: '', chars: proseRest },
        { group: 'task', key: 'date.scenario', label: '這場故事的劇情大綱', text: '', chars: ins.prose.includes(ins.scenario) ? ins.scenario.length : 0 },
        { group: 'memory', key: 'date.recap', label: '這場故事的前情提要', text: '', chars: ins.prose.includes(ins.recap) ? ins.recap.length : 0 },
        { group: 'life', key: 'date.sar', label: '彼方', text: ins.sar },
        { group: 'task', key: 'date.turn', label: '這一輪的註記與固定台詞', text: '', chars: ins.turn.length },
    ];
    return summarizeSceneInsight({
        scene: 'date', fullMessages: payload.messages, core: ins.core, parts,
        // 本輪那則另外算在「這一輪的註記」，聊天記錄只算歷史（加上插進去的深度條目）
        historyChars: payload.messages.slice(1).reduce((n, m) => n + contentChars(m.content), 0) - ins.turn.length,
        worldbook: inspectWorldbookRows(books, ins.scan, c.name, userProfile.name, globalIds()),
        history: meta, rawHistory: range.messages,
    });
}

/** 電話：跟 CallApp 送出去那份同一條路（語音通話、通話語種跟著聊天語言、你這句當成空的） */
export async function inspectCallContext(char: CharacterProfile, userProfile: UserProfile, opts: { callMode?: 'voice' | 'video' } = {}): Promise<ContextInsight> {
    const c = copyOf(char);
    const range = await loadCharacterContextRange(c);
    const callMode = opts.callMode || 'voice';
    const req = await buildCallRequest({
        char: c, userProfile, input: '', callMode, languagePlan: callLanguagePlan(c.chatLanguage), inspect: true,
    });
    const ins = req.inspection!;
    const fullMessages = req.compose(req.requestMessages, req.systemPrompt);
    const seg = ins.segments;
    const parts: RawPart[] = [
        { group: 'task', key: 'call.scene', label: '電話的場景（你在做什麼）', text: seg.scene },
        { group: 'rules', key: 'call.talk', label: '說話方式', text: seg.talk },
        { group: 'rules', key: 'call.voiceActing', label: '語音演出標記', text: seg.voiceActing },
        { group: 'rules', key: 'call.format', label: '歷史來源標記與底線', text: seg.format },
        { group: 'rules', key: 'call.voiceLang', label: '說話語言', text: seg.voiceLang },
        { group: 'live', key: 'call.time', label: '當前時間、今日特殊', text: seg.time },
        { group: 'rules', key: 'call.thinking', label: '思考鏈', text: ins.thinkingPrompt },
        { group: 'rules', key: 'call.thinkingLock', label: '預設的思考格式（寫在標籤裡）', text: ins.thinkingLock },
        { group: 'task', key: 'call.fixed', label: '這一輪的固定台詞', text: ins.fixedLineNote },
        { group: 'you', key: 'call.bondLock', label: '羈絆的關係底線', text: ins.bondLock },
        { group: 'memory', key: 'call.groupContext', label: '你親歷的近期群聊', text: ins.others.group.trim() },
        { group: 'memory', key: 'call.pairContext', label: '你私下跟別人聊的（角色私聊）', text: ins.others.pair.trim() },
        { group: 'memory', key: 'call.crossLine', label: '你最近跟別張身份卡聊的（還沒整理進記憶）', text: (ins.others.lines || '').trim() },
    ];
    const worldbook = inspectWorldbookRows(withGlobalWorldbooks(c.mountedWorldbooks), ins.history, c.name, userProfile.name, globalIds());
    return summarizeSceneInsight({
        scene: 'call', fullMessages, core: ins.core, parts,
        historyMessages: req.requestMessages,
        worldbook, history: historyMeta(range), rawHistory: range.messages, presetActive: ins.presetActive,
    });
}

/** 群聊設定裡的「AI 上下文條數」（存在 localStorage，跟 GroupChat 讀的同一格） */
export const groupContextLimit = (): number => {
    try {
        const v = parseInt(localStorage.getItem('groupchat_context_limit') || '30', 10);
        return Number.isFinite(v) && v > 0 ? v : 30;
    } catch { return 30; }
};

/** 角色塊實際放進檔案塊的字數（觸發台詞不在角色塊裡，另外接在本輪） */
const coreChars = (core: CoreContextSections) => (Object.keys(core) as Array<keyof CoreContextSections>)
    .filter(k => k !== 'triggeredLines')
    .reduce((n, k) => n + (core[k] || '').length, 0);

/** 一位成員檔案塊裡，角色塊以外的幾段 */
const memberBlockParts = (block: GroupMemberBlock, own: boolean): RawPart[] => {
    const rest = Math.max(0, block.text.length - coreChars(block.core) - block.timeline.length - block.languageBlock.length - block.extraLines.length - block.pairContext.length);
    return own ? [
        { group: 'history', key: 'group.timeline', label: '它的近期互動時間線（私聊＋這個群）', text: '', chars: block.timeline.length },
        { group: 'memory', key: 'group.pairContext', label: '它私下跟別人聊的（角色私聊）', text: '', chars: block.pairContext.length },
        { group: 'rules', key: 'group.language', label: '說話語言', text: '', chars: block.languageBlock.length },
        { group: 'you', key: 'group.extraLines', label: '也認識在場的其他身份卡', text: '', chars: block.extraLines.length },
        { group: 'you', key: 'group.private', label: '私聊狀態與認清你（空窗期、提醒、檔案框）', text: '', chars: rest },
    ] : [];
};

/**
 * 群聊：跟 GroupChat 送出去那份同一條路（這個群現在在場的身份、群的模式與預設、群聊的上下文條數）。
 * 導演模式整輪一則，全部成員的檔案都在裡面（它自己那份拆開、其他人各一行）；各自發言看它自己那一拍。
 * 識圖不現跑，已經有描述的照用。
 */
export async function inspectGroupContext(char: CharacterProfile, group: GroupProfile, deps: {
    profileBase: UserProfile;
    characters: CharacterProfile[];
    personaLinesEnabled: boolean;
    apiConfig: ApiConfig;
    virtualTime?: { hours: number; minutes: number };
}): Promise<ContextInsight> {
    const { profileBase, characters } = deps;
    const presentKeys = presentPersonaKeys(profileBase, group, characters, deps.personaLinesEnabled);
    const lurking = presentKeys.length === 0;
    const groupPersonaKey = presentKeys[0] ?? personaKeyForGroup(profileBase, group, characters);
    const contextLimit = groupContextLimit();
    const promptCap = Math.max(contextLimit, group.memberTimelineCap ?? DEFAULT_MEMBER_TIMELINE_CAP, privateGroupContextWindow(group));
    const [{ messages: fresh, totalCount }, emojis, categories] = await Promise.all([
        DB.getRecentGroupMessagesWithCount(group.id, promptCap),
        DB.getEmojis().catch(() => []),
        DB.getEmojiCategories().catch(() => []),
    ]);
    const now = new Date();
    const env: GroupPromptEnv = {
        group, characters, profileBase,
        groupUserProfile: profileForPersonaKey(profileBase, groupPersonaKey),
        groupPersonaKey, presentKeys,
        personaLinesEnabled: deps.personaLinesEnabled,
        virtualTime: deps.virtualTime || { hours: now.getHours(), minutes: now.getMinutes() },
        totalMsgCount: totalCount,
        emojis: emojis as any, categories: categories as any,
        inspect: true,
    };
    const currentMsgs = memberVisibleGroupMessages(fresh, lurking);
    const live = currentMsgs.filter(m => m.id > (group.archivedThroughMessageId || 0));
    const window = live.slice(-contextLimit);
    const history = buildGroupHistory(env, window, deps.apiConfig.visionApi?.enabled === true);
    const roundRobin = group.replyMode === 'roundRobin';
    const isActive = activeGroupMembers(env).some(m => m.id === char.id);
    const historyInfo = {
        count: window.length, firstId: window[0]?.id, lastId: window[window.length - 1]?.id,
        mode: 'manual' as const, hwm: 0,
        note: `群裡最近 ${window.length} 則（群聊設定的「AI 上下文條數」${contextLimit}${group.archivedThroughMessageId ? '，整理進話題盒的不算' : ''}）`,
    };
    const sources = [{ label: '群聊', count: window.length, chars: history.text.length }];
    const common = (parts: { header: string; topic: string; sharedSceneText: string; knownPeopleNote: string; bondNote: string; instruction: string; htmlPromptExt: string }): RawPart[] => [
        { group: 'character', key: 'group.shared', label: '共享場景（你的身份卡、大家共用的世界書與世界觀）', text: '', chars: parts.sharedSceneText.length },
        { group: 'memory', key: 'group.topic', label: '群話題盒', text: '', chars: parts.topic.length },
        { group: 'task', key: 'group.header', label: '群聊模擬器設定（群名、時間、公告、群主、禁言）', text: '', chars: Math.max(0, parts.header.length - parts.sharedSceneText.length - parts.topic.length) },
        { group: 'you', key: 'group.known', label: '誰認識誰', text: '', chars: parts.knownPeopleNote.length },
        { group: 'you', key: 'group.bond', label: '羈絆的關係底線', text: '', chars: parts.bondNote.length },
        { group: 'task', key: 'group.instruction', label: roundRobin ? '只寫自己台詞的指令與格式' : '導演指令與輸出格式', text: '', chars: Math.max(0, parts.instruction.length - history.text.length) },
        { group: 'rules', key: 'group.html', label: 'HTML 模式', text: '', chars: parts.htmlPromptExt.length },
    ];
    const worldbook = inspectWorldbookRows(withGlobalWorldbooks(char.mountedWorldbooks), live, char.name, env.groupUserProfile.name, globalIds());

    if (roundRobin && isActive) {
        const { messages, parts } = await buildGroupTurnRequest(env, { member: { ...char }, currentMsgs, history });
        return summarizeSceneInsight({
            scene: 'group', fullMessages: messages, core: parts.memberBlock.core,
            parts: [...common(parts), ...memberBlockParts(parts.memberBlock, true)],
            historyChars: history.text.length, depth: false,
            worldbook, history: historyInfo, rawHistory: window, sources, presetActive: parts.presetActive,
        });
    }
    const { messages, parts } = await buildGroupDirectorRequest(env, { currentMsgs, history });
    const own = parts.memberBlocks.find(b => b.member.id === char.id);
    const others: RawPart[] = parts.memberBlocks
        .filter(b => b.member.id !== char.id)
        .map(b => ({ group: 'members' as const, key: `group.member.${b.member.id}`, label: b.member.name, text: '', chars: b.block.text.length }));
    return summarizeSceneInsight({
        scene: 'group', fullMessages: messages, core: own?.block.core,
        parts: [...common(parts), ...(own ? memberBlockParts(own.block, true) : []), ...others],
        historyChars: history.text.length, depth: false,
        worldbook, history: historyInfo, rawHistory: window, sources, presetActive: parts.presetActive,
    });
}

/** API 調用記錄（反推 token 比例、找上一次真的送出去的那筆） */
export async function loadLoggedCalls(): Promise<LoggedCall[]> {
    try { return (await DB.getApiCallLog()) as LoggedCall[]; } catch { return []; }
}
