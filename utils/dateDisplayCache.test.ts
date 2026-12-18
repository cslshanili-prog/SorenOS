import { describe, expect, it } from 'vitest';
import { createDisplayCache, regexDepthBucket, regexUsesDepth } from './dateDisplayCache';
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

// 2026-12-19：快取鍵照「看深度的正則會不會換結果」分桶，不照深度本身。
// 不然每落一則，前面幾十則的深度都 +1、整串重算（截圖裡的「卡幾秒」有一部分是這個）
describe('regexDepthBucket', () => {
    it('沒有看深度的正則：一律空字串', () => {
        expect(regexDepthBucket(undefined, 3)).toBe('');
        expect(regexDepthBucket([script(null, null)], 3)).toBe('');
        expect(regexDepthBucket([script(null, 3)], undefined)).toBe('');
    });

    it('在不在每條看深度正則的範圍裡：超過範圍之後深度再變也是同一桶', () => {
        const scripts = [script(null, 2), script(5, null)];
        expect(regexDepthBucket(scripts, 0)).toBe(regexDepthBucket(scripts, 2));
        expect(regexDepthBucket(scripts, 2)).not.toBe(regexDepthBucket(scripts, 3));
        expect(regexDepthBucket(scripts, 3)).toBe(regexDepthBucket(scripts, 4));
        expect(regexDepthBucket(scripts, 5)).toBe(regexDepthBucket(scripts, 40));
        expect(regexDepthBucket(scripts, 4)).not.toBe(regexDepthBucket(scripts, 5));
    });
});
