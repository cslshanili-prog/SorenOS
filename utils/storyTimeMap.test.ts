/**
 * 記憶上的日期照私聊時鐘換算（2026-12-16，Liora：「好，按照私聊時鐘」）。
 * 存的照舊是現實時刻，給模型看的時候才換；沒有時鐘一字不差。
 */
import { describe, expect, it } from 'vitest';
import type { DateStoryTime } from '../types';
import { clockFromTime, clockWall, memoryTimeOf } from './dateStoryTime';
import { storyAtFor, storyDateLabel, type StoryTimeMap } from './storyTimeMap';
import { recallDates } from './memoryPalace/formatter';
import { memoryContentForRecall } from './memoryPalace/relativeTime';
import type { MemoryNode } from './memoryPalace/types';

const DAY = 24 * 3600_000;
const H = 3600_000;
const TZ = 'Asia/Taipei';
const wall = (text: string) => new Date(`${text}:00+08:00`).getTime();
/** 本機讀起來是這個時刻（記憶這頭的時間是角色那邊的牆上時間，照本機的 getDate／getHours 讀，2026-12-28） */
const local = (text: string) => new Date(`${text}:00`).getTime();
/** 本機時區的某天中午（記憶日期的格式化照本機時區） */
const noon = (y: number, m: number, d: number) => new Date(y, m - 1, d, 12).getTime();

/** 故事比現實晚 offsetDays 天、照現實往下走的時鐘 */
const shifted = (realNow: number, offsetDays: number): StoryTimeMap => ({
    now: realNow + offsetDays * DAY,
    at: ms => ms + offsetDays * DAY,
});

describe('storyDateLabel：每日／月度總結的日期', () => {
    const time = shifted(noon(2026, 12, 15), -10);

    it('沒有時鐘原樣回', () => {
        expect(storyDateLabel('2026-12-05', undefined)).toBe('2026-12-05');
        expect(storyDateLabel('2026年12月5日', undefined)).toBe('2026年12月5日');
    });

    it('每天的日期照故事換，三種寫法都認', () => {
        expect(storyDateLabel('2026-12-15', time)).toBe('2026-12-05');
        expect(storyDateLabel('2026/12/15', time)).toBe('2026-12-05');
        expect(storyDateLabel('2026年12月15日', time)).toBe('2026-12-05');
        expect(storyDateLabel('2026-1-3', shifted(noon(2026, 1, 3), 2))).toBe('2026-01-05');
    });

    it('月份照月中換，後面的備註留著', () => {
        expect(storyDateLabel('2026-12', time)).toBe('2026-12');
        expect(storyDateLabel('2026-12', shifted(noon(2026, 12, 15), -30))).toBe('2026-11');
        expect(storyDateLabel('2026-12（搬家前的記憶）', shifted(noon(2026, 12, 15), -30))).toBe('2026-11（搬家前的記憶）');
    });

    it('看不懂的不動', () => {
        expect(storyDateLabel('去年夏天', time)).toBe('去年夏天');
        expect(storyDateLabel('2026-12-05 早上', time)).toBe('2026-11-25 早上');
    });
});

describe('記憶跟聊天記錄同一把尺（2026-12-16 Liora：私聊停在 12/4，心聲卻說十天沒聯絡）', () => {
    const real0 = wall('2026-12-15T12:00');

    it('時間停著：以前的事都在停住那一刻，不照現實間隔往回推', () => {
        const frozen = { source: 'custom', flow: 'frozen', customStart: '2026-12-04T18:00', anchorAt: real0 } as DateStoryTime;
        const clock = clockFromTime(frozen, TZ, real0 + 5 * DAY)!;
        const time = memoryTimeOf(clock)!;
        expect(time.now).toBe(local('2026-12-04T18:00'));
        // 現實十天前那件事：故事裡也是 12/4，不是「十天前」
        expect(time.at(real0 - 10 * DAY)).toBe(local('2026-12-04T18:00'));
        expect(time.at(real0 + 3 * DAY)).toBe(local('2026-12-04T18:00'));
        // 跟聊天記錄的時間戳一樣（聊天記錄照角色時區報 clock.map，記憶這頭先換成角色那邊的牆上時間）
        expect(time.at(real0 - 10 * DAY)).toBe(clockWall(clock)(clock.map(real0 - 10 * DAY)));
    });

    it('自定義＋流動：照時鐘的間隔', () => {
        const flowing = { source: 'custom', flow: 'flowing', customStart: '2026-12-04T18:00', anchorAt: real0 } as DateStoryTime;
        const time = memoryTimeOf(clockFromTime(flowing, TZ, real0 + 2 * H))!;
        expect(time.at(real0 - DAY)).toBe(local('2026-12-03T18:00'));
    });

    it('見面來的記憶照那場見面的時鐘，而且不晚於現在', () => {
        const time: StoryTimeMap = {
            now: wall('2026-12-04T18:00'),
            at: () => wall('2026-12-04T18:00'),
            atStory: id => (id === 'date1' ? () => wall('2026-12-04T09:00') : id === 'late' ? () => wall('2026-12-06T09:00') : undefined),
        };
        expect(storyAtFor(time, { kind: 'date', refId: 'date1' })(real0 - 10 * DAY)).toBe(wall('2026-12-04T09:00'));
        expect(storyAtFor(time, { kind: 'date', refId: 'late' })(real0)).toBe(wall('2026-12-04T18:00'));
        expect(storyAtFor(time, { kind: 'chat' })(real0 - 10 * DAY)).toBe(wall('2026-12-04T18:00'));
        expect(storyAtFor(time, { kind: 'date', refId: 'gone' })(real0)).toBe(wall('2026-12-04T18:00'));
    });

    it('沒有時鐘、時間關閉都是 undefined（照現實）', () => {
        expect(memoryTimeOf(null)).toBeUndefined();
        expect(memoryTimeOf(clockFromTime(undefined, TZ, real0))).toBeUndefined();
        expect(memoryTimeOf(clockFromTime({ source: 'off', flow: 'flowing' } as DateStoryTime, TZ, real0))).toBeUndefined();
    });
});

