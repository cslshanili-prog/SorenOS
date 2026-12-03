import React, { useState } from 'react';
import { CaretLeft, Trash } from '@phosphor-icons/react';
import type { ScheduleSlot } from '../../types';
import ExpandableTextarea from '../common/ExpandableTextarea';

/**
 * 行事曆裡改一個時段（全螢幕）。改、刪、加一段都在這頁；存的邏輯在 utils/scheduleSlotEdit.ts。
 * 角色的時段多一格「內心獨白」（生成時寫好、聊到那個時段會帶進去）；身份卡沒有。
 */
export interface SlotEditPageProps {
    name: string;
    dateLabel: string;
    slot: ScheduleSlot;
    isNew: boolean;
    withThought: boolean;
    todoTitle?: string;
    onSave: (slot: ScheduleSlot) => Promise<void>;
    onDelete?: () => Promise<void>;
    onClose: () => void;
}

const field = 'w-full rounded-xl bg-slate-50 border border-slate-100 px-3 py-2.5 text-[14px] outline-none focus:border-pink-200';
const label = 'block px-1 pb-1 text-[11px] font-bold text-slate-400';

const SlotEditPage: React.FC<SlotEditPageProps> = ({ name, dateLabel, slot: initial, isNew, withThought, todoTitle, onSave, onDelete, onClose }) => {
    const [slot, setSlot] = useState<ScheduleSlot>(initial);
    const [busy, setBusy] = useState(false);
    const [confirmDelete, setConfirmDelete] = useState(false);
    const patch = (p: Partial<ScheduleSlot>) => setSlot(s => ({ ...s, ...p }));
    const canSave = !!slot.activity.trim() && /^\d{2}:\d{2}$/.test(slot.startTime);

    const run = async (fn: () => Promise<void>) => {
        if (busy) return;
        setBusy(true);
        try { await fn(); } finally { setBusy(false); }
    };

    return (
        <div className="absolute inset-0 z-40 flex flex-col bg-gradient-to-b from-pink-50 via-rose-50 to-sky-50 text-slate-800 animate-fade-in" role="dialog" aria-label={isNew ? '加一段日程' : '改這段日程'}>
            <div className="shrink-0 px-4 pb-2 flex items-center justify-between" style={{ paddingTop: 'calc(var(--safe-top, 0px) + 8px)' }}>
                <button onClick={onClose} aria-label="不存，返回" className="h-9 w-9 rounded-full bg-white/80 grid place-items-center text-slate-600 shadow-sm"><CaretLeft size={18} /></button>
                <div className="text-center">
                    <div className="text-[16px] font-black">{isNew ? '加一段' : '改這段'}</div>
                    <div className="text-[11px] text-slate-400">{name} · {dateLabel}</div>
                </div>
                <button onClick={() => void run(() => onSave(slot))} disabled={!canSave || busy}
                    className="rounded-full bg-pink-500 px-4 h-9 text-[13px] font-bold text-white shadow-sm disabled:opacity-40">存</button>
            </div>

            <div className="flex-1 min-h-0 overflow-y-auto no-scrollbar px-4 pb-8 space-y-3">
                <section className="rounded-[1.5rem] bg-white/90 border border-white p-4 space-y-3 shadow-sm">
                    <div className="flex items-end gap-2">
                        <div>
                            <span className={label}>emoji</span>
                            <input value={slot.emoji || ''} onChange={e => patch({ emoji: e.target.value.slice(0, 4) })} aria-label="emoji"
                                className="h-11 w-14 rounded-xl bg-slate-50 border border-slate-100 text-center text-[20px] outline-none" />
                        </div>
                        <div>
                            <span className={label}>幾點開始</span>
                            <input type="time" value={slot.startTime} onChange={e => patch({ startTime: e.target.value || slot.startTime })} aria-label="開始時間"
                                className="h-11 w-[8rem] rounded-xl bg-slate-50 border border-slate-100 px-2 text-center text-[16px] font-bold tabular-nums outline-none" />
                        </div>
                    </div>
                    <div>
                        <span className={label}>在做什麼</span>
                        <input value={slot.activity} onChange={e => patch({ activity: e.target.value })} placeholder="像「晨跑」" className={`${field} text-[15px] font-bold`} />
                    </div>
                    <div>
                        <span className={label}>在哪（可空）</span>
                        <input value={slot.location || ''} onChange={e => patch({ location: e.target.value })} placeholder="📍" className={field} />
                    </div>
                    <div>
                        <span className={label}>跟誰（名字，頓號隔開；可空）</span>
                        <input value={slot.with || ''} onChange={e => patch({ with: e.target.value })} placeholder="👥" className={field} />
                    </div>
                    <div>
                        <span className={label}>備註（一句話描述）</span>
                        <ExpandableTextarea value={slot.description || ''} onChange={v => patch({ description: v })} title="備註" rows={2}
                            placeholder="可空" className={`${field} resize-none`} />
                    </div>
                    {withThought && (
                        <div>
                            <span className={label}>這段的內心獨白（聊到這個時段時 TA 心裡在想的）</span>
                            <ExpandableTextarea value={slot.innerThought || ''} onChange={v => patch({ innerThought: v })} title="內心獨白" rows={3}
                                placeholder="可空" className={`${field} resize-none`} />
                        </div>
                    )}
                    {slot.todoId && (
                        <div className="flex items-center gap-1.5 text-[12px] text-amber-600">
                            <span className="rounded-full bg-amber-50 px-2 py-0.5">☐ 在做：{todoTitle || '一條待辦'}</span>
                            <button onClick={() => patch({ todoId: undefined })} className="text-slate-400 underline">不連了</button>
                        </div>
                    )}
                </section>
                {!canSave && <div className="px-1 text-[12px] text-slate-400">寫上「在做什麼」才能存。</div>}
                {!isNew && onDelete && (
                    confirmDelete ? (
                        <div className="rounded-2xl bg-rose-50 border border-rose-100 p-3 flex items-center gap-2">
                            <span className="flex-1 text-[12px] text-rose-500">刪掉這段？{'\n'}只剩這段的話，這天的日程會整個刪掉。</span>
                            <button onClick={() => setConfirmDelete(false)} className="rounded-full bg-white px-3 py-1.5 text-[12px] font-bold text-slate-500">不刪</button>
                            <button onClick={() => void run(onDelete)} disabled={busy} className="rounded-full bg-rose-500 px-3 py-1.5 text-[12px] font-bold text-white disabled:opacity-40">刪掉</button>
                        </div>
                    ) : (
                        <button onClick={() => setConfirmDelete(true)} className="w-full rounded-2xl border border-rose-100 bg-white/70 py-2.5 text-[13px] font-bold text-rose-400">
                            <Trash size={14} className="inline -mt-0.5 mr-1" />刪掉這段
                        </button>
                    )
                )}
            </div>
        </div>
    );
};

export default SlotEditPage;
