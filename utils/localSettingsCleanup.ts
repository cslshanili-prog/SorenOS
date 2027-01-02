/**
 * 開 App 時把小設定區（localStorage）裡不該待在那的東西清走（docs/local-settings-area.md）：
 *
 * - 音樂 API 快取：直接刪，最多一天就過期，下次用到會重抓。
 * - 歌詞快取：搬進快取庫（utils/cacheDb.ts）。
 * - 資料庫生圖暫存清單裡的整張 base64：以前存圖失敗時塞進來的，補存成圖片、清單只留短引用；還是存不進去就先不動，圖不能弄丟。
 *
 * 搬過的裝置每次開 App 只掃一次鍵名，不做別的。
 */
import { LYRIC_CACHE_MAX, cachePut } from './cacheDb';
import { migrateDataUrlToRef } from './blobRef';
import { isUnstoredDraft, loadLibraryGenDrafts, rewriteStoredDraftRefs } from './libraryGenDrafts';

const OLD_MUSIC_KEY = 'sully_music_api_cache_v1';
const OLD_LYRIC_PREFIX = 'sully_char_lyric_v1_';
const OLD_LYRIC_META = 'sully_char_lyric_meta_v1';

async function moveLyrics(): Promise<void> {
    const keys = Array.from({ length: localStorage.length }, (_, i) => localStorage.key(i))
        .filter((k): k is string => !!k && k.startsWith(OLD_LYRIC_PREFIX));
    if (keys.length > 0) {
        const entries = keys.flatMap(key => {
            try {
                const { text } = JSON.parse(localStorage.getItem(key) || '{}');
                return Array.isArray(text) || text === null ? [{ key: key.slice(OLD_LYRIC_PREFIX.length), data: text }] : [];
            } catch { return []; }
        });
        // 搬不成也照樣清掉：歌詞隨時能重抓，這裡要的是把空間讓出來
        await cachePut('lyrics', entries, LYRIC_CACHE_MAX);
        for (const key of keys) localStorage.removeItem(key);
    }
    localStorage.removeItem(OLD_LYRIC_META);
}

async function storeStrandedDraftImages(): Promise<void> {
    const moved = new Map<string, string>();
    for (const draft of loadLibraryGenDrafts()) {
        if (!isUnstoredDraft(draft)) continue;
        const ref = await migrateDataUrlToRef(draft.ref);
        if (!ref.startsWith('data:')) moved.set(draft.id, ref);
    }
    if (moved.size > 0) rewriteStoredDraftRefs(moved);
}

export async function cleanupLocalSettings(): Promise<void> {
    try {
        localStorage.removeItem(OLD_MUSIC_KEY);
        await moveLyrics();
        await storeStrandedDraftImages();
    } catch (e) {
        console.warn('[localSettingsCleanup] 沒清完，下次開 App 再清', e);
    }
}
