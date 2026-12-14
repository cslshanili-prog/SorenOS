import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { EventBox, MemoryNode } from './types';
import { NEAR_DUP_BATCH, buildNearDupPrompt, parseNearDupReply, type NearDupCandidate } from './nearDuplicate';
import { vectorizeAndStore } from './vectorStore';
import { EventBoxDB, MemoryNodeDB } from './db';
import { buildBatchCompressionPrompt, maybeCompressEventBoxes } from './eventBoxCompression';
import { coveredRuns } from './processedRanges';
import { safeFetchJson } from '../safeApi';

// plans/memory-palace-detail.md 2.7（存前檢查併一次）、2.8（事件盒整合併一次）、2.5（只記寫到的那幾段）
vi.mock('../safeApi', async importOriginal => ({ ...(await importOriginal<typeof import('../safeApi')>()), safeFetchJson: vi.fn() }));
const fetchJson = vi.mocked(safeFetchJson);

const noon = (d: number) => new Date(2026, 11, d, 12).getTime();
const mem = (id: string, content: string, extra: Partial<MemoryNode> = {}): MemoryNode => ({
    id, charId: 'merged-char', content, room: 'living_room', tags: [], importance: 5, mood: 'neutral',
    embedded: false, createdAt: noon(3), lastAccessedAt: 0, accessCount: 0, ...extra,
});

beforeEach(() => { fetchJson.mockReset(); });
afterEach(() => { vi.unstubAllGlobals(); });

describe('存前檢查：重複＋關聯一次問', () => {
    const cand = (id: string, olds: string[]): NearDupCandidate => ({
        node: mem(id, `新 ${id}`), matches: olds.map(o => ({ node: mem(o, `舊 ${o}`), similarity: 0.85 })),
    });

    it('一次最多問 40 條', () => { expect(NEAR_DUP_BATCH).toBe(40); });

    it('給了最近的記憶就順便問關聯；沒有很像的只看關聯', () => {
        const prompt = buildNearDupPrompt([cand('n1', ['o1']), cand('n2', [])], '凜', noon(13), [mem('l1', '最近的事')]);
        expect(prompt).toContain('L0 [');
        expect(prompt).toContain('"causal"');
        expect(prompt).toContain('（沒有很像的舊記憶：verdict 寫 "new"，只看關聯）');
        expect(buildNearDupPrompt([cand('n1', ['o1'])], '凜', noon(13))).not.toContain('最近的記憶');
    });

    it('讀關聯：指向 O 或 L，類型不對的丟；dup 的不收關聯；沒有很像的一律 new', () => {
        const cands = [cand('n1', ['o1']), cand('n2', []), cand('n3', ['o3'])];
        const links = [mem('l1', 'L')];
        const out = parseNearDupReply([
            { n: 'N0', verdict: 'same_event', target: 'O0', links: [{ to: 'L0', type: 'person', strength: 0.9 }, { to: 'L0', type: 'temporal' }] },
            { n: 'N1', verdict: 'dup', target: 'O0', links: [{ to: 'L0', type: 'causal' }] },
            { n: 'N2', verdict: 'dup', target: 'O0', links: [{ to: 'L0', type: 'metaphor' }] },
        ], cands, links);
        expect(out.get('n1')).toEqual({
            verdict: 'same_event', targetId: 'o1',
            links: [{ sourceId: 'n1', targetId: 'l1', type: 'person', strength: 0.8 }],
        });
        expect(out.get('n2')).toEqual({ verdict: 'new', links: [{ sourceId: 'n2', targetId: 'l1', type: 'causal', strength: 0.5 }] });
        expect(out.get('n3')).toEqual({ verdict: 'dup', targetId: 'o3' });
    });

    it('linkAll：每條都送、一次請求，回傳關聯並標成問過了', async () => {
        const emb = { baseUrl: 'https://emb.invalid', apiKey: 'k', model: 'm', dimensions: 2 };
        vi.stubGlobal('fetch', vi.fn(async () => ({ ok: true, json: async () => ({ data: [{ index: 0, embedding: [0, 1] }] }) })));
        const recent = mem('recent-1', '上週的事', { charId: 'link-all' });
        fetchJson.mockResolvedValue({ choices: [{ message: { content: JSON.stringify([
            { n: 'N0', verdict: 'new', links: [{ to: 'L0', type: 'causal', strength: 0.6 }] },
        ]) } }] } as any);
        const result = await vectorizeAndStore([mem('la-1', '這次的事', { charId: 'link-all' })], emb, undefined, {
            nearDup: { llm: { baseUrl: 'https://llm.invalid', apiKey: 'k', model: 'm' }, linkCandidates: [recent], linkAll: true },
        });
        expect(fetchJson).toHaveBeenCalledTimes(1);
        expect(result.linksJudged).toBe(true);
        expect(result.deepLinks).toEqual([{ sourceId: 'la-1', targetId: 'recent-1', type: 'causal', strength: 0.6 }]);
    });

    it('沒有 linkAll、也沒有很像的：不為了關聯多打一次', async () => {
        const emb = { baseUrl: 'https://emb.invalid', apiKey: 'k', model: 'm', dimensions: 2 };
        vi.stubGlobal('fetch', vi.fn(async () => ({ ok: true, json: async () => ({ data: [{ index: 0, embedding: [0, 1] }] }) })));
        const result = await vectorizeAndStore([mem('nl-1', '這次的事', { charId: 'no-link-all' })], emb, undefined, {
            nearDup: { llm: { baseUrl: 'https://llm.invalid', apiKey: 'k', model: 'm' }, linkCandidates: [mem('r', 'x')] },
        });
        expect(fetchJson).not.toHaveBeenCalled();
        expect(result).toMatchObject({ stored: 1, deepLinks: [], linksJudged: false });
    });
});

