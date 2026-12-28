/// <reference types="vitest" />
/**
 * utils/iosStandalone.keyboard.test.ts — 鍵盤態佈局的迴歸守衛。
 *
 * 背景：iOS 全屏 PWA 下 body 高度會比可視區多出一段底部安全區（給 home 條留位），
 * `.ios-keyboard-open` 一掛，外殼就鋪到那段溢出區、聊天輸入欄同時收掉自己的讓位間隙。
 * 兩個動作合起來淨位移為 0，前提是「標記掛上」和「app 高度收到鍵盤上方」同時發生。
 * 只要有一邊先動，輸入條就整條沉出屏幕、home 條騎到輸入框上。
 *
 * 這裡釘住的不變式：鍵盤態只認 visualViewport 真的變矮，不認焦點事件。
 *
 * @vitest-environment jsdom
 */

import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';

const SCREEN_H = 852; // 豎屏可視高度
const SAFE_BOTTOM = 34; // home 條安全區
const SAFE_TOP = 44;
const KEYBOARD_H = 336;

type Listener = () => void;
let vvListeners: Record<string, Listener[]>;
let visualViewport: { height: number; offsetTop: number; addEventListener: (t: string, fn: Listener) => void; removeEventListener: () => void };

const setupIOSStandalone = () => {
    vvListeners = { resize: [], scroll: [] };
    visualViewport = {
        height: SCREEN_H,
        offsetTop: 0,
        addEventListener: (type: string, fn: Listener) => { (vvListeners[type] ||= []).push(fn); },
        removeEventListener: () => {},
    };
    Object.defineProperty(window, 'visualViewport', { value: visualViewport, configurable: true, writable: true });
    Object.defineProperty(window, 'innerHeight', { value: SCREEN_H, configurable: true, writable: true });
    Object.defineProperty(navigator, 'userAgent', {
        value: 'Mozilla/5.0 (iPhone; CPU iPhone OS 26_0 like Mac OS X) AppleWebKit/605.1.15',
        configurable: true,
    });
    window.matchMedia = ((query: string) => ({
        matches: query.includes('standalone'),
        media: query,
        onchange: null,
        addListener: () => {}, removeListener: () => {},
        addEventListener: () => {}, removeEventListener: () => {},
        dispatchEvent: () => false,
    })) as typeof window.matchMedia;
    window.scrollTo = vi.fn() as typeof window.scrollTo;

    // jsdom 不認 env()，安全區探針會讀到 0，那段 34px 溢出區就不存在、用例也就測不到錯位。
    // 認出探針（fixed + hidden 的臨時 div）後返回真機數值，其餘元素照常走 jsdom。
    const realGetComputedStyle = window.getComputedStyle.bind(window);
    vi.spyOn(window, 'getComputedStyle').mockImplementation(((el: Element, pseudo?: string | null) => {
        const style = (el as HTMLElement).style;
        if (style?.position === 'fixed' && style?.visibility === 'hidden') {
            return { paddingTop: `${SAFE_TOP}px`, paddingBottom: `${SAFE_BOTTOM}px` } as CSSStyleDeclaration;
        }
        return realGetComputedStyle(el as Element, pseudo as string | undefined);
    }) as typeof window.getComputedStyle);
};

/** 重新加載模塊再裝載，繞開「只裝一次」的單例標誌，順帶清掉基線高度等模塊級狀態。 */
const install = async () => {
    vi.resetModules();
    const mod = await import('./iosStandalone');
    mod.installIOSStandaloneWorkaround();
    return mod;
};

const emitViewportResize = (height: number) => {
    visualViewport.height = height;
    vvListeners.resize.forEach(fn => fn());
};

const focusTextarea = () => {
    const textarea = document.createElement('textarea');
    document.body.appendChild(textarea);
    textarea.focus();
    textarea.dispatchEvent(new FocusEvent('focusin', { bubbles: true }));
    return textarea;
};

const appHeight = () => document.documentElement.style.getPropertyValue('--app-height');
const inKeyboardMode = () => document.body.classList.contains('ios-keyboard-open');

