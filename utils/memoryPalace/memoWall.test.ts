import { afterEach, describe, expect, it } from 'vitest';

import type { MemoryMemo } from './memos';
import {
    filterMemoWall, guessMemoSubject, memoCurrentVersion, memoHistory, memoTextUsable, memoWallCounts, memoWallSections,
    manualMemoTime, memoAboutIds, memoJumpTarget, memoWallTabOf, orphanChangedMemos, pinnedOverflow,
    guessMemoPromiseTodo, manualPromiseOf, memoPromiseBadge, memoPromiseCounts, settledDayOf,
} from './memoWall';
import {
    addManualMemo, deleteMemo, linkMemoCalendarEvent, MemoDB, MemoVectorDB, restoreMemo, saveMemoBatch, setMemoPromise, updateMemo,
} from './memoStore';

// 記事牆第 2 批（plans/memory-memos.md 第 8 節）：分頁、篩選、被換掉的那串、牆上改釘刪、手寫

const T0 = new Date(2026, 11, 24, 15, 0).getTime();
const DAY = 24 * 60 * 60 * 1000;
let seq = 0;
const memo = (over: Partial<MemoryMemo>): MemoryMemo => ({
    id: over.id || `memo_w_${++seq}`,
    charId: 'c1', text: '一條記事', kind: 'item', subject: 'user', at: T0, status: 'active', origin: 'extraction',
    createdAt: T0, updatedAt: T0, ...over,
});

afterEach(async () => {
    for (const m of await MemoDB.getAll()) await MemoDB.delete(m);
});

describe('分頁', () => {
    it('我想到的、往事照種類，其他照關於誰', () => {
        expect(memoWallTabOf({ kind: 'thought', subject: 'self' })).toBe('thought');
        expect(memoWallTabOf({ kind: 'past', subject: 'self' })).toBe('past');
        expect(memoWallTabOf({ kind: 'people', subject: 'user' })).toBe('people');
        expect(memoWallTabOf({ kind: 'taste', subject: 'other' })).toBe('people');
        expect(memoWallTabOf({ kind: 'taste', subject: 'user' })).toBe('user');
        expect(memoWallTabOf({ kind: 'item', subject: 'self' })).toBe('self');
    });
});

describe('被換掉的那串', () => {
    const a = memo({ id: 'a', text: 'Lily什麼都吃', status: 'changed', changedTo: 'b', changedAt: T0 + 1 });
    const b = memo({ id: 'b', text: 'Lily不吃蝦', status: 'changed', changedTo: 'c', changedAt: T0 + 2 });
    const c = memo({ id: 'c', text: 'Lily不喜歡吃海鮮' });
    const lost = memo({ id: 'lost', text: '換成的那條刪了', status: 'changed', changedTo: 'gone', changedAt: T0 });

    it('一路往回找、舊的在前；繞圈不會卡死', () => {
        expect(memoHistory(c, [a, b, c]).map(m => m.id)).toEqual(['a', 'b']);
        const loopA = memo({ id: 'la', status: 'changed', changedTo: 'lb' });
        const loopB = memo({ id: 'lb', status: 'changed', changedTo: 'la' });
        expect(memoHistory(loopA, [loopA, loopB]).map(m => m.id)).toEqual(['lb']);
    });

    it('最後換成了哪條；換成的那條不在了就自己列出來', () => {
        expect(memoCurrentVersion(a, [a, b, c])?.id).toBe('c');
        expect(orphanChangedMemos([a, b, c, lost]).map(m => m.id)).toEqual(['lost']);
        expect(filterMemoWall([a, b, c, lost], { tab: 'all' }).map(m => m.id).sort()).toEqual(['c', 'lost']);
    });
});