describe('事件盒整合：好幾件一次', () => {
    const box = (id: string, name: string, live: string[]): EventBox => ({
        id, charId: 'box-char', name, tags: [], liveMemoryIds: live, archivedMemoryIds: [], summaryNodeId: null,
        compressionCount: 0, sealed: false, createdAt: 0, updatedAt: 0,
    } as unknown as EventBox);

    it('提示詞把每件事分開編號', () => {
        const { system, user } = buildBatchCompressionPrompt([
            { box: box('b1', '吵架', []), oldSummaryContent: null, liveNodes: [mem('x', '碎片一')] },
            { box: box('b2', '旅行', []), oldSummaryContent: '舊的摘要', liveNodes: [mem('y', '碎片二')] },
        ], '凜', 'Liora');
        expect(system).toContain('下面有 2 件事');
        expect(user).toContain('## B0「吵架」');
        expect(user).toContain('## B1「旅行」\n你之前已經回憶過這件事一次');
    });

    it('兩個盒子同時到門檻：整合只打一次請求', async () => {
        const emb = { baseUrl: 'https://emb.invalid', apiKey: 'k', model: 'm', dimensions: 2 };
        vi.stubGlobal('fetch', vi.fn(async () => ({ ok: true, json: async () => ({ data: [{ index: 0, embedding: [0, 1] }] }) })));
        for (const b of ['ba', 'bb']) {
            const ids = [1, 2, 3, 4].map(i => `${b}-${i}`);
            for (const id of ids) await MemoryNodeDB.save(mem(id, `碎片 ${id}`, { charId: 'box-char', eventBoxId: b }));
            await EventBoxDB.save(box(b, b === 'ba' ? '吵架' : '旅行', ids));
        }
        const summary = (k: string) => ({ box: k, content: `整合 ${k}`.padEnd(420, '。'), name: `盒 ${k}`, tags: ['t'], room: 'living_room', importance: 6, mood: 'neutral' });
        fetchJson.mockResolvedValue({ choices: [{ message: { content: JSON.stringify([summary('B0'), summary('B1')]) } }] } as any);
        const out = await maybeCompressEventBoxes(['ba', 'bb'], { baseUrl: 'https://llm.invalid', apiKey: 'k', model: 'm' }, emb, '凜', 'Liora');
        expect(out.compressed).toBe(2);
        expect(fetchJson.mock.calls.filter(call => (call[4] as any)?.purpose === '事件壓縮')).toHaveLength(1);
        expect((await EventBoxDB.getById('ba'))?.name).toBe('盒 B0');
        expect((await EventBoxDB.getById('bb'))?.liveMemoryIds).toEqual([]);
    });
});

describe('只記寫到的那幾段', () => {
    it('中間夾著沒寫到的就斷開；不在清單上的 id（圖片之類）不算斷', () => {
        expect(coveredRuns([1, 2, 3, 5, 6, 8], new Set([1, 2, 5, 6, 8]))).toEqual([[1, 2], [5, 8]]);
        expect(coveredRuns([1, 2, 3, 4], new Set([1, 3]))).toEqual([[1, 1], [3, 3]]);
        expect(coveredRuns([1, 2], new Set())).toEqual([]);
    });
});