describe('iOS 全屏 PWA 鍵盤態', () => {
    beforeEach(() => {
        document.body.className = '';
        document.body.innerHTML = '';
        document.documentElement.removeAttribute('style');
        document.documentElement.removeAttribute('data-ios-status-bar-contained');
        setupIOSStandalone();
    });

    afterEach(() => {
        vi.restoreAllMocks();
    });

    it('無鍵盤時 app 高度 = 可視高度 + 底部安全區（那段溢出區留給 home 條）', async () => {
        await install();
        expect(appHeight()).toBe(`${SCREEN_H + SAFE_BOTTOM}px`);
        expect(inKeyboardMode()).toBe(false);
    });

    // 迴歸守衛：輸入框拿到焦點不等於鍵盤彈出來了。設備上鍵盤彈不出來時（外接鍵盤、輸入法異常），
    // 舊實現照樣掛標記，外殼鋪到那 34px 溢出區、輸入欄又收掉讓位間隙，輸入條整條沉出屏幕。
    it('contain 的零安全區不回退 44px，延遲縮小的視口重新建立高度基線', async () => {
        document.documentElement.setAttribute('data-ios-status-bar-contained', '');
        vi.mocked(window.getComputedStyle).mockReturnValue({ paddingTop: '0px', paddingBottom: '0px' } as CSSStyleDeclaration);
        await install();
        expect(document.documentElement.style.getPropertyValue('--standalone-safe-area-top')).toBe('0px');
        emitViewportResize(SCREEN_H - 62);
        expect(appHeight()).toBe(`${SCREEN_H - 62}px`);
        expect(inKeyboardMode()).toBe(false);
        focusTextarea();
        emitViewportResize(SCREEN_H - 62 - KEYBOARD_H);
        expect(inKeyboardMode()).toBe(true);
        expect(appHeight()).toBe(`${SCREEN_H - 62 - KEYBOARD_H}px`);
        emitViewportResize(SCREEN_H - 62);
        expect(inKeyboardMode()).toBe(false);
        expect(appHeight()).toBe(`${SCREEN_H - 62}px`);
    });

    it('contain 只觸發 visualViewport resize 時也丟掉啟動前讀到的 cover 安全區', async () => {
        document.documentElement.setAttribute('data-ios-status-bar-contained', '');
        await install();
        vi.mocked(window.getComputedStyle).mockReturnValue({ paddingTop: '0px', paddingBottom: '0px' } as CSSStyleDeclaration);
        emitViewportResize(SCREEN_H);
        expect(document.documentElement.style.getPropertyValue('--standalone-safe-area-top')).toBe('0px');
        emitViewportResize(SCREEN_H - 62);
        expect(document.documentElement.style.getPropertyValue('--standalone-safe-area-top')).toBe('0px');
        expect(document.documentElement.style.getPropertyValue('--standalone-safe-area-bottom')).toBe('0px');
        expect(appHeight()).toBe(`${SCREEN_H - 62}px`);
    });

    it('焦點進來但可視區沒變矮 → 不進鍵盤態，高度不動', async () => {
        await install();
        focusTextarea();

        expect(inKeyboardMode()).toBe(false);
        expect(appHeight()).toBe(`${SCREEN_H + SAFE_BOTTOM}px`);
    });

    it('可視區真的變矮 → 標記和高度一起進鍵盤態', async () => {
        await install();
        focusTextarea();
        emitViewportResize(SCREEN_H - KEYBOARD_H);

        expect(inKeyboardMode()).toBe(true);
        expect(appHeight()).toBe(`${SCREEN_H - KEYBOARD_H}px`);
    });

    // 迴歸守衛：聚焦中的輸入框被 React 卸載時（退出聊天頁），WebKit 不派發 focusout。
    // 舊實現只有 focusout 能摘標記，於是標記永久卡在 body 上，全局界面底部一直錯位。
    it('輸入框被直接移除、沒有 focusout → 鍵盤收起後標記不殘留', async () => {
        await install();
        const textarea = focusTextarea();
        emitViewportResize(SCREEN_H - KEYBOARD_H);
        expect(inKeyboardMode()).toBe(true);

        textarea.remove();
        emitViewportResize(SCREEN_H);

        expect(inKeyboardMode()).toBe(false);
        expect(appHeight()).toBe(`${SCREEN_H + SAFE_BOTTOM}px`);
    });

    // 迴歸守衛：鍵盤開著切去別的 App 再回來，iOS 已經把鍵盤收了卻沒補發 resize。
    // 舊實現高度和標記一直卡在鍵盤態：下面一塊白、外層滑動被攔，得再叫一次鍵盤才恢復。
    it('鍵盤開著切走再回來、沒有 resize → 回前台後恢復無鍵盤態', async () => {
        vi.useFakeTimers();
        try {
            await install();
            const textarea = focusTextarea();
            emitViewportResize(SCREEN_H - KEYBOARD_H);
            expect(inKeyboardMode()).toBe(true);

            let visibility: DocumentVisibilityState = 'hidden';
            Object.defineProperty(document, 'visibilityState', { get: () => visibility, configurable: true });
            document.dispatchEvent(new Event('visibilitychange'));
            expect(document.activeElement).not.toBe(textarea);

            // 回前台：鍵盤已經收了，但 iOS 一直報著鍵盤還在時的矮高度，resize 也沒來
            visibility = 'visible';
            document.dispatchEvent(new Event('visibilitychange'));
            vi.advanceTimersByTime(1500);
            expect(visualViewport.height).toBe(SCREEN_H - KEYBOARD_H);

            expect(inKeyboardMode()).toBe(false);
            expect(appHeight()).toBe(`${SCREEN_H + SAFE_BOTTOM}px`);
        } finally {
            vi.useRealTimers();
        }
    });

    it('可視區報矮但焦點不在輸入框上 → 不進鍵盤態（鍵盤不可能開著）', async () => {
        await install();
        emitViewportResize(SCREEN_H - KEYBOARD_H);

        expect(inKeyboardMode()).toBe(false);
        expect(appHeight()).toBe(`${SCREEN_H + SAFE_BOTTOM}px`);
    });

    it('輸入框失焦、iOS 沒補發 resize → 失焦後的兜底重算就退出鍵盤態', async () => {
        vi.useFakeTimers();
        try {
            await install();
            const textarea = focusTextarea();
            emitViewportResize(SCREEN_H - KEYBOARD_H);
            expect(inKeyboardMode()).toBe(true);

            textarea.blur();
            textarea.dispatchEvent(new FocusEvent('focusout', { bubbles: true }));
            vi.advanceTimersByTime(300);

            expect(inKeyboardMode()).toBe(false);
            expect(appHeight()).toBe(`${SCREEN_H + SAFE_BOTTOM}px`);
        } finally {
            vi.useRealTimers();
        }
    });

    it('鍵盤動畫期可視高度報髒值 → 退化成無鍵盤態，不把佈局撐崩', async () => {
        await install();
        focusTextarea();
        emitViewportResize(80);

        expect(inKeyboardMode()).toBe(false);
        expect(appHeight()).toBe(`${SCREEN_H + SAFE_BOTTOM}px`);
    });
});