describe('篩選、搜尋、分組', () => {
    const list = [
        memo({ id: 'p1', text: '我把絕版相框交給Lily', subject: 'self', aboutIds: ['lily'], pinned: true }),
        memo({ id: 'p2', text: 'Lily不喜歡吃海鮮', kind: 'taste', personaKey: 'pB', storyDateKey: '2026-12-05' }),
        memo({ id: 'p3', text: '我想帶她去看海', kind: 'thought', subject: 'self', at: T0 - DAY }),
        memo({ id: 'p4', text: '妹妹的姊姊叫Mina', kind: 'people', subject: 'other', aboutNames: ['Mina'], at: T0 - DAY }),
    ];
    const ctx = { primaryKey: 'pA', nameOf: (id: string) => (id === 'lily' ? '小莉' : undefined) };

    it('照分頁、種類、線、釘選、搜尋（提到的人的名字也搜得到）', () => {
        expect(filterMemoWall(list, { tab: 'thought' }).map(m => m.id)).toEqual(['p3']);
        expect(filterMemoWall(list, { tab: 'all', kind: 'taste' }).map(m => m.id)).toEqual(['p2']);
        expect(filterMemoWall(list, { tab: 'all', line: 'pB' }, ctx).map(m => m.id)).toEqual(['p2']);
        expect(filterMemoWall(list, { tab: 'all', line: 'pA' }, ctx).map(m => m.id)).toEqual(['p1', 'p3', 'p4']);
        expect(filterMemoWall(list, { tab: 'all', pinnedOnly: true }).map(m => m.id)).toEqual(['p1']);
        expect(filterMemoWall(list, { tab: 'all', query: '小莉' }, ctx).map(m => m.id)).toEqual(['p1']);
        expect(filterMemoWall(list, { tab: 'all', query: 'mina 姊姊' }, ctx).map(m => m.id)).toEqual(['p4']);
        expect(filterMemoWall(list, { tab: 'all', query: '喜好' }, ctx).map(m => m.id)).toEqual(['p2']);
    });

    it('每格幾條', () => {
        expect(memoWallCounts(list, {}, ctx)).toEqual({ all: 4, user: 1, self: 1, thought: 1, people: 1, past: 0 });
    });

    it('釘起來的在最上面，其他照那件事的日子（有故事日照故事日）、新的在上', () => {
        const sections = memoWallSections(list);
        expect(sections.map(s => s.title)).toEqual(['釘起來的', '2026年12月23日', '2026年12月5日']);
        expect(sections[0].memos.map(m => m.id)).toEqual(['p1']);
        expect(sections[1].memos.map(m => m.id).sort()).toEqual(['p3', 'p4']);
    });

    it('釘太多時算出超過幾條', () => {
        const many = Array.from({ length: 10 }, (_, i) => memo({ id: `pin${i}`, pinned: true }));
        expect(pinnedOverflow(many)).toBe(2);
        expect(pinnedOverflow(list)).toBe(0);
    });
});

describe('跳回原文', () => {
    it('私聊、見面、角色私聊、群聊照記憶那套；沒有那一則就跳不了', () => {
        expect(memoJumpTarget(memo({ source: { kind: 'chat', messageId: 42 }, personaKey: 'pB' })))
            .toEqual({ kind: 'chat', charId: 'c1', personaKey: 'pB', messageId: 42 });
        expect(memoJumpTarget(memo({ source: { kind: 'date', refId: 'story1', messageId: 7 } })))
            .toEqual({ kind: 'date', charId: 'c1', storyId: 'story1', messageId: 7 });
        expect(memoJumpTarget(memo({ source: { kind: 'pair', refId: 'pair~c1~c2', messageId: 9 } })))
            .toEqual({ kind: 'pair', pairId: 'pair~c1~c2', messageId: 9 });
        expect(memoJumpTarget(memo({ source: { kind: 'group', refId: 'g1' }, groupId: 'g1' })))
            .toEqual({ kind: 'group', groupId: 'g1' });
        expect(memoJumpTarget(memo({ source: { kind: 'chat' } }))).toBeNull();
        expect(memoJumpTarget(memo({}))).toBeNull();
    });
});

describe('手寫一條的小工具', () => {
    it('猜關於誰', () => {
        expect(guessMemoSubject('我答應下雪時帶她看燈')).toBe('self');
        expect(guessMemoSubject('Lily對貓毛過敏', { userNames: ['Lily'] })).toBe('user');
        expect(guessMemoSubject('Mina在台中當護理師', { userNames: ['Lily'] })).toBe('other');
        expect(guessMemoSubject('小雨小時候養過黑狗', { charNames: ['小雨'] })).toBe('self');
    });
    it('記在哪天：有故事時鐘記故事的日子、照現實的今天記現在、其他天記那天中午', () => {
        expect(manualMemoTime('2026-12-05', { hasClock: true, now: T0 })).toEqual({ at: T0, storyDateKey: '2026-12-05' });
        expect(manualMemoTime('2026-12-24', { hasClock: false, now: T0 })).toEqual({ at: T0 });
        expect(manualMemoTime('2026-12-20', { hasClock: false, now: T0 })).toEqual({ at: new Date(2026, 11, 20, 12).getTime() });
    });
    it('提到的人：留著原本的、補上新出現的、不算自己', () => {
        const people = [{ id: 'c1', name: '小雨' }, { id: 'c2', name: '林夏', aliases: ['夏夏'] }, { id: 'c3', name: '阿哲' }];
        expect(memoAboutIds('小雨答應夏夏下週一起去看海', people, 'c1', ['c3'])).toEqual(['c3', 'c2']);
        expect(memoAboutIds('她不吃香菜', people, 'c1', ['c2', 'c1'])).toEqual(['c2']);
    });
    it('太短不能存', () => {
        expect(memoTextUsable('嗯。')).toBe(false);
        expect(memoTextUsable('喜歡貓')).toBe(true);
    });
});

