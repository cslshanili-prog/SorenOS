/**
 * 手動「區間總結」整理過哪些訊息（plans/memory-palace-cleanup.md 2.2 第 3 點）。
 *
 * 以前區間總結完全不看整理過沒有：同一段選兩次、或選到自動整理早就做過的那段，
 * 同一個故事就會再被寫一次。現在：
 * - 自動整理做過的＝訊息 id ≤ 水位線
 * - 手動做過的＝這裡記的區間（每個角色一份，存 assets 表，跟著備份走）
 * 選到做過的，先跳一頁問「只整理沒整理過的／照樣整理」；自動整理碰到手動做過的那段也跳過。
 */

import { DB, openDB } from '../db';

export type IdRange = [number, number];

const KEY = (charId: string) => `mp_manual_ranges_v1_${charId}`;

/** 排好、併好（相鄰或重疊的接成一段） */
export function mergeRanges(ranges: IdRange[]): IdRange[] {
    const sorted = ranges
        .filter(r => Array.isArray(r) && Number.isFinite(r[0]) && Number.isFinite(r[1]))
        .map(([a, b]): IdRange => [Math.min(a, b), Math.max(a, b)])
        .sort((x, y) => x[0] - y[0]);
    const out: IdRange[] = [];
    for (const r of sorted) {
        const last = out[out.length - 1];
        if (last && r[0] <= last[1] + 1) last[1] = Math.max(last[1], r[1]);
        else out.push([r[0], r[1]]);
    }
    return out;
}

/**
 * 照順序排好的訊息 id 裡，整理到了的那些接成一段一段（中間夾著沒整理到的就斷開）。
 * 記憶整理被截斷、有幾場沒寫到時用（plans/memory-palace-detail.md 2.5）：只記寫到的，沒寫到的下次再整理。
 */
export function coveredRuns(orderedIds: number[], covered: ReadonlySet<number>): IdRange[] {
    const runs: IdRange[] = [];
    let current: IdRange | null = null;
    for (const id of orderedIds) {
        if (covered.has(id)) {
            if (current) current[1] = id;
            else current = [id, id];
        } else if (current) {
            runs.push(current);
            current = null;
        }
    }
    if (current) runs.push(current);
    return runs;
}

export function inRanges(id: number, ranges: IdRange[]): boolean {
    return ranges.some(([a, b]) => id >= a && id <= b);
}

/** 這則訊息整理過沒有：自動整理過（≤ 水位線）或手動整理過 */
export function wasProcessed(id: number, highWaterMark: number, ranges: IdRange[]): boolean {
    return (highWaterMark > 0 && id <= highWaterMark) || inRanges(id, ranges);
}

export interface RangeOverlap {
    total: number;
    /** 自動整理做過的 */
    byAuto: number;
    /** 手動區間總結做過的（不含已算進 byAuto 的） */
    byManual: number;
    fresh: number;
}

export function rangeOverlap(ids: number[], highWaterMark: number, ranges: IdRange[]): RangeOverlap {
    let byAuto = 0;
    let byManual = 0;
    for (const id of ids) {
        if (highWaterMark > 0 && id <= highWaterMark) byAuto++;
        else if (inRanges(id, ranges)) byManual++;
    }
    return { total: ids.length, byAuto, byManual, fresh: ids.length - byAuto - byManual };
}

export async function loadManualRanges(charId: string): Promise<IdRange[]> {
    try {
        const raw = await DB.getAssetRaw(KEY(charId));
        const list = Array.isArray(raw) ? raw : Array.isArray(raw?.ranges) ? raw.ranges : [];
        return mergeRanges(list as IdRange[]);
    } catch {
        return [];
    }
}

/** 記下這段整理過了；水位線以下的段落已經算在自動那邊，順手清掉 */
export async function recordManualRange(charId: string, lo: number, hi: number, highWaterMark = 0): Promise<void> {
    try {
        const merged = mergeRanges([...(await loadManualRanges(charId)), [lo, hi]])
            .filter(([, b]) => !(highWaterMark > 0 && b <= highWaterMark));
        await DB.saveAssetRaw(KEY(charId), { version: 1, ranges: merged, updatedAt: Date.now() });
    } catch {
        // 記不下來只是少一道提醒，不影響已經存好的記憶
    }
}

/** 一鍵清空記憶宮殿時一起清掉（只讀 key，不把 assets 裡的大圖讀進記憶體） */
export async function clearAllManualRanges(): Promise<number> {
    try {
        const db = await openDB();
        const keys = await new Promise<IDBValidKey[]>((resolve, reject) => {
            const req = db.transaction('assets', 'readonly').objectStore('assets').getAllKeys();
            req.onsuccess = () => resolve(req.result || []);
            req.onerror = () => reject(req.error);
        });
        const mine = keys.filter((k): k is string => typeof k === 'string' && k.startsWith('mp_manual_ranges_v1_'));
        for (const key of mine) await DB.deleteAsset(key);
        return mine.length;
    } catch {
        return 0;
    }
}
