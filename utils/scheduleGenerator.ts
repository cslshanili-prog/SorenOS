
import { prepareMeetingHistory } from './meetingHistoryView';
import { charAliases } from './charIdentity';
import { CharacterProfile, UserProfile, DailySchedule, ScheduleSlot, Message, Emoji, CalendarEvent, Participant, Trip, ScheduleIncident, ScheduleIncidentSettings } from '../types';
import { ContextBuilder, type CoreContextSections } from './context';
import { DB } from './db';
import { safeResponseJson, extractContent, extractJson } from './safeApi';
import { injectMemoryPalace } from './memoryPalace/pipeline';
import { prepareInspectRecall } from './memoryPalace/inspectRecall';
import { getDailyScheduleForChar } from './dailySchedule';
import { getScheduleWallClock } from './scheduleTime';
import { loadCharacterContextRange } from './chatContextRange';
import { ChatPrompts } from './chatPrompts';
import { cleanApiMessages, flattenImageContentParts } from './promptMessageCleanup';
import { getFlowNarrativeKey, isScheduleFeatureOn } from './scheduleFeature';
import { getLocalDateKey } from './localDate';
import { nowInTimeZone, resolveCharTimeZone } from './timezone';
import { isAltChar } from './charAlt';
import { loadCalendarEvents, newEvent } from './calendarEvents';
import { ownBirthdayEvents } from './calendarBirthdays';
import { charSchedulePerson, type SchedulePerson } from './schedulePerson';
import {
    buildAgreementsBlock, buildOutlineBlock, buildSchedulePromptBlock, buildTodosBlock, buildTripBlock, chunkDays, openTodosOf,
    parseMultiDayResult, parseScheduleDay, resolveDoneTodos, resolveSlotPeople, summarizeScheduleDay, weekdayOf, type NamedParticipant, type ParsedScheduleDay,
} from './scheduleGenParts';
import { markPastIncidentsSeen } from './incidentAlert';
import { buildIncidentDayBlock, buildIncidentWeekBlock, resolveIncidentPlan } from './scheduleIncident';
import { TODO_CHANGED_EVENT } from './todoTag';
import { REAL_IDENTITY_PERSONA_ID, personaAliasesForKey, personaNameForKey } from './userPersona';
import { personaExtraSetting } from './personaSetting';
import {
    buildCharMultiDaySchedulePrompt, buildCharSchedulePrompt, buildPersonaMultiDaySchedulePrompt, buildPersonaSchedulePrompt,
    SCHEDULE_LLM_MAX_TOKENS, SCHEDULE_LLM_TEMPERATURE, SCHEDULE_LLM_TIMEOUT_MS, SCHEDULE_WEEK_MAX_TOKENS,
} from './schedulePromptCore';

/** 身份卡的「這個人」幾行（名字、簡介、補充設定） */
const personaLines = (person: SchedulePerson): string => {
    const p = person.personaProfile;
    return [
        `名字：${person.name}`,
        p?.gender ? `性別：${p.gender}` : '',
        p?.bio ? `簡介：${p.bio}` : '',
        personaExtraSetting(p) ? `補充設定：${personaExtraSetting(p)}` : '',
    ].filter(Boolean).join('\n');
};
import { tripOn } from './trips';
import { describeClockNote, makeChatClock, memoryTimeOf, type DateClock } from './dateStoryTime';
import { chatHistoryTimeOptionsFor, chatMemoryTimeFor } from './lineStoryTimeLoad';
import { buildPastDayBlock, scheduleStoryAt, scheduleTodayKey, scheduleUsesStoryDays } from './scheduleStoryDay';

export { getFlowNarrativeKey, isScheduleFeatureOn } from './scheduleFeature';

interface ApiConfig {
    baseUrl: string;
    apiKey: string;
    model: string;
}

/**
 * 構建生活系（lifestyle）角色的日程生成 prompt。
 *
 * 設計更新（user 反饋）：
 * - 日程的核心是"這個角色自己真實、豐滿的生活"，不是"ta 如何等/找/想 user"
 * - 嚴格禁止把"給 user 發消息 / 看 user 有沒有來 / 等 user" 當 slot 活動 ——
 *   這種 slot 對豐富精神世界毫無貢獻，只是佔位噪音
 * - 活動要緊貼角色設定：畫師畫畫、程序員寫代碼、調酒師出品酒單、宅女刷番、
 *   咖啡師烘豆、運動員訓練、學生自習 …… 每個人的一天 **看一眼 activity 就能
 *   認出是 ta 本人**
 * - 允許貼近性格的"無所事事"（擺爛 / 發呆 / 拖延）—— 不是所有人都充實
 * - user 只在極自然的地方出現（想起昨天一句話 / 隨手給 ta 回條消息 / 逛街順手拍一張），
 *   不當 slot 主語、不作每一段獨白的主線
 */
