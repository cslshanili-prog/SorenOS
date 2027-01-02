// 哪些圖片是「照片」（可以只留縮圖），哪些要一直留原圖。
//
// 照片：聊天（私聊、群聊、見面都在 messages）、相簿、朋友圈、舊動態，還有角色「軌跡」裡的穿搭與動態。
// 其他地方引用到的一律留原圖：頭像、桌布、圖示、立繪、表情、小屋……天天在畫面上，離線也要看得到。
// 同一張圖兩邊都有人用（聊天的照片拿去當桌布）算「留原圖」。
// 引用面跟孤兒清理同一份清單（blobGc 的 REF_SOURCE_STORES），讀不出來就往上拋，不能當成沒人用。

import { extractRefs, DEFAULT_PREFIX } from '@rei-standard/blob-store';
import { DB } from '../db';
import { REF_SOURCE_STORES } from '../blobGc';

const PHOTO_STORES = new Set<string>(['messages', 'gallery', 'moment_posts', 'social_posts']);
const PAGE_SIZE = 200;

export interface ImageRefSets {
    /** 可以只留縮圖的 */
    photos: Set<string>;
    /** 要留原圖的 */
    keep: Set<string>;
}

const idsIn = (value: unknown, into: Set<string>) => {
    const text = typeof value === 'string' ? value : JSON.stringify(value);
    if (typeof text !== 'string') return;
    for (const ref of extractRefs(text)) into.add(ref.slice(DEFAULT_PREFIX.length));
};

/** 一行資料裡的圖片分到兩邊。 */
export function sortRowRefs(storeName: string, row: unknown, sets: ImageRefSets): void {
    if (!row || typeof row !== 'object') return;
    if (storeName === 'messages') {
        // 表情是圖案；通話快照的欄位換圖時會直接刪檔，都不動
        const m = row as { type?: unknown; metadata?: { cameraSnapshotRef?: unknown } };
        if (m.type === 'emoji') { idsIn(row, sets.keep); return; }
        if (m.metadata?.cameraSnapshotRef) idsIn(m.metadata.cameraSnapshotRef, sets.keep);
        idsIn(row, sets.photos);
        return;
    }
    if (PHOTO_STORES.has(storeName)) { idsIn(row, sets.photos); return; }
    if (storeName === 'characters') {
        const c = row as { phoneState?: Record<string, unknown> };
        const phone = c.phoneState;
        if (phone && typeof phone === 'object') {
            const { trajectoryOotd, trajectoryMoments, ...restPhone } = phone;
            idsIn([trajectoryOotd, trajectoryMoments], sets.photos);
            idsIn({ ...c, phoneState: restPhone }, sets.keep);
            return;
        }
    }
    idsIn(row, sets.keep);
}

/** 掃一遍全庫。回傳的 photos 已經扣掉 keep。 */
export async function collectImageRefs(): Promise<ImageRefSets> {
    const sets: ImageRefSets = { photos: new Set(), keep: new Set() };
    for (const storeName of REF_SOURCE_STORES) {
        let afterKey: IDBValidKey | null = null;
        for (;;) {
            const { rows, lastKey } = await DB.getStoreRowsPage(storeName, afterKey, PAGE_SIZE);
            for (const row of rows) sortRowRefs(storeName, row, sets);
            if (lastKey === null || rows.length < PAGE_SIZE) break;
            afterKey = lastKey;
        }
    }
    if (typeof localStorage !== 'undefined') {
        for (let i = 0; i < localStorage.length; i++) {
            const key = localStorage.key(i);
            if (key !== null) idsIn(localStorage.getItem(key) ?? '', sets.keep);
        }
    }
    for (const id of sets.keep) sets.photos.delete(id);
    return sets;
}
