/**
 * 解散群聊前的清理：舊版本可能留下的群記憶副本，以及公共話題盒投遞到成員私聊的卡片。
 * 群聊頁的「解散群聊」和訊息列表長按的「解散群聊」共用（2026-12-01）。刪群本身由呼叫端用 OSContext 的 deleteGroup。
 */
import { DB } from './db';
import { deleteGroupMemoriesByGroupId } from './memoryPalace/groupPipeline';

export async function cleanupBeforeGroupDissolve(groupId: string, characterIds: string[]): Promise<void> {
    try {
        const result = await deleteGroupMemoriesByGroupId(groupId);
        if (result.deleted > 0) console.log(`🗑️ [GroupChat] 解散群同時清理群記憶 ${result.deleted} 條`);
    } catch (err) {
        console.warn('🗑️ [GroupChat] 清理群記憶失敗（不影響解散）:', err);
    }
    // 掃全部角色而非只掃當前成員：已經退群的人也可能留有早期成盒卡片。
    await Promise.all(characterIds.map(async memberId => {
        const msgs = await DB.getPrivateMessagesAllLines(memberId);
        const ids = msgs.filter(m => m.type === 'group_topic_card' && m.metadata?.groupTopicBox?.groupId === groupId).map(m => m.id);
        if (ids.length) await DB.deleteMessages(ids);
    }));
}
