// 搬上去、釋放本機空間、搬回來（plans/image-cloud-storage.md 第 2 步）。
//
// 背景工作放在模組層級：離開設置頁照樣跑、看得到進度、可以停；斷掉或重開 App 再按就接著傳剩下的
// （傳過的記在 cloudIndex，開工前還會跟雲端的清單對一次）。同一時間只跑一件。
//
// 絕不弄丟圖的規矩：
//   · 釋放前把雲端那份下載回來，一個位元組一個位元組跟本機比過，才把本機換成縮圖；
//   · 換成縮圖和「原圖在雲端哪裡」寫在同一行、同一個交易（DB.swapBlobAssetForThumb）；
//   · 雲端的圖絕不跟著本機刪，只有「同一張換了新檔名」時清掉自己傳的舊檔。

import { DB } from '../db';
import { isBackupRunning, isRestoreRunning } from '../backupRunState';
import { currentMaintenanceHolder, releaseMaintenanceLock, tryAcquireMaintenanceLock } from '../maintenanceLock';
import { sniffImageMime } from '../imageCompress';
import { destOf, loadImageCloudConfig, saveImageCloudConfig, type ImageCloudConfig } from './config';
import { cloudPathFor, flagUploaded, loadCloudIndex, mergeRemoteList, noteFreePass, noteUploaded, saveCloudIndex } from './cloudIndex';
import { CloudError, createSupabaseStorage, type CloudStorage } from './supabaseStorage';
import { collectImageRefs } from './photoRefs';
import { FREE_MIN_BYTES, makeThumbnail } from './thumbnail';
import { resetOriginalCooldown } from './original';

export type ImageCloudPhase = 'list' | 'upload' | 'free' | 'back';
export interface ImageCloudJobState {
    running: boolean;
    kind: 'sync' | 'back' | null;
    phase: ImageCloudPhase;
    /** 你按的還是自己跑的（自己跑的不跳提示） */
    auto: boolean;
    done: number;
    total: number;
    uploaded: number;
    uploadedBytes: number;
    freed: number;
    freedBytes: number;
    restored: number;
    failed: number;
    /** 雲端也沒有、救不回來的 */
    lost: number;
    outcome: 'done' | 'stopped' | 'error' | null;
    error?: string;
    finishedAt: number;
}

const IDLE: ImageCloudJobState = {
    running: false, kind: null, phase: 'list', auto: false, done: 0, total: 0, uploaded: 0, uploadedBytes: 0,
    freed: 0, freedBytes: 0, restored: 0, failed: 0, lost: 0, outcome: null, finishedAt: 0,
};
let state: ImageCloudJobState = IDLE;
let stopping = false;
const listeners = new Set<() => void>();
const set = (patch: Partial<ImageCloudJobState>) => { state = { ...state, ...patch }; listeners.forEach(fn => fn()); };

export const getImageCloudJob = (): ImageCloudJobState => state;
export const subscribeImageCloudJob = (fn: () => void): (() => void) => { listeners.add(fn); return () => { listeners.delete(fn); }; };
export const stopImageCloudJob = (): void => { stopping = true; };

/** 一起傳幾張。手機網路開太多條反而互相拖。 */
const PARALLEL = 3;
const SAVE_EVERY = 10;
const RETRY_WAIT_MS = [1000, 4000];
/** 連著這麼多張都沒成就停：多半是網路斷了，別把整批都記成失敗 */
const GIVE_UP_AFTER = 6;
/** 完全連不上的話早一點停：每張都已經試過三次了，再試只是把錯誤記錄塞滿 */
const GIVE_UP_NETWORK = 3;
/** 自動跑時隔多久才釋放一次：要掃一遍所有聊天記錄，不用每來一張新圖就掃 */
const AUTO_FREE_GAP_MS = 3 * 3600_000;

export interface JobDeps {
    storage?: CloudStorage;
    thumbnail?: (blob: Blob) => Promise<Blob | null>;
    wait?: (ms: number) => Promise<void>;
}
const sleep = (ms: number) => new Promise<void>(r => setTimeout(r, ms));

/** 備份、還原在讀寫同一批圖時讓路。 */
const shouldStop = (): boolean => stopping || isBackupRunning() || isRestoreRunning();

async function withRetry<T>(work: () => Promise<T>, wait: (ms: number) => Promise<void>): Promise<T> {
    for (let i = 0; ; i++) {
        try { return await work(); } catch (e) {
            if (!(e instanceof CloudError) || !e.retryable || i >= RETRY_WAIT_MS.length || shouldStop()) throw e;
            await wait(RETRY_WAIT_MS[i]);
        }
    }
}

