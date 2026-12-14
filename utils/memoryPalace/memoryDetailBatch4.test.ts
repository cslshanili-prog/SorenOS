/**
 * plans/memory-palace-detail.md 第 5 節（第 4 批）：照新寫法重整一段、整理記憶的人稱改成角色自己的「我」。
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { EventBox, MemoryNode } from './types';
import {
    archivableRedoIds, dayKeysBetween, estimateRedoCalls, findRedoCandidates, isRedoEligible, redoLineSpans,
    type RedoLineSpan,
} from './redo';
import { buildTidyDupPrompt, buildTidyTextPrompt, type TidyPeople } from './memoryTidy';
import { EventBoxDB, MemoryNodeDB, MemoryTidyRunDB, MemoryVectorDB } from './db';
import { claimTidyJob, finishTidyJob, tidyJobState, undoTidyRun, undoableRunId } from './tidyRun';
import { vectorizeAndStore } from './vectorStore';
import { processMessageRange } from './pipeline';
import { runRedo, type RedoPlan } from './redoRun';

vi.mock('./pipeline', async importOriginal => ({ ...(await importOriginal<typeof import('./pipeline')>()), processMessageRange: vi.fn() }));
const processRange = vi.mocked(processMessageRange);

const at = (d: number, h: number, m = 0) => new Date(2026, 11, d, h, m, 7, 123).getTime();
const noon = (d: number) => new Date(2026, 11, d, 12, 0, 0, 0).getTime();
let seq = 0;
const CHAR = () => `redo-char-${seq}`;
const mem = (id: string, extra: Partial<MemoryNode> = {}): MemoryNode => ({
    id, charId: CHAR(), content: `記憶 ${id}`, room: 'living_room', tags: [], importance: 5, mood: 'neutral',
    embedded: true, createdAt: at(3, 15), lastAccessedAt: 0, accessCount: 0, ...extra,
});
const span = (extra: Partial<RedoLineSpan> = {}): RedoLineSpan => ({ lineKey: '', start: at(3, 14), end: at(3, 18), firstId: 100, lastId: 200, ...extra });

beforeEach(() => { seq++; processRange.mockReset(); });
afterEach(() => { vi.unstubAllGlobals(); });

describe('找出這段原本寫的舊記憶', () => {
    it('照線分範圍；群聊訊息不算', () => {
        const spans = redoLineSpans([
            { id: 100, timestamp: at(3, 14) },
            { id: 120, timestamp: at(3, 16), personaKey: 'pB' },
            { id: 150, timestamp: at(3, 17), groupId: 'g1' },
            { id: 200, timestamp: at(3, 18) },
        ] as any);
        expect(spans).toHaveLength(2);
        const main = spans.find(s => s.lineKey === '')!;
        expect([main.firstId, main.lastId, main.start, main.end]).toEqual([100, 200, at(3, 14), at(3, 18)]);
        expect(spans.find(s => s.lineKey === 'pB')!.firstId).toBe(120);
        expect(dayKeysBetween(at(3, 23), at(5, 1))).toEqual(['2026-12-03', '2026-12-04', '2026-12-05']);
    });

    it('只挑一般的提取記憶', () => {
        expect(isRedoEligible(mem('a'))).toBe(true);
        expect(isRedoEligible(mem('a', { archived: true }))).toBe(false);
        expect(isRedoEligible(mem('a', { isBoxSummary: true }))).toBe(false);
        expect(isRedoEligible(mem('a', { origin: 'digestion' }))).toBe(false);
        expect(isRedoEligible(mem('a', { groupId: 'g1' }))).toBe(false);
        expect(isRedoEligible(mem('a', { source: { kind: 'pair' } }))).toBe(false);
        expect(isRedoEligible(mem('a', { source: { kind: 'import' } }))).toBe(false);
        expect(isRedoEligible(mem('a', { source: { kind: 'date', overview: true } }))).toBe(false);
        expect(isRedoEligible(mem('a', { source: { kind: 'date' } }))).toBe(true);
    });

    it('記了原文範圍照它；說話那則在段裡、日期落在段裡也算準；中午 12:00 補的日期只算同一天', () => {
        const nodes = [
            mem('src-in', { source: { kind: 'chat', firstMsgId: 180, lastMsgId: 260 }, createdAt: at(9, 9) }),
            mem('src-out', { source: { kind: 'chat', firstMsgId: 300, lastMsgId: 320 }, createdAt: at(3, 15) }),
            mem('anchor', { relativeTimeAnchor: { dateKey: '2026-12-03', source: 'message', messageId: 150 }, createdAt: at(8, 9) }),
            mem('inside', { createdAt: at(3, 16) }),
            mem('noon-guess', { createdAt: noon(3) }),
            mem('other-day', { createdAt: at(4, 15) }),
            mem('other-line', { personaKey: 'pB', createdAt: at(3, 16) }),
        ];
        const cands = findRedoCandidates(nodes, [span()], 100, 200);
        const byId = Object.fromEntries(cands.map(c => [c.id, c]));
        expect(Object.keys(byId).sort()).toEqual(['anchor', 'inside', 'noon-guess', 'src-in']);
        expect(byId['src-in'].match).toBe('sure');
        expect(byId['anchor'].match).toBe('sure');
        expect(byId['inside'].match).toBe('sure');
        expect(byId['noon-guess'].match).toBe('day');
        // 那天沒有選到一半：同一天的也預設勾
        expect(byId['noon-guess'].checked).toBe(true);
    });

    it('那天只選了一部分：同一天的列成對不準、預設不勾', () => {
        const nodes = [mem('noon-guess', { createdAt: noon(3) }), mem('inside', { createdAt: at(3, 16) })];
        const cands = findRedoCandidates(nodes, [span({ startDayPartial: true })], 100, 200);
        const guess = cands.find(c => c.id === 'noon-guess')!;
        expect(guess).toMatchObject({ match: 'day', partial: true, checked: false });
        expect(cands.find(c => c.id === 'inside')!.checked).toBe(true);
    });

    it('有一段沒寫到：那段原本的舊記憶不封存', () => {
        const nodes = [
            mem('early', { source: { kind: 'chat', firstMsgId: 100, lastMsgId: 140 } }),
            mem('late', { source: { kind: 'chat', firstMsgId: 160, lastMsgId: 190 } }),
            mem('day3', { createdAt: noon(3) }),
            mem('day4', { createdAt: noon(4) }),
        ];
        const cands = findRedoCandidates(nodes, [span({ end: at(4, 18) })], 100, 200);
        const ids = nodes.map(n => n.id);
        expect(archivableRedoIds(nodes, ids, cands)).toEqual(ids);
        expect(archivableRedoIds(nodes, ids, cands, { id: 150, timestamp: at(4, 10) })).toEqual(['early', 'day3']);
    });

    it('估計次數：一窗一次提取，有寫的線各一次存前檢查', () => {
        expect(estimateRedoCalls([2, 1, 0])).toEqual({ extract: 3, check: 2 });
        expect(estimateRedoCalls([])).toEqual({ extract: 0, check: 0 });
    });
});

describe('提取時不跟要封存的舊記憶查重', () => {
    it('excludeIds 裡的向量不拿來比', async () => {
        vi.stubGlobal('fetch', vi.fn(async (_url: string, init: any) => {
            const body = JSON.parse(init.body);
            const inputs: string[] = Array.isArray(body.input) ? body.input : [body.input];
            return { ok: true, status: 200, json: async () => ({ data: inputs.map((_t, index) => ({ index, embedding: [1, 0, 0] })) }) };
        }));
        const embedding = { baseUrl: 'https://embedding.test/v1', apiKey: 'k', model: 'e', dimensions: 3 };
        const old = mem('old');
        await MemoryNodeDB.save(old);
        await MemoryVectorDB.save({ id: 'old', memoryId: 'old', charId: CHAR(), vector: new Float32Array([1, 0, 0]), dimensions: 3, model: 'e' } as any);
        const blocked = await vectorizeAndStore([mem('new1')], embedding);
        expect(blocked.stored).toBe(0);
        const passed = await vectorizeAndStore([mem('new2')], embedding, undefined, { excludeIds: new Set(['old']) });
        expect(passed.stored).toBe(1);
    });
});

describe('重整一段：封存、紀錄、撤回', () => {
    const embedding = { baseUrl: 'https://embedding.test/v1', apiKey: 'k', model: 'e', dimensions: 3 };
    const light = { baseUrl: 'https://light.test/v1', apiKey: 'k', model: 'm' };

    async function setup() {
        const box: EventBox = {
            id: `eb-${seq}`, charId: CHAR(), name: '那天', tags: [], summaryNodeId: null,
            liveMemoryIds: ['o1', 'o2', 'keep'], archivedMemoryIds: [], compressionCount: 0,
            createdAt: 1, updatedAt: 1, lastCompressedAt: null,
        };
        await EventBoxDB.save(box);
        const o1 = mem('o1', { eventBoxId: box.id, createdAt: at(3, 15) });
        const o2 = mem('o2', { eventBoxId: box.id, createdAt: at(3, 16) });
        const keep = mem('keep', { eventBoxId: box.id, createdAt: at(3, 17) });
        for (const n of [o1, o2, keep]) await MemoryNodeDB.save(n);
        const plan: RedoPlan = {
            charId: CHAR(), lo: 100, hi: 200, messageCount: 10, spans: [span()],
            candidates: findRedoCandidates([o1, o2, keep], [span()], 100, 200),
            nodes: { o1, o2, keep }, calls: { extract: 1, check: 1 },
        };
        return { box, plan };
    }

    it('新寫的存好才封存勾的；新的進了同一盒，撤回時盒照原樣、新的封存', async () => {
        const { box, plan } = await setup();
        processRange.mockImplementation(async (_c, _n, _e, _l, _lo, _hi, _u, _p, options) => {
            expect(options?.excludeMemoryIds?.sort()).toEqual(['o1', 'o2']);
            const fresh = mem('n1', { eventBoxId: box.id, content: '新寫的' });
            await MemoryNodeDB.save(fresh);
            const b = (await EventBoxDB.getById(box.id))!;
            await EventBoxDB.save({ ...b, liveMemoryIds: [...b.liveMemoryIds, 'n1'] });
            return { stored: 1, skipped: 0, processedMessages: 10, memories: [], batches: [], storedIds: ['n1'] };
        });
        const r = await runRedo({ charId: CHAR(), charName: '煦', userName: 'Liora', plan, checkedIds: ['o1', 'o2'], embedding, llm: light });
        expect(r.storedIds).toEqual(['n1']);
        expect(r.archivedIds.sort()).toEqual(['o1', 'o2']);
        expect(r.runId).toBeTruthy();
        const o1 = (await MemoryNodeDB.getById('o1'))!;
        expect(o1).toMatchObject({ archived: true, redoneIn: r.runId, eventBoxId: null });
        expect((await EventBoxDB.getById(box.id))!.liveMemoryIds.sort()).toEqual(['keep', 'n1']);
        expect(tidyJobState(CHAR())).toMatchObject({ running: false, phase: 'redo' });

        const runs = await MemoryTidyRunDB.getByCharId(CHAR());
        expect(runs[0]).toMatchObject({ counts: { redo: 1 } });
        expect(runs[0].items[0].kind).toBe('redo');
        expect(undoableRunId(runs)).toBe(r.runId);

        await undoTidyRun(r.runId!, { embedding });
        const back = (await MemoryNodeDB.getById('o1'))!;
        expect(back.archived).toBeUndefined();
        expect(back.redoneIn).toBeUndefined();
        expect(back.eventBoxId).toBe(box.id);
        expect((await MemoryNodeDB.getById('n1'))!).toMatchObject({ archived: true, eventBoxId: null });
        expect((await EventBoxDB.getById(box.id))!.liveMemoryIds.sort()).toEqual(['keep', 'o1', 'o2']);
    });

    it('一條都沒新寫進去：舊的全部不動、不記紀錄', async () => {
        const { plan } = await setup();
        processRange.mockResolvedValue({ stored: 0, skipped: 2, processedMessages: 10, memories: [], batches: [], error: 'no_memories', storedIds: [] });
        const r = await runRedo({ charId: CHAR(), charName: '煦', userName: 'Liora', plan, checkedIds: ['o1'], embedding, llm: light });
        expect(r.archivedIds).toEqual([]);
        expect(r.keptIds).toEqual(['o1']);
        expect((await MemoryNodeDB.getById('o1'))!.archived).toBeUndefined();
        expect(await MemoryTidyRunDB.getByCharId(CHAR())).toEqual([]);
    });

    it('整理記憶在跑的時候不能開始；鎖住時說明白', async () => {
        const { plan } = await setup();
        const state = claimTidyJob(CHAR(), 'text', 3);
        await expect(runRedo({ charId: CHAR(), charName: '煦', userName: 'Liora', plan, checkedIds: [], embedding, llm: light })).rejects.toThrow('還在整理中');
        finishTidyJob(state);
        processRange.mockResolvedValue({ stored: 0, skipped: 0, processedMessages: 0, memories: [], batches: [], error: 'lock' });
        const r = await runRedo({ charId: CHAR(), charName: '煦', userName: 'Liora', plan, checkedIds: ['o1'], embedding, llm: light });
        expect(r.error).toContain('正在整理別的記憶');
        expect((await MemoryNodeDB.getById('o1'))!.archived).toBeUndefined();
    });
});

describe('整理記憶的人稱：一律是角色自己的「我」', () => {
    const people: TidyPeople = { charName: '煦', userNameFor: () => 'Liora', userNames: ['Liora'] };

    it('規則是第一人稱，群聊記憶改成自己的視角，總覽和匯入的不動', () => {
        const prompt = buildTidyTextPrompt([
            mem('a', { content: '煦和Liora去看海' }),
            mem('g', { content: '大家在群裡聊旅行', groupId: 'g1' }),
            mem('o', { content: '那場約會的總覽', source: { kind: 'date', overview: true } }),
            mem('i', { content: '匯入的', source: { kind: 'import' } }),
        ], people, { time: false, person: true });
        expect(prompt).toContain('一律用煦的第一人稱寫：「我」就是煦');
        expect(prompt).not.toContain('一般記憶要用第三人稱');
        expect(prompt).toContain('T1（群聊記憶');
        expect(prompt).toContain('改成煦自己在群裡的視角');
        expect(prompt).toContain('T2（見面總覽（人稱照原樣不改）');
        expect(prompt).toContain('T3（匯入的記憶（人稱照原樣不改）');
    });

    it('合併的提示詞也照第一人稱寫', () => {
        const prompt = buildTidyDupPrompt([[mem('a'), mem('b')]], { charName: '煦' }, new Map());
        expect(prompt).toContain('用煦的第一人稱「我」寫');
        expect(prompt).not.toContain('第三人稱、寫名字');
    });
});
