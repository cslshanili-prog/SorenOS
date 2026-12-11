/**
 * 匯出跳出系統的分享面板／存檔畫面再回來，iOS（尤其「加到主畫面」的 App）偶爾留下放大又偏移的畫面：
 * 時鐘右邊、小組件左邊被切掉，不能兩指縮小、只能左右滑，關掉重開才好（plans/todo.md 第 2 項）。
 *
 * 做法：匯出前先「掛號」，回到 App（visibilitychange／pageshow／focus／resize）和分享結束時，
 * 先把 <meta name="viewport"> 改一下再改回原樣，逼 iOS 重新套用縮放，順手捲回原點。
 * 只動 initial-scale 那一格的寫法、隨即還原整串原文，viewport-fit 等其他設定（docs/ios-status-bar-edge.md）不受影響。
 *
 * 光改 viewport 在下載頁（Safari 的檔案預覽頁）回來的那種情況救不回來（2026-12-11 Liora 回報）。
 * 所以再量一次：畫面真的還放大著、版面比螢幕寬、或被捲到旁邊，就自動重新整理一次——
 * 跟「關掉重開就好」同一件事，只是不用自己動手。重新整理前留一張字條，開機後跳一句說明。
 * 只在 iPhone／iPad 上做，60 秒內不重複，備份或還原還在跑就不動。
 */

import { isBackupRunning, isRestoreRunning } from './backupRunState';

/** 下載頁可能停很久（在裡面點「更多…」→ 存到檔案），掛號留久一點 */
const ARM_MS = 10 * 60_000;
/** 回來後量兩次：畫面剛回來還在動，第一次壞了不急著重整，隔一下再看還壞才算 */
const CHECK_DELAYS_MS = [700, 1800];
const CONFIRM_GAP_MS = 500;
const RESCUE_COOLDOWN_MS = 60_000;
const RESCUE_AT_KEY = 'soren_viewport_rescue_at';
const RESCUE_NOTE_KEY = 'soren_viewport_rescue_note';

let armedUntil = 0;
let listening = false;
let checkTimers: ReturnType<typeof setTimeout>[] = [];

const isIosBrowser = (): boolean => {
    if (typeof navigator === 'undefined') return false;
    const ua = navigator.userAgent || '';
    return /iPad|iPhone|iPod/.test(ua) || (/Macintosh/.test(ua) && (navigator.maxTouchPoints || 0) > 1);
};

const onReturn = () => {
    if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return;
    if (Date.now() > armedUntil) { stopListening(); return; }
    resetViewportZoom();
    // 有的機型回到前景後畫面還在動，晚一點再補一次
    setTimeout(resetViewportZoom, 400);
    scheduleChecks();
};

/** 尺寸變了只量、不動手：鍵盤彈出也會觸發，那時候去改 viewport、捲回原點會打擾輸入 */
const onResize = () => {
    if (Date.now() > armedUntil) { stopListening(); return; }
    scheduleChecks();
};

function stopListening(): void {
    if (!listening || typeof window === 'undefined') return;
    listening = false;
    document.removeEventListener('visibilitychange', onReturn);
    window.removeEventListener('pageshow', onReturn);
    window.removeEventListener('focus', onReturn);
    window.removeEventListener('resize', onResize);
    window.visualViewport?.removeEventListener('resize', onResize);
}

/** 換掉 initial-scale 的寫法（數值不變），讓字串不同、iOS 才會重新套用；原本沒寫就補一格 */
export function nudgedViewportContent(content: string): string {
    if (/initial-scale\s*=/.test(content)) {
        return content.replace(/initial-scale\s*=\s*([^,\s]+)/, (_m, v: string) => `initial-scale=${v === '1.0' ? '1' : '1.0'}`);
    }
    return `${content}, initial-scale=1`;
}

