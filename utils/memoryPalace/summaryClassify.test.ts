import { describe, expect, it, vi } from 'vitest';

import type { MemoryNode } from './types';
import { buildNearDupPrompt, parseNearDupReply, type NearDupCandidate } from './nearDuplicate';
import { MEMORY_MOODS, applyMemoryMeta, parseMemoryMeta } from './classifyRules';

// 2026-12-21 Liora：總結「送到記憶宮殿」後，標籤只有「見面、線下故事、故事名」，跟內文無關。
// 送進來的總結在存前檢查那一次順便照內容分房間、標籤、心情、重要性（不另打一次）。

const at = (d: number) => new Date(2026, 11, d, 12).getTime();
const mem = (id: string, content: string, extra: Partial<MemoryNode> = {}): MemoryNode => ({
    id, charId: 'c1', content, room: 'living_room', tags: ['見面', '線下故事', '雨夜書店'], importance: 6, mood: 'neutral',
    embedded: false, createdAt: at(5), lastAccessedAt: at(5), accessCount: 0, ...extra,
});
const summary = '〔見面〈雨夜書店〉的劇情摘要〕' + '小雨在舊書店翻到一本詩集，指著扉頁問凱恩是不是他的字。'.repeat(20) + '最後她偷偷把那一頁拍了下來。';
const ending = '最後她偷偷把那一頁拍了下來。';

describe('存前檢查順便分類：提示詞', () => {
    const cand: NearDupCandidate = { node: mem('n0', summary), matches: [] };

    it('開了 classify：教房間（用戶的名字、記憶的主人）、重要性範圍、心情、座標、標籤；新記憶給全文', () => {
        const prompt = buildNearDupPrompt([cand], '凱恩', at(10), [], { userLabel: '小雨', importance: [4, 8] });
        expect(prompt).toContain('這條新記憶是整理好才送進來的總結');
        expect(prompt).toContain('下面的「我」是凱恩');
        expect(prompt).toContain('bedroom：小雨和我之間的親密情感');
        expect(prompt).toContain('- importance：4–8');
        expect(prompt).toContain(MEMORY_MOODS.join(', '));
        expect(prompt).toContain('valence（效價）');
        expect(prompt).toContain('不要寫「見面」「線下故事」「總結」');
        expect(prompt).toContain('（沒有很像的舊記憶：verdict 寫 "new"）');
        expect(prompt).not.toContain('只看關聯');
        // 一段總結好幾百字：不截在 400
        expect(summary.length).toBeGreaterThan(400);
        expect(prompt).toContain(ending);
        expect(prompt).not.toContain('entities');
        expect(prompt).toContain('"room": "bedroom"');
    });

    it('有最近的記憶時關聯跟分類寫在同一項；開了實體才教 entities；沒給用戶名寫「用戶」', () => {
        const prompt = buildNearDupPrompt([cand], undefined, at(10), [mem('l0', '最近的事')], { entities: true });
        expect(prompt).toContain('跟 links 寫在同一項裡');
        expect(prompt).toContain('"links": [{"to": "L2"');
        expect(prompt).toContain('- entities：');
        expect(prompt).toContain('bedroom：用戶和我之間');
        expect(prompt).toContain('下面的「我」是記憶的主人');
    });

    it('沒開 classify：不教分類、舊記憶與新記憶照舊截 400', () => {
        const prompt = buildNearDupPrompt([cand], '凱恩', at(10));
        expect(prompt).not.toContain('還沒分房間');
        expect(prompt).toContain('（沒有很像的舊記憶：verdict 寫 "new"，只看關聯）');
        expect(prompt).not.toContain(ending);
    });
});

