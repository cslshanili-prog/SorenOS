/**
 * 名字排成一行時用多大的字（2026-12-26）。純邏輯。
 *
 * 見面入口、感知頁的英文名以前會折成兩行：入口那頁壓到底下「＋ 一起見面／你」那排，
 * 感知頁的大寫名字貼著螢幕左邊。改成一律排一行、長了就縮小。
 *
 * 照字估寬度：中日韓全形、emoji 算 1 個字寬，大寫字母（或整個名字是大寫顯示）0.72，其他 0.6，空格 0.3，
 * 每個字再加一份字距（CSS 的字距最後一個字後面也有；畫面那頭用 text-indent 補一份讓名字置中，所以多算一份）。
 * 估得偏寬一點：寧可小一號，也別被省略號切掉。
 * 回傳的是容器寬度的百分比（cqw），畫面那頭夾在原本的字級和最小字級之間（CSS 的 min()／max()）；
 * 縮到 `tightBelow` 以下就把字距收緊再算一次。收緊了還放不下，畫面那頭用省略號（title 帶全名）。
 */

export interface NameFitOptions {
    /** 名字能用的寬度（容器寬度的百分比） */
    width: number;
    /** 平常的字距（em） */
    spacing: number;
    /** 太長時收緊到的字距（em） */
    tightSpacing: number;
    /** 照平常字距算出來的字級小於這個（cqw）就改用收緊的字距 */
    tightBelow: number;
    /** 畫面上是全大寫（text-transform: uppercase） */
    upper?: boolean;
}

export interface NameFit {
    /** 一行放得下的字級（cqw），往下取到小數一位 */
    cqw: number;
    /** 用哪個字距（em） */
    spacing: number;
}

const isWide = (ch: string): boolean =>
    /[⺀-鿿가-힯豈-﫿＀-￯぀-ヿ]/.test(ch) || (ch.codePointAt(0) ?? 0) >= 0x1f000;

/** 名字照這個字距排一行大約幾個 em 寬（含每個字後面的字距和置中補的那一份） */
export function nameEms(name: string, spacing: number, upper = false): number {
    const chars = [...(name.trim() || '？')];
    const glyphs = chars.reduce((n, ch) => {
        if (isWide(ch)) return n + 1;
        if (/\s/.test(ch)) return n + 0.3;
        if (/[A-Z]/.test(ch) || (upper && /[a-z]/.test(ch))) return n + 0.72;
        return n + 0.6;
    }, 0);
    return glyphs + (chars.length + 1) * spacing;
}

const floor1 = (n: number) => Math.floor(n * 10) / 10;

export function fitNameOneLine(name: string, opts: NameFitOptions): NameFit {
    const at = (spacing: number) => opts.width / Math.max(1, nameEms(name, spacing, opts.upper));
    const normal = at(opts.spacing);
    if (normal >= opts.tightBelow) return { cqw: floor1(normal), spacing: opts.spacing };
    return { cqw: floor1(at(opts.tightSpacing)), spacing: opts.tightSpacing };
}

/** 見面入口（components/date/DateEntryPage.tsx）名字那行：容器是整張畫布，名字那塊佔 80% 寬 */
export const ENTRY_NAME_FIT: NameFitOptions = { width: 78, spacing: 0.22, tightSpacing: 0.1, tightBelow: 4.2 };

/** 見面入口名字的字級：原本的 clamp(19px,5.5cqw,29px) 放得下就照舊，放不下才縮，最小 13px */
export function entryNameStyle(name: string): { fontSize: string; letterSpacing: string; textIndent: string } {
    const fit = fitNameOneLine(name, ENTRY_NAME_FIT);
    return {
        fontSize: `max(13px, min(clamp(19px, 5.5cqw, 29px), ${fit.cqw}cqw))`,
        letterSpacing: `${fit.spacing}em`,
        textIndent: `${fit.spacing}em`,
    };
}

/** 感知頁（apps/DateApp.tsx 的 mode 'peek'）大寫名字：容器是整行，名字最多佔 88% 寬 */
export const PEEK_NAME_FIT: NameFitOptions = { width: 86, spacing: 0.3, tightSpacing: 0.14, tightBelow: 4.6, upper: true };

/** 感知頁名字的字級：原本 36px（text-4xl）放得下就照舊，最小 15px */
export function peekNameStyle(name: string): { fontSize: string; letterSpacing: string; textIndent: string } {
    const fit = fitNameOneLine(name, PEEK_NAME_FIT);
    return {
        fontSize: `max(15px, min(2.25rem, ${fit.cqw}cqw))`,
        letterSpacing: `${fit.spacing}em`,
        textIndent: `${fit.spacing}em`,
    };
}
