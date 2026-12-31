import { describe, expect, it } from 'vitest';
import type { CharacterProfile, DateStoryTime, MemoryFragment, Message, WorldTimeline } from '../types';
import { chatMemoryTime } from './dateStoryTime';
import { storyDateLabel } from './storyTimeMap';
import {
    fragmentDateLabel, fragmentDayLabel, fragmentStoryDay, normalizeDayKey, storyDateFields, wallDayKey, withStoryDate,
} from './memoryFragmentDate';
import { archiveDayView } from './archiveStoryTime';
import { buildAutoArchiveFragments, nodeStoryAt } from './memoryPalace/pipeline';
import type { MemoryNode } from './memoryPalace/types';

// Liora 2026-12-31：Julian 的私聊設在 12/2，神經鏈接「記憶」卻照現實那天（12/15、12/26）分組
const noon = (y: number, m: number, d: number) => new Date(y, m - 1, d, 12).getTime();
const R = new Date(2026, 11, 26, 22, 10).getTime(); // 現實 12/26 晚上
const chatTime: DateStoryTime = { source: 'custom', flow: 'flowing', customStart: '2026-12-02T22:10', anchorAt: R };
const julian = (over: Partial<CharacterProfile> = {}) => ({
    id: 'c1', name: 'Julian', avatar: '', description: '', systemPrompt: '', memories: [], chatTime, ...over,
}) as unknown as CharacterProfile;
const frag = (over: Partial<MemoryFragment> = {}): MemoryFragment => ({ id: 'f1', date: '2026-12-26', summary: '她說 just arrived', mood: 'palace', ...over });

describe('神經鏈接記憶在故事裡的日子', () => {
    const time = chatMemoryTime(julian(), R);

    it('沒有時間設定、沒有 storyDate：就是現實那天', () => {
        expect(fragmentStoryDay(frag())).toBe('2026-12-26');
        expect(fragmentStoryDay(frag({ date: 'unknown' }))).toBe('unknown');
    });

    it('有時間設定：現實那天照私聊的時鐘換成故事裡的那天', () => {
        expect(time).toBeTruthy();
        expect(fragmentStoryDay(frag(), time)).toBe('2026-12-02');
    });

    it('記了 storyDate 就照它（用戶改的、寫的那一刻記的）', () => {
        expect(fragmentStoryDay(frag({ storyDate: '2026-12-04' }), time)).toBe('2026-12-04');
        expect(fragmentStoryDay(frag({ storyDate: '亂寫' }), time)).toBe('2026-12-02');
    });

    it('給模型看的那行：沒有 storyDate 跟原本那套一字不差', () => {
        expect(fragmentDateLabel(frag(), undefined)).toBe(storyDateLabel('2026-12-26', undefined, undefined));
        expect(fragmentDateLabel(frag(), time)).toBe(storyDateLabel('2026-12-26', time, undefined));
        expect(fragmentDateLabel(frag({ storyDate: '2026-12-04' }), time)).toBe('2026-12-04');
    });

    it('架空曆法的世界照世界的寫（標題與給模型看的都是）', () => {
        const tl: WorldTimeline = { epochLabel: '第三紀元 {年} 年', anchorReal: '2026-11-17', anchorWorld: '3019-03-25' };
        const label = fragmentDayLabel('2026-12-04', tl);
        expect(label).not.toBe('2026-12-04');
        expect(label).toContain('3019');
        expect(fragmentDateLabel(frag({ storyDate: '2026-12-04' }), time, tl)).toBe(label);
        expect(fragmentDayLabel('2026-12-04')).toBe('2026-12-04');
    });

    it('編輯框：跟照時間設定算的一樣就不存，不一樣才記', () => {
        expect(withStoryDate(frag(), '2026-12-02', '2026-12-02')).not.toHaveProperty('storyDate');
        expect(withStoryDate(frag({ storyDate: '2026-12-04' }), '', '2026-12-02')).not.toHaveProperty('storyDate');
        expect(withStoryDate(frag(), '2026-12-04', '2026-12-02').storyDate).toBe('2026-12-04');
        expect(normalizeDayKey('2026/1/5')).toBe('2026-01-05');
    });

    it('寫的時候：有時鐘一定記那一刻的日子，沒時鐘一字不差', () => {
        expect(storyDateFields(undefined)).toEqual({});
        expect(storyDateFields(noon(2026, 12, 2))).toEqual({ storyDate: '2026-12-02' });
        expect(wallDayKey(noon(2026, 12, 2))).toBe('2026-12-02');
    });
});

