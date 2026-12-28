/**
 * 見面線下故事的對話總結（plans/offline-date-redesign.md 第 7 項）。
 *
 * - 總結紀錄存在故事上（DateStory.summaries），按順序接起來就是「前情提要」，每輪帶進見面的提示詞：
 *   故事長到超出上下文窗口，角色也記得前面發生過什麼
 * - 自動總結：按角色回覆輪數（預設 10 輪）或每天固定時間；只總結 summarizedThroughId 之後的新訊息
 * - 立即總結：把還沒總結的部分總結掉（跟自動同一套，只是不等條件）；選範圍：任選第幾到第幾則，不動進度
 * - 進記憶宮殿：見面原文完結時照場景整理進宮殿（utils/dateStoryPalace.ts），總結只是故事頁的前情提要，
 *   預設不送；選了「完結時送」才另外送一份標成故事總覽的（plans/memory-palace-detail.md 3.3）
 *
 * 只在見面 App 開著時會跑（自動總結掛在每輪回覆之後、打開見面時檢查每天的時間）。
 */

import type { CharacterProfile, DateStory, DateStorySummary, DateSummaryConfig, Message } from '../types';
import type { ApiMessage } from './datePrompts';
import { parseDateBody } from './dateVoiceTags';
import { cleanDisplayText } from './meetingPreset/display';
import { legacyAwareContent } from './legacyTheaterMeta';
import { messageBelongsToStory, patchDateStory, storySpanText } from './dateStory';
import { safeResponseJson, extractContent } from './safeApi';
import { isGroupMeeting, isMultiMeeting, meetingCast } from './meetingCast';
import { dateOnStageOf, datePresentOf, dateWriterNames, meetingYouAcross, type MeetingYouAcross } from './meetingCastMeta';
import { getCharNameById } from './charNameRegistry';
import { recordApiCall, withApiCallMeta, type ApiCallMeta } from './apiCallLog';
import { emitSystemLog } from './systemLogStore';
import { resolveCharacterChatApi } from './characterApi';

/** 解析好的送宮殿設定：不送／完結時送一份故事總覽 */
export type DatePalaceMode = 'off' | 'final';

export const DATE_SUMMARY_DEFAULTS: Required<Omit<DateSummaryConfig, 'prompt' | 'palaceMode'>> & { palaceMode: DatePalaceMode } = {
    auto: true,
    trigger: 'rounds',
    rounds: 10,
    dailyTime: '23:30',
    palaceMode: 'off',
};

/** 舊的三檔換成新的兩檔：每次都送 → 完結時送；手動、沒設 → 不送 */
export const resolveDatePalaceMode = (mode: DateSummaryConfig['palaceMode']): DatePalaceMode =>
    mode === 'final' || mode === 'each' ? 'final' : 'off';
export const DATE_SUMMARY_ROUNDS = { min: 1, max: 100 } as const;
/** 前情提要最多帶多少字；超過就留最近的幾段，說一聲前面省略了 */
export const DATE_RECAP_MAX_CHARS = 6000;

export const DEFAULT_DATE_SUMMARY_PROMPT = `用第三人稱、照時間順序，把這段劇情寫成一段連貫的總結（約 150–300 字）。
要留下：發生了什麼事、在哪裡、關鍵的對話或承諾、兩人關係和情緒的轉折、還沒解決的事。
不要評論、不要加沒發生的事、不要寫成條列。`;

/** 好幾個人的見面（plans/meeting-merge.md 第 5 節）：沒自訂總結要求時用這份 */
export const DEFAULT_MEETING_SUMMARY_PROMPT = `用第三人稱、照時間順序，把這段劇情寫成一段連貫的總結（約 200–400 字）。
要留下：發生了什麼事、在哪裡、誰說了什麼關鍵的話或做了什麼承諾、在場每個人之間關係和情緒的轉折、還沒解決的事。
不要評論、不要加沒發生的事、不要寫成條列。`;

/** 好幾個人的見面：不管總結要求怎麼寫都加上這句 */
export const MEETING_SUMMARY_CAST_RULE = '這場是好幾個人同場：每件事寫清楚是誰說的、誰做的；誰在場、誰不在，有人離開、回來或剛加入也照時間寫出來。只有某些人在場時發生的事，寫明是誰在場時發生的。';

