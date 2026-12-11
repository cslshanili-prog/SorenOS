/**
 * 匯出跳出系統的分享面板／存檔畫面再回來，iOS（尤其「加到主畫面」的 App）偶爾留下放大又偏移的畫面：
 * 時鐘右邊、小組件左邊被切掉，不能兩指縮小、只能左右滑，關掉重開才好（plans/todo.md 第 2 項）。
 *
 * 以前回到 App 時會把 <meta name="viewport"> 改一下再改回來，想逼 iOS 重新套用縮放。
 * 2026-12-11 Liora 實測：上游同樣跳 Safari 的下載頁，回來畫面是好的，而上游完全不碰 viewport；
 * 我們這邊改了反而還是放大。最可疑的就是回來那一刻（畫面還在轉場、尺寸還不對）去改 viewport，
 * 所以拿掉，回來時什麼都不改、只量。
 *
 * 量到畫面真的還放大著、版面比螢幕寬、或被捲到旁邊，就自動重新整理一次——
 * 跟「關掉重開就好」同一件事，只是不用自己動手。重新整理前留一張字條，開機後跳一句說明。
 * 只在 iPhone／iPad 上做，60 秒內不重複，備份或還原還在跑就不動。
 *
 * 拿掉之後 Liora 再試（2026-12-11 晚，Safari、Chrome 都一樣）：還是一回來就放大、也沒有自動重新整理，
 * 代表原本量的三樣（縮放倍數、版面寬、往旁邊捲）都沒量到。所以：
 * - 多量幾樣：可視範圍比版面窄（另一種放大的樣子）、可視範圍被推到旁邊、內容比畫面寬（App 的根撐寬了）；
 * - 掛號存進 sessionStorage：下載頁吃掉大量記憶體時，Safari 可能把這頁丟掉、回來時重新載入，
 *   掛號只在記憶體裡的話就跟著不見了；存起來，重新載入後（`resumeViewportWatch`）照樣量；
 * - 每次量完把數字記下來（`readViewportDiag`），設置的「備份與恢復」底下看得到、能複製，
 *   還是沒量到的話，拿這些數字就知道差在哪裡，不用再猜。
 *
 * 紀錄抓到原因了（2026-12-11 夜）：回來那一下這頁是 980×1984、縮放 0.38 的桌機版面，0.7 秒後才回到手機版面；
 * `utils/iosStandalone.ts` 剛好在那一刻量高度，全屏 PWA 把 1984 記成基線，App 一直被撐著。那邊改成版面還沒回來就不量
 * （`isUnsettledLayout`）。這裡多量一樣「App 高比螢幕長」當保險，萬一又被撐住就自動重新整理。
 */

import { isBackupRunning, isRestoreRunning } from './backupRunState';

/** 下載頁可能停很久（在裡面點「更多…」→ 存到檔案），掛號留久一點 */
const ARM_MS = 10 * 60_000;
/** 回來後量幾次：畫面剛回來還在動，第一次壞了不急著重整，隔一下再看還壞才算；最後一次多半是穩定下來的樣子 */
const CHECK_DELAYS_MS = [700, 1800, 5000];
const CONFIRM_GAP_MS = 500;
const RESCUE_COOLDOWN_MS = 60_000;
const RESCUE_AT_KEY = 'soren_viewport_rescue_at';
const RESCUE_NOTE_KEY = 'soren_viewport_rescue_note';
/** 掛號到什麼時候（sessionStorage，同一個分頁重新載入後還在） */
const ARMED_KEY = 'soren_viewport_armed_until';
/** 量過的紀錄（localStorage），給設置頁顯示、讓 Liora 複製回報 */
const DIAG_KEY = 'soren_viewport_diag_v1';
const DIAG_MAX = 30;

let armedUntil = 0;
let listening = false;
let checkTimers: ReturnType<typeof setTimeout>[] = [];

const isIosBrowser = (): boolean => {
    if (typeof navigator === 'undefined') return false;
    const ua = navigator.userAgent || '';
    return /iPad|iPhone|iPod/.test(ua) || (/Macintosh/.test(ua) && (navigator.maxTouchPoints || 0) > 1);
};

