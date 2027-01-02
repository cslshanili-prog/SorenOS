// 「壓縮舊圖片」：把已經存著的 PNG 照片換成同尺寸的高畫質 JPEG（plans/image-cloud-storage.md 第 1 步）。
//
// 用戶自己按才跑，做完不能變回原檔（要留原檔就先備份）。圖片的編號不變、只換內容，
// 所以引用它的訊息、相簿、頭像一行都不用改。規矩（有透明不動、沒省多少不換、出錯留原檔）
// 都在 utils/imageCompress.ts。
//
// 背景工作放在模組層級：離開設置頁照樣跑，回來看得到進度，可以停；停了再按就接著壓剩下的
// （壓過的已經是 JPEG，會直接跳過）。

import { extractRefs, DEFAULT_PREFIX } from '@rei-standard/blob-store';
import { DB } from './db';
import { compressOpaquePng } from './imageCompress';
import { tryAcquireMaintenanceLock, releaseMaintenanceLock, currentMaintenanceHolder } from './maintenanceLock';
import { isBackupRunning, isRestoreRunning } from './backupRunState';
import { markCloudCopyStale, saveCloudIndex } from './imageCloud/cloudIndex';

/** 小於這個大小的不看：圖示、小貼圖省不了多少，壓了還容易看出邊緣髒。 */
export const RECOMPRESS_MIN_BYTES = 200 * 1024;

/**
 * 這幾張表引用的圖不壓：捏人部件要照原色疊色、表情包和氣泡裝飾是圖案不是照片、
 * 像素小屋一壓邊緣就糊。
 */
export const RECOMPRESS_EXCLUDED_STORES = ['cc_custom_parts', 'emojis', 'themes', 'pixel_home_assets'] as const;

const PAGE_SIZE = 200;

export interface RecompressState {
    running: boolean;
    done: number;
    total: number;
    /** 換成 JPEG 的張數 */
    compressed: number;
    /** 省下的位元組 */
    savedBytes: number;
    /** 寫回去失敗的張數（圖還是原來那張） */
    failed: number;
    /** 這次怎麼結束的；還沒跑過是 null */
    outcome: 'done' | 'stopped' | 'error' | null;
    /** 這次結束的時刻（畫面靠它認「這一輪做完了沒報過」） */
    finishedAt: number;
    error?: string;
}

const IDLE: RecompressState = { running: false, done: 0, total: 0, compressed: 0, savedBytes: 0, failed: 0, outcome: null, finishedAt: 0 };
let state: RecompressState = IDLE;
let stopRequested = false;
const listeners = new Set<() => void>();

const setState = (patch: Partial<RecompressState>) => {
    state = { ...state, ...patch };
    listeners.forEach(fn => fn());
};

export const getRecompressState = (): RecompressState => state;
export const subscribeRecompress = (fn: () => void): (() => void) => { listeners.add(fn); return () => { listeners.delete(fn); }; };
export const stopRecompress = (): void => { stopRequested = true; };

/** 不能壓的那些圖（照表掃，不照欄位挑：欄位加了也自動算進去）。 */
async function collectExcludedIds(): Promise<Set<string>> {
    const ids = new Set<string>();
    for (const storeName of RECOMPRESS_EXCLUDED_STORES) {
        let afterKey: IDBValidKey | null = null;
        for (;;) {
            const { rows, lastKey } = await DB.getStoreRowsPage(storeName, afterKey, PAGE_SIZE);
            for (const row of rows) {
                const text = JSON.stringify(row);
                if (typeof text !== 'string') continue;
                for (const ref of extractRefs(text)) ids.add(ref.slice(DEFAULT_PREFIX.length));
            }
            if (lastKey === null || rows.length < PAGE_SIZE) break;
            afterKey = lastKey;
        }
    }
    return ids;
}

/** 值不值得打開來看：夠大、而且可能是 PNG（沒標類型的也看一下檔頭）。 */
const maybePng = (blob: Blob): boolean => blob.size >= RECOMPRESS_MIN_BYTES && (blob.type === 'image/png' || blob.type === '');

/**
 * 跑一輪。已經在跑就不重複開；備份、還原、其他存儲維護進行中會拋錯（訊息可以直接給用戶看）。
 * `compress` 只給測試換掉。
 */
export async function runRecompress(compress: (blob: Blob) => Promise<Blob | null> = compressOpaquePng): Promise<RecompressState> {
    if (state.running) return state;
    if (isBackupRunning() || isRestoreRunning()) throw new Error('備份或還原正在進行，等它做完再壓。');
    if (!tryAcquireMaintenanceLock('壓縮舊圖片')) {
        throw new Error(`另一項存儲維護（${currentMaintenanceHolder()}）正在進行，請稍後再試。`);
    }
    stopRequested = false;
    state = { ...IDLE, running: true };
    setState({});
    try {
        const [ids, excluded] = [await DB.listBlobAssetIds(), await collectExcludedIds()];
        setState({ total: ids.length });
        for (const id of ids) {
            if (stopRequested) break;
            // 中途開始備份就讓路：備份正在一張一張讀，讀到一半換內容會讓大小對不上
            if (isBackupRunning() || isRestoreRunning()) { stopRequested = true; break; }
            const blob = excluded.has(id) ? null : await DB.getBlobAsset(id);
            if (blob && maybePng(blob)) {
                const small = await compress(blob);
                if (small) {
                    try {
                        if (await DB.replaceBlobAsset(id, small)) {
                            await markCloudCopyStale(id);
                            setState({ compressed: state.compressed + 1, savedBytes: state.savedBytes + blob.size - small.size });
                        }
                    } catch (e) {
                        console.warn('[ImageRecompress] 寫回失敗，留原圖:', e);
                        setState({ failed: state.failed + 1 });
                    }
                }
                // 解碼一張大圖會卡主執行緒，每張之間讓畫面喘一下
                await new Promise<void>(r => setTimeout(r, 0));
            }
            setState({ done: state.done + 1 });
        }
        setState({ running: false, outcome: stopRequested ? 'stopped' : 'done', finishedAt: Date.now() });
    } catch (e) {
        setState({ running: false, outcome: 'error', finishedAt: Date.now(), error: e instanceof Error ? e.message : String(e) });
    } finally {
        await saveCloudIndex().catch(() => {});
        releaseMaintenanceLock();
    }
    return state;
}
