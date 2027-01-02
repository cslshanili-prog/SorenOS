/**
 * 「這件事做過了」的記號：記憶體一份（這次開著一定算數）、資料庫一份（重開 App 也認得），不靠小設定區（localStorage）。
 *
 * 背景工作都是先記「做過了」、再去打 API。記號只放 localStorage 的話，手機存不住時（滿了拋錯、iPhone 收下又退回，
 * 見 docs/local-settings-area.md）等於沒記，下一輪又做一次：2027-01-02「聊完想一想」每 30 秒打一次 API、連打三十幾次，
 * 「即時對話沒能完成」每分鐘洗一條。
 *
 * 會重複花錢、或重複跟用戶說話的，做之前（收尾時）`markDone(id)`，讀清單時用 `isDone(id)` 濾掉。
 * id 要帶那一次特有的東西（時刻、uuid）：記號只增不減，同一件事的下一輪得是另一個 id。
 */
import { DB } from './db';

/** 資料庫那份（assets 表）。只管這台設備，不隨備份搬（utils/settledStorage.ts 的 isScheduleBackupAssetId） */
export const DONE_MARKS_ASSET = 'done_marks_v1';
/** 各張清單自己最多留三天，記號留久一點 */
const KEEP_MS = 7 * 24 * 3600_000;
const KEEP_MAX = 1500;

const marks = new Map<string, number>();
let loading: Promise<void> | null = null;
let saveQueued = false;
let saveChain: Promise<void> = Promise.resolve();

export const isDone = (id: string): boolean => marks.has(id);

/** 資料庫那份讀進來了（讀不到也算，之後只靠記憶體）。重開 App 後第一次看清單之前等它 */
export function doneMarksReady(): Promise<void> {
    return loading ||= (async () => {
        try {
            const saved: unknown = await DB.getAssetRaw(DONE_MARKS_ASSET);
            if (!Array.isArray(saved)) return;
            const now = Date.now();
            for (const [id, at] of saved as Array<[string, number]>) {
                if (typeof id === 'string' && now - at < KEEP_MS && !marks.has(id)) marks.set(id, at);
            }
        } catch (e) {
            console.warn('[做過的記號] 資料庫那份讀不到，這次只記在記憶體', e);
        }
    })();
}

/** 同一輪裡記好幾個只寫一次資料庫；先等舊的讀進來，才不會蓋掉 */
function queueSave(): void {
    if (saveQueued) return;
    saveQueued = true;
    saveChain = saveChain.then(doneMarksReady).then(async () => {
        saveQueued = false;
        await DB.saveAssetRaw(DONE_MARKS_ASSET, [...marks].sort((a, b) => a[1] - b[1]).slice(-KEEP_MAX));
    }).catch(e => console.warn('[做過的記號] 沒存進資料庫', e));
}

export function markDone(id: string): void {
    if (marks.has(id)) return;
    marks.set(id, Date.now());
    queueSave();
}

/** 只給測試：清掉記憶體那份 */
export const __resetDoneMarks = (): void => { marks.clear(); loading = null; };
