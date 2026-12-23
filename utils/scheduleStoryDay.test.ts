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

// ── 2026-12-23：日程照故事的日子存、照故事的日子讀 ──────────────────────
import { afterEach, beforeEach, vi } from 'vitest';
import type { CharacterProfile, DailySchedule } from '../types';
import { buildPastDayBlock, scheduleClockFor, scheduleStoryAt, scheduleTodayKey, scheduleUsesStoryDays, scheduleWallAt } from './scheduleStoryDay';
import { getScheduleWallClock, getCurrentScheduleSlotIndex } from './scheduleTime';
import { decideAutoTarget } from './scheduleAutoRun';
import { charSchedulePerson } from './schedulePerson';
import { personRealTodayKey, personTodayKey } from './scheduleGenerator';
import { buildScheduleGenerateResult, parseScheduleGenerateResult, scheduleJobStoryDate } from './amsgScheduleJob';
import { renderFireSceneBlock, type AmsgFireScene } from './amsgFireScene';
import { markPastIncidentsSeen } from './incidentAlert';
import { DB } from './db';
import { getDailyScheduleForChar } from './dailySchedule';

const char = (chatTime?: DateStoryTime): CharacterProfile => ({
    id: 'julian', name: 'Julian', customTimezoneEnabled: true, customTimezone: TZ, scheduleFeatureEnabled: true, chatTime,
} as unknown as CharacterProfile);
const FROZEN = { source: 'custom', flow: 'frozen', customStart: '2026-12-04T18:00', anchorAt: ANCHOR } as DateStoryTime;
const FLOWING = { source: 'custom', flow: 'flowing', customStart: '2026-12-04T18:00', anchorAt: ANCHOR } as DateStoryTime;

describe('角色日程的今天照主線私聊的時鐘', () => {
    beforeEach(() => { vi.useFakeTimers({ toFake: ['Date'] }); vi.setSystemTime(REAL_NOW); });
    afterEach(() => { vi.useRealTimers(); });

    it('沒設時間（或真實＋流動）照現實，跟以前一樣', () => {
        for (const c of [char(), char({ source: 'real', flow: 'flowing' } as DateStoryTime)]) {
            expect(scheduleUsesStoryDays(c)).toBe(false);
            expect(scheduleClockFor(c)).toBeNull();
            expect(scheduleStoryAt(c, REAL_NOW)).toBe(REAL_NOW);
            expect(scheduleTodayKey(c, REAL_NOW)).toBe('2026-12-16');
        }
    });

    it('時間停著：今天一直是停住的那天、鐘點停在 18:00；現實過了幾天也不換', () => {
        const c = char(FROZEN);
        expect(scheduleUsesStoryDays(c)).toBe(true);
        expect(scheduleTodayKey(c, REAL_NOW)).toBe('2026-12-04');
        expect(scheduleTodayKey(c, REAL_NOW + 3 * 86_400_000)).toBe('2026-12-04');
        expect(scheduleWallAt(c, new Date(REAL_NOW)).getHours()).toBe(18);
        expect(getScheduleWallClock(c, new Date(REAL_NOW)).getHours()).toBe(18);
    });

    it('自定義＋流動：照錨點往前走；現在的時段照故事的鐘點挑', () => {
        const c = char(FLOWING);
        // 現實過了 5 天 15 小時：故事在 12/10 09:00
        expect(scheduleTodayKey(c, REAL_NOW)).toBe('2026-12-10');
        expect(scheduleWallAt(c, new Date(REAL_NOW)).getHours()).toBe(9);
        const slots = [{ startTime: '08:00', activity: '早餐' }, { startTime: '12:00', activity: '午餐' }] as DailySchedule['slots'];
        expect(getCurrentScheduleSlotIndex(slots, c, new Date(REAL_NOW))).toBe(0);
    });

    it('時間跳轉之後今天跟著換', () => {
        const jumped = { ...FROZEN, jumps: [{ id: 'j1', at: wall('2026-12-15T10:00'), from: wall('2026-12-04T18:00'), to: wall('2026-12-06T10:18'), frozen: true, by: 'user' }] } as DateStoryTime;
        expect(scheduleTodayKey(char(jumped), REAL_NOW)).toBe('2026-12-06');
    });

    it('身份卡照現實；角色的生成「今天」照故事', () => {
        const p = charSchedulePerson(char(FROZEN));
        expect(personTodayKey(p, new Date(REAL_NOW))).toBe('2026-12-04');
        expect(personRealTodayKey(p, new Date(REAL_NOW))).toBe('2026-12-16');
        expect(personTodayKey({ timezone: TZ }, new Date(REAL_NOW))).toBe('2026-12-16');
    });

    it('讀今天的日程讀故事的那天', async () => {
        const c = char(FROZEN);
        await DB.saveDailySchedule({ id: 'julian_2026-12-04', charId: 'julian', date: '2026-12-04', slots: [{ startTime: '18:00', activity: '在暗房' }], generatedAt: 1 } as DailySchedule);
        await DB.saveDailySchedule({ id: 'julian_2026-12-16', charId: 'julian', date: '2026-12-16', slots: [{ startTime: '18:00', activity: '現實那天' }], generatedAt: 1 } as DailySchedule);
        const got = await getDailyScheduleForChar(c, new Date(REAL_NOW));
        expect(got?.slots[0].activity).toBe('在暗房');
        await DB.deleteDailySchedule('julian', '2026-12-04');
        await DB.deleteDailySchedule('julian', '2026-12-16');
    });
});