/** 好幾條一起跑同一份清單。某一條遇到「換下一張也一樣」的錯就整批停下、把錯往上拋。 */
async function runPool(ids: string[], size: number, work: (id: string) => Promise<void>): Promise<void> {
    let next = 0;
    let failedInRow = 0;
    let fatal: unknown = null;
    const lane = async () => {
        while (!fatal && !shouldStop() && next < ids.length) {
            const id = ids[next++];
            try {
                await work(id);
                failedInRow = 0;
            } catch (e) {
                set({ failed: state.failed + 1 });
                console.warn(`[ImageCloud] ${id} 沒成功:`, e);
                failedInRow++;
                const cloud = e instanceof CloudError ? e : null;
                if (cloud?.fatal || (cloud?.retryable && failedInRow >= (cloud.kind === 'network' ? GIVE_UP_NETWORK : GIVE_UP_AFTER))) fatal = e;
            }
            set({ done: state.done + 1 });
        }
    };
    await Promise.all(Array.from({ length: Math.min(size, ids.length) }, lane));
    if (fatal) throw fatal;
}

const sameBytes = async (a: Blob, b: Blob): Promise<boolean> => {
    if (a.size !== b.size) return false;
    const [x, y] = [new Uint8Array(await a.arrayBuffer()), new Uint8Array(await b.arrayBuffer())];
    for (let i = 0; i < x.length; i++) if (x[i] !== y[i]) return false;
    return true;
};

/** 是圖片才傳（資料庫裡也放著你上傳的文件）；回傳帶對類型的那份。 */
async function asImage(blob: Blob): Promise<Blob | null> {
    const mime = sniffImageMime(new Uint8Array(await blob.slice(0, 32).arrayBuffer()));
    if (mime) return blob.type === mime ? blob : new Blob([blob], { type: mime });
    return blob.type.startsWith('image/') ? blob : null;
}

/** 傳一張。回傳有沒有真的傳（不是圖片、已經不在了就略過）。 */
async function uploadOne(id: string, dest: string, storage: CloudStorage, wait: (ms: number) => Promise<void>): Promise<boolean> {
    const row = await DB.getBlobAssetRow(id);
    if (!row || row.thumbOf) return false;
    const image = await asImage(row.blob);
    if (!image) { skipIds.add(id); return false; }
    const path = cloudPathFor(id, image.type);
    const before = (await loadCloudIndex(dest)).files[id];
    await withRetry(() => storage.upload(path, image), wait);
    await noteUploaded(dest, id, { path, size: image.size });
    set({ uploaded: state.uploaded + 1, uploadedBytes: state.uploadedBytes + image.size });
    // 壓縮過的圖換了副檔名：新的傳好了，才清掉自己以前傳的那個
    if (before && before.path !== path) await storage.remove([before.path]).catch(() => {});
    return true;
}

/** 看過、不是圖片的（文件）：這次開 App 期間不用再打開來看。 */
const skipIds = new Set<string>();
/** 縮圖做失敗的：自動跑的時候先不再試，你自己按才再試一次。 */
const thumbFailedIds = new Set<string>();

/** 釋放一張：沒傳過、或傳上去的是舊的就先傳 → 讀回來比對 → 換成縮圖。 */
async function freeOne(id: string, dest: string, storage: CloudStorage, deps: Required<Pick<JobDeps, 'thumbnail' | 'wait'>>): Promise<void> {
    const row = await DB.getBlobAssetRow(id);
    if (!row || row.thumbOf) return;
    // 先做縮圖：省不了多少就不用花流量核對
    let thumb: Blob | null = null;
    if (row.blob.size >= FREE_MIN_BYTES) {
        try { thumb = await deps.thumbnail(row.blob); } catch (e) { thumbFailedIds.add(id); throw e; }
    }
    if (!thumb) { await flagUploaded(dest, id, { noThumb: true }); return; }
    const index = await loadCloudIndex(dest);
    if (index.files[id]?.size !== row.blob.size && !await uploadOne(id, dest, storage, deps.wait)) return;
    let entry = index.files[id];
    let remote = await withRetry(() => storage.download(entry.path), deps.wait);
    if (!await sameBytes(row.blob, remote)) {
        // 大小一樣內容不一樣（或傳到一半）：重傳一次再比
        if (!await uploadOne(id, dest, storage, deps.wait)) return;
        entry = (await loadCloudIndex(dest)).files[id];
        remote = await withRetry(() => storage.download(entry.path), deps.wait);
        if (!await sameBytes(row.blob, remote)) throw new CloudError('unknown', '讀回來的圖跟本機的不一樣');
    }
    const swapped = await DB.swapBlobAssetForThumb(id, row.blob.size, thumb, {
        dest, path: entry.path, size: row.blob.size, type: row.blob.type,
    });
    if (swapped) set({ freed: state.freed + 1, freedBytes: state.freedBytes + row.blob.size - thumb.size });
}

