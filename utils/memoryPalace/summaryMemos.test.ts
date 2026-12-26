import { afterEach, describe, expect, it, vi } from 'vitest';

import type { MemoryNode } from './types';
import { buildNearDupPrompt, parseNearDupReply, pickNearDupMemoItems, type NearDupCandidate } from './nearDuplicate';

// plans/memory-memos.md 第 3 批：整理好的總結送進宮殿時，存前檢查那一次順便把裡面的小事寫成記事（不多打請求）

const at = (d: number) => new Date(2026, 11, d, 12).getTime();
const mem = (id: string, content: string, extra: Partial<MemoryNode> = {}): MemoryNode => ({
    id, charId: 'c1', content, room: 'living_room', tags: ['見面', '線下故事'], importance: 6, mood: 'neutral',
    embedded: false, createdAt: at(19), lastAccessedAt: at(19), accessCount: 0, ...extra,
});

describe('存前檢查順便寫記事（提示詞）', () => {
    const cand: NearDupCandidate = { node: mem('n0', '〔見面〈雨夜書店〉的劇情摘要〕凱恩把絕版相框交給小雨，小雨說她不吃海鮮。'), matches: [] };

    it('沒給 memos：跟以前一字不差（記事牆關著）', () => {
        const before = buildNearDupPrompt([cand], '凱恩', at(19), [], { importance: [4, 8] }, { summary: {} });
        const off = buildNearDupPrompt([cand], '凱恩', at(19), [], { importance: [4, 8] }, { summary: {}, memos: undefined });
        expect(off).toBe(before);
        expect(before).not.toContain('記事');
        expect(before).toContain('只輸出嚴格 JSON 數組，每條新記憶一項，不要 markdown 包裹：');
    });

    it('給了 memos：多一段記事（種類、寫法、口吻是記憶的主人、已經記得的小事、of 指回 N），格式行也說記事各一項', () => {
        const prompt = buildNearDupPrompt([cand], '凱恩', at(19), [], { importance: [4, 8] }, {
            summary: {},
            memos: { userLabel: '小雨', known: [{ id: 'm1', text: '小雨怕打雷', date: '12/3' }] },
        });
        expect(prompt).toContain('## 記事（一句話的小事）');
        expect(prompt).toContain('記事是凱恩自己的便條：用凱恩的口吻寫，「我」就是凱恩');
        expect(prompt).toContain('taste 喜好與禁忌');
        expect(prompt).toContain('of 寫這條記事出自哪一段總結');
        expect(prompt).toContain('### 凱恩已經記得的小事（記事）\nK0. [12/3] 小雨怕打雷');
        expect(prompt).toContain('"replaces": "K3"');
        expect(prompt).toContain('判成 "dup" 的那條不用寫記事');
        expect(prompt).toContain('只輸出嚴格 JSON 數組（每條新記憶一項，每條記事也各一項）');
        expect(prompt).toContain('"of": "N0"}]');
        // 分類那段照舊在
        expect(prompt).toContain('- importance：4–8');
    });

    it('沒有已經記得的小事：不放那一段、也不教 replaces', () => {
        const prompt = buildNearDupPrompt([cand], '凱恩', at(19), [], undefined, { memos: { userLabel: '小雨' } });
        expect(prompt).toContain('## 記事（一句話的小事）');
        expect(prompt).not.toContain('已經記得的小事（記事）');
        expect(prompt).not.toContain('replaces');
    });

    it('好幾個人一起存（帶 ownerName）：不寫記事', () => {
        const multi = [{ ...cand, ownerName: '凱恩' }, { node: mem('n1', 'b', { charId: 'c2' }), matches: [], ownerName: '阿哲' }];
        const prompt = buildNearDupPrompt(multi, undefined, at(19), [], undefined, { memos: { userLabel: '小雨' } });
        expect(prompt).not.toContain('記事');
        expect(prompt).toBe(buildNearDupPrompt(multi, undefined, at(19)));
    });
});

