/**
 * 角色頁「上下文」統計的純邏輯（plans/context-insight.md）。
 *
 * 跟上游「角色統計」不同：不是把角色卡上的欄位自己加總，而是拿真的組提示詞那條路（私聊
 * buildChatRequestPayload、日程 buildSchedulePrompt）只看不送跑一次，照它實際組出來的每一段算字數。
 * 這裡只做「拿到各段原文以後怎麼分類、怎麼算」；跑那條路在 utils/contextInsightRun.ts。
 *
 * 字數一律用字串長度（跟 API 調用記錄的「構成」同一把尺，token 比例才對得起來）。
 */
import type { CoreContextSections } from './context';
import type { ChatPromptSegments, ChatSegmentKey } from './chatPrompts';
import type { Message, MountedWorldbook } from '../types';
import { expandWorldbookMacros, isWorldbookEntryActive, type WorldbookScanMessage } from './worldbook';
import { MEMO_BLOCK_HEADING } from './memoryPalace/memos';

export type InsightScene = 'chat' | 'schedule' | 'date' | 'call' | 'group';

/** 大類：統計頁一類一行，點開看裡面 */
export type InsightGroupKey = 'character' | 'worldbook' | 'you' | 'memory' | 'life' | 'history' | 'live' | 'rules' | 'task' | 'members' | 'other';

export const INSIGHT_GROUP_LABELS: Record<InsightGroupKey, string> = {
    character: '角色設定',
    worldbook: '世界書',
    you: '你和這段關係',
    memory: '記憶',
    life: '生活（日記、彼方）',
    history: '聊天記錄',
    live: '實時狀態',
    rules: '聊天規則與功能',
    task: '這件事的說明',
    members: '其他成員的檔案',
    other: '其他',
};

/** 每一大類點開的說明（給人看） */
export const INSIGHT_GROUP_NOTES: Partial<Record<InsightGroupKey, string>> = {
    character: '人設、身份與基本資料、時間感、內在認知、世界觀、對話示例、固定台詞。',
    worldbook: '常駐的條目每次都帶；靠關鍵詞的條目只在最近的聊天提到時才帶（下面逐條列）。',
    you: '你的身份卡、印象、羈絆、關係清單、羈絆的關係底線。',
    memory: '門牌、記憶庫（月度總結和開著的日度記憶）、情緒底色；見面、電話、群聊另外列出 TA 親歷的近期群聊和角色私聊，見面、電話再加上 TA 認識的別張身份卡那邊最近聊、還沒整理進記憶的（私聊裡這幾段算在實時狀態）。記憶宮殿的召回是每一輪照你說的話現撈的，這裡沒算；記事牆只算釘起來的、還沒做到的約定、最近三天記下的和別張身份卡那邊提到現在這張卡的，跟這一輪有關的那些也是現撈的。',
    history: '讀到的那段聊天原文（照記憶水位線或你設的條數），格式化成送出去的樣子。私聊另外在整串最後再引用一次你最後傳的那幾句，講明前面的角色私聊、群聊、記憶都是背景，TA 才不會把那些話當成你剛說的。',
    live: '時間、心情、日程、天氣這些每一輪都會變的。天氣、新聞、Notion 日記要連網，這裡沒算。',
    rules: 'Soren 自己的聊天規則、格式、表情、動作、語音、聊天語言等模式，以及文風收尾。這些跟你的資料無關，字數大致固定。',
    task: '這件事自己的說明與輸出格式。',
    members: '導演模式一次寫整輪，群裡每位成員的角色檔案都在同一則裡；各自發言模式只帶它自己的。',
};

/** 「這件事的說明」照場景講 */
export const INSIGHT_TASK_NOTES: Record<InsightScene, string> = {
    chat: '私聊沒有另外的任務段。',
    schedule: '排日程的說明與這天的約定、待辦、旅行、行程提示詞。',
    date: '見面的寫法（文風、視角、場景規則）、這場故事的劇情大綱、這一輪的註記與固定台詞。',
    call: '電話的場景、說話方式、語音演出標記、歷史來源標記與底線、這一輪的固定台詞。',
    group: '群聊模擬器的設定（群名、時間、公告、話題）、輸出格式與這一輪的導演指令。',
};

