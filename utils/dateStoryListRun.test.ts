import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { CharacterProfile, DateStory, Message } from '../types';

const db = vi.hoisted(() => ({
    saved: [] as DateStory[],
    deletedStories: [] as string[],
    deletedMessages: [] as number[][],
    patches: [] as Array<{ id: number; fields: any }>,
    stories: new Map<string, DateStory>(),
}));

vi.mock('./db', () => ({
    DB: {
        saveDateStory: async (story: DateStory) => { db.saved.push(story); db.stories.set(story.id, story); },
        getDateStory: async (id: string) => db.stories.get(id),
        deleteDateStory: async (id: string) => { db.deletedStories.push(id); db.stories.delete(id); },
        patchMessages: async (patches: Array<{ id: number; fields: any }>) => { db.patches.push(...patches); },
        deleteMessages: async (ids: number[]) => { db.deletedMessages.push(ids); },
    },
}));
const affinity = vi.hoisted(() => ({ calls: [] as number[][] }));
vi.mock('./affinity/store', () => ({
    rollbackAffinityForMessages: async (_charId: string, ids: number[]) => { affinity.calls.push(ids); },
}));
const jumps = vi.hoisted(() => ({ calls: [] as Array<{ storyId?: string; messageIds: number[] }> }));
vi.mock('./timeJumpRun', () => ({
    undoMeetingJumpsForMessages: async (args: { storyId?: string; messageIds: number[] }) => { jumps.calls.push({ storyId: args.storyId, messageIds: args.messageIds }); return 0; },
}));
const suspend = vi.hoisted(() => ({ cleared: [] as string[] }));
vi.mock('./dateSuspend', () => ({ dateSuspend: { clear: (id: string) => suspend.cleared.push(id) } }));

import { deleteListItems, mergeListItems, renameListItem } from '../components/date/dateStoryListRun';
import { buildDateStoryList } from './dateStoryList';

const char = { id: 'c1', name: '凱恩', activeDateStoryId: 's2' } as CharacterProfile;
const msg = (id: number, at: number, storyId?: string, extra: Record<string, unknown> = {}): Message => ({
    id, charId: 'c1', role: id % 2 ? 'user' : 'assistant', type: 'text', content: `#${id}`, timestamp: at,
    metadata: { source: 'date', ...(storyId ? { dateStoryId: storyId } : {}), ...extra },
} as Message);
const story = (id: string, status: DateStory['status'], extra: Partial<DateStory> = {}): DateStory => ({
    id, charId: 'c1', status, createdAt: 0, updatedAt: 0, ...extra,
});

beforeEach(() => {
    db.saved = []; db.deletedStories = []; db.deletedMessages = []; db.patches = []; db.stories = new Map();
    affinity.calls = []; jumps.calls = []; suspend.cleared = [];
});

describe('見面記錄寫庫', () => {
    it('舊見面改名：收成一場已完結的故事、訊息改標過去、記成整理過', async () => {
        const items = buildDateStoryList([msg(1, 1000, undefined, { isOpening: true }), msg(2, 2000)], [], undefined);
        const key = await renameListItem({ ...char, dateScenario: '下一場的大綱' } as CharacterProfile, items[0], '篝火約會');
        const saved = db.saved[0];
        expect(key).toBe(`story:${saved.id}`);
        expect(saved).toMatchObject({ title: '篝火約會', status: 'completed', palaceExtractedThroughId: 2, legacyFromMessageId: 1 });
        // 下一場的大綱不會掛到舊見面上
        expect(saved.scenario).toBeUndefined();
        expect(db.patches.map(p => [p.id, p.fields.metadata.dateStoryId])).toEqual([[1, saved.id], [2, saved.id]]);
        expect(db.patches[0].fields.metadata.isOpening).toBe(true);
    });

    it('合併進行中那場：沿用最早那場、別場的訊息改標、刪掉別場、進行中指過去、私聊時鐘上的跳轉改指', async () => {
        const s1 = story('s1', 'completed', { title: '篝火約會' });
        const s2 = story('s2', 'ongoing', { title: '一夜清晨' });
        const updates: Array<Partial<CharacterProfile>> = [];
        const withJump = { ...char, chatTime: { source: 'custom', flow: 'flowing', jumps: [{ id: 'j1', at: 1, to: 2, from: 1, frozen: false, by: 'user', storyId: 's2' }] } } as unknown as CharacterProfile;
        const items = buildDateStoryList([msg(1, 1000, 's1'), msg(2, 1100, 's1'), msg(3, 5000, 's2'), msg(4, 5100, 's2')], [s1, s2], 's2');
        const merged = await mergeListItems(withJump, items, (_id, patch) => updates.push(patch));
        expect(merged?.id).toBe('s1');
        expect(merged?.status).toBe('ongoing');
        expect(merged?.chapters?.map(c => c.title)).toEqual(['篝火約會', '一夜清晨']);
        expect(db.patches.map(p => p.id)).toEqual([3, 4]);
        expect(db.deletedStories).toEqual(['s2']);
        expect(updates[0].activeDateStoryId).toBe('s1');
        expect((updates[0].chatTime as any).jumps[0].storyId).toBe('s1');
    });

    it('刪除：訊息、故事、好感度、跳轉一起撤；刪到進行中那場就清掉進行中與掛起', async () => {
        const s1 = story('s1', 'completed');
        const s2 = story('s2', 'ongoing');
        const items = buildDateStoryList([msg(1, 1000, 's1'), msg(3, 5000, 's2'), msg(4, 5100, 's2')], [s1, s2], 's2');
        const updates: Array<Partial<CharacterProfile>> = [];
        const result = await deleteListItems(char, items, (_id, patch) => updates.push(patch));
        expect(result).toEqual({ messages: 3, stories: 2 });
        expect(db.deletedStories.sort()).toEqual(['s1', 's2']);
        expect(affinity.calls.flat().sort()).toEqual([1, 3, 4]);
        expect(jumps.calls.map(c => c.storyId).sort()).toEqual(['s1', 's2']);
        expect(updates).toContainEqual({ activeDateStoryId: undefined, savedDateState: undefined });
        expect(suspend.cleared).toEqual(['c1']);
    });
});
