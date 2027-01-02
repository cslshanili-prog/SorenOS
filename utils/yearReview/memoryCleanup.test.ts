import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { CharacterProfile, MemoryFragment } from '../../types';
import { EventBoxDB, MemoryLinkDB, MemoryNodeDB, MemoryVectorDB } from '../memoryPalace/db';
import { PendingWriteDB, queuePendingNodes } from '../memoryPalace/pendingWrites';
import { fetchRemoteByRoom, searchVectors } from '../memoryPalace/supabaseVector';
import type { EventBox, MemoryNode } from '../memoryPalace/types';
import { clearYearReviewMemories, yearReviewCharPatch } from './memoryCleanup';

// 2027-01-02 Liora 在卡片上選「更新後自動清掉那一條」：只刪 App 自己寫的那條，別的記憶一條都不能少。

const REPORT = '小明打開了 Soren 的 2026 年度報告，請我寫點評。報告裡的數字：最晚的一次聊到凌晨，是跟凱恩；通了 9 次電話。';
const ID = (charId: string) => `year_review_memory_2026_${charId}`;
const now = new Date(2026, 11, 31, 22).getTime();
const node = (id: string, charId: string, content: string, extra: Partial<MemoryNode> = {}): MemoryNode => ({
    id, charId, content, room: 'bedroom', tags: [], importance: 7, mood: 'nostalgic',
    embedded: true, createdAt: now, lastAccessedAt: now, accessCount: 0, ...extra,
} as MemoryNode);
const vector = (memoryId: string, charId: string) => ({ memoryId, charId, vector: new Float32Array([1, 0, 0, 0]), dimensions: 4, model: 'emb' });
const fragment = (id: string, summary: string): MemoryFragment => ({ id, date: '2026-12-31', summary, mood: 'nostalgic' });
const char = (id: string, extra: Partial<CharacterProfile> = {}) => ({ id, name: id, memories: [], ...extra }) as unknown as CharacterProfile;

/** 跟 OSContext 一樣：手上一份角色，更新函式拿最新的那份算 */
const run = async (characters: CharacterProfile[]) => {
    const state = new Map(characters.map(c => [c.id, c]));
    const updateCharacter = vi.fn((id: string, update: (c: CharacterProfile) => Partial<CharacterProfile>) => {
        state.set(id, { ...state.get(id)!, ...update(state.get(id)!) });
    });
    const done = await clearYearReviewMemories({ characters, updateCharacter });
    return { done, state, updateCharacter };
};

const wipe = async () => {
    for (const id of ['a', 'b', 'gone']) {
        for (const n of await MemoryNodeDB.getByCharId(id)) await MemoryNodeDB.delete(n.id);
        for (const v of await MemoryVectorDB.getAllByCharId(id)) await MemoryVectorDB.delete(v.memoryId);
    }
    for (const e of await PendingWriteDB.all()) await PendingWriteDB.delete(e.id);
    localStorage.removeItem('os_remote_vector_config');
};
beforeEach(wipe);
afterEach(() => { vi.unstubAllGlobals(); });

