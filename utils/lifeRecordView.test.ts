import { describe, expect, it } from 'vitest';
import type { BankTransaction, CalendarEvent, LifeRecord, LifeRecordModule, MedPlan } from '../types';
import {
    cycleRecordIds, ledgerMonth, lifeCards, lifeDayLine, lifeMarks, medDay, parseAmount, periodAverages, periodCycles, planCycleEdit,
    syncTxMirror, todosForDay, toggleFavorite, weekOf, type LifeData,
} from './lifeRecordView';
import { canPostponeMed, isMedPlanDue, nextMedDay, postponeMed, undoPostponeMed } from './medSchedule';

let seq = 0;
const rec = (module: LifeRecordModule, kind: string, date: string, payload: Record<string, unknown> = {}, extra: Partial<LifeRecord> = {}): LifeRecord => ({
    id: `r${++seq}`, module, kind, date, timestamp: Date.parse(`${date}T08:00:00Z`), payload, recordedBy: 'user', reviewStatus: 'confirmed', ...extra,
} as LifeRecord);
const plan = (extra: Partial<MedPlan> = {}): MedPlan => ({
    id: 'p1', name: '維他命 D', time: '21:00', enabled: true, createdAt: 0, intervalDays: 2, startDate: '2027-01-01', ...extra,
});
const tx = (amount: number, dateStr: string, extra: Partial<BankTransaction> = {}): BankTransaction => ({
    id: `t${++seq}`, amount, category: 'general', note: '午餐', timestamp: Date.parse(`${dateStr}T04:00:00Z`), dateStr, ...extra,
});
const data = (extra: Partial<LifeData> = {}): LifeData => ({ records: [], plans: [], txs: [], settings: null, ...extra });
const dueDays = (p: MedPlan, records: LifeRecord[], today: string, n = 10) =>
    Array.from({ length: n }, (_, i) => `2027-01-${String(i + 1).padStart(2, '0')}`).filter(d => isMedPlanDue(p, d, records, today));

