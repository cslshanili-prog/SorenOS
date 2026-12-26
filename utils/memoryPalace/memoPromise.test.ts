/**
 * 記事牆第 4 批（plans/memory-memos.md）：約定的狀態。
 * 新的約定帶 todo／due／due_date；已經記得的那條做到了、沒做成、改時間另外寫一項（{"done": "K3"}）；
 * 模型只能把還沒做到（或還沒記狀態）的改掉，你按過的不動；召回時還沒做到的優先、過了說好時間的在前面；
 * 沒有約定時送出去的字一字不差。
 */
import { afterEach, describe, expect, it } from 'vitest';
import type { Message } from '../../types';
import type { MemoryScene } from './scenes';
import {
    applyMemoStateUpdate, buildKnownMemosBlock, buildMemoRules, cleanMemoDue, formatMemoBlock, implicitStateUpdates,
    isMemoStateItem, knownMemoLine, knownPromiseTag, memoDueText, memoPromiseOverdue, memoPromiseRuleLines, memoPromiseStateOf,
    memoPromiseText, parseDueDateKey, parseMemoItems, parseMemoStateUpdates, pendingPromiseOrder, pickKnownMemos,
    selectMemosForRecall, setMemoPromiseState, undoMemoPromiseRun, type KnownMemoRef, type MemoryMemo,
} from './memos';
import { MemoDB, knownMemoRefs, saveMemoBatch, setMemoPromise, updateMemo } from './memoStore';
import { planMemoRunUndo } from './memoBackfill';
import { parsePerspectiveReply, planPerspectiveWindows, type PerspectiveInput } from './perspectiveExtraction';
import { groupLineOf } from './groupPipeline';
import { buildMemoDraftPrompt, parseMemoDraftUpdates } from './memoDraft';

const DAY = 24 * 60 * 60 * 1000;
const at = (d: number, h = 12, m = 0, mo = 11) => new Date(2026, mo, d, h, m).getTime();
const T0 = at(24, 15);

const msg = (id: number, role: 'user' | 'assistant', content: string, timestamp: number): Message => ({
    id, charId: 'c1', role, type: 'text', content, timestamp,
} as Message);
const scene = (index: number, messages: Message[]): MemoryScene => ({
    index, kind: 'chat', messages, start: messages[0]?.timestamp || 0, end: messages[messages.length - 1]?.timestamp || 0, chars: 100,
});
let seq = 0;
const memo = (over: Partial<MemoryMemo>): MemoryMemo => ({
    id: over.id || `mp_${++seq}`,
    charId: 'c1', text: '一條記事', kind: 'item', subject: 'user', at: T0, status: 'active', origin: 'extraction',
    createdAt: T0, updatedAt: T0, ...over,
});
const ctxBase = (messages: Message[], extra: Record<string, unknown> = {}) => ({
    charId: 'c1', charName: 'Lily', userLabel: '小雨', messages, scenes: [scene(1, messages)], now: at(26), ...extra,
});

afterEach(async () => {
    for (const m of await MemoDB.getAll()) await MemoDB.delete(m);
});

describe('讀模型寫的狀態、時間', () => {
    it('todo 的各種寫法', () => {
        expect(memoPromiseStateOf('還沒做到')).toBe('pending');
        expect(memoPromiseStateOf(true)).toBe('pending');
        expect(memoPromiseStateOf('做到了')).toBe('done');
        expect(memoPromiseStateOf('done')).toBe('done');
        expect(memoPromiseStateOf('沒做成')).toBe('dropped');
        expect(memoPromiseStateOf('取消')).toBe('dropped');
        expect(memoPromiseStateOf('隨便')).toBeUndefined();
        expect(memoPromiseStateOf(undefined)).toBeUndefined();
    });

    it('due 照原話、去引號、沒有就空', () => {
        expect(cleanMemoDue('「年底前」')).toBe('年底前');
        expect(cleanMemoDue('下雪時。')).toBe('下雪時');
        expect(cleanMemoDue('未定')).toBe('');
        expect(cleanMemoDue(3)).toBe('');
    });

    it('due_date：完整日期、只寫月日照答應那年，早一個多月當明年', () => {
        expect(parseDueDateKey('2026-12-31', '2026-12-24')).toBe('2026-12-31');
        expect(parseDueDateKey('2027年1月3日', '2026-12-24')).toBe('2027-01-03');
        expect(parseDueDateKey('12/31', '2026-12-24')).toBe('2026-12-31');
        expect(parseDueDateKey('1/5', '2026-12-24')).toBe('2027-01-05');
        expect(parseDueDateKey('2/30', '2026-12-24')).toBeUndefined();
        expect(parseDueDateKey('下週六', '2026-12-24')).toBeUndefined();
    });
});

