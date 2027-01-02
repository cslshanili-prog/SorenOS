/** 生理期（plans/life-record.md 第 5 節）：現在第幾天、預測、每一次都能更正；算法在 utils/lifeRecords.ts 和 lifeRecordView.ts */
import React, { useState } from 'react';
import { computePeriodStatus, DEFAULT_CYCLE_LENGTH, DEFAULT_PERIOD_LENGTH } from '../../utils/lifeRecords';
import { addDays } from '../../utils/calendarView';
import { cycleRecordIds, periodAverages, periodCycles, planCycleEdit, shortDay, type PeriodCycle } from '../../utils/lifeRecordView';
import { AddButton, byWhom, Card, DeleteBlock, Empty, Field, lifeField, LIFE_LINE, LIFE_SUB, LIFE_THEMES, LifePage, RecordRow, SaveButton, Toggle } from './lifeUi';
import { newLifeId, type LifeStore } from './useLifeRecords';

const T = LIFE_THEMES.period;
const withYear = (day: string, today: string): string => (day.slice(0, 4) === today.slice(0, 4) ? '' : `${Number(day.slice(0, 4))}年`) + shortDay(day);

/** 天數：打完離開那格才存；超出範圍就退回原本的 */
const DaysInput: React.FC<{ label: string; value: number; min: number; max: number; onSave: (n: number) => void }> = ({ label, value, min, max, onSave }) => {
    const [draft, setDraft] = useState<string | null>(null);
    const commit = () => {
        const n = Math.floor(Number(draft));
        if (draft !== null && draft.trim() && n >= min && n <= max && n !== value) onSave(n);
        setDraft(null);
    };
    return (
        <label className="flex items-center justify-between gap-2 py-1 text-[14px]">{label}
            <span className="flex items-center gap-2"><input inputMode="numeric" value={draft ?? String(value)} onChange={e => setDraft(e.target.value.replace(/\D/g, ''))} onBlur={commit} onKeyDown={e => { if (e.key === 'Enter') e.currentTarget.blur(); }} className="h-10 w-16 rounded-xl border bg-white text-center text-[15px] outline-none" style={{ borderColor: LIFE_LINE }} />天</span>
        </label>
    );
};

export const LifePeriodPage: React.FC<{ store: LifeStore; onBack: () => void; onEdit: (c: PeriodCycle | null, opts?: { ending?: boolean; today?: boolean }) => void }> = ({ store, onBack, onEdit }) => {
    const { data, today, saveSettings } = store;
    const st = computePeriodStatus(data.records, data.settings, today);
    const cycles = periodCycles(data.records, data.settings, today);
    const avg = periodAverages(cycles);
    const cycleLength = data.settings?.cycleLength || DEFAULT_CYCLE_LENGTH;
    const periodLength = data.settings?.periodLength || DEFAULT_PERIOD_LENGTH;
    const left = st.daysUntilNext ?? 0;
    const current = cycles.find(c => c.ongoing);
    const usable = (avg.cycle && avg.cycle !== cycleLength) || (avg.length && avg.length !== periodLength);
    return (
        <LifePage title="生理期" onBack={onBack}>
            <section className="rounded-[1.5rem] border p-5 text-center" style={{ background: T.tint, borderColor: T.line }}>
                <div className="text-[26px] font-medium leading-tight">{st.inPeriod ? `第 ${st.dayN} 天` : !st.lastStart ? '還沒有紀錄' : left > 0 ? `還有 ${left} 天` : left === 0 ? '預測就是今天' : `晚了 ${-left} 天`}</div>
                <div className="mt-1.5 text-[12px] leading-relaxed" style={{ color: LIFE_SUB }}>
                    {st.inPeriod ? `${shortDay(st.lastStart!)}開始，對自己好一點。` : !st.lastStart ? '來了就按下面記一筆，以前的也能補。' : `預測下次 ${shortDay(st.nextPredicted!)}，上次是 ${shortDay(st.lastStart)}。`}
                    {!st.inPeriod && st.ovulationEnd && st.ovulationEnd >= today && <><br />估算的排卵期 {shortDay(st.ovulationStart!)}到{shortDay(st.ovulationEnd)}。照日曆推算，只供參考。</>}
                </div>
                <button type="button" onClick={() => onEdit(current || null, { ending: !!current, today: true })} className="mt-4 h-11 rounded-full px-8 text-[14px] font-bold text-white" style={{ background: T.accent }}>{current ? '記結束' : '來了，記開始'}</button>
            </section>
            <Card title="每一次">
                {!cycles.length && <Empty>記下兩次以上，就能看出大概隔幾天。</Empty>}
                {cycles.map(c => (
                    <RecordRow key={c.startId} label={`更正 ${shortDay(c.start)} 那次`} onClick={() => onEdit(c)}
                        main={<>{withYear(c.start, today)}到{c.ongoing ? '現在' : shortDay(c.end)}</>}
                        sub={[`${c.days} 天`, c.gap ? `距上次 ${c.gap} 天` : '', c.autoClosed ? '沒記結束，點進去補' : '', c.note].filter(Boolean).join(' · ')} />
                ))}
                <div className="pt-2"><AddButton accent={T.accent} onClick={() => onEdit(null)}>＋ 補記以前的一次</AddButton></div>
            </Card>
            <Card title="預測照這兩個數字算">
                <DaysInput label="隔幾天來一次" value={cycleLength} min={15} max={90} onSave={n => void saveSettings({ cycleLength: n })} />
                <DaysInput label="一次大約幾天" value={periodLength} min={1} max={14} onSave={n => void saveSettings({ periodLength: n })} />
                {usable && (
                    <div className="mt-1 flex items-center justify-between gap-2 text-[12px]" style={{ color: LIFE_SUB }}>
                        <span>你最近的平均：{[avg.cycle ? `隔 ${avg.cycle} 天` : '', avg.length ? `一次 ${avg.length} 天` : ''].filter(Boolean).join('、')}。</span>
                        <button type="button" onClick={() => void saveSettings({ ...(avg.cycle ? { cycleLength: avg.cycle } : {}), ...(avg.length ? { periodLength: avg.length } : {}) })} className="h-9 shrink-0 px-2 font-bold underline" style={{ color: T.accent }}>用平均</button>
                    </div>
                )}
            </Card>
        </LifePage>
    );
};

