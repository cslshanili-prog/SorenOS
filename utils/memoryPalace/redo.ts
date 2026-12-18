/**
 * 照新寫法重整一段（plans/memory-palace-detail.md 5.1）的純邏輯：
 * 選好一段私聊 → 找出「原本從這段寫出來的舊記憶」給用戶勾 → 新寫的存好後封存勾了的那些。
 *
 * 認得出來的程度分兩種：
 * - `sure`：記憶自己帶的原文範圍跟這段有重疊、說那句話的訊息在這段裡、或日期落在這段的時間之內 → 預設勾。
 * - `day`：舊記憶只記了是哪一天（第 1 批以前的記憶多半這樣）。那天整天都在選區裡 → 預設勾；
 *   那天只選了一部分 → 列成「同一天、對不準」、預設不勾（可能是那天沒選到的那段寫的）。
 *
 * 只挑一般的提取記憶：整合回憶、內心獨白、群聊、角色私聊、交換日記、匯入、模擬、見面總覽、好幾個人的見面都不碰；
 * 這段裡沒有的線（別張身份卡）也不碰。
 */

import type { Message } from '../../types';
import { getLocalDateKey } from '../localDate';
import type { MemoryNode } from './types';

export type RedoMatch = 'sure' | 'day';

export interface RedoCandidate {
    id: string;
    match: RedoMatch;
    /** day 才有：那天只選了一部分 */
    partial?: boolean;
    /** 預設勾不勾 */
    checked: boolean;
}

/** 一條線在選區裡的範圍（線鍵：主線是空字串） */
export interface RedoLineSpan {
    lineKey: string;
    start: number;
    end: number;
    firstId: number;
    lastId: number;
    /** 選區頭尾那天，選區外面同一條線還有沒有訊息（有＝那天沒選完） */
    startDayPartial?: boolean;
    endDayPartial?: boolean;
}

const SKIP_SOURCE_KINDS = new Set(['group', 'pair', 'diary', 'import', 'sim']);

export const lineKeyOf = (x: { personaKey?: string }) => x.personaKey || '';

/** 選區裡的訊息照線分好（不含群聊訊息；時間戳沒有的不算） */
export function redoLineSpans(messages: Pick<Message, 'id' | 'timestamp' | 'personaKey' | 'groupId'>[]): RedoLineSpan[] {
    const spans = new Map<string, RedoLineSpan>();
    for (const m of messages) {
        if (m.groupId) continue;
        const key = lineKeyOf(m);
        const ts = m.timestamp || 0;
        const cur = spans.get(key);
        if (!cur) {
            spans.set(key, { lineKey: key, start: ts || Infinity, end: ts || -Infinity, firstId: m.id, lastId: m.id });
            continue;
        }
        if (ts) {
            cur.start = Math.min(cur.start, ts);
            cur.end = Math.max(cur.end, ts);
        }
        cur.firstId = Math.min(cur.firstId, m.id);
        cur.lastId = Math.max(cur.lastId, m.id);
    }
    return [...spans.values()].filter(s => Number.isFinite(s.start) && Number.isFinite(s.end));
}

/** 從 start 到 end（含）經過的每一天 */
export function dayKeysBetween(start: number, end: number): string[] {
    if (!start || !end || end < start) return [];
    const out: string[] = [];
    const d = new Date(start);
    d.setHours(12, 0, 0, 0);
    const last = getLocalDateKey(new Date(end));
    for (let guard = 0; guard < 3660; guard++) {
        const key = getLocalDateKey(d);
        out.push(key);
        if (key === last) break;
        d.setDate(d.getDate() + 1);
    }
    return out;
}

/** 這條記憶可不可以拿來重整（跟選哪段無關的那半） */
export function isRedoEligible(node: MemoryNode): boolean {
    if (node.archived || node.mergedInto || node.isBoxSummary) return false;
    if ((node.origin ?? 'extraction') !== 'extraction') return false;
    if (node.groupId) return false;
    if (node.source?.overview) return false;
    if (node.source && SKIP_SOURCE_KINDS.has(node.source.kind)) return false;
    // 好幾個人的見面一次替每個人寫的（區間總結不寫那幾段，封存了就補不回來）
    if (node.source?.cast?.length) return false;
    return true;
}

const isNoonGuess = (ts: number) => {
    const d = new Date(ts);
    return d.getHours() === 12 && d.getMinutes() === 0 && d.getSeconds() === 0 && d.getMilliseconds() === 0;
};

