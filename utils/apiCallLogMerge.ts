/**
 * API 調用記錄的同一筆（同一個 id）先後兩次寫入怎麼合：safeFetchJson 看完內容記一次、
 * 全局 fetch 攔截器讀完 clone 再記一次，誰先到不一定。
 *
 * - 後到的只補「有值的」欄位，不把早到那筆已經有的資料洗成空的
 * - **寫了失敗原因（failure）的一律算失敗**：攔截器只看得到 HTTP 狀態，200 的空串流
 *   （中轉站只送心跳就結束）在它那邊像成功；safeFetchJson 看完內容才知道是失敗，不能被蓋掉
 *
 * 零依賴：db.ts 直接用。
 */
export function mergeApiCallLogEntry<T extends { id?: string; ok?: boolean; failure?: string }>(existing: T, entry: Partial<T>): T {
    const defined = Object.fromEntries(
        Object.entries(entry || {}).filter(([, value]) => value !== undefined),
    ) as Partial<T>;
    const merged = { ...existing, ...defined, id: existing.id } as T;
    const failure = entry?.failure || existing?.failure;
    if (failure) {
        merged.ok = false;
        merged.failure = failure;
    }
    return merged;
}
