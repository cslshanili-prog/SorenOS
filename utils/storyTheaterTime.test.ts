import { describe, expect, it } from 'vitest';
import type { StoryTheaterEntry } from '../types';
import { bridgeStoryTime, defaultStoryTheaterTime, storyMemoryTimestamp, storyTheaterClock, storyTimeNote } from './storyTheaterTime';
import { normalizeStoryTheater } from './storyTheater';

const zone = { tz: 'Asia/Taipei' };
const base = { createdAt: Date.UTC(2026, 11, 1, 0, 0), characterMemoryDates: {} } as Pick<StoryTheaterEntry, 'createdAt' | 'characterMemoryDates' | 'time'>;
const now = Date.UTC(2026, 11, 3, 4, 0); // 台北 12:00

describe('劇情的時鐘', () => {
    it('沒設＝關閉：沒有時鐘、提示詞一字不差', () => {
        expect(storyTheaterClock(base, zone, now)).toBeNull();
        expect(storyTheaterClock({ ...base, time: { source: 'off', flow: 'flowing' } }, zone, now)).toBeNull();
        expect(storyTimeNote(null, zone)).toBe('');
    });
    it('真實＋流動：照現實報時', () => {
        const clock = storyTheaterClock({ ...base, time: { source: 'real', flow: 'flowing' } }, zone, now)!;
        expect(clock.now).toBe(now);
        expect(storyTimeNote(clock, zone)).toContain('故事裡現在是 2026-12-03 12:00');
    });
    it('自定義＋流動：從填的時間起跟著現實走；靜止停在填的時間', () => {
        const anchorAt = now - 60 * 60_000;
        const flowing = storyTheaterClock({ ...base, time: { source: 'custom', flow: 'flowing', customStart: '2025-06-01T21:00', anchorAt } }, zone, now)!;
        expect(storyTimeNote(flowing, zone)).toContain('2025-06-01 22:00');
        expect(storyTimeNote(flowing, zone)).toContain('跟現實不同');
        const frozen = storyTheaterClock({ ...base, time: { source: 'custom', flow: 'frozen', customStart: '2025-06-01T21:00', anchorAt } }, zone, now)!;
        expect(storyTimeNote(frozen, zone)).toContain('2025-06-01 21:00');
        expect(storyTimeNote(frozen, zone)).toContain('不會往前走');
    });
    it('預設：真實時間陪伴跟著現實、虛構劇場關著', () => {
        expect(defaultStoryTheaterTime(true, 5)).toEqual({ source: 'real', flow: 'flowing', anchorAt: 5 });
        expect(defaultStoryTheaterTime(false)).toBeUndefined();
    });
    it('normalize：關閉存成沒有、壞資料丟掉', () => {
        const n = (time: unknown) => normalizeStoryTheater({ id: 'x', title: 't', characterIds: [], time } as any).time;
        expect(n({ source: 'off', flow: 'flowing' })).toBeUndefined();
        expect(n({ source: 'weird' })).toBeUndefined();
        expect(n({ source: 'custom', flow: 'frozen', customStart: '2025-01-01T00:00', anchorAt: 3 })).toEqual({ source: 'custom', flow: 'frozen', customStart: '2025-01-01T00:00', anchorAt: 3 });
    });
});

describe('鏡像進私聊的時間', () => {
    it('演員自己填的＞劇情時鐘＞現實', () => {
        const clock = storyTheaterClock({ ...base, time: { source: 'custom', flow: 'frozen', customStart: '2025-06-01T21:00', anchorAt: now } }, zone, now);
        expect(storyMemoryTimestamp(base, 'a', now, null)).toBe(now);
        expect(storyMemoryTimestamp(base, 'a', now, clock)).toBe(clock!.now);
        const own = { ...base, characterMemoryDates: { a: '2024-01-01T00:00' } };
        expect(storyMemoryTimestamp(own, 'a', now, clock)).toBe(new Date('2024-01-01T00:00').getTime() + (now - base.createdAt));
    });
});

describe('帶去陪伴的時間', () => {
    it('關著不帶；真實流動就是真實；其他換成自定義、從此刻起', () => {
        expect(bridgeStoryTime(null, zone)).toBeUndefined();
        expect(bridgeStoryTime(storyTheaterClock({ ...base, time: { source: 'real', flow: 'flowing' } }, zone, now), zone)).toEqual({ source: 'real', flow: 'flowing' });
        const custom = storyTheaterClock({ ...base, time: { source: 'custom', flow: 'flowing', customStart: '2025-06-01T21:00', anchorAt: now } }, zone, now);
        expect(bridgeStoryTime(custom, zone)).toEqual({ source: 'custom', flow: 'flowing', customStart: '2025-06-01T21:00' });
        const frozenReal = storyTheaterClock({ ...base, time: { source: 'real', flow: 'frozen', anchorAt: now } }, zone, now);
        expect(bridgeStoryTime(frozenReal, zone)).toEqual({ source: 'custom', flow: 'frozen', customStart: '2026-12-03T12:00' });
    });
});

import { describeStoryTimeZone } from './storyTheaterTime';

describe('設定頁標時區', () => {
    const at = Date.UTC(2026, 11, 3, 16, 51); // 洛杉磯 12/3 08:51、台北 12/4 00:51
    it('角色自己設了洛杉磯：寫出地名、來源、那邊現在幾點', () => {
        const r = describeStoryTimeZone({ id: 'j', name: 'Julian', customTimezoneEnabled: true, customTimezone: 'America/Los_Angeles' } as any, at);
        expect(r.line).toBe('照「Julian」那邊：洛杉磯 / 舊金山 (UTC-8/-7)（TA 自己設的時區），那邊現在是 2026-12-03 08:51 週四。');
        expect(r.hint).toBeUndefined();
    });
    it('沒設時區、還沒選演員：提醒', () => {
        expect(describeStoryTimeZone({ id: 'j', name: 'Julian' } as any, at).hint).toContain('所在城市只管天氣');
        expect(describeStoryTimeZone(undefined, at).hint).toContain('先選好演員');
    });
});