describe('藥盒：哪天該吃', () => {
    it('沒有順延：照間隔數，每天的每天', () => {
        expect(dueDays(plan(), [], '2027-01-10')).toEqual(['2027-01-01', '2027-01-03', '2027-01-05', '2027-01-07', '2027-01-09']);
        expect(dueDays(plan({ intervalDays: 1 }), [], '2027-01-10')).toHaveLength(10);
    });

    it('手動順延一天：那天不用吃，之後照新的那天往下算；取消就回到原樣', () => {
        const moved = postponeMed(plan(), '2027-01-03');
        expect(dueDays(moved, [], '2027-01-03', 9)).toEqual(['2027-01-01', '2027-01-04', '2027-01-06', '2027-01-08']);
        // 隔天又順延：併在同一筆
        const again = postponeMed(moved, '2027-01-04');
        expect(again.postpones).toEqual([{ from: '2027-01-03', to: '2027-01-05' }]);
        expect(undoPostponeMed(again, '2027-01-03')).toEqual(plan());
    });

    it('順延的那次後來補打卡在原本那天：照原本那天算', () => {
        const moved = postponeMed(plan(), '2027-01-03');
        expect(dueDays(moved, [rec('med', 'taken', '2027-01-03', { planId: 'p1', name: '維他命 D' })], '2027-01-05', 6)).toEqual(['2027-01-01', '2027-01-03', '2027-01-05']);
    });

    it('療程順延：天數不變，結束日往後', () => {
        const course = plan({ planKind: 'course', endDate: '2027-01-05' });
        expect(dueDays(course, [], '2027-01-01')).toEqual(['2027-01-01', '2027-01-03', '2027-01-05']);
        expect(dueDays(postponeMed(course, '2027-01-03'), [], '2027-01-03')).toEqual(['2027-01-01', '2027-01-04', '2027-01-06']);
    });

    it('沒打卡自動順延：每天都再問，吃了那天起重新算；開關打開以前的不回頭算', () => {
        const auto = plan({ autoPostponeSince: '2027-01-03' });
        // 1 號在打開之前，不算漏；3、4 號沒吃，5 號是今天
        expect(dueDays(auto, [], '2027-01-05', 7)).toEqual(['2027-01-01', '2027-01-03', '2027-01-04', '2027-01-05', '2027-01-07']);
        const took = [rec('med', 'taken', '2027-01-04', { planId: 'p1', name: '維他命 D' })];
        expect(dueDays(auto, took, '2027-01-05', 8)).toEqual(['2027-01-01', '2027-01-03', '2027-01-04', '2027-01-06', '2027-01-08']);
        expect(nextMedDay(auto, '2027-01-05', took, '2027-01-05')).toBe('2027-01-06');
    });

    it('能不能順延：每天吃的、不用吃的、吃過的都不行', () => {
        expect(canPostponeMed(plan(), '2027-01-03', [], '2027-01-03')).toBe(true);
        expect(canPostponeMed(plan(), '2027-01-02', [], '2027-01-02')).toBe(false);
        expect(canPostponeMed(plan({ intervalDays: 1 }), '2027-01-03', [], '2027-01-03')).toBe(false);
        expect(canPostponeMed(plan(), '2027-01-03', [rec('med', 'taken', '2027-01-03', { planId: 'p1', name: 'x' })], '2027-01-03')).toBe(false);
    });

    it('一天的清單：同名兩個計劃各算各的，計劃外的另外列', () => {
        const am = plan({ id: 'am', time: '08:00', intervalDays: 1 });
        const pm = plan({ id: 'pm', time: '20:00', intervalDays: 1 });
        const records = [rec('med', 'taken', '2027-01-02', { planId: 'am', name: '維他命 D' }), rec('med', 'taken', '2027-01-02', { name: '止痛藥' })];
        const d = medDay({ records, plans: [pm, am] }, '2027-01-02', '2027-01-02');
        expect(d.due.map(x => [x.plan.id, !!x.taken])).toEqual([['am', true], ['pm', false]]);
        expect(d.extra.map(r => r.payload.name)).toEqual(['止痛藥']);
    });
});

describe('生理期更正', () => {
    const ctx = { today: '2027-01-20', now: Date.parse('2027-01-20T10:00:00Z'), newId: (p: string) => `${p}-new${++seq}` };
    const apply = (records: LifeRecord[], edit: ReturnType<typeof planCycleEdit>) => {
        if (!edit.ok) throw new Error(edit.error);
        const ids = new Set([...edit.remove, ...edit.save.map(r => r.id)]);
        return [...records.filter(r => !ids.has(r.id)), ...edit.save];
    };
    const two = () => [rec('period', 'start', '2026-12-01'), rec('period', 'end', '2026-12-05'), rec('period', 'start', '2027-01-02'), rec('period', 'end', '2027-01-06')];

    it('改日期：改的是原本那兩筆，別次不動', () => {
        const records = two();
        const next = apply(records, planCycleEdit(records, { startId: records[2].id, start: '2027-01-01', end: '2027-01-07' }, ctx));
        expect(next).toHaveLength(4);
        expect(periodCycles(next, null, ctx.today).map(c => [c.start, c.end])).toEqual([['2027-01-01', '2027-01-07'], ['2026-12-01', '2026-12-05']]);
    });

    it('拿掉結束＝還沒結束；多記的結束也一起清，不會換它頂上', () => {
        const records = [...two(), rec('period', 'end', '2027-01-08')];
        const next = apply(records, planCycleEdit(records, { startId: records[2].id, start: '2027-01-15', end: null }, ctx));
        const [latest] = periodCycles(next, null, ctx.today);
        expect(latest).toMatchObject({ start: '2027-01-15', ongoing: true, endId: undefined });
    });

    it('整次搬到更早：舊的結束不會留在原地', () => {
        const records = two();
        const next = apply(records, planCycleEdit(records, { startId: records[2].id, start: '2026-11-01', end: '2026-11-04' }, ctx));
        expect(periodCycles(next, null, ctx.today).map(c => c.start)).toEqual(['2026-12-01', '2026-11-01']);
        expect(next.some(r => r.date === '2027-01-06')).toBe(false);
    });

    it('補記以前的一次、同一天開始又結束', () => {
        const records = two();
        const next = apply(records, planCycleEdit(records, { start: '2026-11-03', end: '2026-11-03' }, ctx));
        expect(periodCycles(next, null, ctx.today).map(c => [c.start, c.days])).toEqual([['2027-01-02', 5], ['2026-12-01', 5], ['2026-11-03', 1]]);
    });

    it('擋：跟別次重疊、未來、結束早於開始', () => {
        const records = two();
        expect(planCycleEdit(records, { start: '2026-12-04', end: '2026-12-08' }, ctx)).toMatchObject({ ok: false });
        expect(planCycleEdit(records, { start: '2027-01-21', end: null }, ctx)).toMatchObject({ ok: false });
        expect(planCycleEdit(records, { start: '2026-11-04', end: '2026-11-02' }, ctx)).toMatchObject({ ok: false });
    });

    it('刪掉一次：開始、結束都刪，別次還在', () => {
        const records = two();
        expect(cycleRecordIds(records, records[0].id, ctx.today).sort()).toEqual([records[0].id, records[1].id].sort());
    });

    it('平均：隔幾天、幾天', () => {
        expect(periodAverages(periodCycles(two(), null, ctx.today))).toEqual({ cycle: 32, length: 5 });
    });
});

