import { describe, expect, it } from 'vitest';
import type { DateStory, Message } from '../types';
import { buildDateStoryList, chapterBreaks, formatStoryListExport, itemOfMessage, planStoryMerge, storyFromLegacy } from './dateStoryList';

const msg = (id: number, ts: number, extra: Record<string, unknown> = {}, role: Message['role'] = 'assistant'): Message => ({
    id, charId: 'c1', role, type: 'text', content: `m${id}`, timestamp: ts, metadata: { source: 'date', ...extra },
} as Message);

const story = (id: string, patch: Partial<DateStory> = {}): DateStory => ({
    id, charId: 'c1', status: 'completed', createdAt: 0, updatedAt: 0, ...patch,
});

const DAY = 86400000;
const t0 = new Date(2026, 9, 24, 20, 0).getTime();

describe('見面記錄的故事清單', () => {
    const stories = [
        story('a', { title: '篝火約會', createdAt: t0 + DAY, completedAt: t0 + DAY + 3600000, palaceExtractedThroughId: 12 }),
        story('b', { title: '一夜清晨', status: 'ongoing', createdAt: t0 + 2 * DAY, summaries: [{ id: 's', text: '前情', fromMessageId: 20, toMessageId: 21, messageCount: 2, createdAt: 1, kind: 'auto' }], summarizedThroughId: 21 }),
    ];
    const messages = [
        msg(1, t0, { isOpening: true }), msg(2, t0 + 60000, {}, 'user'),
        msg(10, t0 + DAY, { dateStoryId: 'a', isOpening: true }), msg(12, t0 + DAY + 60000, { dateStoryId: 'a' }),
        msg(20, t0 + 2 * DAY, { dateStoryId: 'b', isOpening: true }), msg(21, t0 + 2 * DAY + 60000, { dateStoryId: 'b' }), msg(22, t0 + 2 * DAY + 120000, { dateStoryId: 'b' }),
    ];

    it('一場一項、舊見面照每次見面各一項；新的在上面；進行中那場標 active', () => {
        const list = buildDateStoryList(messages, stories, 'b');
        expect(list.map(i => i.key)).toEqual(['story:b', 'story:a', 'legacy:1']);
        expect(list[0].status).toBe('active');
        expect(list[0].messages.map(m => m.id)).toEqual([20, 21, 22]);
        expect(list[2]).toMatchObject({ status: 'legacy', title: '10月24日的見面' });
        expect(buildDateStoryList(messages, stories, undefined, 'oldest')[2].status).toBe('ongoing');
    });

    it('合併：照時間接成一場，篇章照原本的名字，進行中的合完還是進行中', () => {
        const list = buildDateStoryList(messages, stories, 'b');
        const plan = planStoryMerge(list.filter(i => i.story), 'b', story('fresh'), 999)!;
        expect(plan.story.id).toBe('a');
        expect(plan.story.title).toBe('篝火約會');
        expect(plan.story.status).toBe('ongoing');
        expect(plan.story.completedAt).toBeUndefined();
        expect(plan.story.chapters).toEqual([{ title: '篝火約會', fromMessageId: 10 }, { title: '一夜清晨', fromMessageId: 20 }]);
        expect(plan.story.summaries?.map(s => s.id)).toEqual(['s']);
        expect(plan.story.summarizedThroughId).toBe(21);
        // a 整理完、b 沒整理：停在 a 的最後一則
        expect(plan.story.palaceExtractedThroughId).toBe(12);
        expect(plan.retagIds).toEqual([20, 21, 22]);
        expect(plan.removeStoryIds).toEqual(['b']);
        expect(plan.movesActive).toBe(true);
    });

    it('合併舊見面和已完結的故事：舊見面算整理過、合完是已完結', () => {
        const list = buildDateStoryList(messages, stories, 'b');
        const plan = planStoryMerge(list.filter(i => i.key !== 'story:b'), 'b', story('fresh'))!;
        expect(plan.story.id).toBe('a');
        expect(plan.story.status).toBe('completed');
        expect(plan.story.title).toBe('10月24日的見面');
        expect(plan.story.chapters?.[0]).toEqual({ title: '10月24日的見面', fromMessageId: 1 });
        expect(plan.story.palaceExtractedThroughId).toBe(12);
        expect(plan.retagIds).toEqual([1, 2]);
        expect(plan.movesActive).toBe(false);
    });

    it('合過的再合：原本的章照留', () => {
        const merged = story('m', { chapters: [{ title: '一', fromMessageId: 10 }, { title: '二', fromMessageId: 20 }] });
        const list = buildDateStoryList(messages.map(m => (m.id >= 10 ? { ...m, metadata: { ...m.metadata, dateStoryId: 'm' } } : m)), [merged], undefined);
        const plan = planStoryMerge(list, undefined, story('fresh'))!;
        expect(plan.story.chapters?.map(c => c.title)).toEqual(['10月24日的見面', '一', '二']);
    });

    it('篇章：兩章以上才畫，那則刪了就畫在那章剩下的第一則', () => {
        const s = story('m', { chapters: [{ title: '一', fromMessageId: 10 }, { title: '二', fromMessageId: 20 }] });
        const breaks = chapterBreaks(s, [msg(12, 1), msg(21, 2), msg(22, 3)]);
        expect([...breaks.entries()]).toEqual([[12, '一'], [21, '二']]);
        expect(chapterBreaks(story('x', { chapters: [{ title: '一', fromMessageId: 1 }] }), [msg(1, 1)]).size).toBe(0);
    });

    it('舊見面改名：轉成已完結的故事，記成整理過', () => {
        const legacy = buildDateStoryList(messages, stories, 'b').find(i => i.status === 'legacy')!;
        const s = storyFromLegacy(legacy, story('n', { status: 'ongoing' }), ' 相親局後 ');
        expect(s).toMatchObject({ id: 'n', status: 'completed', title: '相親局後', legacyFromMessageId: 1, palaceExtractedThroughId: 2, createdAt: t0 });
    });

    it('找某則在哪一項、匯出帶篇章', () => {
        const list = buildDateStoryList(messages, stories, 'b');
        expect(itemOfMessage(list, 12)?.key).toBe('story:a');
        const s = story('m', { title: '合', chapters: [{ title: '一', fromMessageId: 10 }, { title: '二', fromMessageId: 20 }] });
        const merged = buildDateStoryList(messages.map(m => (m.id >= 10 ? { ...m, metadata: { ...m.metadata, dateStoryId: 'm' } } : m)), [s], undefined);
        const text = formatStoryListExport('小林', [merged.find(i => i.story)!], t0);
        expect(text).toContain('===== 合（已完結）');
        expect(text).toContain('—— 一 ——');
        expect(text).toContain('—— 二 ——');
    });
});
