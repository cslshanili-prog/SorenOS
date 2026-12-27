import { describe, expect, it } from 'vitest';
import { pairClockFor, pairOwnFromCurrent, pairSettingsFor, pairTimeFromPatch, pairTimePatch, pairTimeSource, updatePairSettings } from './pairSettings';
import { makeChatClock } from './dateStoryTime';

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
    it('自己設：記成 own；真實＋流動不存時間；其他的照原樣存（起算點不蓋成存的那刻，之前的訊息才照原本的時間）', () => {
        expect(pairTimePatch({ source: 'real', flow: 'flowing' })).toEqual({ timeFrom: 'own', time: undefined });
        expect(pairTimePatch(undefined)).toEqual({ timeFrom: 'own', time: undefined });
        const t = { source: 'custom', flow: 'frozen', customStart: '2031-01-02T03:04', anchorAt: 5, jumps: [{ id: 'j', at: 9, to: 99, from: 9, frozen: true, by: 'user', kind: 'setting' }] } as const;
        expect(pairTimePatch(t as any)).toEqual({ timeFrom: 'own', time: t });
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

describe('這一對的時間跟著角色（2026-12-23）', () => {
    const custom = (customStart: string, flow: 'flowing' | 'frozen' = 'frozen', extra: object = {}) =>
        ({ source: 'custom', flow, customStart, anchorAt: 0, ...extra });
    const pair = (aTime?: any, bTime?: any, settings?: any) => [
        { id: 'a1', name: 'A', customTimezoneEnabled: true, customTimezone: 'Asia/Taipei', ...(aTime ? { chatTime: aTime } : {}), ...(settings ? { pairLineSettings: { b2: settings } } : {}) },
        { id: 'b2', name: 'B', customTimezoneEnabled: true, customTimezone: 'Asia/Taipei', ...(bTime ? { chatTime: bTime } : {}) },
    ] as any[];

    it('兩位跟你私聊都照現實：沒有時鐘（一字不差）', () => {
        const [a, b] = pair();
        expect(pairClockFor(a, b)).toBeNull();
        expect(pairTimeSource(a, b)).toEqual({ mode: 'follow', auto: true });
        const [c, d] = pair({ source: 'real', flow: 'flowing' }, { source: 'off', flow: 'flowing' });
        expect(pairClockFor(c, d)).toBeNull();
    });

    it('跟著誰換成自己設：從這一對現在的時間接著走，不跳回現實（2026-12-27）', () => {
        const [a, b] = pair(undefined, custom('2026-12-05T20:45'));
        const now = pairClockFor(a, b, 5_000)!.now;
        const patch = pairOwnFromCurrent(a, b, 5_000);
        expect(patch).toEqual({ timeFrom: 'own', time: { source: 'custom', flow: 'frozen', customStart: '2026-12-05T20:45', anchorAt: 5_000 } });
        const own = [{ ...a, pairLineSettings: { b2: patch } }, b];
        expect(pairClockFor(own[0], own[1], 9_000)!.now).toBe(now);
        const [c, d] = pair();
        expect(pairOwnFromCurrent(c, d, 5_000)).toEqual({ timeFrom: 'own', time: undefined });
    });

    it('只有一位設了：跟著那位（兩個方向一樣）', () => {
        const [a, b] = pair(undefined, custom('2026-12-05T20:45'));
        const want = makeChatClock(b, 5_000)!.now;
        expect(pairClockFor(a, b, 5_000)!.now).toBe(want);
        expect(pairClockFor(b, a, 5_000)!.now).toBe(want);
        expect(pairTimeSource(a, b)).toMatchObject({ mode: 'follow', auto: true, follow: { id: 'b2' } });
    });

    it('跳轉也跟著（現算，不另存）', () => {
        const jumped = custom('2026-12-05T20:45', 'flowing', { jumps: [{ id: 'j1', at: 1_000, from: Date.UTC(2026, 11, 5, 12, 45), to: Date.UTC(2026, 11, 6, 2, 18), frozen: false, by: 'user' }] });
        const [a, b] = pair(jumped);
        expect(pairClockFor(a, b, 2_000)!.now).toBe(makeChatClock(a, 2_000)!.now);
        // 跳到 12/6 10:18（台北），之後跟著現實走了 1 秒
        expect(pairClockFor(a, b, 2_000)!.now).toBe(Date.UTC(2026, 11, 6, 2, 18) + 1_000);
    });

    it('兩位都設了又不一樣：跟比較早的那位', () => {
        const [a, b] = pair(custom('2026-12-10T09:00'), custom('2026-12-06T10:18'));
        expect(pairClockFor(a, b)!.now).toBe(makeChatClock(b)!.now);
        expect(pairTimeSource(b, a)).toMatchObject({ follow: { id: 'b2' } });
    });

    it('指定跟著哪一位：照指定的，那位沒設就照現實', () => {
        const [a, b] = pair(custom('2026-12-10T09:00'), custom('2026-12-06T10:18'), { timeFrom: 'a1' });
        expect(pairClockFor(a, b)!.now).toBe(makeChatClock(a)!.now);
        const [c, d] = pair(custom('2026-12-10T09:00'), undefined, { timeFrom: 'b2' });
        expect(pairClockFor(c, d)).toBeNull();
        expect(pairTimeSource(c, d)).toEqual({ mode: 'follow', auto: false });
    });

    it('指定的人不在這一對（舊資料）：當自動', () => {
        const [a, b] = pair(custom('2026-12-10T09:00'), undefined, { timeFrom: 'zz' });
        expect(pairTimeSource(a, b)).toMatchObject({ mode: 'follow', auto: true, follow: { id: 'a1' } });
    });

    it('自己設：不看角色；自己設成真實＋流動就照現實', () => {
        const [a, b] = pair(custom('2026-12-10T09:00'), undefined, { timeFrom: 'own' });
        expect(pairClockFor(a, b)).toBeNull();
        const [c, d] = pair(custom('2026-12-10T09:00'), undefined, { timeFrom: 'own', time: custom('2031-01-02T03:04') });
        expect(pairClockFor(c, d)!.now).toBe(Date.UTC(2031, 0, 1, 19, 4));
    });

    it('舊資料只有 time、沒有 timeFrom：照舊算自己設的', () => {
        const [a, b] = pair(custom('2026-12-10T09:00'), undefined, { time: custom('2031-01-02T03:04') });
        expect(pairTimeSource(a, b).mode).toBe('own');
        expect(pairClockFor(a, b)!.now).toBe(Date.UTC(2031, 0, 1, 19, 4));
    });

    it('設定頁選跟著誰：自動清掉、選人記 id，兩種都把自己設的時間拿掉', () => {
        expect(pairTimeFromPatch('auto')).toEqual({ timeFrom: undefined, time: undefined });
        expect(pairTimeFromPatch('b2')).toEqual({ timeFrom: 'b2', time: undefined });
    });
});
