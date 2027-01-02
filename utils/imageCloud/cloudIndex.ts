// 「哪些圖已經傳上雲端」的紀錄。放在 assets 表一筆 JSON（跟著備份走、不另開資料表），
// 記憶體裡留一份。它只是清單：弄丟了就重讀一次雲端的檔案列表補回來（mergeRemoteList），
// 真正不能弄丟的「這張本機只剩縮圖、原圖在哪」寫在圖片自己那一行（DB 的 thumbOf）。

import { DB } from '../db';
import { destOf, loadImageCloudConfig } from './config';
import { CLOUD_FOLDER, type CloudFile } from './supabaseStorage';

export const IMAGE_CLOUD_INDEX_ASSET = 'image_cloud_index_v1';

export interface CloudIndexEntry {
    path: string;
    size: number;
    /** 本機那張換過內容了（壓縮舊圖片）：雲端這份是舊的，下次用新的換掉 */
    stale?: true;
    /** 看過了，縮圖省不了多少：不用每次再解碼一遍 */
    noThumb?: true;
}
interface CloudIndex {
    dest: string;
    files: Record<string, CloudIndexEntry>;
    /** 上次跟雲端對過清單 */
    checkedAt?: number;
    /** 上次跑過釋放空間 */
    freedAt?: number;
}

let cached: CloudIndex | null = null;
let loading: Promise<CloudIndex> | null = null;
let dirty = false;

const empty = (dest: string): CloudIndex => ({ dest, files: {} });

async function read(): Promise<CloudIndex> {
    try {
        const raw = await DB.getAsset(IMAGE_CLOUD_INDEX_ASSET);
        const v = raw ? JSON.parse(raw) as CloudIndex : null;
        if (v && typeof v.dest === 'string' && v.files && typeof v.files === 'object') return v;
    } catch { /* 讀不懂就當沒有，下次傳之前會照雲端的清單補回來 */ }
    return empty('');
}

/** 這個桶的紀錄；換了桶就是空的。 */
export async function loadCloudIndex(dest: string): Promise<CloudIndex> {
    if (!cached) {
        loading ??= read().finally(() => { loading = null; });
        cached = await loading;
    }
    if (cached.dest !== dest) cached = empty(dest);
    return cached;
}

export async function saveCloudIndex(): Promise<void> {
    if (!cached || !dirty) return;
    dirty = false;
    await DB.saveAsset(IMAGE_CLOUD_INDEX_ASSET, JSON.stringify(cached));
}

export async function noteUploaded(dest: string, id: string, entry: CloudIndexEntry): Promise<void> {
    (await loadCloudIndex(dest)).files[id] = entry;
    dirty = true;
}

/** 改一張的註記（沒傳過的就不用記）。 */
export async function flagUploaded(dest: string, id: string, flags: Pick<CloudIndexEntry, 'stale' | 'noThumb'>): Promise<void> {
    const entry = (await loadCloudIndex(dest)).files[id];
    if (!entry) return;
    Object.assign(entry, flags);
    dirty = true;
}

/** 壓縮舊圖片換了內容時叫：沒接雲端就什麼都不做。 */
export async function markCloudCopyStale(id: string): Promise<void> {
    const config = loadImageCloudConfig();
    if (config) await flagUploaded(destOf(config), id, { stale: true, noThumb: undefined });
}

export async function noteFreePass(dest: string): Promise<void> {
    (await loadCloudIndex(dest)).freedAt = Date.now();
    dirty = true;
}

const EXT: Record<string, string> = { 'image/png': 'png', 'image/jpeg': 'jpg', 'image/webp': 'webp', 'image/gif': 'gif', 'image/svg+xml': 'svg', 'image/avif': 'avif', 'image/bmp': 'bmp' };

/** 圖片在雲端的檔名：編號＋副檔名，用戶自己到後台下載也打得開。 */
export const cloudPathFor = (id: string, type: string): string => `${CLOUD_FOLDER}/${id}.${EXT[type] ?? 'img'}`;

const idOfPath = (path: string): string | null => /^images\/((?:b|img)_[A-Za-z0-9_]+)\.[a-z0-9]+$/.exec(path)?.[1] ?? null;

/**
 * 拿雲端的檔案列表重建紀錄：換手機、還原舊備份、在後台刪過檔案，都靠這一步對上。
 * 同一張有兩個副檔名（壓縮前後各傳過）時留原本記的那個，沒記過就留小的（壓過的）。
 */
export async function mergeRemoteList(dest: string, files: CloudFile[]): Promise<void> {
    const index = await loadCloudIndex(dest);
    const next: Record<string, CloudIndexEntry> = {};
    for (const f of files) {
        const id = idOfPath(f.path);
        if (!id || f.size <= 0) continue;
        const seen = next[id];
        const known = index.files[id]?.path;
        if (!seen || f.path === known || (seen.path !== known && f.size < seen.size)) next[id] = { path: f.path, size: f.size };
    }
    for (const [id, entry] of Object.entries(next)) {
        const old = index.files[id];
        if (old?.path !== entry.path) continue;
        if (old.stale) entry.stale = true;
        if (old.noThumb) entry.noThumb = true;
    }
    index.files = next;
    index.checkedAt = Date.now();
    dirty = true;
    await saveCloudIndex();
}

/** 測試用；還原備份後頁面會重新載入，不用叫。 */
export function resetCloudIndexForTest(): void { cached = null; loading = null; dirty = false; }
