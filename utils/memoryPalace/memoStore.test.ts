import { afterEach, describe, expect, it, vi } from 'vitest';

import type { MemoryNode } from './types';
import type { MemoryMemo, ParsedMemo } from './memos';
import {
    MemoDB, MemoVectorDB, loadKnownMemosForOwners, memoStoryDate, memosMissingVectors, prepareMemoWrite, saveMemoBatch,
} from './memoStore';
import { vectorizeAndStore } from './vectorStore';
import { MemoryNodeDB } from './db';

// 記事牆（plans/memory-memos.md）：存進去、查重、換掉舊的、跟記憶同一次向量化、向量化掛了記事照存

const T0 = new Date(2026, 11, 24, 15, 0).getTime();
const emb = { baseUrl: 'https://e.test/v1', apiKey: 'k', model: 'emb', dimensions: 4 };

let seq = 0;
const memo = (over: Partial<MemoryMemo>): MemoryMemo => ({
    id: over.id || `memo_t_${++seq}`,
    charId: 'c1', text: '一條記事', kind: 'item', subject: 'user', at: T0, status: 'active', origin: 'extraction',
    createdAt: T0, updatedAt: T0, ...over,
});
const parsed = (over: Partial<MemoryMemo>, replacesId?: string): ParsedMemo => ({ memo: memo(over), ...(replacesId ? { replacesId } : {}) });
const vec = (...xs: number[]) => new Float32Array(xs);
const node = (id: string, content: string): MemoryNode => ({
    id, charId: 'c1', content, room: 'living_room', tags: ['日常'], importance: 5, mood: 'neutral',
    embedded: false, createdAt: T0, lastAccessedAt: T0, accessCount: 0,
});

const json = (body: unknown) => new Response(JSON.stringify(body), { status: 200, headers: { 'Content-Type': 'application/json' } });
let vectorSeed = 0;
const stubFetch = (opts: { embeddingDown?: boolean } = {}) => {
    const calls: string[][] = [];
    const fn = vi.fn(async (url: any, init?: any) => {
        if (String(url).includes('/embeddings')) {
            const input = JSON.parse(String(init?.body || '{}')).input;
            calls.push(Array.isArray(input) ? input : [input]);
            if (opts.embeddingDown) return new Response('bad gateway', { status: 502 });
            const count = Array.isArray(input) ? input.length : 1;
            return json({ data: Array.from({ length: count }, (_, index) => {
                vectorSeed++;
                return { index, embedding: Array.from({ length: 4 }, (_, i) => Math.sin(vectorSeed * 7 + i)) };
            }) });
        }
        return json({ choices: [{ message: { content: '[]' } }] });
    });
    vi.stubGlobal('fetch', fn);
    return calls;
};

afterEach(async () => {
    vi.unstubAllGlobals();
    for (const m of await MemoDB.getAll()) await MemoDB.delete(m);
    for (const n of await MemoryNodeDB.getByCharId('c1').catch(() => [] as MemoryNode[])) await MemoryNodeDB.delete(n.id);
    try { localStorage.removeItem('os_memory_palace_config'); } catch { /* node 環境可能沒有 */ }
});

describe('存記事', () => {
    it('存進去、同一條線一模一樣的不再存、別條線的照存', async () => {
        const first = await saveMemoBatch({ charId: 'c1', parsed: [parsed({ text: 'Lily不喜歡吃海鮮' })] });
        expect(first).toMatchObject({ stored: 1, skipped: 0 });
        const again = await saveMemoBatch({
            charId: 'c1',
            parsed: [parsed({ text: 'Lily 不喜歡吃海鮮。' }), parsed({ text: 'Lily不喜歡吃海鮮', personaKey: 'pB' })],
        });
        expect(again).toMatchObject({ stored: 1, skipped: 1 });
        const all = await MemoDB.getByCharId('c1');
        expect(all.map(m => m.personaKey || '')).toEqual(expect.arrayContaining(['', 'pB']));
        expect(all).toHaveLength(2);
    });

    it('replaces：舊的標成「以前」、記著換成哪條', async () => {
        const old = memo({ id: 'memo_old', text: 'Lily喜歡吃草莓', kind: 'taste' });
        await MemoDB.put(old);
        const r = await saveMemoBatch({ charId: 'c1', parsed: [parsed({ id: 'memo_new', text: 'Lily改喜歡吃芒果', kind: 'taste' }, 'memo_old')], now: T0 + 1000 });
        expect(r).toMatchObject({ stored: 1, replaced: 1 });
        const after = await MemoDB.getById('memo_old');
        expect(after).toMatchObject({ status: 'changed', changedTo: 'memo_new', changedAt: T0 + 1000 });
        expect((await MemoDB.getById('memo_new'))?.status).toBe('active');
    });

    it('向量很像（≥ 0.95）、同一個人同一種事：當同一條；不同種的不算', async () => {
        await saveMemoBatch({ charId: 'c1', parsed: [parsed({ id: 'memo_a', text: '我把絕版相框交給Lily', subject: 'self' })], vectors: [vec(1, 0, 0, 0)], model: 'emb', dimensions: 4 });
        const r = await saveMemoBatch({
            charId: 'c1',
            parsed: [
                parsed({ text: '我把那個絕版的相框送給了Lily', subject: 'self' }),
                parsed({ text: '我覺得相框很適合Lily', subject: 'self', kind: 'thought' }),
            ],
            vectors: [vec(0.99, 0.05, 0, 0), vec(0.99, 0.05, 0, 0)],
            model: 'emb', dimensions: 4,
        });
        expect(r).toMatchObject({ stored: 1, skipped: 1 });
        const rows = await MemoVectorDB.getByCharId('c1');
        expect(rows.map(v => v.memoId)).toContain('memo_a');
        expect(rows.every(v => v.model === 'emb' && v.vector.length === 4)).toBe(true);
    });

    it('補向量：沒有這個模型向量的舊記事列出來、存的時候補上', async () => {
        await MemoDB.put(memo({ id: 'memo_plain', text: '她怕打雷' }));
        const missing = await memosMissingVectors('c1', 'emb');
        expect(missing.map(m => m.id)).toEqual(['memo_plain']);
        await saveMemoBatch({ charId: 'c1', parsed: [], backfill: [{ memo: missing[0], vector: vec(0, 1, 0, 0) }], model: 'emb', dimensions: 4 });
        expect(await memosMissingVectors('c1', 'emb')).toEqual([]);
        // 換了模型又算沒有
        expect((await memosMissingVectors('c1', 'other')).map(m => m.id)).toEqual(['memo_plain']);
    });

    it('寫之前標好線和群', async () => {
        const list = [parsed({ text: 'x' })];
        const w = await prepareMemoWrite('c9', list, { personaKey: 'pB', withPersonaKeys: ['pC'], groupId: 'g1' });
        expect(w.parsed[0].memo).toMatchObject({ charId: 'c9', personaKey: 'pB', withPersonaKeys: ['pC'], groupId: 'g1' });
    });

    it('給模型看的日期：記了故事裡的那天就用那天', () => {
        expect(memoStoryDate({ at: T0 })).toBe(T0);
        expect(memoStoryDate({ at: T0, storyDateKey: '2026-12-05' })).toBe(new Date(2026, 11, 5).getTime());
    });
});

