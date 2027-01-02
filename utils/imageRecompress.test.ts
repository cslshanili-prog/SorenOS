import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { DB, openDB } from './db';
import { RECOMPRESS_EXCLUDED_STORES, RECOMPRESS_MIN_BYTES, runRecompress, stopRecompress } from './imageRecompress';
import { releaseMaintenanceLock, tryAcquireMaintenanceLock } from './maintenanceLock';
import * as backupRun from './backupRunState';

const big = (type = 'image/png', extra = 0) => new Blob([new Uint8Array(RECOMPRESS_MIN_BYTES + extra)], { type });
const small = () => new Blob([new Uint8Array(10)], { type: 'image/jpeg' });

async function put(store: string, row: any) {
    const db = await openDB();
    await new Promise<void>((resolve, reject) => {
        const tx = db.transaction(store, 'readwrite');
        tx.objectStore(store).put(row);
        tx.oncomplete = () => resolve();
        tx.onerror = () => reject(tx.error);
    });
}
async function clear(store: string) {
    const db = await openDB();
    await new Promise<void>(resolve => { const tx = db.transaction(store, 'readwrite'); tx.objectStore(store).clear(); tx.oncomplete = () => resolve(); });
}

beforeEach(async () => { for (const s of ['blob_assets', ...RECOMPRESS_EXCLUDED_STORES]) await clear(s); });
afterEach(() => { releaseMaintenanceLock(); vi.restoreAllMocks(); });

describe('壓縮舊圖片', () => {
    it('大張 PNG 換成小的、編號不變；小圖、非 PNG、別族的資料不碰', async () => {
        await DB.putBlobAsset('b_photo', big());
        await DB.putBlobAsset('b_icon', new Blob(['x'], { type: 'image/png' }));
        await DB.putBlobAsset('b_jpg', big('image/jpeg'));
        await DB.putBlobAsset('video-avatar-1', big());
        const compress = vi.fn(async () => small());
        const s = await runRecompress(compress);
        expect(compress).toHaveBeenCalledTimes(1);
        expect(s).toMatchObject({ outcome: 'done', compressed: 1, total: 3, done: 3, savedBytes: RECOMPRESS_MIN_BYTES - 10 });
        expect((await DB.getBlobAsset('b_photo'))?.size).toBe(10);
        expect((await DB.getBlobAsset('video-avatar-1'))?.size).toBe(RECOMPRESS_MIN_BYTES);
    });

    it('捏人部件、表情包、氣泡、像素小屋引用的圖不壓', async () => {
        await DB.putBlobAsset('b_part', big());
        await DB.putBlobAsset('b_emoji', big());
        await put('cc_custom_parts', { id: 'p1', src: 'blobref:b_part' });
        await put('emojis', { id: 'e1', name: 'e1', url: 'blobref:b_emoji' });
        const compress = vi.fn(async () => small());
        expect((await runRecompress(compress)).compressed).toBe(0);
        expect(compress).not.toHaveBeenCalled();
    });

    it('壓不了的留原圖；壓到一半被刪掉的不會又寫回來', async () => {
        await DB.putBlobAsset('b_a', big('image/png', 1));
        await DB.putBlobAsset('b_b', big('image/png', 2));
        const s = await runRecompress(async blob => {
            if (blob.size === RECOMPRESS_MIN_BYTES + 1) return null;
            await DB.deleteBlobAsset('b_b');
            return small();
        });
        expect(s.compressed).toBe(0);
        expect((await DB.getBlobAsset('b_a'))?.size).toBe(RECOMPRESS_MIN_BYTES + 1);
        expect(await DB.getBlobAsset('b_b')).toBeNull();
    });

    it('按停就停在這張，再按一次接著壓剩下的', async () => {
        for (const id of ['b_1', 'b_2', 'b_3']) await DB.putBlobAsset(id, big());
        const first = await runRecompress(async () => { stopRecompress(); return small(); });
        expect(first).toMatchObject({ outcome: 'stopped', compressed: 1 });
        expect(await runRecompress(async () => small())).toMatchObject({ outcome: 'done', compressed: 2 });
    });

    it('備份中、別的維護在跑時不開工，鎖用完會還', async () => {
        const running = vi.spyOn(backupRun, 'isBackupRunning').mockReturnValue(true);
        await expect(runRecompress(async () => null)).rejects.toThrow('備份');
        running.mockReturnValue(false);
        tryAcquireMaintenanceLock('孤兒圖片清理');
        await expect(runRecompress(async () => null)).rejects.toThrow('孤兒圖片清理');
        releaseMaintenanceLock();
        await runRecompress(async () => null);
        expect(tryAcquireMaintenanceLock('測試')).toBe(true);
    });
});
