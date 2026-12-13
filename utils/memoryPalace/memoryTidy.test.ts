import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { EventBox, MemoryNode } from './types';
import {
    autoTimeRewrites, boxSpanFixes, buildMergedNode, buildTidyDupPrompt, buildTidyTextPrompt, groupDuplicates,
    hasAnyRelativeTime, pairKey, parseTidyDupReply, parseTidyTextReply, settleProposals, tidyTextCandidates,
    type TidyPeople, type TidyProposal,
} from './memoryTidy';
import {
    allPairs, applyTidyProposals, dropProposals, loadDismissedPairs, loadTidySession, saveTidySession,
    startTidyScan, tidyJobState, undoTidyRun, undoableRunId,
} from './tidyRun';
import { EventBoxDB, MemoryNodeDB, MemoryTidyRunDB, MemoryVectorDB } from './db';
import { safeFetchJson } from '../safeApi';

vi.mock('../safeApi', async importOriginal => ({ ...(await importOriginal<typeof import('../safeApi')>()), safeFetchJson: vi.fn() }));
const fetchJson = vi.mocked(safeFetchJson);

const noon = (y: number, m: number, d: number) => new Date(y, m - 1, d, 12).getTime();
let seq = 0;
const CHAR = () => `tidy-char-${seq}`;
const mem = (id: string, content: string, extra: Partial<MemoryNode> = {}): MemoryNode => ({
    id, charId: CHAR(), content, room: 'living_room', tags: [], importance: 5, mood: 'neutral',
    embedded: true, createdAt: noon(2026, 12, 3), lastAccessedAt: 0, accessCount: 0, ...extra,
});
const people: TidyPeople = { charName: '煦', userNameFor: () => 'Liora', userNames: ['Liora'] };
const light = { baseUrl: 'https://light.test/v1', apiKey: 'k', model: 'm' };
const embedding = { baseUrl: 'https://embedding.test/v1', apiKey: 'k', model: 'e', dimensions: 3 };
const reply = (value: unknown) => ({ choices: [{ message: { content: JSON.stringify(value) } }] });

beforeEach(() => {
    seq++;
    fetchJson.mockReset();
    // Embedding：照內文長度給一個不同的方向，存得進去就好
    vi.stubGlobal('fetch', vi.fn(async (_url: string, init: any) => {
        const body = JSON.parse(init.body);
        const inputs: string[] = Array.isArray(body.input) ? body.input : [body.input];
        return { ok: true, status: 200, json: async () => ({ data: inputs.map((t, index) => ({ index, embedding: [1, t.length % 7, 0.5] })) }) };
    }));
});
afterEach(() => { vi.unstubAllGlobals(); });

describe('時間與人稱：挑哪些、怎麼問、怎麼讀', () => {
    it('只勾時間時只看有相對說法的；封存的不看', () => {
        const nodes = [
            mem('a', 'Liora昨天加班'),
            mem('b', 'Liora最近很累'),
            mem('c', 'Liora12月1日加班'),
            mem('d', '昨天下雨', { archived: true }),
        ];
        expect(tidyTextCandidates(nodes, { time: true, person: false }).map(n => n.id)).toEqual(['a', 'b']);
        expect(tidyTextCandidates(nodes, { time: true, person: true }).map(n => n.id)).toEqual(['a', 'b', 'c']);
        expect(hasAnyRelativeTime('最近')).toBe(true);
    });

    it('提示詞標出參照日與有相對時間的那條，沒勾人稱就不提人稱', () => {
        const node = mem('a', 'Liora昨天加班', { relativeTimeAnchor: { dateKey: '2026-12-02', source: 'message' } });
        const prompt = buildTidyTextPrompt([node, mem('b', '我陪她吃飯')], people, { time: true, person: false }, noon(2026, 12, 13));
        expect(prompt).toContain('說這件事的那天 2026年12月2日');
        expect(prompt).toContain('［有相對時間］');
        expect(prompt).not.toContain('【人稱】');
        expect(buildTidyTextPrompt([node], people, { time: false, person: true })).toContain('【人稱】');
    });

    it('讀回覆：只收勾了的種類、改壞的不收、殘留的相對時間照日期補', () => {
        const nodes = [
            mem('a', 'Liora昨天加班到很晚', { relativeTimeAnchor: { dateKey: '2026-12-02', source: 'message' } }),
            mem('b', '我陪她去吃了宵夜'),
            mem('c', '兩個人聊了很久很久很久很久'),
        ];
        const out = parseTidyTextReply([
            { id: 'T0', fix: ['time'], content: 'Liora昨天加班到很晚，很累', note: '補日期' },
            { id: 'T1', fix: ['person'], content: '煦陪Liora去吃了宵夜' },
            { id: 'T2', fix: ['time'], content: '短' },
        ], nodes, { time: true, person: false });
        expect(out).toHaveLength(1);
        expect(out[0]).toMatchObject({ nodeId: 'a', after: 'Liora2026年12月1日加班到很晚，很累', fixes: ['time'] });
    });

    it('AI 漏掉的「昨天」照日期換一次，標成自動', () => {
        const out = autoTimeRewrites([mem('a', '昨天看電影'), mem('b', '前天吃火鍋')], new Set(['b']));
        expect(out).toEqual([expect.objectContaining({ nodeId: 'a', after: '約2026年12月2日看電影', auto: true })]);
    });
});