export interface InsightPart {
    key: string;
    label: string;
    chars: number;
    text?: string;
}

export interface InsightGroup {
    key: InsightGroupKey;
    label: string;
    chars: number;
    parts: InsightPart[];
}

// ── 世界書逐條 ───────────────────────────────────────────────

export type WorldbookRowStatus = 'constant' | 'triggered' | 'chance' | 'waiting' | 'disabled' | 'empty' | 'outlet';

export const WORLDBOOK_STATUS_LABELS: Record<WorldbookRowStatus, string> = {
    constant: '常駐',
    triggered: '這次被觸發',
    chance: '看機率',
    waiting: '等關鍵詞',
    disabled: '停用',
    empty: '沒有內容',
    outlet: '只給巨集引用',
};

export interface WorldbookRow {
    id: string;
    title: string;
    category?: string;
    chars: number;
    status: WorldbookRowStatus;
    /** 會不會算進這次（常駐、被觸發；看機率的不算，實際那一輪看運氣） */
    counted: boolean;
    position: number;
    probability?: number;
    global: boolean;
}

/**
 * 每一條世界書現在的狀態：跟 resolveWorldbookEntries 同一套判斷（停用、關鍵詞、次要關鍵詞），
 * 只是把機率拆出來不抽籤。scanMessages 給跟真的那條路一樣的訊息。
 */
export function inspectWorldbookRows(
    books: MountedWorldbook[],
    scanMessages: WorldbookScanMessage[],
    charName: string,
    userName: string,
    globalIds: ReadonlySet<string> = new Set(),
): WorldbookRow[] {
    return books.map(book => {
        const content = expandWorldbookMacros(book.content || '', charName, userName).trim();
        const position = book.position ?? 1;
        const base = { id: book.id, title: book.title || '未命名條目', category: book.category, chars: content.length, position, global: globalIds.has(book.id) };
        let status: WorldbookRowStatus;
        if (book.disable) status = 'disabled';
        else if (position === 7) status = 'outlet';
        else if (!content) status = 'empty';
        else {
            const matched = isWorldbookEntryActive({ ...book, useProbability: false }, scanMessages);
            const constant = book.constant ?? (book.key || []).length === 0;
            const probability = book.useProbability ? Math.max(0, Math.min(100, Number(book.probability ?? 100))) : 100;
            if (!matched) status = 'waiting';
            else if (probability <= 0) status = 'disabled';
            else if (probability < 100) status = 'chance';
            else status = constant ? 'constant' : 'triggered';
            if (status === 'chance') return { ...base, status, counted: false, probability };
        }
        return { ...base, status, counted: status === 'constant' || status === 'triggered' };
    });
}

// ── 聊天記錄的來源 ────────────────────────────────────────────

export const messageSourceLabel = (source?: string): string => {
    if (!source || source === 'chat') return '私聊';
    if (source === 'date' || source === 'date_mirror') return '見面';
    if (source === 'call' || source === 'call-end-popup') return '電話';
    if (source === 'story_theater' || source === 'story_theater_memory') return '劇情';
    if (source === 'active_msg_2') return '主動消息';
    if (source === 'sar_simulation') return '彼方';
    return `其他（${source}）`;
};

export interface HistorySource { label: string; count: number; chars: number }

/** 照來源分：字數照原文長度的比例分攤到送出去的總字數上（格式化後每則多了時間戳、名字） */
export function historySources(messages: Pick<Message, 'content' | 'metadata'>[], formattedChars: number): HistorySource[] {
    const map = new Map<string, { label: string; count: number; raw: number }>();
    for (const m of messages) {
        const label = messageSourceLabel((m.metadata as { source?: string } | undefined)?.source);
        const row = map.get(label) || { label, count: 0, raw: 0 };
        row.count += 1;
        row.raw += typeof m.content === 'string' ? m.content.length : 0;
        map.set(label, row);
    }
    const rawTotal = [...map.values()].reduce((n, r) => n + r.raw, 0) || 1;
    return [...map.values()]
        .map(r => ({ label: r.label, count: r.count, chars: Math.round(formattedChars * r.raw / rawTotal) }))
        .sort((a, b) => b.chars - a.chars);
}

