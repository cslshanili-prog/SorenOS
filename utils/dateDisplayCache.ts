/**
 * 見面頁每則訊息「怎麼顯示」的快取（2026-12-11：套了美化正則的人，聊三十則就卡到滑不動）。
 *
 * 以前每次重畫（串流每冒一段字、輸入框每打一個字）都把畫面上所有訊息重跑一遍：預設的顯示正則、
 * 拆出裝飾 HTML、剝觀測塊、拆段落。更糟的是正則替換裡有 `{{random}}`、`{{time}}` 這種每次結果不同的巨集時，
 * 每次重畫出來的 HTML 都不一樣，裝飾卡片的 iframe 會被整個拆掉重建。
 *
 * 現在一則訊息算一次就記住（跟 SillyTavern 一樣，畫出來就定了）：鍵是訊息 id＋原文（＋正則要看深度時，這個深度下哪幾條會跑：regexDepthBucket），
 * 換預設、換名字之類會影響結果的東西變了，整份快取丟掉重算。
 */

import type { MeetingRegexScript } from './meetingPreset/types';
import { depthAllows } from './meetingPreset/regex';

const hasDepthLimit = (s: MeetingRegexScript) => (s.minDepth !== null && s.minDepth !== undefined && s.minDepth >= -1)
    || (s.maxDepth !== null && s.maxDepth !== undefined && s.maxDepth >= 0);

/** 有沒有哪條正則看深度（minDepth／maxDepth）：沒有的話新訊息進來，舊訊息的顯示不用重算 */
export function regexUsesDepth(scripts: readonly MeetingRegexScript[] | null | undefined): boolean {
    return !!scripts?.some(hasDepthLimit);
}

/**
 * 這個深度下「看深度的正則」各自跑不跑，寫成一串 0／1（2026-12-19）。
 * 快取鍵用它、不用深度本身：新的一則進來，所有訊息的深度都加一，但大多數訊息跑的正則根本沒變；
 * 以前照深度當鍵，等於每進一則就把畫面上幾十則全部重跑正則、裝飾卡片跟著重建，寫完那一下會卡好幾秒。
 * 同一串＝跑的正則一模一樣＝結果一樣。
 */
export function regexDepthBucket(scripts: readonly MeetingRegexScript[] | null | undefined, depth: number | undefined): string {
    if (!scripts?.length || typeof depth !== 'number') return '';
    let bucket = '';
    for (const script of scripts) {
        if (!hasDepthLimit(script)) continue;
        bucket += depthAllows(script, depth) ? '1' : '0';
    }
    return bucket;
}

export interface DisplayCache {
    /** 有就拿、沒有就算一次記下來 */
    get<T>(key: string, make: () => T): T;
    readonly size: number;
}

/** 上限是保險：見面頁最多顯示幾百則，超過就整份清掉重來（不會常發生） */
export function createDisplayCache(limit = 800): DisplayCache {
    const map = new Map<string, unknown>();
    return {
        get<T>(key: string, make: () => T): T {
            if (map.has(key)) return map.get(key) as T;
            const value = make();
            if (map.size >= limit) map.clear();
            map.set(key, value);
            return value;
        },
        get size() { return map.size; },
    };
}