describe('一次寫好幾個人時，每個人已經記得的小事', () => {
    it('只拿那個人那條線、還是這樣的；記事牆關著回 undefined', async () => {
        await MemoDB.put(memo({ id: 'k1', charId: 'c1', text: '主線的' }));
        await MemoDB.put(memo({ id: 'k2', charId: 'c1', text: 'B 線的', personaKey: 'pB' }));
        await MemoDB.put(memo({ id: 'k3', charId: 'c1', text: '以前的', status: 'changed' }));
        await MemoDB.put(memo({ id: 'k4', charId: 'c2', text: '別人的' }));
        const known = await loadKnownMemosForOwners([{ id: 'c1' }, { id: 'c2', personaKey: 'pB' }]);
        expect(known?.c1.map(m => m.id)).toEqual(['k1']);
        expect(known?.c2).toEqual([]);
        const b = await loadKnownMemosForOwners([{ id: 'c1', personaKey: 'pB' }]);
        expect(b?.c1.map(m => m.id)).toEqual(['k2']);
        localStorage.setItem('os_memory_palace_config', JSON.stringify({ memoWall: false }));
        expect(await loadKnownMemosForOwners([{ id: 'c1' }])).toBeUndefined();
    });
});

describe('跟記憶同一次向量化', () => {
    it('記憶和記事一起送一次 embeddings；記事的向量存好', async () => {
        const calls = stubFetch();
        const r = await vectorizeAndStore([node('mn_c1_1', '平安夜我們去看了燈。')], emb, undefined, {
            memos: { charId: 'c1', parsed: [parsed({ id: 'memo_v1', text: '我把絕版相框交給Lily' })] },
        });
        expect(calls).toHaveLength(1);
        expect(calls[0]).toEqual(['平安夜我們去看了燈。', '我把絕版相框交給Lily']);
        expect(r.stored).toBe(1);
        expect(r.memos).toMatchObject({ stored: 1 });
        expect((await MemoVectorDB.getByCharId('c1')).map(v => v.memoId)).toEqual(['memo_v1']);
    });

    it('只有記事也能存；順便補舊記事的向量', async () => {
        await MemoDB.put(memo({ id: 'memo_old2', text: '她怕打雷' }));
        const calls = stubFetch();
        const backfill = await memosMissingVectors('c1', 'emb');
        const r = await vectorizeAndStore([], emb, undefined, {
            memos: { charId: 'c1', parsed: [parsed({ id: 'memo_v2', text: 'Lily提到她不喜歡吃海鮮' })], backfill },
        });
        expect(calls[0]).toEqual(['Lily提到她不喜歡吃海鮮', '她怕打雷']);
        expect(r.memos?.stored).toBe(1);
        expect((await MemoVectorDB.getByCharId('c1')).map(v => v.memoId).sort()).toEqual(['memo_old2', 'memo_v2']);
    });

    it('向量化掛了：記憶照舊報錯，記事照存（沒有向量，下次補）', async () => {
        stubFetch({ embeddingDown: true });
        await expect(vectorizeAndStore([node('mn_c1_2', '他們吵了一架。')], emb, undefined, {
            memos: { charId: 'c1', parsed: [parsed({ id: 'memo_v3', text: '我答應Lily下週陪她去看牙' })] },
        })).rejects.toBeTruthy();
        expect((await MemoDB.getById('memo_v3'))?.text).toBe('我答應Lily下週陪她去看牙');
        expect(await MemoVectorDB.getByCharId('c1')).toEqual([]);
        expect((await memosMissingVectors('c1', 'emb')).map(m => m.id)).toEqual(['memo_v3']);
    });
});
