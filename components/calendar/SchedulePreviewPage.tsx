import React, { useMemo, useState } from 'react';
import { ArrowClockwise, CaretDown, CaretLeft, CheckSquare, Lightning, Plus, Sparkle, Square, Trash, X } from '@phosphor-icons/react';
import type { ScheduleIncident, ScheduleSlot } from '../../types';
import type { ScheduleDayDraft, ScheduleDraft } from '../../utils/scheduleGenerator';
import { weekdayOf } from '../../utils/scheduleGenParts';
import ExpandableTextarea from '../common/ExpandableTextarea';

/**
 * 日程生成結果的預覽頁（plans/schedule-incidents.md 第 2 節）：全螢幕，看過、改過按「確定套用」才寫進去。
 * 上面一排日子切換；每天的時段都能改（時間、emoji、活動、地點、跟誰、備註）、刪、加；
 * 意識流獨白、突發事件也能改；一週的話底下還有「這週想做的事」「會勾掉的待辦」可以取消勾選。
 */

export interface SchedulePreviewPageProps {
    name: string;
    draft: ScheduleDraft;
    onChange: (draft: ScheduleDraft) => void;
    /** 整份重來（會丟掉這頁的修改） */
    onRetry: () => Promise<void>;
    /** 只重寫某一天（單日請求） */
    onRedoDay: (date: string) => Promise<void>;
    /** 套用：拿清乾淨的那份（你取消勾的不寫、空的時段丟掉） */
    onApply: (draft: ScheduleDraft) => Promise<void>;
    onCancel: () => void;
    /** 角色才有獨白；身份卡沒有 */
    withNarrative: boolean;
}

const NARRATIVE_LABELS: Array<[string, string]> = [['morning', '上午'], ['afternoon', '下午'], ['evening', '晚上']];
const newIncidentId = (date: string) => `inc_${date}_manual_${Math.random().toString(36).slice(2, 7)}`;
const shortDate = (d: string) => `${Number(d.slice(5, 7))}/${Number(d.slice(8, 10))}`;

const field = 'w-full rounded-xl bg-slate-50 border border-slate-100 px-3 py-2 text-[13px] outline-none focus:border-pink-200';

