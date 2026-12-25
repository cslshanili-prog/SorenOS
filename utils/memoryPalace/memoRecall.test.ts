import { afterEach, describe, expect, it } from 'vitest';
import type { Message } from '../../types';
import type { MemoryMemo } from './memos';
import { MEMO_BLOCK_HEADING } from './memos';

// 記事牆的召回（plans/memory-memos.md 第 3 節）：釘起來的、提到的人、跟這一輪有關的、最近記下的（只看這條線）
const DAY = 24 * 60 * 60 * 1000;
const NOW = new Date(2026, 11, 25, 15, 0).getTime();
const CHAR = 'recall-c1';

function memo(id: string, text: string, extra: Partial<MemoryMemo> = {}): MemoryMemo {
    return {
        id, charId: CHAR, text, kind: 'item', subject: 'user', at: NOW - 10 * DAY,
        status: 'active', origin: 'extraction', createdAt: NOW, updatedAt: NOW, ...extra,
    };
}
const msg = (role: 'user' | 'assistant', content: string): Message => ({ id: Math.random(), charId: CHAR, role, type: 'text', content, timestamp: NOW } as Message);

async function seed(memos: MemoryMemo[]) {
    const { MemoDB } = await import('./memoStore');
    for (const m of memos) await MemoDB.put(m);
}

afterEach(async () => {
    const { MemoDB } = await import('./memoStore');
    for (const m of await MemoDB.getByCharId(CHAR)) await MemoDB.delete(m);
    localStorage.removeItem('os_memory_palace_config');
});