describe('重複：分群', () => {
    const vec = (...v: number[]) => new Float32Array(v);

    it('很像又日期相近的分成一群；隔太久只有很像（> 0.9）才算；不同線不比', async () => {
        const nodes = [
            mem('a', '一起去看海', { createdAt: noon(2026, 12, 1) }),
            mem('b', '兩人去海邊', { createdAt: noon(2026, 12, 3) }),
            mem('c', '又去看海', { createdAt: noon(2026, 6, 1) }),
            mem('d', '跟另一張卡去看海', { createdAt: noon(2026, 12, 2), personaKey: 'p2' }),
            mem('e', '完全不相干的事', { createdAt: noon(2026, 12, 2) }),
        ];
        const vectors = new Map([
            ['a', vec(1, 0, 0)],
            ['b', vec(0.85, 0.5, 0)],   // 跟 a ≈ 0.86
            ['c', vec(0.85, 0.5, 0)],   // 跟 a ≈ 0.86，但隔半年
            ['d', vec(1, 0, 0)],
            ['e', vec(0, 0, 1)],
        ]);
        const groups = await groupDuplicates(nodes, vectors);
        // b 和 c 向量一樣（1.0）→ 不看日期也連；a 跟 b 近、跟 c 遠
        expect(groups.map(g => g.ids.sort())).toEqual([['a', 'b', 'c'].sort()]);
    });

    it('說過不是重複的兩條不再連；一群最多 6 條', async () => {
        const nodes = Array.from({ length: 8 }, (_, i) => mem(`n${i}`, `事情${i}`, { createdAt: noon(2026, 12, 1) }));
        const vectors = new Map(nodes.map(n => [n.id, vec(1, 0, 0)]));
        const groups = await groupDuplicates(nodes, vectors);
        expect(groups.every(g => g.ids.length <= 6)).toBe(true);
        const two = await groupDuplicates(nodes.slice(0, 2), vectors, { dismissed: new Set([pairKey('n0', 'n1')]) });
        expect(two).toEqual([]);
    });
});

describe('重複：交給 AI', () => {
    const g0 = [mem('a', '12月1日一起去看海', { createdAt: noon(2026, 12, 1), importance: 6 }), mem('b', '兩人去海邊散步', { createdAt: noon(2026, 12, 2), importance: 8, room: 'bedroom' }), mem('c', '12月5日又去看了海', { createdAt: noon(2026, 12, 5) })];
    const g1 = [mem('x', '約好要去聽演唱會', { eventBoxId: 'box1' }), mem('y', '去聽了演唱會', { eventBoxId: 'box1' })];

    it('提示詞帶日期、事件盒名', () => {
        const prompt = buildTidyDupPrompt([g0, g1], { charName: '煦' }, new Map([['box1', '演唱會']]), noon(2026, 12, 13));
        expect(prompt).toContain('G0-M1');
        expect(prompt).toContain('在「演唱會」這件事裡');
    });

    it('merge 收部分、bind 已經同一盒就不提、沒放在一起的記成不是重複', () => {
        const result = parseTidyDupReply([
            { g: 'G0', verdict: 'merge', ids: ['G0-M0', 'G0-M1'], content: 'Liora昨天和煦去看海，在海邊散步' },
            { g: 'G1', verdict: 'bind', ids: ['G1-M0', 'G1-M1'] },
        ], [g0, g1]);
        expect(result.proposals).toHaveLength(1);
        expect(result.proposals[0]).toMatchObject({ kind: 'merge', members: [{ id: 'a' }, { id: 'b' }] });
        // 合併的內文殘留「昨天」，照最早那條的日期補
        expect((result.proposals[0] as any).after).toBe('Liora約2026年11月30日和煦去看海，在海邊散步');
        expect(result.distinctPairs.sort()).toEqual([pairKey('a', 'c'), pairKey('b', 'c'), pairKey('x', 'y')].sort());
        expect(result.judgedGroups).toEqual([0, 1]);
    });

    it('合併出來的那條：日期取最早、房間心情跟最重要那條、標籤合起來', () => {
        const merged = buildMergedNode([g0[0], { ...g0[1], tags: ['海'] }], '合併', 'new1', noon(2026, 12, 13));
        expect(merged).toMatchObject({ id: 'new1', createdAt: noon(2026, 12, 1), room: 'bedroom', importance: 8, tags: ['海'], embedded: false });
    });
});