describe('新的約定（同一份 JSON 裡的記事）', () => {
    const messages = [msg(1, 'user', '年底前一起去看畫展好不好', at(24, 20)), msg(2, 'assistant', '好啊，我答應你', at(24, 20, 5))];

    it('帶 todo 就是約定、記下說好的時間；過去的日子不收', () => {
        const [p] = parseMemoItems([{ memo: '我答應小雨年底前一起去看畫展', kind: 'promise', todo: '還沒做到', due: '年底前', due_date: '2026-12-31', from: 'M1' }], ctxBase(messages));
        expect(p.memo.kind).toBe('promise');
        expect(p.memo.promise).toEqual({ state: 'pending', due: '年底前', dueDateKey: '2026-12-31' });
        const [q] = parseMemoItems([{ memo: '我答應小雨要去看畫展', kind: 'promise', todo: '還沒做到', due_date: '2026-12-01', from: 'M1' }], ctxBase(messages));
        expect(q.memo.promise).toEqual({ state: 'pending' });
    });

    it('種類寫歪了也收回成約定；我想到的不算答應；沒有 todo 的只是一句話', () => {
        const out = parseMemoItems([
            { memo: '我答應小雨要去看畫展', kind: 'item', todo: '還沒做到', from: 'M1' },
            { memo: '我打算偷偷準備禮物', kind: 'thought', todo: '還沒做到', from: 'M1' },
            { memo: '小雨說過「下雪就去」', kind: 'promise', from: 'M0' },
        ], ctxBase(messages));
        expect(out[0].memo.kind).toBe('promise');
        expect(out[0].memo.promise?.state).toBe('pending');
        expect(out[1].memo.kind).toBe('thought');
        expect(out[1].memo.promise).toBeUndefined();
        expect(out[2].memo.promise).toBeUndefined();
    });

    it('在這段裡就做到了：做到的時刻與來源照那則', () => {
        const [p] = parseMemoItems([{ memo: '我陪小雨去看了畫展', kind: 'promise', todo: '做到了', from: 'M1' }], ctxBase(messages));
        expect(p.memo.promise).toMatchObject({ state: 'done', settledAt: at(24, 20, 5), settledBy: 'ai', settledSource: { kind: 'chat', messageId: 2 } });
    });

    it('故事時鐘：答應的那天照故事裡的日子，說好的日子跟它比', () => {
        const timeOf = (m: Message) => m.timestamp - 20 * DAY; // 故事在 12/4
        const [p] = parseMemoItems([{ memo: '我答應小雨下週一起去看畫展', kind: 'promise', todo: '還沒做到', due_date: '2026-12-10', from: 'M1' }], ctxBase(messages, { timeOf }));
        expect(p.memo.storyDateKey).toBe('2026-12-04');
        expect(p.memo.promise?.dueDateKey).toBe('2026-12-10');
    });
});

