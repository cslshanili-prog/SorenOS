/**
 * 生活紀錄 App 的畫面資料（plans/life-record.md）：今天頁的卡片、月曆的點、行事曆那一行、各模組的分組與更正。
 * 只算不讀庫；給角色看的摘要在 utils/lifeRecords.ts，藥哪天該吃在 utils/medSchedule.ts。
 */
import type { BankTransaction, CalendarEvent, LifeRecord, LifeRecordModule, LifeRecordSettings, MedPlan } from '../types';
import { addDays, monthKeyOf } from './calendarView';
import { formatMoneyDisplay } from './finance';
import { roundMoney, sumMoney } from './format';
import {
    computePeriodStatus, DEFAULT_CYCLE_LENGTH, DEFAULT_PERIOD_LENGTH, getHiddenLifeModules, getPeriodIntervals, isIncomeTx,
    lifeDiffDays, weekStartOf,
} from './lifeRecords';
import { isMedPlanDue, medPostponedFrom, medTakenRecord, nextMedDay } from './medSchedule';

export interface LifeData {
    records: LifeRecord[];
    plans: MedPlan[];
    txs: BankTransaction[];
    settings: LifeRecordSettings | null;
}

/** 今天頁的排列順序 */
export const LIFE_MODULE_ORDER: readonly LifeRecordModule[] = ['med', 'period', 'expense', 'exercise'];
export const visibleLifeModules = (settings: LifeRecordSettings | null | undefined): LifeRecordModule[] => {
    const hidden = getHiddenLifeModules(settings);
    return LIFE_MODULE_ORDER.filter(m => !hidden.has(m));
};

const live = (records: LifeRecord[]): LifeRecord[] => records.filter(r => r.reviewStatus !== 'rejected');
/** 那天這個模組的紀錄（否決掉的不算） */
export const recordsOn = (records: LifeRecord[], module: LifeRecordModule, day: string): LifeRecord[] =>
    live(records).filter(r => r.module === module && r.date === day);

/** 「1月4日」 */
export const shortDay = (day: string): string => `${Number(day.slice(5, 7))}月${Number(day.slice(8, 10))}日`;

// ─── 週曆 ───
/** 這天所在的那一週，週日開頭（跟行事曆一樣） */
export const weekOf = (day: string): string[] => {
    const start = addDays(day, -new Date(`${day}T00:00:00Z`).getUTCDay());
    return Array.from({ length: 7 }, (_, i) => addDays(start, i));
};
/** 換週時停在同一個星期幾 */
export const shiftWeek = (day: string, delta: number): string => addDays(day, delta * 7);

// ─── 藥盒 ───
export interface MedRow { plan: MedPlan; taken?: LifeRecord }
export interface MedDay {
    /** 那天該吃的，照時間排 */
    due: MedRow[];
    /** 本來該吃、手動挪走的 */
    moved: { plan: MedPlan; to: string }[];
    /** 計劃外的（臨時吃的、角色代記的），還有當天不在排程裡卻打了卡的 */
    extra: LifeRecord[];
}
export const medDay = (data: Pick<LifeData, 'records' | 'plans'>, day: string, today: string): MedDay => {
    const todays = recordsOn(data.records, 'med', day);
    const due = data.plans
        .filter(p => isMedPlanDue(p, day, data.records, today))
        .sort((a, b) => a.time.localeCompare(b.time))
        .map(plan => ({ plan, taken: medTakenRecord(plan, todays, day) }));
    const counted = new Set(due.map(d => d.taken?.id).filter(Boolean));
    return {
        due,
        moved: data.plans.flatMap(plan => {
            const to = medPostponedFrom(plan, day);
            return to && !due.some(d => d.plan.id === plan.id) ? [{ plan, to }] : [];
        }),
        extra: todays.filter(r => !counted.has(r.id)),
    };
};

