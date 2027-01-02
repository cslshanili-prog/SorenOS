/** 小設定區（localStorage）不放快取和圖：音樂／歌詞快取搬家、生圖存失敗不塞進去、用量統計 */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { LibraryGenDraft } from './libraryGenDrafts';

const draft = (id: string, ref: string) => ({ id, ref, kind: 'scenery', userPrompt: 'u', scenePrompt: 's', subjects: [], locked: 0, wanted: 0, peopleCount: 0, createdAt: 1 }) as LibraryGenDraft;
const PNG = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';

beforeEach(async () => {
    vi.restoreAllMocks();
    vi.resetModules();
    localStorage.clear();
    await (await import('./cacheDb')).clearAllCaches();
});

describe('快取庫', () => {
    it('過期的讀不到；超過上限丟最舊的', async () => {
        const { cacheGet, cachePut } = await import('./cacheDb');
        await cachePut('music_api', [{ key: 'old', data: 1, expires: Date.now() - 1 }], 10);
        expect(await cacheGet('music_api', 'old')).toBeNull();
        for (const key of ['a', 'b', 'c']) {
            await cachePut('lyrics', [{ key, data: key }], 2);
            await new Promise(r => setTimeout(r, 3));
        }
        expect(await cacheGet('lyrics', 'a')).toBeNull();
        expect((await cacheGet('lyrics', 'b'))?.data).toBe('b');
        expect((await cacheGet('lyrics', 'c'))?.data).toBe('c');
    });
});

describe('音樂快取', () => {
    it('重開 App 不用重抓，也沒有寫進 localStorage', async () => {
        const call = vi.fn(async () => ({ songs: ['x'.repeat(1000)] }));
        const first = await import('./musicCache');
        await Promise.all([first.cachedCall('/playlist/detail', { id: 1 }, 'ck', call), first.cachedCall('/playlist/detail', { id: 1 }, 'ck', call)]);
        expect(call).toHaveBeenCalledTimes(1);
        const { cacheGet } = await import('./cacheDb');
        await vi.waitFor(async () => expect(await cacheGet('music_api', 'ck|/playlist/detail|{"id":1}')).toBeTruthy());
        vi.resetModules();
        const second = await import('./musicCache');
        expect(await second.cachedCall('/playlist/detail', { id: 1 }, 'ck', call)).toEqual({ songs: ['x'.repeat(1000)] });
        expect(call).toHaveBeenCalledTimes(1);
        expect(localStorage.length).toBe(0);
    });

    it('清掉之後會重抓：只清那個帳號那條路徑，重開也不會讀到舊的', async () => {
        let n = 0;
        const call = async () => ++n;
        const m = await import('./musicCache');
        await m.cachedCall('/likelist', {}, 'aaaaaaaa', call);
        await m.cachedCall('/likelist', {}, 'bbbbbbbb', call);
        m.invalidate('/likelist', 'aaaaaaaa');
        vi.resetModules();
        const again = await import('./musicCache');
        expect(await again.cachedCall('/likelist', {}, 'bbbbbbbb', call)).toBe(2);
        expect(await again.cachedCall('/likelist', {}, 'aaaaaaaa', call)).toBe(3);
        again.clearAll();
        expect(await again.cachedCall('/likelist', {}, 'bbbbbbbb', call)).toBe(4);
    });

    it('失敗不留下：下一次照樣重抓', async () => {
        const m = await import('./musicCache');
        await expect(m.cachedCall('/toplist', {}, '', async () => { throw new Error('斷線'); })).rejects.toThrow('斷線');
        expect(await m.cachedCall('/toplist', {}, '', async () => 'ok')).toBe('ok');
    });
});