describe('鍵盤開著時哪些滑動放行', () => {
    it('可滾區與輸入框本身放行，其他攔掉', async () => {
        const { allowTouchMoveWhileKeyboardOpen } = await import('./iosStandalone');
        document.body.innerHTML = `
            <div class="overflow-y-auto"><p id="inList">消息</p></div>
            <div class="select-none"><textarea id="ta"></textarea></div>
            <div contenteditable="true"><span id="inEditable">字</span></div>
            <div id="plain">背景</div>`;
        expect(allowTouchMoveWhileKeyboardOpen(document.getElementById('inList'))).toBe(true);
        expect(allowTouchMoveWhileKeyboardOpen(document.getElementById('ta'))).toBe(true);
        expect(allowTouchMoveWhileKeyboardOpen(document.getElementById('inEditable'))).toBe(true);
        expect(allowTouchMoveWhileKeyboardOpen(document.getElementById('plain'))).toBe(false);
        expect(allowTouchMoveWhileKeyboardOpen(null)).toBe(false);
    });
});

/** jsdom 沒有排版：把捲動框的大小、位置寫死 */
const fakeBox = (el: HTMLElement, box: { scrollHeight?: number; clientHeight?: number; top: number; bottom: number }) => {
    if (box.scrollHeight !== undefined) Object.defineProperty(el, 'scrollHeight', { value: box.scrollHeight, configurable: true });
    if (box.clientHeight !== undefined) Object.defineProperty(el, 'clientHeight', { value: box.clientHeight, configurable: true });
    el.getBoundingClientRect = () => ({ top: box.top, bottom: box.bottom, left: 0, right: 390, width: 390, height: box.bottom - box.top, x: 0, y: box.top, toJSON: () => ({}) }) as DOMRect;
};