/**
 * 好幾個人的見面：這場的名單（id → 名字，照名單順序；名字照同步登記表）。一對一回 undefined，總結的提示詞一字不差。
 * 設過在場的你的那場（plans/meeting-merge.md 7.2）也回名單：有沒有好幾個你看 summaryYouOf。
 */
export const summaryCastOf = (
    story: Pick<DateStory, 'charId' | 'cast'> & Partial<Pick<DateStory, 'presence' | 'fiction'>>,
    hostName: string,
    nameOf: (id: string) => string | null | undefined = getCharNameById,
): Record<string, string> | undefined => {
    if (!isMultiMeeting(story) && !isGroupMeeting(story as DateStory)) return undefined;
    const out: Record<string, string> = {};
    for (const id of meetingCast(story)) {
        const name = (id === story.charId ? hostName : '') || nameOf(id) || '';
        if (name.trim()) out[id] = name.trim();
    }
    return out;
};

const joinNames = (names: string[]): string => names.join('、');

/** 這幾段在場過的你（設過在場的你才有；一段都沒記回 undefined） */
export const summaryYouOf = (messages: Message[]): MeetingYouAcross | undefined => meetingYouAcross(messages);

/**
 * 總結開頭那句「這場見面有誰」。沒給 you＝好幾個角色和你（以前那句，一字不差）；
 * 給了照在場過的你寫：好幾位、一位、旁觀（plans/meeting-merge.md 7.2）。
 */
export const meetingSummaryPeople = (names: string[], userName: string, you?: MeetingYouAcross): string => {
    if (!you) return `這場見面有好幾個人：${joinNames(names)}和${userName}`;
    const cast = names.length > 1 ? `在場的角色有${joinNames(names)}` : `角色是${names[0] || '主角'}`;
    const yours = you.names.length >= 2
        ? `用戶這一方有${joinNames(you.names)}（是不同的人，用戶寫的段落標了是誰寫的）`
        : you.names.length === 1
            ? `還有${you.names[0]}`
            : '用戶不在場，只當作者';
    const spectate = you.spectate ? '；標「作者」的段落是用戶不在場時寫的旁白與指示，不是任何人做的事' : '';
    return `這場見面${cast}；${yours}${spectate}`;
};

/** 這場要不要照好幾個人的寫法總結：好幾個角色，或這幾段記了在場的你 */
const castArgOf = (names: Record<string, string> | undefined, hostId: string, you: MeetingYouAcross | undefined) =>
    names && (Object.keys(names).length > 1 || you) ? { names, hostId, ...(you ? { you } : {}) } : undefined;
export const meetingSummaryCast = castArgOf;

export const resolveDateSummaryConfig = (char: CharacterProfile): Required<Omit<DateSummaryConfig, 'prompt' | 'palaceMode'>> & { palaceMode: DatePalaceMode; prompt?: string } => {
    const config = char.dateSummaryConfig || {};
    const rounds = Math.round(Number(config.rounds));
    return {
        auto: config.auto !== false,
        trigger: config.trigger === 'daily' ? 'daily' : 'rounds',
        rounds: Number.isFinite(rounds) ? Math.min(DATE_SUMMARY_ROUNDS.max, Math.max(DATE_SUMMARY_ROUNDS.min, rounds)) : DATE_SUMMARY_DEFAULTS.rounds,
        dailyTime: /^\d{2}:\d{2}$/.test(config.dailyTime || '') ? config.dailyTime! : DATE_SUMMARY_DEFAULTS.dailyTime,
        palaceMode: resolveDatePalaceMode(config.palaceMode),
        ...(config.prompt?.trim() ? { prompt: config.prompt.trim() } : {}),
    };
};

/** 這場故事的訊息（照順序，只留有字的） */
export const storyMessages = (messages: Message[], story: DateStory): Message[] =>
    messages
        // 照片（拍下這一刻）這類不是文字的不算：內容是圖片令牌，餵給模型沒有意義
        .filter(message => messageBelongsToStory(message, story) && (message.role === 'user' || message.role === 'assistant') && (message.type || 'text') === 'text' && (message.content || '').trim())
        .sort((a, b) => a.id - b.id);

export const unsummarizedMessages = (messages: Message[], story: DateStory): Message[] =>
    storyMessages(messages, story).filter(message => message.id > (story.summarizedThroughId ?? 0));