const onReturn = (event?: Event) => {
    if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return;
    if (Date.now() > armedUntil) { stopListening(); return; }
    const persisted = event?.type === 'pageshow' && (event as PageTransitionEvent).persisted;
    if (isIosBrowser()) recordDiag(event?.type === 'pageshow' ? (persisted ? '從快取回來' : 'pageshow') : (event?.type || '回來'), null, readViewport());
    scheduleChecks();
};

/** 下載頁是蓋在 App 上的一層，關掉時不一定有 visibilitychange，尺寸變了也量一次 */
const onResize = () => {
    if (Date.now() > armedUntil) { stopListening(); return; }
    scheduleChecks();
};

function startListening(): void {
    if (listening || typeof window === 'undefined') return;
    listening = true;
    document.addEventListener('visibilitychange', onReturn);
    window.addEventListener('pageshow', onReturn);
    window.addEventListener('focus', onReturn);
    // 下載頁是蓋在 App 上的一層，關掉時不一定有 visibilitychange，尺寸變了也算回來
    window.addEventListener('resize', onResize);
    window.visualViewport?.addEventListener('resize', onResize);
    window.visualViewport?.addEventListener('scroll', onResize);
}

function stopListening(): void {
    if (!listening || typeof window === 'undefined') return;
    listening = false;
    document.removeEventListener('visibilitychange', onReturn);
    window.removeEventListener('pageshow', onReturn);
    window.removeEventListener('focus', onReturn);
    window.removeEventListener('resize', onResize);
    window.visualViewport?.removeEventListener('resize', onResize);
    window.visualViewport?.removeEventListener('scroll', onResize);
    try { sessionStorage.removeItem(ARMED_KEY); } catch { /* 存不了就算了 */ }
}

export interface ViewportSnapshot {
    /** 版面寬（CSS px） */
    innerWidth: number;
    screenWidth: number;
    screenHeight: number;
    landscape: boolean;
    /** visualViewport 的縮放；沒有就當 1 */
    scale: number;
    scrollX: number;
    innerHeight?: number;
    /** 可視範圍（visualViewport）的寬高與位置 */
    vvWidth?: number;
    vvHeight?: number;
    vvOffsetLeft?: number;
    vvOffsetTop?: number;
    /** 整頁內容的寬（documentElement.scrollWidth）；App 的根被撐寬時會比畫面寬 */
    contentWidth?: number;
    /** App 根節點（#root）實際的寬 */
    rootWidth?: number;
    /** App 用的高度（--app-height）；比螢幕還長就是量到假尺寸撐住了 */
    appHeight?: number;
    dpr?: number;
}

/**
 * 畫面是不是「破格」了；好好的回 null，壞了回一句原因（寫進字條、開機時給人看）。
 * 這個 App 鎖了不能縮放、版面跟螢幕一樣寬、也不橫向捲動，有一樣不對就是壞了。
 */
export function viewportBrokenReason(s: ViewportSnapshot): string | null {
    if (s.scale > 1.02) return `畫面被放大成 ${s.scale.toFixed(2)} 倍`;
    const expected = s.landscape ? Math.max(s.screenWidth, s.screenHeight) : Math.min(s.screenWidth, s.screenHeight);
    if (expected > 0 && s.innerWidth > expected + 2) return `版面寬 ${Math.round(s.innerWidth)}，比螢幕的 ${Math.round(expected)} 寬`;
    if (s.scrollX > 2) return `畫面被往旁邊捲了 ${Math.round(s.scrollX)}`;
    // 可視範圍比版面窄：沒報縮放倍數、但其實是放大著的另一種樣子
    if (s.vvWidth && s.vvWidth > 0 && s.vvWidth < s.innerWidth - 4) return `只看得到 ${Math.round(s.vvWidth)} 寬，版面有 ${Math.round(s.innerWidth)}（被放大）`;
    if ((s.vvOffsetLeft || 0) > 2) return `可視範圍被推到旁邊 ${Math.round(s.vvOffsetLeft || 0)}`;
    if (s.contentWidth && s.contentWidth > s.innerWidth + 2) return `內容寬 ${Math.round(s.contentWidth)}，比畫面的 ${Math.round(s.innerWidth)} 寬`;
    if (s.rootWidth && s.rootWidth > s.innerWidth + 2) return `App 寬 ${Math.round(s.rootWidth)}，比畫面的 ${Math.round(s.innerWidth)} 寬`;
    const long = Math.max(s.screenWidth, s.screenHeight);
    // 全屏 PWA 的 App 高＝基線＋底部安全區，本來就可能比螢幕多幾十 px，留 100 的餘地
    if (long > 0 && s.appHeight && s.appHeight > long + 100) return `App 高 ${Math.round(s.appHeight)}，比螢幕的 ${Math.round(long)} 長`;
    return null;
}

