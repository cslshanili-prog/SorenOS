import React, { useCallback, useEffect, useRef, useState } from 'react';

/**
 * 按住把手拖拉排序（2026-12-10 用戶回報：預設的上下箭頭一格一格點到昏）。
 *
 * - 只有把手接手勢（touch-action: none），清單其他地方照常捲動
 * - 拖的時候有一張跟著手指走的小卡；靠近捲動區上下緣會自動捲
 * - 放在哪裡由呼叫的人算（resolve：手指的 y → 目標），放開時交給 onDrop；算不出目標就沿用上一個，避免閃
 * - 把手一直都在（2027-01-02 Liora：不要先點「排序」），所以只點一下、沒拖動也會走一次 resolve → onDrop：
 *   算「放在哪一條前面」一律用 rowBelow（不含正在拖的那條），點一下算出來就是原位、不會動
 */
export interface DragSortItem { kind: string; id: string; label: string }

export interface DragSortState<T> { item: DragSortItem; x: number; y: number; target: T | null }

/** 手指的 y 底下第一條（中線在 y 以下）；rows 照畫面先後、先拿掉正在拖的那條。沒有＝放在最後 */
export const rowBelow = (rows: HTMLElement[], y: number): HTMLElement | undefined =>
    rows.find(el => { const r = el.getBoundingClientRect(); return r.top + r.height / 2 > y; });

const EDGE = 64;
const MAX_SPEED = 14;

export function useDragSort<T>(opts: {
    scrollRef: React.RefObject<HTMLElement | null>;
    resolve: (item: DragSortItem, clientY: number, clientX: number) => T | null;
    onDrop: (item: DragSortItem, target: T) => void;
}) {
    const [drag, setDrag] = useState<DragSortState<T> | null>(null);
    const latest = useRef(opts);
    latest.current = opts;
    const dragRef = useRef<DragSortState<T> | null>(null);
    const frame = useRef<number | null>(null);
    const cleanupRef = useRef<(() => void) | null>(null);

    const update = (next: DragSortState<T> | null) => { dragRef.current = next; setDrag(next); };

    const retarget = (x: number, y: number) => {
        const current = dragRef.current;
        if (!current) return;
        const target = latest.current.resolve(current.item, y, x);
        update({ ...current, x, y, target: target ?? current.target });
    };

    const autoScroll = () => {
        frame.current = null;
        const current = dragRef.current;
        const el = latest.current.scrollRef.current;
        if (!current || !el) return;
        const rect = el.getBoundingClientRect();
        let delta = 0;
        if (current.y < rect.top + EDGE) delta = -Math.ceil(MAX_SPEED * (1 - Math.max(0, current.y - rect.top) / EDGE));
        else if (current.y > rect.bottom - EDGE) delta = Math.ceil(MAX_SPEED * (1 - Math.max(0, rect.bottom - current.y) / EDGE));
        if (delta) {
            const before = el.scrollTop;
            el.scrollTop += delta;
            if (el.scrollTop !== before) retarget(current.x, current.y);
        }
        frame.current = requestAnimationFrame(autoScroll);
    };

    const finish = (drop: boolean) => {
        const current = dragRef.current;
        cleanupRef.current?.();
        cleanupRef.current = null;
        if (frame.current != null) cancelAnimationFrame(frame.current);
        frame.current = null;
        update(null);
        if (drop && current?.target != null) latest.current.onDrop(current.item, current.target);
    };

    const start = useCallback((item: DragSortItem, event: React.PointerEvent) => {
        if (event.button !== 0 && event.pointerType === 'mouse') return;
        event.preventDefault();
        event.stopPropagation();
        const { clientX: x, clientY: y } = event;
        update({ item, x, y, target: latest.current.resolve(item, y, x) });
        try { (navigator as Navigator & { vibrate?: (ms: number) => boolean }).vibrate?.(8); } catch { /* 不支援就算了 */ }
        const prevSelect = document.body.style.userSelect;
        document.body.style.userSelect = 'none';
        const onMove = (e: PointerEvent) => { e.preventDefault(); retarget(e.clientX, e.clientY); };
        const onUp = () => finish(true);
        const onCancel = () => finish(false);
        const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') finish(false); };
        window.addEventListener('pointermove', onMove, { passive: false });
        window.addEventListener('pointerup', onUp);
        window.addEventListener('pointercancel', onCancel);
        window.addEventListener('keydown', onKey);
        cleanupRef.current = () => {
            window.removeEventListener('pointermove', onMove);
            window.removeEventListener('pointerup', onUp);
            window.removeEventListener('pointercancel', onCancel);
            window.removeEventListener('keydown', onKey);
            document.body.style.userSelect = prevSelect;
        };
        frame.current = requestAnimationFrame(autoScroll);
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, []);

    useEffect(() => () => { cleanupRef.current?.(); if (frame.current != null) cancelAnimationFrame(frame.current); }, []);

    const ghost = drag ? (
        // 小卡浮在手指上方，不擋住要放的那條線
        <div className="fixed z-[400] pointer-events-none left-4 right-4 flex justify-center" style={{ top: drag.y - 64 }} aria-hidden data-testid="drag-ghost">
            <div className="max-w-[85%] rounded-full bg-slate-800/90 shadow-2xl px-4 py-2 text-[12px] font-bold text-white truncate">{drag.item.label}</div>
        </div>
    ) : null;

    return { drag, start, ghost };
}

/** 六點把手：按住拖（放在每列最前面） */
export const DragHandle: React.FC<{ label: string; onStart: (event: React.PointerEvent) => void; className?: string }> = ({ label, onStart, className }) => (
    <button type="button" aria-label={`按住拖動 ${label}`} onPointerDown={onStart} onContextMenu={e => e.preventDefault()}
        className={`w-9 h-9 shrink-0 flex items-center justify-center rounded-lg text-slate-400 active:bg-slate-100 cursor-grab active:cursor-grabbing ${className || ''}`}
        style={{ touchAction: 'none' }}>
        <svg viewBox="0 0 20 20" fill="currentColor" className="w-4 h-4" aria-hidden>
            {[5, 10, 15].flatMap(cy => [7, 13].map(cx => <circle key={`${cx}-${cy}`} cx={cx} cy={cy} r={1.6} />))}
        </svg>
    </button>
);

/** 放下去的位置：一條細線 */
export const DropLine: React.FC<{ className?: string }> = ({ className }) => (
    <div className={`h-1 rounded-full bg-primary mx-3 ${className || ''}`} aria-hidden data-testid="drop-line" />
);