/** 每天那個時間點（今天的），用戶設備的時區 */
const todayAt = (time: string, now: number): number => {
    const [h, m] = time.split(':').map(Number);
    const date = new Date(now);
    date.setHours(h, m, 0, 0);
    return date.getTime();
};

/** 現在該不該自動總結 */
export const shouldAutoSummarize = (
    config: ReturnType<typeof resolveDateSummaryConfig>,
    story: DateStory,
    messages: Message[],
    now = Date.now(),
): boolean => {
    if (!config.auto || story.status !== 'ongoing') return false;
    const pending = unsummarizedMessages(messages, story);
    const replies = pending.filter(message => message.role === 'assistant').length;
    if (config.trigger === 'rounds') return replies >= config.rounds;
    // 每天：過了今天的時間點、今天這個點之後還沒自動總結過、有新的角色回覆
    const threshold = todayAt(config.dailyTime, now);
    if (now < threshold || replies === 0) return false;
    const lastAuto = [...(story.summaries || [])].reverse().find(summary => summary.kind === 'auto');
    return !lastAuto || lastAuto.createdAt < threshold;
};

/** 給總結看的純文字：拿掉語氣標籤、HTML、自訂標籤 */
export const summaryMessageText = (message: Message): string =>
    // 從劇情搬過來的舊段落：舊的標籤面板不算，只取正文和場景頭（utils/legacyTheaterMeta.ts）
    parseDateBody(cleanDisplayText(legacyAwareContent(message))).map(line => line.text).join('\n').trim();

export const formatDateTranscript = (messages: Message[], charName: string, userName: string): string =>
    messages
        .map(message => `【${message.role === 'user' ? (userName || '用戶') : charName}】\n${summaryMessageText(message)}`)
        .filter(block => !block.endsWith('】\n'))
        .join('\n\n');

/**
 * 好幾個人的見面的經過：角色寫的段落標「見面正文」（裡面有好幾個人），在場的人換了就插一行〔這時在場：…〕。
 */
export const formatMeetingTranscript = (messages: Message[], cast: Record<string, string>, hostId: string, userName: string): string => {
    const user = userName || '用戶';
    let lastStage = '';
    const blocks: string[] = [];
    for (const message of messages) {
        const text = summaryMessageText(message);
        if (!text) continue;
        const chars = joinNames((dateOnStageOf(message) ?? [hostId]).map(id => cast[id]).filter(Boolean));
        // 設過在場的你：這段在場的你照記的（旁觀寫用戶不在場）；沒記照舊是這條線那位
        const present = datePresentOf(message);
        const yous = present ? (present.length ? joinNames(present.map(p => p.name)) : '') : user;
        const stage = present && !present.length
            ? `${chars || '沒有人'}（用戶不在場）`
            : chars ? `${chars}，還有${yous}` : yous;
        const head = stage !== lastStage ? `〔這時在場：${stage}〕\n` : '';
        lastStage = stage;
        blocks.push(`${head}【${message.role === 'user' ? (dateWriterNames(message) || user) : '見面正文'}】\n${text}`);
    }
    return blocks.join('\n\n');
};

const storyTimeArg = (storyTime: string | undefined): { storyTime?: string } => (storyTime ? { storyTime } : {});