function readViewport(): ViewportSnapshot {
    const vv = window.visualViewport;
    const landscape = typeof window.matchMedia === 'function'
        ? window.matchMedia('(orientation: landscape)').matches
        : window.innerWidth > window.innerHeight;
    const root = document.getElementById('root');
    return {
        innerWidth: window.innerWidth,
        innerHeight: window.innerHeight,
        screenWidth: window.screen?.width || 0,
        screenHeight: window.screen?.height || 0,
        landscape,
        scale: vv?.scale || 1,
        scrollX: Math.max(window.scrollX || 0, document.documentElement?.scrollLeft || 0, document.body?.scrollLeft || 0),
        vvWidth: vv?.width,
        vvHeight: vv?.height,
        vvOffsetLeft: vv?.offsetLeft,
        vvOffsetTop: vv?.offsetTop,
        contentWidth: document.documentElement?.scrollWidth,
        rootWidth: root ? root.getBoundingClientRect().width : undefined,
        appHeight: parseFloat(document.documentElement.style.getPropertyValue('--app-height')) || undefined,
        dpr: window.devicePixelRatio,
    };
}

// ---- 紀錄 ----

export interface ViewportDiagEntry {
    at: number;
    /** 什麼時候量的：出發前、回來、第幾次量、開機… */
    phase: string;
    /** 量出來壞在哪；好好的是 null */
    reason: string | null;
    snap: ViewportSnapshot;
    /** 這一頁是怎麼載入的（navigate／reload／back_forward） */
    nav?: string;
    viewport?: string;
}

const navType = (): string | undefined => {
    try { return (performance.getEntriesByType('navigation')[0] as PerformanceNavigationTiming | undefined)?.type; } catch { return undefined; }
};

function recordDiag(phase: string, reason: string | null, snap: ViewportSnapshot): void {
    try {
        const list = readViewportDiag();
        list.push({
            at: Date.now(), phase, reason, snap, nav: navType(),
            viewport: document.querySelector('meta[name="viewport"]')?.getAttribute('content') || undefined,
        });
        localStorage.setItem(DIAG_KEY, JSON.stringify(list.slice(-DIAG_MAX)));
    } catch { /* 記不下來不影響 */ }
}

export function readViewportDiag(): ViewportDiagEntry[] {
    try {
        const raw = localStorage.getItem(DIAG_KEY);
        const list = raw ? JSON.parse(raw) : [];
        return Array.isArray(list) ? list : [];
    } catch { return []; }
}

export function clearViewportDiag(): void {
    try { localStorage.removeItem(DIAG_KEY); } catch { /* ignore */ }
}

const r = (n: number | undefined) => (typeof n === 'number' && Number.isFinite(n) ? String(Math.round(n * 100) / 100) : '-');