// ─── 生理期 ───
export interface PeriodCycle {
    startId: string;
    endId?: string;
    start: string;
    /** 沒記結束的是算出來的（到今天或自動收口） */
    end: string;
    days: number;
    /** 還在進行中 */
    ongoing: boolean;
    /** 沒記結束、已經自動收口 */
    autoClosed: boolean;
    /** 跟上一次開始隔幾天 */
    gap?: number;
    note?: string;
}

/** 每一次經期，最近的在前 */
export const periodCycles = (records: LifeRecord[], settings: LifeRecordSettings | null, today: string): PeriodCycle[] => {
    const byId = new Map(records.map(r => [r.id, r]));
    const status = computePeriodStatus(records, settings, today);
    const list = getPeriodIntervals(records, today);
    return list.map((iv, i): PeriodCycle => {
        const ongoing = !iv.endId && status.inPeriod && status.lastStart === iv.start;
        return {
            startId: iv.startId, endId: iv.endId, start: iv.start, end: iv.end,
            days: lifeDiffDays(iv.start, iv.end) + 1,
            ongoing, autoClosed: !iv.endId && !ongoing,
            gap: i > 0 ? lifeDiffDays(list[i - 1].start, iv.start) : undefined,
            note: byId.get(iv.startId)?.payload.note || undefined,
        };
    }).reverse();
};

/** 平均隔幾天、平均幾天（至少兩次才算得出間隔；只看最近六次，差太遠的那次多半是中間漏記） */
export const periodAverages = (cycles: PeriodCycle[]): { cycle?: number; length?: number } => {
    const recent = cycles.slice(0, 6);
    const avg = (ns: number[]) => (ns.length ? Math.round(ns.reduce((a, b) => a + b, 0) / ns.length) : undefined);
    return {
        cycle: avg(recent.map(c => c.gap).filter((g): g is number => !!g && g >= 15 && g <= 60)),
        length: avg(recent.filter(c => c.endId).map(c => c.days)),
    };
};

export type CycleEdit =
    | { ok: false; error: string }
    | { ok: true; save: LifeRecord[]; remove: string[] };

/**
 * 更正（或補記）一次經期：給開始和結束日，算出要存、要刪哪幾筆。end 是 null＝還沒結束。
 * 只碰組成這一次的那幾筆；跟別次重疊就不給存。
 */
export const planCycleEdit = (
    records: LifeRecord[],
    input: { startId?: string; start: string; end: string | null; note?: string },
    ctx: { today: string; now: number; newId: (prefix: string) => string },
): CycleEdit => {
    const { start, end } = input;
    if (!start) return { ok: false, error: '先選開始那天' };
    if (start > ctx.today || (end && end > ctx.today)) return { ok: false, error: '還沒到的日子不能記' };
    if (end && end < start) return { ok: false, error: '結束那天要在開始之後' };
    const intervals = getPeriodIntervals(records, ctx.today);
    const mine = intervals.find(iv => iv.startId === input.startId);
    const others = intervals.filter(iv => iv !== mine);
    const clash = others.find(iv => {
        // 沒記結束的那次只認開始那天：新的一次開始了，它自己會收口
        const otherEnd = iv.endId ? iv.end : iv.start;
        return start <= otherEnd && (end ?? start) >= iv.start;
    });
    if (clash) return { ok: false, error: `跟 ${shortDay(clash.start)} 開始的那次重疊了` };

    const evts = live(records).filter(r => r.module === 'period');
    const old = input.startId ? evts.find(r => r.id === input.startId) : undefined;
    const note = input.note?.trim();
    const { note: _old, ...payload } = old?.payload || {};
    const startRec: LifeRecord = {
        ...(old || { id: ctx.newId('life'), module: 'period', kind: 'start', timestamp: ctx.now, recordedBy: 'user', payload: {} }),
        date: start, reviewStatus: 'confirmed', payload: { ...payload, ...(note ? { note } : {}) },
    } as LifeRecord;

    // 這一次的結束：原本那筆，加上新舊範圍裡多出來的（重複記的結束不清掉，拿掉一筆會換下一筆頂上）
    const within = (from: string) => {
        const next = others.map(iv => iv.start).filter(s => s > from).sort()[0];
        return (r: LifeRecord) => r.date >= from && (!next || r.date < next);
    };
    const inNew = within(start);
    const inOld = mine ? within(mine.start) : () => false;
    const ends = evts.filter(r => r.kind === 'end' && (inNew(r) || inOld(r)));
    const keep = end ? ends.find(r => r.id === mine?.endId) || ends[0] : undefined;
    const save = [startRec];
    if (end) {
        save.push({
            ...(keep || { id: ctx.newId('life'), module: 'period', kind: 'end', timestamp: ctx.now, recordedBy: 'user', payload: {} }),
            date: end, reviewStatus: 'confirmed',
            // 同一天開始又結束時照時間戳排先後
            timestamp: Math.max(keep?.timestamp ?? ctx.now, startRec.timestamp + 1),
        } as LifeRecord);
    }
    return { ok: true, save, remove: ends.filter(r => r.id !== keep?.id).map(r => r.id) };
};

