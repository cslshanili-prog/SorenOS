import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { MemoryNode } from './types';
import {
    absolutizeRelativeTime, annotateRelativeTime, hasRelativeTime, memoryContentForRecall, settleRelativeTime,
} from './relativeTime';
import { formatMemorySpanWithDistance, memorySpan } from './memoryDate';
import { buildNearDupPrompt, parseNearDupReply, type NearDupCandidate } from './nearDuplicate';
import { inRanges, loadManualRanges, mergeRanges, rangeOverlap, recordManualRange, wasProcessed } from './processedRanges';
import { groupDraftCreatedAt } from './groupExtraction';
import { applySummarySpan } from './eventBoxCompression';
import { vectorizeAndStore } from './vectorStore';
import { MemoryNodeDB, MemoryVectorDB } from './db';
import { safeFetchJson } from '../safeApi';

vi.mock('../safeApi', async importOriginal => ({ ...(await importOriginal<typeof import('../safeApi')>()), safeFetchJson: vi.fn() }));
const fetchJson = vi.mocked(safeFetchJson);

const noon = (y: number, m: number, d: number) => new Date(y, m - 1, d, 12).getTime();
const mem = (id: string, content: string, extra: Partial<MemoryNode> = {}): MemoryNode => ({
    id, charId: 'cleanup-char', content, room: 'user_room', tags: [], importance: 5, mood: 'neutral',
    embedded: false, createdAt: noon(2026, 12, 3), lastAccessedAt: 0, accessCount: 0, ...extra,
});

beforeEach(() => { fetchJson.mockReset(); });
afterEach(() => { vi.unstubAllGlobals(); });

describe('相對時間換成日期', () => {
    it('照參照日換成日期，晚上的帶晚上', () => {
        expect(absolutizeRelativeTime('Liora昨天發燒了', '2026-12-03')).toBe('Liora2026年12月2日發燒了');
        expect(absolutizeRelativeTime('昨晚一起看了電影', '2026-12-03')).toBe('2026年12月2日晚上一起看了電影');
        expect(absolutizeRelativeTime('今天和明晚', '2026-12-03')).toBe('2026年12月3日和2026年12月4日晚上');
    });

    it('參照日只是記憶日期時標「約」，今天和上週不重複標', () => {
        expect(absolutizeRelativeTime('前天吵架、今天和好、上週見面', '2026-12-03', true))
            .toBe('約2026年12月1日吵架、2026年12月3日和好、2026年11月26日前後見面');
    });

    it('保留原字補日期；補過的不會再補', () => {
        const once = annotateRelativeTime('昨天休假', '2026-12-03', true);
        expect(once).toBe('昨天〔2026年12月2日左右〕休假');
        expect(hasRelativeTime(once)).toBe(false);
        expect(memoryContentForRecall(mem('a', once))).toBe(once);
    });

    it('存入前：有來源照來源換、拿掉來源；沒來源照記憶日期換、標約', () => {
        const withAnchor = settleRelativeTime(mem('a', '昨天加班', { relativeTimeAnchor: { dateKey: '2026-12-05', source: 'message', messageId: 1 } }), 'replace');
        expect(withAnchor.content).toBe('2026年12月4日加班');
        expect(withAnchor).not.toHaveProperty('relativeTimeAnchor');
        expect(settleRelativeTime(mem('b', '昨天加班'), 'replace').content).toBe('約2026年12月2日加班');
        expect(settleRelativeTime(mem('c', '昨天加班'), 'annotate').content).toBe('昨天〔2026年12月2日左右〕加班');
        const plain = mem('d', '12月1日加班');
        expect(settleRelativeTime(plain, 'replace')).toBe(plain);
    });

    it('召回：摘要不看來源，照傳進來的盒子日期補', () => {
        const summary = mem('s', '前天出發', { isBoxSummary: true, relativeTimeAnchor: { dateKey: '2026-01-01', source: 'message', messageId: 1 } });
        expect(memoryContentForRecall(summary, noon(2026, 12, 10))).toBe('前天〔2026年12月8日左右〕出發');
        expect(memoryContentForRecall({ ...summary, content: undefined as any })).toBe('');
    });
});