/** 一筆一行，複製給人看 */
export function formatViewportDiag(list: ViewportDiagEntry[]): string {
    return list.map(e => {
        const t = new Date(e.at);
        const hh = `${String(t.getHours()).padStart(2, '0')}:${String(t.getMinutes()).padStart(2, '0')}:${String(t.getSeconds()).padStart(2, '0')}`;
        const s = e.snap;
        return `${hh} ${e.phase}${e.nav ? `（${e.nav}）` : ''}：${e.reason || '正常'}\n`
            + `  版面 ${r(s.innerWidth)}×${r(s.innerHeight)}  螢幕 ${r(s.screenWidth)}×${r(s.screenHeight)}  縮放 ${r(s.scale)}  橫捲 ${r(s.scrollX)}\n`
            + `  可視 ${r(s.vvWidth)}×${r(s.vvHeight)} @ ${r(s.vvOffsetLeft)},${r(s.vvOffsetTop)}  內容寬 ${r(s.contentWidth)}  App 寬 ${r(s.rootWidth)}  App 高 ${r(s.appHeight)}  dpr ${r(s.dpr)}`;
    }).join('\n');
}

// ---- 量、救 ----

function scheduleChecks(): void {
    if (typeof window === 'undefined' || !isIosBrowser()) return;
    checkTimers.forEach(clearTimeout);
    checkTimers = CHECK_DELAYS_MS.map(ms => setTimeout(() => checkAndRescue(`回來 ${ms / 1000} 秒`), ms));
}

function checkAndRescue(phase: string): void {
    if (document.visibilityState !== 'visible') return;
    const snap = readViewport();
    const reason = viewportBrokenReason(snap);
    recordDiag(phase, reason, snap);
    if (!reason) return;
    // 剛回來畫面可能還在動，隔一下還是壞的才重整
    setTimeout(() => {
        if (document.visibilityState !== 'visible') return;
        const again = readViewport();
        const confirmed = viewportBrokenReason(again);
        recordDiag('再量一次', confirmed, again);
        if (confirmed) rescueReload(confirmed);
    }, CONFIRM_GAP_MS);
}

function rescueReload(reason: string): void {
    if (isBackupRunning() || isRestoreRunning()) return;
    try {
        const lastAt = Number(sessionStorage.getItem(RESCUE_AT_KEY) || 0);
        if (Date.now() - lastAt < RESCUE_COOLDOWN_MS) return;
        sessionStorage.setItem(RESCUE_AT_KEY, String(Date.now()));
        localStorage.setItem(RESCUE_NOTE_KEY, reason);
    } catch { /* 存不了字條也照樣救 */ }
    recordDiag('自動重新整理', reason, readViewport());
    checkTimers.forEach(clearTimeout);
    checkTimers = [];
    stopListening();
    window.location.reload();
}

/** 開機時拿一次：上一輪是不是因為畫面跑掉自動重新整理的（拿了就清掉） */
export function takeViewportRescueNote(): string | null {
    try {
        const note = localStorage.getItem(RESCUE_NOTE_KEY);
        if (note) localStorage.removeItem(RESCUE_NOTE_KEY);
        return note || null;
    } catch { return null; }
}

/** 要跳去系統分享／存檔／下載頁之前呼叫：接下來幾分鐘內回到 App 就量一次、壞了就救 */
export function armViewportReset(): void {
    if (typeof window === 'undefined') return;
    armedUntil = Date.now() + ARM_MS;
    try { sessionStorage.setItem(ARMED_KEY, String(armedUntil)); } catch { /* 只留在記憶體也行 */ }
    if (isIosBrowser()) recordDiag('出發前', null, readViewport());
    startListening();
}

/** 分享／下載那一步結束（成功、取消、失敗都算）：量一次，壞了就救 */
export function settleViewportReset(): void {
    if (typeof window === 'undefined') return;
    scheduleChecks();
}

/**
 * 開機時呼叫：掛號還沒過期（下載頁回來時這頁被 Safari 重新載入了），照樣量、壞了照樣救。
 * 開機畫面要一點時間，量的時間跟回來一樣。
 */
export function resumeViewportWatch(): void {
    if (typeof window === 'undefined') return;
    let until = 0;
    try { until = Number(sessionStorage.getItem(ARMED_KEY) || 0); } catch { return; }
    if (!until || Date.now() > until) {
        try { sessionStorage.removeItem(ARMED_KEY); } catch { /* ignore */ }
        return;
    }
    armedUntil = until;
    if (isIosBrowser()) recordDiag('重新載入後', null, readViewport());
    startListening();
    scheduleChecks();
}