/** 刪掉整次：開始、結束，和夾在中間多記的結束 */
export const cycleRecordIds = (records: LifeRecord[], startId: string, today: string): string[] => {
    const intervals = getPeriodIntervals(records, today);
    const i = intervals.findIndex(iv => iv.startId === startId);
    if (i < 0) return [];
    const next = intervals[i + 1]?.start;
    return [startId, ...live(records)
        .filter(r => r.module === 'period' && r.kind === 'end' && r.date >= intervals[i].start && (!next || r.date < next))
        .map(r => r.id)];
};

// ─── 記帳 ───
export interface LedgerDay { day: string; spent: number; earned: number; items: BankTransaction[] }
export interface LedgerMonth { spent: number; earned: number; days: LedgerDay[] }
const totals = (items: BankTransaction[]) => ({
    spent: sumMoney(items.filter(t => !isIncomeTx(t)).map(t => t.amount)),
    earned: sumMoney(items.filter(isIncomeTx).map(t => t.amount)),
});
export const ledgerMonth = (txs: BankTransaction[], monthKey: string): LedgerMonth => {
    const byDay = new Map<string, BankTransaction[]>();
    for (const t of txs) {
        if (!(t.dateStr || '').startsWith(monthKey)) continue;
        byDay.set(t.dateStr, [...(byDay.get(t.dateStr) || []), t]);
    }
    const days = [...byDay.entries()]
        .sort((a, b) => b[0].localeCompare(a[0]))
        .map(([day, items]) => ({ day, ...totals(items), items: [...items].sort((a, b) => (b.timestamp || 0) - (a.timestamp || 0)) }));
    return { spent: sumMoney(days.map(d => d.spent)), earned: sumMoney(days.map(d => d.earned)), days };
};
export const ledgerDay = (txs: BankTransaction[], day: string): LedgerDay => {
    const items = txs.filter(t => t.dateStr === day).sort((a, b) => (b.timestamp || 0) - (a.timestamp || 0));
    return { day, ...totals(items), items };
};
/** 改一筆流水時，角色代記留下的那筆紀錄（卡片、給角色看的）也跟著改 */
export const mirrorOfTx = (records: LifeRecord[], txId: string): LifeRecord | undefined => records.find(r => r.bankTxId === txId);
export const syncTxMirror = (mirror: LifeRecord, tx: BankTransaction): LifeRecord => ({
    ...mirror, date: tx.dateStr, kind: isIncomeTx(tx) ? 'income' : 'expense', reviewStatus: 'confirmed',
    payload: { ...mirror.payload, amount: tx.amount, note: tx.note },
});

