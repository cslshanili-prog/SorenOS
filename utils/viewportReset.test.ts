// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { armViewportReset, settleViewportReset, viewportBrokenReason, type ViewportSnapshot } from './viewportReset';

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
