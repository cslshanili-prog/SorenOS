import { beforeEach, describe, expect, it } from 'vitest';
import { openDB } from '../db';
import { refreshUsageStats } from '../usageStats';
import { addYearReviewRecord, deleteYearReviewRecord, getYearReviewRecord, readYearReviewHistory, saveYearReviewReplies } from './history';
import { addCharacterNumbers, buildYearReviewNumbers, ownIds, readPalaceTotals, sortCharactersByYearMessages } from './numbers';

// fake-indexeddb 由 test-setup.ts 掛上。

async function write(store: string, rows: unknown[]) {
    const db = await openDB();
    await new Promise<void>((resolve, reject) => {
        const tx = db.transaction(store, 'readwrite');
        for (const row of rows) tx.objectStore(store).put(row);
        tx.oncomplete = () => resolve();
        tx.onerror = () => reject(tx.error);
    });
}

async function clear(...stores: string[]) {
    const db = await openDB();
    await new Promise<void>((resolve, reject) => {
        const tx = db.transaction(stores, 'readwrite');
        for (const store of stores) tx.objectStore(store).clear();
        tx.oncomplete = () => resolve();
        tx.onerror = () => reject(tx.error);
    });
}

const at = (y: number, m: number, d: number, h = 12, min = 0) => new Date(y, m - 1, d, h, min).getTime();
const msg = (id: number, charId: string, role: string, timestamp: number, extra: Record<string, unknown> = {}) =>
    ({ id, charId, role, type: 'text', content: '好', timestamp, ...extra });

beforeEach(() => clear('messages', 'assets', 'memory_nodes', 'year_reviews'));

const characters = [{ id: 'c1', name: '小周' }, { id: 'alt1', name: '小號', altOf: 'c1' }, { id: 'c2', name: '阿澈' }];
const groups = [{ id: 'g1', name: '週末小隊' }];