describe('存前檢查順便寫記事（讀回覆）', () => {
    const cands: NearDupCandidate[] = [
        { node: mem('n0', 'a'), matches: [] },
        { node: mem('n1', 'b'), matches: [] },
    ];

    it('判斷照讀，記事項不會被當成判斷（就算模型多寫了 n）', () => {
        const reply = [
            { n: 'N0', verdict: 'new', room: 'bedroom' },
            { n: 'N1', memo: '小雨不吃海鮮', kind: 'taste' },
            { n: 'N1', verdict: 'new' },
        ];
        const out = parseNearDupReply(reply, cands, [], { importance: [4, 8] });
        expect(out.get('n0')?.verdict).toBe('new');
        expect(out.get('n1')).toEqual({ verdict: 'new' });
    });

    it('of 指回是哪一條；寫成 n 也認；一批只有一條時沒寫也算它的；指不到的丟掉', () => {
        const reply = [
            { n: 'N0', verdict: 'new' },
            { memo: '我把絕版相框交給小雨', kind: 'item', of: 'N1' },
            { memo: '小雨不吃海鮮', kind: 'taste', n: 'N0' },
            { memo: '沒說是哪一條', kind: 'item' },
            { memo: '指到不存在的', kind: 'item', of: 'N7' },
            { memo: '', kind: 'item', of: 'N0' },
        ];
        expect(pickNearDupMemoItems(reply, cands).map(m => [m.nodeId, m.item.memo])).toEqual([
            ['n1', '我把絕版相框交給小雨'],
            ['n0', '小雨不吃海鮮'],
        ]);
        expect(pickNearDupMemoItems([{ memo: '沒說是哪一條' }], [cands[0]]).map(m => m.nodeId)).toEqual(['n0']);
    });
});