describe('事件盒的時間範圍', () => {
    it('同一天就是一天，跨天寫起訖、距離從最後一天算', () => {
        const now = noon(2026, 12, 13);
        expect(formatMemorySpanWithDistance(noon(2026, 12, 3), noon(2026, 12, 3), now)).toBe('2026年12月3日（約10天前的事）');
        expect(formatMemorySpanWithDistance(noon(2026, 11, 3), noon(2026, 12, 3), now)).toBe('2026年11月3日～12月3日（約10天前的事）');
        expect(formatMemorySpanWithDistance(noon(2025, 12, 30), noon(2026, 1, 2), now)).toBe('2025年12月30日～2026年1月2日（約345天前的事）');
    });

    it('摘要日期＝成員最晚那天，記起訖；沒有成員日期不動', () => {
        const summary = mem('sum', '整合', { isBoxSummary: true, createdAt: noon(2026, 12, 13) });
        applySummarySpan(summary, [mem('a', '', { createdAt: noon(2026, 11, 1) }), mem('b', '', { createdAt: noon(2026, 11, 20) })]);
        expect(summary.createdAt).toBe(noon(2026, 11, 20));
        expect([summary.spanStart, summary.spanEnd]).toEqual([noon(2026, 11, 1), noon(2026, 11, 20)]);
        const untouched = mem('sum2', '整合', { isBoxSummary: true, createdAt: 5 });
        applySummarySpan(untouched, []);
        expect(untouched.createdAt).toBe(5);
        expect(memorySpan([])).toBeNull();
    });
});

describe('群記憶日期', () => {
    it('模型給的日期在這批訊息的日子裡才採用', () => {
        const ts = [new Date(2026, 11, 1, 23).getTime(), new Date(2026, 11, 2, 1).getTime()];
        expect(groupDraftCreatedAt('2026-12-02', ts, 99)).toBe(noon(2026, 12, 2));
        expect(groupDraftCreatedAt('2026-12-09', ts, 99)).toBe(99);
        expect(groupDraftCreatedAt('昨天', ts, 99)).toBe(99);
        expect(groupDraftCreatedAt(undefined, ts, 99)).toBe(99);
    });
});

describe('很像的交給模型判斷', () => {
    const candidate = (id: string, matches: string[]): NearDupCandidate => ({
        node: mem(id, `新的 ${id}`),
        matches: matches.map(m => ({ node: mem(m, `舊的 ${m}`), similarity: 0.85 })),
    });

    it('提示詞帶新舊兩邊的日期與內文', () => {
        const prompt = buildNearDupPrompt([candidate('n1', ['o1', 'o2'])], '煦', noon(2026, 12, 13));
        expect(prompt).toContain('N0（新）[2026年12月3日');
        expect(prompt).toContain('N0-O1（舊）');
        expect(prompt).toContain('拿不準就選 "new"');
    });

    it('讀回覆：target 兩種寫法都認；沒說跟誰的不採信；讀不懂的跳過', () => {
        const cands = [candidate('n0', ['o0', 'o1']), candidate('n1', ['o2']), candidate('n2', ['o3', 'o4']), candidate('n3', ['o5'])];
        const out = parseNearDupReply([
            { n: 'N0', verdict: 'dup', target: 'N0-O1' },
            { n: 'N1', verdict: 'same_event' },
            { n: 'N2', verdict: 'dup' },
            { n: 'N3', verdict: 'maybe' },
            'junk', { n: 'N9', verdict: 'dup', target: 'O0' },
        ], cands);
        expect(out.get('n0')).toEqual({ verdict: 'dup', targetId: 'o1' });
        expect(out.get('n1')).toEqual({ verdict: 'same_event', targetId: 'o2' });
        expect(out.has('n2')).toBe(false);
        expect(out.has('n3')).toBe(false);
    });
});

