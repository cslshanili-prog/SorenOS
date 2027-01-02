/** 生活紀錄的配色與共用小元件（plans/life-record.md）。米白底、每個模組一個顏色；頁面一律全螢幕。 */
import React, { useRef, useState } from 'react';
import { Barbell, CaretLeft, CaretRight, Drop, Pill, Receipt, Trash, type Icon } from '@phosphor-icons/react';
import type { LifeRecord, LifeRecordModule } from '../../types';
import { addDays, dayTitle } from '../../utils/calendarView';

export const LIFE_BG = '#f6f3ec';
export const LIFE_INK = '#463d36';
export const LIFE_SUB = '#7b6f65';
export const LIFE_LINE = '#e6dfd3';
export const LIFE_BROWN = '#8b6f5a';

export interface LifeTheme { name: string; accent: string; tint: string; line: string; Icon: Icon }
export const LIFE_THEMES: Record<LifeRecordModule, LifeTheme> = {
    med: { name: '藥盒', accent: '#3e7c6f', tint: '#f0f6f1', line: '#bfdcd3', Icon: Pill },
    period: { name: '生理期', accent: '#a34a5e', tint: '#fcf3f3', line: '#e7c3ca', Icon: Drop },
    expense: { name: '記帳', accent: '#8a6629', tint: '#fdf9ec', line: '#e2d0a8', Icon: Receipt },
    exercise: { name: '鍛鍊', accent: '#5d7345', tint: '#f5f8ee', line: '#ccd8b6', Icon: Barbell },
};

export const lifeField = 'w-full rounded-xl bg-white border border-[#e6dfd3] px-3 py-2.5 text-[15px] text-[#463d36] outline-none focus:border-[#b79f8c] placeholder:text-[#b5aa9e]';

const roundBtn = 'h-10 w-10 shrink-0 rounded-full bg-white grid place-items-center text-[#7b6f65] shadow-sm active:scale-95 transition-transform';

/** 全螢幕的一頁：頂端固定（左上返回、中間標題、右邊放動作），底下自己捲 */
export const LifePage: React.FC<{
    title: string; sub?: string; onBack: () => void; right?: React.ReactNode; children: React.ReactNode; label?: string;
}> = ({ title, sub, onBack, right, children, label }) => (
    <div className="absolute inset-0 z-40 flex flex-col animate-fade-in" style={{ background: LIFE_BG, color: LIFE_INK }} role="dialog" aria-label={label || title}>
        <div className="shrink-0 px-4 pb-2 flex items-center gap-2" style={{ paddingTop: 'calc(var(--chrome-top, 0px) + 8px)' }}>
            <button type="button" onClick={onBack} aria-label="返回" className={roundBtn}><CaretLeft size={18} /></button>
            <div className="min-w-0 flex-1 text-center">
                <div className="truncate text-[16px] font-bold">{title}</div>
                {sub && <div className="truncate text-[11px]" style={{ color: LIFE_SUB }}>{sub}</div>}
            </div>
            <div className="min-w-10 flex justify-end">{right}</div>
        </div>
        <div className="flex-1 min-h-0 overflow-y-auto no-scrollbar px-4 pt-2 space-y-3" style={{ paddingBottom: 'calc(var(--safe-bottom, 0px) + 32px)' }}>{children}</div>
    </div>
);

export const SaveButton: React.FC<{ onClick: () => void; disabled?: boolean; accent?: string }> = ({ onClick, disabled, accent = LIFE_BROWN }) => (
    <button type="button" onClick={onClick} disabled={disabled} className="h-10 rounded-full px-5 text-[13px] font-bold text-white shadow-sm disabled:opacity-40" style={{ background: accent }}>存</button>
);

export const Card: React.FC<{ title?: React.ReactNode; right?: React.ReactNode; children: React.ReactNode }> = ({ title, right, children }) => (
    <section className="rounded-[1.5rem] bg-white p-4 shadow-sm">
        {(title || right) && (
            <div className="mb-2 flex items-center justify-between gap-2">
                <h2 className="text-[13px] font-bold" style={{ color: LIFE_INK }}>{title}</h2>
                {right}
            </div>
        )}
        {children}
    </section>
);

export const Field: React.FC<{ label: string; hint?: string; children: React.ReactNode }> = ({ label, hint, children }) => (
    <label className="block">
        <span className="block px-1 pb-1 text-[12px] font-bold" style={{ color: LIFE_SUB }}>{label}</span>
        {children}
        {hint && <span className="block px-1 pt-1 text-[11px] leading-relaxed" style={{ color: LIFE_SUB }}>{hint}</span>}
    </label>
);

/** 一排擇一的按鈕 */
export function Segments<T extends string | number>({ value, options, onChange, accent = LIFE_BROWN, label, cols }: {
    value: T; options: readonly (readonly [T, string])[]; onChange: (v: T) => void; accent?: string; label: string;
    /** 選項多、一行放不下時排成幾欄 */
    cols?: 3;
}) {
    return (
        <div className={cols ? 'grid grid-cols-3 gap-1.5' : 'flex flex-wrap gap-1.5'} role="group" aria-label={label}>
            {options.map(([v, text]) => (
                <button key={String(v)} type="button" onClick={() => onChange(v)} aria-pressed={v === value}
                    className="min-h-10 flex-1 rounded-xl border px-3 text-[13px] font-bold whitespace-nowrap"
                    style={v === value ? { background: accent, borderColor: accent, color: '#fff' } : { background: '#fff', borderColor: LIFE_LINE, color: LIFE_SUB }}>
                    {text}
                </button>
            ))}
        </div>
    );
}

