/** 召回回執只留用得到的：舊的每條留前 5 個，兩個讀的地方拿到的跟以前全留一模一樣 */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { RECEIPT_LOOKUP_IDS, getLatestRecallReceipt, getReceiptIdsInRange, recordRecallReceipt, shrinkStoredReceipts } from './recallReceipts';

const KEY = 'os_mp_recall_receipts_';
type Receipt = { ts: number; ids: string[] };
const stored = (id: string): Receipt[] => JSON.parse(localStorage.getItem(KEY + id) || '[]');

/** 固定種子，每次跑的內容都一樣 */
function rng(seed: number) {
    return () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 2 ** 32; };
}
/** 以前的讀法：全留、照時間倒序去重，最多 5 個 */
function oldLookup(list: Receipt[], from: number, to: number): string[] {
    const out: string[] = [];
    for (const r of [...list].reverse()) {
        if (r.ts < from || r.ts > to) continue;
        for (const id of r.ids) if (!out.includes(id) && out.push(id) >= 5) return out;
    }
    return out;
}

beforeEach(() => { localStorage.clear(); vi.useRealTimers(); });

describe('召回回執修小', () => {
    it('跟全留的結果一樣：整理時取的那幾個、最近一次那整批', () => {
        vi.useFakeTimers();
        const rand = rng(7);
        for (let round = 0; round < 200; round++) {
            localStorage.clear();
            const pool = Array.from({ length: rand() < 0.5 ? 12 : 60 }, (_, i) => `mn_${i}`);
            const full: Receipt[] = [];
            for (let i = 0; i < 12; i++) {
                const ts = 1_000_000 + i * 60_000;
                vi.setSystemTime(ts);
                const ids = [...new Set(Array.from({ length: 1 + Math.floor(rand() * 40) }, () => pool[Math.floor(rand() * pool.length)]))];
                full.push({ ts, ids });
                recordRecallReceipt('a', ids);
            }
            const from = 1_000_000 + Math.floor(rand() * 12) * 60_000;
            const to = from + Math.floor(rand() * 12) * 60_000;
            expect(getReceiptIdsInRange('a', from, to)).toEqual(oldLookup(full, from, to));
            expect(getLatestRecallReceipt('a', from)).toEqual(full[full.length - 1]);
        }
    });

    it('一個角色留滿 100 次，不管一次幾條都在 40 KB 以內', () => {
        for (let i = 0; i < 130; i++) recordRecallReceipt('a', Array.from({ length: 60 }, (_, n) => `mn_1798800000000_${i}x${n}`));
        expect(stored('a')).toHaveLength(100);
        expect(localStorage.getItem(KEY + 'a')!.length * 2).toBeLessThan(40 * 1024);
    });

    it('以前全留的，開 App 時修小一次；最新那條不動，別的設定不動', () => {
        const old: Receipt[] = Array.from({ length: 3 }, (_, i) => ({ ts: i + 1, ids: Array.from({ length: 30 }, (_, n) => `m${i}_${n}`) }));
        localStorage.setItem(KEY + 'quiet', JSON.stringify(old));
        localStorage.setItem('os_theme', '{"hue":1}');
        shrinkStoredReceipts();
        expect(stored('quiet').map(r => r.ids.length)).toEqual([RECEIPT_LOOKUP_IDS, RECEIPT_LOOKUP_IDS, 30]);
        expect(localStorage.getItem('os_theme')).toBe('{"hue":1}');
    });
});
