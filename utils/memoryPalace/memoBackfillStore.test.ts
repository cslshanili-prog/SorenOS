import { afterEach, describe, expect, it } from 'vitest';

import type { MemoryMemo, ParsedMemo } from './memos';
import type { MemoBackfillRun } from './memoBackfill';
import { MemoDB, MemoRunDB, MemoVectorDB, saveMemoBatch, undoMemoRun } from './memoStore';

// 記事牆第 3 批（plans/memory-memos.md 第 8 節）：補的記事存進去時舊的不蓋新的、跟被換掉的也比、撤回一次

const DAY = 86_400_000;
const T0 = new Date(2026, 11, 10, 12, 0).getTime();

let seq = 0;
const memo = (over: Partial<MemoryMemo>): MemoryMemo => ({
    id: over.id || `memo_s_${++seq}`,
    charId: 'c1', text: '一條記事', kind: 'taste', subject: 'user', at: T0, status: 'active', origin: 'extraction',
    createdAt: T0, updatedAt: T0, ...over,
});
const parsed = (over: Partial<MemoryMemo>, replacesId?: string): ParsedMemo => ({ memo: memo(over), ...(replacesId ? { replacesId } : {}) });
const runOf = (over: Partial<MemoBackfillRun> = {}): MemoBackfillRun => ({
    id: 'mrun_s', charId: 'c1', kind: 'memories', label: '現有的記憶', status: 'done', createdAt: T0, updatedAt: T0,
    requests: 1, totalRequests: 1, stored: 0, skipped: 0, replaced: 0, ...over,
});

afterEach(async () => {
    for (const m of await MemoDB.getAll()) await MemoDB.delete(m);
    for (const r of await MemoRunDB.getByCharId('c1')) await MemoRunDB.delete(r);
});

describe('補的記事存進去', () => {
    it('補到比牆上那條早的樣子：牆上那條不動，補的掛在它底下當「以前」', async () => {
        await MemoDB.put(memo({ id: 'now', text: 'Lily現在敢吃蝦了', at: T0 + 5 * DAY }));
        const res = await saveMemoBatch({ charId: 'c1', parsed: [parsed({ id: 'past', text: 'Lily不吃海鮮', at: T0, origin: 'backfill', runId: 'mrun_s' }, 'now')] });
        expect(res).toMatchObject({ stored: 1, replaced: 0 });
        expect(await MemoDB.getById('now')).toMatchObject({ status: 'active' });
        expect(await MemoDB.getById('past')).toMatchObject({ status: 'changed', changedTo: 'now', changedAt: T0 + 5 * DAY });
    });

    it('補到比牆上那條晚的樣子：照舊換掉', async () => {
        await MemoDB.put(memo({ id: 'old', text: 'Lily不吃海鮮', at: T0 }));
        const res = await saveMemoBatch({ charId: 'c1', parsed: [parsed({ id: 'later', text: 'Lily現在敢吃蝦了', at: T0 + 5 * DAY, origin: 'backfill' }, 'old')] });
        expect(res).toMatchObject({ stored: 1, replaced: 1 });
        expect(await MemoDB.getById('old')).toMatchObject({ status: 'changed', changedTo: 'later' });
    });

    it('跟已經被換掉的那條一模一樣：補的不再寫（舊的樣子不回到牆上）；一般整理照存', async () => {
        await MemoDB.put(memo({ id: 'gone', text: 'Lily不吃海鮮', status: 'changed', changedTo: 'x' }));
        const backfill = await saveMemoBatch({ charId: 'c1', parsed: [parsed({ text: 'Lily不吃海鮮', origin: 'backfill' })] });
        expect(backfill).toMatchObject({ stored: 0, skipped: 1 });
        const normal = await saveMemoBatch({ charId: 'c1', parsed: [parsed({ text: 'Lily不吃海鮮' })] });
        expect(normal).toMatchObject({ stored: 1 });
    });

    it('補的跟被換掉的那條向量很像也不寫', async () => {
        const gone = memo({ id: 'gone', text: 'Lily不吃海鮮', status: 'changed', changedTo: 'x' });
        await MemoDB.put(gone);
        await saveMemoBatch({ charId: 'c1', model: 'emb', dimensions: 3, parsed: [], backfill: [{ memo: gone, vector: new Float32Array([1, 0, 0]) }] });
        const res = await saveMemoBatch({
            charId: 'c1', model: 'emb', dimensions: 3,
            parsed: [parsed({ text: 'Lily不愛吃海鮮', origin: 'backfill' })],
            vectors: [new Float32Array([1, 0.01, 0])],
        });
        expect(res).toMatchObject({ stored: 0, skipped: 1 });
    });
});

describe('撤回一次補齊', () => {
    it('那一次寫的連向量刪掉、被換掉的回牆上、紀錄標成撤回了', async () => {
        await MemoDB.put(memo({ id: 'old', text: 'Lily不吃海鮮', at: T0 }));
        await saveMemoBatch({
            charId: 'c1', model: 'emb', dimensions: 3,
            parsed: [
                parsed({ id: 'later', text: 'Lily現在敢吃蝦了', at: T0 + 5 * DAY, origin: 'backfill', runId: 'mrun_s' }, 'old'),
                parsed({ id: 'extra', text: 'Lily養了一隻叫豆豆的貓', kind: 'people', at: T0 + DAY, origin: 'backfill', runId: 'mrun_s' }),
            ],
            vectors: [new Float32Array([1, 0, 0]), new Float32Array([0, 1, 0])],
        });
        await saveMemoBatch({ charId: 'c1', parsed: [parsed({ id: 'other', text: '別次寫的記事', kind: 'item' })] });
        const run = runOf();
        await MemoRunDB.put(run);

        const res = await undoMemoRun(run, T0 + 9 * DAY);
        expect(res).toEqual({ removed: 2, restored: 1 });
        expect(await MemoDB.getById('later')).toBeUndefined();
        expect(await MemoDB.getById('extra')).toBeUndefined();
        expect(await MemoDB.getById('other')).toBeTruthy();
        const old = await MemoDB.getById('old');
        expect(old).toMatchObject({ status: 'active' });
        expect(old?.changedTo).toBeUndefined();
        const vectors = await MemoVectorDB.getByCharId('c1');
        expect(vectors.map(v => v.memoId)).toEqual([]);
        const [saved] = await MemoRunDB.getByCharId('c1');
        expect(saved).toMatchObject({ id: 'mrun_s', status: 'undone', undoneAt: T0 + 9 * DAY });
    });

    it('紀錄照新的在前排', async () => {
        await MemoRunDB.put(runOf({ id: 'r_old', createdAt: T0 }));
        await MemoRunDB.put(runOf({ id: 'r_new', createdAt: T0 + DAY }));
        await MemoRunDB.put(runOf({ id: 'r_other', charId: 'c2', createdAt: T0 + 2 * DAY }));
        expect((await MemoRunDB.getByCharId('c1')).map(r => r.id)).toEqual(['r_new', 'r_old']);
        await MemoRunDB.delete(runOf({ id: 'r_other', charId: 'c2' }));
    });
});
