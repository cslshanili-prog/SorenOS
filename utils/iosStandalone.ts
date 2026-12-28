let hasInstalledIOSStandaloneWorkaround = false;
let stableStandaloneHeight = 0;
// 這台設備要不要做鍵盤避讓（iOS 全屏 PWA / 安卓瀏覽器）。裝載時定下，
// setViewportVars 靠它決定要不要碰 body 上的鍵盤態標記——普通桌面瀏覽器一律不碰。
let keyboardFixesEnabled = false;
// 安全區只在旋轉 / 窗口尺寸變化時才變，緩存探測結果，避免 visualViewport 滾動、聚焦時反覆同步重排。
// 上下各自獨立緩存：某邊讀到非 0 才鎖定；iOS 啟動早期某邊可能瞬時為 0，此時該邊不鎖、下次繼續探測，
// 避免「一邊真值、一邊瞬時 0」被整體鎖死（否則 home 條避讓會失效，直到旋轉/尺寸變化才恢復）。
let cachedTopInset: number | null = null;
let cachedBottomInset: number | null = null;

// 用一個隱藏探針同時讀取上下安全區：單次插入 + 單次 getComputedStyle（一次 reflow）。
// env() 在本項目 iOS 全屏 PWA 下偶發返回 0，故需 JS 探測兜底。
export const readSafeAreaInsets = (): { top: number; bottom: number } => {
    if (typeof document === 'undefined' || !document.body) {
        return { top: cachedTopInset ?? 0, bottom: cachedBottomInset ?? 0 };
    }
    const containedStatusBar = document.documentElement.hasAttribute('data-ios-status-bar-contained');
    // contain（utils/iosStatusBarEdge.ts）剛切過去時，env 還是 cover 的舊值，要等 WebKit 重排完才變 0。
    // contain 只認穩定下來的 0/0 才快取；一般 cover 照原本的規則。
    if (cachedTopInset !== null && cachedBottomInset !== null &&
        (!containedStatusBar || (cachedTopInset === 0 && cachedBottomInset === 0))) {
        return { top: cachedTopInset, bottom: cachedBottomInset };
    }

    const probe = document.createElement('div');
    probe.style.position = 'fixed';
    probe.style.visibility = 'hidden';
    probe.style.pointerEvents = 'none';
    probe.style.opacity = '0';
    probe.style.paddingTop = 'env(safe-area-inset-top)';
    probe.style.paddingBottom = 'env(safe-area-inset-bottom)';
    document.body.appendChild(probe);

    const computed = window.getComputedStyle(probe);
    const top = Math.round(parseFloat(computed.paddingTop) || 0);
    const bottom = Math.round(parseFloat(computed.paddingBottom) || 0);

    document.body.removeChild(probe);

    // 各邊只在讀到非 0 時鎖定；仍為 0 的邊保持未緩存，下次事件繼續探測，讀到真值再鎖。
    // contain 時 0 就是真值，照讀到的存。
    if (containedStatusBar) {
        cachedTopInset = top;
        cachedBottomInset = bottom;
    } else {
        if (cachedTopInset === null && top > 0) cachedTopInset = top;
        if (cachedBottomInset === null && bottom > 0) cachedBottomInset = bottom;
    }

    return { top: cachedTopInset ?? top, bottom: cachedBottomInset ?? bottom };
};

export const isIOSDevice = (): boolean => {
    if (typeof navigator === 'undefined') return false;
    const ua = navigator.userAgent || '';
    return /iPad|iPhone|iPod/.test(ua) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
};

export const isStandaloneDisplayMode = (): boolean => {
    if (typeof window === 'undefined') return false;
    return window.matchMedia?.('(display-mode: standalone)').matches || !!(window.navigator as Navigator & { standalone?: boolean }).standalone;
};

export const isIOSStandaloneWebApp = (): boolean => isIOSDevice() && isStandaloneDisplayMode();

