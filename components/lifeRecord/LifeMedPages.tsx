/** 藥盒（plans/life-record.md 第 4 節）：這天要吃的、計劃外的、藥盒裡有什麼；順延規則在 utils/medSchedule.ts */
import React, { useState } from 'react';
import { CheckCircle, Circle } from '@phosphor-icons/react';
import type { LifeRecord, MedPlan } from '../../types';
import { medFreqLabel } from '../../utils/lifeRecords';
import { medDay, shortDay } from '../../utils/lifeRecordView';
import { canPostponeMed, medInterval, nextMedDay, postponeMed, undoPostponeMed } from '../../utils/medSchedule';
import { AddButton, byWhom, Card, DayBar, DeleteBlock, Empty, Field, lifeField, LIFE_LINE, LIFE_SUB, LIFE_THEMES, LifePage, RecordRow, SaveButton, Segments, Toggle } from './lifeUi';
import { newLifeId, type LifeStore } from './useLifeRecords';

const T = LIFE_THEMES.med;
const nowHHMM = (): string => { const d = new Date(); return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`; };
const planSub = (p: MedPlan): string => [
    p.dosage, medFreqLabel(p), p.planKind === 'course' && p.endDate ? `療程到 ${shortDay(p.endDate)}` : '',
].filter(Boolean).join(' · ');

export const LifeMedPage: React.FC<{
    store: LifeStore; day: string; onDay: (d: string) => void; onBack: () => void;
    onEditRecord: (r: LifeRecord | null) => void; onEditPlan: (p: MedPlan | null) => void;
}> = ({ store, day, onDay, onBack, onEditRecord, onEditPlan }) => {
    const { data, today, addRecord, saveRecords, savePlan } = store;
    const d = medDay(data, day, today);
    const future = day > today;
    const tick = (plan: MedPlan, taken?: LifeRecord) => (taken
        ? saveRecords([], [taken.id])
        : addRecord('med', 'taken', day, { name: plan.name, planId: plan.id, time: plan.time, ...(day === today ? { at: nowHHMM() } : {}) }));
    return (
        <LifePage title="藥盒" onBack={onBack}>
            <DayBar day={day} today={today} onChange={onDay} />
            <Card title={future ? '到時候要吃的' : '要吃的'}>
                {!d.due.length && !d.moved.length && <Empty>{data.plans.some(p => p.enabled) ? '這天沒有要吃的藥。' : '藥盒還是空的。在下面放進去，到了該吃的日子會自己出現在這裡。'}</Empty>}
                {d.due.map(({ plan, taken }) => (
                    <div key={plan.id} className="flex items-center gap-1 border-t border-[#f0eadf] first:border-t-0">
                        <button type="button" disabled={future} onClick={() => void tick(plan, taken)} aria-pressed={!!taken} aria-label={`${taken ? '取消打卡' : '打卡'}：${plan.name}`} className="grid h-12 w-10 shrink-0 place-items-center disabled:opacity-40">
                            {taken ? <CheckCircle size={24} weight="fill" style={{ color: T.accent }} /> : <Circle size={24} className="text-[#b5aa9e]" />}
                        </button>
                        <button type="button" onClick={() => (taken ? onEditRecord(taken) : onEditPlan(plan))} className="min-w-0 flex-1 py-2 text-left">
                            <span className="block text-[14px] leading-snug break-words"><span className="mr-1.5 tabular-nums" style={{ color: T.accent }}>{plan.time}</span>{plan.name}</span>
                            <span className="block text-[11px]" style={{ color: LIFE_SUB }}>{taken ? [taken.payload.at ? `${taken.payload.at} 吃的` : '吃了', taken.payload.note, byWhom(taken)].filter(Boolean).join(' · ') : planSub(plan)}</span>
                        </button>
                        {canPostponeMed(plan, day, data.records, today) && !(plan.autoPostponeSince && day < today) && (
                            <button type="button" onClick={() => void savePlan(postponeMed(plan, day))} className="h-9 shrink-0 rounded-full border px-3 text-[12px] font-bold" style={{ borderColor: T.line, color: T.accent }}>順延一天</button>
                        )}
                    </div>
                ))}
                {d.moved.map(({ plan, to }) => (
                    <div key={`moved-${plan.id}`} className="flex items-center justify-between gap-2 border-t border-[#f0eadf] py-2 text-[12px] first:border-t-0" style={{ color: LIFE_SUB }}>
                        <span className="min-w-0 break-words">{plan.name}：這次順延到 {shortDay(to)}</span>
                        <button type="button" onClick={() => void savePlan(undoPostponeMed(plan, day))} className="h-9 shrink-0 px-2 font-bold underline" style={{ color: T.accent }}>取消順延</button>
                    </div>
                ))}
            </Card>
            {!future && (
                <Card title="計劃外的">
                    {d.extra.map(r => <RecordRow key={r.id} label={`改這筆：${r.payload.name}`} main={r.payload.name} sub={[r.payload.at, r.payload.dosage, r.payload.note, byWhom(r)].filter(Boolean).join(' · ')} onClick={() => onEditRecord(r)} />)}
                    <div className={d.extra.length ? 'pt-2' : ''}><AddButton accent={T.accent} onClick={() => onEditRecord(null)}>＋ 臨時吃的藥，記一筆</AddButton></div>
                </Card>
            )}
            <Card title="藥盒裡">
                {!data.plans.length && <Empty>像維他命、正在吃的處方。能排每天、隔天或隔幾天，療程到期會自己停。</Empty>}
                {data.plans.map(p => {
                    const next = p.enabled ? nextMedDay(p, today, data.records, today) : undefined;
                    return (
                        <div key={p.id} className={p.enabled ? '' : 'opacity-50'}>
                            <RecordRow label={`改 ${p.name}`} onClick={() => onEditPlan(p)}
                                main={<><span className="mr-1.5 tabular-nums" style={{ color: T.accent }}>{p.time}</span>{p.name}</>}
                                sub={[planSub(p), !p.enabled ? '停用中' : medInterval(p) > 1 && next ? `下次 ${next === today ? '今天' : shortDay(next)}` : !next ? '療程結束了' : ''].filter(Boolean).join(' · ')} />
                        </div>
                    );
                })}
                <div className="pt-2"><AddButton accent={T.accent} onClick={() => onEditPlan(null)}>＋ 放進藥盒</AddButton></div>
            </Card>
        </LifePage>
    );
};

/** 記一次吃藥（計劃裡的點一下就好；臨時吃的自己寫），或改一筆 */
export const MedRecordEditPage: React.FC<{ store: LifeStore; record: LifeRecord | null; day: string; onDone: (msg?: string) => void }> = ({ store, record, day, onDone }) => {
    const { data, today, addRecord, saveRecords } = store;
    const [name, setName] = useState<string>(record?.payload.name || '');
    const [dosage, setDosage] = useState<string>(record?.payload.dosage || '');
    const [at, setAt] = useState<string>(record ? record.payload.at || '' : day === today ? nowHHMM() : '');
    const [note, setNote] = useState<string>(record?.payload.note || '');
    const [date, setDate] = useState(record?.date || day);
    const left = record ? [] : medDay(data, date, today).due.filter(x => !x.taken);
    const canSave = !!name.trim() && !!date && date <= today;
    const extra = { ...(dosage.trim() ? { dosage: dosage.trim() } : {}), ...(at ? { at } : {}), ...(note.trim() ? { note: note.trim() } : {}) };
    const save = async () => {
        if (record) {
            const { dosage: _d, at: _a, note: _n, ...rest } = record.payload;
            await saveRecords([{ ...record, date, reviewStatus: 'confirmed', payload: { ...rest, name: name.trim(), ...extra } }]);
        } else await addRecord('med', 'taken', date, { name: name.trim(), ...extra });
        onDone(record ? '改好了' : `記下了：${name.trim()}`);
    };
    return (
        <LifePage title={record ? '改這筆' : '吃了什麼藥'} sub={record ? byWhom(record) : undefined} onBack={() => onDone()} right={<SaveButton accent={T.accent} disabled={!canSave} onClick={() => void save()} />}>
            {left.length > 0 && (
                <Card title="還沒打卡的，點一下就記">
                    <div className="flex flex-wrap gap-2">
                        {left.map(({ plan }) => (
                            <button key={plan.id} type="button" className="min-h-10 rounded-full border px-4 text-[13px] font-bold" style={{ borderColor: T.line, background: T.tint, color: T.accent }}
                                onClick={() => void addRecord('med', 'taken', date, { name: plan.name, planId: plan.id, time: plan.time, ...(at ? { at } : {}) }).then(() => onDone(`打卡了：${plan.name}`))}>
                                {plan.time} {plan.name}
                            </button>
                        ))}
                    </div>
                </Card>
            )}
            <Card title={left.length ? '或是臨時吃的' : undefined}>
                <div className="space-y-3">
                    <Field label="藥名"><input value={name} onChange={e => setName(e.target.value)} placeholder="像「止痛藥」" className={lifeField} disabled={!!record?.payload.planId} /></Field>
                    <Field label="劑量（可空）"><input value={dosage} onChange={e => setDosage(e.target.value)} placeholder="像「1 顆」" className={lifeField} /></Field>
                    <div className="grid grid-cols-2 gap-3">
                        <Field label="哪天"><input type="date" value={date} max={today} onChange={e => setDate(e.target.value)} className={lifeField} /></Field>
                        <Field label="幾點（可空）"><input type="time" value={at} onChange={e => setAt(e.target.value)} className={lifeField} /></Field>
                    </div>
                    <Field label="備註（可空）" hint="讀得到藥盒的角色也看得到備註。"><input value={note} onChange={e => setNote(e.target.value)} placeholder="像「頭痛，飯後吃的」" className={lifeField} /></Field>
                </div>
            </Card>
            {record && <DeleteBlock label="刪掉這筆" ask="刪掉這次打卡？" onDelete={async () => { await saveRecords([], [record.id]); onDone('刪掉了'); }} />}
        </LifePage>
    );
};

const INTERVALS = [[1, '每天'], [2, '隔天'], [3, '每 3 天'], [7, '每 7 天']] as const;

/** 放一種藥進藥盒，或改它 */
export const MedPlanEditPage: React.FC<{ store: LifeStore; plan: MedPlan | null; day: string; onDone: (msg?: string) => void }> = ({ store, plan, day, onDone }) => {
    const { today, savePlan, deletePlan } = store;
    const [form, setForm] = useState({
        name: plan?.name || '', time: plan?.time || '08:00', dosage: plan?.dosage || '',
        planKind: (plan?.planKind || 'longterm') as 'longterm' | 'course', interval: String(plan ? medInterval(plan) : 1),
        startDate: plan?.startDate || (plan ? '' : day), endDate: plan?.endDate || '', enabled: plan?.enabled ?? true, auto: !!plan?.autoPostponeSince,
    });
    const set = (p: Partial<typeof form>) => setForm(f => ({ ...f, ...p }));
    const interval = Math.min(365, Math.max(0, Math.floor(Number(form.interval) || 0)));
    const course = form.planKind === 'course';
    const problem = !form.name.trim() ? '先寫藥名。' : !interval ? '隔幾天要填 1 以上。' : course && !form.endDate ? '療程要選結束那天。' : course && form.startDate && form.endDate < form.startDate ? '結束那天要在開始之後。' : '';
    const save = async () => {
        const moved = !!plan && ((plan.startDate || '') !== form.startDate || medInterval(plan) !== interval);
        const { postpones, autoPostponeSince, endDate: _e, startDate: _s, dosage: _d, ...rest } = plan || { id: newLifeId('med'), createdAt: Date.now() } as MedPlan;
        await savePlan({
            ...rest, name: form.name.trim(), time: form.time || '08:00', enabled: form.enabled, planKind: form.planKind, intervalDays: interval,
            ...(form.dosage.trim() ? { dosage: form.dosage.trim() } : {}),
            ...(form.startDate ? { startDate: form.startDate } : {}),
            ...(course ? { endDate: form.endDate } : {}),
            // 排法改了，以前挪過的那幾次對不上了
            ...(postpones?.length && !moved ? { postpones } : {}),
            ...(interval > 1 && form.auto ? { autoPostponeSince: autoPostponeSince || today } : {}),
        });
        onDone(plan ? '改好了' : '放進藥盒了，到了該吃的日子會自己出現');
    };
    return (
        <LifePage title={plan ? '改這個藥' : '放進藥盒'} onBack={() => onDone()} right={<SaveButton accent={T.accent} disabled={!!problem} onClick={() => void save()} />}>
            <Card>
                <div className="space-y-3">
                    <Field label="藥名"><input value={form.name} onChange={e => set({ name: e.target.value })} placeholder="像「維他命 D」" className={lifeField} /></Field>
                    <div className="grid grid-cols-2 gap-3">
                        <Field label="幾點吃"><input type="time" value={form.time} onChange={e => set({ time: e.target.value })} className={lifeField} /></Field>
                        <Field label="劑量（可空）"><input value={form.dosage} onChange={e => set({ dosage: e.target.value })} placeholder="1 顆" className={lifeField} /></Field>
                    </div>
                    <Field label="多久一次">
                        <Segments label="多久一次" accent={T.accent} value={interval} options={INTERVALS} onChange={v => set({ interval: String(v) })} />
                    </Field>
                    <label className="flex items-center gap-2 px-1 text-[13px]" style={{ color: LIFE_SUB }}>每
                        <input inputMode="numeric" value={form.interval} onChange={e => set({ interval: e.target.value.replace(/\D/g, '') })} aria-label="隔幾天" className="h-10 w-16 rounded-xl border bg-white text-center text-[15px] outline-none" style={{ borderColor: LIFE_LINE }} />天一次
                    </label>
                    <Field label="吃多久">
                        <Segments label="吃多久" accent={T.accent} value={form.planKind} options={[['longterm', '長期'], ['course', '療程，到某天為止']] as const} onChange={v => set({ planKind: v })} />
                    </Field>
                    <div className="grid grid-cols-2 gap-3">
                        <Field label="從哪天開始"><input type="date" value={form.startDate} onChange={e => set({ startDate: e.target.value })} className={lifeField} /></Field>
                        {course && <Field label="到哪天"><input type="date" value={form.endDate} min={form.startDate || undefined} onChange={e => set({ endDate: e.target.value })} className={lifeField} /></Field>}
                    </div>
                </div>
            </Card>
            <Card>
                {interval > 1 && <Toggle accent={T.accent} on={form.auto} onChange={auto => set({ auto })} label="沒打卡就順延到隔天" sub="那天忘了吃，隔天會再出現，直到吃了為止；之後從吃的那天重新算。療程的天數不變。" />}
                <Toggle accent={T.accent} on={form.enabled} onChange={enabled => set({ enabled })} label="正在吃" sub="先停一陣子就關掉，不用刪；打過的卡都留著。" />
            </Card>
            {problem && <div className="px-1 text-[12px]" style={{ color: LIFE_SUB }}>{problem}</div>}
            {plan && <DeleteBlock label="從藥盒拿掉" ask={`把「${plan.name}」從藥盒拿掉？以前打過的卡會留著。`} onDelete={async () => { await deletePlan(plan.id); onDone('從藥盒拿掉了'); }} />}
        </LifePage>
    );
};
