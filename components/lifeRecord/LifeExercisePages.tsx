/** 鍛鍊（plans/life-record.md 第 7 節）：這週練了幾次、常用的點一下就記、每週目標和計劃 */
import React, { useState } from 'react';
import { Star, X } from '@phosphor-icons/react';
import type { LifeRecord } from '../../types';
import ExpandableTextarea from '../common/ExpandableTextarea';
import { exerciseLabel, exerciseWeek, exerciseWeekCount, isFavorite, recordsOn, shortDay, toggleFavorite, type ExerciseFavorite } from '../../utils/lifeRecordView';
import { AddButton, byWhom, Card, DayBar, DeleteBlock, Empty, Field, lifeField, LIFE_LINE, LIFE_SUB, LIFE_THEMES, LifePage, RecordRow, SaveButton, Segments, Toggle } from './lifeUi';
import type { LifeStore } from './useLifeRecords';

const T = LIFE_THEMES.exercise;
const payloadOf = (f: ExerciseFavorite) => ({ activity: f.activity, ...(f.duration ? { duration: f.duration } : {}) });

export const LifeExercisePage: React.FC<{ store: LifeStore; day: string; onDay: (d: string) => void; onBack: () => void; onEdit: (r: LifeRecord | null) => void; toast: (msg: string) => void }> = ({ store, day, onDay, onBack, onEdit, toast }) => {
    const { data, today, addRecord, saveSettings } = store;
    const week = exerciseWeek(data.records, day);
    const count = exerciseWeekCount(data.records, day);
    const goal = data.settings?.exerciseWeeklyGoal || 0;
    const todays = recordsOn(data.records, 'exercise', day);
    const favorites = data.settings?.exerciseFavorites || [];
    const recent = data.records.filter(r => r.module === 'exercise' && r.reviewStatus !== 'rejected' && r.date !== day)
        .sort((a, b) => b.date.localeCompare(a.date) || b.timestamp - a.timestamp).slice(0, 15);
    const [managing, setManaging] = useState(false);
    const [note, setNote] = useState<string | null>(null);
    const saveNote = (v: string) => { const t = v.trim(); if (t !== (data.settings?.exercisePlanNote || '')) void saveSettings({ exercisePlanNote: t || undefined }); setNote(null); };
    return (
        <LifePage title="鍛鍊" onBack={onBack}>
            <DayBar day={day} today={today} onChange={onDay} />
            <section className="rounded-[1.5rem] border p-4" style={{ background: T.tint, borderColor: T.line }}>
                <div className="flex items-baseline justify-between"><span className="text-[13px] font-bold" style={{ color: T.accent }}>這週（週一起算）</span><span className="text-[22px] font-medium tabular-nums">{goal ? `${count} / ${goal} 次` : `${count} 次`}</span></div>
                <div className="grid grid-cols-7 pt-3">
                    {week.map(d => (
                        <button key={d.date} type="button" onClick={() => onDay(d.date)} aria-label={`${shortDay(d.date)}${d.done ? '，有練' : ''}`} className="flex flex-col items-center gap-1 py-1 text-[11px]" style={{ color: d.date === day ? T.accent : LIFE_SUB, fontWeight: d.date === day ? 700 : 400 }}>
                            <i className="h-5 w-5 rounded-full border" style={{ background: d.done ? T.accent : '#fff', borderColor: d.done ? T.accent : T.line }} />{d.label}
                        </button>
                    ))}
                </div>
            </section>
            {day <= today && (
                <Card title="記一次" right={favorites.length > 0 ? <button type="button" onClick={() => setManaging(v => !v)} className="-my-2 px-1 py-2 text-[12px] font-bold underline" style={{ color: T.accent }}>{managing ? '好了' : '整理常用'}</button> : undefined}>
                    {favorites.length > 0 && (
                        <div className="flex flex-wrap gap-2 pb-3">
                            {favorites.map(f => (
                                <button key={`${f.activity}|${f.duration || ''}`} type="button" aria-label={managing ? `從常用拿掉：${f.activity}` : `記一次：${f.activity}${f.duration ? ` ${f.duration}` : ''}`}
                                    onClick={() => void (managing ? saveSettings({ exerciseFavorites: toggleFavorite(data.settings, f) }) : addRecord('exercise', 'session', day, payloadOf(f)).then(() => toast(`記下了：${exerciseLabel({ payload: f })}`)))}
                                    className="flex min-h-10 items-center gap-1.5 rounded-full border px-4 text-[13px] font-bold" style={{ borderColor: T.line, background: T.tint, color: T.accent }}>
                                    {exerciseLabel({ payload: f })}{managing && <X size={12} weight="bold" />}
                                </button>
                            ))}
                        </div>
                    )}
                    <AddButton accent={T.accent} onClick={() => onEdit(null)}>＋ {favorites.length ? '別的運動' : '做了什麼運動'}</AddButton>
                </Card>
            )}
            <Card title={day === today ? '今天練的' : '這天練的'}>
                {!todays.length && <Empty>{day > today ? '還沒到這天。' : '還沒有紀錄。'}</Empty>}
                {todays.map(r => <RecordRow key={r.id} label={`改這筆：${r.payload.activity}`} main={exerciseLabel(r)} sub={[r.payload.at, r.payload.note, byWhom(r)].filter(Boolean).join(' · ')} onClick={() => onEdit(r)} />)}
            </Card>
            <Card title="每週目標與計劃">
                <Segments label="每週幾次" cols={3} accent={T.accent} value={goal} options={[[0, '不設'], [2, '2 次'], [3, '3 次'], [4, '4 次'], [5, '5 次'], [7, '天天']] as const} onChange={v => void saveSettings({ exerciseWeeklyGoal: v || undefined })} />
                <div className="pt-3">
                    <ExpandableTextarea value={note ?? (data.settings?.exercisePlanNote || '')} onChange={setNote} onCommit={saveNote} onBlur={e => saveNote(e.target.value)} title="鍛鍊計劃" rows={2}
                        placeholder="像「週一跑步、週四重訓」。讀得到鍛鍊的角色會看到。" className={`${lifeField} resize-none !text-[14px]`} style={{ borderColor: LIFE_LINE }} />
                </div>
            </Card>
            {recent.length > 0 && (
                <Card title="最近的">
                    {recent.map(r => <RecordRow key={r.id} label={`改這筆：${shortDay(r.date)} ${r.payload.activity}`} main={exerciseLabel(r)} sub={[shortDay(r.date), r.payload.note, byWhom(r)].filter(Boolean).join(' · ')} onClick={() => onEdit(r)} />)}
                </Card>
            )}
        </LifePage>
    );
};