export const buildDateSummaryMessages = (input: {
    charName: string;
    userName: string;
    scenario?: string;
    /** 上一段總結，讓這段接得上 */
    previous?: string;
    messages: Message[];
    prompt?: string;
    /** 好幾個人的見面：這場的名單（summaryCastOf）；you＝這幾段在場過的你（summaryYouOf）。沒給＝一對一，一字不差 */
    cast?: { names: Record<string, string>; hostId: string; you?: MeetingYouAcross };
    /** 這段在故事裡是什麼時候（dateStory.ts 的 storySpanText）；見面沒有時鐘就不給，一字不差 */
    storyTime?: string;
}): ApiMessage[] => {
    const userName = input.userName || '用戶';
    const cast = input.cast;
    const system = [
        cast
            ? `你是一場線下故事的記錄者。${meetingSummaryPeople(Object.values(cast.names), userName, cast.you)}，中途可能有人離開或加入。你的工作是把一段劇情整理成總結，之後會當成「前情提要」給在場的人看。`
            : `你是一場線下故事的記錄者。故事的主角是${input.charName}和${userName}。你的工作是把一段劇情整理成總結，之後會當成「前情提要」給${input.charName}看。`,
        input.scenario?.trim() ? `這場故事的大綱：\n${input.scenario.trim()}` : '',
        input.storyTime ? `這段劇情在故事裡的時間：${input.storyTime}。總結裡寫到日期、時間就照故事裡的，不寫「今天、昨天、今晚」這類說法。` : '',
        input.previous?.trim() ? `上一段的總結（這段要接著它，不要重複它）：\n${input.previous.trim()}` : '',
        `總結要求：\n${input.prompt?.trim() || (cast ? DEFAULT_MEETING_SUMMARY_PROMPT : DEFAULT_DATE_SUMMARY_PROMPT)}`,
        cast ? MEETING_SUMMARY_CAST_RULE : '',
        '只輸出總結本身，不要標題、不要前言、不要說明你在做什麼。',
    ].filter(Boolean).join('\n\n');
    const transcript = cast
        ? formatMeetingTranscript(input.messages, cast.names, cast.hostId, userName)
        : formatDateTranscript(input.messages, input.charName, userName);
    return [
        { role: 'system', content: system },
        { role: 'user', content: `以下是要總結的劇情：\n\n${transcript}` },
    ];
};

/** 前情提要：這場的總結照順序接起來，太長就留最近的 */
export const buildDateRecap = (story: DateStory | null | undefined, maxChars = DATE_RECAP_MAX_CHARS): string => {
    const summaries = (story?.summaries || []).filter(summary => summary.text.trim());
    if (!summaries.length) return '';
    const picked: string[] = [];
    let total = 0;
    for (let i = summaries.length - 1; i >= 0; i--) {
        const text = summaries[i].text.trim();
        if (picked.length && total + text.length > maxChars) break;
        picked.unshift(text);
        total += text.length;
    }
    const omitted = summaries.length - picked.length;
    return `### 前情提要\n（這場故事到目前為止發生的事，照順序。接著往下寫，別重演、別和它矛盾。）\n${omitted ? `（更早的 ${omitted} 段省略）\n` : ''}${picked.join('\n\n')}\n`;
};

export interface DateSummaryApi { baseUrl: string; apiKey: string; model: string }

/** 見面總結用的是哪一組：記憶副 API，或（沒設副 API 時）角色的對話模型 */
export type DateSummaryApiSource = 'memory' | 'chat';

const usableLight = (light: Partial<DateSummaryApi> | null | undefined): light is DateSummaryApi =>
    !!light?.baseUrl?.trim() && !!light?.model?.trim();

/** 見面總結這一次走哪一組（畫面上寫出來、錯誤記錄也照它寫） */
export const dateSummaryApiSource = (lightLLM: Partial<DateSummaryApi> | null | undefined): DateSummaryApiSource =>
    usableLight(lightLLM) ? 'memory' : 'chat';

/**
 * 見面總結（分段總結：自動、手動、選範圍；整場總結：完結時、見面記錄裡補寫）用哪組 API
 * （2026-12-23 Liora：總結改用記憶副 API）：記憶副 API（API 中心那格，記憶宮殿的 lightLLM）網址和模型都填了就用它，
 * 沒填才用這個角色的對話模型（角色沒另外設就是主 API；這一場選了別的模型就用那組，2026-12-29），總結不會因為沒設副 API 就停。
 * 拍照寫畫面不是總結，照舊用角色的對話模型。走記憶副 API 時那格的備援鏈也接得住（全局攔截器照網址＋Key＋模型認槽）。
 */
export const resolveDateSummaryApi = (
    lightLLM: Partial<DateSummaryApi> | null | undefined,
    char: CharacterProfile,
    apiConfig: DateSummaryApi,
    /** 這一場選了別的模型（utils/dateStoryApi.ts 的 dateChatApiFor(...).api）：沒設記憶副 API 時用它，不用對話模型 */
    meetingApi?: DateSummaryApi | null,
): DateSummaryApi => memoryLightOr(lightLLM, meetingApi?.baseUrl ? meetingApi : resolveCharacterChatApi(char, apiConfig));

/**
 * 記憶副 API 填好了（網址和模型）就用它，沒有就用 fallback。總結和演後筆記這類「整理成記憶」的請求共用
 * （2026-12-23 Liora：演後筆記也可以改副 API）：見面演的那場的演後筆記 fallback 是主角的對話模型，劇情的是主 API。
 */