// ── 核心上下文、私聊各段分類 ──────────────────────────────────

const CORE_LABELS: Record<keyof CoreContextSections, [InsightGroupKey, string]> = {
    worldbookBeforeCharacter: ['worldbook', '世界書 · 角色設定前'],
    header: ['character', '開頭'],
    identity: ['character', '你的身份（人設、別名、基本資料）'],
    timeAwareness: ['character', '時間感'],
    selfInsights: ['character', '內在認知'],
    worldview: ['character', '世界觀與設定'],
    worldbookAfterCharacter: ['worldbook', '世界書 · 角色設定後'],
    worldbookBeforeExamples: ['worldbook', '世界書 · 示例消息前'],
    dialogueExamples: ['character', '對話示例'],
    signatureLines: ['character', '固定台詞'],
    worldbookAfterExamples: ['worldbook', '世界書 · 示例消息後'],
    userProfile: ['you', '你的身份卡'],
    impression: ['you', '印象'],
    bond: ['you', '羈絆'],
    affinity: ['you', '好感度（走到哪了、分寸）'],
    relations: ['you', '身邊的人（關係清單）'],
    roomPlates: ['memory', '門牌'],
    memoryBank: ['memory', '記憶庫'],
    memoryPalace: ['memory', '記憶宮殿召回'],
    emotionBuff: ['memory', '情緒底色'],
    worldbookAuthorsNoteTop: ['worldbook', '世界書 · 作者註釋頂部'],
    worldbookAuthorsNoteBottom: ['worldbook', '世界書 · 作者註釋底部'],
    antiFiller: ['rules', '表達底線'],
    triggeredLines: ['character', '觸發台詞'],
};

const SEGMENT_LABELS: Partial<Record<ChatSegmentKey, [InsightGroupKey, string]>> = {
    relationship: ['you', '關係'],
    interact: ['rules', '互動（約見面、打電話、拉黑、小號、私下找人、羈絆提議）'],
    lifeContext: ['life', '日記與彼方'],
    format: ['rules', '聊天格式'],
    talk: ['rules', '說話方式'],
    emoji: ['rules', '格式要求與表情包'],
    quote: ['rules', '引用與環境感知'],
    actions: ['rules', '動作與工具'],
    voice: ['rules', '語音'],
    live: ['live', '實時狀態（時間、心情、日程…）'],
    expression: ['rules', '文風 · 關於對方的表達'],
    anchor: ['rules', '文風 · 回到你自己'],
};

export interface RawPart { group: InsightGroupKey; key: string; label: string; text: string; chars?: number }

/** 記事牆那段接在記憶宮殿召回後面（utils/memoryPalace/memos.ts 的 joinMemoBlock），統計時分開列 */
const MEMO_WALL_HEADING = MEMO_BLOCK_HEADING;

const coreParts = (core: CoreContextSections): RawPart[] =>
    (Object.keys(CORE_LABELS) as Array<keyof CoreContextSections>).flatMap((key): RawPart[] => {
        const part: RawPart = { group: CORE_LABELS[key][0], key: `core.${key}`, label: CORE_LABELS[key][1], text: core[key] || '' };
        const at = key === 'memoryPalace' ? part.text.indexOf(MEMO_WALL_HEADING) : -1;
        if (at < 0) return [part];
        return [
            { ...part, text: part.text.slice(0, at).replace(/\s+$/, '') },
            { group: 'memory', key: 'core.memoWall', label: '記事牆（釘起來的、最近記下的）', text: part.text.slice(at) },
        ];
    });

