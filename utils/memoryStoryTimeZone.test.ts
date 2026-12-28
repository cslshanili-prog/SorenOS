/**
 * 記憶的日期照角色那邊的牆上時間（2026-12-28，Liora：角色在舊金山、自定義 12/12，寫進記憶宮殿成了 12/13，
 * 又不是每次都多一天）。故事的時鐘照角色的時區算出絕對時刻，聊天照角色時區寫「12/12 21:00」；
 * 記憶那邊用設備的時區排日期，台北看舊金山早上八點以後就是隔天了。
 * 這裡固定設備在台北、角色在舊金山。角色沒設時區、或跟設備同一個時區時一字不差。
 */
import { afterAll, describe, expect, it } from 'vitest';
import type { CharacterProfile, DateStory, Message } from '../types';

const originalTimeZone = process.env.TZ;
process.env.TZ = 'Asia/Taipei';
afterAll(() => {
    if (originalTimeZone === undefined) delete process.env.TZ;
    else process.env.TZ = originalTimeZone;
});

import { chatMemoryTime, clockFromTime, clockWall, clockWallMap, makeChatClock, memoryTimeOf } from './dateStoryTime';
import { makeLineMemoryTime } from './lineStoryTime';
import { chatMemoryTimeFor, loadMemoryNodeTime, meetingWriteClock } from './lineStoryTimeLoad';
import { tsInTimeZone } from './timezone';
import { nodeStoryAt } from './storyTimeMap';
import { dateStoryLabel } from './dateStory';
import { extractionLineText } from './memoryPalace/extraction';
import { getLocalDateKey } from './localDate';

const H = 3_600_000;
// 現實：台北 12/13 中午（＝舊金山 12/12 晚上八點）
const R = Date.UTC(2026, 11, 13, 4, 0);
const SF = 'America/Los_Angeles';
const char = (over: Partial<CharacterProfile> = {}) => ({
    id: 'c1', name: '凱恩', avatar: '', description: '', systemPrompt: '你是凱恩。', memories: [],
    customTimezoneEnabled: true, customTimezone: SF,
    chatTime: { source: 'custom', flow: 'flowing', customStart: '2026-12-12T20:00', anchorAt: R },
    ...over,
}) as unknown as CharacterProfile;
const meeting = (over: Partial<DateStory> = {}): DateStory => ({
    id: 'd1', charId: 'c1', status: 'ongoing', createdAt: R, updatedAt: R,
    time: { source: 'custom', flow: 'flowing', customStart: '2026-12-12T20:00', anchorAt: R }, ...over,
});
const msg = (id: number, timestamp: number, metadata: Record<string, unknown> = {}) =>
    ({ id, charId: 'c1', role: 'user', type: 'text', content: `第${id}則`, timestamp, metadata }) as unknown as Message;
const dayOf = (ms: number) => getLocalDateKey(new Date(ms));

describe('角色在舊金山、手機在台北', () => {
    it('時鐘記得自己的時區', () => {
        expect(makeChatClock(char(), R + H)?.tz).toBe(SF);
    });
    it('私聊設在 12/12 晚上：記憶裡的現在是 12/12，不是台北的 12/13', () => {
        const time = chatMemoryTime(char(), R + H)!;
        expect(dayOf(time.now)).toBe('2026-12-12');
        expect(new Date(time.now).getHours()).toBe(21);
        expect(dayOf(time.at(R + 2 * H))).toBe('2026-12-12');
        // 舊金山過了午夜才是 12/13
        expect(dayOf(time.at(R + 5 * H))).toBe('2026-12-13');
    });
    it('送去整理的行首時間照舊金山的', () => {
        const line = makeLineMemoryTime(char(), [], R + 3 * H)!;
        const text = extractionLineText(msg(1, R + H), '凱恩', '我', m => line.at(m));
        expect(text.startsWith('[2026-12-12 21:00]')).toBe(true);
    });
    it('見面自己設了時間：那場的記憶與故事名也照舊金山的', () => {
        const host = char({ chatTime: undefined });
        const line = makeLineMemoryTime(host, [meeting()], R + 3 * H)!;
        expect(dayOf(line.at(msg(2, R + H, { source: 'date', dateStoryId: 'd1' })))).toBe('2026-12-12');
        // 私聊照現實的那段照舊金山的日子（照現實的角色也照自己那邊，見下面那組）
        expect(line.at(msg(3, R + H))).toBe(tsInTimeZone(R + H, SF));
        expect(dayOf(line.at(msg(3, R + H)))).toBe('2026-12-12');
        const write = meetingWriteClock(host, meeting(), R + 3 * H)!;
        expect(dayOf(write.timeOf(msg(4, R + H, { source: 'date', dateStoryId: 'd1' })))).toBe('2026-12-12');
        expect(dateStoryLabel(meeting(), host)).toBe('12月12日開始的故事');
    });
    it('自己設的時鐘（群、角色私聊）照它的時區讀', () => {
        const clock = clockFromTime({ source: 'custom', flow: 'flowing', customStart: '2026-12-12T20:00', anchorAt: R }, SF, R + H)!;
        expect(dayOf(clockWall(clock)(clock.now))).toBe('2026-12-12');
        expect(dayOf(clockWallMap(clock)!(R + H))).toBe('2026-12-12');
    });
});

