/**
 * 本機使用統計：設定的「使用情況」頁和年度報告共用的資料層（plans/year-review.md 第 1 批）。
 * 照上游 SullyOS 的 utils/usageStats.ts 改寫成 Soren 的存法。
 *
 * 訊息表照主鍵每 5000 個編號分一段，每段存「指紋（行數＋最大編號）＋這段的累加結果」，
 * 整份放在 assets 表的 usage_stats_v1。刷新時只走主鍵核對指紋，變了的段才重讀。
 * 累加結果照「本機日期 × 對象」分格，全都能直接相加，聊天天數、連續天數、最忙的一天在合併後才算。
 *
 * 照 Soren 的存法算（跟上游不一樣的地方）：
 * - 多人見面的副本（date_mirror）不算，正本已經在主角那條線上算過一次。
 * - 演的那場（演戲線程 meet-play:<故事 id>）算見面，對象記成 `s:<故事 id>`，彙總時照故事交回主角。
 * - 角色私聊（pair~A~B）是角色之間說的話，不算你聊的條數，另外記在 pairs（年 × 那一對）。
 * - 隱藏的（演後筆記、隱藏提示、主動消息 1.0 的提示）不算；系統訊息不算條數，只有電話結束標記拿來數通數和時長。
 */

import type { Message } from '../types';
import { DB } from './db';
import { addLocalDays, getLocalDateKey } from './localDate';
import { isPairLineId } from './pairLine';
import { isDateMirror, isMeetingRow, meetingStoryIdOf } from './meetingCastMeta';
import { isPlayThreadId, PLAY_THREAD_PREFIX } from './meetingCast';
import { isBondOpen } from './bond/openState';
import { stripThinkTags } from './thinkTags';
import { applyRegexScripts, REGEX_PLACEMENT } from './meetingPreset/regex';
import type { MeetingRegexScript } from './meetingPreset/types';
import { isLegacyTheaterRow, legacyTheaterBody } from './legacyTheaterMeta';

// ─── 訊息累加 ───

/** 私聊、群聊、見面、電話、彼方，其他歸「其他」。角色私聊不在這裡（不算你聊的）。 */
export type UsageCategory = 'private' | 'group' | 'date' | 'call' | 'vrWorld' | 'other';
export const USAGE_CATEGORIES: UsageCategory[] = ['private', 'group', 'date', 'call', 'vrWorld', 'other'];

type CellField = 'total' | 'user' | 'assistant' | 'userChars' | 'assistantChars'
    | 'image' | 'emoji' | 'voice' | 'calls' | 'callSeconds' | 'openings' | UsageCategory;

/** 一個「日期 × 對象」格子。是 0 的不寫，快取小一點。 */
type UsageCell = Partial<Record<CellField, number>> & { encounterIds?: string[] };

/**
 * 一段（或合併後整表）的累加結果，每一項都能直接相加。
 * 對象鍵：群聊 `g:群 id`、演的那場 `s:故事 id`、其餘 `c:角色 id`。年份鍵是本機時區的公曆年。
 */
export interface UsageStats {
    cells: Record<string, Record<string, UsageCell>>;
    /** 你說話落在 0-23 點的分布 */
    hours: Record<string, number[]>;
    /** 凌晨 0 到 5 點之間鐘點最晚的一次你說話 */
    lateNight: Record<string, { timestamp: number; objectKey: string }>;
    /** 這一年你最早一次說話 */
    firstUserAt: Record<string, number>;
    /** 每個角色第一條私聊（不算系統訊息） */
    firstPrivateAt: Record<string, number>;
    /** 角色私聊：年 → 那一對的線 id → 條數 */
    pairs: Record<string, Record<string, number>>;
}

const SEGMENT_SIZE = 5000;
const PAGE_SIZE = 2000;
export const USAGE_STATS_KEY = 'usage_stats_v1';
/** 每條訊息的算法變了就加一：指紋只看行數和編號，不換版本，舊段會一直沿用舊算法的結果。 */
export const USAGE_CACHE_VERSION = 2;

interface UsageCache {
    version?: number;
    timeZone: string;
    segments: Record<string, { count: number; maxId: number; stats: UsageStats }>;
}

export const emptyUsageStats = (): UsageStats => ({ cells: {}, hours: {}, lateNight: {}, firstUserAt: {}, firstPrivateAt: {}, pairs: {} });

const add = (cell: UsageCell, field: CellField, n = 1) => {
    if (n) cell[field] = (cell[field] ?? 0) + n;
};