describe('記憶宮殿', () => {
    it('每個角色的那條連同向量、關聯、事件盒的位子一起刪；別的記憶原封不動，刪掉的角色留下的也清', async () => {
        const box: EventBox = {
            id: 'box1', charId: 'a', name: '年末', tags: [], liveMemoryIds: [ID('a'), 'keep1'], archivedMemoryIds: [],
            summaryNodeId: null, compressionCount: 0, createdAt: now, updatedAt: now,
        } as unknown as EventBox;
        await EventBoxDB.save(box);
        await MemoryNodeDB.saveVectorizedMany([
            { node: node(ID('a'), 'a', REPORT, { eventBoxId: 'box1' }), vector: vector(ID('a'), 'a') },
            { node: node('keep1', 'a', '那晚一起看了雪', { eventBoxId: 'box1' }), vector: vector('keep1', 'a') },
            { node: node('keep2', 'a', '小明說想看我的年度報告'), vector: vector('keep2', 'a') },
            { node: node(ID('b'), 'b', REPORT), vector: vector(ID('b'), 'b') },
            { node: node(ID('gone'), 'gone', REPORT), vector: vector(ID('gone'), 'gone') },
        ] as Parameters<typeof MemoryNodeDB.saveVectorizedMany>[0]);
        await MemoryLinkDB.save({ id: 'l1', sourceId: ID('a'), targetId: 'keep1', type: 'temporal', strength: 1, createdAt: now } as never);
        const before = { keep1: await MemoryNodeDB.getById('keep1'), keep2: await MemoryNodeDB.getById('keep2') };

        const { done, updateCharacter } = await run([char('a'), char('b')]);

        expect(done).toEqual({ palace: 3, daily: 0, pending: 0 });
        expect((await MemoryNodeDB.getByCharId('a')).map(n => n.id).sort()).toEqual(['keep1', 'keep2']);
        expect(await MemoryNodeDB.getById('keep1')).toEqual(before.keep1);
        expect(await MemoryNodeDB.getById('keep2')).toEqual(before.keep2);
        expect((await MemoryVectorDB.getAllByCharId('a')).map(v => v.memoryId).sort()).toEqual(['keep1', 'keep2']);
        expect(await MemoryNodeDB.getByCharId('b')).toEqual([]);
        expect(await MemoryNodeDB.getByCharId('gone')).toEqual([]);
        expect((await EventBoxDB.getById('box1'))?.liveMemoryIds).toEqual(['keep1']);
        expect(await MemoryLinkDB.getByNodeId('keep1')).toEqual([]);
        expect(updateCharacter).not.toHaveBeenCalled();

        expect((await run([char('a'), char('b')])).done).toEqual({ palace: 0, daily: 0, pending: 0 });
    });

    it('用戶自己改寫成別的事的、整理時合併或重整過的都留著', async () => {
        await MemoryNodeDB.saveMany([
            node(ID('a'), 'a', '跨年那晚他陪我聊到很晚。'),
            node(ID('b'), 'b', REPORT, { archived: true, mergedInto: 'mn_tidy_1' }),
            node(ID('gone'), 'gone', REPORT, { archived: true, redoneIn: 'run1' }),
        ]);
        expect((await run([char('a'), char('b')])).done.palace).toBe(0);
        for (const id of ['a', 'b', 'gone']) expect(await MemoryNodeDB.getByCharId(id)).toHaveLength(1);
    });

    it('開了雲端向量：雲端那條也刪；沒連上本機照樣清，之後雲端搜到也不會再被想起', async () => {
        const remote = { enabled: true, initialized: true, supabaseUrl: 'https://s.test', supabaseAnonKey: 'sb_publishable_x' };
        localStorage.setItem('os_remote_vector_config', JSON.stringify(remote));
        const calls: [string, string][] = [];
        vi.stubGlobal('fetch', vi.fn(async (url: unknown, init?: { method?: string }) => {
            calls.push([init?.method ?? 'GET', String(url)]);
            throw new TypeError('Failed to fetch');
        }));
        await MemoryNodeDB.saveMany([node(ID('a'), 'a', REPORT)]);
        expect((await run([char('a')])).done.palace).toBe(1);
        expect(await MemoryNodeDB.getByCharId('a')).toEqual([]);
        await vi.waitFor(() => expect(calls).toContainEqual(['DELETE', `https://s.test/rest/v1/memory_vectors?memory_id=eq.${ID('a')}`]));

        const rows = [{ memory_id: ID('a'), char_id: 'a', content: REPORT, room: 'bedroom' }, { memory_id: 'keep1', char_id: 'a', content: '那晚一起看了雪', room: 'bedroom' }];
        vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify(rows), { status: 200 })));
        expect((await searchVectors(remote, [1, 0], 'a')).map(r => r.memoryId)).toEqual(['keep1']);
        expect((await fetchRemoteByRoom(remote, 'a', 'bedroom')).map(n => n.id)).toEqual(['keep1']);
    });
});

describe('每日記憶、召回留下的那段、待存記憶', () => {
    it('每日記憶只拿掉那條；沒有的角色不寫', async () => {
        const a = char('a', { memories: [fragment('m1', '一起吃了火鍋'), fragment(ID('a'), REPORT), fragment('m2', '年度報告好長')] });
        const { done, state, updateCharacter } = await run([a, char('b', { memories: [fragment('m3', '下雪')] })]);
        expect(done.daily).toBe(1);
        expect(state.get('a')!.memories!.map(m => m.id)).toEqual(['m1', 'm2']);
        expect(updateCharacter.mock.calls.map(c => c[0])).toEqual(['a']);
    });

    it('卡上留著上次召回的那段帶著報告就清空，別的召回不動', () => {
        expect(yearReviewCharPatch({ memories: [], memoryPalaceInjection: `### 記憶\n- ${REPORT}` })).toEqual({ memoryPalaceInjection: undefined });
        expect(yearReviewCharPatch({ memories: [], memoryPalaceInjection: '- 小明說想看我的年度報告' })).toBeNull();
        expect(yearReviewCharPatch({ memories: undefined as never })).toBeNull();
    });

    it('排在待存記憶的那筆拿掉，別的待存照舊排著', async () => {
        await queuePendingNodes({ charId: 'a', charName: 'a', origin: 'year-review', label: '2026 年度報告', nodes: [node(ID('a'), 'a', REPORT)] });
        await queuePendingNodes({ charId: 'a', charName: 'a', origin: 'pair', label: '和凱恩私下聊的', nodes: [node('p1', 'a', '和凱恩去打獵')] });
        expect((await run([char('a')])).done.pending).toBe(1);
        expect((await PendingWriteDB.all()).map(e => e.origin)).toEqual(['pair']);
    });
});