const SchedulePreviewPage: React.FC<SchedulePreviewPageProps> = ({ name, draft, onChange, onRetry, onRedoDay, onApply, onCancel, withNarrative }) => {
    const [dayIndex, setDayIndex] = useState(0);
    const [busy, setBusy] = useState<string | null>(null);
    const [openScene, setOpenScene] = useState<string | null>(null);
    const [showNarrative, setShowNarrative] = useState(false);
    const [confirmRetry, setConfirmRetry] = useState(false);
    const [error, setError] = useState<string | null>(null);
    const [droppedTodos, setDroppedTodos] = useState<Set<string>>(new Set());
    const [keptDone, setKeptDone] = useState<Set<string> | null>(null);

    const day = draft.days[Math.min(dayIndex, draft.days.length - 1)];
    const okDays = draft.days.filter(d => !d.failed && d.slots.length).length;
    const failedDays = draft.days.filter(d => d.failed || !d.slots.length).length;
    const doneIds = useMemo(() => keptDone ?? new Set(draft.doneTodos.map(t => t.id)), [keptDone, draft.doneTodos]);

    const patchDay = (date: string, patch: (d: ScheduleDayDraft) => ScheduleDayDraft) =>
        onChange({ ...draft, days: draft.days.map(d => (d.date === date ? patch(d) : d)) });
    const patchSlot = (i: number, patch: Partial<ScheduleSlot>) =>
        patchDay(day.date, d => ({ ...d, slots: d.slots.map((s, j) => (j === i ? { ...s, ...patch } : s)) }));
    const removeSlot = (i: number) => patchDay(day.date, d => ({ ...d, slots: d.slots.filter((_, j) => j !== i) }));
    const addSlot = () => patchDay(day.date, d => {
        const last = d.slots[d.slots.length - 1]?.startTime || '08:00';
        const [h, m] = last.split(':').map(Number);
        const next = `${String(Math.min(23, (h || 0) + 1)).padStart(2, '0')}:${String(m || 0).padStart(2, '0')}`;
        return { ...d, failed: false, slots: [...d.slots, { startTime: next, activity: '', emoji: '✨' }] };
    });
    const patchIncident = (id: string, patch: Partial<ScheduleIncident>) =>
        patchDay(day.date, d => ({ ...d, incidents: (d.incidents || []).map(x => (x.id === id ? { ...x, ...patch } : x)) }));
    const removeIncident = (id: string) => patchDay(day.date, d => ({ ...d, incidents: (d.incidents || []).filter(x => x.id !== id) }));
    const addIncident = () => patchDay(day.date, d => ({
        ...d,
        incidents: [...(d.incidents || []), { id: newIncidentId(d.date), time: '15:00', title: '', emoji: '⚡', narration: '', level: 'minor' }],
    }));

    const run = async (key: string, fn: () => Promise<void>) => {
        if (busy) return;
        setBusy(key);
        setError(null);
        try { await fn(); } catch (e: any) { setError(String(e?.message || e)); } finally { setBusy(null); }
    };

    const apply = () => run('apply', async () => {
        // 你取消勾的「這週想做的事」「會勾掉的待辦」不寫；沒填活動的時段、沒填標題的突發事件丟掉
        const cleaned: ScheduleDraft = {
            ...draft,
            newTodos: draft.newTodos.filter(t => !droppedTodos.has(t)),
            doneTodos: draft.doneTodos.filter(t => doneIds.has(t.id)),
            days: draft.days.map(d => ({
                ...d,
                slots: d.slots.filter(s => s.activity.trim()),
                incidents: (d.incidents || []).filter(x => x.title.trim() && x.narration.trim()),
            })),
        };
        await onApply(cleaned);
    });

    if (!day) return null;
    const incidents = day.incidents || [];

    return (
        <div className="absolute inset-0 z-40 flex flex-col bg-gradient-to-b from-pink-50 via-rose-50 to-sky-50 text-slate-800 animate-fade-in" role="dialog" aria-label="預覽日程">
            <div className="shrink-0 px-4 pb-2 flex items-center justify-between" style={{ paddingTop: 'calc(var(--safe-top, 0px) + 8px)' }}>
                <button onClick={onCancel} aria-label="不套用，返回" className="h-9 w-9 rounded-full bg-white/80 grid place-items-center text-slate-600 shadow-sm"><CaretLeft size={18} /></button>
                <div className="text-center">
                    <div className="text-[16px] font-black">預覽日程</div>
                    <div className="text-[11px] text-slate-400">{name} · {draft.days.length} 天{draft.keptDays.length ? ` · 已有的 ${draft.keptDays.length} 天不動` : ''}</div>
                </div>
                <button onClick={() => setConfirmRetry(true)} disabled={!!busy} aria-label="整份重新生成"
                    className="flex items-center gap-1 rounded-full bg-white/80 px-3 h-9 text-[12px] font-bold text-pink-500 shadow-sm disabled:opacity-40">
                    <Sparkle size={14} weight="fill" />重試
                </button>
            </div>

            {/* 日子切換 */}
            <div className="shrink-0 flex gap-2 overflow-x-auto no-scrollbar px-4 py-2" role="tablist" aria-label="哪一天">
                {draft.days.map((d, i) => {
                    const on = i === dayIndex;
                    const bad = d.failed || !d.slots.length;
                    return (
                        <button key={d.date} role="tab" aria-selected={on} onClick={() => setDayIndex(i)}
                            className={`shrink-0 min-w-[64px] rounded-2xl border px-3 py-2 text-center ${on ? 'border-pink-300 bg-pink-50' : 'border-white bg-white/85'} ${bad ? 'text-rose-400' : ''}`}>
                            <div className={`text-[15px] font-black tabular-nums ${on ? 'text-pink-500' : bad ? 'text-rose-400' : 'text-slate-600'}`}>{shortDate(d.date)}</div>
                            <div className="text-[11px] text-slate-400">{bad ? '沒排出' : `${d.slots.length}${(d.incidents || []).length ? ' ⚡' : ''}`}</div>
                        </button>
                    );
                })}
            </div>

            <div className="flex-1 min-h-0 overflow-y-auto no-scrollbar px-4 pb-6 space-y-3">
                <div className="flex items-center justify-between px-1 pt-1">
                    <div className="text-[13px] font-black text-pink-500">{shortDate(day.date)}（週{weekdayOf(day.date)}）<span className="ml-1 font-bold text-slate-400">{day.slots.length} 個時段</span></div>
                    <button onClick={() => void run(`day:${day.date}`, () => onRedoDay(day.date))} disabled={!!busy}
                        className="flex items-center gap-1 text-[12px] font-bold text-slate-500 disabled:opacity-40">
                        <ArrowClockwise size={14} className={busy === `day:${day.date}` ? 'animate-spin' : ''} />重寫這天
                    </button>
                </div>

                {(day.failed || !day.slots.length) && (
                    <div className="rounded-2xl bg-rose-50 border border-rose-100 px-4 py-3 text-[12px] leading-relaxed text-rose-500">
                        這天沒排出來（模型漏了或回的格式壞了）。按右上「重寫這天」再排一次，或用下面「加一段」自己寫。
                    </div>
                )}

                {/* 時段 */}
                {day.slots.map((slot, i) => (
                    <section key={i} className="rounded-[1.5rem] bg-white/90 border border-white p-3.5 space-y-2 shadow-sm">
                        <div className="flex items-center gap-2">
                            <input value={slot.emoji || ''} onChange={e => patchSlot(i, { emoji: e.target.value.slice(0, 4) })} aria-label="emoji"
                                className="h-10 w-12 shrink-0 rounded-xl bg-slate-50 border border-slate-100 text-center text-[18px] outline-none" />
                            <input type="time" value={slot.startTime} onChange={e => patchSlot(i, { startTime: e.target.value || slot.startTime })} aria-label="開始時間"
                                className="h-10 w-[7.5rem] shrink-0 rounded-xl bg-slate-50 border border-slate-100 px-2 text-center text-[15px] font-bold tabular-nums outline-none" />
                            <span className="flex-1" />
                            <button onClick={() => removeSlot(i)} aria-label="刪掉這段" className="h-9 w-9 grid place-items-center rounded-full text-slate-300 active:bg-slate-100"><X size={16} /></button>
                        </div>
                        <input value={slot.activity} onChange={e => patchSlot(i, { activity: e.target.value })} placeholder="在做什麼"
                            className={`${field} text-[15px] font-bold`} />
                        <input value={slot.location || ''} onChange={e => patchSlot(i, { location: e.target.value || undefined })} placeholder="📍 在哪（可空）" className={field} />
                        <input value={slot.with || ''} onChange={e => patchSlot(i, { with: e.target.value || undefined, participants: undefined })} placeholder="👥 跟誰（名字，頓號隔開；可空）" className={field} />
                        <ExpandableTextarea value={slot.description || ''} onChange={v => patchSlot(i, { description: v || undefined })} title="備註" rows={2}
                            placeholder="備註（一句話描述）" className={`${field} resize-none`} />
                        {slot.todoId && (
                            <div className="flex items-center gap-1.5 text-[11px] text-amber-600">
                                <span className="rounded-full bg-amber-50 px-2 py-0.5">☐ 在做一條待辦</span>
                                <button onClick={() => patchSlot(i, { todoId: undefined })} className="text-slate-400 underline">不連了</button>
                            </div>
                        )}
                    </section>
                ))}
                <button onClick={addSlot} className="w-full rounded-2xl border border-dashed border-pink-200 bg-white/60 py-2.5 text-[13px] font-bold text-pink-400">
                    <Plus size={14} weight="bold" className="inline -mt-0.5 mr-1" />加一段
                </button>

                {/* 突發事件 */}
                {(incidents.length > 0) && (
                    <div className="px-1 pt-2 text-[12px] font-black text-slate-500"><Lightning size={14} weight="fill" className="inline -mt-0.5 mr-1 text-amber-500" />突發事件</div>
                )}
                {incidents.map(inc => (
                    <section key={inc.id} className="rounded-[1.5rem] bg-amber-50/80 border border-amber-100 p-3.5 space-y-2">
                        <div className="flex items-center gap-2">
                            <input value={inc.emoji || ''} onChange={e => patchIncident(inc.id, { emoji: e.target.value.slice(0, 4) })} aria-label="emoji"
                                className="h-10 w-12 shrink-0 rounded-xl bg-white border border-amber-100 text-center text-[18px] outline-none" />
                            <input type="time" value={inc.time} onChange={e => patchIncident(inc.id, { time: e.target.value || inc.time })} aria-label="發生時間"
                                className="h-10 w-[7.5rem] shrink-0 rounded-xl bg-white border border-amber-100 px-2 text-center text-[15px] font-bold tabular-nums outline-none" />
                            <button onClick={() => patchIncident(inc.id, { level: inc.level === 'major' ? 'minor' : 'major' })} aria-pressed={inc.level === 'major'}
                                className={`rounded-full px-2.5 py-1 text-[11px] font-bold ${inc.level === 'major' ? 'bg-rose-500 text-white' : 'bg-white text-amber-600 border border-amber-200'}`}>
                                {inc.level === 'major' ? '重大' : '小插曲'}
                            </button>
                            <span className="flex-1" />
                            <button onClick={() => removeIncident(inc.id)} aria-label="刪掉這件" className="h-9 w-9 grid place-items-center rounded-full text-amber-300 active:bg-amber-100"><Trash size={16} /></button>
                        </div>
                        <input value={inc.title} onChange={e => patchIncident(inc.id, { title: e.target.value })} placeholder="標題（像「樓上漏水」）"
                            className="w-full rounded-xl bg-white border border-amber-100 px-3 py-2 text-[14px] font-bold outline-none" />
                        <ExpandableTextarea value={inc.narration} onChange={v => patchIncident(inc.id, { narration: v })} title="旁白" rows={2}
                            placeholder="一兩句旁白：發生了什麼" className="w-full rounded-xl bg-white border border-amber-100 px-3 py-2 text-[13px] outline-none resize-none" />
                        <button onClick={() => setOpenScene(openScene === inc.id ? null : inc.id)} aria-expanded={openScene === inc.id}
                            className="flex items-center gap-1 text-[12px] font-bold text-amber-600">
                            小劇場<CaretDown size={12} weight="bold" className={openScene === inc.id ? 'rotate-180' : ''} />
                        </button>
                        {openScene === inc.id && (
                            <ExpandableTextarea value={inc.scene || ''} onChange={v => patchIncident(inc.id, { scene: v || undefined })} title="小劇場" rows={6}
                                placeholder="那一刻的一小段場景描寫" className="w-full rounded-xl bg-white border border-amber-100 px-3 py-2 text-[13px] leading-relaxed outline-none resize-none" />
                        )}
                    </section>
                ))}
                <button onClick={addIncident} className="w-full rounded-2xl border border-dashed border-amber-200 bg-white/60 py-2.5 text-[13px] font-bold text-amber-500">
                    <Lightning size={14} weight="fill" className="inline -mt-0.5 mr-1" />加一件突發事件
                </button>

                {/* 意識流獨白 */}
                {withNarrative && (
                    <section className="rounded-[1.5rem] bg-white/90 border border-white p-3.5 shadow-sm">
                        <button onClick={() => setShowNarrative(v => !v)} aria-expanded={showNarrative} className="flex w-full items-center justify-between text-[13px] font-black text-slate-600">
                            意識流獨白<CaretDown size={14} weight="bold" className={`text-slate-400 ${showNarrative ? 'rotate-180' : ''}`} />
                        </button>
                        {showNarrative && (
                            <div className="mt-2 space-y-2">
                                {NARRATIVE_LABELS.map(([key, label]) => (
                                    <label key={key} className="block">
                                        <span className="text-[11px] font-bold text-slate-400">{label}</span>
                                        <ExpandableTextarea value={day.flowNarrative?.[key] || ''} title={`${label}的獨白`} rows={3}
                                            onChange={v => patchDay(day.date, d => ({ ...d, flowNarrative: { ...(d.flowNarrative || {}), [key]: v } }))}
                                            className={`${field} resize-none leading-relaxed`} />
                                    </label>
                                ))}
                            </div>
                        )}
                    </section>
                )}

                {/* 這週想做的事、會勾掉的待辦 */}
                {draft.newTodos.length > 0 && (
                    <section className="rounded-[1.5rem] bg-white/90 border border-white p-3.5 space-y-1.5 shadow-sm">
                        <div className="text-[13px] font-black text-slate-600">這週想做的事 <span className="font-normal text-[11px] text-slate-400">· 勾著的會加進待辦</span></div>
                        {draft.newTodos.map(t => {
                            const on = !droppedTodos.has(t);
                            return (
                                <button key={t} onClick={() => setDroppedTodos(prev => { const n = new Set(prev); if (on) n.add(t); else n.delete(t); return n; })} aria-pressed={on}
                                    className="flex w-full items-center gap-2 text-left text-[13px] text-slate-700">
                                    {on ? <CheckSquare size={18} weight="fill" className="text-pink-400" /> : <Square size={18} className="text-slate-300" />}{t}
                                </button>
                            );
                        })}
                    </section>
                )}
                {draft.doneTodos.length > 0 && (
                    <section className="rounded-[1.5rem] bg-white/90 border border-white p-3.5 space-y-1.5 shadow-sm">
                        <div className="text-[13px] font-black text-slate-600">做完的待辦 <span className="font-normal text-[11px] text-slate-400">· 勾著的會標成做完（AI 勾的）</span></div>
                        {draft.doneTodos.map(t => {
                            const on = doneIds.has(t.id);
                            return (
                                <button key={t.id} onClick={() => setKeptDone(() => { const n = new Set(doneIds); if (on) n.delete(t.id); else n.add(t.id); return n; })} aria-pressed={on}
                                    className="flex w-full items-center gap-2 text-left text-[13px] text-slate-700">
                                    {on ? <CheckSquare size={18} weight="fill" className="text-pink-400" /> : <Square size={18} className="text-slate-300" />}{t.title}
                                </button>
                            );
                        })}
                    </section>
                )}
                {error && <div className="rounded-2xl bg-rose-50 px-4 py-3 text-[12px] text-rose-500">{error}</div>}
            </div>

            <div className="shrink-0 border-t border-white/70 bg-white/70 px-4 pt-3 flex gap-3" style={{ paddingBottom: 'calc(env(safe-area-inset-bottom, 0px) + 12px)' }}>
                <button onClick={onCancel} disabled={busy === 'apply'} className="flex-1 rounded-2xl bg-white border border-slate-100 py-3 text-[14px] font-bold text-slate-500">取消</button>
                <button onClick={() => void apply()} disabled={!!busy || okDays === 0} className="flex-[1.4] rounded-2xl bg-pink-400 py-3 text-[14px] font-bold text-white shadow-sm disabled:opacity-40">
                    {busy === 'apply' ? '套用中…' : `確定套用${draft.days.length > 1 ? `（${okDays} 天）` : ''}`}
                </button>
            </div>
            {failedDays > 0 && okDays > 0 && (
                <div className="pointer-events-none absolute inset-x-0 text-center text-[11px] text-rose-400" style={{ bottom: 'calc(env(safe-area-inset-bottom, 0px) + 70px)' }}>有 {failedDays} 天沒排出來，套用時跳過</div>
            )}

            {/* 重試確認：會丟掉這頁的修改 */}
            {confirmRetry && (
                <div className="absolute inset-0 z-10 flex items-center justify-center bg-slate-900/40 p-6" onClick={() => setConfirmRetry(false)}>
                    <div role="alertdialog" aria-label="整份重新生成" onClick={e => e.stopPropagation()} className="w-full max-w-sm rounded-[1.75rem] bg-white p-5 space-y-3 shadow-2xl">
                        <div className="text-[15px] font-black text-slate-800">整份重新生成？</div>
                        <div className="text-[13px] leading-relaxed text-slate-500">這頁改過的地方會丟掉，重新排一份{draft.days.length > 1 ? `（${draft.days.length} 天）` : ''}。只想換某一天的話，用那天的「重寫這天」。</div>
                        <div className="flex gap-2 pt-1">
                            <button onClick={() => setConfirmRetry(false)} className="flex-1 rounded-2xl bg-slate-100 py-2.5 text-[13px] font-bold text-slate-500">先不要</button>
                            <button onClick={() => { setConfirmRetry(false); setDroppedTodos(new Set()); setKeptDone(null); void run('retry', onRetry); }}
                                className="flex-1 rounded-2xl bg-pink-400 py-2.5 text-[13px] font-bold text-white">重新生成</button>
                        </div>
                    </div>
                </div>
            )}
            {(busy === 'retry') && (
                <div className="absolute inset-0 z-10 grid place-items-center bg-white/60">
                    <div className="flex items-center gap-2 rounded-full bg-white px-4 py-2 text-[13px] font-bold text-pink-500 shadow"><ArrowClockwise size={16} className="animate-spin" />重新排一份…</div>
                </div>
            )}
        </div>
    );
};

export default SchedulePreviewPage;
