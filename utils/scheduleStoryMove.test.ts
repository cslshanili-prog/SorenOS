/**
 * 日程舊資料搬家：12/16～12/23 照現實日子存、內容照故事日子寫的，搬到當初寫的那天。
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { CharacterProfile, DailySchedule, DateStoryTime } from '../types';
import { SCHEDULE_SHIFT_SHIPPED_AT, clockAsOf, moveShiftedSchedulesOnce, planScheduleMoves, shiftedStoryDayOf } from './scheduleStoryMove';
import { DB } from './db';

const TZ = 'Asia/Taipei';
const wall = (text: string) => new Date(`${text}:00+08:00`).getTime();
const ANCHOR = wall('2026-12-17T09:00');
const char = (chatTime?: DateStoryTime): CharacterProfile => ({
    id: 'mover', name: 'Mover', customTimezoneEnabled: true, customTimezone: TZ, scheduleFeatureEnabled: true, chatTime,
} as unknown as CharacterProfile);
const FLOWING = { source: 'custom', flow: 'flowing', customStart: '2026-12-05T09:00', anchorAt: ANCHOR } as DateStoryTime;
const FROZEN = { source: 'custom', flow: 'frozen', customStart: '2026-12-05T09:00', anchorAt: ANCHOR } as DateStoryTime;

describe('planScheduleMoves', () => {
    it('照當初寫的日子搬；目標有了不搬；新的（storyDay）不碰', () => {
        const list = [
            { date: '2026-12-18', generatedAt: 3 },
            { date: '2026-12-19', generatedAt: 2 },
            { date: '2026-12-06', generatedAt: 1 },
            { date: '2026-12-20', generatedAt: 4, storyDay: true as const },
        ];
        const to: Record<string, string> = { '2026-12-18': '2026-12-06', '2026-12-19': '2026-12-07', '2026-12-20': '2026-12-08' };
        expect(planScheduleMoves(list, s => to[s.date] || null)).toEqual([{ from: '2026-12-19', to: '2026-12-07' }]);
    });

    it('好幾天落在同一天（時間停著）：只搬最晚生成的', () => {
        const list = [{ date: '2026-12-18', generatedAt: 1 }, { date: '2026-12-19', generatedAt: 5 }, { date: '2026-12-20', generatedAt: 3 }];
        expect(planScheduleMoves(list, () => '2026-12-05')).toEqual([{ from: '2026-12-19', to: '2026-12-05' }]);
    });

    it('搬走空出來的那天，別份可以搬進去', () => {
        const list = [{ date: '2026-12-18', generatedAt: 1 }, { date: '2026-12-19', generatedAt: 2 }];
        const to: Record<string, string> = { '2026-12-19': '2026-12-18', '2026-12-18': '2026-12-17' };
        expect(planScheduleMoves(list, s => to[s.date])).toEqual([{ from: '2026-12-18', to: '2026-12-17' }, { from: '2026-12-19', to: '2026-12-18' }]);
    });
});

describe('shiftedStoryDayOf', () => {
    it('那版上線前、這份時間設定之前生成的不知道是什麼，不搬', () => {
        const c = char(FLOWING);
        expect(shiftedStoryDayOf(c, { date: '2026-12-15', generatedAt: SCHEDULE_SHIFT_SHIPPED_AT - 1000 })).toBeNull();
        expect(shiftedStoryDayOf(c, { date: '2026-12-17', generatedAt: ANCHOR - 1000 })).toBeNull();
        expect(shiftedStoryDayOf(char(), { date: '2026-12-18', generatedAt: wall('2026-12-18T08:00') })).toBeNull();
    });

    it('流動：照生成那一刻的時鐘換（當天、往後排的都對）', () => {
        const c = char(FLOWING);
        expect(shiftedStoryDayOf(c, { date: '2026-12-18', generatedAt: wall('2026-12-18T08:00') })).toBe('2026-12-06');
        expect(shiftedStoryDayOf(c, { date: '2026-12-19', generatedAt: wall('2026-12-18T21:00') })).toBe('2026-12-07');
    });

    it('靜止：都落在停住的那天', () => {
        const c = char(FROZEN);
        expect(shiftedStoryDayOf(c, { date: '2026-12-19', generatedAt: wall('2026-12-19T08:00') })).toBe('2026-12-05');
        expect(shiftedStoryDayOf(c, { date: '2026-12-21', generatedAt: wall('2026-12-21T08:00') })).toBe('2026-12-05');
    });

    it('時鐘只算生成那時已經跳過的', () => {
        const jumped = { ...FROZEN, jumps: [{ id: 'j', at: wall('2026-12-20T12:00'), from: wall('2026-12-05T09:00'), to: wall('2026-12-08T10:00'), frozen: true, by: 'user' }] } as DateStoryTime;
        const c = char(jumped);
        expect(clockAsOf(c, wall('2026-12-19T08:00'))).not.toBeNull();
        expect(shiftedStoryDayOf(c, { date: '2026-12-19', generatedAt: wall('2026-12-19T08:00') })).toBe('2026-12-05');
        expect(shiftedStoryDayOf(c, { date: '2026-12-21', generatedAt: wall('2026-12-21T08:00') })).toBe('2026-12-08');
    });
});

describe('moveShiftedSchedulesOnce', () => {
    beforeEach(() => { vi.useFakeTimers({ toFake: ['Date'] }); vi.setSystemTime(wall('2026-12-23T19:00')); localStorage.clear(); });
    afterEach(() => { vi.useRealTimers(); });

    it('搬到故事的那天、標記照故事的日子存；同一個角色只做一次', async () => {
        const c = char(FLOWING);
        const s = { id: 'mover_2026-12-18', charId: 'mover', date: '2026-12-18', slots: [{ startTime: '09:00', activity: '去暗房' }], generatedAt: wall('2026-12-18T08:00') } as DailySchedule;
        await DB.saveDailySchedule(s);
        expect(await moveShiftedSchedulesOnce([c])).toBe(1);
        expect(await DB.getDailySchedule('mover', '2026-12-18')).toBeFalsy();
        const moved = await DB.getDailySchedule('mover', '2026-12-06');
        expect(moved?.slots[0].activity).toBe('去暗房');
        expect(moved?.storyDay).toBe(true);
        expect(moved?.id).toBe('mover_2026-12-06');
        // 再跑一次不動
        await DB.saveDailySchedule({ ...s, id: 'mover_2026-12-19', date: '2026-12-19', generatedAt: wall('2026-12-19T08:00') });
        expect(await moveShiftedSchedulesOnce([c])).toBe(0);
        expect(await DB.getDailySchedule('mover', '2026-12-19')).toBeTruthy();
        await DB.deleteDailySchedule('mover', '2026-12-06');
        await DB.deleteDailySchedule('mover', '2026-12-19');
    });
});