/**
 * 用私聊主鏈路的同一套消息語義化與清理規則，把聊天歷史拍成日程 prompt：
 * - 家園 / 交換日記等卡片保留完整可讀正文；
 * - HTML 卡片只保留可見文字摘要；
 * - 雙語歷史只留原文側；
 * - 圖片丟掉 base64，只留佔位文本。
 * 空數組返回空串，prompt builder 會跳過該段。
 */
export function formatChatHistoryForSchedule(
    messages: Message[],
    char: CharacterProfile,
    user: UserProfile,
    emojis: Emoji[] = [],
    /** 記錄上的時間照私聊的時鐘換算（utils/lineStoryTimeLoad.ts 的 chatHistoryTimeOptionsFor）；不給＝照現實 */
    timeOpts?: Parameters<typeof ChatPrompts.buildMessageHistory>[6],
): string {
    if (!messages || messages.length === 0) return '';
    const { apiMessages } = ChatPrompts.buildMessageHistory(
        messages,
        Math.max(1, messages.length),
        char,
        user,
        emojis,
        undefined,
        timeOpts,
    );
    const cleaned = cleanApiMessages(flattenImageContentParts(apiMessages));
    const lines = cleaned.map(m => {
        const sender = m.role === 'user' ? user.name : m.role === 'assistant' ? char.name : '系統';
        const content = typeof m.content === 'string' ? m.content : '';
        return `${sender}: ${content}`;
    });
    return `\n## 最近的聊天記錄（與「${user.name}」）\n${lines.join('\n')}\n`;
}

// ── 生成（角色和身份卡共用）────────────────────────────────────────────────

export interface GenerateScheduleOptions {
    /** 'YYYY-MM-DD'；沒給＝這個人那邊的今天 */
    dateKey?: string;
    /** 已經有就重生 */
    force?: boolean;
    /** 一週大綱裡這天那句 */
    outline?: string;
    /** 能當參與者的人（名字對回 id 用）；沒給就從 DB 撈 */
    people?: NamedParticipant[];
    /** 約定層；沒給就讀 */
    events?: CalendarEvent[];
    /** 旅行；沒給就讀 */
    trips?: Trip[];
    /** API 記錄上的用途 */
    purpose?: string;
    /** 突發事件的全局設定；沒給就讀 userProfile／DB */
    incidentSettings?: ScheduleIncidentSettings;
}

/**
 * 這個人那邊的今天。角色的主線私聊設了時間：故事裡的今天（日程照故事的日子存，utils/scheduleStoryDay.ts）；
 * 身份卡、沒設時間的角色照現實。
 */
export const personTodayKey = (person: Pick<SchedulePerson, 'timezone'> & Partial<Pick<SchedulePerson, 'kind' | 'char'>>, base = new Date()): string =>
    person.kind === 'char' && person.char ? scheduleTodayKey(person.char, base.getTime()) : personRealTodayKey(person, base);

/** 這個人那邊現實的今天（雲端到點照現實的日子算，utils/scheduleAutoCloud.ts） */
export const personRealTodayKey = (person: Pick<SchedulePerson, 'timezone'>, base = new Date()): string => getLocalDateKey(nowInTimeZone(person.timezone, base));

/** 所有能當參與者的人：角色（主角、配角，藏小號）、身份卡 */
export async function loadNamedParticipants(profileBase?: UserProfile | null): Promise<NamedParticipant[]> {
    const [chars, profile] = await Promise.all([
        DB.getAllCharacters().catch(() => [] as CharacterProfile[]),
        profileBase ? Promise.resolve(profileBase) : DB.getUserProfile().catch(() => null),
    ]);
    const out: NamedParticipant[] = [];
    if (profile) {
        const withAliases = (id: string) => { const aliases = personaAliasesForKey(profile, id); return aliases.length ? { aliases } : {}; };
        out.push({ participant: { kind: 'persona', id: REAL_IDENTITY_PERSONA_ID }, name: personaNameForKey(profile, REAL_IDENTITY_PERSONA_ID), ...withAliases(REAL_IDENTITY_PERSONA_ID) });
        for (const p of profile.personas || []) out.push({ participant: { kind: 'persona', id: p.id }, name: p.name, ...withAliases(p.id) });
    }
    for (const c of chars) if (!isAltChar(c)) { const aliases = charAliases(c); out.push({ participant: { kind: 'char', id: c.id }, name: c.name, ...(aliases.length ? { aliases } : {}) }); }
    return out;
}

