/**
 * 隨時能重抓的快取（音樂 API 回應、歌詞）自己一個 IndexedDB 庫，不放小設定區（localStorage）。
 *
 * 以前這兩份放 localStorage，大歌單一筆就可能幾百 KB，會把那塊固定很小的空間佔滿，
 * 害排程、設定存不住（2027-01-02，docs/local-settings-area.md）。
 *
 * 跟主庫分開：不用升主庫的版本，也不會混進備份、圖片引用掃描和開機時整張讀的 assets 表。
 * 讀寫都不拋錯：讀不到就當沒有快取、重抓一次；寫不進去就算了。
 */
const DB_NAME = 'SorenCache';
const DB_VERSION = 1;
export type CacheStore = 'music_api' | 'lyrics';
const STORES: CacheStore[] = ['music_api', 'lyrics'];

/** 歌詞最多留幾首，超了丟最舊的 */
export const LYRIC_CACHE_MAX = 1000;
/** 快取庫開不起來時別讓聊天和音樂一直等 */
const READ_TIMEOUT_MS = 2_000;

interface CacheRow { key: string; at: number; data: unknown; expires?: number }
/** expires 沒給就是不會過期 */
export interface CacheEntry<T> { data: T; expires?: number }

let dbPromise: Promise<IDBDatabase> | null = null;

function openCacheDb(): Promise<IDBDatabase> {
    if (dbPromise) return dbPromise;
    const pending = new Promise<IDBDatabase>((resolve, reject) => {
        const request = indexedDB.open(DB_NAME, DB_VERSION);
        const forget = () => { if (dbPromise === pending) dbPromise = null; };
        request.onupgradeneeded = () => {
            for (const name of STORES) {
                if (!request.result.objectStoreNames.contains(name)) {
                    const os = request.result.createObjectStore(name, { keyPath: 'key' });
                    os.createIndex('at', 'at');
                    os.createIndex('expires', 'expires');
                }
            }
        };
        request.onsuccess = () => {
            const db = request.result;
            db.onversionchange = () => { db.close(); forget(); };
            db.onclose = forget;
            resolve(db);
        };
        request.onerror = () => { forget(); reject(request.error); };
        request.onblocked = () => { forget(); reject(new Error('快取庫被其他分頁佔用')); };
    });
    dbPromise = pending;
    return pending;
}

/** 開一個交易跑 work，等它真的落盤；連線剛好被系統收掉時重開一次。 */
async function run<T>(store: CacheStore, mode: IDBTransactionMode, work: (os: IDBObjectStore) => IDBRequest<T> | void): Promise<T | undefined> {
    for (let attempt = 0; ; attempt++) {
        try {
            const db = await openCacheDb();
            return await new Promise<T | undefined>((resolve, reject) => {
                const tx = db.transaction(store, mode);
                const request = work(tx.objectStore(store));
                tx.oncomplete = () => resolve(request ? request.result : undefined);
                tx.onerror = () => reject(tx.error);
                tx.onabort = () => reject(tx.error || new Error('快取庫交易中止'));
            });
        } catch (e) {
            if (attempt === 0 && (e as DOMException)?.name === 'InvalidStateError') { dbPromise = null; continue; }
            throw e;
        }
    }
}

/** 讀一筆；沒有、過期、讀不了都是 null。 */
export async function cacheGet<T>(store: CacheStore, key: string): Promise<CacheEntry<T> | null> {
    try {
        let timer: ReturnType<typeof setTimeout> | undefined;
        const row = await Promise.race([
            run<CacheRow | undefined>(store, 'readonly', os => os.get(key)),
            new Promise<undefined>(resolve => { timer = setTimeout(() => resolve(undefined), READ_TIMEOUT_MS); }),
        ]).finally(() => clearTimeout(timer));
        if (!row || (row.expires !== undefined && row.expires <= Date.now())) return null;
        return { data: row.data as T, ...(row.expires !== undefined ? { expires: row.expires } : {}) };
    } catch {
        return null;
    }
}

/** 存幾筆，順手清掉過期的，超過 max 筆時從最舊的開始丟。有沒有存成照實回。 */
export async function cachePut(store: CacheStore, entries: Array<{ key: string; data: unknown; expires?: number }>, max: number): Promise<boolean> {
    if (entries.length === 0) return true;
    try {
        await run(store, 'readwrite', os => {
            const now = Date.now();
            for (const { key, data, expires } of entries) os.put({ key, at: now, data, ...(expires !== undefined ? { expires } : {}) } satisfies CacheRow);
            // 只走鍵、不把內容讀出來（一筆可能幾百 KB）
            const expired = os.index('expires').openKeyCursor(IDBKeyRange.upperBound(now));
            expired.onsuccess = () => {
                if (expired.result) { os.delete(expired.result.primaryKey); expired.result.continue(); return; }
                const count = os.count();
                count.onsuccess = () => {
                    let extra = count.result - max;
                    if (extra <= 0) return;
                    const oldest = os.index('at').openKeyCursor();
                    oldest.onsuccess = () => {
                        if (!oldest.result || extra-- <= 0) return;
                        os.delete(oldest.result.primaryKey);
                        oldest.result.continue();
                    };
                };
            };
        });
        return true;
    } catch (e) {
        console.warn('[cacheDb] 快取沒存成', store, e);
        return false;
    }
}

/** 刪掉鍵符合條件的；不給條件就整張清空。 */
export async function cacheDelete(store: CacheStore, match?: (key: string) => boolean): Promise<void> {
    try {
        await run(store, 'readwrite', os => {
            if (!match) { os.clear(); return; }
            const request = os.openKeyCursor();
            request.onsuccess = () => {
                const cursor = request.result;
                if (!cursor) return;
                if (match(String(cursor.primaryKey))) os.delete(cursor.primaryKey);
                cursor.continue();
            };
        });
    } catch (e) {
        console.warn('[cacheDb] 快取沒清成', store, e);
    }
}

/** 重置全部資料時整個清掉。 */
export async function clearAllCaches(): Promise<void> {
    await Promise.all(STORES.map(store => cacheDelete(store)));
}
