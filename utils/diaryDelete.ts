import type { DiaryEntry } from '../types';
import { DB } from './db';

/** 刪一本日記：聊天裡同步過去的那張日記卡也一起刪。日記 App 的列表和羈絆「心意」的列表共用 */
export async function deleteDiaryEntry(entry: Pick<DiaryEntry, 'id' | 'chatCardMessageId'>): Promise<void> {
    if (entry.chatCardMessageId) {
        try { await DB.deleteMessage(entry.chatCardMessageId); }
        catch (e) { console.warn('🗒 [Journal] 卡片刪除失敗 (可能已不存在):', e); }
    }
    await DB.deleteDiary(entry.id);
}
