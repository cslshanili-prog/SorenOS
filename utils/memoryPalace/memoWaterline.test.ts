import { afterEach, describe, expect, it, vi } from 'vitest';
import type { MemoryNode } from './types';

// 記事牆（plans/memory-memos.md 2.4）：一段沒有新的長期記憶、卻寫了記事——模型確實讀完了，
// 水位線照樣往前推（不然下次又整理一次同一段）；什麼都沒寫的照舊不推。
let memoMode: 'memo' | 'none' = 'memo';
const seenOptions: any[] = [];
vi.mock('./extraction', async (importOriginal) => ({
    ...(await importOriginal<typeof import('./extraction')>()),
    extractMemoriesFromBuffer: vi.fn(async (chunk: any[], charId: string, _n: string, _l: any, _c: any, _u: string, _r: any, _p: any, options: any) => {
        seenOptions.push(options);
        return {
            memories: [] as MemoryNode[],
            crossTimeLinks: [], eventBoxHints: [], corrections: [], unpinIds: [],
            ...(memoMode === 'memo' ? {
                memos: [{ memo: {
                    id: `memo-${chunk[0].id}`, charId, text: '妹妹不喜歡吃海鮮', kind: 'taste', subject: 'user', at: Date.now(),
                    status: 'active', origin: 'extraction', createdAt: Date.now(), updatedAt: Date.now(),
                } }],
            } : {}),
        };
    }),
}));
vi.mock('./vectorStore', async (importOriginal) => ({
    ...(await importOriginal<typeof import('./vectorStore')>()),
    vectorizeAndStore: vi.fn(async (_nodes: MemoryNode[], _e: any, _r: any, options: any) => ({
        stored: 0, skipped: 0, nearDupLinks: [], deepLinks: [], linksJudged: false,
        ...(options?.memos ? { memos: { stored: options.memos.parsed.length, replaced: 0, skipped: 0, ids: [] } } : {}),
    })),
    checkModelConsistency: vi.fn(async () => 'ok'),
}));

afterEach(() => { vi.unstubAllGlobals(); seenOptions.length = 0; });

const emb = { baseUrl: 'https://x.invalid', apiKey: 'k', model: 'e', dimensions: 2 } as any;
const llm = { baseUrl: 'https://x.invalid', apiKey: 'k', model: 'm' } as any;

describe('只寫了記事', () => {
    it('水位線推到這段最後、回報記事條數；整理時帶上記事與心聲', async () => {
        memoMode = 'memo';
        vi.stubGlobal('fetch', vi.fn(async () => { throw new Error('offline'); }));
        const { DB } = await import('../db');
        const { processNewMessages } = await import('./pipeline');
        const { getReliableMemoryPalaceHighWaterMark } = await import('./highWaterMark');
        const charId = 'memo-wl-c1';
        await DB.saveCharacter({ id: charId, name: '哥哥', avatar: '', description: '', systemPrompt: '', memories: [] } as any);
        await DB.saveMessage({ charId, role: 'user', type: 'text', content: '我不吃海鮮喔' });
        const last = Number(await DB.saveMessage({ charId, role: 'assistant', type: 'text', content: '記住了', metadata: { innerState: '要記得' } } as any));

        const result = await processNewMessages([], charId, '哥哥', emb, llm, '妹妹', true, undefined, { drainBuffer: true, retainRecentMessages: 0 });
        expect(result?.stored).toBe(0);
        expect(result?.memosStored).toBe(1);
        expect(await getReliableMemoryPalaceHighWaterMark(charId)).toBe(last);
        expect(seenOptions[0]).toMatchObject({ innerVoice: true, memos: { known: [] } });
    });

    it('記事牆關著：不帶記事、不帶心聲；什麼都沒寫就不推水位線', async () => {
        memoMode = 'none';
        localStorage.setItem('os_memory_palace_config', JSON.stringify({ memoWall: false }));
        try {
            vi.stubGlobal('fetch', vi.fn(async () => { throw new Error('offline'); }));
            const { DB } = await import('../db');
            const { processNewMessages } = await import('./pipeline');
            const { getReliableMemoryPalaceHighWaterMark } = await import('./highWaterMark');
            const charId = 'memo-wl-c2';
            await DB.saveCharacter({ id: charId, name: '哥哥', avatar: '', description: '', systemPrompt: '', memories: [] } as any);
            await DB.saveMessage({ charId, role: 'user', type: 'text', content: '今天好冷' });
            await DB.saveMessage({ charId, role: 'assistant', type: 'text', content: '多穿點' });
            const before = await getReliableMemoryPalaceHighWaterMark(charId);
            const result = await processNewMessages([], charId, '哥哥', emb, llm, '妹妹', true, undefined, { drainBuffer: true, retainRecentMessages: 0 });
            expect(result?.memosStored ?? 0).toBe(0);
            expect(await getReliableMemoryPalaceHighWaterMark(charId)).toBe(before);
            expect(seenOptions[0]?.memos).toBeUndefined();
            expect(seenOptions[0]?.innerVoice).toBeFalsy();
        } finally {
            localStorage.removeItem('os_memory_palace_config');
        }
    });
});