describe('記帳與鍛鍊', () => {
    it('收入和支出分開算，照天分組、最近的在前', () => {
        const m = ledgerMonth([tx(100, '2027-01-02'), tx(85, '2027-01-02'), tx(3000, '2027-01-01', { kind: 'income' }), tx(9, '2026-12-31')], '2027-01');
        expect([m.spent, m.earned]).toEqual([185, 3000]);
        expect(m.days.map(d => [d.day, d.spent, d.earned])).toEqual([['2027-01-02', 185, 0], ['2027-01-01', 0, 3000]]);
    });
    it('改流水時角色代記那筆跟著改', () => {
        const mirror = rec('expense', 'expense', '2027-01-01', { amount: 10, note: 'a' }, { bankTxId: 'x', reviewStatus: 'active', recordedBy: 'c1' });
        expect(syncTxMirror(mirror, tx(20, '2027-01-02', { id: 'x', note: 'b', kind: 'income' }))).toMatchObject({
            date: '2027-01-02', kind: 'income', reviewStatus: 'confirmed', recordedBy: 'c1', payload: { amount: 20, note: 'b' },
        });
    });
    it('金額讀得懂逗號和符號，不收零和亂打', () => {
        expect([parseAmount('1,200'), parseAmount('$12.345'), parseAmount('0'), parseAmount('abc'), parseAmount('')]).toEqual([1200, 12.35, null, null, null]);
    });
    it('常用項目：收、拿掉，認項目＋時長', () => {
        const one = toggleFavorite(null, { activity: '跑步 ', duration: '30 分鐘' });
        expect(one).toEqual([{ activity: '跑步', duration: '30 分鐘' }]);
        const two = toggleFavorite({ id: 'main', exerciseFavorites: one }, { activity: '跑步' });
        expect(two).toHaveLength(2);
        expect(toggleFavorite({ id: 'main', exerciseFavorites: two }, { activity: '跑步', duration: '30 分鐘' })).toEqual([{ activity: '跑步' }]);
    });
});