// ─── 鍛鍊 ───
export type ExerciseFavorite = NonNullable<LifeRecordSettings['exerciseFavorites']>[number];
const sameFavorite = (a: ExerciseFavorite, b: ExerciseFavorite): boolean =>
    a.activity.trim() === b.activity.trim() && (a.duration || '').trim() === (b.duration || '').trim();
export const isFavorite = (settings: LifeRecordSettings | null, f: ExerciseFavorite): boolean =>
    !!settings?.exerciseFavorites?.some(x => sameFavorite(x, f));
/** 收進常用／拿掉 */
export const toggleFavorite = (settings: LifeRecordSettings | null, f: ExerciseFavorite): ExerciseFavorite[] => {
    const list = settings?.exerciseFavorites || [];
    if (list.some(x => sameFavorite(x, f))) return list.filter(x => !sameFavorite(x, f));
    const duration = f.duration?.trim();
    return [...list, { activity: f.activity.trim(), ...(duration ? { duration } : {}) }];
};
export const exerciseLabel = (r: Pick<LifeRecord, 'payload'>): string =>
    `${r.payload.activity || '運動'}${r.payload.duration ? ` ${r.payload.duration}` : ''}`;
/** 這天所在的那週（週一起算，跟每週目標、給角色看的一致） */
export const exerciseWeek = (records: LifeRecord[], day: string): { date: string; label: string; done: boolean }[] => {
    const start = weekStartOf(day);
    const done = new Set(live(records).filter(r => r.module === 'exercise').map(r => r.date));
    return ['一', '二', '三', '四', '五', '六', '日'].map((label, i) => ({ date: addDays(start, i), label, done: done.has(addDays(start, i)) }));
};
export const exerciseWeekCount = (records: LifeRecord[], day: string): number => {
    const start = weekStartOf(day);
    const end = addDays(start, 6);
    return live(records).filter(r => r.module === 'exercise' && r.date >= start && r.date <= end).length;
};

// ─── 月曆的點 ───
export type PeriodShade = 'period' | 'predicted' | 'ovulation';
export interface DayMark { modules: LifeRecordModule[]; period?: PeriodShade }
/** 一次算好一段日子（月格子 42 天）：每天有哪幾個模組、是不是經期／預測 */
export const lifeMarks = (data: LifeData, days: readonly string[], today: string): Map<string, DayMark> => {
    const show = new Set(visibleLifeModules(data.settings));
    const has = new Map<string, Set<LifeRecordModule>>();
    const add = (day: string, m: LifeRecordModule) => {
        if (!show.has(m)) return;
        has.set(day, (has.get(day) || new Set()).add(m));
    };
    for (const r of live(data.records)) if (r.module === 'med' || r.module === 'exercise' || r.module === 'period') add(r.date, r.module);
    for (const t of data.txs) add(t.dateStr, 'expense');
    const shade = new Map<string, PeriodShade>();
    if (show.has('period')) {
        const fill = (from: string, to: string, v: PeriodShade) => {
            for (let d = from; d <= to; d = addDays(d, 1)) if (!shade.has(d)) shade.set(d, v);
        };
        for (const iv of getPeriodIntervals(data.records, today)) fill(iv.start, iv.end, 'period');
        for (const p of predictedPeriods(data.records, data.settings, today, days[days.length - 1])) {
            fill(p.start, p.end, 'predicted');
            fill(p.ovulationStart, p.ovulationEnd, 'ovulation');
        }
    }
    return new Map(days.map(d => [d, {
        modules: LIFE_MODULE_ORDER.filter(m => has.get(d)?.has(m)),
        ...(shade.has(d) ? { period: shade.get(d) } : {}),
    }]));
};

