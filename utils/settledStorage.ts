/**
 * 存得住的小設定：排程這類「存不住就等於沒設」的東西，一律用這個讀寫 localStorage。
 *
 * localStorage 在手機上靠不住（2027-01-02，網友回報新角色的主動消息設了等於沒設）：
 *
 * - 滿了 setItem 會直接拋錯，新的存不進去；先前就排著的改的是差不多長度的內容，照樣存得下。
 * - iPhone（WebKit）還有一種：setItem 當下收下、不報錯，真正存的那一頭不收，過一下整格退回原本那份，
 *   也不會有 storage 事件。畫面上就是提示跳了、視窗也關了，再打開卻沒有時間。
 * - 也可能這次開著都好好的，關掉重開就不見。
 *
 * 所以寫的時候記住自己寫了什麼，存不進去或被退回就改用記憶體那份（overflow，讀的時候優先）；
 * 每次改動都在資料庫另外留一份，重開 App 由各自的 restore() 用 loadBackup() 對回來。
 *
 * 用它的：utils/proactiveChat.ts、utils/vrWorld/scheduler.ts、utils/worldHome/scheduler.ts。
 */
import { DB } from './db';
import { emitSystemLog } from './systemLogStore';
import { measureLocalStorageEntries } from './localStorageStats';
import { DONE_MARKS_ASSET } from './doneMarks';
import { DEVICE_MIRROR_ASSET_ID } from './lsMirror';

/** 排程、「做過了」的記號在資料庫留的那幾份（assets 表）。只管這台設備的時刻，不隨備份搬。 */
export const SCHEDULE_BACKUP_ASSETS = {
    proactive: 'proactive_overflow_v1',
    vr: 'vr_schedule_backup_v1',
    world: 'world_tick_backup_v1',
} as const;
/** 最近一次發現存不住（noteStorageTrouble）。放資料庫：錯誤記錄自己也在小設定區，存不住時重開 App 就不見 */
export const STORAGE_TROUBLE_ASSET = 'storage_trouble_v1';
const BACKUP_IDS = new Set<string>([...Object.values(SCHEDULE_BACKUP_ASSETS), DONE_MARKS_ASSET, STORAGE_TROUBLE_ASSET, DEVICE_MIRROR_ASSET_ID]);
export const isScheduleBackupAssetId = (id: string): boolean => BACKUP_IDS.has(id);

/** 寫完過這麼久還在，就當存住了；之後內容變了是別的分頁改的 */
const SETTLE_MS = 5_000;

export interface StorageBackup {
    has(key: string): boolean;
    /** 那一份解析好的內容；沒有或壞掉是空物件 */
    map<T>(key: string): Record<string, T>;
}

export interface SettledStorage {
    read(key: string): string | null;
    /** value 給 null 是刪掉這一份 */
    write(key: string, value: string | null): void;
    /** 這台設備的 localStorage 現在存不住（滿了，或收下之後又退回），靠資料庫那份撐著 */
    isFailing(): boolean;
    queueBackup(): void;
    loadBackup(): Promise<StorageBackup | null>;
}

const live = new Set<SettledStorage>();
/** 這次開著已經記過錯誤記錄的來源 */
const troubled = new Set<string>();
/** 有沒有哪一份排程正靠資料庫撐著（設置的用量頁拿來提醒） */
export const isAnyStorageFailing = (): boolean => [...live].some(s => s.isFailing());

/**
 * 小設定區存不住：留一筆錯誤記錄（同一個來源一次開著只記一次），附上是哪幾格佔最多，之後回報才查得到原因。
 * how：怎麼個存不住；kept：那句話的後半，改存哪裡了。
 */
export function noteStorageTrouble(source: string, how: string, kept: string): void {
    if (troubled.has(source)) return;
    troubled.add(source);
    const entries = measureLocalStorageEntries();
    const kb = (n: number) => `${Math.round(n / 1024)}K 字`;
    const detail = `共 ${entries.length} 格、${kb(entries.reduce((sum, x) => sum + x.chars, 0))}；最大的：`
        + entries.slice(0, 8).map(x => `${x.key} ${kb(x.chars)}`).join('、');
    console.warn(`[${source}] localStorage ${how}，${kept}。${detail}`);
    // 讀清單常常是畫面正在畫的時候，晚一拍再寫記錄
    setTimeout(() => emitSystemLog({
        type: 'system',
        source,
        message: `瀏覽器存放區${how}，${kept}；其他小設定可能存不住`,
        detail,
        quiet: true,
    }), 0);
    const at = Date.now();
    void probeLocalStorage()
        .then(test => DB.saveAssetRaw(STORAGE_TROUBLE_ASSET, { at, source, detail, test } satisfies StorageTrouble))
        .catch(e => console.warn('[小設定區] 測試結果沒存進資料庫', e));
}