/** 這則訊息算不算進統計：隱藏的、副本、沒有時間的都不算。 */
export function countsInUsage(m: Message): boolean {
    if (!Number.isFinite(m.timestamp)) return false;
    // 主動消息 1.0 發出前寫給模型的提示記在你名下，但沒人說過這句話；算進去會多出聊天天數和假的「最晚一次」
    if (m.metadata?.proactiveHint) return false;
    // 演後筆記、隱藏的上下文：不是聊天
    if (m.metadata?.hidden) return false;
    if (m.metadata?.source === 'story_theater_memory') return false;
    // 多人見面的副本，正本在主角那條線上
    if (isDateMirror(m)) return false;
    return true;
}

export function categoryOf(m: Message): UsageCategory {
    if (m.groupId) return 'group';
    if (isMeetingRow(m) || isPlayThreadId(m.charId)) return 'date';
    const source = m.metadata?.source;
    if (source === 'call' || source === 'call-end-popup') return 'call';
    if ((m.type as string) === 'vr_card') return 'vrWorld';
    return 'private';
}

/** 文字訊息的原文；圖片正文不算，雙語訊息只取分隔標記前那半。不是文字訊息回空字串。 */
export function originalText(m: Message): string {
    if (m.type !== 'text' || typeof m.content !== 'string') return '';
    if (/^(blobref:|data:|blob:)/i.test(m.content)) return '';
    const marker = m.content.toLowerCase().indexOf('%%bilingual%%');
    return (marker === -1 ? m.content : m.content.slice(0, marker)).trim();
}

/**
 * 字數只算說出口的話（2026-12-31，Liora：只見過兩三場的角色顯示「說了 250 萬字」）。
 * 見面的原文裡存著狀態欄、裝飾卡片的 HTML、預設的思考鏈，以前整串照算。現在：
 * - 見面（含演的那場）先套那場預設「只改送出」的正則，跟私聊讀見面訊息時看到的同一份（utils/meetingHistoryView.ts），
 *   深度當成很久以前的一則；從劇情搬過來的舊段落只取正文和場景頭。
 * - 再拿掉思考標籤、程式碼區塊、HTML 註解、style／script，標籤本身拿掉、裡面的字留著，
 *   [[…]] 這類動作標記也不算；空白不算字。
 */
export interface UsageTextOptions {
    /** 這則見面訊息要跑的「只改送出」正則；不給＝不跑 */
    meetingScripts?: (m: Message) => MeetingRegexScript[] | undefined;
}

const OLD_MESSAGE_DEPTH = 999;

/** 拿掉不是話的部分，回剩下的字；空白收成一格（英文照它分詞，數字數時不算空白） */
export function stripNonSpeech(text: string): string {
    return stripThinkTags(text)
        .replace(/```[\s\S]*?(?:```|$)/g, ' ')
        .replace(/<!--[\s\S]*?(?:-->|$)/g, ' ')
        .replace(/<(style|script|head|svg)\b[^>]*>[\s\S]*?(?:<\/\1\s*>|$)/gi, ' ')
        .replace(/<\/?[a-zA-Z][\w:-]*(?:\s[^<>]*)?\/?>/g, ' ')
        .replace(/\[\[[^\]\n]{0,300}\]\]/g, ' ')
        .replace(/\s+/g, ' ')
        .trim();
}

/** 這則說出口的字（照上面那套）；不是文字訊息回空字串 */
export function spokenText(m: Message, options: UsageTextOptions = {}): string {
    let text = originalText(m);
    if (!text) return '';
    if (isMeetingRow(m) || isPlayThreadId(m.charId)) {
        if (m.role === 'assistant' && isLegacyTheaterRow(m)) text = legacyTheaterBody(text);
        else {
            const scripts = options.meetingScripts?.(m);
            if (scripts?.length) {
                text = applyRegexScripts(text, scripts, {
                    placement: m.role === 'user' ? REGEX_PLACEMENT.userInput : REGEX_PLACEMENT.aiOutput,
                    stage: 'prompt',
                    depth: OLD_MESSAGE_DEPTH,
                });
            }
        }
    }
    return stripNonSpeech(text);
}