/** 之後幾次預測：從最近一次照週期一直往後推到 until；整段都過去了的不列 */
export const predictedPeriods = (
    records: LifeRecord[], settings: LifeRecordSettings | null, today: string, until: string,
): { start: string; end: string; ovulationStart: string; ovulationEnd: string }[] => {
    const st = computePeriodStatus(records, settings, today);
    if (!st.lastStart) return [];
    const cycle = settings?.cycleLength || DEFAULT_CYCLE_LENGTH;
    const length = settings?.periodLength || DEFAULT_PERIOD_LENGTH;
    const out: { start: string; end: string; ovulationStart: string; ovulationEnd: string }[] = [];
    for (let i = 1; i <= 24; i++) {
        const start = addDays(st.lastStart, cycle * i);
        const ovulation = addDays(start, -14);
        if (addDays(ovulation, -5) > until) break;
        if (addDays(start, length - 1) < today) continue;
        out.push({ start, end: addDays(start, length - 1), ovulationStart: addDays(ovulation, -5), ovulationEnd: addDays(ovulation, 1) });
    }
    return out;
};

// ─── 今天頁的卡片 ───
export interface LifeCard { module: LifeRecordModule; value: string; sub: string }

const medCard = (data: LifeData, day: string, today: string): Omit<LifeCard, 'module'> => {
    const { due, extra, moved } = medDay(data, day, today);
    if (!due.length) {
        if (extra.length) return { value: `${extra.length} 次`, sub: extra.map(r => r.payload.name).join('、') };
        if (!data.plans.some(p => p.enabled)) return { value: '沒有計劃', sub: '按 ＋ 放進藥盒' };
        const next = data.plans.map(p => nextMedDay(p, addDays(day, 1), data.records, today)).filter((d): d is string => !!d).sort()[0];
        return { value: '不用吃', sub: moved.length ? `順延到 ${shortDay(moved[0].to)}` : next ? `下次 ${shortDay(next)}` : '' };
    }
    if (day > today) return { value: `${due.length} 種`, sub: due.map(d => d.plan.name).join('、') };
    const left = due.filter(d => !d.taken);
    return {
        value: `${due.length - left.length} / ${due.length}`,
        sub: !left.length ? '都吃了' : day === today ? `${left[0].plan.time} ${left[0].plan.name}` : `沒打卡：${left.map(d => d.plan.name).join('、')}`,
    };
};

const periodCard = (data: LifeData, day: string, today: string): Omit<LifeCard, 'module'> => {
    const iv = getPeriodIntervals(data.records, today).find(x => x.start <= day && day <= x.end);
    if (iv) return { value: `第 ${lifeDiffDays(iv.start, day) + 1} 天`, sub: iv.endId && iv.end === day ? '這天結束' : `${shortDay(iv.start)}開始` };
    const st = computePeriodStatus(data.records, data.settings, day < today ? day : today);
    if (!st.lastStart || !st.nextPredicted) return { value: '還沒記', sub: '來了按 ＋' };
    if (day > today) {
        const hit = predictedPeriods(data.records, data.settings, today, day).find(p => p.start <= day && day <= p.end);
        if (hit) return { value: '預測經期', sub: `${shortDay(hit.start)}左右開始` };
        const next = predictedPeriods(data.records, data.settings, today, addDays(day, 120)).find(p => p.start > day);
        return next ? { value: `再 ${lifeDiffDays(day, next.start)} 天`, sub: `預測 ${shortDay(next.start)}` } : { value: '不在經期', sub: '' };
    }
    if (day < today) return { value: '不在經期', sub: `上次 ${shortDay(st.lastStart)}` };
    const left = lifeDiffDays(day, st.nextPredicted);
    return left > 0 ? { value: `還有 ${left} 天`, sub: `預測 ${shortDay(st.nextPredicted)}` }
        : left === 0 ? { value: '預測就是今天', sub: '來了按 ＋' }
        : { value: `晚了 ${-left} 天`, sub: `預測 ${shortDay(st.nextPredicted)}` };
};

