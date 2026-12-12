import { describe, expect, it } from 'vitest';
import { pairClockFor, pairSettingsFor, pairTimePatch, updatePairSettings } from './pairSettings';

describe('角色私聊這一對的設定', () => {
    it('沒設過是空的（照預設）；存在 id 排前面那位身上，兩個方向讀到同一份', () => {
        let store: Record<string, any> = { a1: { id: 'a1' }, b2: { id: 'b2' } };
        expect(pairSettingsFor(store.b2, store.a1)).toEqual({});
        const update = (id: string, fn: (prev: any) => any) => { store = { ...store, [id]: { ...store[id], ...fn(store[id]) } }; };
        updatePairSettings(store.b2, store.a1, { onlineActions: true }, update as any);
        expect(store.a1.pairLineSettings).toEqual({ b2: { onlineActions: true } });
        expect(store.b2.pairLineSettings).toBeUndefined();
        updatePairSettings(store.a1, store.b2, { sideDmOff: true }, update as any);
        expect(pairSettingsFor(store.a1, store.b2)).toEqual({ onlineActions: true, sideDmOff: true });
        expect(pairSettingsFor(store.b2, store.a1)).toEqual({ onlineActions: true, sideDmOff: true });
    });
});

describe('這一對的時間', () => {
    const withTime = (time: any) => [
        { id: 'a1', name: 'A', customTimezoneEnabled: true, customTimezone: 'Asia/Taipei', pairLineSettings: { b2: { time } } },
        { id: 'b2', name: 'B', customTimezoneEnabled: true, customTimezone: 'Europe/London' },
    ] as any[];
    it('真實＋流動存成沒有；其他的從這一刻起算', () => {
        expect(pairTimePatch({ source: 'real', flow: 'flowing' })).toEqual({ time: undefined });
        expect(pairTimePatch(undefined)).toEqual({ time: undefined });
        expect(pairTimePatch({ source: 'custom', flow: 'frozen', customStart: '2031-01-02T03:04' }, 1000))
            .toEqual({ time: { source: 'custom', flow: 'frozen', customStart: '2031-01-02T03:04', anchorAt: 1000 } });
    });
    it('沒設＝沒有時鐘（照現實，提示詞一字不差）', () => {
        const [a, b] = withTime(undefined);
        expect(pairClockFor(a, b)).toBeNull();
        expect(pairClockFor(b, a)).toBeNull();
    });
    it('自定義照存設定那位的時區換算，兩個方向同一個時刻', () => {
        const [a, b] = withTime({ source: 'custom', flow: 'frozen', customStart: '2031-01-02T03:04', anchorAt: 0 });
        const c1 = pairClockFor(a, b, 5_000)!;
        const c2 = pairClockFor(b, a, 5_000)!;
        expect(c1.now).toBe(c2.now);
        // 台北 2031-01-02 03:04 = UTC 2031-01-01 19:04
        expect(c1.now).toBe(Date.UTC(2031, 0, 1, 19, 4));
        expect(c1.custom && c1.frozen).toBe(true);
    });
    it('自定義＋流動：跟著現實往前走', () => {
        const [a, b] = withTime({ source: 'custom', flow: 'flowing', customStart: '2031-01-02T03:04', anchorAt: 1_000 });
        expect(pairClockFor(a, b, 61_000)!.now - pairClockFor(a, b, 1_000)!.now).toBe(60_000);
    });
    it('真實＋靜止：停在改設定那一刻', () => {
        const [a, b] = withTime({ source: 'real', flow: 'frozen', anchorAt: 12_345 });
        expect(pairClockFor(a, b, 99_999)!.now).toBe(12_345);
    });
});