describe('存前檢查順便分類：讀回覆', () => {
    const cands: NearDupCandidate[] = [
        { node: mem('n0', 'a'), matches: [] },
        { node: mem('n1', 'b'), matches: [{ node: mem('o0', 'old'), similarity: 0.85 }] },
        { node: mem('n2', 'c'), matches: [{ node: mem('o1', 'old2'), similarity: 0.84 }] },
    ];

    it('房間、心情不認得的不收；重要性夾在範圍；每條都一樣的詞不算標籤、去重、最多 5 個', () => {
        const out = parseNearDupReply([
            { n: 'N0', verdict: 'new', room: 'bedroom', importance: 10, mood: 'tender', valence: 1.6, arousal: -0.2, tags: ['#舊書店', '見面', '詩集', '詩集', '總結', '雨夜', '十年前的字', '扉頁', '和好'] },
            { n: 'N1', verdict: 'dup', target: 'N1-O0', room: 'attic', tags: ['x'] },
            { n: 'N2', verdict: '???', room: 'garage', mood: 'blue', importance: '2', tags: 'nope' },
        ], cands, [], { importance: [4, 8] });
        expect(out.get('n0')).toEqual({
            verdict: 'new',
            meta: { room: 'bedroom', importance: 8, mood: 'tender', valence: 1, arousal: -0.2, tags: ['舊書店', '詩集', '雨夜', '十年前的字', '扉頁'] },
        });
        // 判成重複的不給分類
        expect(out.get('n1')).toEqual({ verdict: 'dup', targetId: 'o0' });
        // 要分類時 verdict 寫壞了也當 new，分類照收（重要性照範圍抬到 4）
        expect(out.get('n2')).toEqual({ verdict: 'new', meta: { importance: 4 } });
    });

    it('沒開 classify：回覆裡有分類欄位也不讀，verdict 寫壞照舊不算數', () => {
        const out = parseNearDupReply([
            { n: 'N0', verdict: 'new', room: 'bedroom', tags: ['舊書店'] },
            { n: 'N2', verdict: '???', room: 'attic' },
        ], cands);
        expect(out.get('n0')).toEqual({ verdict: 'new' });
        expect(out.has('n2')).toBe(false);
    });

    it('實體只在開了才讀；什麼都讀不到回 undefined', () => {
        expect(parseMemoryMeta({ entities: [{ name: '凱恩', type: 'person' }, { name: '他' }] }, { entities: true })).toEqual({ entities: [{ name: '凱恩', type: 'person' }] });
        expect(parseMemoryMeta({ entities: [{ name: '凱恩', type: 'person' }] })).toBeUndefined();
        expect(parseMemoryMeta({ room: 'nowhere', tags: [] })).toBeUndefined();
    });

    it('套上去：固定帶的標籤在前、內容標籤接在後、重複的不再加', () => {
        const node = mem('n0', 'a');
        applyMemoryMeta(node, { room: 'self_room', importance: 7, mood: 'grateful', valence: 0.5, arousal: 0.1, tags: ['雨夜書店', '詩集'] });
        expect(node).toMatchObject({ room: 'self_room', importance: 7, mood: 'grateful', valence: 0.5, arousal: 0.1 });
        expect(node.tags).toEqual(['見面', '線下故事', '雨夜書店', '詩集']);
    });
});

describe('importDateStorySummary 照內容分類（走真庫）', () => {
    const emb = { baseUrl: 'https://e.test/v1', apiKey: 'k', model: 'emb', dimensions: 8 };
    const llm = { baseUrl: 'https://l.test/v1', apiKey: 'k', model: 'l' };
    const vector = Array.from({ length: 8 }, (_, i) => (i + 1) / 10);
    const json = (body: unknown) => new Response(JSON.stringify(body), { status: 200, headers: { 'Content-Type': 'application/json' } });

    it('宮殿是空的也問一次：房間、重要性、心情、標籤照模型的，固定標籤留著', async () => {
        const { importDateStorySummary } = await import('./pipeline');
        const { MemoryNodeDB } = await import('./db');
        const prompts: string[] = [];
        const realFetch = globalThis.fetch;
        globalThis.fetch = vi.fn(async (url: any, init?: any) => {
            if (String(url).includes('/embeddings')) return json({ data: [{ index: 0, embedding: vector }] });
            prompts.push(JSON.parse(String(init?.body)).messages[0].content);
            return json({ choices: [{ message: { content: JSON.stringify([{ n: 'N0', verdict: 'new', room: 'bedroom', importance: 9, mood: 'tender', valence: 0.7, arousal: 0.3, tags: ['舊書店', '詩集', '見面'] }]) } }] });
        }) as any;
        try {
            const result = await importDateStorySummary({
                charId: 'classify1', content: summary, happenedAt: at(5), tags: ['雨夜書店'], charName: '凱恩', userName: '小雨',
            }, emb, llm);
            expect(result.stored).toBe(1);
            expect(prompts).toHaveLength(1);
            expect(prompts[0]).toContain('bedroom：小雨和我之間');
            expect(prompts[0]).toContain('- importance：4–8');
            const [node] = await MemoryNodeDB.getByCharId('classify1');
            expect(node).toMatchObject({ room: 'bedroom', importance: 8, mood: 'tender', valence: 0.7, arousal: 0.3 });
            expect(node.tags).toEqual(['見面', '線下故事', '雨夜書店', '舊書店', '詩集']);
        } finally {
            globalThis.fetch = realFetch;
        }
    });

    it('角色之間：固定標籤是那一組、整場總覽的重要性範圍是 6–10', async () => {
        const { importDateStorySummary, FINAL_SUMMARY_IMPORTANCE } = await import('./pipeline');
        const { MemoryNodeDB } = await import('./db');
        expect(FINAL_SUMMARY_IMPORTANCE).toEqual([6, 10]);
        const realFetch = globalThis.fetch;
        globalThis.fetch = vi.fn(async (url: any) => String(url).includes('/embeddings')
            ? json({ data: [{ index: 0, embedding: vector }] })
            : json({ choices: [{ message: { content: JSON.stringify([{ n: 'N0', verdict: 'new', room: 'attic', importance: 3, mood: 'hurt', tags: ['吵架', '練習室'] }]) } }] })) as any;
        try {
            await importDateStorySummary({
                charId: 'classify2', content: '凱恩跟阿哲在練習室吵了一架。', happenedAt: at(6), final: true, baseTags: ['角色私聊'], tags: ['阿哲'], charName: '凱恩',
            }, emb, llm);
            const [node] = await MemoryNodeDB.getByCharId('classify2');
            expect(node).toMatchObject({ room: 'attic', importance: 6, mood: 'hurt' });
            expect(node.tags).toEqual(['角色私聊', '阿哲', '吵架', '練習室']);
        } finally {
            globalThis.fetch = realFetch;
        }
    });
});
