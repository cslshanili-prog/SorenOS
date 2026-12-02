/**
 * 主動消息 2.0「功能總覽」的能力勾叉表（照上游 SullyOS 8804b3f2b）。判定在 utils/amsgCapabilities.ts，這裡只畫。
 * 紅叉的行點了照原因跳（開關、分頁）；開關不在這頁的行點了就地寫去哪開。
 */
import React from 'react';
import { CaretRight } from '@phosphor-icons/react';
import {
    CAPABILITY_ELSEWHERE, CAPABILITY_STATE_TEXT,
    type AmsgCapabilityId, type AmsgCapabilityRow, type AmsgCapabilityState,
} from '../../utils/amsgCapabilities';

const MARK_TONE: Record<AmsgCapabilityState, string> = {
    ok: 'bg-emerald-50 text-emerald-600',
    bad: 'bg-rose-50 text-rose-500',
    off: 'bg-slate-100 text-slate-400',
    checking: 'bg-slate-50 text-slate-400',
};

const StateMark: React.FC<{ state: AmsgCapabilityState }> = ({ state }) => (
    <span className={`shrink-0 grid place-items-center w-7 h-7 rounded-full ${MARK_TONE[state]}`} aria-hidden="true">
        <svg viewBox="0 0 20 20" className="w-4 h-4">
            {state === 'ok' ? <path d="m5 10.5 3.2 3.2L15 6.8" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" />
                : state === 'bad' ? <path d="m6 6 8 8M14 6l-8 8" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" />
                    : state === 'off' ? <circle cx="10" cy="10" r="5.5" fill="none" stroke="currentColor" strokeWidth="1.6" />
                        : <g fill="currentColor"><circle cx="5" cy="10" r="1.6" /><circle cx="10" cy="10" r="1.6" /><circle cx="15" cy="10" r="1.6" /></g>}
        </svg>
    </span>
);

const AmsgCapabilityTable: React.FC<{
    rows: AmsgCapabilityRow[];
    /** 現在展開「去哪開」的那一行 */
    hint: AmsgCapabilityId | null;
    onHint: (id: AmsgCapabilityId | null) => void;
    /** 紅叉或開關在這頁的行：交給外面跳 */
    onSelect: (row: AmsgCapabilityRow) => void;
}> = ({ rows, hint, onHint, onSelect }) => (
    <section aria-label="能力" className="rounded-2xl border border-slate-200 bg-white overflow-hidden">
        <div className="flex items-baseline justify-between px-4 pt-3 pb-2">
            <h4 className="font-bold text-slate-700">能力</h4>
            <span className="text-[11px] text-slate-400">現在</span>
        </div>
        {rows.map(row => {
            const elsewhere = row.cause ? undefined : CAPABILITY_ELSEWHERE[row.id];
            const open = elsewhere && hint === row.id;
            return (
                <div key={row.id} className="border-t border-slate-100" data-capability={row.id} data-state={row.state}>
                    <button
                        type="button"
                        aria-label={`${row.label}：${CAPABILITY_STATE_TEXT[row.state]}${row.note ? `，${row.note}` : ''}`}
                        aria-expanded={elsewhere ? !!open : undefined}
                        onClick={() => elsewhere ? onHint(open ? null : row.id) : onSelect(row)}
                        className="w-full flex items-center gap-3 px-4 py-3 text-left active:bg-slate-50"
                    >
                        <span className="min-w-0 flex-1">
                            <span className="block text-[13px] font-semibold text-slate-700">{row.label}</span>
                            {row.note && <span className={`block mt-0.5 text-[11px] leading-snug ${row.state === 'bad' ? 'text-rose-500' : 'text-slate-400'}`}>{row.note}</span>}
                        </span>
                        <StateMark state={row.state} />
                        <CaretRight size={14} className={`shrink-0 text-slate-300 transition-transform ${open ? 'rotate-90' : ''}`} />
                    </button>
                    {open && <p className="px-4 pb-3 -mt-1 text-[11.5px] leading-relaxed text-slate-500">{elsewhere}</p>}
                </div>
            );
        })}
    </section>
);

export default AmsgCapabilityTable;
