import { beforeEach, describe, expect, it, vi } from 'vitest';

// 角色之間私訊的召回（hintIsPerson）：對方的名字不進向量化那段，只給關鍵詞比對與照人找。
// 2026-12-14：「私下找人交給雲端」每兩個角色各召回一次，名字放進向量化那段 → 每一對都是不同的一段話，
// 世界裡 15 個人就是兩百多次向量化。拿掉之後同一位角色對誰都問同一段話，向量能共用。

const embedded: string[][] = [];
const bm25Texts: string[] = [];
const mentionTexts: string[] = [];

vi.mock('./embedding', () => ({
    getEmbeddings: vi.fn(async (texts: string[]) => { embedded.push(texts); return texts.map(() => new Float32Array([1, 0])); }),
    getEmbedding: vi.fn(async () => new Float32Array([1, 0])),
}));
vi.mock('./hybridSearch', () => ({
    hybridSearch: vi.fn(async (text: string) => { bm25Texts.push(text); return []; }),
}));
vi.mock('./db', () => {
    const empty = { getByCharId: vi.fn(async () => []), getAllByCharId: vi.fn(async () => []), getByNodeId: vi.fn(async () => []) };
    return { MemoryNodeDB: empty, MemoryVectorDB: empty, MemoryLinkDB: empty, AnticipationDB: empty, EventBoxDB: empty };
});
vi.mock('./personRecall', () => ({
    peopleInMemories: () => new Set(['b1']),
    mentionedPeople: (text: string) => { mentionTexts.push(text); return []; },
    lookupPersonCandidates: () => [],
}));
vi.mock('../charNameRegistry', async (orig) => ({
    ...(await orig<object>()),
    getRegisteredCharacter: (id: string) => (id === 'b1' ? { id: 'b1', name: '小明' } : undefined),
}));

import { retrieveMemories } from './pipeline';

const msgs = [
    { id: 1, charId: 'a', role: 'user', type: 'text', content: '今天加班到好晚，整個人累垮了', timestamp: 1 },
    { id: 2, charId: 'a', role: 'assistant', type: 'text', content: '辛苦了，回家路上小心，記得吃點東西', timestamp: 2 },
    { id: 3, charId: 'a', role: 'user', type: 'text', content: '嗯，明天還要早起開會，好想請假', timestamp: 3 },
] as any[];
const emb = { baseUrl: 'https://e.test/v1', apiKey: 'k', model: 'BAAI/bge-m3', dimensions: 1024 };

beforeEach(() => { embedded.length = 0; bm25Texts.length = 0; mentionTexts.length = 0; });

describe('角色之間私訊的召回：名字只拿來找人', () => {
    it('hintIsPerson：向量化的那幾段沒有對方名字；關鍵詞那段和照人找都有', async () => {
        await retrieveMemories(msgs, 'a', emb, undefined, 'emotional', 0.3, '小明', '你', undefined, '阿澤', undefined, { hintIsPerson: true });
        const all = embedded.flat();
        expect(all.length).toBeGreaterThan(0);
        expect(all.some(t => t.includes('小明'))).toBe(false);
        expect(bm25Texts.some(t => t.includes('小明'))).toBe(true);
        expect(mentionTexts.some(t => t.includes('小明'))).toBe(true);
    });

    it('同一位角色換一個對象，向量化問的是同一段話', async () => {
        await retrieveMemories(msgs, 'a', emb, undefined, 'emotional', 0.3, '小明', '你', undefined, '阿澤', undefined, { hintIsPerson: true });
        const first = embedded.flat();
        embedded.length = 0;
        await retrieveMemories(msgs, 'a', emb, undefined, 'emotional', 0.3, '小華', '你', undefined, '阿澤', undefined, { hintIsPerson: true });
        expect(embedded.flat()).toEqual(first);
    });

    it('沒開這個選項照舊：名字放進向量化那段', async () => {
        await retrieveMemories(msgs, 'a', emb, undefined, 'emotional', 0.3, '小明', '你', undefined, '阿澤');
        expect(embedded.flat().some(t => t.includes('小明'))).toBe(true);
    });
});