/** 各段歸到大類；空的段不列；剩下對不上的字數（自訂預設的條目、提醒）放「其他」 */
export function groupParts(raw: RawPart[], total: number): InsightGroup[] {
    const groups = new Map<InsightGroupKey, InsightGroup>();
    for (const p of raw) {
        const chars = p.chars ?? p.text.length;
        if (chars <= 0) continue;
        const g = groups.get(p.group) || { key: p.group, label: INSIGHT_GROUP_LABELS[p.group], chars: 0, parts: [] };
        g.parts.push({ key: p.key, label: p.label, chars, text: p.text || undefined });
        g.chars += chars;
        groups.set(p.group, g);
    }
    const known = [...groups.values()].reduce((n, g) => n + g.chars, 0);
    const rest = total - known;
    if (rest > 0) {
        const g = groups.get('other') || { key: 'other' as const, label: INSIGHT_GROUP_LABELS.other, chars: 0, parts: [] };
        g.parts.push({ key: 'other.rest', label: '預設自己的條目、提醒、分隔', chars: rest });
        g.chars += rest;
        groups.set('other', g);
    }
    for (const g of groups.values()) g.parts.sort((a, b) => b.chars - a.chars);
    return [...groups.values()].sort((a, b) => b.chars - a.chars);
}

export const contentChars = (content: unknown): number => {
    if (typeof content === 'string') return content.length;
    if (Array.isArray(content)) {
        return content.reduce((n: number, part: any) => n + (part?.type === 'text' ? String(part.text || '').length : part?.type === 'image_url' ? '[圖片]'.length : 0), 0);
    }
    return 0;
};

export interface HistoryInsight {
    count: number;
    chars: number;
    firstId?: number;
    lastId?: number;
    mode: 'adaptive' | 'manual';
    hwm: number;
    userStartMessageId?: number;
    sources: HistorySource[];
    /** 不照私聊範圍讀的（群聊）：怎麼讀的，給人看 */
    note?: string;
}

export interface ContextInsight {
    scene: InsightScene;
    /** 這次會送出去的總字數（不含記憶宮殿召回、連網的實時資訊） */
    total: number;
    groups: InsightGroup[];
    worldbook: WorldbookRow[];
    history: HistoryInsight;
    /** 照自訂預設組（私聊） */
    presetActive?: boolean;
}

/** 私聊：拿 buildChatRequestPayload 只看不送的結果分類 */
export function summarizeChatInsight(args: {
    fullMessages: Array<{ content: unknown }>;
    core: CoreContextSections;
    segments: ChatPromptSegments;
    modesBlock: string;
    liveExtras: string;
    bondLock: string;
    /** 預設自帶思考格式時鎖在最後的那一行（utils/presetThinking.ts） */
    thinkingLock?: string;
    /** 結尾點名這一輪要回的那幾句（utils/replyTurn.ts） */
    replyTurn?: string;
    /** 送出去的聊天記錄（含插在對話裡的世界書深度條目） */
    historyMessages: Array<{ content: unknown }>;
    worldbook: WorldbookRow[];
    history: Omit<HistoryInsight, 'chars' | 'sources'>;
    rawHistory: Pick<Message, 'content' | 'metadata'>[];
    presetActive?: boolean;
}): ContextInsight {
    const total = args.fullMessages.reduce((n, m) => n + contentChars(m.content), 0);
    const depthChars = args.worldbook.filter(r => r.counted && r.position === 4).reduce((n, r) => n + r.chars, 0);
    const historyChars = Math.max(0, args.historyMessages.reduce((n, m) => n + contentChars(m.content), 0) - depthChars);
    const raw: RawPart[] = [
        ...coreParts(args.core),
        ...(Object.keys(SEGMENT_LABELS) as ChatSegmentKey[]).map(key => ({ group: SEGMENT_LABELS[key]![0], key: `seg.${key}`, label: SEGMENT_LABELS[key]![1], text: args.segments[key] || '' })),
        { group: 'rules', key: 'modes', label: '模式（聊天語言、HTML、思考鏈、MCP）', text: args.modesBlock },
        { group: 'live', key: 'liveExtras', label: '點單、語境分析、協同文件櫃', text: args.liveExtras },
        { group: 'you', key: 'bondLock', label: '羈絆的關係底線', text: args.bondLock },
        { group: 'rules', key: 'thinkingLock', label: '預設的思考格式（寫在標籤裡）', text: args.thinkingLock || '' },
        { group: 'history', key: 'replyTurn', label: '這一輪要回的（結尾再點名你最後那幾句）', text: args.replyTurn || '' },
        { group: 'worldbook', key: 'worldbook.depth', label: '世界書 · 插在對話裡（指定深度）', text: '', chars: depthChars },
        { group: 'history', key: 'history', label: '聊天記錄', text: '', chars: historyChars },
    ];
    return {
        scene: 'chat',
        total,
        groups: groupParts(raw, total),
        worldbook: args.worldbook,
        history: { ...args.history, chars: historyChars, sources: historySources(args.rawHistory, historyChars) },
        presetActive: args.presetActive,
    };
}