describe('已經記得的約定：狀態更新', () => {
    const messages = [msg(10, 'user', '畫展好好看', at(28, 18)), msg(11, 'assistant', '下次再一起去', at(28, 18, 5))];
    const known: KnownMemoRef[] = [
        { id: 'k-taste', text: '小雨不喜歡吃海鮮' },
        { id: 'k-art', text: '我答應小雨要一起去看畫展', promise: { state: 'pending', text: '還沒做到' } },
        { id: 'k-old', text: '小雨說下雪就去', promise: { state: 'untracked', text: '約定' } },
    ];

    it('認得 {"done": "K1"}，不是記事也不是記憶', () => {
        expect(isMemoStateItem({ done: 'K1', from: 'M0' })).toBe(true);
        expect(isMemoStateItem({ memo: 'x', done: 'K1' })).toBe(false);
        expect(isMemoStateItem({ content: '一段記憶' })).toBe(false);
    });

    it('K# 對到那條、時間與來源照 from 那則、同一條寫好幾次留最後一次、對不到的不收', () => {
        const ups = parseMemoStateUpdates([
            { done: 'K1', from: 'M0' },
            { dropped: 'K9', from: 'M0' },
            { pending: 'K2', due: '下雪時', due_date: '2027-01-15', from: 'M1' },
            { dropped: 'K1', from: 'M1' },
        ], { messages, scenes: [scene(1, messages)], known });
        expect(ups).toEqual([
            { memoId: 'k-old', state: 'pending', at: at(28, 18, 5), due: '下雪時', dueDateKey: '2027-01-15' },
            { memoId: 'k-art', state: 'dropped', at: at(28, 18, 5), source: { kind: 'chat', messageId: 11 } },
        ]);
    });

    it('有時鐘才記故事裡的那天', () => {
        const [u] = parseMemoStateUpdates([{ done: 'K1', from: 'M0' }], { messages, scenes: [scene(1, messages)], known, timeOf: m => m.timestamp - 20 * DAY });
        expect(u.dateKey).toBe('2026-12-08');
    });

    it('套上去：還沒做到的才改；做到了的不再改；比答應的時候早的不套', () => {
        const pending = memo({ id: 'k-art', kind: 'promise', at: at(24), promise: { state: 'pending', due: '年底前' } });
        const done = applyMemoStateUpdate(pending, { memoId: 'k-art', state: 'done', at: at(28), dateKey: '2026-12-28', source: { kind: 'chat', messageId: 11 } }, at(29));
        expect(done?.promise).toEqual({ state: 'done', due: '年底前', settledAt: at(28), settledBy: 'ai', settledDateKey: '2026-12-28', settledSource: { kind: 'chat', messageId: 11 } });
        expect(applyMemoStateUpdate(done!, { memoId: 'k-art', state: 'dropped', at: at(30) }, at(30))).toBeNull();
        expect(applyMemoStateUpdate(pending, { memoId: 'k-art', state: 'done', at: at(20) }, at(29))).toBeNull();
        // 不是約定的記事不套
        expect(applyMemoStateUpdate(memo({ id: 'k-taste' }), { memoId: 'k-taste', state: 'done' }, at(29))).toBeNull();
        // 以前記下、還沒記狀態的約定可以套
        const old = memo({ id: 'k-old', kind: 'promise', at: at(20) });
        expect(applyMemoStateUpdate(old, { memoId: 'k-old', state: 'pending', due: '下雪時' }, at(29))?.promise).toEqual({ state: 'pending', due: '下雪時' });
        // 改時間沒改到什麼就不算
        expect(applyMemoStateUpdate(pending, { memoId: 'k-art', state: 'pending', due: '年底前' }, at(29))).toBeNull();
    });

    it('同一句又寫了一條帶「做到了」：當成把舊的那條標做到了', () => {
        const old = memo({ id: 'k-art', kind: 'promise', text: '我答應小雨要一起去看畫展', promise: { state: 'pending' } });
        const parsed = parseMemoItems([{ memo: '我答應小雨要一起去看畫展', kind: 'promise', todo: '做到了', from: 'M1' }], ctxBase(messages));
        expect(implicitStateUpdates(parsed, [old])).toEqual([
            { memoId: 'k-art', state: 'done', at: at(28, 18, 5), source: { kind: 'chat', messageId: 11 } },
        ]);
        expect(implicitStateUpdates(parsed, [{ ...old, promise: { state: 'done' } }])).toEqual([]);
    });

    it('補齊過往那一次改的記下來，撤回時改回原本的樣子', () => {
        const pending = memo({ id: 'k-art', kind: 'promise', at: at(24), promise: { state: 'pending', due: '年底前' } });
        const done = applyMemoStateUpdate(pending, { memoId: 'k-art', state: 'done', at: at(28), runId: 'run1' }, at(29))!;
        expect(done.promise?.runId).toBe('run1');
        expect(done.promise?.before).toEqual({ state: 'pending', due: '年底前' });
        expect(undoMemoPromiseRun(done, 'run2', at(30))).toBeNull();
        expect(undoMemoPromiseRun(done, 'run1', at(30))?.promise).toEqual({ state: 'pending', due: '年底前' });
        const untracked = memo({ id: 'k-old', kind: 'promise', at: at(20) });
        const marked = applyMemoStateUpdate(untracked, { memoId: 'k-old', state: 'done', at: at(28), runId: 'run1' }, at(29))!;
        expect(undoMemoPromiseRun(marked, 'run1', at(30))?.promise).toBeUndefined();
    });

    it('撤回補齊過往：這次寫的刪掉、這次改了狀態的改回去', () => {
        const wrote = memo({ id: 'new1', runId: 'run1', origin: 'backfill' } as Partial<MemoryMemo>);
        const changed = applyMemoStateUpdate(memo({ id: 'k-art', kind: 'promise', at: at(24), promise: { state: 'pending' } }), { memoId: 'k-art', state: 'done', at: at(28), runId: 'run1' }, at(29))!;
        const plan = planMemoRunUndo('run1', [wrote, changed], at(30));
        expect(plan.deleteIds).toContain('new1');
        expect(plan.put.find(m => m.id === 'k-art')?.promise).toEqual({ state: 'pending' });
    });
});

