import { afterEach, describe, expect, it } from 'vitest';
import type { MemoryNode } from './memoryPalace/types';
import type { WorldTimeline } from '../types';
import { setCharNameRegistry, setWorldRegistry } from './charNameRegistry';
import { eraCalendar } from './worldCalendar';
import {
    memoryCalendarFor, memoryClockStamp, memoryDateText, memoryDayStamp, memoryKeyText, memoryWorldYmd,
    memoryWorldYmdToStory, normalizeEpochYears,
} from './memoryCalendar';
import { storyDateLabel } from './storyTimeMap';
import { formatMemoryDateWithDistance, formatMemorySpanWithDistance } from './memoryPalace/memoryDate';
import { absolutizeRelativeTime, memoryContentForRecall, relativeTimeLabels } from './memoryPalace/relativeTime';
import { resolveDateReferences } from './memoryPalace/dateResolver';
import { sceneTimeRange } from './memoryPalace/scenes';
import { extractionLineText, parseMemoryNodesFromBuffer } from './memoryPalace/extraction';
import { memoShortDate, parseDueDateKey } from './memoryPalace/memos';
import { perspectiveCalendar } from './memoryPalace/perspectiveExtraction';

// 記憶上的日期照世界的曆法寫（plans/time-system.md 第 9 節）

const tl: WorldTimeline = { epochLabel: '第三紀元 {年} 年', anchorReal: '2026-11-17', anchorWorld: '3019-03-25' };
const roc = eraCalendar({ style: 'roc' })!;
const at = new Date(2026, 10, 17, 14, 16).getTime();
const DAY = 86_400_000;

afterEach(() => {
    setWorldRegistry([]);
    setCharNameRegistry([]);
});

describe('沒有曆法時一字不差', () => {
    it('日期文字、日期戳、行首時間都跟以前一樣', () => {
        expect(memoryDateText(at, undefined)).toBe('2026年11月17日');
        expect(memoryDayStamp(at, undefined)).toBe('2026-11-17');
        expect(memoryClockStamp(at, undefined)).toBe('2026-11-17 14:16');
        expect(memoryKeyText('2026-11-17', undefined)).toBe('2026年11月17日');
        expect(storyDateLabel('2026-11-17 看了電影', undefined)).toBe('2026-11-17 看了電影');
        expect(formatMemoryDateWithDistance(at, at)).toBe('2026年11月17日（今天）');
        expect(normalizeEpochYears('第三紀元 3019 年', undefined)).toBe('第三紀元 3019 年');
        expect(sceneTimeRange({ start: at, end: at + 3600_000 })).toBe('2026-11-17 14:16～15:16');
    });
    it('照日期找的召回：不給曆法跟以前同一份區間', () => {
        const now = new Date(2026, 10, 17, 14, 16);
        expect(resolveDateReferences('昨天和上個月', now)).toEqual(resolveDateReferences('昨天和上個月', now, undefined));
        expect(resolveDateReferences('24年3月', now)[0].start).toBe(new Date(2024, 2, 1).getTime());
    });
});

describe('架空曆法：日子照時間線平移', () => {
    it('日期文字、日期戳、行首時間、場景時間照時間線寫', () => {
        expect(memoryDateText(at, tl)).toBe('第三紀元 3019 年 3 月 25 日');
        expect(memoryDayStamp(at, tl)).toBe('3019-03-25');
        expect(memoryClockStamp(at, tl)).toBe('3019-03-25 14:16');
        expect(memoryKeyText('2026-11-18', tl)).toBe('第三紀元 3019 年 3 月 26 日');
        expect(sceneTimeRange({ start: at, end: at + 3600_000 }, tl)).toBe('3019-03-25 14:16～15:16');
        expect(sceneTimeRange({ start: at, end: at + DAY }, tl)).toBe('3019-03-25 14:16～3019-03-26 14:16');
    });
    it('記憶日期與「多久以前」：距離照現實的天數，字照時間線', () => {
        expect(formatMemoryDateWithDistance(at, at + 2 * DAY, tl)).toBe(formatMemoryDateWithDistance(at, at + 2 * DAY).replace('2026年11月17日', '第三紀元 3019 年 3 月 25 日'));
        expect(formatMemorySpanWithDistance(at, at + 2 * DAY, at + 3 * DAY, tl)).toContain('第三紀元 3019 年 3 月 25 日～3 月 27 日');
    });
    it('每日／月度總結的日期鍵照時間線寫（存的鍵不動）', () => {
        expect(storyDateLabel('2026-11-17', undefined, tl)).toBe('3019-03-25');
        expect(storyDateLabel('2026/11/17：去看海', undefined, tl)).toBe('3019-03-25：去看海');
        expect(storyDateLabel('2026-11', undefined, tl)).toBe('3019-03');
    });
    it('模型照行首寫回來的日子換回公元', () => {
        const p = memoryWorldYmd({ year: 2026, month: 11, day: 17 }, tl);
        expect(p).toEqual({ year: 3019, month: 3, day: 25 });
        expect(memoryWorldYmdToStory(p, tl)).toEqual({ year: 2026, month: 11, day: 17 });
    });
    it('相對時間補日期：「昨天」照時間線的前一天，「去年」「上個月」照時間線的年月', () => {
        expect(absolutizeRelativeTime('昨天下雨了', '2026-11-17', false, tl)).toBe('第三紀元 3019 年 3 月 24 日下雨了');
        const labels = relativeTimeLabels('去年和上個月', '2026-11-17', tl);
        expect(labels.map(l => l.label)).toEqual(expect.arrayContaining(['第三紀元 3018 年', '第三紀元 3019 年 2 月']));
    });
    it('召回時照角色所在世界找曆法；已經寫成時間線日期的不再補一次', () => {
        setWorldRegistry([{ id: 'w1', timeline: tl }]);
        setCharNameRegistry([{ id: 'c1', name: 'V', groupId: 'w1' }]);
        expect(memoryCalendarFor('c1')).toEqual(tl);
        expect(memoryCalendarFor('nobody')).toBeUndefined();
        const node = {
            id: 'n1', charId: 'c1', content: '昨天跟她去了市集', createdAt: at,
            relativeTimeAnchor: { dateKey: '2026-11-17' },
        } as unknown as MemoryNode;
        const recalled = memoryContentForRecall(node);
        expect(recalled).toContain('3019 年 3 月 24 日');
        expect(memoryContentForRecall({ ...node, content: recalled })).toBe(recalled);
    });
});