/** 只剩縮圖的一張搬回原圖。 */
async function bringBackOne(id: string, path: string, size: number, type: string, storage: CloudStorage, wait: (ms: number) => Promise<void>, allowMissing: boolean): Promise<void> {
    let blob: Blob;
    try {
        blob = await withRetry(() => storage.download(path), wait);
    } catch (e) {
        if (e instanceof CloudError && e.kind === 'notFound') { set({ lost: state.lost + 1 }); return; }
        throw e;
    }
    if (size > 0 && blob.size !== size) throw new CloudError('unknown', '抓回來的圖大小不對');
    const typed = type && blob.type !== type ? new Blob([blob], { type }) : blob;
    if (await DB.putBackBlobAssetOriginal(id, typed, { allowMissing })) set({ restored: state.restored + 1 });
}

const begin = (kind: 'sync' | 'back', auto: boolean): ImageCloudConfig => {
    const config = loadImageCloudConfig();
    if (!config) throw new Error('還沒接上雲端。');
    if (isBackupRunning() || isRestoreRunning()) throw new Error('備份或還原正在進行，等它做完再搬。');
    stopping = false;
    resetOriginalCooldown();
    state = { ...IDLE, running: true, kind, auto };
    set({});
    return config;
};

const finish = async (error?: unknown): Promise<ImageCloudJobState> => {
    await saveCloudIndex().catch(() => {});
    set(error
        ? { running: false, outcome: 'error', error: error instanceof Error ? error.message : String(error), finishedAt: Date.now() }
        : { running: false, outcome: shouldStop() ? 'stopped' : 'done', finishedAt: Date.now() });
    return state;
};

/** 釋放、搬回來會換掉本機的圖，跟孤兒清理、壓縮舊圖片互斥。 */
async function withLock(work: () => Promise<void>): Promise<void> {
    if (!tryAcquireMaintenanceLock('圖片雲端備份')) throw new Error(`另一項存儲維護（${currentMaintenanceHolder()}）正在進行，等它做完再按一次。`);
    try { await work(); } finally { releaseMaintenanceLock(); }
}

/** 還沒傳的：本機有、紀錄裡沒有，或本機換過內容。只看編號，不讀圖，很快。 */
export async function listPendingUploads(config: ImageCloudConfig): Promise<string[]> {
    const { files } = await loadCloudIndex(destOf(config));
    return (await DB.listBlobAssetIds()).filter(id => (!files[id] || files[id].stale) && !skipIds.has(id));
}

/**
 * 一鍵搬上去：對清單 → 傳還沒傳的 → 開了釋放就把照片換成縮圖。
 * 已經在跑就回現況；備份還原中會拋錯（訊息可以直接給人看）。
 */
