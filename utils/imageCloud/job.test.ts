import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DB, openDB } from '../db';
import { getBlobForRef, getLocalBlobForRef, putImageBlobDeduped, resolveRefToDataUrl, restoreBlobRef, clearContentMemo } from '../blobRef';
import { writeBlobsToZip, readBlobsIndex, restoreBlobsFromZip } from '../backupBlobs';
import { REF_SOURCE_STORES } from '../blobGc';
import { releaseMaintenanceLock, tryAcquireMaintenanceLock } from '../maintenanceLock';
import { runRecompress } from '../imageRecompress';
import * as backupRun from '../backupRunState';
import { DEFAULT_BUCKET, IMAGE_CLOUD_CONFIG_KEY, loadImageCloudConfig, saveImageCloudConfig, type ImageCloudConfig } from './config';
import { resetCloudIndexForTest } from './cloudIndex';
import { createFakeSupabase, type FakeSupabase } from './fakeSupabase';
import { readImageCloudOverview, runImageCloudBringBack, runImageCloudSync, stopImageCloudJob } from './job';
import { resetOriginalCacheForTest } from './original';

const KEY = 'sb_publishable_abc';
const config = (p: Partial<ImageCloudConfig> = {}): ImageCloudConfig => ({ provider: 'supabase', url: 'https://abc.supabase.co', key: KEY, bucket: DEFAULT_BUCKET, autoUpload: true, freeLocal: false, ...p });
/** 一張假 JPEG：檔頭是真的，後面每張不一樣 */
const jpeg = (seed: number, size = 200 * 1024) => {
    const bytes = new Uint8Array(size).fill(seed);
    bytes.set([0xff, 0xd8, 0xff, 0xe0]);
    return new Blob([bytes], { type: 'image/jpeg' });
};
const thumb = new Blob([new Uint8Array([0xff, 0xd8, 0xff, 1, 2, 3])], { type: 'image/jpeg' });
const deps = { thumbnail: async () => thumb, wait: async () => {} };
const bytesOf = async (b: Blob | null) => b && Array.from(new Uint8Array(await b.arrayBuffer()));

async function rows(store: string, ...items: object[]) {
    const db = await openDB();
    await new Promise<void>((resolve, reject) => {
        const tx = db.transaction(store, 'readwrite');
        if (items.length) items.forEach(i => tx.objectStore(store).put(i)); else tx.objectStore(store).clear();
        tx.oncomplete = () => resolve();
        tx.onerror = () => reject(tx.error);
    });
}