describe('今天頁、月曆、行事曆那一行', () => {
    const today = '2027-01-02';
    const full = data({
        plans: [plan({ id: 'a', name: '葉酸', time: '08:00', intervalDays: 1 }), plan({ id: 'b', time: '21:00', intervalDays: 1 })],
        records: [
            rec('med', 'taken', today, { planId: 'a', name: '葉酸' }),
            rec('period', 'start', '2026-12-14'), rec('period', 'end', '2026-12-18'),
            rec('exercise', 'session', '2026-12-29', { activity: '瑜伽' }), rec('exercise', 'session', today, { activity: '跑步', duration: '30 分鐘' }),
        ],
        txs: [tx(185, today), tx(455, '2027-01-01')],
        settings: { id: 'main', exerciseWeeklyGoal: 3 },
    });

    it('卡片照示意圖：藥 1 / 2、還有 9 天、$185、2 / 3 次', () => {
        expect(lifeCards(full, today, today)).toEqual([
            { module: 'med', value: '1 / 2', sub: '21:00 維他命 D' },
            { module: 'period', value: '還有 9 天', sub: '預測 1月11日' },
            { module: 'expense', value: '$185', sub: '1 月 $640' },
            { module: 'exercise', value: '2 / 3 次', sub: '跑步 30 分鐘' },
        ]);
    });
    it('行事曆那一行；沒紀錄是空的，未來列要吃的藥和預測', () => {
        expect(lifeDayLine(full, today, today)).toBe('藥 1 / 2 · $185 · 跑步 30 分鐘');
        expect(lifeDayLine(full, '2026-12-25', today)).toBe('');
        expect(lifeDayLine(full, '2027-01-11', today)).toBe('藥 2 種 · 預測經期');
    });
    it('關掉的模組哪裡都不出現', () => {
        const hidden = { ...full, settings: { ...full.settings!, hiddenModules: ['expense', 'period'] as LifeRecordModule[] } };
        expect(lifeCards(hidden, today, today).map(c => c.module)).toEqual(['med', 'exercise']);
        expect(lifeDayLine(hidden, today, today)).toBe('藥 1 / 2 · 跑步 30 分鐘');
        const mark = lifeMarks(hidden, [today, '2026-12-14'], today);
        expect(mark.get(today)).toEqual({ modules: ['med', 'exercise'] });
        expect(mark.get('2026-12-14')).toEqual({ modules: [] });
    });
    it('月曆：打點、經期、預測、排卵期', () => {
        const mark = lifeMarks(full, ['2026-12-14', '2026-12-16', '2026-12-28', '2027-01-02', '2027-01-12'], today);
        expect(mark.get('2026-12-16')).toEqual({ modules: [], period: 'period' });
        expect(mark.get('2026-12-28')?.period).toBe('ovulation');
        expect(mark.get(today)?.modules).toEqual(['med', 'expense', 'exercise']);
        expect(mark.get('2027-01-12')?.period).toBe('predicted');
    });
    it('否決掉的紀錄不算', () => {
        const d = data({ records: [rec('exercise', 'session', today, { activity: '跑步' }, { reviewStatus: 'rejected' })] });
        expect(lifeDayLine(d, today, today)).toBe('');
    });
    it('週曆從週日開始', () => expect(weekOf(today)).toEqual(['2026-12-27', '2026-12-28', '2026-12-29', '2026-12-30', '2026-12-31', '2027-01-01', '2027-01-02']));

    it('待辦讀行事曆：自己的、當天的，今天另外帶過期沒做的', () => {
        const me = { kind: 'persona' as const, id: 'me' };
        const todo = (title: string, start: string, extra: Partial<CalendarEvent> = {}): CalendarEvent => ({
            id: title, owner: me, title, start, kind: 'todo', source: 'user', createdAt: 0, updatedAt: 0, ...extra,
        });
        const events = [todo('寄包裹', today), todo('過期', '2026-12-30'), todo('做過的舊事', '2026-12-30', { done: true }), todo('別人的', today, { owner: { kind: 'char', id: 'c' } }),
            todo('回診', today, { done: true }), todo('會議', today, { kind: 'event' })];
        expect(todosForDay(events, today, today).map(e => e.title)).toEqual(['過期', '寄包裹', '回診']);
        expect(todosForDay(events, '2026-12-30', today).map(e => e.title)).toEqual(['過期', '做過的舊事']);
    });
});