describe('記憶宮殿召回的日期', () => {
    const realNow = noon(2026, 12, 15);

    it('沒有時鐘跟以前一樣', () => {
        const dates = recallDates(realNow);
        expect(dates.day(noon(2026, 12, 5))).toBe('2026年12月5日（約10天前的事）');
    });

    it('時間停在現實十天前：那天的事是「今天」', () => {
        const dates = recallDates(realNow, { now: noon(2026, 12, 5), at: ms => Math.min(ms, noon(2026, 12, 5)) });
        expect(dates.day(noon(2026, 12, 5))).toBe('2026年12月5日（今天）');
        expect(dates.day(noon(2026, 12, 3))).toBe('2026年12月3日（約2天前的事）');
        expect(dates.span(noon(2026, 12, 1), noon(2026, 12, 4))).toBe('2026年12月1日～12月4日（約1天前的事）');
    });

    it('Liora 的情況：私聊停在 12/4 晚上，十天前（現實）見面裡的事是「今天」', () => {
        const storyNow = new Date(2026, 11, 4, 18).getTime();
        const dates = recallDates(realNow, {
            now: storyNow,
            at: () => storyNow,
            atStory: id => (id === 'date1' ? () => new Date(2026, 11, 4, 9).getTime() : undefined),
        });
        const kiss = { source: { kind: 'date', refId: 'date1' } } as Pick<MemoryNode, 'source'>;
        expect(dates.day(noon(2026, 12, 6), kiss)).toBe('2026年12月4日（今天）');
        expect(dates.day(noon(2026, 12, 6))).toBe('2026年12月4日（今天）');
        expect(dates.day(noon(2026, 12, 6))).not.toContain('天前');
    });

    it('內文的「昨天」補的日期照故事那天', () => {
        const node = {
            id: 'm1', charId: 'c1', content: '昨天一起去了海邊', room: 'living_room', tags: [], importance: 5, mood: 'neutral',
            createdAt: noon(2026, 12, 14), relativeTimeAnchor: { dateKey: '2026-12-14', source: 'message' },
        } as unknown as MemoryNode;
        const real = memoryContentForRecall(node);
        const story = memoryContentForRecall(node, undefined, ms => ms - 10 * DAY);
        expect(real).toContain('〔');
        expect(real).not.toBe(story);
        expect(story).toContain('12月3日');
        const fallback = { ...node, relativeTimeAnchor: undefined } as MemoryNode;
        expect(memoryContentForRecall(fallback, undefined, ms => ms - 10 * DAY)).toContain('12月3日');
    });
});

describe('核心上下文的記憶庫日期', () => {
    // 動態 import：context.ts 牽到的模組多，放最後才載
    const build = async (memoryTime?: StoryTimeMap) => {
        const { ContextBuilder } = await import('./context');
        const char = {
            id: 'c1', name: '陸薇寧', systemPrompt: '你是陸薇寧。', description: '',
            refinedMemories: { '2026-12': '這個月一起搬了家' },
            activeMemoryMonths: ['2026-12'],
            memories: [{ id: 'd1', date: '2026-12-15', summary: '去了海邊', mood: 'happy' }],
        } as any;
        return ContextBuilder.buildCoreContext(char, { name: '測試用戶', bio: '' } as any, true, undefined, undefined, memoryTime ? { memoryTime } : undefined);
    };

    it('沒有時鐘跟以前一字不差', async () => {
        const text = await build();
        expect(text).toContain('- [2026-12]: 這個月一起搬了家');
        expect(text).toContain('> 詳細回憶 [2026-12]:');
        expect(text).toContain('  - 2026-12-15 (happy): 去了海邊');
    });

    it('有時鐘照故事的日期寫', async () => {
        const text = await build(shifted(noon(2026, 12, 15), -30));
        expect(text).toContain('- [2026-11]: 這個月一起搬了家');
        expect(text).toContain('> 詳細回憶 [2026-11]:');
        expect(text).toContain('  - 2026-11-15 (happy): 去了海邊');
    });
});
