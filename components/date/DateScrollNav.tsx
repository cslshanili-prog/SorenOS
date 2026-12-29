import React, { useCallback, useEffect, useRef, useState, type RefObject } from 'react';
import { CaretDoubleDown, CaretDoubleUp, CaretDown, CaretUp } from '@phosphor-icons/react';
import type { DateScrollNavMode } from '../../types';
import {
    SCROLL_NAV_DIR_LABEL, SCROLL_NAV_IDLE_MS, SCROLL_NAV_MIN_OVERFLOW, scrollNavState, scrollNavTarget,
    type ScrollNavDir, type ScrollNavGeometry,
} from '../../utils/dateScrollNav';
import { trackEvent } from '../../utils/analytics';

/**
 * 見面畫面右側那排跳轉鈕：最頂端／上一則／下一則／最底部（2026-12-29）。
 * 算法在 utils/dateScrollNav.ts；這裡只量位置、捲過去、管什麼時候出現。
 *
 * - 一則＝閱讀區裡的 `[data-date-msg-id]`，生成中那塊（date-live-reply）也算
 * - 捲動時出現：手指或滾輪捲了才冒出來，停下來 2.5 秒收起；跟著最新的字自動捲的那種不算
 * - 內容沒比畫面高（捲不動）就不出現
 */

const ANCHOR_SELECTOR = '[data-date-msg-id], [data-testid="date-live-reply"]';
/** 手指／滾輪動過之後多久內的捲動算使用者捲的（慣性滑動那一段） */
const USER_SCROLL_WINDOW_MS = 1200;
/** 連按時，上一次的平滑捲動還沒到就照它的終點算下一則；捲到了、手碰了、或過了這麼久就不算了 */
const PENDING_MS = 1500;

const BUTTONS: { dir: ScrollNavDir; label: string; Icon: typeof CaretUp }[] = [
    { dir: 'top', label: '最頂端', Icon: CaretDoubleUp },
    { dir: 'prev', label: '上一則', Icon: CaretUp },
    { dir: 'next', label: '下一則', Icon: CaretDown },
    { dir: 'bottom', label: '最底部', Icon: CaretDoubleDown },
];

interface Props {
    scrollRef: RefObject<HTMLElement | null>;
    mode: DateScrollNavMode;
    light: boolean;
    /** 選單開著之類的時候先收起來 */
    hidden?: boolean;
    /** 埋點用：見面畫面／見面記錄的閱讀頁 */
    where: '见面' | '阅读';
    /** 往上跳之前叫（見面畫面：先別跟著最新的字捲） */
    onBeforeJump?: () => void;
    /** 最底部：見面畫面交給「回到最新」那套（捲到底、接著跟）；沒給就平滑捲到底 */
    onBottom?: () => void;
}