describe('importDateStorySummary 順便寫記事（走真庫）', () => {
    const emb = { baseUrl: 'https://e.test/v1', apiKey: 'k', model: 'emb', dimensions: 8 };
    const llm = { baseUrl: 'https://l.test/v1', apiKey: 'k', model: 'l' };
    const vector = Array.from({ length: 8 }, (_, i) => (i + 1) / 10);
    const json = (body: unknown) => new Response(JSON.stringify(body), { status: 200, headers: { 'Content-Type': 'application/json' } });
    const realFetch = globalThis.fetch;
    afterEach(() => { globalThis.fetch = realFetch; localStorage.removeItem('os_memory_palace_config'); });

    const mockReply = (rows: unknown[], prompts: string[], requests: string[]) => {
        globalThis.fetch = vi.fn(async (url: any, init?: any) => {
            requests.push(String(url));
            if (String(url).includes('/embeddings')) return json({ data: [{ index: 0, embedding: vector }] });
            prompts.push(JSON.parse(String(init?.body)).messages[0].content);
            return json({ choices: [{ message: { content: JSON.stringify(rows) } }] });
        }) as any;
    };

    it('同一次請求：記事照總結的時間、那場見面的線存，來源指回這條記憶；向量不另外算', async () => {
        const { importDateStorySummary } = await import('./pipeline');
        const { MemoDB, MemoVectorDB } = await import('./memoStore');
        const prompts: string[] = [];
        const requests: string[] = [];
        mockReply([
            { n: 'N0', verdict: 'new', room: 'bedroom', importance: 7, mood: 'tender', tags: ['相框'] },
            { memo: '我把絕版相框交給小雨', kind: 'item', about: '我', people: ['小雨'], of: 'N0' },
            { memo: '小雨不吃海鮮', kind: 'taste', about: '小雨', of: 'N0' },
        ], prompts, requests);
        const result = await importDateStorySummary({
            charId: 'summemo1', content: '〔見面〈雨夜書店〉的劇情摘要〕凱恩把絕版相框交給小雨，小雨說她不吃海鮮。',
            happenedAt: at(5), charName: '凱恩', userName: '小雨',
            source: { kind: 'date', label: '雨夜書店', refId: 'story1', firstMsgId: 41 },
            memoLine: { personaKey: 'pB' },
        }, emb, llm);
        expect(result.stored).toBe(1);
        expect(result.memosStored).toBe(2);
        expect(prompts).toHaveLength(1);
        expect(prompts[0]).toContain('## 記事（一句話的小事）');
        expect(requests.filter(u => u.includes('/embeddings'))).toHaveLength(1);
        const memos = (await MemoDB.getByCharId('summemo1')).sort((a, b) => a.text.localeCompare(b.text));
        expect(memos.map(m => m.text).sort()).toEqual(['小雨不吃海鮮', '我把絕版相框交給小雨'].sort());
        for (const m of memos) {
            expect(m).toMatchObject({ at: at(5), personaKey: 'pB', origin: 'extraction', status: 'active' });
            expect(m.source).toMatchObject({ kind: 'date', label: '雨夜書店', refId: 'story1', memoryId: result.nodeId });
        }
        expect(memos.find(m => m.kind === 'taste')?.subject).toBe('user');
        expect(await MemoVectorDB.getByCharId('summemo1')).toHaveLength(0);
    });

    it('約定（第 4 批）：已經記得的約定在這段總結裡做到了，標上做到了、時間與來源照這段總結', async () => {
        const { importDateStorySummary } = await import('./pipeline');
        const { MemoDB } = await import('./memoStore');
        await MemoDB.put({
            id: 'sm-art', charId: 'summemo9', text: '我答應小雨要一起去看畫展', kind: 'promise', subject: 'self', at: at(1),
            status: 'active', origin: 'extraction', createdAt: at(1), updatedAt: at(1), promise: { state: 'pending' },
        });
        const prompts: string[] = [];
        const requests: string[] = [];
        mockReply([
            { n: 'N0', verdict: 'new' },
            { done: 'K0', of: 'N0', n: 'N0' },
            { memo: '我答應小雨下雪時一起堆雪人', kind: 'promise', todo: '還沒做到', due: '下雪時', of: 'N0' },
        ], prompts, requests);
        const result = await importDateStorySummary({
            charId: 'summemo9', content: '〔見面〈美術館〉的劇情摘要〕凱恩終於陪小雨看了畫展，還約好下雪時一起堆雪人。',
            happenedAt: at(5), charName: '凱恩', userName: '小雨',
            source: { kind: 'date', label: '美術館', refId: 'story3' },
        }, emb, llm);
        expect(result.stored).toBe(1);
        expect(prompts[0]).toMatch(/K0\. (\[[^\]]+\] )?我答應小雨要一起去看畫展〔還沒做到〕/);
        expect(prompts[0]).toContain('{"done": "K3", "of": "N0"}');
        expect(result.memosStored).toBe(2);
        const art = await MemoDB.getById('sm-art');
        expect(art?.promise).toMatchObject({ state: 'done', settledAt: at(5), settledBy: 'ai' });
        expect(art?.promise?.settledSource).toMatchObject({ kind: 'date', label: '美術館', refId: 'story3', memoryId: result.nodeId });
        const snow = (await MemoDB.getByCharId('summemo9')).find(m => m.text.includes('雪人'));
        expect(snow?.promise).toEqual({ state: 'pending', due: '下雪時' });
    });

    it('判成重複沒存：記事也不存', async () => {
        const { importDateStorySummary } = await import('./pipeline');
        const { MemoDB } = await import('./memoStore');
        const prompts: string[] = [];
        const requests: string[] = [];
        mockReply([{ n: 'N0', verdict: 'new' }, { memo: '小雨怕打雷', kind: 'taste', of: 'N0' }], prompts, requests);
        await importDateStorySummary({ charId: 'summemo2', content: '第一段：小雨說她怕打雷。', happenedAt: at(5), charName: '凱恩', userName: '小雨' }, emb, llm);
        expect(await MemoDB.getByCharId('summemo2')).toHaveLength(1);
        // 第二段跟第一段很像（同一個向量），模型判 dup
        const { MemoryNodeDB } = await import('./db');
        const [first] = await MemoryNodeDB.getByCharId('summemo2');
        mockReply([{ n: 'N0', verdict: 'dup', target: 'N0-O0' }, { memo: '小雨很怕雷聲', kind: 'taste', of: 'N0' }], prompts, requests);
        const second = await importDateStorySummary({ charId: 'summemo2', content: '第二段：打雷那晚小雨又縮成一團。', happenedAt: at(6), charName: '凱恩', userName: '小雨' }, emb, llm);
        expect(second.stored).toBe(0);
        expect(second.dupOf?.memoryId).toBe(first.id);
        expect(await MemoDB.getByCharId('summemo2')).toHaveLength(1);
    });

    it('記事牆關著：提示詞沒有記事那段、也不存記事', async () => {
        localStorage.setItem('os_memory_palace_config', JSON.stringify({ memoWall: false }));
        const { importDateStorySummary } = await import('./pipeline');
        const { MemoDB } = await import('./memoStore');
        const prompts: string[] = [];
        const requests: string[] = [];
        mockReply([{ n: 'N0', verdict: 'new' }, { memo: '小雨不吃海鮮', kind: 'taste', of: 'N0' }], prompts, requests);
        const result = await importDateStorySummary({ charId: 'summemo3', content: '小雨說她不吃海鮮。', happenedAt: at(5), charName: '凱恩', userName: '小雨' }, emb, llm);
        expect(result.stored).toBe(1);
        expect(result.memosStored).toBeUndefined();
        expect(prompts[0]).not.toContain('記事');
        expect(await MemoDB.getByCharId('summemo3')).toHaveLength(0);
    });
});