let cloud: FakeSupabase;
beforeEach(async () => {
    for (const s of ['blob_assets', ...REF_SOURCE_STORES]) await rows(s);
    resetCloudIndexForTest();
    resetOriginalCacheForTest();
    clearContentMemo();
    localStorage.clear();
    saveImageCloudConfig(config());
    cloud = createFakeSupabase({ bucket: DEFAULT_BUCKET, key: KEY });
    vi.stubGlobal('fetch', cloud.fetch);
});
afterEach(() => { releaseMaintenanceLock(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });

/** 聊天一張、相簿一張、頭像一張、聊天的圖拿去當桌布一張、文件一份 */
async function seed() {
    await DB.putBlobAsset('b_chat', jpeg(1));
    await DB.putBlobAsset('b_album', jpeg(2));
    await DB.putBlobAsset('b_avatar', jpeg(3));
    await DB.putBlobAsset('b_wall', jpeg(4));
    await DB.putBlobAsset('b_doc', new Blob(['hello'], { type: 'text/plain' }));
    await rows('messages', { id: 1, charId: 'c', type: 'image', content: 'blobref:b_chat' }, { id: 2, charId: 'c', type: 'image', content: 'blobref:b_wall' });
    await rows('gallery', { id: 'g1', url: 'blobref:b_album' });
    await rows('characters', { id: 'c', avatar: 'blobref:b_avatar' });
    await rows('assets', { id: 'wallpaper', data: 'blobref:b_wall' });
}

describe('搬上去', () => {
    it('圖片都傳、文件不傳；再按一次不重傳；本機一張都沒動', async () => {
        await seed();
        const s = await runImageCloudSync({}, deps);
        expect(s).toMatchObject({ outcome: 'done', uploaded: 4, failed: 0, freed: 0 });
        expect([...cloud.files.keys()].sort()).toEqual(['images/b_album.jpg', 'images/b_avatar.jpg', 'images/b_chat.jpg', 'images/b_wall.jpg']);
        expect((await runImageCloudSync({}, deps)).uploaded).toBe(0);
        expect((await DB.getBlobAsset('b_chat'))?.size).toBe(200 * 1024);
        expect(await readImageCloudOverview(config())).toMatchObject({ remote: 4, pending: 0, thumbs: 0 });
    });

    it('停下來再按，接著傳剩下的', async () => {
        for (let i = 0; i < 8; i++) await DB.putBlobAsset(`b_${i}`, jpeg(i));
        let n = 0;
        cloud.intercept = (method, path) => { if (method === 'POST' && !path.startsWith('list/') && ++n === 3) stopImageCloudJob(); return undefined; };
        const first = await runImageCloudSync({}, deps);
        expect(first.outcome).toBe('stopped');
        expect(first.uploaded).toBeLessThan(8);
        const second = await runImageCloudSync({}, deps);
        expect(first.uploaded + second.uploaded).toBe(8);
    });

    it('紀錄弄丟（換手機、還原舊備份）：照雲端的清單認回來，不重傳', async () => {
        await seed();
        await runImageCloudSync({}, deps);
        await rows('assets');
        resetCloudIndexForTest();
        expect((await runImageCloudSync({}, deps)).uploaded).toBe(0);
    });

    it('一時斷線會自己再試；額度用完就整批停，講得出原因', async () => {
        await seed();
        let n = 0;
        cloud.intercept = method => { if (method === 'POST' && ++n === 2) throw new TypeError('Failed to fetch'); return undefined; };
        expect(await runImageCloudSync({}, deps)).toMatchObject({ outcome: 'done', uploaded: 4, failed: 0 });
        cloud.files.clear();
        cloud.intercept = (method, path) => method === 'POST' && !path.startsWith('list/') ? new Response('exceed_storage_size_quota', { status: 402 }) : undefined;
        const s = await runImageCloudSync({}, deps);
        expect(s.outcome).toBe('error');
        expect(s.error).toContain('額度');
    });

    it('備份、還原進行中不開工', async () => {
        vi.spyOn(backupRun, 'isBackupRunning').mockReturnValue(true);
        await expect(runImageCloudSync({}, deps)).rejects.toThrow('備份');
    });

    it('壓縮舊圖片換過內容：下次傳新的，自己傳過的舊檔清掉', async () => {
        const png = new Uint8Array(300 * 1024);
        png.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
        await DB.putBlobAsset('b_p', new Blob([png], { type: 'image/png' }));
        await runImageCloudSync({}, deps);
        expect([...cloud.files.keys()]).toEqual(['images/b_p.png']);
        await runRecompress(async () => jpeg(9, 50 * 1024));
        expect((await runImageCloudSync({}, deps)).uploaded).toBe(1);
        expect([...cloud.files.keys()]).toEqual(['images/b_p.jpg']);
    });
});

describe('釋放本機空間', () => {
    beforeEach(async () => { await seed(); saveImageCloudConfig(config({ freeLocal: true })); });

    it('只動照片：頭像、桌布（包括拿聊天的圖當桌布）留原圖', async () => {
        const s = await runImageCloudSync({}, deps);
        expect(s).toMatchObject({ outcome: 'done', uploaded: 4, freed: 2 });
        expect((await DB.listThumbBlobAssets()).map(t => t.id).sort()).toEqual(['b_album', 'b_chat']);
        expect((await DB.getBlobAsset('b_wall'))?.size).toBe(200 * 1024);
    });

    it('平常讀到縮圖，要原圖時從雲端拿、一個位元組都不差；第二次不再下載', async () => {
        const original = await bytesOf(await DB.getBlobAsset('b_chat'));
        await runImageCloudSync({}, deps);
        expect((await getLocalBlobForRef('blobref:b_chat'))?.size).toBe(thumb.size);
        expect(await bytesOf(await getBlobForRef('blobref:b_chat'))).toEqual(original);
        const before = cloud.requests.length;
        expect((await resolveRefToDataUrl('blobref:b_chat')).length).toBeGreaterThan(200 * 1024);
        expect(cloud.requests.length).toBe(before);
    });

    it('連不上時用縮圖頂著、提醒一次，接下來一分鐘不再逐張撞', async () => {
        await runImageCloudSync({}, deps);
        cloud.intercept = () => { throw new TypeError('Failed to fetch'); };
        const before = cloud.requests.length;
        expect((await getBlobForRef('blobref:b_chat'))?.size).toBe(thumb.size);
        expect((await getBlobForRef('blobref:b_album'))?.size).toBe(thumb.size);
        expect(cloud.requests.length).toBe(before + 1);
    });

    it('讀回來的內容跟本機不一樣：不換成縮圖', async () => {
        cloud.intercept = (method, path) => method === 'GET' && path.includes('b_chat') ? new Response(new Uint8Array(200 * 1024), { status: 200 }) : undefined;
        const s = await runImageCloudSync({}, deps);
        expect(s).toMatchObject({ freed: 1, failed: 1 });
        expect((await DB.getBlobAssetRow('b_chat'))?.thumbOf).toBeUndefined();
        expect((await DB.getBlobAsset('b_chat'))?.size).toBe(200 * 1024);
    });

    it('別的維護在跑就先不釋放，本機沒動', async () => {
        tryAcquireMaintenanceLock('孤兒圖片清理');
        const s = await runImageCloudSync({}, deps);
        expect(s.error).toContain('孤兒圖片清理');
        expect(await DB.listThumbBlobAssets()).toEqual([]);
    });

    it('後來拿去當頭像的照片，下次會搬回原圖', async () => {
        await runImageCloudSync({}, deps);
        await rows('characters', { id: 'c', avatar: 'blobref:b_chat' });
        const s = await runImageCloudSync({}, deps);
        expect(s.restored).toBe(1);
        expect((await DB.getBlobAsset('b_chat'))?.size).toBe(200 * 1024);
    });

    it('縮圖省不了多少的只看一次，不會每次都重新解碼', async () => {
        const thumbnail = vi.fn(async () => null);
        await runImageCloudSync({}, { ...deps, thumbnail });
        expect(thumbnail).toHaveBeenCalledTimes(2);
        await runImageCloudSync({}, { ...deps, thumbnail });
        expect(thumbnail).toHaveBeenCalledTimes(2);
    });

    it('壓縮舊圖片、共用同一張圖都不會碰到縮圖', async () => {
        const original = (await DB.getBlobAsset('b_chat'))!;
        await runImageCloudSync({}, deps);
        expect(await DB.replaceBlobAsset('b_chat', jpeg(8))).toBe(false);
        // 同一張圖再傳一次：不能共用那張只剩縮圖的
        expect((await putImageBlobDeduped(original)).reused).toBe(false);
    });
});

describe('搬回來', () => {
    it('全部換回原圖、關掉釋放開關，雲端那份留著', async () => {
        await seed();
        const original = await bytesOf(await DB.getBlobAsset('b_album'));
        saveImageCloudConfig(config({ freeLocal: true }));
        await runImageCloudSync({}, deps);
        const s = await runImageCloudBringBack(deps);
        expect(s).toMatchObject({ outcome: 'done', restored: 2, lost: 0 });
        expect(await bytesOf(await DB.getBlobAsset('b_album'))).toEqual(original);
        expect(await DB.listThumbBlobAssets()).toEqual([]);
        expect(loadImageCloudConfig()?.freeLocal).toBe(false);
        expect(cloud.files.size).toBe(4);
    });

    it('本機整張不見、還有地方在用的補回來；已經沒人用的不會跑回來', async () => {
        await seed();
        await runImageCloudSync({}, deps);
        for (const id of ['b_chat', 'b_album']) await DB.deleteBlobAsset(id);
        await rows('gallery');
        expect((await runImageCloudBringBack(deps)).restored).toBe(1);
        expect((await DB.getBlobAsset('b_chat'))?.size).toBe(200 * 1024);
        expect(await DB.getBlobAsset('b_album')).toBeNull();
    });

    it('雲端被刪掉的那張：留著縮圖、講得出有幾張救不回來', async () => {
        await seed();
        saveImageCloudConfig(config({ freeLocal: true }));
        await runImageCloudSync({}, deps);
        cloud.files.delete('images/b_chat.jpg');
        expect(await runImageCloudBringBack(deps)).toMatchObject({ outcome: 'done', restored: 1, lost: 1 });
        expect((await DB.getBlobAsset('b_chat'))?.size).toBe(thumb.size);
    });
});

describe('備份檔', () => {
    it('帶縮圖和原圖的位置，還原到新手機後照樣拿得到原圖；本機有原圖的不會被縮圖蓋掉', async () => {
        await seed();
        const original = await bytesOf(await DB.getBlobAsset('b_chat'));
        saveImageCloudConfig(config({ freeLocal: true }));
        await runImageCloudSync({}, deps);
        const store = new Map<string, Uint8Array | string>();
        const zip = { file: (path: string, data?: any) => data === undefined
            ? (store.has(path) ? { async: async () => store.get(path) } : null) : void store.set(path, data) } as any;
        const thumbs = new Map((await DB.listThumbBlobAssets()).map(t => [`blobref:${t.id}`, t.thumbOf]));
        await writeBlobsToZip(zip, ['blobref:b_chat', 'blobref:b_album', 'blobref:b_avatar'], getLocalBlobForRef, { getThumbOf: t => thumbs.get(t) });

        await rows('blob_assets');
        await rows('assets');
        resetCloudIndexForTest();
        resetOriginalCacheForTest();
        await DB.putBlobAsset('b_album', jpeg(2));
        await restoreBlobsFromZip(zip, await readBlobsIndex(zip), restoreBlobRef);
        expect((await DB.getBlobAsset('b_album'))?.size).toBe(200 * 1024);
        expect((await DB.getBlobAsset('b_avatar'))?.size).toBe(200 * 1024);
        expect((await getLocalBlobForRef('blobref:b_chat'))?.size).toBe(thumb.size);
        expect(await bytesOf(await getBlobForRef('blobref:b_chat'))).toEqual(original);
    });
});

it('沒接雲端：讀圖一個請求都不打，只剩縮圖的照樣看得到', async () => {
    await seed();
    saveImageCloudConfig(config({ freeLocal: true }));
    await runImageCloudSync({}, deps);
    localStorage.removeItem(IMAGE_CLOUD_CONFIG_KEY);
    const before = cloud.requests.length;
    expect((await getBlobForRef('blobref:b_chat'))?.size).toBe(thumb.size);
    expect((await getBlobForRef('blobref:b_avatar'))?.size).toBe(200 * 1024);
    expect(cloud.requests.length).toBe(before);
});