export interface StorageTrouble {
    at: number;
    source: string;
    detail: string;
    /** 當場測試的結果 */
    test: string;
}

const PROBE_KEY = 'soren_storage_probe';
/** 當場試一次：寫一格、過幾秒讀回來，再刪掉、過幾秒看它有沒有回來。直接看得到是滿了還是被退回 */
export async function probeLocalStorage(waitMs = SETTLE_MS): Promise<string> {
    const wait = () => new Promise(r => setTimeout(r, waitMs));
    const value = String(Date.now());
    try { localStorage.setItem(PROBE_KEY, value); } catch { return '一寫就報錯（滿了）'; }
    await wait();
    if (localStorage.getItem(PROBE_KEY) !== value) return '寫進去，過幾秒又變回去';
    localStorage.removeItem(PROBE_KEY);
    await wait();
    return localStorage.getItem(PROBE_KEY) === null ? '這次寫和刪都正常' : '刪掉，過幾秒又回來';
}

/** 最近一次存不住（沒有過＝null），設置的「小設定區」顯示 */
export const readStorageTrouble = async (): Promise<StorageTrouble | null> =>
    await DB.getAssetRaw(STORAGE_TROUBLE_ASSET).catch(() => null) as StorageTrouble | null;

const parseMap = <T,>(raw: unknown): Record<string, T> => {
    try {
        const parsed = typeof raw === 'string' ? JSON.parse(raw) : null;
        return parsed && typeof parsed === 'object' ? parsed : {};
    } catch {
        return {};
    }
};

/** keys：這一組管哪幾格；source：錯誤記錄的來源；kept：存不住時那句話的後半（改存資料庫之後會怎樣） */
export function createSettledStorage(options: { keys: readonly string[]; backupAssetId: string; source: string; kept: string }): SettledStorage {
    const { keys, backupAssetId, source, kept } = options;
    /** localStorage 存不住的那幾份 */
    const overflow = new Map<string, string>();
    /** 剛寫進去、還不確定存住沒有的：寫了什麼、寫之前看過哪些內容（退回去就是回到其中一份） */
    const unsettled = new Map<string, { value: string | null; before: Set<string | null> }>();
    let settleTimer: ReturnType<typeof setTimeout> | null = null;
    let backupQueued = false;
    let backupChain: Promise<void> = Promise.resolve();

    /** 同一輪裡改好幾份只寫一次資料庫；排成一列，先寫的不會蓋掉後寫的。 */
    const queueBackup = () => {
        if (backupQueued) return;
        backupQueued = true;
        backupChain = backupChain.then(async () => {
            backupQueued = false;
            await DB.saveAssetRaw(backupAssetId, Object.fromEntries(keys.map(key => [key, read(key) ?? '{}'])));
        }).catch((e) => console.warn(`[${source}] 排程備份到資料庫失敗`, e));
    };

    const read = (key: string): string | null => {
        const keptValue = overflow.get(key);
        if (keptValue !== undefined) return keptValue;
        const now = localStorage.getItem(key);
        const mine = unsettled.get(key);
        if (!mine || now === mine.value || !mine.before.has(now)) return now;
        // 寫進去的被退回去了
        unsettled.delete(key);
        const value = mine.value ?? '{}';
        overflow.set(key, value);
        noteStorageTrouble(source, '收下之後又退回', kept);
        queueBackup();
        return value;
    };

    const settle = () => {
        settleTimer = null;
        for (const key of keys) read(key);
        unsettled.clear();
    };

    const write = (key: string, value: string | null) => {
        const before = unsettled.get(key)?.before ?? new Set<string | null>();
        try {
            before.add(localStorage.getItem(key));
            if (value === null) localStorage.removeItem(key);
            else localStorage.setItem(key, value);
            before.delete(value);
            unsettled.set(key, { value, before });
            overflow.delete(key);
            if (settleTimer) clearTimeout(settleTimer);
            settleTimer = setTimeout(settle, SETTLE_MS);
        } catch {
            unsettled.delete(key);
            overflow.set(key, value ?? '{}');
            noteStorageTrouble(source, '滿了', kept);
        }
        queueBackup();
    };

    const storage: SettledStorage = {
        read,
        write,
        queueBackup,
        isFailing() {
            for (const key of keys) read(key);
            return overflow.size > 0;
        },
        async loadBackup() {
            const saved = await DB.getAssetRaw(backupAssetId).catch(() => null);
            if (!saved || typeof saved !== 'object') return null;
            return {
                has: key => typeof saved[key] === 'string',
                map: <T,>(key: string) => parseMap<T>(saved[key]),
            };
        },
    };
    live.add(storage);
    return storage;
}