describe('你自己改狀態', () => {
    it('做到了記那一刻、你按的；改回還沒做到清掉做到的紀錄；null 拿掉狀態', () => {
        const base = memo({ kind: 'promise', promise: { state: 'pending', due: '年底前', dueDateKey: '2026-12-31' } });
        const done = setMemoPromiseState(base, 'done', { now: at(28), dateKey: '2026-12-28' });
        expect(done.promise).toEqual({ state: 'done', due: '年底前', dueDateKey: '2026-12-31', settledAt: at(28), settledDateKey: '2026-12-28', settledBy: 'manual' });
        const back = setMemoPromiseState(done, 'pending', { now: at(29) });
        expect(back.promise).toEqual({ state: 'pending', due: '年底前', dueDateKey: '2026-12-31' });
        expect(setMemoPromiseState(back, null, { now: at(29) }).promise).toBeUndefined();
        // 一句話也能改成要去做的事
        const plain = setMemoPromiseState(memo({ kind: 'item' }), 'pending', { now: at(29), due: '週末' });
        expect(plain).toMatchObject({ kind: 'promise', promise: { state: 'pending', due: '週末' } });
    });

    it('已經是做到了再按一次，原本的紀錄不動', () => {
        const done = setMemoPromiseState(memo({ kind: 'promise' }), 'done', { now: at(28), source: { kind: 'chat', messageId: 5 } });
        const again = setMemoPromiseState(done, 'done', { now: at(30) });
        expect(again.promise).toEqual(done.promise);
    });
});

