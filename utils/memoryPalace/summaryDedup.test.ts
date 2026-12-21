import { describe, expect, it, vi } from 'vitest';

import type { MemoryNode } from './types';
import type { MemoryNodeTime } from '../storyTimeMap';
import { buildNearDupPrompt, parseNearDupReply, type NearDupCandidate } from './nearDuplicate';
import { identityText } from './vectorStore';

// 2026-12-21 Liora：見面劇情的某一則（里程碑那場）送進記憶宮殿一直被判成「已經有很像的」，
// 宮殿裡卻找不到像的、確定是不同天。總結又長、又都是同兩個人，0.90 的硬閘不給模型看就跳過；
// 查重的日期又是現實的（同一個下午演了好幾天，每條都是「今天」）。

const at = (d: number) => new Date(2026, 11, d, 12).getTime();
const mem = (id: string, content: string, extra: Partial<MemoryNode> = {}): MemoryNode => ({
    id, charId: 'c1', content, room: 'living_room', tags: ['見面', '線下故事'], importance: 6, mood: 'neutral',
    embedded: false, createdAt: at(19), lastAccessedAt: at(19), accessCount: 0, ...extra,
});

describe('總結的查重標準（提示詞）', () => {
    const old = mem('o0', '〔見面〈12月3日開始的故事〉的劇情摘要〕' + '兩人在海邊散步，聊到小時候。'.repeat(40) + '舊的那段到這裡結束。');
    const cand: NearDupCandidate = { node: mem('n0', '〔見面〈12月3日開始的故事〉的劇情摘要〕他在燈塔下第一次說了喜歡。'), matches: [{ node: old, similarity: 0.93 }] };

    it('summary：換成總結的標準（整段講過才算 dup、故事名一樣不等於同一段、里程碑要存），舊記憶多給到 1500 字', () => {
        const prompt = buildNearDupPrompt([cand], '凱恩', at(19), [], { importance: [4, 8] }, { summary: {} });
        expect(prompt).toContain('這幾段是整理好的總結');
        expect(prompt).toContain('只有舊記憶「整段」都已經講過這段經過才算 "dup"');
        expect(prompt).toContain('〈〉裡的故事名一樣不代表是同一段');
        expect(prompt).toContain('里程碑、轉折、第一次發生的事');
        expect(prompt).not.toContain('例如每天都會發生的日常');
        expect(old.content.length).toBeGreaterThan(400);
        expect(prompt).toContain('舊的那段到這裡結束。');
    });

    it('force：不判 dup，只問是不是同一件事', () => {
        const prompt = buildNearDupPrompt([cand], '凱恩', at(19), [], { importance: [4, 8] }, { summary: { force: true } });
        expect(prompt).toContain('說一定要存');
        expect(prompt).toContain('不要寫 "dup"');
        expect(prompt).not.toContain('只有舊記憶「整段」');
    });

    it('沒給 summary：一般記憶的標準照舊，舊記憶照舊截 400', () => {
        const prompt = buildNearDupPrompt([cand], '凱恩', at(19));
        expect(prompt).toContain('例如每天都會發生的日常');
        expect(prompt).not.toContain('這幾段是整理好的總結');
        expect(prompt).not.toContain('舊的那段到這裡結束。');
    });

    it('timeOf：日期照故事的時鐘（現實 12/19 演的，故事裡是 12/5、12/3）；沒給照現實', () => {
        // 現實往回推 14 天＝故事裡的日子；故事的現在是 12/6
        const time: MemoryNodeTime = { at: () => ms => ms - 14 * 86400_000, now: () => at(6) };
        const story = buildNearDupPrompt([{ ...cand, matches: [{ node: { ...old, createdAt: at(17) }, similarity: 0.93 }] }], '凱恩', at(19), [], undefined, { timeOf: () => time });
        expect(story).toContain('N0（新）[2026年12月5日（約1天前的事）]');
        expect(story).toContain('N0-O0（舊）[2026年12月3日（約3天前的事）]');
        expect(story).not.toContain('12月19日');
        const real = buildNearDupPrompt([cand], '凱恩', at(19));
        expect(real).toContain('N0（新）[2026年12月19日（今天）]');
        // 給了 timeOf 但這條的主人沒有時鐘：照現實
        expect(buildNearDupPrompt([cand], '凱恩', at(19), [], undefined, { timeOf: () => undefined })).toBe(real);
    });
});

describe('總結的查重（讀回覆）', () => {
    const cands: NearDupCandidate[] = [{ node: mem('n0', 'a'), matches: [{ node: mem('o0', 'old'), similarity: 0.95 }] }];

    it('force：模型還是寫了 dup，也當同一件事收下（跟那條歸在一起、分類照收）', () => {
        const reply = [{ n: 'N0', verdict: 'dup', target: 'N0-O0', room: 'bedroom', importance: 7, mood: 'tender', tags: ['燈塔'] }];
        const forced = parseNearDupReply(reply, cands, [], { importance: [4, 8] }, { force: true }).get('n0');
        expect(forced).toMatchObject({ verdict: 'same_event', targetId: 'o0' });
        expect(forced?.meta?.room).toBe('bedroom');
        expect(parseNearDupReply(reply, cands, [], { importance: [4, 8] }, {}).get('n0')).toEqual({ verdict: 'dup', targetId: 'o0' });
    });
});

describe('一模一樣的比法', () => {
    it('不看開頭的〔來源〕和空白', () => {
        expect(identityText('〔見面〈12月3日開始的故事〉的劇情摘要〕 他說了 喜歡。\n'))
            .toBe(identityText('〔見面〈雨夜書店〉的劇情摘要〕他說了喜歡。'));
        expect(identityText('他說了喜歡。')).not.toBe(identityText('他說了不喜歡。'));
    });
});

