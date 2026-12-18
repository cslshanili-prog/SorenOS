import { describe, expect, it } from 'vitest';
import { dateDrafts, dateInflight, datePeekRuns, dateSuspend, pickQuickChatTargets, suspendedDateLabel, type DatePeekOutcome, type QuickChatCandidate } from './dateSuspend';

const c = (id: string, lastAt: number | null, unread = 0): QuickChatCandidate => ({ id, name: id, lastAt, unread });

describe('pickQuickChatTargets', () => {
    it('有未讀的排最前面，其餘照最近聊過的排', () => {
        const picked = pickQuickChatTargets([c('a', 100), c('b', 300), c('c', 50, 2), c('d', 200)]);
        expect(picked.map(p => p.id)).toEqual(['c', 'b', 'd', 'a']);
    });

    it('有未讀的之間也照時間排', () => {
        const picked = pickQuickChatTargets([c('a', 100, 1), c('b', 300, 4), c('c', 500)]);
        expect(picked.map(p => p.id)).toEqual(['b', 'a', 'c']);
    });

    it('沒聊過也沒未讀的不列，最多 5 個', () => {
        const many = Array.from({ length: 9 }, (_, i) => c(`p${i}`, i * 10));
        const picked = pickQuickChatTargets([...many, c('never', null)]);
        expect(picked).toHaveLength(5);
        expect(picked.map(p => p.id)).toEqual(['p8', 'p7', 'p6', 'p5', 'p4']);
        expect(pickQuickChatTargets([c('never', null)])).toEqual([]);
    });
});

describe('dateSuspend', () => {
    it('掛起、按角色清、通知訂閱者', () => {
        let calls = 0;
        const off = dateSuspend.subscribe(() => { calls++; });
        dateSuspend.suspend({ charId: 'x', charName: 'X', cameFromChat: false });
        expect(dateSuspend.get()?.charId).toBe('x');
        dateSuspend.clear('other');
        expect(dateSuspend.get()?.charId).toBe('x');
        dateSuspend.clear('x');
        expect(dateSuspend.get()).toBeNull();
        expect(calls).toBe(2);
        off();
    });
});

describe('dateDrafts', () => {
    it('空字串就拿掉', () => {
        dateDrafts.set('x', '打到一半');
        expect(dateDrafts.get('x')).toBe('打到一半');
        dateDrafts.set('x', '');
        expect(dateDrafts.get('x')).toBe('');
    });
});

describe('dateInflight', () => {
    it('跑完（成功或失敗）就拿掉', async () => {
        let resolve!: () => void;
        const run = new Promise<void>(r => { resolve = r; });
        dateInflight.track('x', run);
        expect(dateInflight.get('x')).toBe(run);
        resolve();
        await run;
        await Promise.resolve();
        expect(dateInflight.get('x')).toBeNull();

        const failing = dateInflight.track('y', Promise.reject(new Error('boom')));
        await failing.catch(() => {});
        await Promise.resolve();
        expect(dateInflight.get('y')).toBeNull();
    });

    it('後一輪蓋過前一輪時，前一輪跑完不會把後一輪拿掉', async () => {
        let first!: () => void;
        const a = dateInflight.track('z', new Promise<void>(r => { first = r; }));
        const b = dateInflight.track('z', new Promise<void>(() => {}));
        first();
        await a;
        await Promise.resolve();
        expect(dateInflight.get('z')).toBe(b);
    });
});

describe('感知頁那一步掛著（開場離開不中止）', () => {
    const ctx = { openingMode: 'approach' as const, meetup: null, bridge: null, rejoin: false, fromEntry: true };

    it('開場寫好之前掛起：寫好了頂端那條換字，結果留著給回來時接上', async () => {
        let resolve!: (o: DatePeekOutcome) => void;
        const run = new Promise<DatePeekOutcome>(r => { resolve = r; });
        datePeekRuns.track('p1', run, new AbortController());
        dateSuspend.suspend({ charId: 'p1', charName: '煦', cameFromChat: false, phase: 'peek', peek: ctx });
        expect(suspendedDateLabel(dateSuspend.get()!)).toBe('煦 · 正在寫開場');
        resolve({ status: '開場', meta: { dateDisplaySeed: 3 } });
        await run;
        expect(dateSuspend.get()?.peekReady).toBe(true);
        expect(suspendedDateLabel(dateSuspend.get()!)).toBe('煦 · 開場寫好了');
        expect(datePeekRuns.get('p1')?.outcome?.status).toBe('開場');
        dateSuspend.clear('p1');
        datePeekRuns.forget('p1');
        expect(datePeekRuns.get('p1')).toBeNull();
    });

    it('已經寫好了才離開：掛起時直接標寫好了', () => {
        datePeekRuns.settle('p2', { status: '開場白' });
        dateSuspend.suspend({ charId: 'p2', charName: 'A', cameFromChat: false, phase: 'peek', peek: ctx });
        expect(dateSuspend.get()?.peekReady).toBe(true);
        dateSuspend.clear('p2');
    });

    it('按返回才中止；寫好了就不中止', () => {
        const abort = new AbortController();
        datePeekRuns.track('p3', new Promise(() => {}), abort);
        datePeekRuns.cancel('p3');
        expect(abort.signal.aborted).toBe(true);
        expect(datePeekRuns.get('p3')).toBeNull();
        expect(suspendedDateLabel({ charName: 'B' })).toBe('見面中 · B');
        expect(suspendedDateLabel({ charName: 'B', phase: 'peek', peekReady: true, peekFailed: true })).toBe('B · 開場沒寫成');
    });
});
