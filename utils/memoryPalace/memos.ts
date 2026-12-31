/**
 * 記事牆（plans/memory-memos.md）：一句話的小事。
 *
 * 記憶寫一整件事的經過，記事只抓一個具體的點：東西的往來、喜好與禁忌、習慣、說過的話與答應的事、
 * 身邊的人、往事、我想到的。跟記憶同一次整理請求寫出來（同一個 JSON 陣列裡多幾個 {"memo": …}），
 * 想起來時自己一條路，不佔記憶的名額。
 *
 * 這個檔是純邏輯：型別、提示詞那幾段、解析、本機查重、已有記事清單、召回挑選、召回那段的寫法。
 * 讀寫資料庫在 memoStore.ts，召回跑法在 memoRecall.ts。
 *
 * 約定的狀態（plans/memory-memos.md 第 4 批）：「說過的話與答應的事」裡要去做的那些多一個 `promise`
 * （還沒做到／做到了／沒做成、說好什麼時候、哪天做到的）。整理時同一次請求順便寫：新的約定帶 "todo"，
 * 已經記得的那條做到了回 {"done": "K3"}（`parseMemoStateUpdates`），存的時候套上（`applyMemoStateUpdate`）。
 */
import type { Message } from '../../types';
import type { MemorySource } from './types';
import type { MemoryScene } from './scenes';
import { matchPerson, personKey } from '../personMatch';
import { getLocalDateKey, parseLocalDateKey } from '../localDate';
import { formatMemoryDateWithDistance } from './memoryDate';
import { memoryCalendarFor, memoryKeyWorldYmd, memoryWorldYmd, memoryWorldYmdToStory, type MemoryCalendar } from '../memoryCalendar';
import { mentionsPersona } from './personRecall';

// ─── 型別 ──────────────────────────────────────────────

export type MemoKind = 'item' | 'taste' | 'habit' | 'promise' | 'people' | 'past' | 'thought';
export const MEMO_KINDS: MemoKind[] = ['item', 'taste', 'habit', 'promise', 'people', 'past', 'thought'];
export const MEMO_KIND_LABEL: Record<MemoKind, string> = {
    item: '東西的往來',
    taste: '喜好與禁忌',
    habit: '習慣',
    promise: '說過的話與答應的事',
    people: '身邊的人',
    past: '往事',
    thought: '我想到的',
};

/** 這條主要是關於誰：你（那張卡）／我（角色自己）／身邊的人 */
export type MemoSubject = 'user' | 'self' | 'other';

export interface MemoSource {
    kind: MemorySource['kind'];
    label?: string;
    refId?: string;
    /** 那件事出現在哪一則（跳回原文） */
    messageId?: number;
    /** 從宮殿裡哪條記憶補寫的（補齊過往，plans/memory-memos.md 第 3 批）：牆上能打開那條記憶 */
    memoryId?: string;
}

export interface MemoryMemo {
    id: string;
    charId: string;
    /** 關係線：跟哪張身份卡的那條線；沒有＝主線（跟 MemoryNode.personaKey 同一套） */
    personaKey?: string;
    withPersonaKeys?: string[];
    /** 一句話，不含日期 */
    text: string;
    kind: MemoKind;
    subject: MemoSubject;
    /** 提到的角色 id（主角那位在前） */
    aboutIds?: string[];
    /** 提到了、認不出是誰的名字 */
    aboutNames?: string[];
    /** 那件事的現實時刻（照它來的那則訊息；找不到照那一場） */
    at: number;
    /** 寫的時候故事裡是哪天（有故事的時鐘才記） */
    storyDateKey?: string;
    source?: MemoSource;
    /** 群聊來的 */
    groupId?: string;
    status: 'active' | 'changed';
    /** 被哪一條換掉 */
    changedTo?: string;
    changedAt?: number;
    /** 釘起來的每次都帶 */
    pinned?: boolean;
    origin: 'extraction' | 'manual' | 'backfill';
    /** 補齊過往那一次的紀錄（memory_memo_runs）；撤回那一次照它找 */
    runId?: string;
    /** 要去做的約定才有（只有 kind 'promise'；只是記住一句原話的沒有） */
    promise?: MemoPromise;
    createdAt: number;
    updatedAt: number;
}

// ─── 約定的狀態（plans/memory-memos.md 第 4 批） ─────────

export type MemoPromiseState = 'pending' | 'done' | 'dropped';
export const MEMO_PROMISE_STATES: MemoPromiseState[] = ['pending', 'done', 'dropped'];
export const MEMO_PROMISE_LABEL: Record<MemoPromiseState, string> = { pending: '還沒做到', done: '做到了', dropped: '沒做成' };

export interface MemoPromise {
    state: MemoPromiseState;
    /** 說好什麼時候（照原話：下雪時、年底前、下週六） */
    due?: string;
    /** 講得出是哪天的：那一天（故事裡的日子；沒有故事的時鐘＝現實），YYYY-MM-DD */
    dueDateKey?: string;
    /** 做到／沒做成的那一刻（現實時刻） */
    settledAt?: number;
    /** 那一刻在故事裡是哪天（有故事的時鐘才記） */
    settledDateKey?: string;
    /** 在哪一則做到、沒做成的（跳回原文） */
    settledSource?: MemoSource;
    /** 誰標的：整理時模型看出來的／你自己按的 */
    settledBy?: 'ai' | 'manual';
    /** 你按「加到行事曆」加的那一筆（calendar_events 的 id；不重複加） */
    calendarEventId?: string;
    /** 補齊過往那一次改的（撤回那一次時改回 before） */
    runId?: string;
    /** 那一次改之前的樣子（null＝那時還沒有狀態） */
    before?: Omit<MemoPromise, 'runId' | 'before'> | null;
}

/** 記事的向量（另一張表，不進備份，還原後重算） */
export interface MemoVector {
    memoId: string;
    charId: string;
    model: string;
    dimensions: number;
    vector: number[] | Float32Array | Uint8Array;
}

// ─── 開關 ──────────────────────────────────────────────

/** 記事牆開著嗎（`os_memory_palace_config.memoWall`：沒設＝開，只有 false 算關） */
export function memoWallOn(config: { memoWall?: boolean } | null | undefined): boolean {
    return config?.memoWall !== false;
}

// ─── 小工具 ────────────────────────────────────────────

/** 一條記事最多幾字（2026-12-25 Liora：40 拉到 50）；提示詞、手寫、長按記下的字數都讀它 */
export const MEMO_MAX_CHARS = 50;
/** 模型寫太長時存多少（超過上限不丟，只是截） */
const MEMO_KEEP_CHARS = 80;
/** 一則回覆帶進整理請求的心聲最多幾字 */
export const INNER_VOICE_CHARS = 300;

export const newMemoId = () => `memo_${Date.now()}_${Math.random().toString(36).slice(2, 9)}`;

/** 比對用：去掉空白、標點、符號，大小寫一樣 */
export function memoKey(text: string): string {
    return (text || '').normalize('NFKC').toLowerCase().replace(/[\s\p{P}\p{S}]/gu, '');
}

/** 跟現在這條線是不是同一條（沒有＝主線） */
export const sameMemoLine = (memo: Pick<MemoryMemo, 'personaKey'>, personaKey?: string) =>
    (memo.personaKey || '') === (personaKey || '');