describe('年份寫法：日期戳照舊公元，寫成字的換年份', () => {
    it('民國', () => {
        expect(memoryDayStamp(at, roc)).toBe('2026-11-17');
        expect(memoryClockStamp(at, roc)).toBe('2026-11-17 14:16');
        expect(memoryDateText(at, roc)).toBe('民國 115 年 11 月 17 日');
        expect(storyDateLabel('2026-11-17', undefined, roc)).toBe('2026-11-17');
        expect(memoryWorldYmdToStory({ year: 2026, month: 11, day: 17 }, roc)).toEqual({ year: 2026, month: 11, day: 17 });
    });
    it('照日期找：「民國 115 年 3 月」讀成公元 2026 年 3 月', () => {
        expect(normalizeEpochYears('民國 115 年 3 月的事', roc)).toBe('2026年 3 月的事');
        const r = resolveDateReferences('民國115年3月', new Date(2026, 10, 17), roc);
        expect(r[0].start).toBe(new Date(2026, 2, 1).getTime());
    });
});

describe('照日期找的召回：照故事裡的今天與時間線解讀', () => {
    const worldNow = new Date(2026, 10, 17, 10, 0);
    it('「第三紀元 3019 年 3 月 25 日」→ 公元 2026-11-17 那天', () => {
        const r = resolveDateReferences('第三紀元 3019 年 3 月 25 日那天', worldNow, tl);
        expect(r.some(x => x.start === new Date(2026, 10, 17).getTime() && x.end === new Date(2026, 10, 18).getTime())).toBe(true);
    });
    it('「昨天」照故事的今天往前一天（不是手機的昨天）', () => {
        const storyNow = new Date(2026, 4, 5, 20, 0);
        const r = resolveDateReferences('昨天', storyNow, tl);
        expect(r[0].start).toBe(new Date(2026, 4, 4).getTime());
    });
    it('孤立的「3月」是時間線上最近的 3 月（世界的今天是 3019-03-25）', () => {
        const r = resolveDateReferences('3月', worldNow, tl);
        // 3019 年 3 月 1 日 ＝ 公元 2026-10-24；4 月 1 日 ＝ 2026-11-24
        expect(r[0].start).toBe(new Date(2026, 9, 24).getTime());
        expect(r[0].end).toBe(new Date(2026, 10, 24).getTime());
    });
});

describe('寫入：行首、模型回的日期、記事', () => {
    const msg = { id: 1, role: 'user', type: 'text', content: '明天見', timestamp: at } as any;
    it('行首時間照時間線寫', () => {
        expect(extractionLineText(msg, 'V', '你', undefined, false, tl)).toMatch(/^\[3019-03-25 14:16\] /);
        expect(extractionLineText(msg, 'V', '你')).toMatch(/^\[2026-11-17 14:16\] /);
    });
    it('模型照時間線寫的 date 換回公元那天', () => {
        const [node] = parseMemoryNodesFromBuffer([{ content: '我跟她約好見面', date: '3019-03-25', room: 'living_room', importance: 5 }], {
            charId: 'c1', charName: 'V', userLabel: '你', messages: [msg], scenes: [], calendar: tl,
        } as any);
        expect(new Date(node.createdAt).getDate()).toBe(17);
        expect(new Date(node.createdAt).getMonth()).toBe(10);
    });
    it('記事說好的那天：照時間線寫的換回公元；只寫月日照答應那天的時間線年份', () => {
        expect(parseDueDateKey('3019-03-28', '2026-11-17', tl)).toBe('2026-11-20');
        expect(parseDueDateKey('3月28日', '2026-11-17', tl)).toBe('2026-11-20');
        expect(parseDueDateKey('3019-02-30', '2026-11-17', tl)).toBeUndefined();
        expect(parseDueDateKey('11月20日', '2026-11-17')).toBe('2026-11-20');
    });
    it('已有記事的短日期照時間線', () => {
        expect(memoShortDate(at, at, tl)).toBe('3/25');
        expect(memoShortDate(at, at)).toBe('11/17');
        expect(memoShortDate(at - 365 * DAY, at, tl)).toBe('3018/3/25');
    });
    it('好幾個人一起寫：同一個世界照它，不一樣照公元', () => {
        setWorldRegistry([{ id: 'w1', timeline: tl }, { id: 'w2' }]);
        setCharNameRegistry([{ id: 'a', name: 'A', groupId: 'w1' }, { id: 'b', name: 'B', groupId: 'w1' }, { id: 'c', name: 'C', groupId: 'w2' }]);
        expect(perspectiveCalendar([{ id: 'a' }, { id: 'b' }])).toEqual(tl);
        expect(perspectiveCalendar([{ id: 'a' }, { id: 'c' }])).toBeUndefined();
    });
});