describe('沒有時區差：一字不差', () => {
    it('角色沒設時區：記憶的尺就是時鐘本身', () => {
        const c = char({ customTimezoneEnabled: false, customTimezone: undefined });
        const clock = makeChatClock(c, R + H)!;
        const time = memoryTimeOf(clock)!;
        expect(clock.tz).toBeUndefined();
        expect(time.now).toBe(clock.now);
        expect(time.at(R + 2 * H)).toBe(clock.map(R + 2 * H));
    });
    it('角色跟手機在同一個時區', () => {
        const c = char({ customTimezone: 'Asia/Taipei' });
        const clock = makeChatClock(c, R + H)!;
        const time = memoryTimeOf(clock)!;
        expect(time.now).toBe(clock.now);
        expect(time.at(R + 2 * H)).toBe(clock.map(R + 2 * H));
    });
    it('沒有時鐘、角色沒設時區：沒有', () => {
        const c = char({ chatTime: undefined, customTimezoneEnabled: false, customTimezone: undefined });
        expect(chatMemoryTime(c, R)).toBeUndefined();
        expect(makeLineMemoryTime(c, [], R)).toBeNull();
        expect(memoryTimeOf(null, undefined, R)).toBeUndefined();
        expect(meetingWriteClock(c, meeting({ time: undefined }), R)).toBeUndefined();
    });
    it('沒有時鐘、角色跟手機同一個時區：沒有', () => {
        const c = char({ chatTime: undefined, customTimezone: 'Asia/Taipei' });
        expect(chatMemoryTime(c, R)).toBeUndefined();
        expect(makeLineMemoryTime(c, [], R)).toBeNull();
        expect(memoryTimeOf(null, 'Asia/Taipei', R)).toBeUndefined();
        expect(meetingWriteClock(c, meeting({ time: undefined }), R)).toBeUndefined();
        expect(dateStoryLabel(meeting({ time: undefined, createdAt: R }), c)).toBe('12月13日開始的故事');
    });
});

/**
 * 照現實的角色在舊金山（2026-12-28 第二件，Liora：「照現實時間的角色就按照他的時區比較合理」）：
 * 時間沒設也照舊金山的日子記、照舊金山的日子想起來，跟聊天記錄的時間戳同一套。
 */
describe('照現實的角色在舊金山、手機在台北', () => {
    const real = () => char({ chatTime: undefined });
    it('記憶裡的現在是舊金山的 12/12 晚上', () => {
        const time = chatMemoryTime(real(), R)!;
        expect(dayOf(time.now)).toBe('2026-12-12');
        expect(new Date(time.now).getHours()).toBe(20);
        expect(dayOf(time.at(R + 3 * H))).toBe('2026-12-12');
        expect(dayOf(time.at(R + 4 * H))).toBe('2026-12-13');
        expect(memoryTimeOf(null, SF, R)!.now).toBe(time.now);
    });
    it('送去整理的行首時間照舊金山的', () => {
        const line = makeLineMemoryTime(real(), [], R)!;
        expect(line.now).toBe(tsInTimeZone(R, SF));
        const text = extractionLineText(msg(1, R - H), '凱恩', '我', m => line.at(m));
        expect(text.startsWith('[2026-12-12 19:00]')).toBe(true);
    });
    it('見面沒設時間：寫進宮殿、故事名照舊金山的那天', () => {
        const story = meeting({ time: undefined });
        const write = meetingWriteClock(real(), story, R)!;
        expect(dayOf(write.timeOf(msg(2, R, { source: 'date', dateStoryId: 'd1' })))).toBe('2026-12-12');
        expect(dateStoryLabel(story, real())).toBe('12月12日開始的故事');
    });
    it('見面時間關著：照舊金山的日子', () => {
        const time = memoryTimeOf({ now: R, frozen: false, custom: false, map: ms => ms, off: true }, SF, R + H)!;
        expect(time.now).toBe(tsInTimeZone(R, SF));
        expect(dayOf(time.at(R))).toBe('2026-12-12');
    });
    it('召回與舊記憶整理（讀資料庫的那兩條）也照舊金山的', async () => {
        const recall = await chatMemoryTimeFor(real(), R);
        expect(recall && dayOf(recall.now)).toBe('2026-12-12');
        const nodeTime = await loadMemoryNodeTime(real(), R);
        expect(nodeTime).toBeDefined();
        expect(dayOf(nodeStoryAt(nodeTime, {}, R - H))).toBe('2026-12-12');
    });
});