/** 日程：拿 buildSchedulePrompt 只看不送的結果分類 */
export function summarizeScheduleInsight(args: {
    prompt: string;
    core: CoreContextSections;
    chatHistoryBlock: string;
    extra: string;
    worldbook: WorldbookRow[];
    history: Omit<HistoryInsight, 'chars' | 'sources'>;
    rawHistory: Pick<Message, 'content' | 'metadata'>[];
}): ContextInsight {
    const total = args.prompt.length;
    const coreChars = (Object.keys(CORE_LABELS) as Array<keyof CoreContextSections>).reduce((n, k) => n + (args.core[k] || '').length, 0);
    const instructions = Math.max(0, total - coreChars - args.chatHistoryBlock.length - args.extra.length);
    const raw: RawPart[] = [
        ...coreParts(args.core),
        { group: 'history', key: 'history', label: '最近的聊天記錄', text: '', chars: args.chatHistoryBlock.length },
        { group: 'task', key: 'task.extra', label: '這天的約定、待辦、旅行、行程提示詞', text: args.extra },
        { group: 'task', key: 'task.instructions', label: '排日程的說明與輸出格式', text: '', chars: instructions },
    ];
    return {
        scene: 'schedule',
        total,
        groups: groupParts(raw, total),
        worldbook: args.worldbook,
        history: { ...args.history, chars: args.chatHistoryBlock.length, sources: historySources(args.rawHistory, args.chatHistoryBlock.length) },
    };
}

/** 送出去的整串拼成一份（拿來比對哪些段真的放進去了：自訂預設可能沒放某些佔位） */
const joinedText = (messages: Array<{ content: unknown }>): string =>
    messages.map(m => typeof m.content === 'string' ? m.content
        : Array.isArray(m.content) ? m.content.filter((p: any) => p?.type === 'text').map((p: any) => String(p.text || '')).join('\n') : '').join('\n');

/**
 * 見面、電話、群聊共用：核心上下文各段、場景自己的段，只算真的出現在送出去那串裡的
 * （預設沒放的佔位不算）；聊天記錄＝送出去的歷史扣掉插在裡面的世界書深度條目；對不上的放「其他」。
 */