export const Toggle: React.FC<{ on: boolean; onChange: (on: boolean) => void; label: string; sub?: string; accent?: string; icon?: React.ReactNode }> = ({ on, onChange, label, sub, accent = LIFE_BROWN, icon }) => (
    <button type="button" role="switch" aria-checked={on} aria-label={label} onClick={() => onChange(!on)} className="flex w-full items-center gap-3 py-2 text-left">
        {icon}
        <span className="min-w-0 flex-1">
            <span className="block text-[14px] font-bold" style={{ color: LIFE_INK }}>{label}</span>
            {sub && <span className="block text-[11px] leading-relaxed" style={{ color: LIFE_SUB }}>{sub}</span>}
        </span>
        <span className="relative h-7 w-12 shrink-0 rounded-full transition-colors" style={{ background: on ? accent : '#ddd5c8' }}>
            <span className={`absolute top-0.5 left-0 h-6 w-6 rounded-full bg-white shadow transition-transform ${on ? 'translate-x-[1.375rem]' : 'translate-x-0.5'}`} />
        </span>
    </button>
);

/** 刪除：在頁面最底下，按了先問一次 */
export const DeleteBlock: React.FC<{ label: string; ask: string; onDelete: () => Promise<void> }> = ({ label, ask, onDelete }) => {
    const [asking, setAsking] = useState(false);
    const [busy, setBusy] = useState(false);
    if (!asking) {
        return (
            <button type="button" onClick={() => setAsking(true)} className="mt-4 w-full rounded-2xl border border-rose-200 bg-white/70 py-3 text-[13px] font-bold text-rose-500">
                <Trash size={14} className="inline -mt-0.5 mr-1" />{label}
            </button>
        );
    }
    return (
        <div className="mt-4 rounded-2xl border border-rose-200 bg-rose-50 p-3 flex items-center gap-2">
            <span className="flex-1 text-[12px] leading-relaxed text-rose-600">{ask}</span>
            <button type="button" onClick={() => setAsking(false)} className="h-9 shrink-0 rounded-full bg-white px-3 text-[12px] font-bold text-slate-500">不刪</button>
            <button type="button" disabled={busy} onClick={() => { setBusy(true); void onDelete().finally(() => setBusy(false)); }} className="h-9 shrink-0 rounded-full bg-rose-500 px-3 text-[12px] font-bold text-white disabled:opacity-40">刪掉</button>
        </div>
    );
};

/** 左右滑：滑動距離夠、而且是橫的才算 */
export const useSwipe = (onSwipe: (dir: 1 | -1) => void) => {
    const from = useRef<{ x: number; y: number } | null>(null);
    return {
        onTouchStart: (e: React.TouchEvent) => { const t = e.touches[0]; from.current = e.touches.length === 1 ? { x: t.clientX, y: t.clientY } : null; },
        onTouchEnd: (e: React.TouchEvent) => {
            const s = from.current;
            from.current = null;
            if (!s) return;
            const dx = e.changedTouches[0].clientX - s.x;
            const dy = e.changedTouches[0].clientY - s.y;
            if (Math.abs(dx) > 48 && Math.abs(dx) > Math.abs(dy) * 1.5) onSwipe(dx < 0 ? 1 : -1);
        },
    };
};

/** 模組頁上面那條：看哪一天，能一天一天翻（左右滑也行） */
export const DayBar: React.FC<{ day: string; today: string; onChange: (day: string) => void }> = ({ day, today, onChange }) => {
    const swipe = useSwipe(dir => onChange(addDays(day, dir)));
    return (
        <div className="flex items-center gap-2" {...swipe}>
            <button type="button" aria-label="前一天" onClick={() => onChange(addDays(day, -1))} className={roundBtn}><CaretLeft size={16} /></button>
            <div className="min-w-0 flex-1 text-center">
                <div className="text-[15px] font-bold">{dayTitle(day)}</div>
                {day === today
                    ? <div className="text-[11px] leading-5" style={{ color: LIFE_SUB }}>今天</div>
                    : <button type="button" onClick={() => onChange(today)} className="block w-full text-[11px] font-bold leading-5 underline" style={{ color: LIFE_BROWN }}>回今天</button>}
            </div>
            <button type="button" aria-label="後一天" onClick={() => onChange(addDays(day, 1))} className={roundBtn}><CaretRight size={16} /></button>
        </div>
    );
};

export const Empty: React.FC<{ children: React.ReactNode }> = ({ children }) => (
    <div className="py-1 text-[12px] leading-relaxed" style={{ color: LIFE_SUB }}>{children}</div>
);

/** 一行紀錄：點了進去改 */
export const RecordRow: React.FC<{ main: React.ReactNode; sub?: React.ReactNode; right?: React.ReactNode; onClick: () => void; label: string }> = ({ main, sub, right, onClick, label }) => (
    <button type="button" onClick={onClick} aria-label={label} className="flex w-full items-center gap-2 border-t border-[#f0eadf] py-2.5 text-left first:border-t-0">
        <span className="min-w-0 flex-1">
            <span className="block text-[14px] leading-snug break-words">{main}</span>
            {sub && <span className="block text-[11px] leading-relaxed" style={{ color: LIFE_SUB }}>{sub}</span>}
        </span>
        {right}
        <CaretRight size={14} className="shrink-0 text-[#c9beb0]" />
    </button>
);

export const AddButton: React.FC<{ onClick: () => void; children: React.ReactNode; accent: string }> = ({ onClick, children, accent }) => (
    <button type="button" onClick={onClick} className="w-full rounded-2xl border border-dashed py-3 text-[13px] font-bold" style={{ borderColor: accent, color: accent }}>{children}</button>
);

/** 「小明幫你記的」；自己記的不標 */
export const byWhom = (r: Pick<LifeRecord, 'recordedBy' | 'recordedByName'>): string => (r.recordedBy === 'user' ? '' : `${r.recordedByName || '角色'}幫你記的`);
