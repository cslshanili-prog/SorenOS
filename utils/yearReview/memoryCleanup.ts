/**
 * 把年度報告以前寫進角色記憶的那一條清掉（plans/year-review.md「報告不寫進角色的記憶」；Liora 2027-01-02 選「更新後自動清掉那一條」）。
 * 開機時跑（OSContext），不記「清過了」：照固定編號找，沒有就什麼都不做，還原舊備份帶回來的也會再清。
 * 只碰 App 自己寫的：
 * - 記憶宮殿的那條，連同向量（本機＋雲端）、關聯、事件盒的位子
 * - 沒開宮殿時寫進每日記憶的那條
 * - 沒存成、還排在待存記憶的那筆
 * 整理記憶時合併過或重整過的（已經封存、不會被想起）不動，撤回整理要用；撤回了下次開機再清。
 */
import type { CharacterProfile } from '../../types';
import { openDB } from '../db';
import type { MemoryNode } from '../memoryPalace/types';
import { YEAR_REVIEW_MEMORY_PREFIX, isYearReviewLeftover } from './memoryNote';

/** 角色卡上要改的：每日記憶拿掉那條；上次召回留在卡上的那段帶著它就清空（下次聊天會重新召回）。沒有要改的回 null */
export function yearReviewCharPatch(char: Pick<CharacterProfile, 'memories' | 'memoryPalaceInjection'>): Partial<CharacterProfile> | null {
    const patch: Partial<CharacterProfile> = {};
    if (char.memories?.some(m => isYearReviewLeftover(m.id, m.summary))) {
        patch.memories = char.memories.filter(m => !isYearReviewLeftover(m.id, m.summary));
    }
    if (/打開了 Soren 的 \d{4} 年度報告，請我寫點評/.test(char.memoryPalaceInjection ?? '')) patch.memoryPalaceInjection = undefined;
    return Object.keys(patch).length ? patch : null;
}

async function leftoverNodes(): Promise<MemoryNode[]> {
    const db = await openDB();
    const rows = await new Promise<MemoryNode[]>((resolve, reject) => {
        const range = IDBKeyRange.bound(YEAR_REVIEW_MEMORY_PREFIX, `${YEAR_REVIEW_MEMORY_PREFIX}\uffff`);
        const req = db.transaction('memory_nodes', 'readonly').objectStore('memory_nodes').getAll(range);
        req.onsuccess = () => resolve(req.result || []);
        req.onerror = () => reject(req.error);
    });
    return rows.filter(n => isYearReviewLeftover(n.id, n.content) && !n.mergedInto && !n.redoneIn);
}

export async function clearYearReviewMemories(ctx: {
    characters: CharacterProfile[];
    updateCharacter: (id: string, update: (char: CharacterProfile) => Partial<CharacterProfile>) => unknown;
}): Promise<{ palace: number; daily: number; pending: number }> {
    const done = { palace: 0, daily: 0, pending: 0 };

    // 待存的先拿掉，不然背景可能又把它存進去
    const { PendingWriteDB } = await import('../memoryPalace/pendingWrites');
    for (const entry of await PendingWriteDB.all()) {
        if (entry.origin !== 'year-review') continue;
        await PendingWriteDB.delete(entry.id);
        done.pending++;
    }

    const nodes = await leftoverNodes();
    if (nodes.length) {
        const [{ deleteMemoryNodeFully }, { getRemoteVectorConfig }] = await Promise.all([
            import('../memoryPalace/nodeDeletion'), import('../memoryPalace/pipeline'),
        ]);
        for (const node of nodes) {
            try {
                await deleteMemoryNodeFully(node, { archiveChoice: 'delete', remoteVectorConfig: getRemoteVectorConfig() });
                done.palace++;
            } catch (error) {
                console.warn('[YearReview] 以前寫進記憶的年度報告沒清成，下次開機再試', node.id, error);
            }
        }
    }

    for (const char of ctx.characters) {
        if (!yearReviewCharPatch(char)) continue;
        ctx.updateCharacter(char.id, current => yearReviewCharPatch(current) ?? {});
        done.daily++;
    }
    if (done.palace || done.daily || done.pending) console.log('[YearReview] 清掉以前寫進角色記憶的年度報告', done);
    return done;
}