describe('牆上改、釘、刪、恢復、手寫', () => {
    const putVector = async (memoId: string) => {
        await saveMemoBatch({ charId: 'c1', parsed: [], backfill: [{ memo: memo({ id: memoId }), vector: new Float32Array([1, 0]) }], model: 'emb', dimensions: 2 });
    };

    it('改內文會刪掉對不上的向量；只改釘選不動向量', async () => {
        const m = memo({ id: 'e1', text: 'Lily喜歡貓' });
        await MemoDB.put(m);
        await putVector('e1');
        const pinned = await updateMemo(m, { pinned: true });
        expect(pinned.pinned).toBe(true);
        expect((await MemoVectorDB.getByCharId('c1')).map(v => v.memoId)).toEqual(['e1']);
        const edited = await updateMemo(pinned, { text: '「Lily喜歡橘貓。」', kind: 'thought', subject: 'user' });
        expect(edited).toMatchObject({ text: 'Lily喜歡橘貓', kind: 'thought', subject: 'self', pinned: true });
        expect(await MemoVectorDB.getByCharId('c1')).toEqual([]);
        const unpinned = await updateMemo(edited, { pinned: false });
        expect(unpinned.pinned).toBeUndefined();
    });

    it('刪掉換過別條的：預設讓最近被換掉的那條回來；選「一起刪」就整串刪', async () => {
        const a = memo({ id: 'a', text: 'Lily什麼都吃', status: 'changed', changedTo: 'c', changedAt: T0 + 1 });
        const b = memo({ id: 'b', text: 'Lily不吃蝦', status: 'changed', changedTo: 'c', changedAt: T0 + 2 });
        const c = memo({ id: 'c', text: 'Lily不喜歡吃海鮮' });
        for (const m of [a, b, c]) await MemoDB.put(m);
        await deleteMemo(c, 'restore');
        const after = await MemoDB.getByCharId('c1');
        expect(after.find(m => m.id === 'c')).toBeUndefined();
        expect(after.find(m => m.id === 'b')).toMatchObject({ status: 'active' });
        expect(after.find(m => m.id === 'b')?.changedTo).toBeUndefined();
        expect(after.find(m => m.id === 'a')).toMatchObject({ status: 'changed', changedTo: 'b' });

        const x = memo({ id: 'x', text: '舊的', status: 'changed', changedTo: 'y' });
        const y = memo({ id: 'y', text: '新的' });
        await MemoDB.put(x); await MemoDB.put(y);
        await deleteMemo(y, 'all');
        const left = (await MemoDB.getByCharId('c1')).map(m => m.id);
        expect(left).not.toContain('x');
        expect(left).not.toContain('y');
    });

    it('恢復被換掉的那條：兩條都在', async () => {
        const old = memo({ id: 'o', text: '舊', status: 'changed', changedTo: 'n', changedAt: T0 });
        await MemoDB.put(old);
        await MemoDB.put(memo({ id: 'n', text: '新' }));
        const back = await restoreMemo(old);
        expect(back.status).toBe('active');
        expect(back.changedTo).toBeUndefined();
        expect((await MemoDB.getByCharId('c1')).filter(m => m.status === 'active').length).toBe(2);
    });

    it('手寫一條：標成手寫、過本機查重、能換掉舊的', async () => {
        const first = await addManualMemo({ charId: 'c1', text: 'Lily對貓毛過敏', kind: 'taste', subject: 'user', at: T0, personaKey: 'pB', storyDateKey: '2026-12-05' });
        expect(first.stored).toBe(1);
        expect(first.memo).toMatchObject({ origin: 'manual', personaKey: 'pB', storyDateKey: '2026-12-05' });
        const again = await addManualMemo({ charId: 'c1', text: 'Lily 對貓毛過敏。', kind: 'taste', subject: 'user', at: T0, personaKey: 'pB' });
        expect(again.stored).toBe(0);
        expect(again.memo).toBeUndefined();
        const replaced = await addManualMemo({ charId: 'c1', text: 'Lily的貓毛過敏好了', kind: 'taste', subject: 'user', at: T0 + DAY, personaKey: 'pB', replacesId: first.memo!.id });
        expect(replaced).toMatchObject({ stored: 1, replaced: 1 });
        const old = await MemoDB.getById(first.memo!.id);
        expect(old).toMatchObject({ status: 'changed', changedTo: replaced.memo!.id });
    });
});

