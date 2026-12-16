/**
 * 日程生成照私聊的時鐘（2026-12-16 Liora：私聊停在 12/4，日程照現實的 12/16 寫出「十天沒說話」）。
 */
import { describe, expect, it } from 'vitest';
import type { DateStoryTime } from '../types';
import { clockFromTime } from './dateStoryTime';
import { daysBetweenKeys, scheduleStoryShift, storyDayLabels } from './scheduleStoryDay';
import { buildTodosBlock, parseMultiDayResult } from './scheduleGenParts';
import { buildScheduleJobInput, buildScheduleJobMessages, parseScheduleJobInput } from './amsgScheduleJob';
import type { CalendarEvent, Participant } from '../types';

const TZ = 'Asia/Taipei';
const wall = (text: string) => new Date(`${text}:00+08:00`).getTime();
/** 現實：12/16 中午；私聊的時間在現實 12/10 設成 12/4 晚上 */
const REAL_NOW = wall('2026-12-16T12:00');
const ANCHOR = wall('2026-12-10T21:00');

describe('scheduleStoryShift：真實的這天在故事裡是哪天', () => {
    it('沒時鐘、時間關著是 0', () => {
        expect(scheduleStoryShift(null, TZ, '2026-12-16', REAL_NOW)).toBe(0);
        expect(scheduleStoryShift({ map: ms => ms, off: true }, TZ, '2026-12-16', REAL_NOW)).toBe(0);
    });

    it('時間停著：今天、明天都落在停住的那天', () => {
        const frozen = { source: 'custom', flow: 'frozen', customStart: '2026-12-04T18:00', anchorAt: ANCHOR } as DateStoryTime;
        const clock = clockFromTime(frozen, TZ, REAL_NOW)!;
        expect(scheduleStoryShift(clock, TZ, '2026-12-16', REAL_NOW)).toBe(-12);
        expect(storyDayLabels(-12).toStory('2026-12-16')).toBe('2026-12-04');
        expect(scheduleStoryShift(clock, TZ, '2026-12-17', REAL_NOW)).toBe(-13);
        expect(storyDayLabels(-13).toStory('2026-12-17')).toBe('2026-12-04');
    });

    it('自定義＋流動：照錨點平移', () => {
        const flowing = { source: 'custom', flow: 'flowing', customStart: '2026-12-04T18:00', anchorAt: ANCHOR } as DateStoryTime;
        const clock = clockFromTime(flowing, TZ, REAL_NOW)!;
        // 現實過了 5 天 15 小時：故事在 12/10 上午
        expect(storyDayLabels(scheduleStoryShift(clock, TZ, '2026-12-16', REAL_NOW)).toStory('2026-12-16')).toBe('2026-12-10');
        expect(storyDayLabels(scheduleStoryShift(clock, TZ, '2026-12-17', REAL_NOW)).toStory('2026-12-17')).toBe('2026-12-11');
    });

    it('真實＋流動的時鐘是 0', () => {
        const real = { source: 'real', flow: 'flowing' } as DateStoryTime;
        const clock = clockFromTime(real, TZ, REAL_NOW);
        expect(scheduleStoryShift(clock, TZ, '2026-12-16', REAL_NOW)).toBe(0);
    });

    it('換過去再換回來；跨月也對', () => {
        const { toStory, toReal } = storyDayLabels(-12);
        expect(toStory('2026-12-03')).toBe('2026-11-21');
        expect(toReal(toStory('2026-12-03'))).toBe('2026-12-03');
        expect(daysBetweenKeys('2026-11-30', '2026-12-02')).toBe(2);
        expect(storyDayLabels(0).toStory('2026-12-16')).toBe('2026-12-16');
    });
});

describe('提示詞與解析跟著換', () => {
    const me: Participant = { kind: 'char', id: 'julian' };
    const todo = { id: 't1', kind: 'todo', title: '沖洗洛城的膠卷', start: '2026-12-20', owner: me } as unknown as CalendarEvent;

    it('待辦的截止日照故事寫，過期照真實比', () => {
        const { toStory } = storyDayLabels(-12);
        const block = buildTodosBlock([todo], me, '2026-12-16', 8, toStory);
        expect(block).toContain('截止 2026-12-08');
        expect(buildTodosBlock([todo], me, '2026-12-16')).toContain('截止 2026-12-20');
    });

    it('一週：模型回的是故事日期，對回真實日子', () => {
        const { toStory } = storyDayLabels(-12);
        const dates = ['2026-12-16', '2026-12-17'];
        const slot = { startTime: '09:00', activity: '去暗房', description: '沖片' };
        const parsed = { days: [{ date: '2026-12-05', slots: [slot] }, { date: '2026-12-04', slots: [slot] }] };
        const result = parseMultiDayResult(parsed, dates, [], me, [], false, toStory);
        expect([...result.days.keys()].sort()).toEqual(dates);
        // 沒帶 labelOf 時照舊：日期寫錯的照順序補
        const plain = parseMultiDayResult({ days: [{ date: '2026-12-16', slots: [slot] }] }, dates, [], me, [], false);
        expect([...plain.days.keys()]).toEqual(['2026-12-16']);
    });

    it('雲端：有 storyDate 時「這天是」寫故事的日子，沒有照舊', () => {
        const base = {
            charId: 'julian', charName: 'Julian', userName: 'Liora', style: 'lifestyle' as const, tzId: TZ, ahead: 0 as const,
            baseContext: '人設', chatHistoryBlock: '', refreshedAt: 1,
        };
        const job = parseScheduleJobInput(JSON.stringify(buildScheduleJobInput({ ...base, days: [{ date: '2026-12-16', storyDate: '2026-12-04', extra: '' }] })))!;
        expect(job.days[0].storyDate).toBe('2026-12-04');
        const text = buildScheduleJobMessages(job, '2026-12-16')![0].content;
        expect(text).toContain('這天是 2026-12-04');
        expect(text).not.toContain('2026-12-16');

        const plain = parseScheduleJobInput(buildScheduleJobInput({ ...base, days: [{ date: '2026-12-16', extra: '' }] }))!;
        expect('storyDate' in plain.days[0]).toBe(false);
        expect(buildScheduleJobMessages(plain, '2026-12-16')![0].content).toContain('這天是 2026-12-16');
    });
});