describe('寫在 style 裡的捲動區（記憶宮殿）鍵盤開著也滑得動', () => {
    it('style 的 overflowY: auto、內容比框大才放行；捲不動的、overflow hidden 的照樣攔', async () => {
        const { allowTouchMoveWhileKeyboardOpen } = await import('./iosStandalone');
        document.body.innerHTML = `
            <div id="sc" style="overflow-y: auto"><p id="inSc">欄位</p></div>
            <div id="short" style="overflow-y: auto"><p id="inShort">一行</p></div>
            <div id="hidden" style="overflow: hidden"><p id="inHidden">字</p></div>`;
        fakeBox(document.getElementById('sc')!, { scrollHeight: 1200, clientHeight: 500, top: 0, bottom: 500 });
        fakeBox(document.getElementById('short')!, { scrollHeight: 300, clientHeight: 500, top: 0, bottom: 500 });
        fakeBox(document.getElementById('hidden')!, { scrollHeight: 1200, clientHeight: 500, top: 0, bottom: 500 });
        expect(allowTouchMoveWhileKeyboardOpen(document.getElementById('inSc'))).toBe(true);
        expect(allowTouchMoveWhileKeyboardOpen(document.getElementById('inShort'))).toBe(false);
        expect(allowTouchMoveWhileKeyboardOpen(document.getElementById('inHidden'))).toBe(false);
    });

    it('isScrollableBox／revealScrollDelta', async () => {
        const { isScrollableBox, revealScrollDelta } = await import('./iosStandalone');
        const base = { overflowX: 'visible', scrollWidth: 390, clientWidth: 390 };
        expect(isScrollableBox({ ...base, overflowY: 'auto', scrollHeight: 900, clientHeight: 500 })).toBe(true);
        expect(isScrollableBox({ ...base, overflowY: 'scroll', scrollHeight: 900, clientHeight: 500 })).toBe(true);
        expect(isScrollableBox({ ...base, overflowY: 'visible', scrollHeight: 900, clientHeight: 500 })).toBe(false);
        expect(isScrollableBox({ ...base, overflowY: 'auto', scrollHeight: 500, clientHeight: 500 })).toBe(false);
        expect(isScrollableBox({ overflowY: 'hidden', scrollHeight: 0, clientHeight: 0, overflowX: 'auto', scrollWidth: 800, clientWidth: 390 })).toBe(true);
        expect(isScrollableBox({ overflowY: 'hidden', scrollHeight: 0, clientHeight: 0, overflowX: 'auto', scrollWidth: 800, clientWidth: 390 }, 'y')).toBe(false);
        // 欄位在鍵盤底下：捲到欄位底邊離可視區底 16px
        expect(revealScrollDelta({ top: 600, bottom: 640 }, { top: 0, bottom: 516 })).toBe(140);
        // 看得到就不動
        expect(revealScrollDelta({ top: 300, bottom: 340 }, { top: 0, bottom: 516 })).toBe(0);
        // 在上緣外面：往上捲
        expect(revealScrollDelta({ top: -50, bottom: -10 }, { top: 0, bottom: 516 })).toBe(-66);
        // 欄位比可視區高：對齊頂端，不把頂端捲出去
        expect(revealScrollDelta({ top: 400, bottom: 1400 }, { top: 0, bottom: 516 })).toBe(384);
    });

    it('鍵盤升起後，被蓋住的欄位捲到鍵盤上方', async () => {
        document.body.className = '';
        document.body.innerHTML = '';
        setupIOSStandalone();
        try {
            await install();
            const scroller = document.createElement('div');
            scroller.style.overflowY = 'auto';
            const input = document.createElement('input');
            scroller.appendChild(input);
            document.body.appendChild(scroller);
            // 鍵盤升起後可視區只剩 516px，捲動框還沒變矮前量到 0～852；欄位在 760～800（鍵盤底下）
            fakeBox(scroller, { scrollHeight: 2000, clientHeight: 852, top: 0, bottom: 852 });
            let fieldTop = 760;
            input.getBoundingClientRect = () => ({ top: fieldTop, bottom: fieldTop + 40, left: 0, right: 300, width: 300, height: 40, x: 0, y: fieldTop, toJSON: () => ({}) }) as DOMRect;
            Object.defineProperty(scroller, 'scrollTop', {
                configurable: true,
                get: () => 760 - fieldTop,
                set: (v: number) => { fieldTop = 760 - v; },
            });
            input.focus();
            input.dispatchEvent(new FocusEvent('focusin', { bubbles: true }));
            await new Promise(r => setTimeout(r, 60));
            emitViewportResize(SCREEN_H - KEYBOARD_H);
            expect(inKeyboardMode()).toBe(true);
            await new Promise(r => setTimeout(r, 80));
            const visibleBottom = SCREEN_H - KEYBOARD_H;
            expect(fieldTop + 40).toBeLessThanOrEqual(visibleBottom - 16);
            expect(fieldTop + 40).toBeGreaterThan(visibleBottom - 40);
        } finally {
            vi.restoreAllMocks();
        }
    });
});
