/**
 * 刪一個記憶宮殿節點，連同它掛的東西一起清：事件盒、關聯、向量（本機＋遠端）、節點本身與日度檔案的關聯。
 * 跟記憶宮殿 App 刪單筆走的是同一套步驟（apps/MemoryPalaceApp.tsx）；這裡給「不用逐筆問」的批次用
 * （例如私聊「重新開始」勾了清這條線的記憶，見 utils/chatRestart.ts）。
 */
import type { RemoteVectorConfig } from './types';
import { MemoryLinkDB, MemoryVectorDB } from './db';
import { removeMemoryFromBox } from './eventBox';
import { deleteNodeAndLinkedArchive, type LinkedArchiveDeletionChoice } from './linkedArchiveDeletion';
import type { MemoryNode } from './types';

export async function deleteMemoryNodeFully(node: MemoryNode, opts: {
    /** 日度檔案裡連到它的那筆：一起刪（delete）或留成獨立記錄（keep） */
    archiveChoice: LinkedArchiveDeletionChoice;
    remoteVectorConfig?: RemoteVectorConfig;
}): Promise<void> {
    try { await removeMemoryFromBox(node.id); } catch { /* 不在盒子裡 */ }
    for (const link of await MemoryLinkDB.getByNodeId(node.id)) await MemoryLinkDB.delete(link.id);
    await MemoryVectorDB.delete(node.id);
    const remote = opts.remoteVectorConfig;
    if (remote?.enabled && remote.initialized) {
        void import('./supabaseVector').then(({ deleteVector }) => deleteVector(remote, node.id).catch(() => {}));
    }
    await deleteNodeAndLinkedArchive(node, opts.archiveChoice);
}
