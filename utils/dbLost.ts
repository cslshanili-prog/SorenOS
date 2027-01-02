/**
 * 資料庫斷線：手機把「存資料的那個程序」關掉了。
 *
 * iPhone（WebKit）把資料庫和小設定區交給另一個程序存。記憶體不夠時系統會把它關掉，之後：
 * - 同一頁怎麼重開資料庫都是同一個錯（Connection to Indexed Database server lost. Refresh the page…），
 *   只有重新載入才會好。沒發現的話，接下來聊的、改的全都存不到，畫面上卻看不出來。
 * - 關掉前半秒內寫進小設定區的也會不見，變回舊的。
 * 2027-01-02 在同一套核心的瀏覽器重現過，見 docs/local-settings-area.md「資料庫斷線」。
 *
 * 零依賴（utils/db.ts 在用）。畫面是 components/os/DbLostNotice.tsx。
 */
export const DB_LOST_EVENT = 'soren-db-lost';

let lost = false;
export const isDbLost = (): boolean => lost;

/** 是不是「同一頁再也連不上」那一種。別的開庫失敗（版本、被擋住、空間不足）不算 */
export const isServerLostError = (err: unknown): boolean =>
    /Connection to Indexed Database server lost/i.test(String((err as { message?: unknown } | null)?.message ?? ''));

/** 第一次連不上之後等多久再試一次 */
const CONFIRM_MS = 1_000;
let confirming = false;

/**
 * openDB 開不起來時叫。連兩次都是斷線才通知畫面（一次開著只通知一次）：
 * 新版 iPhone 系統會自己連回來，程序被關掉的當下剛好在開的那一次會失敗，下一次就好了，不能為它打斷用戶。
 */
export function noteDbOpenError(err: unknown, reopen: () => Promise<unknown>): void {
    if (lost || confirming || !isServerLostError(err)) return;
    confirming = true;
    setTimeout(() => {
        reopen().catch((again: unknown) => {
            if (!isServerLostError(again)) return;
            lost = true;
            if (typeof window !== 'undefined') window.dispatchEvent(new Event(DB_LOST_EVENT));
        }).finally(() => { confirming = false; });
    }, CONFIRM_MS);
}