export const memoryLightOr = <T extends DateSummaryApi>(lightLLM: Partial<DateSummaryApi> | null | undefined, fallback: T): DateSummaryApi | T =>
    usableLight(lightLLM) ? { baseUrl: lightLLM.baseUrl, apiKey: lightLLM.apiKey || '', model: lightLLM.model } : fallback;

/**
 * 見面總結這一類（分段總結、整場總結、拍照寫畫面）在 API 調用記錄裡標成「見面」＋用途＋角色（2026-12-21：
 * 以前是裸 fetch 沒帶標籤，記錄裡只看得到「見面」，跟一般見面回覆分不出來）。
 * 分段與整場總結用記憶副 API（resolveDateSummaryApi，沒設才用角色的對話模型）；拍照寫畫面用角色的對話模型（resolveCharacterChatApi）。
 */
export const DATE_SUMMARY_PURPOSE: Record<DateStorySummary['kind'] | 'final', string> = {
    auto: '見面總結（自動）',
    all: '見面總結',
    range: '見面總結（選範圍）',
    final: '整場總結',
};
export const dateSummaryMeta = (char: Pick<CharacterProfile, 'id' | 'name'> | { name: string; id?: string }, purpose: string): ApiCallMeta => ({
    appId: 'date', appName: '見面',
    ...(char.id ? { charId: char.id } : {}),
    ...(char.name ? { charName: char.name } : {}),
    purpose,
});

const apiHost = (baseUrl: string): string => {
    try { return new URL(baseUrl).host; } catch { return baseUrl.replace(/^https?:\/\//, '').split('/')[0] || baseUrl; }
};

/** 沒成功就寫一筆錯誤記錄（設置的「錯誤記錄」看得到是哪一件事、哪個模型），不然只剩一閃而過的提示 */
const noteDateSummaryFailure = (api: DateSummaryApi, meta: ApiCallMeta | undefined, reason: string, said?: string) => {
    const what = meta?.purpose || '見面總結';
    const who = meta?.charName ? `「${meta.charName}」的` : '';
    emitSystemLog({
        type: 'error',
        source: '見面總結',
        message: `${who}${what}沒成功：${reason.slice(0, 300)}`,
        detail: [
            `用的模型：${api.model || '（沒填）'}`,
            `API：${apiHost(api.baseUrl || '')}`,
            ...(said ? [`對方回：${said.slice(0, 400)}`] : []),
            /拍照/.test(what)
                ? '見面拍照寫畫面用角色的對話模型（角色設定裡那組 API；角色沒設就是主 API）。'
                : '見面總結用記憶副 API（系統設置 → API 中心）；沒設才用角色的對話模型（角色沒設就是主 API）。',
        ].join('\n'),
    });
};

export const callDateSummaryLLM = async (api: DateSummaryApi, messages: ApiMessage[], fetchImpl: typeof fetch = fetch, meta?: ApiCallMeta): Promise<string> => {
    const url = `${(api.baseUrl || '').replace(/\/+$/, '')}/chat/completions`;
    const body = JSON.stringify({ model: api.model, messages, temperature: 0.3, max_tokens: 2000, stream: false });
    // 跟全局攔截器共用同一個 id：回了空的這裡補記失敗，兩筆併成一筆（utils/apiCallLogMerge.ts）
    const requestId = `date-sum-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
    let response: Response;
    try {
        response = await fetchImpl(url, withApiCallMeta({
            method: 'POST',
            headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${api.apiKey}` },
            body,
            __sullyApiCallId: requestId,
        } as RequestInit, meta));
    } catch (error) {
        noteDateSummaryFailure(api, meta, `連不上（${String((error as any)?.message || error || '連線失敗')}）`);
        throw error;
    }
    if (!response.ok) {
        const said = await response.text().catch(() => '');
        noteDateSummaryFailure(api, meta, `API 回了 HTTP ${response.status}`, said.trim());
        throw new Error(`總結失敗（API ${response.status}）`);
    }
    const content = extractContent(await safeResponseJson(response));
    if (!content?.trim()) {
        recordApiCall({ requestId, url, body, status: response.status, ok: false, failure: '模型回了空的，沒有寫出總結', meta });
        noteDateSummaryFailure(api, meta, '模型回了空的（常見原因：思考模型把字數用在思考上、或中轉站沒把內容傳回來）');
        throw new Error('模型沒有回總結，請重試或換個模型');
    }
    return content.trim();
};