/** 重設縮放與水平捲動；沒有 viewport meta 或不在瀏覽器裡就什麼都不做 */
export function resetViewportZoom(): void {
    if (typeof document === 'undefined') return;
    const meta = document.querySelector<HTMLMetaElement>('meta[name="viewport"]');
    if (meta) {
        const original = meta.content;
        meta.content = nudgedViewportContent(original);
        requestAnimationFrame(() => {
            // 這中間別人改過（例如 iOS 頂端那套）就不蓋回去
            if (meta.content === nudgedViewportContent(original)) meta.content = original;
        });
    }
    try {
        if (window.scrollX || window.scrollY) window.scrollTo(0, 0);
        document.documentElement.scrollLeft = 0;
        document.body.scrollLeft = 0;
    } catch { /* 捲不了就算了 */ }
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
}

/**
 * 畫面是不是「破格」了；好好的回 null，壞了回一句原因（寫進字條、開機時給人看）。
 * 這個 App 鎖了不能縮放、版面跟螢幕一樣寬、也不橫向捲動，三樣有一樣不對就是壞了。
 */
export function viewportBrokenReason(s: ViewportSnapshot): string | null {
    if (s.scale > 1.02) return `畫面被放大成 ${s.scale.toFixed(2)} 倍`;
    const expected = s.landscape ? Math.max(s.screenWidth, s.screenHeight) : Math.min(s.screenWidth, s.screenHeight);
    if (expected > 0 && s.innerWidth > expected + 2) return `版面寬 ${Math.round(s.innerWidth)}，比螢幕的 ${Math.round(expected)} 寬`;
    if (s.scrollX > 2) return `畫面被往旁邊捲了 ${Math.round(s.scrollX)}`;
    return null;
}

function readViewport(): ViewportSnapshot {
    const vv = window.visualViewport;
    const landscape = typeof window.matchMedia === 'function'
        ? window.matchMedia('(orientation: landscape)').matches
        : window.innerWidth > window.innerHeight;
    return {
        innerWidth: window.innerWidth,
        screenWidth: window.screen?.width || 0,
        screenHeight: window.screen?.height || 0,
        landscape,
        scale: vv?.scale || 1,
        scrollX: Math.max(window.scrollX || 0, document.documentElement?.scrollLeft || 0, document.body?.scrollLeft || 0),
    };
}

function scheduleChecks(): void {
    if (typeof window === 'undefined' || !isIosBrowser()) return;
    checkTimers.forEach(clearTimeout);
    checkTimers = CHECK_DELAYS_MS.map(ms => setTimeout(checkAndRescue, ms));
}

function checkAndRescue(): void {
    if (document.visibilityState !== 'visible') return;
    if (!viewportBrokenReason(readViewport())) return;
    // 先再救一次，隔一下還是壞的才重整
    resetViewportZoom();
    setTimeout(() => {
        if (document.visibilityState !== 'visible') return;
        const reason = viewportBrokenReason(readViewport());
        if (reason) rescueReload(reason);
    }, CONFIRM_GAP_MS);
}

function rescueReload(reason: string): void {
    if (isBackupRunning() || isRestoreRunning()) return;
    try {
        const last = Number(sessionStorage.getItem(RESCUE_AT_KEY) || 0);
        if (Date.now() - last < RESCUE_COOLDOWN_MS) return;
        sessionStorage.setItem(RESCUE_AT_KEY, String(Date.now()));
        localStorage.setItem(RESCUE_NOTE_KEY, reason);
    } catch { /* 存不了字條也照樣救 */ }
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

/** 要跳去系統分享／存檔／下載頁之前呼叫：接下來幾分鐘內回到 App 就重設一次、壞了就救 */
export function armViewportReset(): void {
    if (typeof window === 'undefined') return;
    armedUntil = Date.now() + ARM_MS;
    if (listening) return;
    listening = true;
    document.addEventListener('visibilitychange', onReturn);
    window.addEventListener('pageshow', onReturn);
    window.addEventListener('focus', onReturn);
    // 下載頁是蓋在 App 上的一層，關掉時不一定有 visibilitychange，尺寸變了也算回來
    window.addEventListener('resize', onResize);
    window.visualViewport?.addEventListener('resize', onResize);
}

/** 分享／下載那一步結束（成功、取消、失敗都算）：馬上和稍後各重設一次 */
export function settleViewportReset(): void {
    if (typeof window === 'undefined') return;
    resetViewportZoom();
    setTimeout(resetViewportZoom, 350);
    scheduleChecks();
}
