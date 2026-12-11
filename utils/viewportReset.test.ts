// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { armViewportReset, clearViewportDiag, formatViewportDiag, readViewportDiag, resumeViewportWatch, settleViewportReset, viewportBrokenReason, type ViewportSnapshot } from './viewportReset';

// 匯出回來畫面放大偏移（plans/todo.md 第 2 項）：上游完全不碰 viewport、回來是好的（2026-12-11 實測），
// 我們回來時也不再改 viewport
describe('回到 App 時不改 viewport', () => {
    afterEach(() => { document.head.innerHTML = ''; vi.useRealTimers(); });

    it('掛號、回來、分享結束，viewport 原封不動', () => {
        vi.useFakeTimers();
        const meta = document.createElement('meta');
        meta.name = 'viewport';
        meta.content = 'width=device-width, initial-scale=1, maximum-scale=1, user-scalable=0, viewport-fit=contain';
        document.head.appendChild(meta);
        const seen: string[] = [];
        new MutationObserver(() => seen.push(meta.content)).observe(meta, { attributes: true });
        armViewportReset();
        document.dispatchEvent(new Event('visibilitychange'));
        window.dispatchEvent(new Event('focus'));
        window.dispatchEvent(new Event('pageshow'));
        settleViewportReset();
        vi.advanceTimersByTime(5000);
        expect(meta.content).toBe('width=device-width, initial-scale=1, maximum-scale=1, user-scalable=0, viewport-fit=contain');
        expect(seen).toEqual([]);
    });
});

// 下載頁回來還是放大偏移（2026-12-11）：量得出來才自動重新整理
describe('畫面是不是破格了', () => {
    const ok: ViewportSnapshot = { innerWidth: 402, screenWidth: 402, screenHeight: 874, landscape: false, scale: 1, scrollX: 0 };

    it('好好的就不動', () => {
        expect(viewportBrokenReason(ok)).toBeNull();
        expect(viewportBrokenReason({ ...ok, landscape: true, innerWidth: 874 })).toBeNull();
        // iPad 分割畫面：版面比螢幕窄，不算壞
        expect(viewportBrokenReason({ ...ok, innerWidth: 320 })).toBeNull();
        expect(viewportBrokenReason({ ...ok, scale: 1.01, scrollX: 1 })).toBeNull();
    });

    it('放大、版面比螢幕寬、被捲到旁邊，都算壞', () => {
        expect(viewportBrokenReason({ ...ok, scale: 1.3 })).toContain('1.30');
        expect(viewportBrokenReason({ ...ok, innerWidth: 520 })).toContain('520');
        expect(viewportBrokenReason({ ...ok, landscape: true, innerWidth: 980 })).toContain('874');
        expect(viewportBrokenReason({ ...ok, scrollX: 60 })).toContain('60');
    });
});

// 拿掉改 viewport 後還是放大、也沒自動重新整理（2026-12-11 晚）：原本量的三樣都沒量到，多量幾樣
describe('多量的幾樣', () => {
    const ok: ViewportSnapshot = {
        innerWidth: 402, screenWidth: 402, screenHeight: 874, landscape: false, scale: 1, scrollX: 0,
        vvWidth: 402, vvHeight: 874, vvOffsetLeft: 0, vvOffsetTop: 0, contentWidth: 402, rootWidth: 402,
    };

    it('都對得上就不動', () => {
        expect(viewportBrokenReason(ok)).toBeNull();
        // 鍵盤升起：可視範圍變矮、往下推，寬度不變，不算壞
        expect(viewportBrokenReason({ ...ok, vvHeight: 500, vvOffsetTop: 200 })).toBeNull();
        expect(viewportBrokenReason({ ...ok, contentWidth: 404, rootWidth: 403 })).toBeNull();
    });

    it('可視範圍比版面窄、被推到旁邊、內容或 App 比畫面寬，都算壞', () => {
        expect(viewportBrokenReason({ ...ok, vvWidth: 300 })).toContain('300');
        expect(viewportBrokenReason({ ...ok, vvOffsetLeft: 40 })).toContain('40');
        expect(viewportBrokenReason({ ...ok, contentWidth: 520 })).toContain('520');
        expect(viewportBrokenReason({ ...ok, rootWidth: 520 })).toContain('520');
        // 下載頁回來量到假高度、App 被撐住
        expect(viewportBrokenReason({ ...ok, appHeight: 1984 })).toContain('1984');
        expect(viewportBrokenReason({ ...ok, appHeight: 874 })).toBeNull();
        // 全屏 PWA：基線＋底部安全區
        expect(viewportBrokenReason({ ...ok, appHeight: 874 + 34 })).toBeNull();
    });
});

describe('重新載入後照樣量，量過的留紀錄', () => {
    const iosUa = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1';
    afterEach(() => { vi.restoreAllMocks(); vi.useRealTimers(); clearViewportDiag(); sessionStorage.clear(); });

    it('掛號存在 sessionStorage，下載頁回來這頁重新載入了也照樣量', () => {
        vi.useFakeTimers();
        vi.spyOn(navigator, 'userAgent', 'get').mockReturnValue(iosUa);
        armViewportReset();
        expect(Number(sessionStorage.getItem('soren_viewport_armed_until'))).toBeGreaterThan(Date.now());
        expect(readViewportDiag().map(e => e.phase)).toEqual(['出發前']);
        clearViewportDiag();
        // 模擬重新載入：模組記憶體裡的掛號不算數，只看 sessionStorage
        resumeViewportWatch();
        vi.advanceTimersByTime(6000);
        const phases = readViewportDiag().map(e => e.phase);
        expect(phases[0]).toBe('重新載入後');
        expect(phases).toContain('回來 0.7 秒');
        expect(phases).toContain('回來 5 秒');
        expect(formatViewportDiag(readViewportDiag())).toContain('版面 ');
    });

    it('掛號過期就不量', () => {
        sessionStorage.setItem('soren_viewport_armed_until', String(Date.now() - 1000));
        vi.spyOn(navigator, 'userAgent', 'get').mockReturnValue(iosUa);
        resumeViewportWatch();
        expect(readViewportDiag()).toEqual([]);
        expect(sessionStorage.getItem('soren_viewport_armed_until')).toBeNull();
    });
});