export async function runImageCloudSync(opts: { auto?: boolean } = {}, deps: JobDeps = {}): Promise<ImageCloudJobState> {
    if (state.running) return state;
    const config = begin('sync', !!opts.auto);
    const dest = destOf(config);
    const storage = deps.storage ?? createSupabaseStorage(config);
    const wait = deps.wait ?? sleep;
    try {
        await mergeRemoteList(dest, await withRetry(() => storage.list(), wait));
        // 本機只剩縮圖的已經在雲端了（清單裡沒有的話也沒有原圖可傳）
        const thumbs = new Set((await DB.listThumbBlobAssets()).map(t => t.id));
        const pending = (await listPendingUploads(config)).filter(id => !thumbs.has(id));
        set({ phase: 'upload', total: pending.length, done: 0 });
        let sinceSave = 0;
        await runPool(pending, PARALLEL, async id => {
            if (await uploadOne(id, dest, storage, wait) && ++sinceSave >= SAVE_EVERY) { sinceSave = 0; await saveCloudIndex(); }
        });
        const lastFree = (await loadCloudIndex(dest)).freedAt ?? 0;
        if (config.freeLocal && !shouldStop() && (!opts.auto || Date.now() - lastFree > AUTO_FREE_GAP_MS)) {
            await withLock(async () => {
                if (!opts.auto) thumbFailedIds.clear();
                const refs = await collectImageRefs();
                // 先把「後來被拿去當桌布、頭像」的搬回原圖，再釋放新的照片
                const wanted = (await DB.listThumbBlobAssets()).filter(t => refs.keep.has(t.id) && t.thumbOf.dest === dest);
                const { files } = await loadCloudIndex(dest);
                const todo = (await DB.listBlobAssetIds())
                    .filter(id => refs.photos.has(id) && !thumbs.has(id) && !files[id]?.noThumb && !skipIds.has(id) && !thumbFailedIds.has(id));
                set({ phase: 'free', total: wanted.length + todo.length, done: 0 });
                const back = new Map(wanted.map(t => [t.id, t.thumbOf]));
                await runPool([...back.keys()], PARALLEL, id => {
                    const t = back.get(id)!;
                    return bringBackOne(id, t.path, t.size, t.type, storage, wait, false);
                });
                // 一次一張：要解碼、畫縮圖，同時開好幾張手機記憶體會爆
                await runPool(todo, 1, id => freeOne(id, dest, storage, { thumbnail: deps.thumbnail ?? makeThumbnail, wait }));
                if (!shouldStop()) await noteFreePass(dest);
            });
        }
        return await finish();
    } catch (e) {
        return finish(e);
    }
}

/**
 * 搬回來：只剩縮圖的全部換回原圖；本機整張不見、但還有地方在用的也補回來。
 * 一開始就把「釋放本機空間」關掉，不然下一次自動備份又會把它們換成縮圖。雲端那份留著。
 */
export async function runImageCloudBringBack(deps: JobDeps = {}): Promise<ImageCloudJobState> {
    if (state.running) return state;
    const config = begin('back', false);
    if (config.freeLocal) saveImageCloudConfig({ ...config, freeLocal: false });
    const dest = destOf(config);
    const storage = deps.storage ?? createSupabaseStorage(config);
    const wait = deps.wait ?? sleep;
    try {
        await withLock(async () => {
            set({ phase: 'back' });
            await mergeRemoteList(dest, await withRetry(() => storage.list(), wait));
            const jobs = new Map<string, { path: string; size: number; type: string; missing: boolean }>();
            for (const t of await DB.listThumbBlobAssets()) {
                if (t.thumbOf.dest === dest) jobs.set(t.id, { ...t.thumbOf, missing: false });
            }
            const local = new Set(await DB.listBlobAssetIds());
            const refs = await collectImageRefs();
            const { files } = await loadCloudIndex(dest);
            for (const id of [...refs.photos, ...refs.keep]) {
                if (!local.has(id) && files[id]) jobs.set(id, { ...files[id], type: '', missing: true });
            }
            set({ total: jobs.size, done: 0 });
            await runPool([...jobs.keys()], PARALLEL, id => {
                const j = jobs.get(id)!;
                return bringBackOne(id, j.path, j.size, j.type, storage, wait, j.missing);
            });
        });
        return await finish();
    } catch (e) {
        return finish(e);
    }
}

export interface ImageCloudOverview {
    /** 本機有幾張圖（含只剩縮圖的） */
    local: number;
    /** 雲端有幾張、多大 */
    remote: number;
    remoteBytes: number;
    pending: number;
    /** 只剩縮圖的，和它們的原圖多大 */
    thumbs: number;
    thumbOriginalBytes: number;
    thumbBytes: number;
}

/** 設定頁要的數字。只讀本機，不連網。 */
export async function readImageCloudOverview(config: ImageCloudConfig): Promise<ImageCloudOverview> {
    const [ids, thumbs, pending, index] = [
        await DB.listBlobAssetIds(), await DB.listThumbBlobAssets(), await listPendingUploads(config), await loadCloudIndex(destOf(config)),
    ];
    const entries = Object.values(index.files);
    const thumbIds = new Set(thumbs.map(t => t.id));
    return {
        local: ids.length,
        remote: entries.length,
        remoteBytes: entries.reduce((n, e) => n + e.size, 0),
        pending: pending.filter(id => !thumbIds.has(id)).length,
        thumbs: thumbs.length,
        thumbOriginalBytes: thumbs.reduce((n, t) => n + t.thumbOf.size, 0),
        thumbBytes: thumbs.reduce((n, t) => n + t.thumbSize, 0),
    };
}