// 約定的狀態（plans/memory-memos.md 第 4 批）：牆上的小標、篩選、「還沒做到的約定」那段、手寫選狀態
describe('約定的狀態（第 4 批）', () => {
    const pending = memo({ id: 'p1', kind: 'promise', text: '我答應Lily要跟她去看畫展', promise: { state: 'pending', due: '年底前', dueDateKey: '2026-12-31' } });
    const late = memo({ id: 'p2', kind: 'promise', text: '我說好週末陪Lily去海邊', promise: { state: 'pending', dueDateKey: '2026-12-20' } });
    const loose = memo({ id: 'p3', kind: 'promise', text: '我答應Lily要學做菜', promise: { state: 'pending' }, at: T0 - 3 * DAY });
    const done = memo({ id: 'p4', kind: 'promise', text: '我說好送Lily回家', promise: { state: 'done', settledAt: T0 - DAY, settledBy: 'ai' } });
    const dropped = memo({ id: 'p5', kind: 'promise', text: '我們約好去露營', promise: { state: 'dropped', settledAt: T0 } });
    const quote = memo({ id: 'p6', kind: 'promise', text: 'Lily說「會一直陪著我」' });
    const other = memo({ id: 'o1', kind: 'taste', text: 'Lily不喜歡吃海鮮' });
    const all = [pending, late, loose, done, dropped, quote, other];

    it('照狀態篩：還沒做到／做到了／沒做成，只是一句話的不算在任何一格', () => {
        expect(filterMemoWall(all, { tab: 'all', promise: 'pending' }).map(m => m.id).sort()).toEqual(['p1', 'p2', 'p3']);
        expect(filterMemoWall(all, { tab: 'all', promise: 'done' }).map(m => m.id)).toEqual(['p4']);
        expect(filterMemoWall(all, { tab: 'all', promise: 'dropped' }).map(m => m.id)).toEqual(['p5']);
        expect(filterMemoWall(all, { tab: 'all', promise: 'all' })).toHaveLength(all.length);
        expect(memoPromiseCounts(all, { tab: 'all', promise: 'done' })).toEqual({ pending: 3, done: 1, dropped: 1 });
    });

    it('小標：還沒做到帶說好什麼時候；過了那天另外標；做到了帶日子；不是約定沒有', () => {
        const today = '2026-12-24';
        expect(memoPromiseBadge(pending, T0, today)).toEqual({ text: '還沒做到 · 說好年底前（12/31）', tone: 'pending' });
        expect(memoPromiseBadge(late, T0, today)?.tone).toBe('late');
        expect(memoPromiseBadge(late, T0, today)?.text).toBe('過了說好的時間 · 說好12/20');
        expect(memoPromiseBadge(loose, T0, today)).toEqual({ text: '還沒做到', tone: 'pending' });
        expect(memoPromiseBadge(done, T0, today)?.text).toMatch(/^做到了 /);
        expect(memoPromiseBadge(dropped, T0, today)).toEqual({ text: '沒做成', tone: 'dropped' });
        expect(memoPromiseBadge(quote, T0, today)).toBeNull();
        expect(memoPromiseBadge(other, T0, today)).toBeNull();
    });

    it('「還沒做到的約定」排在釘起來的後面：過了時間的、快到的在前，沒說時間的最後；給了今天才分這段', () => {
        const pinnedPromise = memo({ id: 'pp', kind: 'promise', pinned: true, promise: { state: 'pending' } });
        const sections = memoWallSections([...all, pinnedPromise], { todayOf: () => '2026-12-24' });
        expect(sections[0].key).toBe('pinned');
        expect(sections[1].key).toBe('promises');
        expect(sections[1].memos.map(m => m.id)).toEqual(['p2', 'p1', 'p3']);
        // 已經在約定那段的，日子那幾段不再出現
        expect(sections.slice(2).flatMap(s => s.memos.map(m => m.id))).not.toContain('p1');
        expect(memoWallSections(all).some(s => s.key === 'promises')).toBe(false);
    });

    it('每條線照自己的今天算過了沒', () => {
        const a = memo({ id: 'la', kind: 'promise', personaKey: 'pA', promise: { state: 'pending', dueDateKey: '2026-12-10' } });
        const b = memo({ id: 'lb', kind: 'promise', personaKey: 'pB', promise: { state: 'pending', dueDateKey: '2026-12-05' } });
        // A 那條線故事裡才 12/01（還沒過），B 那條是現實 12/24（過了）→ B 在前
        const sections = memoWallSections([a, b], { todayOf: m => (m.personaKey === 'pA' ? '2026-12-01' : '2026-12-24') });
        expect(sections[0].memos.map(m => m.id)).toEqual(['lb', 'la']);
    });

    it('寫一條時猜是不是要去做的事', () => {
        expect(guessMemoPromiseTodo('我答應Lily要跟她去看畫展')).toBe(true);
        expect(guessMemoPromiseTodo('我們約好下雪時一起堆雪人')).toBe(true);
        expect(guessMemoPromiseTodo('Lily說「你是我最重要的人」')).toBe(false);
    });

    it('手寫選的狀態：做到了記哪天（故事的時鐘記故事日）、記成你按的；狀態沒變原本的來源留著', () => {
        const now = T0;
        expect(manualPromiseOf('pending', { due: '年底前', dueDateKey: '2026-12-31', hasClock: false, now })).toEqual({ state: 'pending', due: '年底前', dueDateKey: '2026-12-31' });
        const real = manualPromiseOf('done', { settledDay: '2026-12-20', hasClock: false, now });
        expect(real.settledBy).toBe('manual');
        expect(new Date(real.settledAt!).getDate()).toBe(20);
        expect(real.settledDateKey).toBeUndefined();
        const story = manualPromiseOf('done', { settledDay: '2026-12-05', hasClock: true, now });
        expect(story).toMatchObject({ state: 'done', settledAt: now, settledDateKey: '2026-12-05', settledBy: 'manual' });
        const keep = { state: 'done' as const, settledAt: T0 - DAY, settledSource: { kind: 'chat' as const, messageId: 9 }, settledBy: 'ai' as const, calendarEventId: 'cal-1' };
        const same = manualPromiseOf('done', { settledDay: settledDayOf(keep), hasClock: false, now, keep });
        expect(same).toMatchObject({ settledAt: T0 - DAY, settledBy: 'ai', calendarEventId: 'cal-1' });
        expect(same.settledSource).toEqual({ kind: 'chat', messageId: 9 });
        const moved = manualPromiseOf('done', { settledDay: '2026-12-01', hasClock: false, now, keep });
        expect(moved.settledSource).toBeUndefined();
        expect(moved.settledBy).toBe('manual');
    });

    it('手寫一條約定存進去帶狀態；改這條拿掉狀態、改成別的種類狀態也拿掉', async () => {
        const { memo: saved } = await addManualMemo({ charId: 'c1', text: '我答應Lily要跟她去看畫展', kind: 'promise', subject: 'self', at: T0, promise: { state: 'pending', dueDateKey: '2026-12-31' } });
        expect(saved?.promise).toEqual({ state: 'pending', dueDateKey: '2026-12-31' });
        const plain = await updateMemo(saved!, { promise: null });
        expect(plain.promise).toBeUndefined();
        const again = await updateMemo(plain, { promise: { state: 'pending' } });
        expect(again.promise?.state).toBe('pending');
        const asTaste = await updateMemo(again, { kind: 'taste' });
        expect(asTaste.promise).toBeUndefined();
        const { memo: notPromise } = await addManualMemo({ charId: 'c1', text: 'Lily喜歡看畫展', kind: 'taste', subject: 'user', at: T0, promise: { state: 'pending' } });
        expect(notPromise?.promise).toBeUndefined();
    });

    it('提到誰可以寫名字（不是角色的人）', async () => {
        const { memo: saved } = await addManualMemo({ charId: 'c1', text: '小雨的媽媽很會做菜', kind: 'people', subject: 'other', at: T0, aboutNames: ['小雨的媽媽'] });
        expect(saved?.aboutNames).toEqual(['小雨的媽媽']);
        const next = await updateMemo(saved!, { aboutNames: [] });
        expect(next.aboutNames).toBeUndefined();
    });

    it('加到行事曆記下那一筆、改狀態時留著', async () => {
        const { memo: saved } = await addManualMemo({ charId: 'c1', text: '我答應Lily要跟她去看畫展', kind: 'promise', subject: 'self', at: T0, promise: { state: 'pending', dueDateKey: '2026-12-31' } });
        const linked = await linkMemoCalendarEvent(saved!, 'cal-xyz');
        expect(linked.promise?.calendarEventId).toBe('cal-xyz');
        const doneNow = await setMemoPromise(linked, 'done', { now: T0 + DAY });
        expect(doneNow.promise).toMatchObject({ state: 'done', calendarEventId: 'cal-xyz', settledBy: 'manual' });
        const unlinked = await linkMemoCalendarEvent(doneNow, null);
        expect(unlinked.promise?.calendarEventId).toBeUndefined();
    });
});