describe('recallMemos', () => {
    it('四條路：釘起來的、提到的人、話題有關、最近記下的（別條線的最近不算）', async () => {
        const { setCharNameRegistry } = await import('../charNameRegistry');
        setCharNameRegistry([{ id: CHAR, name: '小雨' }, { id: 'lily', name: 'Lily' }]);
        await seed([
            memo('pin', '妹妹對貓毛過敏', { pinned: true, kind: 'taste', at: NOW - 40 * DAY }),
            memo('lily', 'Lily 說她下個月要搬家', { aboutIds: ['lily'], subject: 'other', kind: 'people' }),
            memo('sea', '妹妹不喜歡吃海鮮', { kind: 'taste' }),
            memo('recent', '我把絕版相框交給妹妹', { at: NOW - DAY, subject: 'self' }),
            memo('otherLine', '老婆說週末要回娘家', { at: NOW - DAY, personaKey: 'pB' }),
            memo('old', '妹妹以前學過鋼琴', { at: NOW - 30 * DAY }),
        ]);
        const { recallMemos } = await import('./memoRecall');
        const { picks, block } = await recallMemos({
            char: { id: CHAR, name: '小雨', primaryPersonaKey: '__real__' },
            messages: [msg('user', '晚餐要吃海鮮嗎？'), msg('assistant', '好啊'), msg('user', '對了 Lily 最近怎樣')],
            userName: '妹妹',
            now: NOW,
        });
        const why = Object.fromEntries(picks.map(p => [p.memo.id, p.why]));
        expect(why).toEqual({ pin: 'pinned', lily: 'person', sea: 'match', recent: 'recent' });
        expect(block.startsWith(MEMO_BLOCK_HEADING)).toBe(true);
        expect(block).toContain('妹妹不喜歡吃海鮮');
        expect(block).not.toContain('回娘家');
        expect(block).not.toContain('鋼琴');
    });

    it('在別條線聊時：最近記下的換成那條線的，主線的卡鍵當主線；別條線的記事帶標籤', async () => {
        await seed([
            memo('main', '我把絕版相框交給妹妹', { at: NOW - DAY, pinned: true }),
            memo('mainKeyed', '妹妹說想去看海', { at: NOW - DAY, personaKey: '__real__' }),
            memo('b', '老婆說週末要回娘家', { at: NOW - DAY, personaKey: 'pB' }),
        ]);
        const { recallMemos } = await import('./memoRecall');
        const labels = { currentKey: 'pB', primaryKey: '__real__', names: { __real__: '妹妹', pB: '老婆' } };
        const onB = await recallMemos({ char: { id: CHAR, name: '小雨', primaryPersonaKey: '__real__' }, lineKey: 'pB', lineLabels: labels, now: NOW });
        expect(onB.picks.map(p => p.memo.id).sort()).toEqual(['b', 'main']);
        expect(onB.block).toContain('〔這是你跟「妹妹」之間的事，「老婆」不一定知道〕 我把絕版相框交給妹妹');
        expect(onB.block).toMatch(/\] 老婆說週末要回娘家/);
        const onMain = await recallMemos({ char: { id: CHAR, name: '小雨', primaryPersonaKey: '__real__' }, lineKey: '__real__', now: NOW });
        expect(onMain.picks.map(p => p.memo.id).sort()).toEqual(['main', 'mainKeyed']);
    });

    it('向量用召回那次算好的查詢向量（同模型同維度才算）', async () => {
        await seed([memo('v', '妹妹每天早上喝黑咖啡'), memo('x', '妹妹喜歡下雨天')]);
        const { MemoVectorDB } = await import('./memoStore');
        const { openDB } = await import('../db');
        const db = await openDB();
        const put = (memoId: string, vector: number[], model = 'emb') => new Promise<void>((resolve, reject) => {
            const tx = db.transaction(['memory_memo_vectors'], 'readwrite');
            tx.objectStore('memory_memo_vectors').put({ memoId, charId: CHAR, model, dimensions: 2, vector: new Float32Array(vector) });
            tx.oncomplete = () => resolve();
            tx.onerror = () => reject(tx.error);
        });
        await put('v', [1, 0]);
        await put('x', [0, 1], 'other-model');
        expect((await MemoVectorDB.getByCharId(CHAR)).length).toBe(2);
        const { recallMemos } = await import('./memoRecall');
        const r = await recallMemos({
            char: { id: CHAR, name: '小雨' }, messages: [msg('user', '早安')], now: NOW,
            queryVectors: [[0.9, 0.1]], embedding: { model: 'emb', dimensions: 2 },
        });
        expect(r.picks.map(p => [p.memo.id, p.why])).toEqual([['v', 'match']]);
    });

    it('有故事的時鐘：日期照故事裡的那天，寫的時候記下的故事日優先', async () => {
        await seed([
            memo('k', '妹妹把圍巾忘在我家', { pinned: true, at: NOW - 2 * DAY, storyDateKey: '2026-12-05' }),
            memo('m', '妹妹說她怕打雷', { pinned: true, at: NOW - 3 * DAY }),
        ]);
        const storyNow = new Date(2026, 11, 6, 20, 0).getTime();
        const { recallMemos, memoRecallAt } = await import('./memoRecall');
        const storyTime = { now: storyNow, at: (real: number) => real - (NOW - storyNow) };
        const r = await recallMemos({ char: { id: CHAR, name: '小雨' }, storyTime, now: NOW });
        expect(r.block).toContain('[2026年12月5日（約1天前的事）] 妹妹把圍巾忘在我家');
        expect(r.block).toContain('[2026年12月3日（約3天前的事）] 妹妹說她怕打雷');
        expect(memoRecallAt(memo('z', 'z', { at: 5 }))).toBe(5);
    });

    it('只看不送：只帶釘起來的和最近記下的', async () => {
        await seed([
            memo('pin', '妹妹對貓毛過敏', { pinned: true }),
            memo('sea', '妹妹不喜歡吃海鮮'),
            memo('recent', '我把絕版相框交給妹妹', { at: NOW - DAY }),
        ]);
        const { recallMemos } = await import('./memoRecall');
        const r = await recallMemos({ char: { id: CHAR, name: '小雨' }, messages: [msg('user', '吃海鮮嗎')], inspect: true, now: NOW });
        expect(r.picks.map(p => p.memo.id).sort()).toEqual(['pin', 'recent']);
    });

    it('記事牆關著：什麼都不帶', async () => {
        await seed([memo('pin', '妹妹對貓毛過敏', { pinned: true })]);
        localStorage.setItem('os_memory_palace_config', JSON.stringify({ memoWall: false }));
        const { recallMemos } = await import('./memoRecall');
        expect((await recallMemos({ char: { id: CHAR, name: '小雨' }, now: NOW })).block).toBe('');
    });
});

describe('只看不送與上下文統計', () => {
    it('prepareInspectRecall 帶記事那段；統計把記事牆另列一格', async () => {
        await seed([memo('pin', '妹妹對貓毛過敏', { pinned: true })]);
        const { prepareInspectRecall } = await import('./inspectRecall');
        const char = { id: CHAR, name: '小雨', memoryPalaceEnabled: true, memoryPalaceInjection: '上一輪留下的', roomPlatesInjection: '' };
        await prepareInspectRecall(char, '妹妹');
        expect(char.memoryPalaceInjection.startsWith(MEMO_BLOCK_HEADING)).toBe(true);

        const { summarizeSceneInsight } = await import('../contextInsight');
        const palace = '### 記憶宮殿\n- 我們去看了燈';
        const injected = `${palace}\n\n${char.memoryPalaceInjection}`;
        const insight = summarizeSceneInsight({
            scene: 'chat', fullMessages: [{ content: `前面\n${injected}\n後面` }],
            core: { memoryPalace: injected } as any, parts: [], worldbook: [],
            history: { count: 0, mode: 'adaptive', hwm: 0 } as any, rawHistory: [],
        });
        const memory = insight.groups.find(g => g.key === 'memory');
        const parts = Object.fromEntries((memory?.parts || []).map(p => [p.key, p.chars]));
        expect(parts['core.memoryPalace']).toBe(palace.length);
        expect(parts['core.memoWall']).toBe(char.memoryPalaceInjection.length);
    });
});
