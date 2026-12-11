import { describe, expect, it } from 'vitest';
import { createDisplayCache, regexUsesDepth } from './dateDisplayCache';
import type { MeetingRegexScript } from './meetingPreset/types';

const script = (minDepth: number | null, maxDepth: number | null) => ({ minDepth, maxDepth } as MeetingRegexScript);

// 見面頁每則訊息的顯示結果算一次就記住（2026-12-11：套了美化正則的見面聊三十則就卡住）
describe('見面頁的顯示快取', () => {
    it('同一個鍵只算一次（{{random}} 之類的結果不會每次重畫都變）', () => {
        const cache = createDisplayCache();
        let runs = 0;
        const make = () => { runs++; return `<div>${Math.random()}</div>`; };
        const first = cache.get('a|1||原文', make);
        expect(cache.get('a|1||原文', make)).toBe(first);
        expect(runs).toBe(1);
        cache.get('a|1||改過的原文', make);
        expect(runs).toBe(2);
    });

    it('超過上限整份清掉，不會無限長', () => {
        const cache = createDisplayCache(3);
        for (let i = 0; i < 3; i++) cache.get(`k${i}`, () => i);
        expect(cache.size).toBe(3);
        cache.get('k3', () => 3);
        expect(cache.size).toBe(1);
    });

    it('只有正則看深度時，舊訊息的顯示才要跟著新訊息重算', () => {
        expect(regexUsesDepth(undefined)).toBe(false);
        expect(regexUsesDepth([script(null, null)])).toBe(false);
        // ST 的 -1／null 都是不限
        expect(regexUsesDepth([script(-2, -1)])).toBe(false);
        expect(regexUsesDepth([script(null, 3)])).toBe(true);
        expect(regexUsesDepth([script(0, null)])).toBe(true);
    });
});