describe('存入時的查重關卡', () => {
    const emb = { baseUrl: 'https://emb.invalid', apiKey: 'k', model: 'm', dimensions: 2 };
    const llm = { baseUrl: 'https://llm.invalid', apiKey: 'k', model: 'm' };
    function embeddings(values: number[][]) {
        vi.stubGlobal('fetch', vi.fn(async () => ({ ok: true, json: async () => ({ data: values.map((embedding, index) => ({ index, embedding })) }) })));
    }
    async function seedOld(charId: string, id: string, vector: number[]) {
        await MemoryNodeDB.saveVectorizedMany([{ node: { ...mem(id, `舊的 ${id}`), charId, embedded: true }, vector: { memoryId: id, charId, vector, dimensions: 2, model: 'm' } }]);
    }
    // cos([1,0],[0.85,0.527]) ≈ 0.85；cos([1,0],[0.95,0.312]) ≈ 0.95
    const near = [0.85, 0.527];
    const veryNear = [0.95, 0.312];

    it('存之前把相對時間換成日期，向量用換好的內文', async () => {
        embeddings([[0, 1]]);
        const n = mem('time-1', '昨天加班', { charId: 'time-char' });
        await vectorizeAndStore([n], emb, undefined, { normalizeTime: 'replace' });
        expect(n.content).toBe('約2026年12月2日加班');
        expect((await MemoryNodeDB.getById('time-1'))?.content).toBe('約2026年12月2日加班');
    });

    it('0.80～0.90：dup 不存、same_event 存並回傳要綁的、new 照存', async () => {
        await seedOld('nd-char', 'old-a', [1, 0, 0]);
        // 三條都跟舊的約 0.85，彼此之間 < 0.9（不會被同批硬閘吃掉）
        embeddings([[0.85, 0.527, 0], [0.85, -0.527, 0], [0.85, 0, 0.527]]);
        fetchJson.mockResolvedValue({ choices: [{ message: { content: JSON.stringify([
            { n: 'N0', verdict: 'dup', target: 'O0' },
            { n: 'N1', verdict: 'same_event', target: 'N1-O0' },
            { n: 'N2', verdict: 'new' },
        ]) } }] });
        const nodes = ['nd-1', 'nd-2', 'nd-3'].map(id => mem(id, id, { charId: 'nd-char' }));
        const result = await vectorizeAndStore(nodes, emb, undefined, { nearDup: { llm } });
        expect(result.stored).toBe(2);
        expect(result.skipped).toBe(1);
        expect(result.nearDupLinks).toEqual([{ newMemoryId: 'nd-2', existingMemoryId: 'old-a' }]);
        expect(await MemoryNodeDB.getById('nd-1')).toBeUndefined();
        expect(await MemoryVectorDB.getByMemoryId('nd-1')).toBeUndefined();
        expect(nodes[0].embedded).toBe(false);
        expect(await MemoryNodeDB.getById('nd-3')).toBeDefined();
    });

    it('判斷失敗一律照存', async () => {
        await seedOld('nd-fail', 'old-b', [1, 0]);
        embeddings([near]);
        fetchJson.mockRejectedValue(new Error('boom'));
        const result = await vectorizeAndStore([mem('nf-1', 'x', { charId: 'nd-fail' })], emb, undefined, { nearDup: { llm } });
        expect(result).toEqual({ stored: 1, skipped: 0, nearDupLinks: [], deepLinks: [], linksJudged: false });
    });

    it('沒給判斷就照舊：> 0.90 跳過、0.80～0.90 存、不問模型', async () => {
        await seedOld('nd-off', 'old-c', [1, 0]);
        embeddings([veryNear, near]);
        const result = await vectorizeAndStore([mem('off-1', 'x', { charId: 'nd-off' }), mem('off-2', 'y', { charId: 'nd-off' })], emb);
        expect(result).toEqual({ stored: 1, skipped: 1, nearDupLinks: [], deepLinks: [], linksJudged: false });
        expect(fetchJson).not.toHaveBeenCalled();
    });

    it('自動整理那條路（skipDedup）不硬跳 > 0.90，交給模型看日期分辨', async () => {
        await seedOld('nd-skip', 'old-d', [1, 0]);
        embeddings([veryNear]);
        fetchJson.mockResolvedValue({ choices: [{ message: { content: '[{"n":"N0","verdict":"new"}]' } }] });
        const result = await vectorizeAndStore([mem('sk-1', '12月3日又擔心工作', { charId: 'nd-skip' })], emb, undefined, { skipDedup: true, nearDup: { llm } });
        expect(result.stored).toBe(1);
        expect(fetchJson).toHaveBeenCalledTimes(1);
    });
});

describe('手動區間總結整理過哪些', () => {
    it('區間合併、判斷、統計', () => {
        expect(mergeRanges([[10, 20], [21, 25], [5, 3], [40, 30]])).toEqual([[3, 5], [10, 25], [30, 40]]);
        const ranges = mergeRanges([[10, 20]]);
        expect(inRanges(15, ranges)).toBe(true);
        expect(wasProcessed(5, 8, ranges)).toBe(true);
        expect(wasProcessed(9, 8, ranges)).toBe(false);
        expect(rangeOverlap([5, 9, 12, 30], 8, ranges)).toEqual({ total: 4, byAuto: 1, byManual: 1, fresh: 2 });
    });

    it('記下來、讀回來；水位線以下的段落順手清掉', async () => {
        await recordManualRange('range-char', 10, 20);
        await recordManualRange('range-char', 30, 40, 25);
        expect(await loadManualRanges('range-char')).toEqual([[30, 40]]);
        expect(await loadManualRanges('nobody')).toEqual([]);
    });
});