describe('自動生成照故事的日子', () => {
    beforeEach(() => { vi.useFakeTimers({ toFake: ['Date'] }); vi.setSystemTime(REAL_NOW); });
    afterEach(() => { vi.useRealTimers(); });

    it('時間停著：排的是停住那天，不會每天換一天重排', () => {
        const p = charSchedulePerson(char(FROZEN));
        const auto = { enabled: true, every: 'day' as const, ahead: 0 as const };
        expect(decideAutoTarget(p, auto, new Date(REAL_NOW), false)).toEqual({ dateKey: '2026-12-04', mode: 'day' });
        expect(decideAutoTarget(p, auto, new Date(REAL_NOW + 2 * 86_400_000), false)).toEqual({ dateKey: '2026-12-04', mode: 'day' });
    });

    it('提早一天：故事裡過了 20:00 才排故事的明天', () => {
        const p = charSchedulePerson(char(FROZEN)); // 停在 18:00
        const auto = { enabled: true, every: 'day' as const, ahead: 1 as const };
        expect(decideAutoTarget(p, auto, new Date(REAL_NOW), false)?.dateKey).toBe('2026-12-04');
        const late = charSchedulePerson(char({ ...FROZEN, customStart: '2026-12-04T21:30' } as DateStoryTime));
        expect(decideAutoTarget(late, auto, new Date(REAL_NOW), false)?.dateKey).toBe('2026-12-05');
    });
});

describe('補寫過去的日子', () => {
    it('過去的日子多一段「這天已經過去了」；今天、以後一字不差', () => {
        const block = buildPastDayBlock('2026-12-03', '2026-12-04');
        expect(block).toContain('這天已經過去了');
        expect(block).toContain('昨天（2026-12-03）');
        expect(block).toContain('聊天記錄、記憶裡提到那天發生過的事');
        expect(buildPastDayBlock('2026-11-30', '2026-12-04')).toContain('4 天前');
        expect(buildPastDayBlock('2026-12-04', '2026-12-04')).toBe('');
        expect(buildPastDayBlock('2026-12-05', '2026-12-04')).toBe('');
    });
});

describe('雲端：照現實到點、存到故事的那天', () => {
    it('結果帶回 storyDate；跟 dateKey 一樣就不帶；壞的不認', () => {
        const r = buildScheduleGenerateResult({ charId: 'julian', dateKey: '2026-12-16', storyDate: '2026-12-04', parsed: { slots: [] }, generatedAt: 5 });
        expect(r.storyDate).toBe('2026-12-04');
        expect(parseScheduleGenerateResult(JSON.parse(JSON.stringify(r)))?.storyDate).toBe('2026-12-04');
        expect('storyDate' in buildScheduleGenerateResult({ charId: 'julian', dateKey: '2026-12-16', storyDate: '2026-12-16', parsed: {}, generatedAt: 5 })).toBe(false);
        expect(parseScheduleGenerateResult({ ...r, storyDate: '12/04' })?.storyDate).toBeUndefined();
        expect(scheduleJobStoryDate({ days: [{ date: '2026-12-16', storyDate: '2026-12-04', extra: '' }] }, '2026-12-16')).toBe('2026-12-04');
        expect(scheduleJobStoryDate({ days: [{ date: '2026-12-16', extra: '' }] }, '2026-12-16')).toBeUndefined();
    });

    it('主動消息到點：故事日子的表照聊天的時鐘比日期，過了現實午夜也照用', () => {
        const scene: AmsgFireScene = {
            charId: 'julian', dateKey: '2026-12-04', storyDay: true, songPool: [],
            schedule: { slots: [{ startTime: '17:00', activity: '在暗房沖片' }] },
        };
        const story = wall('2026-12-04T18:00');
        expect(renderFireSceneBlock(scene, REAL_NOW, { tzId: TZ }, { slotNowMs: story })).toContain('在暗房沖片');
        // 沒標 storyDay（舊包）照現實比：對不上就整段不用
        const { storyDay: _s, ...old } = scene;
        expect(renderFireSceneBlock(old, REAL_NOW, { tzId: TZ }, { slotNowMs: story })).toBe('');
    });
});

describe('突發事件「過了沒」照日程的時鐘', () => {
    it('預覽套用：照故事的這一刻比，記上的是現實的時刻', () => {
        const incidents = [{ id: 'i1', time: '17:00', title: '停電' }, { id: 'i2', time: '20:00', title: '下雨' }] as any;
        const out = markPastIncidentsSeen(incidents, '2026-12-04', TZ, wall('2026-12-04T18:00'), REAL_NOW)!;
        expect(out[0].shownAt).toBe(REAL_NOW);
        expect(out[1].shownAt).toBeUndefined();
    });
});