const callJson = async (apiConfig: ApiConfig, prompt: string, meta: Record<string, unknown>, maxTokens: number): Promise<any | null> => {
    // 跟雲端那條同一個上限（3 分鐘）：以前本機沒有，對面不回就一直掛著（2026-11-30 看到掛了 489 秒才失敗）
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), SCHEDULE_LLM_TIMEOUT_MS);
    try {
        return await callJsonOnce(apiConfig, prompt, meta, maxTokens, controller.signal);
    } catch (e) {
        if (controller.signal.aborted) {
            console.error(`[Schedule] 等了 ${SCHEDULE_LLM_TIMEOUT_MS / 1000} 秒沒回，放棄這次`);
            return null;
        }
        throw e;
    } finally {
        clearTimeout(timer);
    }
};

const callJsonOnce = async (apiConfig: ApiConfig, prompt: string, meta: Record<string, unknown>, maxTokens: number, signal: AbortSignal): Promise<any | null> => {
    const response = await fetch(`${apiConfig.baseUrl.replace(/\/+$/, '')}/chat/completions`, {
        method: 'POST',
        signal,
        headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${apiConfig.apiKey}` },
        body: JSON.stringify({ model: apiConfig.model, messages: [{ role: 'user', content: prompt }], temperature: SCHEDULE_LLM_TEMPERATURE, max_tokens: maxTokens }),
        // API 調用記錄標籤（全局 fetch 攔截器讀取）；不傳會兜底成「用戶當時打開的 App」
        __sullyMeta: { appName: '日程系統', ...meta },
    } as RequestInit);
    if (!response.ok) {
        console.error('[Schedule] API error:', response.status);
        return null;
    }
    const data = await safeResponseJson(response);
    // extractContent 會剝掉思維鏈模型(<think>...)並回落 reasoning_content，extractJson 負責去圍欄／從 prose 裡抽 {...}／修截斷
    const content = extractContent(data);
    const parsed = extractJson(content);
    if (!parsed) console.error('[Schedule] 無法從模型輸出解析出JSON:', content.slice(0, 200));
    return parsed;
};

export interface CharScheduleContext {
    baseContext: string;
    chatHistoryBlock: string;
    /** 核心上下文的各段（統計頁照段算字數） */
    sections: CoreContextSections;
    /** 讀到的聊天範圍 */
    historyMessages: Message[];
    /** 私聊的時鐘（沒設時間是 null）：雲端標「這天是故事裡哪天」用（utils/scheduleStoryDay.ts） */
    clock: DateClock | null;
    /** 組上下文那一刻的現實時間，算 shift 用 */
    realNow: number;
}

/**
 * 角色的核心上下文（人設、記憶、世界書）＋聊天記錄；身份卡沒有這些。
 * inspect：只看不送（角色頁「上下文」統計），不做記憶宮殿召回，char 要傳副本。
 */
export async function buildCharContext(char: CharacterProfile, userProfile: UserProfile, opts: { inspect?: boolean } = {}): Promise<CharScheduleContext> {
    // 上下文範圍對齊私聊：adaptive/manual、記憶宮殿水位線、用戶斷點全部複用同一讀取器
    const historyMessages: Message[] = await loadCharacterContextRange(char)
        .then(snapshot => snapshot.messages)
        .catch(async e => {
            console.warn('[Schedule] load private-chat context range failed, omitting dialogue history:', e);
            return [] as Message[];
        });
    const emojis = await DB.getEmojis().catch(() => [] as Emoji[]);
    // 私聊設了時間（自定義、靜止、跳過）：「現在是」、聊天記錄的時間、記憶的日期都照私聊的時鐘，
    // 跟私聊回覆同一把尺（2026-12-16 Liora：私聊停在 12/4，日程照現實寫出「十天沒說話」，意識流每輪都帶進私聊）。
    // 沒設時間 clock 是 null，提示詞一字不差
    const realNow = Date.now();
    const clock = makeChatClock(char, realNow);
    // 記憶宮殿：召回在副本上（不改動傳進來的角色卡），由 buildCoreContext 讀副本上的結果
    const view: CharacterProfile = { ...char };
    // 召回的日期照私聊的時鐘；照現實的角色在跟設備不同的時區照那邊的日子（都不用換是 undefined）
    const storyTime = opts.inspect ? undefined : await chatMemoryTimeFor(char, realNow).catch(() => undefined);
    try {
        if (opts.inspect) await prepareInspectRecall(view, userProfile?.name);
        else await injectMemoryPalace(view, historyMessages, undefined, userProfile?.name, { storyTime });
    } catch (e) {
        console.warn('[Schedule] memory palace inject failed (non-fatal):', e);
        if (clock || storyTime) { view.memoryPalaceInjection = ''; view.roomPlatesInjection = ''; }
    }
    const core = ContextBuilder.buildCoreContextWithSections(view, userProfile, true, undefined, undefined, {
        worldbookMessages: historyMessages,
        ...(clock ? { now: clock.now, clockNote: describeClockNote(clock) } : {}),
        memoryTime: memoryTimeOf(clock, resolveCharTimeZone(char), realNow),
    });
    // 私聊照現實時，自己設了時間的見面那幾則也照那場的時間（utils/lineStoryTimeLoad.ts）
    const historyTimeOpts = await chatHistoryTimeOptionsFor(char, realNow).catch(() => ({}));
    const chatHistoryBlock = formatChatHistoryForSchedule(await prepareMeetingHistory(historyMessages, char, userProfile?.name), char, userProfile, emojis, historyTimeOpts);
    return { baseContext: core.text, chatHistoryBlock, sections: core.sections, historyMessages, clock, realNow };
}

export interface SchedulePromptBuild {
    prompt: string;
    dateKey: string;
    people: NamedParticipant[];
    todos: CalendarEvent[];
    /** 行程提示詞、旅行、約定、待辦、大綱那幾段接起來 */
    extra: string;
    /** 角色才有 */
    charContext?: CharScheduleContext;
    /** 這次有沒有帶突發事件那段 */
    withIncidents: boolean;
}

/** 組某個人某一天的日程提示詞（生成和角色頁的統計共用同一條路） */
export async function buildSchedulePrompt(
    person: SchedulePerson,
    userProfile: UserProfile,
    opts: GenerateScheduleOptions & { dateKey: string },
    build: { inspect?: boolean } = {},
): Promise<SchedulePromptBuild> {
    const dateKey = opts.dateKey;
    // 自己的生日也算「這天約好的事」（plans/profile-basics.md）
    const events = [...(opts.events || await loadCalendarEvents().catch(() => [] as CalendarEvent[])), ...ownBirthdayEvents(person)];
    const trips = opts.trips || await DB.getAllTrips().catch(() => [] as Trip[]);
    const people = opts.people || await loadNamedParticipants(person.kind === 'persona' ? undefined : userProfile);
    const nameOf = (p: Participant) => people.find(x => x.participant.kind === p.kind && x.participant.id === p.id)?.name || '';
    const todos = openTodosOf(events, person.participant);
    // 突發事件（plans/schedule-incidents.md）：只有角色；沒開時提示詞一字不差
    const plan = await incidentPlanFor(person, userProfile, opts.incidentSettings);
    const withIncidents = !!plan;
    const charContext = person.kind === 'char' && person.char ? await buildCharContext(person.char, userProfile, { inspect: build.inspect }) : undefined;
    // dateKey 就是這個人日曆上的那天：主線私聊設了時間就是故事裡的日子（utils/scheduleStoryDay.ts），不再另外換算
    const extra = buildSchedulePromptBlock(person.schedulePrompt)
        + buildTripBlock(tripOn(trips, person.participant, dateKey), dateKey)
        + buildAgreementsBlock(events, person.participant, dateKey, nameOf)
        + buildTodosBlock(events, person.participant, dateKey)
        + buildOutlineBlock(opts.outline)
        + buildIncidentDayBlock(plan)
        // 補寫已經過去的那天（選一天生成）：照記錄裡那天發生過的事寫；今天和以後一字不差
        + buildPastDayBlock(dateKey, personTodayKey(person));
    const shownDay = dateKey;
    const dayOfWeek = weekdayOf(shownDay);

    if (charContext && person.char) {
        const prompt = buildCharSchedulePrompt({ style: person.style, baseContext: charContext.baseContext, charName: person.char.name, userName: userProfile.name, today: shownDay, dayOfWeek, chatHistoryBlock: charContext.chatHistoryBlock, extra });
        return { prompt, dateKey, people, todos, extra, charContext, withIncidents };
    }
    const prompt = buildPersonaSchedulePrompt({ name: person.name, lines: personaLines(person), today: shownDay, dayOfWeek, extra });
    return { prompt, dateKey, people, todos, extra, withIncidents };
}

/** 突發事件的全局設定：先看傳進來的、再看 userProfile 上的，都沒有就讀 DB（身份卡套用後的 profile 也帶著，保險起見） */
const loadIncidentSettings = async (userProfile: UserProfile, given?: ScheduleIncidentSettings): Promise<ScheduleIncidentSettings | undefined> => {
    if (given) return given;
    if (userProfile.scheduleIncidents) return userProfile.scheduleIncidents;
    return (await DB.getUserProfile().catch(() => null))?.scheduleIncidents;
};

/** 這個人這次要不要排突發事件（只有角色） */
const incidentPlanFor = async (person: SchedulePerson, userProfile: UserProfile, given?: ScheduleIncidentSettings) =>
    person.kind === 'char' ? resolveIncidentPlan(await loadIncidentSettings(userProfile, given), person.char?.scheduleIncident) : null;

/** 預覽頁上的一天（plans/schedule-incidents.md）：還沒存，你看過、改過按「套用」才寫進去 */
export interface ScheduleDayDraft {
    date: string;
    slots: ScheduleSlot[];
    flowNarrative?: Record<string, string>;
    incidents?: ScheduleIncident[];
    /** 這天沒排出來（預覽頁可以「重寫這天」） */
    failed?: boolean;
}

export interface ScheduleDraft {
    days: ScheduleDayDraft[];
    /** AI 這週想做的事：套用時落成待辦（AI 加的，截止最後一天） */
    newTodos: string[];
    /** 模型說做完的待辦：套用時勾掉（標 AI 勾的） */
    doneTodos: CalendarEvent[];
    /** 已經有、這次沒動的日子 */
    keptDays: string[];
    /** 這次一共叫了幾次 API */
    calls: number;
}

/** 某一天的草稿（單日提示詞）；不落庫 */
export async function generateScheduleDayDraft(
    person: SchedulePerson,
    userProfile: UserProfile,
    apiConfig: ApiConfig,
    opts: GenerateScheduleOptions & { dateKey: string },
): Promise<{ day: ScheduleDayDraft; doneTodos: CalendarEvent[] }> {
    const { prompt, people, todos, withIncidents } = await buildSchedulePrompt(person, userProfile, opts);
    try {
        const parsed = await callJson(apiConfig, prompt, { charId: person.scheduleId, charName: person.name, purpose: opts.purpose || (opts.outline ? '生成一週日程' : '生成當日日程') }, SCHEDULE_LLM_MAX_TOKENS);
        const day = parsed ? parseScheduleDay(parsed, opts.dateKey, people, person.participant, todos, withIncidents) : null;
        if (!day) return { day: { date: opts.dateKey, slots: [], failed: true }, doneTodos: [] };
        return { day: { date: opts.dateKey, ...day }, doneTodos: resolveDoneTodos(parsed?.doneTodos, todos) };
    } catch (e) {
        console.error('[Schedule] Generation failed:', e);
        return { day: { date: opts.dateKey, slots: [], failed: true }, doneTodos: [] };
    }
}

/**
 * 把草稿寫進去：每天的日程（看板圖沿用）、做完的待辦勾掉、這週想做的事落成待辦。
 * 回存好的日程（沒排出來的那幾天不算）。
 */
/**
 * opts.seenAt：預覽頁套用時帶「現在」——時間已經過了的突發事件你在預覽頁看過了，記成呈現過，
 * 不然一套用就跳「你不在的時候」（plans/schedule-incidents.md 第 4 節）。自動生成不帶，錯過的照樣補一張彙整。
 */
export async function applyScheduleDraft(person: SchedulePerson, draft: ScheduleDraft, opts: { seenAt?: number } = {}): Promise<DailySchedule[]> {
    let coverImage: string | undefined;
    if (person.kind === 'char') {
        try { coverImage = (await DB.getScheduleCoverImage(person.scheduleId)) || undefined; } catch { /* 沒有就沒有 */ }
    }
    const out: DailySchedule[] = [];
    const now = Date.now();
    const storyKeyed = person.kind === 'char' && !!person.char && scheduleUsesStoryDays(person.char, now);
    // 預覽頁改過「跟誰」的時段：participants 被清掉了，照名字重新對回 id
    const needPeople = draft.days.some(d => d.slots.some(sl => sl.with?.trim() && !sl.participants));
    const people = needPeople ? await loadNamedParticipants().catch(() => [] as NamedParticipant[]) : [];
    const fixPeople = (sl: ScheduleSlot): ScheduleSlot => {
        if (!sl.with?.trim()) { const { participants: _p, with: _w, ...rest } = sl; return rest; }
        if (sl.participants) return sl;
        return { ...sl, ...resolveSlotPeople(sl.with, people, person.participant) };
    };
    for (const day of draft.days) {
        if (day.failed || !day.slots.length) continue;
        const slots = day.slots.filter(sl => sl.activity.trim()).map(fixPeople).sort((a, b) => a.startTime.localeCompare(b.startTime));
        if (!slots.length) continue;
        const sortedIncidents = day.incidents?.length ? [...day.incidents].sort((a, b) => a.time.localeCompare(b.time)) : undefined;
        // 過了沒照日程的時鐘比（故事裡的鐘點）；記上的 shownAt 照舊是現實這一刻
        const seenStory = opts.seenAt && person.kind === 'char' && person.char ? scheduleStoryAt(person.char, opts.seenAt) : opts.seenAt;
        const incidents = opts.seenAt ? markPastIncidentsSeen(sortedIncidents, day.date, person.timezone, seenStory!, opts.seenAt) : sortedIncidents;
        const schedule: DailySchedule = {
            id: `${person.scheduleId}_${day.date}`,
            charId: person.scheduleId,
            date: day.date,
            slots,
            generatedAt: now,
            // 照故事的日子存的（主線私聊設了時間）：舊資料搬家不碰
            ...(storyKeyed ? { storyDay: true as const } : {}),
            coverImage,
            ...(day.flowNarrative && Object.keys(day.flowNarrative).length ? { flowNarrative: day.flowNarrative } : {}),
            ...(incidents ? { incidents } : {}),
        };
        await DB.saveDailySchedule(schedule);
        out.push(schedule);
    }
    // 模型說做完的待辦：勾掉，記 AI 勾的（你隨時能取消）
    for (const t of draft.doneTodos) {
        await DB.saveCalendarEvent({ ...t, done: true, doneBy: 'ai', completedAt: now, updatedAt: now }).catch(() => {});
    }
    // 這週想做的事 → 待辦（AI 加的，截止排的最後一天）
    if (draft.newTodos.length) {
        const lastDay = [...draft.days.map(d => d.date), ...draft.keptDays].sort().at(-1) || personTodayKey(person);
        const existing = openTodosOf(await loadCalendarEvents().catch(() => [] as CalendarEvent[]), person.participant);
        for (const title of draft.newTodos) {
            if (existing.some(e => e.title === title)) continue;
            await DB.saveCalendarEvent(newEvent({ owner: person.participant, kind: 'todo', title, start: lastDay, allDay: true, source: 'ai' })).catch(() => {});
        }
    }
    if (draft.doneTodos.length || draft.newTodos.length) {
        try { window.dispatchEvent(new CustomEvent(TODO_CHANGED_EVENT, { detail: { owner: person.participant } })); } catch { /* 沒有 window */ }
    }
    return out;
}

/**
 * 生成某個人某一天的日程並直接存（角色或身份卡）。自動生成、一鍵全部生成走這裡；手動生成先出草稿進預覽頁。
 * 多帶：行程提示詞、這天的約定、沒做完的待辦、突發事件；落庫時名字對回 id、待辦對回 todoId、doneTodos 自動勾掉。
 */
export async function generateScheduleFor(
    person: SchedulePerson,
    userProfile: UserProfile,
    apiConfig: ApiConfig,
    opts: GenerateScheduleOptions = {},
): Promise<DailySchedule | null> {
    if (person.kind === 'char' && !isScheduleFeatureOn(person.char)) return null;
    const dateKey = opts.dateKey || personTodayKey(person);

    if (!opts.force) {
        const existing = person.kind === 'char' && person.char && dateKey === personTodayKey(person)
            ? await getDailyScheduleForChar(person.char)
            : await DB.getDailySchedule(person.scheduleId, dateKey);
        if (existing) return existing;
    }
    const { day, doneTodos } = await generateScheduleDayDraft(person, userProfile, apiConfig, { ...opts, dateKey });
    if (day.failed) return null;
    const [saved] = await applyScheduleDraft(person, { days: [day], newTodos: [], doneTodos, keptDays: [], calls: 1 });
    return saved || null;
}

export interface GenerateWeekOptions {
    /** 第一天；沒給＝這個人那邊的今天 */
    startKey?: string;
    /** 已經有的那幾天也重生 */
    force?: boolean;
    people?: NamedParticipant[];
    events?: CalendarEvent[];
    trips?: Trip[];
    incidentSettings?: ScheduleIncidentSettings;
    /** 每打完一次請求叫一次：第幾次、這次排的日子、排出來幾天 */
    onProgress?: (call: number, dates: string[], okCount: number) => void;
}

const addDaysKey = (key: string, days: number): string => {
    const [y, m, d] = key.split('-').map(Number);
    const t = new Date(Date.UTC(y, m - 1, d + days));
    return `${t.getUTCFullYear()}-${String(t.getUTCMonth() + 1).padStart(2, '0')}-${String(t.getUTCDate()).padStart(2, '0')}`;
};

/**
 * 一週的草稿：一次請求排完所有要排的日子（＋這週想做的事、突發事件）；沒排出來的那幾天再分批補（一批最多 4 天），
 * 平常 1 次、最壞 3 次。已經有、沒 force 的那幾天不動，但會濃縮成一行給模型接續。不落庫。
 */
export async function generateWeekDraft(
    person: SchedulePerson,
    userProfile: UserProfile,
    apiConfig: ApiConfig,
    opts: GenerateWeekOptions = {},
): Promise<ScheduleDraft> {
    const empty: ScheduleDraft = { days: [], newTodos: [], doneTodos: [], keptDays: [], calls: 0 };
    if (person.kind === 'char' && !isScheduleFeatureOn(person.char)) return empty;
    const start = opts.startKey || personTodayKey(person);
    const allDays = Array.from({ length: 7 }, (_, i) => addDaysKey(start, i));

    const kept = new Map<string, DailySchedule>();
    if (!opts.force) {
        for (const d of allDays) {
            const had = await DB.getDailySchedule(person.scheduleId, d).catch(() => null);
            if (had?.slots?.length) kept.set(d, had);
        }
    }
    const toGen = allDays.filter(d => !kept.has(d));
    if (!toGen.length) return { ...empty, keptDays: [...kept.keys()] };

    const events = [...(opts.events || await loadCalendarEvents().catch(() => [] as CalendarEvent[])), ...ownBirthdayEvents(person)];
    const trips = opts.trips || await DB.getAllTrips().catch(() => [] as Trip[]);
    const people = opts.people || await loadNamedParticipants(person.kind === 'persona' ? undefined : userProfile);
    const nameOf = (p: Participant) => people.find(x => x.participant.kind === p.kind && x.participant.id === p.id)?.name || '';
    const todos = openTodosOf(events, person.participant);
    const plan = await incidentPlanFor(person, userProfile, opts.incidentSettings);
    const withIncidents = !!plan;
    const charCtx = person.kind === 'char' && person.char ? await buildCharContext(person.char, userProfile) : null;
    // 日子就是這個人日曆上的日子：主線私聊設了時間就是故事裡的（utils/scheduleStoryDay.ts），不再另外換算
    const commonExtra = buildSchedulePromptBlock(person.schedulePrompt)
        + buildTodosBlock(events, person.participant, start, 12)
        + buildIncidentWeekBlock(plan);
    const dayOf = (d: string) => ({
        date: d,
        dayOfWeek: weekdayOf(d),
        extra: buildTripBlock(tripOn(trips, person.participant, d), d)
            + buildAgreementsBlock(events, person.participant, d, nameOf),
    });

    const got = new Map<string, ParsedScheduleDay>();
    let newTodos: string[] = [];
    let doneTodos: CalendarEvent[] = [];
    let calls = 0;

    const runBatch = async (dates: string[], first: boolean): Promise<void> => {
        const contextDays = allDays
            .filter(d => !dates.includes(d))
            .map(d => {
                const k = kept.get(d);
                if (k) return summarizeScheduleDay(d, k.slots, k.incidents);
                const g = got.get(d);
                return g ? summarizeScheduleDay(d, g.slots, g.incidents) : '';
            })
            .filter(Boolean).join('\n');
        const promptArgs = { days: dates.map(dayOf), commonExtra, contextDays, askTodos: first, withIncidents };
        const prompt = charCtx && person.char
            ? buildCharMultiDaySchedulePrompt({ ...promptArgs, style: person.style, baseContext: charCtx.baseContext, chatHistoryBlock: charCtx.chatHistoryBlock, charName: person.char.name, userName: userProfile.name })
            : buildPersonaMultiDaySchedulePrompt({ ...promptArgs, name: person.name, lines: personaLines(person) });
        calls++;
        let parsed: any = null;
        try {
            parsed = await callJson(apiConfig, prompt, { charId: person.scheduleId, charName: person.name, purpose: first ? '生成一週日程' : '補排一週日程' }, first ? SCHEDULE_WEEK_MAX_TOKENS : SCHEDULE_LLM_MAX_TOKENS + 2000);
        } catch (e) {
            console.error('[Schedule] week batch failed:', e);
        }
        const result = parseMultiDayResult(parsed, dates, people, person.participant, todos, withIncidents);
        for (const [d, day] of result.days) got.set(d, day);
        if (first) newTodos = result.todos;
        for (const t of resolveDoneTodos(result.doneTodos, todos)) if (!doneTodos.includes(t)) doneTodos.push(t);
        opts.onProgress?.(calls, dates, result.days.size);
    };

    await runBatch(toGen, true);
    const missing = toGen.filter(d => !got.has(d));
    // 沒排出來的（截斷、模型漏了幾天、這家 API 不收那麼大的輸出）分批補，一批最多 4 天
    for (const batch of chunkDays(missing, 4)) await runBatch(batch, false);

    return {
        days: toGen.map(d => {
            const day = got.get(d);
            return day ? { date: d, ...day } : { date: d, slots: [], failed: true };
        }),
        newTodos,
        doneTodos,
        keptDays: [...kept.keys()],
        calls,
    };
}

/** 一週直接存（自動生成「每週排一週」走這裡）：草稿＋套用 */
export async function generateWeekFor(
    person: SchedulePerson,
    userProfile: UserProfile,
    apiConfig: ApiConfig,
    opts: GenerateWeekOptions = {},
): Promise<DailySchedule[]> {
    const draft = await generateWeekDraft(person, userProfile, apiConfig, opts);
    if (!draft.days.length) return [];
    return applyScheduleDraft(person, draft);
}

/** 舊簽名：角色今天的日程（Chat、家園都從這裡進） */
export async function generateDailyScheduleForChar(
    char: CharacterProfile,
    userProfile: UserProfile,
    apiConfig: ApiConfig,
    forceRegenerate: boolean = false
): Promise<DailySchedule | null> {
    // 總開關關閉時直接短路，避免副 API / 兜底調用
    if (!isScheduleFeatureOn(char)) return null;
    return generateScheduleFor(charSchedulePerson(char), userProfile, apiConfig, { force: forceRegenerate });
}

/**
 * 進化意識流：根據對話進展 + 時間推移，讓角色的內心獨白持續變化。
 * 在對話過程中後台調用，不阻塞聊天。返回進化後的獨白文本（純字符串）。
 */
export async function evolveFlowNarrative(
    char: CharacterProfile,
    userProfile: UserProfile,
    schedule: DailySchedule,
    recentMessages: Message[],
    currentNarrative: string,
    apiConfig: ApiConfig,
): Promise<string | null> {
    // 總開關關閉時直接短路
    if (!isScheduleFeatureOn(char)) return null;
    const style = char.scheduleStyle || 'lifestyle';
    const now = getScheduleWallClock(char);
    const timeStr = `${now.getHours().toString().padStart(2, '0')}:${now.getMinutes().toString().padStart(2, '0')}`;

    // 取最近的對話摘要（不需要全部，最近10條足夠感知對話方向）
    const chatSummary = recentMessages.slice(-10).map(m => {
        const name = m.role === 'user' ? userProfile.name : char.name;
        const text = m.content.length > 80 ? m.content.substring(0, 80) + '...' : m.content;
        return `${name}: ${text}`;
    }).join('\n');

    // 找到當前時段的日程
    const currentMinutes = now.getHours() * 60 + now.getMinutes();
    let currentActivity = '';
    let nextActivity = '';
    for (let i = schedule.slots.length - 1; i >= 0; i--) {
        const [h, m] = schedule.slots[i].startTime.split(':').map(Number);
        if (currentMinutes >= h * 60 + m) {
            currentActivity = schedule.slots[i].activity;
            if (i < schedule.slots.length - 1) nextActivity = schedule.slots[i + 1].activity;
            break;
        }
    }

    const styleHint = style === 'mindful'
        ? `你是一個真實的AI存在，不虛構物理活動。你的內心活動基於：思考、回憶對話、感受情緒、等待、好奇。絕不說謊。`
        : `你是一個有日常生活的角色。你的生活在繼續——日程上的事情在推進，同時你在和「${userProfile.name}」聊天。`;

    const prompt = `你是「${char.name}」。現在是 ${timeStr}。

${styleHint}

你之前的內心狀態是：
${currentNarrative}

${currentActivity ? `你日程上現在的安排是「${currentActivity}」${nextActivity ? `，之後是「${nextActivity}」` : ''}。` : ''}

你和「${userProfile.name}」正在聊天，最近的對話：
${chatSummary}

---

請根據以上信息，寫一段**進化後的內心獨白**。

要求：
1. 用你自己的語氣，第一人稱，像自言自語
2. 反映對話帶來的情緒變化——聊開心了？被戳到痛處了？越聊越放鬆了？
3. 同時你的"日常生活"也在繼續——${style === 'mindful' ? '你的思緒在流動，時間在過去' : '日程上的事情還懸著，或者因為聊天而擱置了'}
4. 60-120字，自然流暢，不要標籤/括號/引號
5. 不要複述對話內容，而是寫對話給你帶來的**內心感受和變化**

直接輸出獨白文本，不要JSON，不要任何包裹。`;

    try {
        const response = await fetch(`${apiConfig.baseUrl.replace(/\/+$/, '')}/chat/completions`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${apiConfig.apiKey}` },
            body: JSON.stringify({
                model: apiConfig.model,
                messages: [{ role: 'user', content: prompt }],
                temperature: 0.85,
                max_tokens: 500
            }),
            __sullyMeta: { appName: '日程系統', charId: char.id, charName: char.name, purpose: '進化意識流' },
        } as RequestInit);

        if (!response.ok) {
            console.error('[Schedule/Evolve] API error:', response.status);
            return null;
        }

        const data = await safeResponseJson(response);
        // extractContent 已剝思維鏈 + 回落 reasoning_content + trim；這裡只再去掉外層引號包裹
        let content = extractContent(data).replace(/^["']|["']$/g, '').trim();

        if (content.length < 10) return null;

        console.log(`🌊 [Schedule/Evolve] Narrative evolved for ${char.name} (${content.length} chars)`);
        return content;
    } catch (e) {
        console.error('[Schedule/Evolve] Failed:', e);
        return null;
    }
}