describe('開 App 清小設定區', () => {
    it('音樂快取刪掉、歌詞搬進快取庫、塞在清單裡的圖補存成短引用，其他設定不動', async () => {
        localStorage.setItem('sully_music_api_cache_v1', 'x'.repeat(5000));
        localStorage.setItem('sully_char_lyric_v1_7', JSON.stringify({ text: ['一', '二'], at: 1 }));
        localStorage.setItem('sully_char_lyric_v1_8', JSON.stringify({ text: null, at: 1 }));
        localStorage.setItem('sully_char_lyric_meta_v1', '[7,8]');
        localStorage.setItem('os_api_config', '{"k":1}');
        localStorage.setItem('soren-library-gen-drafts-v1', JSON.stringify([draft('bad', PNG), draft('ok', 'blobref:b_1')]));
        const { cleanupLocalSettings } = await import('./localSettingsCleanup');
        await cleanupLocalSettings();
        const keys = Array.from({ length: localStorage.length }, (_, i) => localStorage.key(i)).sort();
        expect(keys).toEqual(['os_api_config', 'soren-library-gen-drafts-v1']);
        const { cacheGet } = await import('./cacheDb');
        expect((await cacheGet('lyrics', '7'))?.data).toEqual(['一', '二']);
        expect(await cacheGet('lyrics', '8')).toEqual({ data: null });
        const list = JSON.parse(localStorage.getItem('soren-library-gen-drafts-v1')!);
        expect(list.map((d: LibraryGenDraft) => d.id)).toEqual(['bad', 'ok']);
        expect(list[0].ref).toMatch(/^blobref:/);
        expect(list[1].ref).toBe('blobref:b_1');
    });

    it('七夕：玩完的角色刪掉，沒玩完的、又重玩到一半的留著；沒人用的用戶編號刪掉，馬甲名留著', async () => {
        const { DB } = await import('./db');
        const { QIXI_DEMO_RECORD_KEY } = await import('./qixiLaunchPopup');
        const game = (stage: string) => JSON.stringify({ version: 8, stage });
        const bundle = (contextSignature: string) => JSON.stringify({ version: 19, contextSignature });
        const record = { content: 'c', timestamp: 1, customData: { version: 8, completed: true, replaySnapshot: { version: 8, game: { stage: 'ending' }, bundle: { contextSignature: 's1' } } } };
        const chars: [string, string, string, boolean][] = [
            ['q_done', 'ending', 's1', true], ['q_half', 'scene', 's1', false], ['q_again', 'scene', 's1', true], ['q_regen', 'ending', 's2', true],
        ];
        for (const [id, stage, sig, finished] of chars) {
            await DB.saveCharacter({ id, name: id, ...(finished ? { specialMomentRecords: { [QIXI_DEMO_RECORD_KEY]: record } } : {}) } as never);
            localStorage.setItem(`sullyos_qixi_dual_layer_v8_${id}`, game(stage));
            localStorage.setItem(`sullyos_qixi_memory_bundle_v19_${id}`, bundle(sig));
        }
        localStorage.setItem('sullyos_qixi_memory_bundle_v18_q_done', JSON.stringify({ version: 18, contextSignature: 'old' }));
        localStorage.setItem('sullyos_qixi_bgm_muted', '1');
        localStorage.setItem('spark_user_id', 'u');
        localStorage.setItem('spark_char_handles', '{"q_done":[{"handle":"h"}]}');
        const { cleanupLocalSettings } = await import('./localSettingsCleanup');
        await cleanupLocalSettings();
        const keys = Array.from({ length: localStorage.length }, (_, i) => localStorage.key(i)).sort();
        expect(keys).toEqual([
            'spark_char_handles', 'sullyos_qixi_bgm_muted',
            ...['q_again', 'q_half', 'q_regen'].map(id => `sullyos_qixi_dual_layer_v8_${id}`),
            ...['q_again', 'q_half', 'q_regen'].map(id => `sullyos_qixi_memory_bundle_v19_${id}`),
        ].sort());
        for (const [id] of chars) await DB.deleteCharacter(id);
    });

    it('圖還是存不進去：原樣留著，不弄丟', async () => {
        vi.doMock('./blobRef', () => ({ migrateDataUrlToRef: async (v: string) => v }));
        const before = JSON.stringify([draft('bad', PNG)]);
        localStorage.setItem('soren-library-gen-drafts-v1', before);
        const { cleanupLocalSettings } = await import('./localSettingsCleanup');
        await cleanupLocalSettings();
        expect(localStorage.getItem('soren-library-gen-drafts-v1')).toBe(before);
        vi.doUnmock('./blobRef');
    });
});

describe('生圖暫存清單', () => {
    it('沒存成圖片的那張不寫進 localStorage，其他照存', async () => {
        const { saveLibraryGenDrafts, loadLibraryGenDrafts } = await import('./libraryGenDrafts');
        saveLibraryGenDrafts([draft('bad', PNG), draft('ok', 'blobref:b_1')]);
        expect(loadLibraryGenDrafts().map(d => d.id)).toEqual(['ok']);
    });
});

describe('小設定區用量', () => {
    it('一個字算 2 位元組，同一類併成一項、由大到小，認不得的用鍵名', async () => {
        localStorage.setItem('os_mp_recall_receipts_a', 'x'.repeat(300));
        localStorage.setItem('os_mp_recall_receipts_b', 'x'.repeat(300));
        localStorage.setItem('soren-system-logs-v1', 'x'.repeat(500));
        localStorage.setItem('whatever', 'x');
        const { readLocalStorageUsage, localStorageLimitBytes } = await import('./localStorageStats');
        const usage = readLocalStorageUsage();
        expect(usage.items.map(i => [i.label, i.count])).toEqual([['記憶召回記錄', 2], ['錯誤記錄', 1], ['whatever', 1]]);
        expect(usage.items[2].bytes).toBe(18);
        expect(usage.bytes).toBe(usage.items.reduce((n, i) => n + i.bytes, 0));
        expect(localStorageLimitBytes('Mozilla/5.0 (iPhone) CriOS/120 Safari')).toBe(5 * 1024 * 1024);
        expect(localStorageLimitBytes('Mozilla/5.0 (Linux; Android 14) Chrome/120.0 Mobile Safari')).toBe(10 * 1024 * 1024);
    });
});