describe('數字快照', () => {
    it('組出每一頁要的數，小號併進本人，角色之間私下聊的另外算', async () => {
        await write('messages', [
            msg(1, 'c1', 'user', at(2025, 9, 1, 10)),
            msg(2, 'c1', 'user', at(2026, 2, 9, 22)), msg(3, 'c1', 'assistant', at(2026, 2, 9, 22, 1)),
            msg(4, 'alt1', 'user', at(2026, 2, 10, 22)), msg(5, 'alt1', 'assistant', at(2026, 2, 10, 22, 1)),
            msg(6, 'c2', 'user', at(2026, 8, 27, 4, 59)),
            msg(7, 'c1', 'user', at(2026, 3, 1), { groupId: 'g1' }),
            msg(8, 'c1', 'assistant', at(2026, 5, 1), { metadata: { source: 'date', dateStoryId: 's1', isOpening: true } }),
            msg(9, 'c1', 'system', at(2026, 6, 1), { type: 'system', metadata: { source: 'call-end-popup', durationSec: 300 } }),
            msg(10, 'pair~c1~c2', 'assistant', at(2026, 7, 1), { metadata: { pairSpeaker: 'c1' } }),
        ]);
        const { stats } = await refreshUsageStats({ force: true });
        const n = buildYearReviewNumbers({
            year: 2026, now: at(2026, 12, 31), stats, storyHost: {}, characters, groups, userName: '小明', emojis: 4,
            features: {
                palaceMemories: { total: 9, byYear: { 2026: 5 } }, memos: { total: 3, byYear: { 2026: 2 } },
                diaries: { total: 7, byYear: { 2026: 2, 2025: 5 } }, gallery: { total: 0, byYear: null },
                bankTransactions: { total: 3, byYear: { 2025: 3 } }, songs: null, momentPosts: { total: 1, byYear: { 2026: 1 } },
                anniversaries: { total: 0, byYear: null }, bondSpaces: { total: 1, byYear: null },
            } as any,
            palace: { newThisYear: 5, rooms: { bedroom: 3, user_room: 4 } },
            random: () => 0,
        });
        expect(n.firstDay).toMatchObject({ at: at(2025, 9, 1, 10) });
        expect(n.topChars[0]).toMatchObject({ id: 'c1', name: '小周' });
        // 小號那條跟本人分開的兩個對象合起來，天數會重疊，不給
        expect(n.topChars[0].chatDays).toBeNull();
        expect(n.topChars.some(row => row.name === '小號')).toBe(false);
        expect(n.hours.latestNight).toMatchObject({ name: '阿澈', id: 'c2' });
        expect(n.meet).toEqual({ encounters: 1, calls: 1, callSeconds: 300 });
        expect(n.memory).toEqual({ newThisYear: 5, topRoom: { room: 'user_room', name: '小明的房間', count: 4 }, memos: 2 });
        expect(n.life.items).toEqual([
            { key: 'diaries', count: 2, allTime: false },
            { key: 'momentPosts', count: 1, allTime: false },
            { key: 'emojis', count: 4, allTime: true },
        ]);
        expect(n.pairs.messages).toBe(1);
        expect(n.lights).toHaveLength(365);
        expect(JSON.stringify(n)).not.toMatch(/rank|percent|everyone/i);
        // 能原樣存進歷史
        expect(JSON.parse(JSON.stringify(n))).toEqual(n);

        const withChar = addCharacterNumbers(n, stats, characters[0], ownIds(characters, 'c1'));
        // 私聊 2＋小號 2＋見面 1
        expect(withChar.withChar).toMatchObject({ id: 'c1', name: '小周', messages: 5, chatDays: 2 });
        expect(addCharacterNumbers(n, stats, { id: 'zz', name: '沒聊過' }, ['zz']).withChar).toBeUndefined();
    });

    it('選人照今年的則數排，小號併進本人、不列出來', async () => {
        await write('messages', [
            msg(1, 'c2', 'user', at(2026, 1, 1)), msg(2, 'c2', 'user', at(2026, 1, 2)),
            msg(3, 'c1', 'user', at(2026, 1, 3)), msg(4, 'alt1', 'user', at(2026, 1, 4)), msg(5, 'alt1', 'user', at(2026, 1, 5)),
        ]);
        const { stats } = await refreshUsageStats({ force: true });
        expect(sortCharactersByYearMessages(stats, characters, 2026).map(c => c.id)).toEqual(['c1', 'c2']);
    });

    it('記憶宮殿分頁讀一次：當年記下幾件、各房間幾件，摘要與被合併的不算', async () => {
        const node = (id: string, createdAt: number, extra: Record<string, unknown> = {}) =>
            ({ id, charId: 'c1', content: id, room: 'bedroom', tags: [], importance: 5, mood: 'neutral', embedded: true, createdAt, lastAccessedAt: createdAt, accessCount: 0, ...extra });
        await write('memory_nodes', [
            node('a', at(2026, 1, 1)), node('b', at(2026, 2, 1), { room: 'attic' }), node('c', at(2025, 2, 1)),
            node('d', at(2026, 2, 2), { isBoxSummary: true }), node('e', at(2026, 2, 3), { mergedInto: 'a' }),
            node('year_review_memory_1', at(2026, 12, 31)),
        ]);
        expect(await readPalaceTotals(2026)).toEqual({ newThisYear: 2, rooms: { bedroom: 2, attic: 1 } });
    });
});

describe('歷史', () => {
    const numbers = { year: 2026 } as any;

    it('存、讀（新的在前）、改評論、刪', async () => {
        const a = await addYearReviewRecord({ year: 2026, charId: 'c1', charName: '小周', numbers, ai: null }, 1000);
        const b = await addYearReviewRecord({ year: 2026, charId: null, charName: null, numbers, ai: null }, 2000);
        expect((await readYearReviewHistory()).map(r => r.id)).toEqual([b.id, a.id]);
        await saveYearReviewReplies(a.id, { total: '真的很多' });
        expect((await getYearReviewRecord(a.id))?.replies).toEqual({ total: '真的很多' });
        await deleteYearReviewRecord(a.id);
        expect((await readYearReviewHistory()).map(r => r.id)).toEqual([b.id]);
        await expect(saveYearReviewReplies(a.id, {})).rejects.toThrow('不在歷史裡');
    });

    it('壞掉的那列跳過，不擋其他', async () => {
        await write('year_reviews', [{ id: 'broken' }]);
        const ok = await addYearReviewRecord({ year: 2026, charId: null, charName: null, numbers, ai: null }, 3000);
        expect((await readYearReviewHistory()).map(r => r.id)).toEqual([ok.id]);
    });
});
