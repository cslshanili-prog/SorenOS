// 新圖片自動備份：頁面開著每 5 分鐘看一次有沒有還沒傳的，有就傳。
// 就算沒有新圖，一天也跟雲端對一次清單：早點發現連不上、專案被暫停，而不是等你點開大圖才知道。

import { isBackupRunning, isRestoreRunning } from '../backupRunState';
import { loadCloudIndex } from './cloudIndex';
import { destOf, loadImageCloudConfig } from './config';
import { getImageCloudJob, listPendingUploads, runImageCloudSync } from './job';
import { IMAGE_CLOUD_FALLBACK_EVENT } from './original';

const TICK_MS = 5 * 60_000;
const FIRST_MS = 60_000;
const DAILY_MS = 20 * 3600_000;
/** 上次沒成功：隔這麼久再試，不要每 5 分鐘撞一次 */
const RETRY_MS = 30 * 60_000;
const NOTICE_GAP_MS = 10 * 60_000;

/** 現在要不要自動跑一次。 */
export function shouldAutoRun(now: number, s: { pending: number; checkedAt: number; lastErrorAt: number }): boolean {
    if (now - s.lastErrorAt < RETRY_MS) return false;
    return s.pending > 0 || now - s.checkedAt > DAILY_MS;
}

/** OSContext 掛一次。回傳收掉用的函式。 */
export function startImageCloudAuto(notify: (message: string) => void): () => void {
    let lastErrorAt = 0;
    let told = '';
    let fallbackToldAt = 0;
    const tick = async () => {
        const config = loadImageCloudConfig();
        if (!config?.autoUpload || getImageCloudJob().running || isBackupRunning() || isRestoreRunning()) return;
        if (typeof navigator !== 'undefined' && navigator.onLine === false) return;
        const pending = (await listPendingUploads(config)).length;
        const checkedAt = (await loadCloudIndex(destOf(config))).checkedAt ?? 0;
        if (!shouldAutoRun(Date.now(), { pending, checkedAt, lastErrorAt })) return;
        const result = await runImageCloudSync({ auto: true });
        if (result.outcome !== 'error') { lastErrorAt = 0; told = ''; return; }
        lastErrorAt = Date.now();
        // 同一個原因只講一次，詳細的在設定頁看得到
        if (result.error && result.error !== told) { told = result.error; notify(`圖片沒能自動備份：${result.error}`); }
    };
    const safeTick = () => { tick().catch(e => console.warn('[ImageCloud] 自動備份沒跑成:', e)); };
    const onFallback = (e: Event) => {
        if (Date.now() - fallbackToldAt < NOTICE_GAP_MS) return;
        fallbackToldAt = Date.now();
        notify(`原圖拿不到，先用縮圖：${(e as CustomEvent<string>).detail}`);
    };
    const first = window.setTimeout(safeTick, FIRST_MS);
    const timer = window.setInterval(safeTick, TICK_MS);
    window.addEventListener(IMAGE_CLOUD_FALLBACK_EVENT, onFallback);
    return () => {
        window.clearTimeout(first);
        window.clearInterval(timer);
        window.removeEventListener(IMAGE_CLOUD_FALLBACK_EVENT, onFallback);
    };
}