describe('寫進神經鏈接的那一條帶故事的日子', () => {
    const node = (id: string, createdAt: number) => ({
        id, charId: 'c1', content: `記憶${id}`, room: 'living_room', tags: [], importance: 5, mood: 'neutral', createdAt,
    }) as unknown as MemoryNode;
    const shiftDays = (days: number) => ({
        at: () => (ms: number) => ms - days * 86_400_000,
        now: () => Date.now(),
    });

    it('關聯宮殿：每一條記它在故事裡那天', () => {
        const out = buildAutoArchiveFragments([node('a', noon(2026, 12, 26))], 7, true, undefined, nodeStoryAt(shiftDays(24)))!;
        expect(out.fragments[0].date).toBe('2026-12-26');
        expect(out.fragments[0]).toMatchObject({ storyDate: '2026-12-02' });
    });

    it('照天歸檔：那一天的第一條在故事裡是哪天', () => {
        const out = buildAutoArchiveFragments([node('a', noon(2026, 12, 26)), node('b', noon(2026, 12, 26) + 3_600_000)], 7, false, undefined, nodeStoryAt(shiftDays(24)))!;
        expect(out.fragments).toHaveLength(1);
        expect(out.fragments[0]).toMatchObject({ date: '2026-12-26', storyDate: '2026-12-02' });
    });

    it('沒有時鐘：跟以前一樣，沒有 storyDate', () => {
        const out = buildAutoArchiveFragments([node('a', noon(2026, 12, 26))], 7, true)!;
        expect(out.fragments[0]).not.toHaveProperty('storyDate');
        expect(nodeStoryAt(undefined)).toBeUndefined();
    });

    it('照天總結（聊天設定全量歸檔、神經鏈接歸檔某日）：回傳那天第一則的故事時刻', () => {
        const msgs = [
            { id: 1, charId: 'c1', role: 'user', type: 'text', content: 'just arrived', timestamp: noon(2026, 12, 26) },
            { id: 2, charId: 'c1', role: 'assistant', type: 'text', content: 'Good.', timestamp: noon(2026, 12, 26) + 60_000 },
        ] as unknown as Message[];
        const clock = { timeOf: (m: { timestamp: number }) => m.timestamp - 24 * 86_400_000 } as never;
        const view = archiveDayView(msgs, '2026-12-26', clock, m => m.content);
        expect(view.dateText).toBe('2026-12-02');
        expect(wallDayKey(view.storyAt!)).toBe('2026-12-02');
        expect(archiveDayView(msgs, '2026-12-26', undefined, m => m.content)).not.toHaveProperty('storyAt');
    });
});

describe('核心上下文照 storyDate 寫那一條的日子', () => {
    it('改過日期的那條照改的寫，其他照原本那套', async () => {
        const { ContextBuilder } = await import('./context');
        const char = {
            id: 'c1', name: 'Julian', systemPrompt: '你是 Julian。', description: '',
            refinedMemories: { '2026-12': '這個月她出差' },
            activeMemoryMonths: ['2026-12'],
            memories: [
                { id: 'd1', date: '2026-12-26', summary: '她說 just arrived', mood: 'palace', storyDate: '2026-12-02' },
                { id: 'd2', date: '2026-12-15', summary: '一起吃了早餐', mood: 'happy' },
            ],
        } as any;
        const text = ContextBuilder.buildCoreContext(char, { name: 'Lily', bio: '' } as any, true);
        expect(text).toContain('  - 2026-12-02 (palace): 她說 just arrived');
        expect(text).toContain('  - 2026-12-15 (happy): 一起吃了早餐');
    });
});