// 安卓機（Chrome / Edge 等）。安卓普通瀏覽器彈軟鍵盤時經常不按 interactive-widget=resizes-content
// 迴流，而是縮小可視區、把整頁往上頂（頂欄被切、退出重進才恢復）。需要和 iOS 全屏 PWA 一樣，
// 讓 app 高度跟隨可視區並鎖死外層滾動。
export const isAndroidDevice = (): boolean => {
    if (typeof navigator === 'undefined') return false;
    return /Android/i.test(navigator.userAgent || '');
};

export type StatusBarMode = 'standard' | 'compact' | 'hidden';

// 三檔狀態欄模式。沒有新字段的舊存檔繼續讀取 hideStatusBar；兩者都沒寫過時沿用平台默認。
// compact 會保留 SullyOS 時間/電量，但把它們放入頂部安全區，不再在安全區下方額外佔一行。
export const resolveStatusBarMode = (
    statusBarMode?: StatusBarMode,
    legacyHideStatusBar?: boolean,
    platformDefaultHidden: boolean = isIOSStandaloneWebApp(),
): StatusBarMode => {
    if (statusBarMode === 'standard' || statusBarMode === 'compact' || statusBarMode === 'hidden') {
        return statusBarMode;
    }
    return (legacyHideStatusBar ?? platformDefaultHidden) ? 'hidden' : 'standard';
};

// 頂部時鐘/電量條是否隱藏：外觀「隱藏頂部時間欄」開關顯式設過就聽用戶的；沒設過(undefined)按平台默認——
// iOS 全屏 PWA 系統狀態欄(真實時間/電量)刪不掉，默認隱藏 SullyOS 這條避免雙顯。
// 必須用 ?? 而非 ||：顯式 false（用戶主動要顯示）不能被平台默認 true 蓋掉。
// 只決定時鐘/電量條；錯誤指示器、系統調試終端等與本開關無關，始終獨立顯示。
export const isStatusBarHidden = (
    hideStatusBar?: boolean,
    platformDefaultHidden: boolean = isIOSStandaloneWebApp(),
): boolean => hideStatusBar ?? platformDefaultHidden;

