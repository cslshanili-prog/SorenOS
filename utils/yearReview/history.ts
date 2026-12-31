/**
 * 年度報告的歷史：每份報告整份存一列（數字快照、點評、你在各頁寫的話），回看時不重算、不重叫模型。
 * 存在 year_reviews 表（v93），一份一列，改一份不用整串讀出來再寫回去；跟著整合備份走，存儲用量記在聊天名下。
 * 沒點評的報告寫了第一則評論才進歷史（畫面那頭決定）。
 */
import { openDB } from '../db';
import type { YearReviewAi } from './ai';
import type { YearReviewReplies } from './copy';
import type { YearReviewNumbers } from './numbers';

export const YEAR_REVIEW_STORE = 'year_reviews';

export interface YearReviewRecord {
    id: string;
    year: number;
    /** 沒有點評的報告是 null */
    charId: string | null;
    /** 生成時的角色名 */
    charName: string | null;
    createdAt: number;
    /** 當時的數字快照，選中的書也在裡面 */
    numbers: YearReviewNumbers;
    ai: YearReviewAi | null;
    /** 你在各頁寫的評論 */
    replies?: YearReviewReplies;
}

function run<T>(mode: IDBTransactionMode, act: (store: IDBObjectStore) => IDBRequest<T> | void): Promise<T | undefined> {
    return openDB().then(db => {
        if (!db.objectStoreNames.contains(YEAR_REVIEW_STORE)) return undefined;
        return new Promise<T | undefined>((resolve, reject) => {
            const tx = db.transaction(YEAR_REVIEW_STORE, mode);
            const req = act(tx.objectStore(YEAR_REVIEW_STORE));
            let result: T | undefined;
            if (req) req.onsuccess = () => { result = req.result; };
            tx.oncomplete = () => resolve(result);
            tx.onerror = () => reject(tx.error);
            tx.onabort = () => reject(tx.error);
        });
    });
}

const isRecord = (row: unknown): row is YearReviewRecord =>
    !!row && typeof row === 'object' && typeof (row as YearReviewRecord).id === 'string'
    && typeof (row as YearReviewRecord).createdAt === 'number' && !!(row as YearReviewRecord).numbers;

/** 讀全部紀錄，照生成時間從新到舊；壞掉的那列跳過不擋其他。 */
export async function readYearReviewHistory(): Promise<YearReviewRecord[]> {
    const rows = await run<unknown[]>('readonly', store => store.getAll());
    return (rows ?? []).filter(isRecord).sort((a, b) => b.createdAt - a.createdAt);
}

export async function getYearReviewRecord(id: string): Promise<YearReviewRecord | null> {
    const row = await run<unknown>('readonly', store => store.get(id));
    return isRecord(row) ? row : null;
}

/** 存一份新的，回傳存下的紀錄。 */
export async function addYearReviewRecord(input: Omit<YearReviewRecord, 'id' | 'createdAt'>, now = Date.now()): Promise<YearReviewRecord> {
    const record: YearReviewRecord = { id: `yr_${now}_${Math.random().toString(36).slice(2, 8)}`, createdAt: now, ...input };
    await run('readwrite', store => { store.put(record); });
    return record;
}

/** 換掉一份裡的評論；那份已經刪掉時丟錯。讀和寫在同一個交易裡，不會蓋掉同時進來的另一筆改動。 */
export async function saveYearReviewReplies(id: string, replies: YearReviewReplies): Promise<void> {
    let found = false;
    await run('readwrite', store => {
        const req = store.get(id);
        req.onsuccess = () => {
            if (!isRecord(req.result)) return;
            found = true;
            store.put({ ...req.result, replies });
        };
    });
    if (!found) throw new Error('這份年度報告已經不在歷史裡');
}

/** 照 id 刪一份；再確認一次由畫面負責。 */
export async function deleteYearReviewRecord(id: string): Promise<void> {
    await run('readwrite', store => { store.delete(id); });
}