describe('已有清單與規則', () => {
    it('清單那一行後面標狀態；以前記的約定標〔約定〕', () => {
        const now = at(26);
        expect(knownPromiseTag(memo({ kind: 'promise', promise: { state: 'pending', due: '年底前', dueDateKey: '2026-12-31' } }), now))
            .toEqual({ state: 'pending', text: '還沒做到，說好年底前（12/31）' });
        expect(knownPromiseTag(memo({ kind: 'promise' }), now)).toEqual({ state: 'untracked', text: '約定' });
        expect(knownPromiseTag(memo({ kind: 'taste' }), now)).toBeUndefined();
        expect(knownMemoLine({ id: 'a', text: '我答應小雨去看畫展', date: '12/24', promise: { state: 'pending', text: '還沒做到' } }, 3))
            .toBe('K3. [12/24] 我答應小雨去看畫展〔還沒做到〕');
        expect(knownMemoLine({ id: 'a', text: '小雨不吃海鮮' }, 0)).toBe('K0. 小雨不吃海鮮');
    });

    it('清單裝不下時，還沒做到的約定排在釘選後面', () => {
        const pool = Array.from({ length: 10 }, (_, i) => memo({ id: `x${i}`, text: `無關的事${i}`, at: at(1) + i }));
        const promise = memo({ id: 'p', text: '我答應小雨去看畫展', kind: 'promise', at: at(1) - DAY, promise: { state: 'pending' } });
        const picked = pickKnownMemos([...pool, promise], '今天天氣很好', { cap: 3 });
        expect(picked.map(m => m.id)).toContain('p');
    });

    it('只有清單裡有還沒做到／還沒記的約定，才教怎麼標', () => {
        const none = memoPromiseRuleLines({});
        expect(none).toHaveLength(1);
        expect(none[0]).toContain('"todo": "還沒做到"');
        const both = memoPromiseRuleLines({
            known: [{ id: 'a', text: 'x', promise: { state: 'pending', text: '還沒做到' } }, { id: 'b', text: 'y', promise: { state: 'untracked', text: '約定' } }],
            from: { key: 'from', example: 'M12' },
        });
        expect(both).toHaveLength(3);
        expect(both[1]).toContain('{"done": "K3", "from": "M12"}');
        expect(both[2]).toContain('{"pending": "K3"}');
        const rules = buildMemoRules({ userLabel: '小雨', hasKnown: true, known: [{ id: 'a', text: 'x', promise: { state: 'pending', text: '還沒做到' } }] });
        expect(rules).toContain('"todo"');
        expect(rules).toContain('{"done": "K3", "from": "M12"}');
        expect(rules).toContain('約定做到了、沒做成照上面標，不用換掉');
    });

    it('附上的清單沒有約定時，那一段一字不差', () => {
        const known: KnownMemoRef[] = [{ id: 'a', text: '小雨不吃海鮮', date: '12/24' }];
        expect(buildKnownMemosBlock(known)).toBe('\n## 你已經記得的小事（記事）\nK0. [12/24] 小雨不吃海鮮\n');
    });

    it('knownMemoRefs 帶上狀態', async () => {
        const list = [
            memo({ id: 'a', kind: 'promise', text: '我答應小雨去看畫展', promise: { state: 'pending' } }),
            memo({ id: 'b', kind: 'taste', text: '小雨不吃海鮮' }),
        ];
        const refs = knownMemoRefs(list, '畫展', {});
        expect(refs.find(r => r.id === 'a')?.promise).toEqual({ state: 'pending', text: '還沒做到' });
        expect(refs.find(r => r.id === 'b')?.promise).toBeUndefined();
    });
});

