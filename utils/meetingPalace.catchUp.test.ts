/**
 * 好幾個人的見面照場景整理：每個人寫到哪記在 palaceExtractedBy（plans/meeting-merge.md 6.6）。
 * 2026-12-28 Liora：配角 B、C、D 完結時什麼都沒寫——整理那時他們沒開記憶宮殿，故事上只有一個「整理到哪」，
 * 之後開了也不會再寫。現在晚開的人可以補寫他在場、還沒寫的那段。
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { CharacterProfile, DateStory, Message } from '../types';
import type { MemoryNode } from './memoryPalace/types';

const extractCalls: Array<{ ids: number[]; owners: string[] }> = [];
let failNext = false;
vi.mock('./memoryPalace/perspectiveExtraction', () => ({
    extractPerspectives: vi.fn(async (input: { messages: Message[]; owners: Array<{ id: string }> }) => {
        extractCalls.push({ ids: input.messages.map(m => m.id), owners: input.owners.map(o => o.id) });
        if (failNext) { failNext = false; return { byOwner: {}, failed: true }; }
        const byOwner: Record<string, MemoryNode[]> = {};
        for (const o of input.owners) byOwner[o.id] = [{ id: `${o.id}-${input.messages[0]?.id}`, charId: o.id, content: '記憶', source: { kind: 'date', refId: 's1' } } as unknown as MemoryNode];
        return { byOwner };
    }),
}));
vi.mock('./memoryPalace/pipeline', async importOriginal => ({
    ...(await importOriginal<typeof import('./memoryPalace/pipeline')>()),
    storeMemoriesForOwners: vi.fn(async (batches: Array<{ charId: string; memories: MemoryNode[] }>) =>
        Object.fromEntries(batches.map(b => [b.charId, { stored: b.memories.length }]))),
}));
vi.mock('./memoryPalace/memoStore', async importOriginal => ({
    ...(await importOriginal<typeof import('./memoryPalace/memoStore')>()),
    loadKnownMemosForOwners: vi.fn(async () => undefined),
}));
vi.mock('./memoryPalace/highWaterMark', () => ({ getReliableMemoryPalaceHighWaterMark: vi.fn(async () => 0) }));
vi.mock('./memoryPalace/processedRanges', async importOriginal => ({
    ...(await importOriginal<typeof import('./memoryPalace/processedRanges')>()),
    loadManualRanges: vi.fn(async () => []),
    recordManualRange: vi.fn(async () => {}),
}));
vi.mock('./memoryPalace/rangeMessagePage', () => ({ loadRangeMessageContents: vi.fn(async () => []) }));

import { DB } from './db';
import { extractDateStoryToPalace } from './dateStoryPalace';
import { loadMeetingPalaceProgress, meetingPalaceDoneOf, planMeetingPalace } from './meetingPalace';
import type { DatePalaceConfig } from './dateSummaryPalace';

const config: DatePalaceConfig = { embedding: { baseUrl: 'https://e', apiKey: 'k', model: 'e', dimensions: 8 }, llm: { baseUrl: 'https://l', apiKey: 'k', model: 'l' } };
const row = (id: number, stage: string[] = ['host', 'g1', 'g2']): Message => ({
    id, charId: 'host', role: 'assistant', type: 'text', content: `第${id}段`, timestamp: 1_700_000_000_000 + id * 60_000,
    metadata: { source: 'date', dateStoryId: 's1', dateOnStage: stage },
} as Message);
const baseStory: DateStory = { id: 's1', charId: 'host', title: '河堤散步', status: 'completed', createdAt: 0, updatedAt: 0, cast: ['host', 'g1', 'g2'] } as DateStory;
let chars: CharacterProfile[] = [];
const configFor = (c: CharacterProfile) => (c.memoryPalaceEnabled ? config : null);
const run = async (messages: Message[], catchUpOnly = false) => extractDateStoryToPalace({
    char: chars[0], story: (await DB.getDateStory('s1'))!, messages, config: configFor(chars[0]), userName: '小雨',
    characters: chars, configFor, ...(catchUpOnly ? { catchUpOnly: true } : {}),
});

beforeEach(async () => {
    extractCalls.length = 0;
    failNext = false;
    chars = [
        { id: 'host', name: '林知夏', memoryPalaceEnabled: true },
        { id: 'g1', name: '沈晏', memoryPalaceEnabled: true },
        { id: 'g2', name: '阿澈', memoryPalaceEnabled: false },
    ] as CharacterProfile[];
    await DB.saveDateStory({ ...baseStory });
});

describe('每個人寫到哪', () => {
    it('沒開宮殿的人沒有紀錄；之後開了只補寫他在場、還沒寫的那段，新的那段留給完結', async () => {
        const first = [row(1), row(2), row(3), row(4, ['host', 'g1'])];
        expect(await run(first)).toBe('stored');
        expect(extractCalls).toEqual([{ ids: [1, 2, 3, 4], owners: ['host', 'g1'] }]);
        let story = (await DB.getDateStory('s1'))!;
        expect(story.palaceExtractedThroughId).toBe(4);
        expect(story.palaceExtractedBy).toEqual({ host: 4, g1: 4 });
        const before = await loadMeetingPalaceProgress({ story, characters: chars, configFor, messages: first });
        expect(before.map(p => [p.char.id, p.state, p.missing])).toEqual([['host', 'done', 0], ['g1', 'done', 0], ['g2', 'off', 3]]);

        // 阿澈開了宮殿；這場又多了兩段（還沒完結）
        chars[2] = { ...chars[2], memoryPalaceEnabled: true };
        await DB.saveDateStory({ ...story, status: 'ongoing' });
        const more = [...first, row(5), row(6)];
        story = (await DB.getDateStory('s1'))!;
        const behind = await loadMeetingPalaceProgress({ story, characters: chars, configFor, messages: more });
        expect(behind.find(p => p.char.id === 'g2')).toMatchObject({ state: 'behind', missing: 3 });

        extractCalls.length = 0;
        expect(await run(more, true)).toBe('stored');
        // 只替阿澈、只送他在場的 1–3（第 4 段他不在）
        expect(extractCalls).toEqual([{ ids: [1, 2, 3], owners: ['g2'] }]);
        story = (await DB.getDateStory('s1'))!;
        expect(story.palaceExtractedThroughId).toBe(4);
        expect(story.palaceExtractedBy).toEqual({ host: 4, g1: 4, g2: 4 });

        // 之後照常整理：三個人一起寫新的那段
        extractCalls.length = 0;
        expect(await run(more)).toBe('stored');
        expect(extractCalls).toEqual([{ ids: [5, 6], owners: ['host', 'g1', 'g2'] }]);
        story = (await DB.getDateStory('s1'))!;
        expect(story.palaceExtractedThroughId).toBe(6);
        expect(story.palaceExtractedBy).toEqual({ host: 6, g1: 6, g2: 6 });
    });

    it('一般整理時落後的人先補寫、再跟大家寫新的；補寫失敗的人不記、下次再補', async () => {
        await DB.saveDateStory({ ...baseStory, palaceExtractedThroughId: 2, palaceExtractedBy: { host: 2, g1: 2 } });
        chars[2] = { ...chars[2], memoryPalaceEnabled: true };
        failNext = true;
        const msgs = [row(1), row(2), row(3)];
        expect(await run(msgs)).toBe('stored');
        expect(extractCalls).toEqual([{ ids: [1, 2], owners: ['g2'] }, { ids: [3], owners: ['host', 'g1'] }]);
        const story = (await DB.getDateStory('s1'))!;
        expect(story.palaceExtractedBy).toEqual({ host: 3, g1: 3 });
        expect(story.palaceExtractedThroughId).toBe(3);
        expect(story.palaceTriedAt).toBeTruthy();
    });

    it('舊故事沒記：宮殿裡有這場照場景寫的記憶＝寫到故事記的那則，沒有＝還沒寫', () => {
        const old = { palaceExtractedThroughId: 9 } as DateStory;
        expect(meetingPalaceDoneOf(old, 'g1', true)).toBe(9);
        expect(meetingPalaceDoneOf(old, 'g1', false)).toBe(0);
        expect(meetingPalaceDoneOf({ ...old, palaceExtractedBy: { g1: 4 } }, 'g1', true)).toBe(4);
    });

    it('計畫照給的起訖：after 之後、until 之前', () => {
        const plan = planMeetingPalace({ story: baseStory, messages: [row(1), row(2), row(3), row(4)], candidateIds: ['g2'], hostProcessed: () => false, after: 1, until: 3 });
        expect(plan.fresh.map(m => m.id)).toEqual([2, 3]);
        expect(plan.ownerIds).toEqual(['g2']);
    });
});