describe('importDateStorySummary 的查重（走真庫）', () => {
    const emb = { baseUrl: 'https://e.test/v1', apiKey: 'k', model: 'emb', dimensions: 8 };
    const llm = { baseUrl: 'https://l.test/v1', apiKey: 'k', model: 'l' };
    // 每段總結都拿到同一個向量：相似度 1.0，以前一定被 0.90 的硬閘跳過
    const vector = Array.from({ length: 8 }, (_, i) => (i + 1) / 10);
    const json = (body: unknown) => new Response(JSON.stringify(body), { status: 200, headers: { 'Content-Type': 'application/json' } });
    const run = async (charId: string, verdicts: unknown[][], steps: (api: { importDateStorySummary: typeof import('./pipeline').importDateStorySummary; prompts: string[] }) => Promise<void>) => {
        const { importDateStorySummary } = await import('./pipeline');
        const prompts: string[] = [];
        const realFetch = globalThis.fetch;
        let k = 0;
        globalThis.fetch = vi.fn(async (url: any, init?: any) => {
            if (String(url).includes('/embeddings')) return json({ data: [{ index: 0, embedding: vector }] });
            prompts.push(JSON.parse(String(init?.body)).messages[0].content);
            return json({ choices: [{ message: { content: JSON.stringify(verdicts[k++] || []) } }] });
        }) as any;
        try { await steps({ importDateStorySummary, prompts }); } finally { globalThis.fetch = realFetch; }
        void charId;
    };
    const first = '〔見面〈12月3日開始的故事〉的劇情摘要〕12月3日，兩人在海邊散步，聊到小時候。';
    const milestone = '〔見面〈12月3日開始的故事〉的劇情摘要〕12月5日晚上，他在燈塔下第一次說了喜歡，她答應了。';

    it('很像（相似度 > 0.90）的不再直接跳過：交給模型照總結的標準看，模型說是新的就存', async () => {
        await run('dedup1', [[{ n: 'N0', verdict: 'new' }], [{ n: 'N0', verdict: 'new', importance: 8 }]], async ({ importDateStorySummary, prompts }) => {
            const a = await importDateStorySummary({ charId: 'dedup1', content: first, happenedAt: at(19) }, emb, llm);
            expect(a.stored).toBe(1);
            const b = await importDateStorySummary({ charId: 'dedup1', content: milestone, happenedAt: at(19) }, emb, llm);
            expect(b.stored).toBe(1);
            expect(b.dupOf).toBeUndefined();
            expect(prompts).toHaveLength(2);
            expect(prompts[1]).toContain('N0-O0（舊）');
            expect(prompts[1]).toContain('這幾段是整理好的總結');
        });
        const { MemoryNodeDB } = await import('./db');
        expect((await MemoryNodeDB.getByCharId('dedup1')).map(n => n.content).sort()).toHaveLength(2);
    });

    it('一模一樣的再送一次：不問模型、不存，回跟哪條一樣', async () => {
        await run('dedup2', [[{ n: 'N0', verdict: 'new' }]], async ({ importDateStorySummary, prompts }) => {
            const a = await importDateStorySummary({ charId: 'dedup2', content: first, happenedAt: at(19) }, emb, llm);
            const again = await importDateStorySummary({ charId: 'dedup2', content: first.replace('〈12月3日開始的故事〉', '〈海邊〉'), happenedAt: at(19) }, emb, llm);
            expect(again).toMatchObject({ stored: 0, skipped: 1, dupOf: { memoryId: a.nodeId, why: 'identical' } });
            expect(prompts).toHaveLength(1);
            // 用戶說還是要存也一樣：一模一樣的不存兩份
            const forced = await importDateStorySummary({ charId: 'dedup2', content: first, happenedAt: at(19), force: true }, emb, llm);
            expect(forced.stored).toBe(0);
        });
    });

    it('模型判斷已經記過：不存，回是哪條（judged）；用戶說還是要存：存進去、跟那條歸進同一個事件盒', async () => {
        await run('dedup3', [
            [{ n: 'N0', verdict: 'new' }],
            [{ n: 'N0', verdict: 'dup', target: 'N0-O0' }],
            [{ n: 'N0', verdict: 'dup', target: 'N0-O0', importance: 8, room: 'bedroom' }],
        ], async ({ importDateStorySummary, prompts }) => {
            const a = await importDateStorySummary({ charId: 'dedup3', content: first, happenedAt: at(19) }, emb, llm);
            const judged = await importDateStorySummary({ charId: 'dedup3', content: milestone, happenedAt: at(19) }, emb, llm);
            expect(judged).toMatchObject({ stored: 0, dupOf: { memoryId: a.nodeId, why: 'judged' } });
            const forced = await importDateStorySummary({ charId: 'dedup3', content: milestone, happenedAt: at(19), force: true }, emb, llm);
            expect(forced.stored).toBe(1);
            expect(prompts[2]).toContain('不要寫 "dup"');
            const { MemoryNodeDB } = await import('./db');
            const saved = await MemoryNodeDB.getById(forced.nodeId!);
            expect(saved).toMatchObject({ room: 'bedroom', importance: 8 });
            expect(saved?.eventBoxId).toBeTruthy();
            expect((await MemoryNodeDB.getById(a.nodeId!))?.eventBoxId).toBe(saved?.eventBoxId);
        });
    });
});