export function summarizeSceneInsight(args: {
    scene: InsightScene;
    fullMessages: Array<{ content: unknown }>;
    core?: CoreContextSections;
    /** 核心上下文以外的段；有原文的才比對在不在 */
    parts: RawPart[];
    /** 送出去的聊天記錄（含插在對話裡的世界書深度條目）；沒有就給 historyChars */
    historyMessages?: Array<{ content: unknown }>;
    historyChars?: number;
    worldbook: WorldbookRow[];
    history: Omit<HistoryInsight, 'chars' | 'sources'>;
    rawHistory: Pick<Message, 'content' | 'metadata'>[];
    presetActive?: boolean;
    /** 深度條目算不算（群聊不插深度條目） */
    depth?: boolean;
    /** 聊天記錄的來源另外給（群聊：全是群裡的） */
    sources?: HistorySource[];
}): ContextInsight {
    const total = args.fullMessages.reduce((n, m) => n + contentChars(m.content), 0);
    const joined = joinedText(args.fullMessages);
    const present = (p: RawPart) => p.chars !== undefined || (!!p.text && joined.includes(p.text));
    const depthChars = args.depth === false ? 0 : args.worldbook.filter(r => r.counted && r.position === 4).reduce((n, r) => n + r.chars, 0);
    const rawHistoryChars = args.historyMessages ? args.historyMessages.reduce((n, m) => n + contentChars(m.content), 0) : (args.historyChars || 0);
    const historyChars = Math.max(0, rawHistoryChars - depthChars);
    const raw: RawPart[] = [
        ...(args.core ? coreParts(args.core) : []),
        ...args.parts,
    ].filter(present);
    if (depthChars) raw.push({ group: 'worldbook', key: 'worldbook.depth', label: '世界書 · 插在對話裡（指定深度）', text: '', chars: depthChars });
    raw.push({ group: 'history', key: 'history', label: '聊天記錄', text: '', chars: historyChars });
    return {
        scene: args.scene,
        total,
        groups: groupParts(raw, total),
        worldbook: args.worldbook,
        history: { ...args.history, chars: historyChars, sources: args.sources ?? historySources(args.rawHistory, historyChars) },
        presetActive: args.presetActive,
    };
}

// ── Token：從真的請求記錄反推 ──────────────────────────────────

export interface LoggedCall {
    timestamp: number;
    ok: boolean;
    model: string;
    charId?: string;
    purpose?: string;
    promptTokens?: number;
    promptBreakdown?: Array<{ chars: number }>;
}

export interface TokenRatio { model: string; ratio: number; samples: number }

const median = (xs: number[]): number => {
    const s = [...xs].sort((a, b) => a - b);
    const mid = Math.floor(s.length / 2);
    return s.length % 2 ? s[mid] : (s[mid - 1] + s[mid]) / 2;
};

/** 同一個模型最近幾筆成功請求的「輸入 token ÷ 字數」中位數（太短的請求不算，固定開銷會把比例拉歪） */
export function tokenRatioFor(model: string, calls: LoggedCall[], normalize: (m: string) => string = m => m, limit = 20): TokenRatio | null {
    const key = normalize(model);
    const ratios = calls
        .filter(c => c.ok && c.promptTokens && c.promptBreakdown?.length && normalize(c.model) === key)
        .sort((a, b) => b.timestamp - a.timestamp)
        .map(c => ({ tokens: c.promptTokens!, chars: c.promptBreakdown!.reduce((n, b) => n + b.chars, 0) }))
        .filter(x => x.chars >= 2000)
        .slice(0, limit)
        .map(x => x.tokens / x.chars);
    if (!ratios.length) return null;
    return { model, ratio: median(ratios), samples: ratios.length };
}

/** 沒有記錄時的粗估：英數 4 字一 token、其他一字一 token（上游那套，標明是粗估） */
export function roughTokens(text: string): number {
    let latin = 0, other = 0;
    for (let i = 0; i < text.length; i++) {
        if (text.charCodeAt(i) <= 127) latin++; else other++;
    }
    return Math.ceil(latin / 4 + other);
}

/** 這個角色最近一次真的送出去的那筆（私聊回覆、生成日程、見面、電話；群聊照群名：導演那筆不分角色、各自發言要是它那一拍） */
export function lastRealCall(calls: LoggedCall[], charId: string, scene: InsightScene, opts: { groupName?: string } = {}): LoggedCall | null {
    const match = (c: LoggedCall) => {
        const p = c.purpose;
        if (!p) return false;
        if (scene === 'group') {
            if (!opts.groupName) return false;
            if (p === `群聊導演 · ${opts.groupName}`) return true;
            return p === `群聊發言 · ${opts.groupName}` && c.charId === charId;
        }
        if (c.charId !== charId) return false;
        return scene === 'chat' ? p === '聊天回覆'
            : scene === 'schedule' ? /日程/.test(p)
            : scene === 'date' ? p === '見面回覆'
            : /通話/.test(p);
    };
    return calls
        .filter(c => match(c) && c.promptBreakdown?.length)
        .sort((a, b) => b.timestamp - a.timestamp)[0] || null;
}
