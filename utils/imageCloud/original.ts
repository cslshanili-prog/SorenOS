// 拿原圖。本機只剩縮圖的那幾張到雲端抓，抓不到就用縮圖頂著（plans/image-cloud-storage.md 第 2 步）。
//
// 接在 utils/blobStore.ts 的 originalStore 底下：點開大圖、存圖、給模型看圖、導出都走那裡，
// 平常列表上的圖走 blobStore，只讀本機、不連網。

import { DB } from '../db';
import { destOf, loadImageCloudConfig, type ImageCloudConfig } from './config';
import { loadCloudIndex } from './cloudIndex';
import { CloudError, createSupabaseStorage } from './supabaseStorage';

/** 抓不到原圖、先拿縮圖頂著的時候發一次（畫面上提醒用，detail 是給人看的原因） */
export const IMAGE_CLOUD_FALLBACK_EVENT = 'soren-image-cloud-fallback';

const MEMO_BYTES = 40 * 1024 * 1024;
const TIMEOUT_MS = 20_000;
/** 剛剛才連不上，這段時間先不再試：十張圖各等一次逾時，聊天會卡好幾分鐘 */
const COOLDOWN_MS = 60_000;

/** 抓過的原圖在記憶體裡留一些：聊天每一輪都會把最近的圖再送一次，不用每次重新下載。 */
const memo = new Map<string, Blob>();
let memoBytes = 0;
const inflight = new Map<string, Promise<Blob | null>>();
let coolUntil = 0;

const remember = (key: string, blob: Blob) => {
    if (blob.size > MEMO_BYTES / 2) return;
    const old = memo.get(key);
    if (old) { memoBytes -= old.size; memo.delete(key); }
    memo.set(key, blob);
    memoBytes += blob.size;
    for (const [k, b] of memo) {
        if (memoBytes <= MEMO_BYTES) break;
        memo.delete(k);
        memoBytes -= b.size;
    }
};

const warn = (reason: string) => {
    if (typeof window !== 'undefined') window.dispatchEvent(new CustomEvent(IMAGE_CLOUD_FALLBACK_EVENT, { detail: reason }));
};

async function fetchOriginal(config: ImageCloudConfig, path: string, size: number, type: string): Promise<Blob | null> {
    const key = `${destOf(config)}|${path}`;
    const hit = memo.get(key);
    if (hit) { memo.delete(key); memo.set(key, hit); return hit; }
    if (Date.now() < coolUntil) return null;
    let job = inflight.get(key);
    if (!job) {
        job = (async () => {
            try {
                const blob = await createSupabaseStorage(config, { timeoutMs: TIMEOUT_MS }).download(path);
                // 大小對不上＝抓到半張或別的東西，寧可用縮圖
                if (size > 0 && blob.size !== size) throw new CloudError('unknown', '大小對不上');
                const typed = type && blob.type !== type ? new Blob([blob], { type }) : blob;
                remember(key, typed);
                return typed;
            } catch (e) {
                const err = e instanceof CloudError ? e : new CloudError('unknown', String(e));
                // 單張不見了不影響別張；連不上、額度用完、key 失效才整個先停一下
                if (err.retryable || err.fatal) coolUntil = Date.now() + COOLDOWN_MS;
                console.warn('[ImageCloud] 原圖抓不到，先用縮圖:', err.message);
                warn(err.message);
                return null;
            } finally {
                inflight.delete(key);
            }
        })();
        inflight.set(key, job);
    }
    return job;
}

type Local = { blob: Blob | null; remote: null | (() => Promise<Blob | null>) };

/** 本機有什麼、要不要去雲端拿。 */
async function locate(id: string, config: ImageCloudConfig): Promise<Local> {
    const row = await DB.getBlobAssetRow(id);
    if (row && !row.thumbOf) return { blob: row.blob, remote: null };
    const dest = destOf(config);
    if (row?.thumbOf) {
        const t = row.thumbOf;
        // 設定換到別的桶了：那裡沒有這張，別拿錯桶去試
        if (t.dest !== dest) return { blob: row.blob, remote: async () => { warn('這張的原圖在另一個儲存桶。'); return null; } };
        return { blob: row.blob, remote: () => fetchOriginal(config, t.path, t.size, t.type) };
    }
    // 本機整張不見了（系統清過、只還原了一部分），雲端有就拿雲端的
    const known = (await loadCloudIndex(dest)).files[id];
    return { blob: null, remote: known ? () => fetchOriginal(config, known.path, known.size, '') : null };
}

/** 這張圖的原圖。沒接雲端就是原本那條路，一個多餘的動作都沒有。 */
export async function loadOriginalBlob(id: string): Promise<Blob | null> {
    const config = loadImageCloudConfig();
    if (!config) return DB.getBlobAsset(id);
    const { blob, remote } = await locate(id, config);
    return (remote ? await remote() : null) ?? blob;
}

/** 只有「原圖不在本機」時才去拿，拿不到回 null。看圖頁先畫本機那張，這裡有回東西才換上去。 */
export async function loadRemoteOriginal(id: string): Promise<Blob | null> {
    const config = loadImageCloudConfig();
    if (!config) return null;
    const { remote } = await locate(id, config);
    return remote ? remote() : null;
}

/** 換了設定、重新連上之後馬上可以再試。 */
export function resetOriginalCooldown(): void { coolUntil = 0; }

/** 測試用。 */
export function resetOriginalCacheForTest(): void { memo.clear(); memoBytes = 0; inflight.clear(); coolUntil = 0; }