/** 英文、數字一個詞算一個字（不然說英文的角色一個字母算一字，字數比說中文的多好幾倍）；其餘一個字元算一個 */
const LATIN_WORD = /[A-Za-z0-9\u00C0-\u024F]+(?:['’.\-][A-Za-z0-9\u00C0-\u024F]+)*/g;
export function countSpokenChars(text: string): number {
    let words = 0;
    const rest = text.replace(LATIN_WORD, () => { words++; return ' '; }).replace(/\s+/g, '');
    return words + Array.from(rest).length;
}

const textLength = (m: Message, options?: UsageTextOptions) => countSpokenChars(spokenText(m, options));

const msOfDay = (timestamp: number) => timestamp - new Date(timestamp).setHours(0, 0, 0, 0);

/** 這則訊息記在哪個對象底下 */
export function usageObjectKey(m: Message): string {
    if (m.groupId) return `g:${m.groupId}`;
    if (isPlayThreadId(m.charId)) return `s:${m.charId.slice(PLAY_THREAD_PREFIX.length)}`;
    return `c:${m.charId}`;
}

export function addUsageMessage(stats: UsageStats, m: Message, textOptions?: UsageTextOptions) {
    if (!countsInUsage(m)) return;
    const date = new Date(m.timestamp);
    const year = String(date.getFullYear());
    // 角色私聊：角色之間說的話，只記這一對今年說了幾條
    if (!m.groupId && isPairLineId(m.charId)) {
        if (m.role === 'system') return;
        const pairs = (stats.pairs[year] ||= {});
        pairs[m.charId] = (pairs[m.charId] ?? 0) + 1;
        return;
    }
    const dateKey = getLocalDateKey(date);
    const objectKey = usageObjectKey(m);
    const isCallEnd = m.metadata?.source === 'call-end-popup';
    // 系統訊息（分隔線、時間跳轉…）不是誰說的話；電話結束標記只拿來數通數
    if (m.role === 'system' && !isCallEnd) return;
    const cell = ((stats.cells[dateKey] ||= {})[objectKey] ||= {});
    if (isCallEnd) {
        add(cell, 'calls');
        const seconds = Number(m.metadata?.durationSec);
        if (Number.isFinite(seconds) && seconds > 0) add(cell, 'callSeconds', Math.round(seconds));
        return;
    }
    const category = categoryOf(m);
    const chars = textLength(m, textOptions);
    add(cell, 'total');
    add(cell, category);
    if (m.role === 'user') { add(cell, 'user'); add(cell, 'userChars', chars); }
    if (m.role === 'assistant') { add(cell, 'assistant'); add(cell, 'assistantChars', chars); }
    if (m.type === 'image' || m.type === 'emoji' || m.type === 'voice') add(cell, m.type);
    // 見面照故事算場次；沒有故事 id 的舊資料數開場
    if (category === 'date') {
        const storyId = meetingStoryIdOf(m) ?? (isPlayThreadId(m.charId) ? m.charId.slice(PLAY_THREAD_PREFIX.length) : undefined);
        if (storyId) {
            if (!cell.encounterIds?.includes(storyId)) (cell.encounterIds ||= []).push(storyId);
        } else if (m.metadata?.isOpening === true) add(cell, 'openings');
    }
    if (category === 'private') {
        const first = stats.firstPrivateAt[m.charId];
        if (first === undefined || m.timestamp < first) stats.firstPrivateAt[m.charId] = m.timestamp;
    }
    if (m.role === 'user') {
        (stats.hours[year] ||= new Array(24).fill(0))[date.getHours()]++;
        const first = stats.firstUserAt[year];
        if (first === undefined || m.timestamp < first) stats.firstUserAt[year] = m.timestamp;
        if (date.getHours() < 5) offerLateNight(stats, year, { timestamp: m.timestamp, objectKey });
    }
}

function offerLateNight(stats: UsageStats, year: string, candidate: { timestamp: number; objectKey: string }) {
    const current = stats.lateNight[year];
    if (!current || msOfDay(candidate.timestamp) > msOfDay(current.timestamp)) stats.lateNight[year] = candidate;
}

export function mergeUsageStats(target: UsageStats, source: UsageStats) {
    for (const [dateKey, objects] of Object.entries(source.cells)) {
        const day = (target.cells[dateKey] ||= {});
        for (const [objectKey, cell] of Object.entries(objects)) {
            const into = (day[objectKey] ||= {});
            for (const [field, value] of Object.entries(cell)) {
                if (field === 'encounterIds') {
                    for (const id of value as string[]) if (!into.encounterIds?.includes(id)) (into.encounterIds ||= []).push(id);
                } else add(into, field as CellField, value as number);
            }
        }
    }
    for (const [year, hours] of Object.entries(source.hours)) {
        const into = (target.hours[year] ||= new Array(24).fill(0));
        hours.forEach((n, hour) => { into[hour] += n; });
    }
    for (const [year, candidate] of Object.entries(source.lateNight)) offerLateNight(target, year, candidate);
    for (const [year, at] of Object.entries(source.firstUserAt)) {
        if (target.firstUserAt[year] === undefined || at < target.firstUserAt[year]) target.firstUserAt[year] = at;
    }
    for (const [charId, at] of Object.entries(source.firstPrivateAt)) {
        if (target.firstPrivateAt[charId] === undefined || at < target.firstPrivateAt[charId]) target.firstPrivateAt[charId] = at;
    }
    for (const [year, pairs] of Object.entries(source.pairs || {})) {
        const into = (target.pairs[year] ||= {});
        for (const [pairId, n] of Object.entries(pairs)) into[pairId] = (into[pairId] ?? 0) + n;
    }
}

/**
 * 見面訊息照哪份預設的正則：訊息上寫的 datePresetName ＞ 同一場前面寫過的 ＞ 那個角色現在的見面預設。
 * 跟 meetingScriptsResolver 同一套，只是邊掃邊記（統計一頁一頁讀，拿不到整場）。讀不到預設就不跑正則。
 */
export async function loadUsageTextOptions(): Promise<UsageTextOptions> {
    try {
        const [presets, characters, profile, { resolveDatePresetId }] = await Promise.all([
            DB.getMeetingPresets(), DB.getAllCharacters(), DB.getUserProfile(), import('./presetBinding'),
        ]);
        if (!presets.length) return {};
        const byName = (name: string) => presets.find(p => p.doc?.name === name || p.name === name);
        const exists = (id: string) => presets.some(p => p.id === id);
        const chars = new Map(characters.map(c => [c.id, c]));
        const storyPreset = new Map<string, string>();
        const fallback = new Map<string, MeetingRegexScript[] | undefined>();
        const fallbackFor = (charId: string) => {
            if (!fallback.has(charId)) {
                const char = chars.get(charId);
                const id = char ? resolveDatePresetId(char, profile || {}, exists) : undefined;
                fallback.set(charId, id ? presets.find(p => p.id === id)?.doc?.regexScripts : undefined);
            }
            return fallback.get(charId);
        };
        return {
            meetingScripts: m => {
                const own = typeof m.metadata?.datePresetName === 'string' ? m.metadata.datePresetName : '';
                const storyId = meetingStoryIdOf(m) ?? (isPlayThreadId(m.charId) ? m.charId.slice(PLAY_THREAD_PREFIX.length) : undefined);
                if (own && storyId) storyPreset.set(storyId, own);
                const name = own || (storyId ? storyPreset.get(storyId) : undefined);
                const record = name ? byName(name) : undefined;
                if (record) return record.doc?.regexScripts;
                return isPlayThreadId(m.charId) ? undefined : fallbackFor(m.charId);
            },
        };
    } catch {
        return {};
    }
}

const currentTimeZone = () => Intl.DateTimeFormat().resolvedOptions().timeZone || '';

async function readCache(): Promise<UsageCache | null> {
    try {
        const raw = await DB.getAsset(USAGE_STATS_KEY);
        const cache = raw ? JSON.parse(raw) as UsageCache : null;
        return cache && typeof cache.segments === 'object' ? cache : null;
    } catch {
        return null;
    }
}

function mergeSegments(cache: UsageCache): UsageStats {
    const merged = emptyUsageStats();
    for (const segment of Object.values(cache.segments)) mergeUsageStats(merged, segment.stats);
    return merged;
}

/** 讀上次存下的結果，馬上能用；沒有快取回 null。不核對過期沒有，核對交給 refreshUsageStats。 */
export async function readCachedUsageStats(): Promise<UsageStats | null> {
    const cache = await readCache();
    if (!cache || cache.version !== USAGE_CACHE_VERSION || cache.timeZone !== currentTimeZone()) return null;
    return mergeSegments(cache);
}

/**
 * 核對各段指紋，只重讀變了的段，存回快取並回整份結果。
 * force、時區變了或算法換了版本就丟掉快取整表重掃。rowsRead 是這次真的讀出來的訊息行數。
 * 原地改的舊訊息不改指紋，發現不了，要靠 force 重算。
 */
export async function refreshUsageStats(options: {
    force?: boolean;
    onProgress?: (progress: { read: number; total: number }) => void;
    signal?: AbortSignal;
} = {}): Promise<{ stats: UsageStats; rowsRead: number }> {
    const timeZone = currentTimeZone();
    const cached = options.force ? null : await readCache();
    const reusable = cached && cached.version === USAGE_CACHE_VERSION && cached.timeZone === timeZone ? cached.segments : {};
    const fingerprints = await DB.getMessageSegmentFingerprints(SEGMENT_SIZE);
    const next: UsageCache = { version: USAGE_CACHE_VERSION, timeZone, segments: {} };
    const stale = fingerprints.filter(f => {
        const old = reusable[f.segment];
        if (old && old.count === f.count && old.maxId === f.maxId) {
            next.segments[f.segment] = old;
            return false;
        }
        return true;
    });
    const total = stale.reduce((sum, f) => sum + f.count, 0);
    const textOptions = stale.length ? await loadUsageTextOptions() : {};
    let read = 0;
    options.onProgress?.({ read, total });
    for (const { segment } of stale) {
        const stats = emptyUsageStats();
        const end = (segment + 1) * SEGMENT_SIZE;
        let after = segment * SEGMENT_SIZE - 1;
        let count = 0;
        for (;;) {
            if (options.signal?.aborted) throw new DOMException('aborted', 'AbortError');
            const page = await DB.getMessagesInIdRange(after, end, PAGE_SIZE);
            for (const message of page) addUsageMessage(stats, message, textOptions);
            count += page.length;
            read += page.length;
            if (page.length) after = page[page.length - 1].id;
            options.onProgress?.({ read, total: Math.max(total, read) });
            if (page.length < PAGE_SIZE) break;
            // 頁與頁之間讓出主執行緒，畫面才刷得了進度
            await new Promise(resolve => setTimeout(resolve, 0));
        }
        // 指紋取自真的讀到的行：核對之後又寫進新訊息，下次會再對不上、再讀一遍
        if (count) next.segments[segment] = { count, maxId: after, stats };
    }
    await DB.saveAsset(USAGE_STATS_KEY, JSON.stringify(next));
    return { stats: mergeSegments(next), rowsRead: read };
}

// ─── 彙總 ───

export interface UsageObjectSummary {
    /** 群聊是 group，其餘是 character；刪掉的角色照常出現，由畫面決定怎麼顯示 */
    kind: 'character' | 'group';
    id: string;
    messages: number;
    /** 你和角色的字數合計 */
    chars: number;
    /** 你對這個對象說過話的日期數 */
    chatDays: number;
    encounters: number;
    calls: number;
    callSeconds: number;
    /** 第一條私聊的時間，不受時間範圍影響；群聊是 null */
    firstPrivateAt: number | null;
}

export interface UsageSummary {
    /** 有訊息的年份，由小到大 */
    years: number[];
    messages: number;
    userMessages: number;
    userChars: number;
    assistantChars: number;
    categories: Record<UsageCategory, number>;
    /** 電話：通數與總秒數（從結束標記算；沒有結束標記的舊電話數不到） */
    calls: number;
    callSeconds: number;
    /** 見面：場數（照故事） */
    encounters: number;
    image: number;
    emoji: number;
    voice: number;
    /** 你說過話的日期數 */
    chatDays: number;
    longestStreak: number;
    busiestDay: { date: string; messages: number } | null;
    /** 你說話在 0-23 點的分布 */
    hours: number[];
    latestNight: { timestamp: number; kind: 'character' | 'group'; id: string } | null;
    firstUserMessageAt: number | null;
    /** 照條數由多到少 */
    objects: UsageObjectSummary[];
    /** 角色私聊：那一對的線 id → 條數，照條數由多到少 */
    pairs: { pairId: string; messages: number }[];
    pairMessages: number;
}

export interface SummarizeOptions {
    /** 演的那場：故事 id → 主角的角色 id；照它把 `s:` 的對象併回主角 */
    storyHost?: Record<string, string>;
}

function resolveObjectKey(key: string, options: SummarizeOptions): { kind: 'character' | 'group'; id: string } {
    if (key.startsWith('g:')) return { kind: 'group', id: key.slice(2) };
    if (key.startsWith('s:')) {
        const host = options.storyHost?.[key.slice(2)];
        return { kind: 'character', id: host ?? key.slice(2) };
    }
    return { kind: 'character', id: key.slice(2) };
}

/** 全部時間傳 'all'，某一年傳年份數字。 */
export function summarizeUsage(stats: UsageStats, range: 'all' | number, options: SummarizeOptions = {}): UsageSummary {
    const inRange = (year: string | number) => range === 'all' || Number(year) === range;
    const categories = Object.fromEntries(USAGE_CATEGORIES.map(c => [c, 0])) as Record<UsageCategory, number>;
    const summary: UsageSummary = {
        years: [], messages: 0, userMessages: 0, userChars: 0, assistantChars: 0,
        categories, calls: 0, callSeconds: 0, encounters: 0, image: 0, emoji: 0, voice: 0,
        chatDays: 0, longestStreak: 0, busiestDay: null,
        hours: new Array(24).fill(0),
        latestNight: null, firstUserMessageAt: null, objects: [], pairs: [], pairMessages: 0,
    };
    const years = new Set<number>();
    const userDays: string[] = [];
    const encounterIds = new Set<string>();
    let openings = 0;
    const objects = new Map<string, UsageObjectSummary & { encounterIds: Set<string>; openings: number; userDays: Set<string> }>();
    for (const [dateKey, cells] of Object.entries(stats.cells)) {
        const year = Number(dateKey.slice(0, 4));
        let dayTotal = 0;
        let userSpoke = false;
        let any = false;
        for (const [objectKey, cell] of Object.entries(cells)) {
            if ((cell.total ?? 0) > 0 || (cell.calls ?? 0) > 0) any = true;
            if (!inRange(year)) continue;
            const total = cell.total ?? 0;
            dayTotal += total;
            summary.userMessages += cell.user ?? 0;
            summary.userChars += cell.userChars ?? 0;
            summary.assistantChars += cell.assistantChars ?? 0;
            summary.calls += cell.calls ?? 0;
            summary.callSeconds += cell.callSeconds ?? 0;
            summary.image += cell.image ?? 0;
            summary.emoji += cell.emoji ?? 0;
            summary.voice += cell.voice ?? 0;
            openings += cell.openings ?? 0;
            cell.encounterIds?.forEach(id => encounterIds.add(id));
            for (const c of USAGE_CATEGORIES) categories[c] += cell[c] ?? 0;
            if (cell.user) userSpoke = true;
            const { kind, id } = resolveObjectKey(objectKey, options);
            const mapKey = `${kind}:${id}`;
            let object = objects.get(mapKey);
            if (!object) {
                object = {
                    kind, id, messages: 0, chars: 0, chatDays: 0, encounters: 0, calls: 0, callSeconds: 0,
                    firstPrivateAt: kind === 'character' ? stats.firstPrivateAt[id] ?? null : null,
                    encounterIds: new Set(), openings: 0, userDays: new Set(),
                };
                objects.set(mapKey, object);
            }
            object.messages += total;
            object.chars += (cell.userChars ?? 0) + (cell.assistantChars ?? 0);
            if (cell.user) object.userDays.add(dateKey);
            object.calls += cell.calls ?? 0;
            object.callSeconds += cell.callSeconds ?? 0;
            object.openings += cell.openings ?? 0;
            cell.encounterIds?.forEach(eid => object!.encounterIds.add(eid));
        }
        if (any) years.add(year);
        if (!inRange(year)) continue;
        summary.messages += dayTotal;
        if (userSpoke) userDays.push(dateKey);
        const best = summary.busiestDay;
        // 條數一樣取比較早的那天，結果不隨走訪順序變
        if (dayTotal > 0 && (!best || dayTotal > best.messages || (dayTotal === best.messages && dateKey < best.date))) {
            summary.busiestDay = { date: dateKey, messages: dayTotal };
        }
    }
    for (const year of Object.keys(stats.pairs || {})) years.add(Number(year));
    summary.years = [...years].sort((a, b) => a - b);
    summary.encounters = encounterIds.size + openings;
    summary.chatDays = userDays.length;
    userDays.sort();
    let streak = 0;
    userDays.forEach((day, i) => {
        streak = i > 0 && addLocalDays(userDays[i - 1], 1) === day ? streak + 1 : 1;
        summary.longestStreak = Math.max(summary.longestStreak, streak);
    });
    for (const [year, hours] of Object.entries(stats.hours)) {
        if (inRange(year)) hours.forEach((n, hour) => { summary.hours[hour] += n; });
    }
    let night: { timestamp: number; objectKey: string } | null = null;
    for (const [year, candidate] of Object.entries(stats.lateNight)) {
        if (inRange(year) && (!night || msOfDay(candidate.timestamp) > msOfDay(night.timestamp))) night = candidate;
    }
    summary.latestNight = night ? { timestamp: night.timestamp, ...resolveObjectKey(night.objectKey, options) } : null;
    for (const [year, at] of Object.entries(stats.firstUserAt)) {
        if (inRange(year) && (summary.firstUserMessageAt === null || at < summary.firstUserMessageAt)) summary.firstUserMessageAt = at;
    }
    summary.objects = [...objects.values()]
        .map(({ encounterIds: ids, openings: opens, userDays: days, ...object }) => ({ ...object, chatDays: days.size, encounters: ids.size + opens }))
        .filter(o => o.messages > 0 || o.calls > 0)
        .sort((a, b) => b.messages - a.messages);
    const pairTotals = new Map<string, number>();
    for (const [year, pairs] of Object.entries(stats.pairs || {})) {
        if (!inRange(year)) continue;
        for (const [pairId, n] of Object.entries(pairs)) pairTotals.set(pairId, (pairTotals.get(pairId) ?? 0) + n);
    }
    summary.pairs = [...pairTotals.entries()].map(([pairId, messages]) => ({ pairId, messages })).sort((a, b) => b.messages - a.messages);
    summary.pairMessages = summary.pairs.reduce((sum, p) => sum + p.messages, 0);
    return summary;
}

export interface CharacterYearSummary {
    messages: number;
    userChars: number;
    assistantChars: number;
    /** 你對 TA 說過話的日期數 */
    chatDays: number;
    /** 12 個月各月條數 */
    months: number[];
    /** 你連著說話最長的一段，日期是「YYYY-MM-DD」；一樣長取比較早的 */
    streak: { days: number; from: string; to: string } | null;
    /** 第一條私聊的時間，不受年份影響 */
    firstPrivateAt: number | null;
}

/**
 * 某一年裡只算跟一個角色的那部分，算法跟 summarizeUsage 的 objects 一樣，不含群聊。
 * 給好幾個 id（本人＋小號）就當成同一個人算：條數加起來、同一天只算一天、第一次取最早的。
 */
export function summarizeCharacterYear(stats: UsageStats, charId: string | string[], year: number, options: SummarizeOptions = {}): CharacterYearSummary {
    const ids = Array.isArray(charId) ? charId : [charId];
    const firsts = ids.map(id => stats.firstPrivateAt[id]).filter((at): at is number => typeof at === 'number');
    const summary: CharacterYearSummary = {
        messages: 0, userChars: 0, assistantChars: 0, chatDays: 0, months: new Array(12).fill(0), streak: null,
        firstPrivateAt: firsts.length ? Math.min(...firsts) : null,
    };
    const ownKeys = new Set(ids.map(id => `c:${id}`));
    for (const [storyId, host] of Object.entries(options.storyHost || {})) if (ids.includes(host)) ownKeys.add(`s:${storyId}`);
    let run: NonNullable<CharacterYearSummary['streak']> | null = null;
    for (const dateKey of Object.keys(stats.cells).filter(key => Number(key.slice(0, 4)) === year).sort()) {
        const cells = Object.entries(stats.cells[dateKey]).filter(([key]) => ownKeys.has(key)).map(([, cell]) => cell);
        if (!cells.length) continue;
        let spoke = false;
        for (const cell of cells) {
            summary.messages += cell.total ?? 0;
            summary.userChars += cell.userChars ?? 0;
            summary.assistantChars += cell.assistantChars ?? 0;
            summary.months[Number(dateKey.slice(5, 7)) - 1] += cell.total ?? 0;
            if (cell.user) spoke = true;
        }
        if (!spoke) continue;
        summary.chatDays++;
        run = run && addLocalDays(run.to, 1) === dateKey ? { days: run.days + 1, from: run.from, to: dateKey } : { days: 1, from: dateKey, to: dateKey };
        if (!summary.streak || run.days > summary.streak.days) summary.streak = run;
    }
    return summary;
}

/** 某一年每天的總條數，從 1 月 1 日排到最後一天；你沒說過話的日子記 0，跟聊天天數同一個算法。 */
export function summarizeDays(stats: UsageStats, year: number): number[] {
    const days: number[] = [];
    for (let key = `${year}-01-01`; key.startsWith(`${year}-`); key = addLocalDays(key, 1)) {
        const cells = Object.values(stats.cells[key] ?? {});
        days.push(cells.some(cell => cell.user) ? cells.reduce((sum, cell) => sum + (cell.total ?? 0), 0) : 0);
    }
    return days;
}

/** 演的那場的故事 id → 主角：照每個角色身上的見面故事排。 */
export function storyHostMap(characters: Array<{ id: string; dateStories?: Array<{ id: string }> }>): Record<string, string> {
    const map: Record<string, string> = {};
    for (const c of characters) for (const story of c.dateStories || []) if (story?.id && !map[story.id]) map[story.id] = c.id;
    return map;
}

// ─── 其餘幾張表 ───

export interface FeatureCount {
    total: number;
    /** 照年份的條數；表裡沒有能用的時間欄位、或讀行太重時是 null，只給總數 */
    byYear: Record<number, number> | null;
}

export interface FeatureCounts {
    palaceMemories: FeatureCount;
    memos: FeatureCount;
    diaries: FeatureCount;
    gallery: FeatureCount;
    bankTransactions: FeatureCount;
    songs: FeatureCount;
    momentPosts: FeatureCount;
    anniversaries: FeatureCount;
    bondSpaces: FeatureCount;
}

export const FEATURE_KEYS: (keyof FeatureCounts)[] = ['palaceMemories', 'memos', 'diaries', 'gallery', 'bankTransactions', 'songs', 'momentPosts', 'anniversaries', 'bondSpaces'];

export const countByYear = (times: unknown[]) => {
    const byYear: Record<number, number> = {};
    for (const t of times) {
        if (typeof t !== 'number' || !Number.isFinite(t)) continue;
        const year = new Date(t).getFullYear();
        byYear[year] = (byYear[year] ?? 0) + 1;
    }
    return byYear;
};

/** 分頁讀一張表，只取一個時間欄位照年數。filter 可以先挑掉不算的行。 */
async function tableByYear(storeName: string, pick: (row: Record<string, unknown>) => unknown, filter?: (row: Record<string, unknown>) => boolean): Promise<FeatureCount> {
    const times: unknown[] = [];
    let after: IDBValidKey | null = null;
    for (;;) {
        const page = await DB.getStoreRowsPage(storeName, after, 500);
        for (const row of page.rows as Record<string, unknown>[]) {
            if (filter && !filter(row)) continue;
            times.push(pick(row));
        }
        if (page.lastKey === null || page.rows.length < 500) break;
        after = page.lastKey;
    }
    return { total: times.length, byYear: countByYear(times) };
}

/** 一項讀失敗不拖累別項：失敗的回 null，畫面寫「沒讀出來」。 */
const orNull = <T,>(p: Promise<T>): Promise<T | null> => p.catch(() => null);

/**
 * 記憶宮殿、記事牆、日記、資料庫（相簿）、記帳、寫歌、朋友圈、紀念日、羈絆空間各有多少。
 * 記憶宮殿的向量在 memory_vectors 另一張表，memory_nodes 的行只有文字，能分頁讀出建立時間。
 * 資料庫的行可能直接帶著圖、又沒有時間索引，只給總數；羈絆空間只算開著的。
 */
export async function readFeatureCounts(): Promise<Record<keyof FeatureCounts, FeatureCount | null>> {
    const [palaceMemories, memos, diaries, bankTransactions, songs, momentPosts, anniversaries, galleryTotal, bondSpaces] = await Promise.all([
        orNull(tableByYear('memory_nodes', r => r.createdAt)),
        orNull(tableByYear('memory_memos', r => r.at, r => r.status !== 'changed')),
        orNull(tableByYear('diaries', r => r.timestamp)),
        orNull(tableByYear('bank_transactions', r => r.timestamp)),
        orNull(tableByYear('songs', r => r.createdAt)),
        orNull(tableByYear('moment_posts', r => r.createdAt)),
        orNull(tableByYear('calendar_events', r => r.createdAt, r => r.kind === 'anniversary')),
        orNull(DB.countStoreRows('gallery')),
        orNull(tableByYear('bonds', r => (r.openState as { at?: number } | undefined)?.at, r => isBondOpen(r as never))),
    ]);
    return {
        palaceMemories, memos, diaries, bankTransactions, songs, momentPosts, anniversaries,
        gallery: galleryTotal === null ? null : { total: galleryTotal, byYear: null },
        bondSpaces: bondSpaces ? { total: bondSpaces.total, byYear: null } : null,
    };
}
