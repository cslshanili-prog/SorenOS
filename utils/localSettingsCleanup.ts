/**
 * 開 App 時把小設定區（localStorage）裡不該待在那的東西清走（docs/local-settings-area.md）：
 *
 * - 音樂 API 快取：直接刪，最多一天就過期，下次用到會重抓。
 * - 歌詞快取：搬進快取庫（utils/cacheDb.ts）。
 * - 記憶召回記錄：以前舊的也全留，修成只留用得到的那幾條。
 * - 七夕活動：玩完的角色，重看用的那份在角色資料裡，這邊的刪掉；沒玩完、或又重玩到一半的留著。
 * - 上游社交功能的用戶編號：沒有地方在用。（spark_char_handles 留著，私聊歷史裡舊的分享卡片靠它認出角色自己的馬甲）
 * - 資料庫生圖暫存清單裡的整張 base64：以前存圖失敗時塞進來的，補存成圖片、清單只留短引用；還是存不進去就先不動，圖不能弄丟。
 *
 * 搬過的裝置每次開 App 只掃一次鍵名，不做別的。
 */
import { LYRIC_CACHE_MAX, cachePut } from './cacheDb';
import { migrateDataUrlToRef } from './blobRef';
import { DB } from './db';
import { isUnstoredDraft, loadLibraryGenDrafts, rewriteStoredDraftRefs } from './libraryGenDrafts';
import { shrinkStoredReceipts } from './memoryPalace/recallReceipts';
import { QIXI_DEMO_RECORD_KEY } from './qixiLaunchPopup';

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

const QIXI_KEY = /^sullyos_qixi_(dual_layer|memory_bundle)_v\d+_(.+)$/;
const readJson = (key: string): any => { try { return JSON.parse(localStorage.getItem(key) || 'null'); } catch { return null; } };

async function dropFinishedQixi(): Promise<void> {
    const byChar = new Map<string, { key: string; kind: string }[]>();
    for (let i = 0; i < localStorage.length; i++) {
        const key = localStorage.key(i) || '';
        const m = QIXI_KEY.exec(key);
        if (m) byChar.set(m[2], [...(byChar.get(m[2]) || []), { key, kind: m[1] }]);
    }
    if (byChar.size === 0) return;
    for (const char of await DB.getAllCharacters()) {
        const mine = byChar.get(char.id);
        const snapshot = char.specialMomentRecords?.[QIXI_DEMO_RECORD_KEY]?.customData?.replaySnapshot;
        if (!mine || snapshot?.version !== 8 || !snapshot.game || !snapshot.bundle) continue;
        // 又重玩到一半（進度不在結尾，或素材是新生成的、跟重看那份不同）就先留著；更早版本的格子沒有地方在讀，不看
        const busy = mine.some(({ key, kind }) => {
            const value = readJson(key);
            return kind === 'dual_layer'
                ? value?.version === 8 && value.stage !== 'ending'
                : value?.version === 19 && value.contextSignature !== snapshot.bundle.contextSignature;
        });
        if (!busy) for (const { key } of mine) localStorage.removeItem(key);
    }
}

export async function cleanupLocalSettings(): Promise<void> {
    try {
        localStorage.removeItem(OLD_MUSIC_KEY);
        localStorage.removeItem('spark_user_id');
        shrinkStoredReceipts();
        await moveLyrics();
        await storeStrandedDraftImages();
        await dropFinishedQixi();
    } catch (e) {
        console.warn('[localSettingsCleanup] 沒清完，下次開 App 再清', e);
    }
}