/** 一句記事整理乾淨：去引號、去開頭的日期（模型偶爾自己寫）、截長 */
export function cleanMemoText(raw: unknown): string {
    if (typeof raw !== 'string') return '';
    let text = raw.replace(/\s+/g, ' ').trim();
    text = text.replace(/^[「『"'“]+|[」』"'”]+$/g, '').trim();
    // 「12/24，」「2026-12-24 」「12月24日，」開頭的日期拿掉（日期另外存）
    text = text.replace(/^(?:\d{4}[-/年.])?\d{1,2}[-/月.]\d{1,2}日?\s*[，,、:：]?\s*/, '').trim();
    text = text.replace(/[。．.]+$/, '').trim();
    return Array.from(text).slice(0, MEMO_KEEP_CHARS).join('');
}

/** 一則訊息後面接的心聲（只有角色的回覆、有 metadata.innerState 才有） */
export function innerVoiceOf(m: Pick<Message, 'role' | 'metadata'>): string {
    if (m.role !== 'assistant') return '';
    const raw = (m.metadata as { innerState?: unknown } | undefined)?.innerState;
    if (typeof raw !== 'string') return '';
    const text = raw.replace(/\s+/g, ' ').trim();
    if (!text) return '';
    const chars = Array.from(text);
    return chars.length > INNER_VOICE_CHARS ? `${chars.slice(0, INNER_VOICE_CHARS).join('')}…` : text;
}

const KIND_SYNONYMS: Record<string, MemoKind> = {
    item: 'item', '東西': 'item', '東西的往來': 'item', '物品': 'item', '禮物': 'item',
    taste: 'taste', '喜好': 'taste', '禁忌': 'taste', '喜好與禁忌': 'taste', preference: 'taste', like: 'taste', dislike: 'taste',
    habit: 'habit', '習慣': 'habit',
    promise: 'promise', '約定': 'promise', '承諾': 'promise', '說過的話': 'promise', '答應的事': 'promise', '說過的話與答應的事': 'promise', quote: 'promise',
    people: 'people', '身邊的人': 'people', person: 'people', '人': 'people',
    past: 'past', '往事': 'past', history: 'past',
    thought: 'thought', '我想到的': 'thought', '想法': 'thought', '念頭': 'thought', idea: 'thought',
};

export function memoKindOf(raw: unknown, fallback: MemoKind = 'item'): MemoKind {
    if (typeof raw !== 'string') return fallback;
    const key = raw.trim().toLowerCase();
    return KIND_SYNONYMS[key] || KIND_SYNONYMS[raw.trim()] || fallback;
}

// ─── 約定：小工具（plans/memory-memos.md 第 4 批） ───────

const DAY_MS = 24 * 60 * 60 * 1000;

const PROMISE_STATE_SYNONYMS: Record<string, MemoPromiseState> = {
    pending: 'pending', open: 'pending', todo: 'pending', true: 'pending',
    '還沒做到': 'pending', '还没做到': 'pending', '未完成': 'pending', '還沒做': 'pending', '待做': 'pending', '要做': 'pending',
    done: 'done', completed: 'done', '做到了': 'done', '做到': 'done', '完成': 'done', '完成了': 'done', '已完成': 'done', '做完了': 'done',
    dropped: 'dropped', cancelled: 'dropped', canceled: 'dropped', '沒做成': 'dropped', '没做成': 'dropped',
    '取消': 'dropped', '取消了': 'dropped', '落空': 'dropped', '落空了': 'dropped', '不做了': 'dropped',
};

/** 模型寫的 todo → 狀態（讀不懂回 undefined＝只是一句話，不是要去做的事） */
export function memoPromiseStateOf(raw: unknown): MemoPromiseState | undefined {
    if (raw === true) return 'pending';
    if (typeof raw !== 'string') return undefined;
    const t = raw.trim();
    return PROMISE_STATE_SYNONYMS[t.toLowerCase()] || PROMISE_STATE_SYNONYMS[t];
}

const DUE_MAX_CHARS = 24;

/** 說好什麼時候（照原話）：去引號、去句號、截長；「沒有、未定」當沒寫 */
export function cleanMemoDue(raw: unknown): string {
    if (typeof raw !== 'string') return '';
    const t = raw.replace(/\s+/g, ' ').trim().replace(/^[「『"'“]+|[」』"'”]+$/g, '').replace(/[。．.]+$/, '').trim();
    if (/^(?:無|没有|沒有|没说|沒說|none|null|未定|不知道|-)$/i.test(t)) return '';
    return Array.from(t).slice(0, DUE_MAX_CHARS).join('');
}

const validDayKey = (y: number, m: number, d: number): string | undefined => {
    if (!Number.isFinite(y) || !Number.isFinite(m) || !Number.isFinite(d)) return undefined;
    const dt = new Date(y, m - 1, d);
    if (dt.getFullYear() !== y || dt.getMonth() !== m - 1 || dt.getDate() !== d) return undefined;
    return getLocalDateKey(dt);
};

/** 照這套曆法寫的那一天（模型照行首寫的）→ 公元的 YYYY-MM-DD；日子不存在回 undefined */
const worldDayKey = (y: number, m: number, d: number, calendar: MemoryCalendar): string | undefined => {
    if (!calendar) return validDayKey(y, m, d);
    if (!validDayKey(y, m, d)) return undefined;
    const p = memoryWorldYmdToStory({ year: y, month: m, day: d }, calendar);
    return validDayKey(p.year, p.month, p.day);
};

/**
 * 模型寫的那一天 → YYYY-MM-DD（故事裡的日子，跟對話行首的日期同一套）。
 * 只寫月日的照 anchor 那年；比 anchor 早一個多月就當說的是明年。讀不懂回 undefined。
 * calendar：架空曆法的世界行首寫的是時間線的日子，模型照它寫回來，這裡換回公元存（utils/memoryCalendar.ts）。
 */
export function parseDueDateKey(raw: unknown, anchorDayKey?: string, calendar?: MemoryCalendar): string | undefined {
    if (typeof raw !== 'string') return undefined;
    const t = raw.trim();
    const full = /^(\d{4})\s*[-/.年]\s*(\d{1,2})\s*[-/.月]\s*(\d{1,2})\s*日?$/.exec(t);
    if (full) return worldDayKey(+full[1], +full[2], +full[3], calendar);
    const md = /^(\d{1,2})\s*[-/.月]\s*(\d{1,2})\s*日?$/.exec(t);
    if (!md) return undefined;
    const anchor = anchorDayKey ? parseLocalDateKey(anchorDayKey) : null;
    const anchorWorld = anchorDayKey ? memoryKeyWorldYmd(anchorDayKey, calendar) : null;
    const year = anchorWorld ? anchorWorld.year : memoryWorldYmd(ymdNow(), calendar).year;
    const key = worldDayKey(year, +md[1], +md[2], calendar);
    if (!key || !anchor) return key;
    const at = parseLocalDateKey(key);
    return at && anchor.getTime() - at.getTime() > 35 * DAY_MS ? worldDayKey(year + 1, +md[1], +md[2], calendar) : key;
}

const ymdNow = () => {
    const d = new Date();
    return { year: d.getFullYear(), month: d.getMonth() + 1, day: d.getDate() };
};

/** 還沒做到的約定 */
export const memoPromisePending = (memo: Pick<MemoryMemo, 'status' | 'promise'>): boolean =>
    memo.status === 'active' && memo.promise?.state === 'pending';

/** 過了說好的那天還沒做到（只看講得出日子的；todayKey 是故事裡的今天） */
export function memoPromiseOverdue(memo: Pick<MemoryMemo, 'status' | 'promise'>, todayKey: string): boolean {
    const due = memo.promise?.dueDateKey;
    return memoPromisePending(memo) && !!due && due < todayKey;
}

/** 說好什麼時候：「年底前（12/31）」「12/31」「下雪時」；都沒寫回空字串 */
export function memoDueText(promise: Pick<MemoPromise, 'due' | 'dueDateKey'> | undefined, nowMs: number, calendar?: MemoryCalendar): string {
    if (!promise) return '';
    const date = promise.dueDateKey ? parseLocalDateKey(promise.dueDateKey) : null;
    const dateText = date ? memoShortDate(date.getTime(), nowMs, calendar) : '';
    const due = promise.due || '';
    if (due && dateText) return due.includes(dateText) ? due : `${due}（${dateText}）`;
    return due || dateText;
}

/** 做到、沒做成的那天（記了故事裡的日子就用那天的中午） */
export function memoSettledAt(promise: Pick<MemoPromise, 'settledAt' | 'settledDateKey'> | undefined): number | undefined {
    if (!promise) return undefined;
    if (promise.settledDateKey) {
        const d = parseLocalDateKey(promise.settledDateKey);
        if (d) return d.getTime() + 12 * 60 * 60 * 1000;
    }
    return promise.settledAt;
}

/** 約定狀態那一句（給模型看、牆上也用）：還沒做到，說好年底前（12/31）／做到了（12/28）／沒做成；不是約定回空字串 */
export function memoPromiseText(memo: Pick<MemoryMemo, 'status' | 'promise'>, nowMs: number, todayKey?: string, calendar?: MemoryCalendar): string {
    const p = memo.promise;
    if (!p) return '';
    if (p.state === 'pending') {
        const due = memoDueText(p, nowMs, calendar);
        const overdue = todayKey ? memoPromiseOverdue(memo, todayKey) : false;
        return `還沒做到${due ? `，說好${due}` : ''}${overdue ? '，已經過了說好的時間' : ''}`;
    }
    if (p.state === 'done') {
        const at = memoSettledAt(p);
        return `做到了${at ? `（${memoShortDate(at, nowMs, calendar)}）` : ''}`;
    }
    return '沒做成';
}

/**
 * 還沒做到的那幾條怎麼排：過了說好那天的在最前（越早的越前）、再來有說好日子的（越近越前）、
 * 沒說什麼時候的照答應的時候（新的在前）。
 */
export function pendingPromiseOrder(todayKey: string | ((memo: MemoryMemo) => string)) {
    const todayOf = typeof todayKey === 'function' ? todayKey : () => todayKey;
    return (a: MemoryMemo, b: MemoryMemo): number => {
        const da = a.promise?.dueDateKey, db = b.promise?.dueDateKey;
        const ra = da ? (da < todayOf(a) ? 0 : 1) : 2;
        const rb = db ? (db < todayOf(b) ? 0 : 1) : 2;
        if (ra !== rb) return ra - rb;
        if (da && db && da !== db) return da < db ? -1 : 1;
        return b.at - a.at;
    };
}

/** 字的兩兩一組（關鍵字比對用；拉丁字母照單字） */
function bigrams(text: string): Set<string> {
    const out = new Set<string>();
    const key = memoKey(text);
    const chars = Array.from(key);
    for (let i = 0; i + 1 < chars.length; i++) out.add(chars[i] + chars[i + 1]);
    if (chars.length === 1) out.add(chars[0]);
    return out;
}

/** 把名字拿掉再比（你、角色的名字幾乎每條都有，比了只是雜訊） */
function stripNames(text: string, names: ReadonlyArray<string>): string {
    let out = text || '';
    for (const name of names) {
        const n = (name || '').trim();
        if (Array.from(n).length >= 2) out = out.split(n).join(' ');
    }
    return out;
}

/** 記事的字在那段文字裡出現了幾組、佔幾成 */
export function memoKeywordOverlap(memoText: string, hay: Set<string>, names: ReadonlyArray<string> = []): { hits: number; ratio: number } {
    const grams = bigrams(stripNames(memoText, names));
    if (grams.size === 0) return { hits: 0, ratio: 0 };
    let hits = 0;
    for (const g of grams) if (hay.has(g)) hits++;
    return { hits, ratio: hits / grams.size };
}

export function bigramHay(texts: ReadonlyArray<string>, names: ReadonlyArray<string> = []): Set<string> {
    const hay = new Set<string>();
    for (const text of texts) for (const g of bigrams(stripNames(text, names))) hay.add(g);
    return hay;
}

// ─── 已經記得的小事（整理請求裡給模型比對） ─────────────

export interface KnownMemoRef {
    id: string;
    text: string;
    /** 給模型看的日期（照故事的時鐘換好） */
    date?: string;
    /** 好幾個人一起寫時：是誰的 */
    ownerId?: string;
    /** 約定：現在的狀態（給模型標在後面）；`untracked`＝以前記下的「說過的話與答應的事」、還沒記做到沒有 */
    promise?: { state: MemoPromiseState | 'untracked'; text: string };
}

/** 一條記事在已有清單裡要標的約定狀態（不是約定回 undefined） */
export function knownPromiseTag(memo: Pick<MemoryMemo, 'kind' | 'status' | 'promise'>, nowMs: number, calendar?: MemoryCalendar): KnownMemoRef['promise'] {
    if (memo.promise) return { state: memo.promise.state, text: memoPromiseText(memo, nowMs, undefined, calendar) };
    if (memo.kind === 'promise') return { state: 'untracked', text: '約定' };
    return undefined;
}

/** 已有清單那一行：`K3. [12/24] 我答應Lily要跟她去看畫展〔還沒做到，說好年底前〕` */
export function knownMemoLine(k: KnownMemoRef, i: number): string {
    return `K${i}. ${k.date ? `[${k.date}] ` : ''}${k.text}${k.promise ? `〔${k.promise.text}〕` : ''}`;
}

export const KNOWN_MEMO_CAP = 80;
export const KNOWN_MEMO_CAP_MULTI = 40;

/**
 * 挑出這次整理要附上的已有記事：只看這條線、還是這樣的；釘起來的先放，再放還沒做到的約定（才標得了做到了），
 * 再放跟這段原文有字詞重疊的，再放最近的。
 */
export function pickKnownMemos(
    memos: ReadonlyArray<MemoryMemo>,
    windowText: string,
    opts: { personaKey?: string; cap?: number; names?: ReadonlyArray<string> } = {},
): MemoryMemo[] {
    const cap = opts.cap ?? KNOWN_MEMO_CAP;
    const pool = memos.filter(m => m.status === 'active' && sameMemoLine(m, opts.personaKey));
    if (pool.length <= cap) return [...pool].sort((a, b) => a.at - b.at);
    const hay = bigramHay([windowText], opts.names);
    const scored = pool.map(m => ({ m, overlap: memoKeywordOverlap(m.text, hay, opts.names) }));
    scored.sort((a, b) => {
        if (!!a.m.pinned !== !!b.m.pinned) return a.m.pinned ? -1 : 1;
        const ap = memoPromisePending(a.m), bp = memoPromisePending(b.m);
        if (ap !== bp) return ap ? -1 : 1;
        const ah = a.overlap.hits >= 2 ? a.overlap.ratio : 0;
        const bh = b.overlap.hits >= 2 ? b.overlap.ratio : 0;
        if (ah !== bh) return bh - ah;
        return b.m.at - a.m.at;
    });
    return scored.slice(0, cap).map(s => s.m).sort((a, b) => a.at - b.at);
}

/** 「你已經記得的小事」那一段（K 編號照清單順序） */
export function buildKnownMemosBlock(known: ReadonlyArray<KnownMemoRef>, owners?: ReadonlyArray<{ id: string; name: string }>): string {
    if (known.length === 0) return '';
    const line = knownMemoLine;
    if (!owners || owners.length <= 1) {
        return `\n## 你已經記得的小事（記事）\n${known.map(line).join('\n')}\n`;
    }
    const nameOf = (id?: string) => owners.find(o => o.id === id)?.name || '';
    return `\n## 每個人已經記得的小事（記事）\n${known.map((k, i) => `${nameOf(k.ownerId) ? `（${nameOf(k.ownerId)}）` : ''}${line(k, i)}`).join('\n')}\n`;
}

// ─── 寫記事的規則 ──────────────────────────────────────

export interface MemoRuleOptions {
    userLabel: string;
    /** 回覆後面帶了〔心聲〕 */
    innerVoice?: boolean;
    /** 有附「已經記得的小事」 */
    hasKnown?: boolean;
    /** 附上的那份（看有沒有還沒做到的約定，才教怎麼標做到了） */
    known?: ReadonlyArray<KnownMemoRef>;
    /** 好幾個人一起寫：每條帶 who */
    owners?: ReadonlyArray<string>;
}

/** 七種記事的說明（整理時的規則、長按「記到記事牆」幫寫一句共用同一份） */
export function memoKindRuleLines(user: string, me = '我自己'): string[] {
    return [
        `- item 東西的往來：誰給了誰、借了、還了、弄丟了什麼（例：我把絕版相框交給${user}）`,
        `- taste 喜好與禁忌：喜歡、討厭、不吃、過敏、怕什麼（例：${user}不喜歡吃海鮮）`,
        `- habit 習慣：固定會做的事、小動作、口頭禪`,
        `- promise 說過的話與答應的事：約定、承諾、值得記住的一句原話`,
        `- people 身邊的人：家人、朋友、同事、寵物的名字、身分、近況`,
        `- past 往事：故事開始以前的經歷`,
        `- thought 我想到的：${me}心裡的打算、懷疑、決定、想問又沒問的事`,
    ];
}

/**
 * 約定那幾句（整理、補齊過往、總結送進宮殿、長按記下共用）：新的約定帶 todo／due，
 * 已經記得的約定做到了、沒做成、改時間另外寫一項（只有清單裡真的有這種的才教）。
 * from：那件事出在哪（{"done": "K3", "from": "M12"} 的後半）；沒有就不寫。
 */
export function memoPromiseRuleLines(opts: { known?: ReadonlyArray<KnownMemoRef>; from?: { key: string; example: string } } = {}): string[] {
    const ref = opts.from ? `, "${opts.from.key}": "${opts.from.example}"` : '';
    const lines = [
        `- promise 裡要去做的事（答應的、約好一起做的、說好要做的）加 "todo": "還沒做到"；在這裡面就已經做到了寫 "todo": "做到了"，說好了又取消了寫 "todo": "沒做成"。說了什麼時候就加 "due"（照原話寫，例：下雪時、年底前、下週六），講得出是哪一天再加 "due_date": "YYYY-MM-DD"（照前後的日期算出來）。只是記住一句原話的不加 todo。`,
    ];
    const known = opts.known || [];
    if (known.some(k => k.promise?.state === 'pending')) {
        lines.push(`- 已經記得的小事裡標〔還沒做到〕的：這裡面做到了就另外寫一項 {"done": "K3"${ref}}；明說不做了、取消了、確定做不成了寫 {"dropped": "K3"${ref}}；說好的時間改了寫 {"pending": "K3", "due": "下個月", "due_date": "YYYY-MM-DD"}。只是沒提到，或過了說好的時間還沒做，都不算，不要寫。`);
    }
    if (known.some(k => k.promise?.state === 'untracked')) {
        lines.push(`- 標〔約定〕的是以前記下、還沒記做到沒有的：其實是要去做、還沒做的事，寫 {"pending": "K3"}（有說什麼時候就加 due、due_date）；這裡面看得出已經做到了寫 {"done": "K3"${ref}}、沒做成寫 {"dropped": "K3"${ref}}。只是一句原話的不用管。`);
    }
    return lines;
}

export function buildMemoRules(opts: MemoRuleOptions): string {
    const user = opts.userLabel || '用戶';
    const multi = !!opts.owners && opts.owners.length > 0;
    const me = multi ? 'who 那一位自己' : '我自己';
    const lines = [
        `## 記事（一句話的小事）`,
        ``,
        `除了記憶，也把這段對話裡值得記下的**小事**寫成記事，放在同一個 JSON 陣列裡。記憶寫一整件事的經過；記事只抓一個具體的點，之後聊到相關的事時用得上。種類（kind）：`,
        ...memoKindRuleLines(user, me),
        ``,
        `寫法：`,
        `- 一句話，${MEMO_MAX_CHARS} 字以內。不寫日期（系統會照那則訊息補上），也不寫「今天、昨天、最近」。`,
        multi
            ? `- who 寫這條是誰的記事；用 who 那一位的「我」寫，別人寫名字，${user}寫「${user}」。每個人只寫他自己看到、聽到、知道的；thought 只能寫 who 自己的念頭。`
            : `- 我自己寫「我」，別人寫名字，${user}寫「${user}」。`,
        `- 一條只寫一個點。同一件事已經寫成記憶了，裡面的小事照樣抽出來寫成記事。`,
        `- 有就寫，沒有就不寫。不要為了湊數寫籠統的心情（「我很開心」不是記事）。一場常見 0–5 條，事情多就多寫。`,
        `- about 寫這條主要是關於誰（"我"、"${user}"或別人的名字）；people 寫句子裡另外提到的人。`,
        `- from 寫這件事出現在哪一則（訊息前面的編號，例如 "M12"）。`,
        ...memoPromiseRuleLines({ ...(opts.known ? { known: opts.known } : {}), from: { key: 'from', example: 'M12' } }),
    ];
    if (opts.innerVoice) {
        lines.push(`- 有些回覆後面接著〔心聲〕：那是我當時沒說出口的念頭，只拿來寫 thought（我想到的）記事。記憶照舊只寫實際發生、說出口的事，不能因為心聲裡寫了就當成說過、做過。`);
    }
    if (opts.hasKnown) {
        lines.push(`- 上面「已經記得的小事」裡已經有、而且沒有變的，不要再寫。變了（不再是這樣、改主意了）就寫新的一條，加 "replaces": "K3" 指出換掉哪一條；約定做到了、沒做成照上面標，不用換掉。`);
    }
    lines.push(
        ``,
        `記事的格式（跟記憶寫在同一個陣列裡）：`,
        multi
            ? `{"who": "${opts.owners![0]}", "memo": "我把絕版相框交給${user}", "kind": "item", "about": "我", "people": ["${user}"], "scene": "S2", "from": "M14"}`
            : `{"memo": "我把絕版相框交給${user}", "kind": "item", "about": "我", "people": ["${user}"], "scene": "S2", "from": "M14"}`,
    );
    return lines.join('\n');
}

// ─── 解析 ──────────────────────────────────────────────

/** 回覆裡的記事項 */
export const isMemoItem = (item: any): boolean => !!(item && typeof item.memo === 'string' && item.memo.trim());

export interface MemoPerson {
    id: string;
    name: string;
    aliases?: string[] | null;
}

export interface MemoParseContext {
    charId: string;
    charName: string;
    charAliases?: ReadonlyArray<string> | null;
    userLabel: string;
    userAliases?: ReadonlyArray<string> | null;
    /** 這次請求的訊息（[M#] 照這個排） */
    messages: ReadonlyArray<Message>;
    scenes: ReadonlyArray<MemoryScene>;
    people?: ReadonlyArray<MemoPerson>;
    /** 故事的時鐘（記 storyDateKey） */
    timeOf?: (m: Message) => number;
    /**
     * 行首寫的是哪套曆法（utils/memoryCalendar.ts；模型寫回來的說好那天照它換回公元）。
     * 沒有這個欄位＝照這個角色的世界找；明寫 undefined＝公元（好幾個人一起寫、世界不同時）
     */
    calendar?: MemoryCalendar;
    /** storyDateKey 照誰那邊的鐘（好幾個人的見面各在各的地方：每個人照自己那邊）；不給照 timeOf */
    dayOf?: (m: Message) => number;
    /** 這次附上的已有記事（K 編號照這個排） */
    known?: ReadonlyArray<KnownMemoRef>;
    now?: number;
}

export interface ParsedMemo {
    memo: MemoryMemo;
    /** replaces 對到的那條（已有記事的 id） */
    replacesId?: string;
}

/** 模型寫的 from（"M12"、12）→ 這次請求裡的那則訊息 */
/** 解析時照哪套曆法：明寫了照明寫的（可以是公元），沒寫照這個角色的世界 */
const memoParseCalendar = (ctx: { calendar?: MemoryCalendar }, charId: string | undefined): MemoryCalendar =>
    ('calendar' in ctx ? ctx.calendar : memoryCalendarFor(charId));

function messageOfFrom(raw: unknown, ctx: Pick<MemoParseContext, 'messages'>): Message | undefined {
    const fromRaw = typeof raw === 'string' ? raw.trim() : typeof raw === 'number' ? `M${raw}` : '';
    const fromIdx = /^M?(\d+)$/i.test(fromRaw) ? parseInt(fromRaw.replace(/^M/i, ''), 10) : -1;
    return fromIdx >= 0 && fromIdx < ctx.messages.length ? ctx.messages[fromIdx] : undefined;
}

const timedMessage = (m?: Message): m is Message => !!m && Number.isFinite(m.timestamp) && m.timestamp > 0;

/** 一場裡的那則（或那一場）當來源 */
function sourceOf(scene: MemoryScene | undefined, fromMsg: Message | undefined): MemoSource | undefined {
    if (scene) {
        const source: MemoSource = { kind: scene.kind };
        if (scene.label) source.label = scene.label;
        if (scene.refId) source.refId = scene.refId;
        const msgId = timedMessage(fromMsg) ? fromMsg.id : undefined;
        if (msgId !== undefined && Number.isFinite(msgId) && msgId > 0) source.messageId = msgId;
        return source;
    }
    if (fromMsg && Number.isFinite(fromMsg.id) && fromMsg.id > 0) return { kind: 'chat', messageId: fromMsg.id };
    return undefined;
}

/** K# → 這次附上的那條已有記事 */
function knownOfRef(raw: unknown, known: ReadonlyArray<KnownMemoRef> | undefined): KnownMemoRef | undefined {
    if (typeof raw !== 'string' && typeof raw !== 'number') return undefined;
    if (!known?.length) return undefined;
    const m = /^K?(\d+)$/i.exec(String(raw).trim());
    const idx = m ? parseInt(m[1], 10) : -1;
    return idx >= 0 && idx < known.length ? known[idx] : undefined;
}

/** 模型寫的 todo／due／due_date → 約定（不是要去做的事回 undefined）；anchorDayKey 是答應的那天（公元），calendar 是世界的曆法 */
export function promiseOfItem(item: any, anchorDayKey: string, calendar?: MemoryCalendar): MemoPromise | undefined {
    const state = memoPromiseStateOf(item?.todo);
    if (!state) return undefined;
    const promise: MemoPromise = { state };
    const due = cleanMemoDue(item.due);
    if (due) promise.due = due;
    const dueDateKey = parseDueDateKey(item.due_date ?? item.dueDate, anchorDayKey, calendar);
    if (dueDateKey && dueDateKey >= anchorDayKey) promise.dueDateKey = dueDateKey;
    return promise;
}

function sceneOfItem(item: any, ctx: Pick<MemoParseContext, 'scenes'>, viaMessage?: Message): MemoryScene | undefined {
    const raw = item?.scene;
    const idx = raw === undefined || raw === null ? 0 : parseInt((/(\d+)/.exec(String(raw)) || [])[1] || '0', 10);
    const byIndex = idx > 0 ? ctx.scenes.find(sc => sc.index === idx) : undefined;
    if (byIndex) return byIndex;
    if (viaMessage) {
        const hit = ctx.scenes.find(sc => sc.messages.includes(viaMessage));
        if (hit) return hit;
    }
    return ctx.scenes.length === 1 ? ctx.scenes[0] : undefined;
}

/** 從模型回覆裡讀出記事（不是記事的項目略過）；時間、來源、提到的人在這裡照本機原文回填 */
export function parseMemoItems(items: ReadonlyArray<any>, ctx: MemoParseContext): ParsedMemo[] {
    const now = ctx.now ?? Date.now();
    const selfKeys = new Set([ctx.charName, ...(ctx.charAliases || []), '我', '自己', '我自己'].map(personKey).filter(Boolean));
    const userKeys = new Set([ctx.userLabel, ...(ctx.userAliases || []), '你', '用戶', '用户'].map(personKey).filter(Boolean));
    const out: ParsedMemo[] = [];
    const seen = new Set<string>();

    const resolveName = (raw: unknown): { subject: MemoSubject; id?: string; name?: string } | null => {
        const name = typeof raw === 'string' ? raw.trim().slice(0, 40) : '';
        if (!name) return null;
        const key = personKey(name);
        if (selfKeys.has(key)) return { subject: 'self' };
        if (userKeys.has(key)) return { subject: 'user' };
        const hit = ctx.people?.length ? matchPerson(name, ctx.people) : null;
        if (hit) return hit.id === ctx.charId ? { subject: 'self' } : { subject: 'other', id: hit.id };
        return { subject: 'other', name };
    };

    for (const item of items) {
        if (!isMemoItem(item)) continue;
        const text = cleanMemoText(item.memo);
        if (Array.from(memoKey(text)).length < 2) continue;
        const key = memoKey(text);
        if (seen.has(key)) continue;

        const fromMsg = messageOfFrom(item.from, ctx);
        const scene = sceneOfItem(item, ctx, fromMsg);

        const aboutIds: string[] = [];
        const aboutNames: string[] = [];
        const addPerson = (p: { id?: string; name?: string } | null) => {
            if (!p) return;
            if (p.id && !aboutIds.includes(p.id)) aboutIds.push(p.id);
            else if (p.name && !aboutNames.some(n => personKey(n) === personKey(p.name))) aboutNames.push(p.name);
        };
        const main = resolveName(item.about);
        let kind = memoKindOf(item.kind);
        let subject: MemoSubject;
        if (main) {
            subject = main.subject;
            if (main.subject === 'other') addPerson(main);
        } else if (kind === 'thought' || /^我/.test(text)) {
            subject = 'self';
        } else if ([ctx.userLabel, ...(ctx.userAliases || [])].some(n => n && text.includes(n))) {
            subject = 'user';
        } else {
            subject = 'other';
        }
        if (kind === 'thought') subject = 'self';
        if (Array.isArray(item.people)) {
            for (const raw of item.people) {
                const p = resolveName(raw);
                if (p && p.subject === 'other') addPerson(p);
                if (aboutIds.length + aboutNames.length >= 8) break;
            }
        }
        if (kind === 'people' && subject === 'self') kind = 'past';
        // 帶了 todo 的就是要去做的約定（模型把種類寫歪了也收回來；自己想到的不算答應）
        if (kind !== 'thought' && memoPromiseStateOf(item.todo)) kind = 'promise';

        const sceneMsgs = (scene?.messages || []).filter(timedMessage);
        const anchor = timedMessage(fromMsg) ? fromMsg : sceneMsgs[sceneMsgs.length - 1] || [...ctx.messages].reverse().find(timedMessage);
        const at = anchor ? anchor.timestamp : (scene?.end || scene?.start || now);

        const memo: MemoryMemo = {
            id: newMemoId(),
            charId: ctx.charId,
            text,
            kind,
            subject,
            at,
            status: 'active',
            origin: 'extraction',
            createdAt: now,
            updatedAt: now,
        };
        if (aboutIds.length) memo.aboutIds = aboutIds;
        if (aboutNames.length) memo.aboutNames = aboutNames;
        const dayOf = ctx.dayOf ?? ctx.timeOf;
        if (anchor && dayOf) memo.storyDateKey = getLocalDateKey(new Date(dayOf(anchor)));
        const source = sourceOf(scene, fromMsg);
        if (source) memo.source = source;
        if (kind === 'promise') {
            const promise = promiseOfItem(item, memo.storyDateKey || getLocalDateKey(new Date(at)), memoParseCalendar(ctx, ctx.charId));
            if (promise) {
                if (promise.state !== 'pending') {
                    promise.settledAt = at;
                    if (memo.storyDateKey) promise.settledDateKey = memo.storyDateKey;
                    if (source) promise.settledSource = { ...source };
                    promise.settledBy = 'ai';
                }
                memo.promise = promise;
            }
        }

        const replacesId = typeof item.replaces === 'string' ? knownOfRef(item.replaces, ctx.known)?.id : undefined;
        seen.add(key);
        out.push(replacesId ? { memo, replacesId } : { memo });
    }
    return out;
}

// ─── 約定的狀態更新（已經記得的那條做到了、沒做成、改時間） ─

/** 一條「已經記得的約定」的狀態更新（還沒套上去；存的時候 applyMemoStateUpdate） */
export interface MemoStateUpdate {
    memoId: string;
    state: MemoPromiseState;
    /** 改時間：說好什麼時候（只有 pending） */
    due?: string;
    dueDateKey?: string;
    /** 做到／沒做成那一則的時刻（現實） */
    at?: number;
    /** 那一刻在故事裡是哪天 */
    dateKey?: string;
    source?: MemoSource;
    /** 補齊過往那一次（撤回時改回去） */
    runId?: string;
}

const STATE_UPDATE_KEYS: [string, MemoPromiseState][] = [['done', 'done'], ['dropped', 'dropped'], ['pending', 'pending']];

/** 回覆裡的狀態更新項：{"done": "K3"}、{"dropped": "K3"}、{"pending": "K3"}（不是記事，也不是記憶） */
export const isMemoStateItem = (item: any): boolean =>
    !!item && typeof item === 'object' && !isMemoItem(item) && STATE_UPDATE_KEYS.some(([k]) => typeof item[k] === 'string' || typeof item[k] === 'number');

/** 讀出已經記得的約定的狀態更新；K# 對不到、同一條寫了好幾次的只留最後一次 */
export function parseMemoStateUpdates(
    items: ReadonlyArray<any>,
    ctx: Pick<MemoParseContext, 'messages' | 'scenes' | 'timeOf' | 'known'> & { charId?: string; calendar?: MemoryCalendar },
): MemoStateUpdate[] {
    const byId = new Map<string, MemoStateUpdate>();
    for (const item of items) {
        if (!isMemoStateItem(item)) continue;
        const hit = STATE_UPDATE_KEYS.find(([k]) => typeof item[k] === 'string' || typeof item[k] === 'number');
        if (!hit) continue;
        const ref = knownOfRef(item[hit[0]], ctx.known);
        if (!ref) continue;
        const update: MemoStateUpdate = { memoId: ref.id, state: hit[1] };
        const fromMsg = messageOfFrom(item.from, ctx);
        const scene = sceneOfItem(item, ctx, fromMsg);
        const sceneMsgs = (scene?.messages || []).filter(timedMessage);
        const anchor = timedMessage(fromMsg) ? fromMsg : sceneMsgs[sceneMsgs.length - 1];
        const dayKey = anchor ? getLocalDateKey(new Date(ctx.timeOf ? ctx.timeOf(anchor) : anchor.timestamp)) : undefined;
        if (anchor) update.at = anchor.timestamp;
        if (hit[1] === 'pending') {
            const due = cleanMemoDue(item.due);
            if (due) update.due = due;
            const dueDateKey = parseDueDateKey(item.due_date ?? item.dueDate, dayKey, memoParseCalendar(ctx, ctx.charId ?? ref.ownerId));
            if (dueDateKey && (!dayKey || dueDateKey >= dayKey)) update.dueDateKey = dueDateKey;
        } else {
            if (anchor && ctx.timeOf && dayKey) update.dateKey = dayKey;
            const source = sourceOf(scene, fromMsg);
            if (source) update.source = source;
        }
        byId.delete(ref.id);
        byId.set(ref.id, update);
    }
    return [...byId.values()];
}

/**
 * 模型把已經記得的約定又照原句寫了一條、帶 "todo": "做到了"／"沒做成"（沒用 {"done": "K3"}）：
 * 這條新的會被當成重複不存，改成把牆上那條標成做到了、沒做成。
 */
export function implicitStateUpdates(parsed: ReadonlyArray<ParsedMemo>, existing: ReadonlyArray<MemoryMemo>): MemoStateUpdate[] {
    const out: MemoStateUpdate[] = [];
    for (const p of parsed) {
        const state = p.memo.promise?.state;
        if (!state || state === 'pending') continue;
        const key = memoKey(p.memo.text);
        const old = existing.find(m => m.status === 'active' && m.charId === p.memo.charId && sameMemoLine(m, p.memo.personaKey)
            && memoKey(m.text) === key && (m.kind === 'promise' || m.promise) && (!m.promise || m.promise.state === 'pending'));
        if (!old || out.some(u => u.memoId === old.id)) continue;
        const u: MemoStateUpdate = { memoId: old.id, state, at: p.memo.promise!.settledAt ?? p.memo.at };
        if (p.memo.promise!.settledDateKey) u.dateKey = p.memo.promise!.settledDateKey;
        if (p.memo.promise!.settledSource) u.source = p.memo.promise!.settledSource;
        out.push(u);
    }
    return out;
}

/**
 * 把一條狀態更新套到那條記事上（模型看出來的）；套不上回 null：
 * 只套還是這樣的約定（種類是約定、或已經有狀態）；做到了、沒做成的不再改（你按的、模型標的都一樣，要改回來你自己按）；
 * 那件事比答應的時候早（補齊過往讀到以前的事）也不套——還沒答應就不會做到。
 */
export function applyMemoStateUpdate(memo: MemoryMemo, update: MemoStateUpdate, now: number): MemoryMemo | null {
    if (memo.id !== update.memoId || memo.status !== 'active') return null;
    if (memo.kind !== 'promise' && !memo.promise) return null;
    const cur = memo.promise;
    if (cur && cur.state !== 'pending') return null;
    if (update.at !== undefined && Number.isFinite(update.at) && Number.isFinite(memo.at) && update.at < memo.at) return null;
    const stamp = (next: MemoPromise): MemoPromise => {
        delete next.runId;
        delete next.before;
        if (update.runId) {
            next.runId = update.runId;
            next.before = cur ? plainPromise(cur) : null;
        }
        return next;
    };
    if (update.state === 'pending') {
        const next: MemoPromise = { ...(cur || {}), state: 'pending' };
        if (update.due) next.due = update.due;
        if (update.dueDateKey) next.dueDateKey = update.dueDateKey;
        if (cur && next.due === cur.due && next.dueDateKey === cur.dueDateKey) return null;
        return { ...memo, kind: 'promise', promise: stamp(next), updatedAt: now };
    }
    const next: MemoPromise = { ...(cur || {}), state: update.state, settledAt: update.at ?? now, settledBy: 'ai' };
    if (update.dateKey) next.settledDateKey = update.dateKey; else delete next.settledDateKey;
    if (update.source) next.settledSource = update.source; else delete next.settledSource;
    return { ...memo, kind: 'promise', promise: stamp(next), updatedAt: now };
}

const plainPromise = (p: MemoPromise): Omit<MemoPromise, 'runId' | 'before'> => {
    const { runId: _r, before: _b, ...rest } = p;
    return { ...rest };
};

/** 撤回補齊過往那一次：那一次改了狀態的約定改回原本的樣子（沒有那一次的記號回 null） */
export function undoMemoPromiseRun(memo: MemoryMemo, runId: string, now: number): MemoryMemo | null {
    if (memo.promise?.runId !== runId) return null;
    const out: MemoryMemo = { ...memo, updatedAt: now };
    const before = memo.promise.before;
    if (before) out.promise = { ...before }; else delete out.promise;
    return out;
}

/** 你自己改約定的狀態（牆上的按鈕、手寫）：做到了、沒做成記在 at 那一刻；改回還沒做到就清掉做到的紀錄 */
export function setMemoPromiseState(
    memo: MemoryMemo,
    state: MemoPromiseState | null,
    opts: { now: number; at?: number; dateKey?: string; source?: MemoSource; due?: string; dueDateKey?: string },
): MemoryMemo {
    const out: MemoryMemo = { ...memo, updatedAt: opts.now };
    if (state === null) {
        delete out.promise;
        return out;
    }
    const base: MemoPromise = { state };
    if (memo.promise?.calendarEventId) base.calendarEventId = memo.promise.calendarEventId;
    const due = opts.due !== undefined ? cleanMemoDue(opts.due) : memo.promise?.due;
    const dueDateKey = opts.dueDateKey !== undefined ? opts.dueDateKey : memo.promise?.dueDateKey;
    if (due) base.due = due;
    if (dueDateKey) base.dueDateKey = dueDateKey;
    if (state !== 'pending') {
        const same = memo.promise?.state === state;
        base.settledAt = same && opts.at === undefined ? memo.promise!.settledAt ?? opts.now : opts.at ?? opts.now;
        const dateKey = same && opts.at === undefined && opts.dateKey === undefined ? memo.promise?.settledDateKey : opts.dateKey;
        if (dateKey) base.settledDateKey = dateKey;
        const source = same && !opts.source ? memo.promise?.settledSource : opts.source;
        if (source) base.settledSource = source;
        base.settledBy = same && !opts.source && opts.at === undefined ? memo.promise?.settledBy || 'manual' : 'manual';
    }
    out.kind = 'promise';
    out.promise = base;
    return out;
}


// ─── 存之前的本機查重 ──────────────────────────────────

/** 跟已有的（同一個角色、同一條線、還是這樣的）一模一樣就不存 */
export function dropKnownDuplicates(parsed: ReadonlyArray<ParsedMemo>, existing: ReadonlyArray<MemoryMemo>): ParsedMemo[] {
    const keysByLine = new Map<string, Set<string>>();
    // 補齊過往（origin 'backfill'）讀的是以前的事：跟已經被換掉的那幾條一樣也不再寫（不然舊的樣子又回到牆上）
    const lineKeys = (charId: string, personaKey: string | undefined, withChanged: boolean) => {
        const k = `${charId}::${personaKey || ''}::${withChanged ? 'all' : 'active'}`;
        let set = keysByLine.get(k);
        if (!set) {
            set = new Set(existing
                .filter(m => m.charId === charId && (withChanged || m.status === 'active') && sameMemoLine(m, personaKey))
                .map(m => memoKey(m.text)));
            keysByLine.set(k, set);
        }
        return set;
    };
    const out: ParsedMemo[] = [];
    for (const p of parsed) {
        const backfill = p.memo.origin === 'backfill';
        const key = memoKey(p.memo.text);
        if (lineKeys(p.memo.charId, p.memo.personaKey, backfill).has(key)) continue;
        // 這一批裡自己重複的：兩種清單都記上
        lineKeys(p.memo.charId, p.memo.personaKey, false).add(key);
        lineKeys(p.memo.charId, p.memo.personaKey, true).add(key);
        out.push(p);
    }
    return out;
}

/**
 * 換掉一條舊的時，誰才是現在的樣子（補齊過往讀的是以前的事，plans/memory-memos.md 第 3 批）：
 * 新寫的那件事比舊的那條早（`at` 比較小），舊的那條才是後來的樣子——新的這條掛在它底下當「以前」，舊的不動。
 * 手寫的一律算現在的。
 */
export function replacedIsNewer(next: Pick<MemoryMemo, 'at' | 'origin'>, old: Pick<MemoryMemo, 'at'>): boolean {
    return next.origin !== 'manual' && Number.isFinite(next.at) && Number.isFinite(old.at) && next.at < old.at;
}

/** 向量相似度到這裡、又是同一個人的同一種事，當成同一條 */
export const MEMO_VECTOR_DUP = 0.95;

// ─── 召回挑選 ──────────────────────────────────────────

export const MEMO_RECALL_MATCH_MAX = 8;
export const MEMO_RECALL_PERSON_EACH = 3;
export const MEMO_RECALL_PERSON_MAX = 6;
export const MEMO_RECALL_PINNED_MAX = 8;
export const MEMO_RECALL_RECENT_MAX = 3;
export const MEMO_RECALL_RECENT_DAYS = 3;
export const MEMO_RECALL_MAX = 16;
/** 這條線還沒做到的約定最多帶幾條（快到、過了說好時間的先） */
export const MEMO_RECALL_PROMISE_MAX = 6;
/** 別張身份卡那邊記下、提到現在這張卡的最多帶幾條（2026-12-30，跟記憶的 PERSONA_MENTION_MAX 同一個意思） */
export const MEMO_RECALL_PERSONA_MAX = 3;
/** 向量相似度到這裡才算跟這一輪有關 */
export const MEMO_MATCH_MIN_COS = 0.5;

export type MemoRecallWhy = 'pinned' | 'promise' | 'person' | 'match' | 'recent';

export interface MemoRecallInput {
    memos: ReadonlyArray<MemoryMemo>;
    /** memoId → 向量（只放跟這次查詢同一個模型、同維度的） */
    vectors?: ReadonlyMap<string, ArrayLike<number>>;
    queryVectors?: ReadonlyArray<ArrayLike<number>>;
    queryTexts: ReadonlyArray<string>;
    /** 這一輪提到的人 */
    mentionedIds?: ReadonlyArray<string>;
    /** 現在這條線（沒有＝主線） */
    personaKey?: string;
    /** 關鍵字比對時拿掉的名字（你、角色自己） */
    names?: ReadonlyArray<string>;
    now: number;
    /** 故事裡的今天（約定照它排快到、過了；沒給照現實的今天） */
    todayKey?: string;
    /** 現在這張身份卡的名字與別名：別張卡那邊記下、提到這張卡的保底帶幾條（角色只認識一張卡時不給） */
    personaNames?: ReadonlyArray<string>;
}

export interface MemoRecallPick {
    memo: MemoryMemo;
    why: MemoRecallWhy;
}

function cosine(a: ArrayLike<number>, b: ArrayLike<number>): number {
    if (a.length !== b.length || a.length === 0) return 0;
    let dot = 0, na = 0, nb = 0;
    for (let i = 0; i < a.length; i++) { dot += a[i] * b[i]; na += a[i] * a[i]; nb += b[i] * b[i]; }
    return na > 0 && nb > 0 ? dot / Math.sqrt(na * nb) : 0;
}

/** 這一輪要帶哪幾條記事（四條來源合起來去重，照日期由舊到新） */
export function selectMemosForRecall(input: MemoRecallInput): MemoRecallPick[] {
    const active = input.memos.filter(m => m.status === 'active');
    if (active.length === 0) return [];
    const picked = new Map<string, MemoRecallPick>();
    const keys = new Set<string>();
    const add = (memo: MemoryMemo, why: MemoRecallWhy) => {
        if (picked.has(memo.id) || picked.size >= MEMO_RECALL_MAX) return;
        const key = memoKey(memo.text);
        if (keys.has(key)) return;
        keys.add(key);
        picked.set(memo.id, { memo, why });
    };
    const newestFirst = (list: MemoryMemo[]) => [...list].sort((a, b) => b.at - a.at);

    // 1. 釘起來的
    newestFirst(active.filter(m => m.pinned)).slice(0, MEMO_RECALL_PINNED_MAX).forEach(m => add(m, 'pinned'));

    // 2. 這條線還沒做到的約定（快到、過了說好時間的先）
    const todayKey = input.todayKey || getLocalDateKey(new Date(input.now));
    active.filter(m => memoPromisePending(m) && sameMemoLine(m, input.personaKey))
        .sort(pendingPromiseOrder(todayKey))
        .slice(0, MEMO_RECALL_PROMISE_MAX)
        .forEach(m => add(m, 'promise'));

    // 3. 照人找
    const mentioned = [...new Set(input.mentionedIds || [])];
    let personCount = 0;
    for (const id of mentioned) {
        if (personCount >= MEMO_RECALL_PERSON_MAX) break;
        const hits = newestFirst(active.filter(m => m.aboutIds?.includes(id))).slice(0, MEMO_RECALL_PERSON_EACH);
        for (const m of hits) {
            if (personCount >= MEMO_RECALL_PERSON_MAX) break;
            const before = picked.size;
            add(m, 'person');
            if (picked.size > before) personCount++;
        }
    }

    // 3b. 別張卡那邊記下、提到現在這張卡的（角色跟 A 卡聊到 B 卡的事，跟 B 卡聊時要記得是 A 說的；標籤照舊寫是跟誰的）
    if (input.personaNames?.length) {
        const names = [...input.personaNames];
        newestFirst(active.filter(m => !sameMemoLine(m, input.personaKey) && mentionsPersona(m.text, m.aboutNames, names)))
            .slice(0, MEMO_RECALL_PERSONA_MAX)
            .forEach(m => add(m, 'person'));
    }

    // 4. 跟這一輪有關的
    const hay = bigramHay(input.queryTexts, input.names);
    const queryVectors = input.queryVectors || [];
    const scored: { m: MemoryMemo; score: number }[] = [];
    for (const m of active) {
        const vec = input.vectors?.get(m.id);
        let cos = 0;
        if (vec) for (const q of queryVectors) cos = Math.max(cos, cosine(vec, q));
        const kw = memoKeywordOverlap(m.text, hay, input.names);
        const kwHit = kw.hits >= 2 && kw.ratio >= 0.25;
        if (cos < MEMO_MATCH_MIN_COS && !kwHit) continue;
        scored.push({ m, score: cos + (kwHit ? 0.3 * kw.ratio + 0.1 : 0) });
    }
    scored.sort((a, b) => b.score - a.score || b.m.at - a.m.at);
    let matchCount = 0;
    for (const s of scored) {
        if (matchCount >= MEMO_RECALL_MATCH_MAX) break;
        const before = picked.size;
        add(s.m, 'match');
        if (picked.size > before) matchCount++;
    }

    // 5. 最近記下的（現在這條線）
    const since = input.now - MEMO_RECALL_RECENT_DAYS * 24 * 60 * 60 * 1000;
    newestFirst(active.filter(m => sameMemoLine(m, input.personaKey) && m.at >= since))
        .slice(0, MEMO_RECALL_RECENT_MAX)
        .forEach(m => add(m, 'recent'));

    return [...picked.values()].sort((a, b) => a.memo.at - b.memo.at);
}

// ─── 召回那一段 ────────────────────────────────────────

export interface MemoBlockOptions {
    /** 找「以前是這樣」用的全部記事（含 changed） */
    all?: ReadonlyArray<MemoryMemo>;
    /** 一條記事的時刻換成故事裡的時刻（沒給照現實） */
    storyAt?: (memo: MemoryMemo) => number;
    /** 故事裡的現在 */
    now: number;
    /** 別條線的記事標什麼（同一條線回空字串） */
    lineLabel?: (memo: MemoryMemo) => string;
    /** 故事裡的今天（約定過了說好的時間沒有；沒給照 now 那天） */
    todayKey?: string;
    /** 角色所在世界的曆法（utils/memoryCalendar.ts）：日期照時間線寫；沒有＝公元 */
    calendar?: MemoryCalendar;
}

export const MEMO_BLOCK_HEADING = '### 你記得的小事（記事牆）';

/** 召回裡的記事那一段；沒有就是空字串（記憶宮殿那段一字不差） */
export function formatMemoBlock(picks: ReadonlyArray<MemoRecallPick>, opts: MemoBlockOptions): string {
    if (picks.length === 0) return '';
    const previousOf = (memo: MemoryMemo) => (opts.all || [])
        .filter(m => m.changedTo === memo.id)
        .sort((a, b) => (b.changedAt || 0) - (a.changedAt || 0))[0];
    const todayKey = opts.todayKey || getLocalDateKey(new Date(opts.now));
    const line = (memo: MemoryMemo) => {
        const at = opts.storyAt ? opts.storyAt(memo) : memo.at;
        const label = opts.lineLabel?.(memo) || '';
        const prev = previousOf(memo);
        const state = memoPromiseText(memo, opts.now, todayKey, opts.calendar);
        return `- [${formatMemoryDateWithDistance(at, opts.now, opts.calendar)}]${label ? ` ${label}` : ''} ${memo.text}${state ? `〔${state}〕` : ''}${prev ? `（以前：${prev.text}）` : ''}${memo.kind === 'thought' ? '〔我想到的〕' : ''}`;
    };
    // 還沒做到的約定另外列在後面、照說好的時間排（plans/memory-memos.md 第 4 批）；沒有的時候一字不差
    const pending = picks.filter(p => memoPromisePending(p.memo)).map(p => p.memo).sort(pendingPromiseOrder(todayKey));
    const rest = picks.filter(p => !memoPromisePending(p.memo)).map(p => p.memo);
    const parts = [
        `${MEMO_BLOCK_HEADING}\n（你自己記下的小事，當背景就好：不用特地提起，也不要一條條複述；聊到相關的事時自然記得就好。前面的日期是那件事的時間，不是你們上次說話的時間。）`,
    ];
    if (rest.length) parts.push(rest.map(line).join('\n'));
    if (pending.length) {
        parts.push(`還沒做到的約定（快到、過了說好時間的在前面；記在心上，時機對了自然去做或提起，不用每次都講）：\n${pending.map(line).join('\n')}`);
    }
    return parts.join('\n');
}

/** 記憶宮殿那段後面接上記事那段（任一邊空的就只回另一邊） */
export function joinMemoBlock(palace: string, memoBlock: string): string {
    if (!memoBlock) return palace;
    if (!palace) return memoBlock;
    return `${palace}\n\n${memoBlock}`;
}

/** 牆上、已有清單用的短日期：今年 M/D，不是今年 YYYY/M/D；calendar 給了照時間線的日子（給模型看的才給） */
export function memoShortDate(ms: number, nowMs: number, calendar?: MemoryCalendar): string {
    const d = new Date(ms);
    const now = new Date(nowMs);
    if (Number.isNaN(d.getTime())) return '';
    const at = memoryWorldYmd({ year: d.getFullYear(), month: d.getMonth() + 1, day: d.getDate() }, calendar);
    const nowYear = memoryWorldYmd({ year: now.getFullYear(), month: now.getMonth() + 1, day: now.getDate() }, calendar).year;
    return at.year === nowYear
        ? `${at.month}/${at.day}`
        : `${at.year}/${at.month}/${at.day}`;
}