const isTextEntryElement = (target: EventTarget | null): target is HTMLElement => {
    if (!(target instanceof HTMLElement)) return false;
    if (target.isContentEditable) return true;
    return ['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName);
};

/**
 * 鍵盤開著時哪些 touchmove 放行：可滾區（消息列表等 .overflow-y-auto）內部，以及**輸入框本身**。
 * 輸入框以前沒放行：多行輸入框（例如見面那個固定高度的）字一多，鍵盤開著時框裡滑不動、拖不動選取，
 * 得收鍵盤才看得到超出的字。輸入框捲到底時往外層連帶捲的問題交給 index.html 的
 * `textarea { overscroll-behavior: contain }`。
 */
export const allowTouchMoveWhileKeyboardOpen = (target: EventTarget | null): boolean => {
    if (!(target instanceof Element)) return false;
    if (target.closest('.overflow-y-auto')) return true;
    const entry = target.closest('textarea, [contenteditable=""], [contenteditable="true"]');
    if (entry) return true;
    // 不是寫 class、而是寫在 style 裡的捲動區（記憶宮殿整個 App 都是 overflowY: 'auto'）也要放行，
    // 不然鍵盤一開整頁滑不動、欄位被鍵盤蓋住也捲不上來（2026-12-28 Liora 回報）。
    return !!findScrollableAncestor(target);
};

const SCROLLABLE_OVERFLOW = new Set(['auto', 'scroll', 'overlay']);

export interface ScrollBox {
    overflowY: string;
    overflowX: string;
    scrollHeight: number;
    clientHeight: number;
    scrollWidth: number;
    clientWidth: number;
}

/** 這一塊自己捲得動嗎：overflow 是 auto／scroll，而且內容真的比框大。axis 給 'y' 只看直的。 */
export const isScrollableBox = (box: ScrollBox, axis?: 'y'): boolean => {
    const y = SCROLLABLE_OVERFLOW.has(box.overflowY) && box.scrollHeight > box.clientHeight + 1;
    if (axis === 'y') return y;
    return y || (SCROLLABLE_OVERFLOW.has(box.overflowX) && box.scrollWidth > box.clientWidth + 1);
};

const scrollBoxOf = (el: Element): ScrollBox => {
    const style = window.getComputedStyle(el);
    return {
        overflowY: style.overflowY,
        overflowX: style.overflowX,
        scrollHeight: el.scrollHeight,
        clientHeight: el.clientHeight,
        scrollWidth: el.scrollWidth,
        clientWidth: el.clientWidth,
    };
};

/** 從 target 往外找第一個真的捲得動的框（不算 body／html：外層捲動本來就是要鎖的）。 */
export const findScrollableAncestor = (target: Element | null, axis?: 'y'): Element | null => {
    if (typeof window === 'undefined' || typeof document === 'undefined') return null;
    for (let el: Element | null = target; el && el !== document.body && el !== document.documentElement; el = el.parentElement) {
        if (isScrollableBox(scrollBoxOf(el), axis)) return el;
    }
    return null;
};

/**
 * 欄位要捲多少才看得到（正數往下捲、負數往上捲、0 不動）。view 是捲動框跟可視區（鍵盤上方）重疊的那段。
 * 底下被蓋住就捲到欄位底邊離可視區底邊留 margin，但不把欄位頂端捲出上緣（欄位比可視區還高時對齊頂端）。
 */
export const revealScrollDelta = (
    field: { top: number; bottom: number },
    view: { top: number; bottom: number },
    margin = 16,
): number => {
    const viewTop = view.top + margin;
    const viewBottom = view.bottom - margin;
    if (field.bottom > viewBottom) return Math.max(0, Math.min(field.bottom - viewBottom, field.top - viewTop));
    if (field.top < viewTop) return field.top - viewTop;
    return 0;
};

/**
 * 鍵盤升起後把正在輸入的欄位捲到鍵盤上方。聚焦那一下鍵盤還沒出來、捲動框也還沒跟著 --app-height 變矮，
 * 那時的 scrollIntoView 量到的是舊高度，所以等可視區真的變矮（進鍵盤態、或鍵盤又長高）再對一次。
 * 找不到捲得動的框就退回 scrollIntoView。
 */
const revealFocusedField = () => {
    const field = document.activeElement;
    if (!isTextEntryElement(field)) return;
    const rect = field.getBoundingClientRect();
    if (rect.width === 0 && rect.height === 0) return;
    const vv = window.visualViewport;
    const visibleTop = vv ? vv.offsetTop : 0;
    const visibleBottom = vv ? vv.offsetTop + vv.height : window.innerHeight;
    // 從外面那層找起：字多的多行輸入框自己也捲得動，捲它只會捲框裡的字
    const scroller = findScrollableAncestor(field.parentElement, 'y');
    if (!scroller) {
        if (rect.bottom > visibleBottom || rect.top < visibleTop) {
            try { field.scrollIntoView({ block: 'nearest', inline: 'nearest' }); } catch { /* 舊版 iOS */ }
        }
        return;
    }
    const box = scroller.getBoundingClientRect();
    const delta = revealScrollDelta(rect, { top: Math.max(box.top, visibleTop), bottom: Math.min(box.bottom, visibleBottom) });
    if (delta !== 0) scroller.scrollTop += delta;
};

const scheduleRevealFocusedField = () => {
    if (typeof window.requestAnimationFrame !== 'function') { revealFocusedField(); return; }
    window.requestAnimationFrame(() => window.requestAnimationFrame(revealFocusedField));
};

// 上一次算出來的鍵盤態與 app 高度：鍵盤剛升起、或開著又長高（換輸入法、出現候選列）時把欄位捲上來
let lastKeyboardOpen = false;
let lastAppHeight = 0;

// 鍵盤能開著的前提：焦點在輸入框上（或在 iframe 裡——HTML 卡片裡的輸入框，外層只看得到 iframe）。
const focusMayHoldKeyboard = (): boolean => {
    if (typeof document === 'undefined') return false;
    const active = document.activeElement;
    return isTextEntryElement(active) || active?.tagName === 'IFRAME';
};

export interface LayoutProbe {
    innerWidth: number;
    innerHeight: number;
    screenWidth: number;
    screenHeight: number;
    landscape: boolean;
    /** visualViewport 的縮放；沒有就當 1 */
    scale: number;
}

/**
 * 這一刻的版面是不是「還沒回到手機版面」。
 * 從 Safari 的下載頁（沒有手機版面設定的頁）回來那一下，這頁會短暫用 980 寬的桌機版面排、縮成 0.38 倍
 * （2026-12-11 Liora 在 iPhone 上的紀錄：回來當下 980×1984、縮放 0.38，0.7 秒後才回到 375×759）。
 * 這時量到的高度是假的；全屏 PWA 的基線取「見過的最大高度」，一記下 1984 就一直撐著，整個 App 變形、
 * 關掉重開才好（plans/todo.md 第 2 項）。版面比螢幕寬、比螢幕長、或被縮小，就是還沒回來，這次不量。
 * iPad 分割畫面版面比螢幕窄，不算。
 */
export const isUnsettledLayout = (p: LayoutProbe): boolean => {
    const short = Math.min(p.screenWidth, p.screenHeight);
    const long = Math.max(p.screenWidth, p.screenHeight);
    if (!short || !long) return false;
    const expectedWidth = p.landscape ? long : short;
    if (p.innerWidth > expectedWidth + 2) return true;
    if (p.innerHeight > long + 2) return true;
    return p.scale > 0 && p.scale < 0.95;
};

let unsettledRetry: ReturnType<typeof setTimeout> | null = null;
/** 連續幾次都還沒回來就照量（最多等約 5 秒），免得哪台機器的版面本來就這樣、變數永遠不設 */
let unsettledSkips = 0;
const UNSETTLED_MAX_SKIPS = 20;

const setViewportVars = () => {
    if (typeof document === 'undefined') return;
    const probe: LayoutProbe = {
        innerWidth: window.innerWidth,
        innerHeight: window.innerHeight,
        screenWidth: window.screen?.width || 0,
        screenHeight: window.screen?.height || 0,
        landscape: window.matchMedia?.('(orientation: landscape)').matches ?? window.innerWidth > window.innerHeight,
        scale: window.visualViewport?.scale || 1,
    };
    // 只在 iPhone／iPad 上擋：桌機瀏覽器縮小顯示時版面本來就比螢幕寬
    if (isIOSDevice() && isUnsettledLayout(probe) && unsettledSkips < UNSETTLED_MAX_SKIPS) {
        // 什麼都不動（變數、基線、鍵盤標記照舊），等版面回來再量；回來時不一定會補發 resize，自己再排一次
        unsettledSkips++;
        if (!unsettledRetry) unsettledRetry = setTimeout(() => { unsettledRetry = null; setViewportVars(); }, 250);
        return;
    }
    unsettledSkips = 0;
    const shouldStabilizeHeight = isIOSStandaloneWebApp();
    const innerHeight = Math.round(window.innerHeight);
    const viewportHeight = Math.round(window.visualViewport?.height || innerHeight);
    const viewportOffsetTop = Math.round(window.visualViewport?.offsetTop || 0);
    const containedStatusBar = document.documentElement.hasAttribute('data-ios-status-bar-contained');
    // iOS 改 viewport-fit 之後可能只發 visualViewport 的 resize、不發 window.resize：
    // 先丟掉 cover 時快取的 62/34px 安全區，再量 contain 之後的可視區。
    if (containedStatusBar && stableStandaloneHeight && viewportHeight > 150 &&
        viewportHeight !== stableStandaloneHeight && Math.abs(stableStandaloneHeight - viewportHeight) < 100) {
        cachedTopInset = null;
        cachedBottomInset = null;
    }
    // 單次探針讀取上下安全區。頂部 env 偶發返回 0，探測不到時退回 44px（約狀態欄/劉海高度），避免頂欄內容懟進劉海。
    // contain 時頂部 0 是正常的（內容本來就從狀態列下面開始），不能再補 44px。
    const safeInsets = shouldStabilizeHeight ? readSafeAreaInsets() : { top: 0, bottom: 0 };
    const bottomSafeInset = safeInsets.bottom;
    const topSafeInset = shouldStabilizeHeight ? (safeInsets.top > 0 ? safeInsets.top : containedStatusBar ? 0 : 44) : 0;

    let fullAppHeight: number;
    let keyboardInset: number;
    let keyboardOpen: boolean;

    if (shouldStabilizeHeight) {
        // 全屏 PWA 沒有地址欄，可視高度只在軟鍵盤彈出時變矮。基線取「見過的最大可視高度」。
        // 改 viewport-fit 在手機上是非同步生效的（874 → 812）：不到鍵盤門檻的小幅縮小也要換掉 cover 的舊基線。
        if (!stableStandaloneHeight || viewportHeight > stableStandaloneHeight ||
            (containedStatusBar && viewportHeight > 150 && stableStandaloneHeight - viewportHeight < 100)) {
            stableStandaloneHeight = viewportHeight;
        }
        // 鍵盤態判據用「可視高度變矮」而非 obscuredHeight：iOS 26 起 standalone 會把 layout viewport 也一起縮，
        // innerHeight 跟著變矮，obscuredHeight 算出來是 0 而失效。viewportHeight > 150 是對 iOS 偶發髒值的護欄——
        // 鍵盤動畫期 visualViewport 偶爾報錯值，此時退化成「無鍵盤態」，寧可不避讓也不要把佈局撐崩成滿屏白。
        // 另加一道：焦點不在輸入框上就不可能開著鍵盤。鍵盤開著切去別的 App 再回來，iOS 會一直
        // 報著鍵盤還在時那個矮高度、也不補發 resize，直到下次鍵盤開關才更新——只看可視區的話，
        // 回來就卡在鍵盤態（下方一塊白、外層滑動被攔）。切走時已經讓輸入框失焦，這裡據此認出來。
        keyboardOpen = viewportHeight > 150 && viewportHeight < stableStandaloneHeight - 100 && focusMayHoldKeyboard();
        // 鍵盤態：app 高度收到當前可視區（home 條已被鍵盤蓋，不再疊加 safe）；無鍵盤態：基線 + safe（底部給 home 條留位）。
        fullAppHeight = keyboardOpen ? viewportHeight : stableStandaloneHeight + bottomSafeInset;
        // standalone 下鍵盤避讓改由「app 高度跟隨可視區」統一處理，keyboard-inset 置 0，避免 CallApp 等再疊一層 padding。
        keyboardInset = 0;
        // iOS 26 鍵盤彈出會把整頁頂上去（visualViewport.offsetTop > 0），拉回頂部對齊可視區；
        // 配合 ios-keyboard-open 下的 touchmove 攔截（見 installIOSStandaloneWorkaround），把外層滾動徹底鎖死。
        if (keyboardOpen && viewportOffsetTop > 0) {
            window.scrollTo(0, 0);
        }
    } else {
        stableStandaloneHeight = 0;
        // obscuredHeight = 被軟鍵盤蓋住的高度。安卓瀏覽器若按 resizes-content 迴流，
        // innerHeight 會跟著縮，obscuredHeight ≈ 0（走無鍵盤分支，佈局自行迴流，什麼都不用做）；
        // 若不迴流而是縮小可視區/頂起整頁，obscuredHeight > 120，進入鍵盤分支統一避讓。
        const obscuredHeight = Math.max(0, innerHeight - viewportHeight - viewportOffsetTop);
        keyboardOpen = obscuredHeight > 120 && focusMayHoldKeyboard();
        // 鍵盤避讓統一用「app 高度跟隨可視區」，不再靠 keyboard-inset 讓各 App 自己疊 padding。
        keyboardInset = 0;
        if (keyboardOpen) {
            // 安卓 Chrome/Edge：app 高度收到鍵盤上方的可視區，輸入框自然落在可視區內；
            // 再把被瀏覽器頂起的外層滾動拉回頂部（配合 body.ios-keyboard-open 的 touchmove 鎖定），
            // 界面不再整體上移、退出重進才恢復。
            fullAppHeight = viewportHeight;
            if (viewportOffsetTop > 0) window.scrollTo(0, 0);
        } else {
            fullAppHeight = Math.max(innerHeight, viewportHeight + viewportOffsetTop);
        }
    }

    // 鍵盤態標記和 --app-height 必須同源：標記一掛，外殼就鋪到 app 高度多出的那段底部安全區、
    // 輸入欄同時收掉自己的讓位間隙，兩者淨位移為 0 —— 前提是高度也同時收到鍵盤上方。
    // 所以判據只認「可視區真的變矮了」，不認「輸入框拿到了焦點」：設備上鍵盤彈不出來時
    // （接了外接鍵盤、輸入法異常），焦點照樣進得來，但可視區紋絲不動，此時掛標記就會把
    // 輸入條整條推出屏幕、home 條騎到輸入框上。順帶這樣也不再依賴 focusout 來摘標記——
    // 聚焦中的輸入框被直接卸載（退出聊天頁）時 WebKit 不派發 focusout，標記會永久卡住。
    if (keyboardFixesEnabled) {
        document.body.classList.toggle('ios-keyboard-open', keyboardOpen);
        if (keyboardOpen && (!lastKeyboardOpen || fullAppHeight < lastAppHeight)) scheduleRevealFocusedField();
    }
    lastKeyboardOpen = keyboardOpen;
    lastAppHeight = fullAppHeight;

    document.documentElement.style.setProperty('--app-height', `${fullAppHeight}px`);
    // 照上游：可視高度偶爾報髒值（≤150，例如剛從下載頁回來那一下），這格改用穩定基線或版面高度，別讓用它的地方縮成一條
    const usableViewportHeight = viewportHeight > 150
        ? viewportHeight
        : (shouldStabilizeHeight && stableStandaloneHeight > 150 ? stableStandaloneHeight : innerHeight);
    document.documentElement.style.setProperty('--visual-viewport-height', `${usableViewportHeight}px`);
    document.documentElement.style.setProperty('--keyboard-inset', `${keyboardInset}px`);
    document.documentElement.style.setProperty('--standalone-safe-area-bottom', `${bottomSafeInset}px`);
    document.documentElement.style.setProperty('--standalone-safe-area-top', `${topSafeInset}px`);
};

export const installIOSStandaloneWorkaround = () => {
    if (typeof window === 'undefined' || typeof document === 'undefined') return;
    if (hasInstalledIOSStandaloneWorkaround) return;

    hasInstalledIOSStandaloneWorkaround = true;
    const useStandaloneFixes = isIOSStandaloneWebApp();
    // iOS 全屏 PWA 與安卓瀏覽器都需要這套鍵盤避讓：可視區一變矮就掛 keyboard 類 + 鎖外層滾動。
    // 安卓 Chrome/Edge 彈鍵盤時會把整頁頂起，同樣靠這套壓回去。
    const useKeyboardFixes = useStandaloneFixes || isAndroidDevice();
    keyboardFixesEnabled = useKeyboardFixes;
    if (useStandaloneFixes) {
        document.documentElement.classList.add('ios-standalone');
        document.body.classList.add('ios-standalone');
    }

    const handleViewportChange = () => {
        setViewportVars();
    };

    // 只有旋轉 / 窗口尺寸變化才真的改變安全區：讓緩存失效後重新探測（滾動、聚焦走緩存，不再重排）。
    const handleSafeAreaChange = () => {
        cachedTopInset = null;
        cachedBottomInset = null;
        setViewportVars();
    };

    // 聚焦只當「立刻重算一次」的時機，不直接判鍵盤態：此刻鍵盤還沒彈起來，
    // 要等 visualViewport 真的變矮，setViewportVars 才會掛上標記、同時把高度收到鍵盤上方。
    const handleFocusIn = (event: FocusEvent) => {
        if (!isTextEntryElement(event.target)) return;
        setViewportVars();

        const target = event.target;
        window.requestAnimationFrame(() => {
            window.requestAnimationFrame(() => {
                if (document.activeElement !== target) return;
                // 鍵盤已經開著（從一格換到另一格）：照鍵盤上方的可視區捲，底下留一點空
                if (document.body.classList.contains('ios-keyboard-open')) {
                    revealFocusedField();
                    return;
                }
                try {
                    target.scrollIntoView({ block: 'nearest', inline: 'nearest' });
                } catch {
                    // Ignore scroll failures on older iOS builds.
                }
            });
        });
    };

    // 鍵盤收起由 visualViewport 變化驅動，這裡只做一次兜底重算，
    // 防 iOS 偶發漏發 resize 讓高度停在鍵盤態。
    const handleFocusOut = () => {
        window.setTimeout(setViewportVars, 180);
    };

    // 鍵盤彈出時鎖死外層滾動：只放行可滾區與輸入框本身（見 allowTouchMoveWhileKeyboardOpen），其餘 touchmove 一律攔掉。
    // 不鎖的話 iOS 會在輸入框聚焦時隨手勢把整頁頂飛（visualViewport.offsetTop 漂移、露出底層色塊、閃爍）。
    // 一次手勢只判斷一次（要讀 computed style，別每一下 touchmove 都往上找一遍）；新手勢從 touchstart 重來
    let touchTarget: EventTarget | null = null;
    let touchAllowed = false;
    const handleTouchStart = () => { touchTarget = null; };
    const handleTouchMove = (event: TouchEvent) => {
        if (!document.body.classList.contains('ios-keyboard-open')) return;
        if (event.target !== touchTarget) {
            touchTarget = event.target;
            touchAllowed = allowTouchMoveWhileKeyboardOpen(event.target);
        }
        if (touchAllowed) return;
        event.preventDefault();
    };

    // 鍵盤開著切去別的 App 再回來：iOS 回前台時鍵盤已經收了，卻不一定補發 visualViewport 的
    // resize，高度和 ios-keyboard-open 就卡在鍵盤態——下面一大塊白、外層滑動被上面那條攔掉，
    // 得把鍵盤叫出來再收一次才恢復。所以切走時先把輸入框失焦（回來本來就不會自動彈鍵盤），
    // 回前台再階梯式重算幾次：剛回來那一下 visualViewport 可能還報舊高度，晚一點才對。
    const RESUME_RESYNC_DELAYS_MS = [60, 250, 600, 1200];
    const resyncAfterResume = () => {
        setViewportVars();
        for (const delay of RESUME_RESYNC_DELAYS_MS) window.setTimeout(setViewportVars, delay);
    };
    const handleVisibilityChange = () => {
        if (document.visibilityState === 'hidden') {
            const active = document.activeElement;
            if (isTextEntryElement(active)) active.blur();
            return;
        }
        resyncAfterResume();
    };

    window.addEventListener('resize', handleSafeAreaChange);
    window.addEventListener('orientationchange', handleSafeAreaChange);
    window.visualViewport?.addEventListener('resize', handleViewportChange);
    window.visualViewport?.addEventListener('scroll', handleViewportChange);
    if (useKeyboardFixes) {
        document.addEventListener('focusin', handleFocusIn);
        document.addEventListener('focusout', handleFocusOut);
        document.addEventListener('touchstart', handleTouchStart, { passive: true });
        document.addEventListener('touchmove', handleTouchMove, { passive: false });
        document.addEventListener('visibilitychange', handleVisibilityChange);
        window.addEventListener('pageshow', resyncAfterResume);
    }
    setViewportVars();

    // iOS standalone 冷啟動時 env() / JS probe 偶發都給 0；resize / orientationchange 整場可能都不觸發，
    // 緩存就會被鎖在 0，底部控件整場貼 home 條。這裡在啟動後階梯式重探幾次，遇到任一邊還沒鎖定就再試。
    if (useStandaloneFixes) {
        const RETRY_DELAYS_MS = [120, 500, 1500, 3000];
        for (const delay of RETRY_DELAYS_MS) {
            window.setTimeout(() => {
                const containedStatusBar = document.documentElement.hasAttribute('data-ios-status-bar-contained');
                if (cachedTopInset !== null && cachedBottomInset !== null &&
                    (!containedStatusBar || (cachedTopInset === 0 && cachedBottomInset === 0))) return; // 兩邊都已鎖定，無需再試
                setViewportVars();
            }, delay);
        }
    }
};