const DateScrollNav: React.FC<Props> = ({ scrollRef, mode, light, hidden, where, onBeforeJump, onBottom }) => {
    const [scrollable, setScrollable] = useState(false);
    const [can, setCan] = useState<Record<ScrollNavDir, boolean>>({ top: false, prev: false, next: false, bottom: false });
    const [awake, setAwake] = useState(false);
    const idleTimer = useRef<number | null>(null);
    const userInputAt = useRef(0);
    const pending = useRef<{ target: number; at: number } | null>(null);
    const tracked = useRef(new Set<ScrollNavDir>());

    const geometry = useCallback((withTops: boolean): ScrollNavGeometry | null => {
        const el = scrollRef.current;
        if (!el) return null;
        const maxScroll = Math.max(0, el.scrollHeight - el.clientHeight);
        const p = pending.current;
        const scrollTop = p && Date.now() - p.at < PENDING_MS ? p.target : el.scrollTop;
        const inset = parseFloat(getComputedStyle(el).paddingTop) || 0;
        let tops: number[] = [];
        if (withTops) {
            const box = el.getBoundingClientRect();
            tops = Array.from(el.querySelectorAll<HTMLElement>(ANCHOR_SELECTOR))
                .filter(node => node.getClientRects().length > 0) // 藏起來的（生成中那塊沒在生成時）不算
                .map(node => node.getBoundingClientRect().top - box.top + el.scrollTop);
        }
        return { scrollTop, maxScroll, inset, tops };
    }, [scrollRef]);

    const refresh = useCallback(() => {
        const geo = geometry(false);
        if (!geo) return;
        setScrollable(geo.maxScroll > SCROLL_NAV_MIN_OVERFLOW);
        const next = scrollNavState(geo);
        setCan(prev => (prev.top === next.top && prev.prev === next.prev && prev.next === next.next && prev.bottom === next.bottom ? prev : next));
    }, [geometry]);

    const wake = useCallback(() => {
        setAwake(true);
        if (idleTimer.current !== null) window.clearTimeout(idleTimer.current);
        idleTimer.current = window.setTimeout(() => setAwake(false), SCROLL_NAV_IDLE_MS);
    }, []);

    useEffect(() => () => { if (idleTimer.current !== null) window.clearTimeout(idleTimer.current); }, []);

    useEffect(() => {
        const el = scrollRef.current;
        if (!el || mode === 'off') return;
        let frame = 0;
        const onScroll = () => {
            if (pending.current && Math.abs(el.scrollTop - pending.current.target) <= 1) pending.current = null;
            if (!frame) frame = requestAnimationFrame(() => { frame = 0; refresh(); });
            if (Date.now() - userInputAt.current < USER_SCROLL_WINDOW_MS) wake();
        };
        const onUserInput = () => {
            userInputAt.current = Date.now();
            pending.current = null;
        };
        el.addEventListener('scroll', onScroll, { passive: true });
        el.addEventListener('touchmove', onUserInput, { passive: true });
        el.addEventListener('wheel', onUserInput, { passive: true });
        el.addEventListener('touchend', onUserInput, { passive: true });
        const ro = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(() => refresh()) : null;
        ro?.observe(el);
        if (el.firstElementChild) ro?.observe(el.firstElementChild);
        refresh();
        return () => {
            if (frame) cancelAnimationFrame(frame);
            el.removeEventListener('scroll', onScroll);
            el.removeEventListener('touchmove', onUserInput);
            el.removeEventListener('wheel', onUserInput);
            el.removeEventListener('touchend', onUserInput);
            ro?.disconnect();
        };
    }, [scrollRef, mode, refresh, wake]);

    const jump = (dir: ScrollNavDir) => {
        const el = scrollRef.current;
        if (!el) return;
        wake();
        if (!tracked.current.has(dir)) {
            tracked.current.add(dir);
            trackEvent('点见面跳转按钮', { 方向: SCROLL_NAV_DIR_LABEL[dir], 位置: where });
        }
        const toLatest = () => { pending.current = null; onBottom!(); };
        if (dir === 'bottom' && onBottom) { toLatest(); return; }
        const geo = geometry(dir === 'prev' || dir === 'next');
        if (!geo) return;
        const target = scrollNavTarget(dir, geo);
        if (target === null) return;
        // 下一則已經沒有了＝到底：見面畫面照「回到最新」接著跟
        if (target >= geo.maxScroll - 1 && onBottom) { toLatest(); return; }
        onBeforeJump?.();
        pending.current = { target, at: Date.now() };
        el.scrollTo({ top: target, behavior: 'smooth' });
    };

    if (mode === 'off' || !scrollable) return null;
    const shown = !hidden && (mode === 'always' || awake);
    const button = light
        ? 'bg-stone-200/85 text-stone-500 border-stone-300/60'
        : 'bg-white/15 text-white/75 border-white/10';

    return (
        <div role="toolbar" aria-label="跳轉" aria-hidden={!shown} data-testid="date-scroll-nav" data-shown={shown ? 'true' : 'false'}
            className={`date-scroll-nav absolute right-1.5 top-1/2 -translate-y-1/2 z-30 flex flex-col gap-2 transition-opacity duration-300 ${shown ? 'opacity-100' : 'opacity-0 pointer-events-none'}`}
            onClick={e => e.stopPropagation()}
            onPointerEnter={() => { if (mode === 'auto' && shown) wake(); }}>
            {BUTTONS.map(({ dir, label, Icon }) => (
                <button key={dir} type="button" aria-label={label} title={label} data-dir={dir} disabled={!can[dir]} tabIndex={shown ? 0 : -1}
                    onClick={() => jump(dir)}
                    className={`date-scroll-nav-btn w-9 h-9 rounded-full flex items-center justify-center border shadow-md backdrop-blur-md active:scale-90 transition disabled:opacity-30 ${button}`}>
                    <Icon size={16} weight="bold" />
                </button>
            ))}
        </div>
    );
};

export default DateScrollNav;