describe('事件盒日期', () => {
    it('照成員重算，已經對的不提', () => {
        const box: EventBox = { id: 'b1', charId: CHAR(), name: '旅行', tags: [], summaryNodeId: 's', liveMemoryIds: ['m2'], archivedMemoryIds: ['m1'], compressionCount: 1, createdAt: 0, updatedAt: 0, lastCompressedAt: 0 };
        const nodes = [
            mem('s', '整合', { isBoxSummary: true, createdAt: noon(2026, 12, 13) }),
            mem('m1', '出發', { createdAt: noon(2026, 3, 20) }),
            mem('m2', '回來', { createdAt: noon(2026, 4, 5) }),
        ];
        const [fix] = boxSpanFixes([box], nodes);
        expect(fix.after).toEqual({ createdAt: noon(2026, 4, 5), spanStart: noon(2026, 3, 20), spanEnd: noon(2026, 4, 5) });
        expect(boxSpanFixes([box], [{ ...nodes[0], ...fix.after }, nodes[1], nodes[2]])).toEqual([]);
    });

    it('同一條記憶的改寫跟合併撞到時，合併優先', () => {
        const list: TidyProposal[] = [
            { kind: 'rewrite', id: 'rw~a', nodeId: 'a', createdAt: 0, before: 'x', after: 'y', fixes: ['time'] },
            { kind: 'merge', id: 'mg~a+b', members: [{ id: 'a', content: '', createdAt: 0, room: 'bedroom' }, { id: 'b', content: '', createdAt: 0, room: 'bedroom' }], after: 'z' },
        ];
        expect(settleProposals(list).map(p => p.id)).toEqual(['mg~a+b']);
    });
});