export const ExerciseEditPage: React.FC<{ store: LifeStore; record: LifeRecord | null; day: string; onDone: (msg?: string) => void }> = ({ store, record, day, onDone }) => {
    const { data, today, addRecord, saveRecords, saveSettings } = store;
    const [activity, setActivity] = useState<string>(record?.payload.activity || '');
    const [duration, setDuration] = useState<string>(record?.payload.duration || '');
    const [at, setAt] = useState<string>(record?.payload.at || '');
    const [note, setNote] = useState<string>(record?.payload.note || '');
    const [date, setDate] = useState(record?.date || day);
    const now = { activity: activity.trim(), duration: duration.trim() };
    const [star, setStar] = useState(record ? isFavorite(data.settings, { activity: record.payload.activity || '', duration: record.payload.duration }) : false);
    const save = async () => {
        const payload = { activity: now.activity, ...(now.duration ? { duration: now.duration } : {}), ...(at ? { at } : {}), ...(note.trim() ? { note: note.trim() } : {}) };
        if (record) {
            const { activity: _a, duration: _d, at: _t, note: _n, ...rest } = record.payload;
            await saveRecords([{ ...record, date, reviewStatus: 'confirmed', payload: { ...rest, ...payload } }]);
        } else await addRecord('exercise', 'session', date, payload);
        if (star !== isFavorite(data.settings, now)) await saveSettings({ exerciseFavorites: toggleFavorite(data.settings, now) });
        onDone(record ? '改好了' : `記下了：${exerciseLabel({ payload })}`);
    };
    return (
        <LifePage title={record ? '改這筆' : '做了什麼運動'} sub={record ? byWhom(record) : undefined} onBack={() => onDone()} right={<SaveButton accent={T.accent} disabled={!now.activity || !date || date > today} onClick={() => void save()} />}>
            <Card>
                <div className="space-y-3">
                    <Field label="項目"><input value={activity} onChange={e => setActivity(e.target.value)} placeholder="像「跑步」" className={lifeField} /></Field>
                    <Field label="多久（可空）"><input value={duration} onChange={e => setDuration(e.target.value)} placeholder="像「30 分鐘」「5 公里」" className={lifeField} /></Field>
                    <div className="grid grid-cols-2 gap-3">
                        <Field label="哪天"><input type="date" value={date} max={today} onChange={e => setDate(e.target.value)} className={lifeField} /></Field>
                        <Field label="幾點（可空）"><input type="time" value={at} onChange={e => setAt(e.target.value)} className={lifeField} /></Field>
                    </div>
                    <Field label="備註（可空）" hint="讀得到鍛鍊的角色也看得到備註。"><input value={note} onChange={e => setNote(e.target.value)} placeholder="像「膝蓋有點痠」" className={lifeField} /></Field>
                </div>
            </Card>
            <Card><Toggle accent={T.accent} on={star} onChange={setStar} label="收進常用" sub="下次在鍛鍊頁點一下就記好。" icon={<Star size={18} weight={star ? 'fill' : 'regular'} style={{ color: T.accent }} />} /></Card>
            {record && <DeleteBlock label="刪掉這筆" ask={`刪掉「${exerciseLabel(record)}」？`} onDelete={async () => { await saveRecords([], [record.id]); onDone('刪掉了'); }} />}
        </LifePage>
    );
};