const expenseCard = (data: LifeData, day: string): Omit<LifeCard, 'module'> => {
    const d = ledgerDay(data.txs, day);
    const m = ledgerMonth(data.txs, monthKeyOf(day));
    return {
        value: formatMoneyDisplay(d.spent),
        sub: [d.earned ? `收入 ${formatMoneyDisplay(d.earned)}` : '', `${Number(day.slice(5, 7))} 月 ${formatMoneyDisplay(m.spent)}`].filter(Boolean).join(' · '),
    };
};

const exerciseCard = (data: LifeData, day: string): Omit<LifeCard, 'module'> => {
    const n = exerciseWeekCount(data.records, day);
    const goal = data.settings?.exerciseWeeklyGoal;
    const todays = recordsOn(data.records, 'exercise', day);
    return {
        value: goal ? `${n} / ${goal} 次` : `${n} 次`,
        sub: todays.length ? todays.map(exerciseLabel).join('、') : goal ? '這週目標' : '這週',
    };
};

export const lifeCards = (data: LifeData, day: string, today: string): LifeCard[] =>
    visibleLifeModules(data.settings).map(module => ({
        module,
        ...(module === 'med' ? medCard(data, day, today)
            : module === 'period' ? periodCard(data, day, today)
            : module === 'expense' ? expenseCard(data, day)
            : exerciseCard(data, day)),
    }));

// ─── 行事曆那一行 ───
/** 「第 2 天 · 藥 1 / 2 · $185」；那天什麼都沒有回空字串 */
export const lifeDayLine = (data: LifeData, day: string, today: string): string => {
    const show = new Set(visibleLifeModules(data.settings));
    const parts: string[] = [];
    if (show.has('med')) {
        const { due, extra } = medDay(data, day, today);
        if (due.length) parts.push(day > today ? `藥 ${due.length} 種` : `藥 ${due.filter(d => d.taken).length} / ${due.length}`);
        else if (extra.length) parts.push(`藥 ${extra.map(r => r.payload.name).join('、')}`);
    }
    if (show.has('period')) {
        const iv = getPeriodIntervals(data.records, today).find(x => x.start <= day && day <= x.end);
        if (iv) parts.push(`生理期第 ${lifeDiffDays(iv.start, day) + 1} 天`);
        else if (day > today && predictedPeriods(data.records, data.settings, today, day).some(p => p.start <= day && day <= p.end)) parts.push('預測經期');
    }
    if (show.has('expense')) {
        const d = ledgerDay(data.txs, day);
        if (d.spent) parts.push(formatMoneyDisplay(d.spent));
        if (d.earned) parts.push(`收入 ${formatMoneyDisplay(d.earned)}`);
    }
    if (show.has('exercise')) parts.push(...recordsOn(data.records, 'exercise', day).map(exerciseLabel));
    return parts.join(' · ');
};
/** 行事曆要不要放那一行 */
export const calendarRowOn = (settings: LifeRecordSettings | null | undefined): boolean =>
    !settings?.calendarRowHidden && visibleLifeModules(settings).length > 0;

// ─── 今天的待辦（讀行事曆的，不另外存） ───
/** 那天的待辦（每張身份卡的都算，都是你）；是今天的話，過期還沒做的也列出來 */
export const todosForDay = (events: CalendarEvent[], day: string, today: string): CalendarEvent[] =>
    events
        .filter(e => e.owner.kind === 'persona' && e.kind === 'todo' && !!e.start)
        .filter(e => {
            const due = e.start.slice(0, 10);
            return due === day || (day === today && due < today && !e.done);
        })
        .sort((a, b) => Number(!!a.done) - Number(!!b.done) || a.start.localeCompare(b.start));

/** 「38」「1,200」「12.5元」→ 數字；讀不出來或不是正數回 null */
export const parseAmount = (text: string): number | null => {
    const n = Number(text.replace(/[,，\s$＄元]/g, ''));
    return text.trim() && Number.isFinite(n) && n > 0 ? roundMoney(n) : null;
};