describe('掃描、收下、撤回（真的寫資料庫）', () => {
    async function seed(nodes: MemoryNode[], vectors: Record<string, number[]> = {}) {
        await MemoryNodeDB.saveMany(nodes);
        for (const [id, v] of Object.entries(vectors)) {
            await MemoryVectorDB.save({ memoryId: id, charId: CHAR(), vector: new Float32Array(v), dimensions: 3, model: 'e' });
        }
    }

    it('掃描：問兩種、存成提議；不是重複的記下來；接著跑不重問', async () => {
        await seed([
            mem('t1', 'Liora昨天加班', { relativeTimeAnchor: { dateKey: '2026-12-02', source: 'message' } }),
            mem('d1', '一起去看海', { createdAt: noon(2026, 12, 1) }),
            mem('d2', '兩人去海邊', { createdAt: noon(2026, 12, 2) }),
        ], { t1: [0, 0, 1], d1: [1, 0, 0], d2: [1, 0.05, 0] });
        fetchJson
            .mockResolvedValueOnce(reply([{ id: 'T0', fix: ['time'], content: 'Liora12月1日加班' }]))
            .mockResolvedValueOnce(reply([{ g: 'G0', verdict: 'distinct', ids: ['G0-M0', 'G0-M1'] }]));
        await startTidyScan({ charId: CHAR(), charName: '煦', people, light, checks: { time: true, person: false, dup: true, span: true } });
        expect(tidyJobState(CHAR())).toMatchObject({ running: false });
        expect(tidyJobState(CHAR())?.error).toBeUndefined();
        const session = await loadTidySession(CHAR());
        expect(session?.finished).toBe(true);
        expect(session?.proposals.map(p => p.id)).toEqual(['rw~t1']);
        expect(await loadDismissedPairs(CHAR())).toContain(pairKey('d1', 'd2'));

        // 再掃一次（新的一輪）：不是重複的不再問
        fetchJson.mockResolvedValueOnce(reply([]));
        await startTidyScan({ charId: CHAR(), charName: '煦', people, light, checks: { time: true, person: false, dup: true, span: true }, fresh: true });
        expect(fetchJson).toHaveBeenCalledTimes(3);
    });

    it('請求失敗：留著進度、記錯誤，接著跑從下一批開始', async () => {
        await seed(Array.from({ length: 25 }, (_, i) => mem(`n${i}`, `第${i}天昨天的事`)));
        fetchJson.mockResolvedValueOnce(reply([])).mockRejectedValueOnce(new Error('逾時'));
        await startTidyScan({ charId: CHAR(), charName: '煦', people, light, checks: { time: true, person: false, dup: false, span: false } });
        expect(tidyJobState(CHAR())?.error).toBe('逾時');
        const half = await loadTidySession(CHAR());
        expect(half?.textDone).toHaveLength(20);
        expect(half?.finished).toBe(false);
        // AI 沒改到的那 20 條照日期機械換算
        expect(half?.proposals.filter(p => p.kind === 'rewrite' && p.auto)).toHaveLength(20);
        fetchJson.mockResolvedValueOnce(reply([]));
        await startTidyScan({ charId: CHAR(), charName: '煦', people, light, checks: { time: true, person: false, dup: false, span: false } });
        expect((await loadTidySession(CHAR()))?.finished).toBe(true);
        expect(fetchJson).toHaveBeenCalledTimes(3);
    });

    it('收下改寫＋合併＋事件盒日期，再撤回：內文改回去、封存的還原、合併出來的那條封存', async () => {
        const box: EventBox = { id: `box-${seq}`, charId: CHAR(), name: '看海', tags: [], summaryNodeId: 's1', liveMemoryIds: ['m1'], archivedMemoryIds: ['old'], compressionCount: 1, createdAt: 0, updatedAt: 0, lastCompressedAt: 0 };
        await EventBoxDB.save(box);
        await seed([
            mem('r1', 'Liora昨天加班', { relativeTimeAnchor: { dateKey: '2026-12-02', source: 'message' } }),
            mem('m1', '一起去看海', { createdAt: noon(2026, 12, 1), eventBoxId: box.id }),
            mem('m2', '兩人去海邊', { createdAt: noon(2026, 12, 2) }),
            mem('s1', '看海的整合', { isBoxSummary: true, eventBoxId: box.id, createdAt: noon(2026, 12, 13) }),
            mem('old', '出發前', { archived: true, eventBoxId: box.id, createdAt: noon(2026, 11, 30) }),
        ]);
        const proposals: TidyProposal[] = [
            { kind: 'rewrite', id: 'rw~r1', nodeId: 'r1', createdAt: 0, before: 'Liora昨天加班', after: 'Liora12月1日加班', fixes: ['time'] },
            { kind: 'merge', id: 'mg~m1+m2', members: [
                { id: 'm1', content: '一起去看海', createdAt: noon(2026, 12, 1), room: 'living_room', eventBoxId: box.id },
                { id: 'm2', content: '兩人去海邊', createdAt: noon(2026, 12, 2), room: 'living_room' },
            ], after: '12月1日一起去看海，在海邊走了很久' },
            { kind: 'span', id: `sp~${box.id}`, boxId: box.id, boxName: '看海', summaryId: 's1', before: { createdAt: noon(2026, 12, 13) }, after: { createdAt: noon(2026, 12, 1), spanStart: noon(2026, 11, 30), spanEnd: noon(2026, 12, 1) } },
        ];
        await saveTidySession({ version: 1, charId: CHAR(), startedAt: 0, updatedAt: 0, checks: { time: true, person: true, dup: true, span: true }, textDone: [], groupsDone: [], finished: true, proposals });

        const result = await applyTidyProposals(CHAR(), proposals, { embedding });
        expect(result.failed).toEqual([]);
        expect(result.applied).toHaveLength(3);
        expect((await loadTidySession(CHAR()))?.proposals).toEqual([]);

        expect((await MemoryNodeDB.getById('r1'))?.content).toBe('Liora12月1日加班');
        expect((await MemoryNodeDB.getById('r1'))?.relativeTimeAnchor).toBeUndefined();
        const m1 = await MemoryNodeDB.getById('m1');
        expect(m1).toMatchObject({ archived: true, eventBoxId: null });
        const mergedId = m1!.mergedInto!;
        const merged = await MemoryNodeDB.getById(mergedId);
        expect(merged).toMatchObject({ content: '12月1日一起去看海，在海邊走了很久', embedded: true, eventBoxId: box.id, createdAt: noon(2026, 12, 1) });
        expect(await MemoryVectorDB.getByMemoryId(mergedId)).toBeTruthy();
        expect((await EventBoxDB.getById(box.id))?.liveMemoryIds).toEqual([mergedId]);
        expect((await MemoryNodeDB.getById('s1'))?.spanStart).toBe(noon(2026, 11, 30));

        const runs = await MemoryTidyRunDB.getByCharId(CHAR());
        expect(runs).toHaveLength(1);
        expect(runs[0].counts).toEqual({ rewrite: 1, merge: 1, bind: 0, span: 1 });
        expect(undoableRunId(runs)).toBe(runs[0].id);

        const undo = await undoTidyRun(runs[0].id, { embedding });
        expect(undo.failed).toEqual([]);
        expect(await MemoryNodeDB.getById('r1')).toMatchObject({ content: 'Liora昨天加班', relativeTimeAnchor: { dateKey: '2026-12-02' } });
        const m1Back = await MemoryNodeDB.getById('m1');
        expect(m1Back?.archived).toBeFalsy();
        expect(m1Back?.mergedInto).toBeUndefined();
        expect(m1Back?.eventBoxId).toBe(box.id);
        expect((await MemoryNodeDB.getById('m2'))?.archived).toBeFalsy();
        expect((await MemoryNodeDB.getById(mergedId))?.archived).toBe(true);
        expect((await EventBoxDB.getById(box.id))?.liveMemoryIds).toEqual(['m1']);
        expect((await MemoryNodeDB.getById('s1'))).toMatchObject({ createdAt: noon(2026, 12, 13) });
        expect((await MemoryNodeDB.getById('s1'))?.spanStart).toBeUndefined();
        const after = await MemoryTidyRunDB.getByCharId(CHAR());
        expect(after[0].undoneAt).toBeTruthy();
        expect(undoableRunId(after)).toBeNull();
        await expect(undoTidyRun(runs[0].id, { embedding })).rejects.toThrow('撤回過');
    });

    it('掃描之後內文改過的不收；綁成同一件事開新盒、撤回刪掉', async () => {
        await seed([mem('a', '約好去聽演唱會'), mem('b', '去聽了演唱會'), mem('c', '改過了')]);
        const view = (id: string, content: string) => ({ id, content, createdAt: noon(2026, 12, 3), room: 'living_room' as const });
        const result = await applyTidyProposals(CHAR(), [
            { kind: 'bind', id: 'bd~a+b', members: [view('a', '約好去聽演唱會'), view('b', '去聽了演唱會')] },
            { kind: 'rewrite', id: 'rw~c', nodeId: 'c', createdAt: 0, before: '原本的', after: '新的', fixes: ['person'] },
        ], { embedding });
        expect(result.applied).toEqual(['bd~a+b']);
        expect(result.failed[0]).toMatchObject({ id: 'rw~c' });
        const boxId = (await MemoryNodeDB.getById('a'))?.eventBoxId;
        expect(boxId).toBeTruthy();
        expect((await MemoryNodeDB.getById('b'))?.eventBoxId).toBe(boxId);
        const [run] = await MemoryTidyRunDB.getByCharId(CHAR());
        await undoTidyRun(run.id, { embedding });
        expect(await EventBoxDB.getById(boxId!)).toBeUndefined();
        expect((await MemoryNodeDB.getById('a'))?.eventBoxId).toBeFalsy();
    });

    it('不是重複：從清單拿掉、兩兩記下來', async () => {
        const members = [{ id: 'p', content: '', createdAt: 0, room: 'attic' as const }, { id: 'q', content: '', createdAt: 0, room: 'attic' as const }, { id: 'r', content: '', createdAt: 0, room: 'attic' as const }];
        await saveTidySession({ version: 1, charId: CHAR(), startedAt: 0, updatedAt: 0, checks: { time: true, person: true, dup: true, span: true }, textDone: [], groupsDone: [], finished: true, proposals: [{ kind: 'merge', id: 'mg~p+q+r', members, after: 'x' }] });
        await dropProposals(CHAR(), ['mg~p+q+r'], { notDuplicate: true });
        expect((await loadTidySession(CHAR()))?.proposals).toEqual([]);
        const dismissed = await loadDismissedPairs(CHAR());
        for (const pair of allPairs(['p', 'q', 'r'])) expect(dismissed.has(pair)).toBe(true);
    });
});
