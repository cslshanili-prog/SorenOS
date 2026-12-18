/**
 * 有種子的亂數（plans/date-performance.md 第 6 節）：見面回覆的 `{{random}}`、`{{roll}}` 照
 * 「這則回覆的種子＋哪條正則＋第幾個命中」算，同一則回覆跑幾次結果都一樣。
 */

/** mulberry32：32 位元種子 → [0, 1) 的亂數序列 */
export const seededRng = (seed: number): (() => number) => {
    let a = seed >>> 0;
    return () => {
        a = (a + 0x6D2B79F5) >>> 0;
        let t = a;
        t = Math.imul(t ^ (t >>> 15), t | 1);
        t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
        return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
};

/** 種子和其他部分（正則 id、命中序號）混成一個 32 位元整數（FNV-1a） */
export const mixSeed = (seed: number, ...parts: Array<string | number>): number => {
    let h = 0x811C9DC5 ^ (seed >>> 0);
    const text = parts.join('\u0001');
    for (let i = 0; i < text.length; i++) {
        h ^= text.charCodeAt(i);
        h = Math.imul(h, 0x01000193) >>> 0;
    }
    return h >>> 0;
};

/** 新的一則回覆的種子 */
export const newDisplaySeed = (): number => Math.floor(Math.random() * 0xFFFFFFFF) >>> 0;