describe('召回：還沒做到的優先', () => {
    const today = '2026-12-26';
    const pendingMemo = (id: string, over: Partial<MemoryMemo['promise']> = {}, extra: Partial<MemoryMemo> = {}) =>
        memo({ id, kind: 'promise', text: `約定${id}`, promise: { state: 'pending', ...over }, ...extra });

    it('排法：過了說好時間的、有日子的照近、沒說的照新', () => {
        const list = [
            pendingMemo('noDateOld', {}, { at: at(10) }),
            pendingMemo('noDateNew', {}, { at: at(20) }),
            pendingMemo('far', { dueDateKey: '2027-01-20' }),
            pendingMemo('near', { dueDateKey: '2026-12-28' }),
            pendingMemo('late', { dueDateKey: '2026-12-20' }),
        ];
        expect([...list].sort(pendingPromiseOrder(today)).map(m => m.id)).toEqual(['late', 'near', 'far', 'noDateNew', 'noDateOld']);
        expect(memoPromiseOverdue(list[4], today)).toBe(true);
        expect(memoPromiseOverdue(list[3], today)).toBe(false);
    });

    it('這條線還沒做到的會被挑出來，別條線的不帶；做到了的回到一般召回', () => {
        const picks = selectMemosForRecall({
            memos: [
                pendingMemo('mine', {}, { at: at(10) }),
                pendingMemo('other', {}, { personaKey: 'pB', at: at(10) }),
                // 做到了的不再優先（一般召回照舊：話題有關、最近記下的才帶）
                memo({ id: 'done', kind: 'promise', text: '我陪小雨去看了畫展', at: at(10), promise: { state: 'done', settledAt: at(25) } }),
            ],
            queryTexts: [], now: at(26, 12), todayKey: today,
        });
        expect(picks.map(p => [p.memo.id, p.why])).toEqual([['mine', 'promise']]);
    });

    it('那一段：還沒做到的另外列在後面照說好的時間排、做到了的標在後面', () => {
        const now = at(26, 12);
        const picks = [
            { memo: memo({ id: 'a', text: '小雨不吃海鮮', kind: 'taste', at: at(20) }), why: 'match' as const },
            { memo: memo({ id: 'b', text: '我陪小雨去看了畫展', kind: 'promise', at: at(21), promise: { state: 'done', settledAt: at(25) } }), why: 'match' as const },
            { memo: pendingMemo('c', { due: '年底前', dueDateKey: '2026-12-31' }, { text: '我答應小雨一起跨年', at: at(22) }), why: 'promise' as const },
            { memo: pendingMemo('d', { dueDateKey: '2026-12-20' }, { text: '我答應幫小雨修腳踏車', at: at(23) }), why: 'promise' as const },
        ];
        const block = formatMemoBlock(picks, { now, todayKey: today });
        const lines = block.split('\n');
        expect(lines[2]).toContain('小雨不吃海鮮');
        expect(lines[3]).toContain('我陪小雨去看了畫展〔做到了（12/25）〕');
        expect(lines[4]).toMatch(/^還沒做到的約定/);
        expect(lines[5]).toContain('我答應幫小雨修腳踏車〔還沒做到，說好12/20，已經過了說好的時間〕');
        expect(lines[6]).toContain('我答應小雨一起跨年〔還沒做到，說好年底前（12/31）〕');
    });

    it('沒有約定時，那一段跟以前一字不差', () => {
        const now = at(26, 12);
        const picks = [{ memo: memo({ id: 'a', text: '小雨不吃海鮮', kind: 'taste', at: at(20) }), why: 'match' as const }];
        const block = formatMemoBlock(picks, { now, todayKey: today });
        expect(block.split('\n')).toHaveLength(3);
        expect(block).not.toContain('約定');
    });

    it('說好的時間：原話＋日子、只有一個就寫一個', () => {
        const now = at(26);
        expect(memoDueText({ due: '年底前', dueDateKey: '2026-12-31' }, now)).toBe('年底前（12/31）');
        expect(memoDueText({ due: '12/31前' , dueDateKey: '2026-12-31' }, now)).toBe('12/31前');
        expect(memoDueText({ dueDateKey: '2027-01-03' }, now)).toBe('2027/1/3');
        expect(memoDueText({}, now)).toBe('');
        expect(memoPromiseText(memo({ promise: { state: 'dropped' } }), now)).toBe('沒做成');
        expect(memoPromiseText(memo({}), now)).toBe('');
    });
});

describe('存', () => {
    it('saveMemoBatch 套上更新、同一次換掉的那條不套、做到了的不再被模型改', async () => {
        const art = memo({ id: 'k-art', kind: 'promise', text: '我答應小雨去看畫展', at: at(20), promise: { state: 'pending' } });
        const fixed = memo({ id: 'k-fix', kind: 'promise', text: '我答應幫小雨修車', at: at(20), promise: { state: 'done', settledAt: at(22), settledBy: 'manual' } });
        await MemoDB.put(art);
        await MemoDB.put(fixed);
        const res = await saveMemoBatch({
            charId: 'c1', parsed: [],
            updates: [
                { memoId: 'k-art', state: 'done', at: at(25), dateKey: '2026-12-25' },
                { memoId: 'k-fix', state: 'dropped', at: at(25) },
            ],
        });
        expect(res.updated).toBe(1);
        expect((await MemoDB.getById('k-art'))?.promise).toMatchObject({ state: 'done', settledDateKey: '2026-12-25', settledBy: 'ai' });
        expect((await MemoDB.getById('k-fix'))?.promise?.state).toBe('done');
    });

    it('同一句帶做到了的新記事：不另存一條，把舊的標做到了', async () => {
        await MemoDB.put(memo({ id: 'k-art', kind: 'promise', text: '我答應小雨去看畫展', at: at(20), promise: { state: 'pending' } }));
        const parsed = [{ memo: memo({ id: 'n1', kind: 'promise', text: '我答應小雨去看畫展', at: at(25), promise: { state: 'done', settledAt: at(25), settledBy: 'ai' } }) }];
        const res = await saveMemoBatch({ charId: 'c1', parsed });
        expect(res).toMatchObject({ stored: 0, updated: 1 });
        expect((await MemoDB.getById('k-art'))?.promise?.state).toBe('done');
        expect(await MemoDB.getById('n1')).toBeFalsy();
    });

    it('setMemoPromise 存起來；改種類不是約定就拿掉狀態', async () => {
        const m = memo({ id: 'k1', kind: 'promise', promise: { state: 'pending' } });
        await MemoDB.put(m);
        const done = await setMemoPromise(m, 'done', { now: at(28) });
        expect((await MemoDB.getById('k1'))?.promise?.state).toBe('done');
        await updateMemo(done, { kind: 'taste' });
        expect((await MemoDB.getById('k1'))?.promise).toBeUndefined();
    });
});