/** 一條記憶跟這段的關係；undefined＝不是這段寫的 */
export function classifyRedoNode(node: MemoryNode, span: RedoLineSpan, lo: number, hi: number): { match: RedoMatch; partial?: boolean } | undefined {
    const first = node.source?.firstMsgId;
    const last = node.source?.lastMsgId ?? first;
    if (first !== undefined && last !== undefined) {
        // 記了原文範圍就照它：有重疊才算，沒重疊一定不是
        return Math.max(first, lo) <= Math.min(last, hi) ? { match: 'sure' } : undefined;
    }
    const anchorId = node.relativeTimeAnchor?.messageId;
    if (anchorId !== undefined && anchorId >= lo && anchorId <= hi) return { match: 'sure' };
    // 舊記憶的日期常是模型只給了哪一天、補成那天中午 12:00：那種不算準，只當「同一天」
    if (node.createdAt >= span.start && node.createdAt <= span.end && !isNoonGuess(node.createdAt)) return { match: 'sure' };
    const day = getLocalDateKey(new Date(node.createdAt));
    const days = dayKeysBetween(span.start, span.end);
    if (!days.includes(day)) return undefined;
    const partial = (day === days[0] && !!span.startDayPartial) || (day === days[days.length - 1] && !!span.endDayPartial);
    return { match: 'day', ...(partial ? { partial: true } : {}) };
}

/** 找出這段原本寫出來的舊記憶（照日期排） */
export function findRedoCandidates(nodes: MemoryNode[], spans: RedoLineSpan[], lo: number, hi: number): RedoCandidate[] {
    const byLine = new Map(spans.map(s => [s.lineKey, s]));
    const out: { c: RedoCandidate; at: number }[] = [];
    for (const node of nodes) {
        if (!isRedoEligible(node)) continue;
        const span = byLine.get(lineKeyOf(node));
        if (!span) continue;
        const hit = classifyRedoNode(node, span, lo, hi);
        if (!hit) continue;
        out.push({
            c: { id: node.id, match: hit.match, ...(hit.partial ? { partial: true } : {}), checked: !hit.partial },
            at: node.createdAt,
        });
    }
    return out.sort((a, b) => a.at - b.at).map(x => x.c);
}

/**
 * 新寫的有一段沒寫到（截斷、某一窗失敗）時，那段原本的舊記憶不能封存，不然那段就什麼都沒了。
 * `uncovered` 是沒寫到的第一則訊息；沒給就全部照勾的封存。
 */
export function archivableRedoIds(
    nodes: MemoryNode[],
    checkedIds: string[],
    candidates: RedoCandidate[],
    uncovered?: { id: number; timestamp: number },
): string[] {
    const byId = new Map(nodes.map(n => [n.id, n]));
    const matchOf = new Map(candidates.map(c => [c.id, c.match]));
    const uncoveredDay = uncovered ? getLocalDateKey(new Date(uncovered.timestamp)) : '';
    return checkedIds.filter(id => {
        const node = byId.get(id);
        if (!node) return false;
        if (!uncovered) return true;
        const last = node.source?.lastMsgId ?? node.source?.firstMsgId;
        if (last !== undefined) return last < uncovered.id;
        const anchorId = node.relativeTimeAnchor?.messageId;
        if (anchorId !== undefined) return anchorId < uncovered.id;
        if (matchOf.get(id) === 'day') return getLocalDateKey(new Date(node.createdAt)) < uncoveredDay;
        return node.createdAt < uncovered.timestamp;
    });
}

/** 大概要叫幾次模型：每條線照場景裝窗，一窗一次提取，再加一次存前檢查（有新記憶才會跑） */
export function estimateRedoCalls(windowsPerLine: number[]): { extract: number; check: number } {
    const extract = windowsPerLine.reduce((s, n) => s + Math.max(0, n), 0);
    return { extract, check: extract > 0 ? windowsPerLine.filter(n => n > 0).length : 0 };
}

export interface RedoRunResult {
    kind: 'redo';
    runId?: string;
    /** 新寫存進去的記憶 */
    storedIds: string[];
    /** 封存了的舊記憶 */
    archivedIds: string[];
    /** 勾了但因為那段沒寫到而沒封存的 */
    keptIds: string[];
    skipped: number;
    error?: string;
    uncoveredFromId?: number;
}
