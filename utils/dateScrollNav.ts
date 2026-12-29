/**
 * 見面畫面右側的跳轉鈕（2026-12-29，Liora：「最頂端、上一則、下一則、最底部」）。
 *
 * 只算「要捲到哪」，不碰 DOM：畫面那半在 components/date/DateScrollNav.tsx。
 * - 一則＝一個 `[data-date-msg-id]`（你說的、角色說的都算），生成中那塊也算一則
 * - 「讀到哪」是閱讀區頂端往下 inset 那條線（頂端被選單鍵、演員列蓋住的那段不算）
 * - 上一則：線上方最近的一則的開頭；正在讀一則長回覆的中間，先回到這則的開頭
 * - 下一則：線下方最近的一則的開頭；後面已經整段看得到（捲到底了）就不動
 */

import type { DateAppearance, DateScrollNavMode } from '../types';

export type ScrollNavDir = 'top' | 'prev' | 'next' | 'bottom';

export interface ScrollNavGeometry {
    /** 現在捲到哪（scrollTop） */
    scrollTop: number;
    /** 最多能捲到哪（scrollHeight - clientHeight） */
    maxScroll: number;
    /** 閱讀區頂端被蓋住的高度：一則捲到這條線下面才算「從這則開始讀」 */
    inset: number;
    /** 每一則的開頭在捲動座標裡的位置（跟 scrollTop 同一把尺），由上往下 */
    tops: number[];
}

/** 差幾個像素以內算「已經在那」：避免捲完差一兩點又要再捲一次 */
export const SCROLL_NAV_EPS = 8;

/** 內容比畫面高多少才算「捲得動」、才把按鈕放出來 */
export const SCROLL_NAV_MIN_OVERFLOW = 24;

/** 捲動時出現的模式，停下來多久收起（毫秒） */
export const SCROLL_NAV_IDLE_MS = 2500;

export const SCROLL_NAV_MODES: { id: DateScrollNavMode; label: string }[] = [
    { id: 'auto', label: '捲動時出現' },
    { id: 'always', label: '一直顯示' },
    { id: 'off', label: '不要' },
];

/** 沒設＝捲動時出現 */
export const resolveScrollNavMode = (appearance?: DateAppearance): DateScrollNavMode => {
    const mode = appearance?.scrollNav;
    return mode === 'always' || mode === 'off' ? mode : 'auto';
};

const clamp = (value: number, max: number) => Math.max(0, Math.min(max, value));

/** 這個方向要捲到哪；已經在那、沒地方去就回 null（按鈕顯示成灰的） */
export const scrollNavTarget = (dir: ScrollNavDir, geo: ScrollNavGeometry): number | null => {
    const max = Math.max(0, geo.maxScroll);
    const pos = clamp(geo.scrollTop, max);
    const atTop = pos <= 1;
    const atBottom = pos >= max - 1;
    if (dir === 'top') return atTop ? null : 0;
    if (dir === 'bottom') return atBottom ? null : max;
    const line = pos + geo.inset;
    if (dir === 'prev') {
        if (atTop) return null;
        let best: number | null = null;
        for (const t of geo.tops) if (t < line - SCROLL_NAV_EPS && (best === null || t > best)) best = t;
        return best === null ? 0 : clamp(best - geo.inset, max);
    }
    if (atBottom) return null;
    let best: number | null = null;
    for (const t of geo.tops) if (t > line + SCROLL_NAV_EPS && (best === null || t < best)) best = t;
    return best === null ? max : clamp(best - geo.inset, max);
};

/** 四顆鈕各自能不能按 */
export const scrollNavState = (geo: ScrollNavGeometry): Record<ScrollNavDir, boolean> => ({
    top: scrollNavTarget('top', geo) !== null,
    prev: scrollNavTarget('prev', geo) !== null,
    next: scrollNavTarget('next', geo) !== null,
    bottom: scrollNavTarget('bottom', geo) !== null,
});

/** 埋點用的方向名（固定字面量） */
export const SCROLL_NAV_DIR_LABEL: Record<ScrollNavDir, '最顶端' | '上一则' | '下一则' | '最底部'> = {
    top: '最顶端',
    prev: '上一则',
    next: '下一则',
    bottom: '最底部',
};
