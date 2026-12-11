// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { nudgedViewportContent, resetViewportZoom, viewportBrokenReason, type ViewportSnapshot } from './viewportReset';

// 匯出回來畫面放大偏移（plans/todo.md 第 2 項）
describe('viewport 重設', () => {
    afterEach(() => { document.head.innerHTML = ''; vi.useRealTimers(); });

    it('只換 initial-scale 的寫法，其他設定原封不動', () => {
        const base = 'width=device-width, initial-scale=1, maximum-scale=1, user-scalable=0, viewport-fit=contain';
        const nudged = nudgedViewportContent(base);
        expect(nudged).not.toBe(base);
        expect(nudged).toContain('initial-scale=1.0');
        expect(nudged.replace('initial-scale=1.0', 'initial-scale=1')).toBe(base);
        expect(nudgedViewportContent(nudged)).toBe(base);
        expect(nudgedViewportContent('width=device-width')).toBe('width=device-width, initial-scale=1');
    });

    it('改一下再改回原文', async () => {
        const meta = document.createElement('meta');
        meta.name = 'viewport';
        meta.content = 'width=device-width, initial-scale=1, viewport-fit=cover';
        document.head.appendChild(meta);
        resetViewportZoom();
        expect(meta.content).toContain('initial-scale=1.0');
        await new Promise(r => requestAnimationFrame(() => r(null)));
        expect(meta.content).toBe('width=device-width, initial-scale=1, viewport-fit=cover');
    });

    it('中間有人改過（例如 iOS 頂端那套改 viewport-fit）就不蓋回去', async () => {
        const meta = document.createElement('meta');
        meta.name = 'viewport';
        meta.content = 'width=device-width, initial-scale=1, viewport-fit=cover';
        document.head.appendChild(meta);
        resetViewportZoom();
        meta.content = 'width=device-width, initial-scale=1, viewport-fit=contain';
        await new Promise(r => requestAnimationFrame(() => r(null)));
        expect(meta.content).toBe('width=device-width, initial-scale=1, viewport-fit=contain');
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