const makeSummaryId = () => `dsum_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`;

/** 正在總結的故事：同一場同時只跑一次（值是那一輪跑完的時候） */
const running = new Map<string, Promise<void>>();
export const isDateSummaryRunning = (storyId: string) => running.has(storyId);
/**
 * 等這場正在跑的總結跑完（完結並總結時用：以前撞上背景的自動總結就直接跳過，
 * 整場總結沒寫、也沒有任何提示，故事照樣完結）。
 */
export const waitDateSummaryIdle = async (storyId: string): Promise<void> => {
    while (running.has(storyId)) await running.get(storyId);
};

/**
 * 做一段總結並存進故事。
 * - kind 'auto' / 'all'：總結還沒總結的部分，推進 summarizedThroughId
 * - kind 'range'：總結 range 指定的那幾則（訊息 id），不動進度
 * 沒東西可總結回 null。
 */
export const runDateSummary = async (input: {
    char: CharacterProfile;
    story: DateStory;
    userName: string;
    api: DateSummaryApi;
    /** 角色的見面訊息（至少要涵蓋這場故事） */
    messages: Message[];
    kind: DateStorySummary['kind'];
    range?: { fromMessageId: number; toMessageId: number };
    fetchImpl?: typeof fetch;
    /** 好幾個人的見面：名字怎麼查（預設同步登記表） */
    nameOf?: (id: string) => string | null | undefined;
}): Promise<{ summary: DateStorySummary; story: DateStory } | null> => {
    const { story, char } = input;
    if (running.has(story.id)) return null;
    const all = storyMessages(input.messages, story);
    const picked = input.kind === 'range' && input.range
        ? all.filter(message => message.id >= input.range!.fromMessageId && message.id <= input.range!.toMessageId)
        : all.filter(message => message.id > (story.summarizedThroughId ?? 0));
    if (!picked.length) return null;
    let release: () => void = () => {};
    running.set(story.id, new Promise<void>(resolve => { release = resolve; }));
    try {
        const config = resolveDateSummaryConfig(char);
        const previous = [...(story.summaries || [])].reverse().find(summary => summary.toMessageId < picked[0].id)?.text;
        const cast = castArgOf(summaryCastOf(story, char.name, input.nameOf), story.charId, summaryYouOf(picked));
        const text = await callDateSummaryLLM(input.api, buildDateSummaryMessages({
            charName: char.name,
            userName: input.userName,
            scenario: story.scenario,
            previous,
            messages: picked,
            prompt: config.prompt,
            ...(cast ? { cast } : {}),
            ...storyTimeArg(storySpanText(char, story, picked[0].timestamp, picked[picked.length - 1].timestamp)),
        }), input.fetchImpl, dateSummaryMeta(char, DATE_SUMMARY_PURPOSE[input.kind]));
        const summary: DateStorySummary = {
            id: makeSummaryId(),
            text,
            fromMessageId: picked[0].id,
            toMessageId: picked[picked.length - 1].id,
            messageCount: picked.length,
            createdAt: Date.now(),
            kind: input.kind,
        };
        const saved = await patchDateStory(story.id, prev => ({
            summaries: [...(prev.summaries || []), summary].sort((a, b) => a.fromMessageId - b.fromMessageId || a.createdAt - b.createdAt),
            ...(input.kind === 'range' ? {} : { summarizedThroughId: Math.max(prev.summarizedThroughId ?? 0, summary.toMessageId) }),
        }));
        return { summary, story: saved || story };
    } finally {
        running.delete(story.id);
        release();
    }
};

export const updateDateSummary = (storyId: string, summaryId: string, patch: Partial<DateStorySummary>) =>
    patchDateStory(storyId, prev => ({
        summaries: (prev.summaries || []).map(summary => (summary.id === summaryId ? { ...summary, ...patch, id: summary.id } : summary)),
    }));

export const deleteDateSummary = (storyId: string, summaryId: string) =>
    patchDateStory(storyId, prev => ({ summaries: (prev.summaries || []).filter(summary => summary.id !== summaryId) }));
