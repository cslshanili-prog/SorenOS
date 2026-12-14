import { afterEach, describe, expect, it, vi } from 'vitest';
import type { MemoryNode } from './types';

// plans/memory-palace-detail.md 2.5：補送後還是沒寫到的場景留在緩衝區，水位線不推過去；
// 別條線在水位線之後已經寫到的那幾段記成整理過，下次不重寫。
vi.mock('./extraction', async (importOriginal) => ({
    ...(await importOriginal<typeof import('./extraction')>()),
    extractMemoriesFromBuffer: vi.fn(async (chunk: any[], charId: string) => {
        const cut = chunk.find(m => m.content.includes('娘家'));
        return {
            memories: cut ? [] : [{
                id: `m-${chunk[0].id}`, charId, content: chunk.map(m => m.content).join('／'),
                room: 'living_room', tags: [], importance: 5, mood: 'neutral', embedded: false,
                createdAt: Date.now(), lastAccessedAt: 0, accessCount: 0,
            } as MemoryNode],
            crossTimeLinks: [], eventBoxHints: [], corrections: [], unpinIds: [],
            ...(cut ? { uncoveredFromId: cut.id, truncated: true } : {}),
        };
    }),
}));
vi.mock('./vectorStore', async (importOriginal) => {
    const { MemoryNodeDB } = await import('./db');
    return {
        ...(await importOriginal<typeof import('./vectorStore')>()),
        vectorizeAndStore: vi.fn(async (nodes: MemoryNode[]) => {
            for (const n of nodes) await MemoryNodeDB.save({ ...n, embedded: true });
            return { stored: nodes.length, skipped: 0 };
        }),
        checkModelConsistency: vi.fn(async () => 'ok'),
    };
});

afterEach(() => { vi.unstubAllGlobals(); });

describe('有場景沒寫到', () => {
    it('水位線停在沒寫到的那則前面，別條線寫到的記成整理過', async () => {
        vi.stubGlobal('fetch', vi.fn(async () => { throw new Error('offline'); }));
        const { DB } = await import('../db');
        const { processNewMessages } = await import('./pipeline');
        const { getReliableMemoryPalaceHighWaterMark } = await import('./highWaterMark');
        const { loadManualRanges } = await import('./processedRanges');
        await DB.saveUserProfile({
            name: '妹妹', avatar: '', bio: '',
            personas: [{ id: 'pB', name: '老婆', avatar: '', bio: '', createdAt: 0, updatedAt: 0 }],
        } as any);
        const charId = 'uncovered-c1';
        await DB.saveCharacter({ id: charId, name: '哥哥', avatar: '', description: '', systemPrompt: '', memories: [], primaryPersonaKey: '__real__', knownPersonaKeys: ['__real__', 'pB'] } as any);
        const a = await DB.saveMessage({ charId, role: 'user', type: 'text', content: '哥我考砸了' });
        const b = await DB.saveMessage({ charId, personaKey: 'pB', role: 'user', type: 'text', content: '老公明天回娘家' });
        const c = await DB.saveMessage({ charId, role: 'assistant', type: 'text', content: '沒事下次加油' });
        await DB.saveMessage({ charId, personaKey: 'pB', role: 'assistant', type: 'text', content: '好我送妳' });

        const result = await processNewMessages(
            [], charId, '哥哥', { baseUrl: 'https://x.invalid', apiKey: 'k', model: 'e', dimensions: 2 } as any,
            { baseUrl: 'https://x.invalid', apiKey: 'k', model: 'm' } as any, '妹妹', true, undefined,
            { drainBuffer: true, retainRecentMessages: 0 },
        );
        expect(result?.stored).toBe(1);
        expect(await getReliableMemoryPalaceHighWaterMark(charId)).toBe(Number(b) - 1);
        expect(Number(a)).toBeLessThan(Number(b));
        expect(await loadManualRanges(charId)).toEqual([[Number(c), Number(c)]]);
    });
});

describe('區間只整理其中一部分（見面完結，plans/memory-palace-detail.md 3.3）', () => {
    it('夾在中間、沒被選到的私聊不算整理過', async () => {
        vi.stubGlobal('fetch', vi.fn(async () => { throw new Error('offline'); }));
        const { DB } = await import('../db');
        const { processMessageRange } = await import('./pipeline');
        const { loadManualRanges } = await import('./processedRanges');
        const charId = 'range-filter-c1';
        await DB.saveCharacter({ id: charId, name: '哥哥', avatar: '', description: '', systemPrompt: '', memories: [] } as any);
        const a = Number(await DB.saveMessage({ charId, role: 'user', type: 'text', content: '見面：我們去看海' }));
        const b = Number(await DB.saveMessage({ charId, role: 'user', type: 'text', content: '私聊：晚點打給你' }));
        const c = Number(await DB.saveMessage({ charId, role: 'assistant', type: 'text', content: '見面：浪好大' }));

        const result = await processMessageRange(
            charId, '哥哥', { baseUrl: 'https://x.invalid', apiKey: 'k', model: 'e', dimensions: 2 } as any,
            { baseUrl: 'https://x.invalid', apiKey: 'k', model: 'm' } as any, a, c, '妹妹', undefined,
            { onlyUnprocessed: true, filter: m => m.content.startsWith('見面') },
        );
        expect(result.error).toBeUndefined();
        expect(result.processedMessages).toBe(2);
        const ranges = await loadManualRanges(charId);
        expect(ranges).toEqual([[a, a], [c, c]]);
        expect(ranges.some(([lo, hi]) => b >= lo && b <= hi)).toBe(false);
    });
});
