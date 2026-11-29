/**
 * 頁面什麼時候被切到背景（2026-11-29）。
 *
 * iOS 把 App／分頁切到背景沒幾秒就凍住頁面、掐斷還在飛的請求；等用戶切回來，那些請求才以
 * 「Load failed」（或 AbortError）失敗，耗時剛好是在外面待了多久。這種失敗不是網路或伺服器壞了，
 * 不該跳紅膠囊——判斷要靠「請求發出後頁面有沒有被藏起來過」，記在這裡。
 * 純判斷在 utils/networkFailureDiagnosis.ts 的 isBackgroundInterruption。
 */

let lastHiddenAt = 0;
let bound = false;

const markHidden = () => { lastHiddenAt = Date.now(); };

/** 開機掛一次（OSContext 裝 fetch 攔截器時）；重複呼叫無害 */
export const trackPageBackground = (): void => {
    if (bound || typeof document === 'undefined') return;
    bound = true;
    document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'hidden') markHidden(); });
    // pagehide／freeze 在一些瀏覽器比 visibilitychange 更早或單獨出現
    window.addEventListener('pagehide', markHidden);
    document.addEventListener('freeze' as any, markHidden);
};

/** 最近一次被切到背景的時間（ms，沒有過＝0） */
export const lastPageHiddenAt = (): number => lastHiddenAt;

/** 現在是不是在背景 */
export const isPageHiddenNow = (): boolean => typeof document !== 'undefined' && document.visibilityState === 'hidden';