/** 記一次、更正一次、補記以前的 */
export const PeriodCycleEditPage: React.FC<{ store: LifeStore; cycle: PeriodCycle | null; day: string; ending?: boolean; onDone: (msg?: string) => void }> = ({ store, cycle, day, ending, onDone }) => {
    const { data, today, saveRecords } = store;
    const [start, setStart] = useState(cycle?.start || day);
    // 補記以前的：結束先照「一次大約幾天」猜，猜到今天以後就當還沒結束
    const guess = addDays(cycle?.start || day, (data.settings?.periodLength || DEFAULT_PERIOD_LENGTH) - 1);
    const [open, setOpen] = useState(ending ? false : cycle ? !cycle.endId : guess >= today);
    const [end, setEnd] = useState(ending ? (cycle && day < cycle.start ? today : day) : cycle ? cycle.end : guess < today ? guess : today);
    const [note, setNote] = useState(cycle?.note || '');
    const startRec = cycle ? data.records.find(r => r.id === cycle.startId) : undefined;
    const plan = planCycleEdit(data.records, { startId: cycle?.startId, start, end: open ? null : end, note }, { today, now: Date.now(), newId: newLifeId });
    const error = !open && !end ? '選結束那天，或打開「還沒結束」' : plan.ok ? '' : plan.error;
    return (
        <LifePage title={cycle ? (ending ? '記結束' : '更正這次') : '記一次生理期'} sub={startRec ? byWhom(startRec) : undefined} onBack={() => onDone()}
            right={<SaveButton accent={T.accent} disabled={!!error} onClick={() => { if (plan.ok) void saveRecords(plan.save, plan.remove).then(() => onDone(cycle ? '改好了' : '記下了')); }} />}>
            <Card>
                <div className="space-y-3">
                    <Field label="哪天開始"><input type="date" value={start} max={today} onChange={e => setStart(e.target.value)} className={lifeField} /></Field>
                    <Toggle accent={T.accent} on={open} onChange={setOpen} label="還沒結束" sub="忘了記結束的話，第 10 天會自己收起來。" />
                    {!open && <Field label="哪天結束"><input type="date" value={end} min={start || undefined} max={today} onChange={e => setEnd(e.target.value)} className={lifeField} /></Field>}
                    <Field label="備註（只有你看得到）"><input value={note} onChange={e => setNote(e.target.value)} placeholder="可空" className={lifeField} /></Field>
                </div>
            </Card>
            {error && <div className="px-1 text-[12px] text-rose-600">{error}。</div>}
            {cycle && <DeleteBlock label="刪掉這一次" ask={`刪掉 ${shortDay(cycle.start)} 開始的這次？`} onDelete={async () => { await saveRecords([], cycleRecordIds(data.records, cycle.startId, today)); onDone('刪掉了'); }} />}
        </LifePage>
    );
};