describe('好幾個人一起寫：狀態照那條是誰的分', () => {
    const owners = [{ id: 'c-lin', name: '林夏' }, { id: 'c-zhou', name: '周遠' }];
    const speaker: Record<string, string> = { 'c-lin': '林夏', 'c-zhou': '周遠' };
    const groupMsgs = [
        { id: 1, charId: 'c-lin', role: 'user', type: 'text', content: '畫展好看嗎', timestamp: at(24, 20) },
        { id: 2, charId: 'c-lin', role: 'assistant', type: 'text', content: '跟你去的超好看', timestamp: at(24, 20, 5) },
    ] as Message[];
    const input = (): PerspectiveInput => ({
        messages: groupMsgs, owners,
        lineOf: groupLineOf(m => (m.role === 'user' ? '小雨' : speaker[m.charId] || '群友')),
        setting: { kind: 'group', label: '夜貓群', refId: 'g1' },
        intro: '群聊', userLabel: '小雨', people: owners,
        llm: { baseUrl: 'https://llm.invalid', apiKey: 'k', model: 'm' },
        meta: { appName: '記憶宮殿', purpose: '群記憶整理' },
        memos: { knownByOwner: { 'c-lin': [], 'c-zhou': [] } },
    });

    it('{"done": "K1"} 不用 who，照 K1 是誰的就給誰', () => {
        const known: KnownMemoRef[] = [
            { id: 'z1', text: '我答應小雨借她傘', ownerId: 'c-zhou', promise: { state: 'pending', text: '還沒做到' } },
            { id: 'l1', text: '我答應小雨去看畫展', ownerId: 'c-lin', promise: { state: 'pending', text: '還沒做到' } },
        ];
        const scenes = planPerspectiveWindows(input())[0];
        const out = parsePerspectiveReply([{ done: 'K1', from: 'M1' }], scenes, input(), known);
        expect(out.memoUpdatesByOwner['c-lin']).toEqual([{ memoId: 'l1', state: 'done', at: at(24, 20, 5), source: { kind: 'group', label: '夜貓群', refId: 'g1', messageId: 2 } }]);
        expect(out.memoUpdatesByOwner['c-zhou']).toBeUndefined();
    });
});

describe('長按記下', () => {
    it('提示詞教 todo；已經記得的約定還沒做到才教標做到了，回覆的狀態算那一則', () => {
        const messages = [msg(1, 'user', '畫展我們去過了耶', at(28, 9))];
        const known: KnownMemoRef[] = [{ id: 'k-art', text: '我答應小雨去看畫展', promise: { state: 'pending', text: '還沒做到' } }];
        const prompt = buildMemoDraftPrompt({ charName: 'Lily', userLabel: '小雨', messages, targetIndex: 0, known });
        expect(prompt.system).toContain('"todo": "還沒做到"');
        expect(prompt.system).toContain('{"done": "K3"}');
        expect(prompt.user).toContain('K0. 我答應小雨去看畫展〔還沒做到〕');
        const ups = parseMemoDraftUpdates('[{"done": "K0"}]', { messages, targetIndex: 0, known });
        expect(ups).toEqual([{ memoId: 'k-art', state: 'done', at: at(28, 9), source: { kind: 'chat', messageId: 1 } }]);
    });
});
