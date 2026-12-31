/**
 * 聊天裡的羈絆邀請卡按「好／先不要」（plans/bond-batch1.md 3.5）。
 * 好：寫一筆 openedBy 'char' 的空間（路線仍是未指定，你自己選）；先不要：寫一筆 inviteDeclinedAt。
 * 兩種都會留下紀錄，這條線之後就不再教角色邀請。
 */
import type { Message } from '../../types';
import { DB } from '../db';
import { bondOrBlank, saveBondRecord, updateBond } from './store';
import { withOpenState } from './openState';
import { allRegisteredBonds } from './registry';

export async function resolveBondInvite(msg: Message, action: 'accepted' | 'declined', now = Date.now()): Promise<string | null> {
    const bondId: string | undefined = msg.metadata?.bondInvite?.bondId;
    if (!bondId || msg.metadata?.bondInvite?.status !== 'pending') return null;
    await DB.updateMessageMetadata(msg.id, prev => ({ ...prev, bondInvite: { ...(prev?.bondInvite || {}), status: action, resolvedAt: now } }));
    const cur = { ...bondOrBlank(bondId), invitePending: undefined };
    if (action === 'accepted') {
        // 答應了＝這個空間開了（plans/bond-open-spaces.md）
        await saveBondRecord(withOpenState({ ...cur, openedBy: 'char', openedAt: now, inviteDeclinedAt: undefined }, 'open', 'invite', now));
    } else {
        await saveBondRecord({ ...cur, inviteDeclinedAt: now });
    }
    return bondId;
}

/** 角色剛發了一張邀請卡：記在那條線上，你回之前不再教、也不收第二張 */
export async function markBondInvitePending(bondId: string, messageId: number, now = Date.now()): Promise<void> {
    await updateBond(bondId, cur => ({ ...cur, invitePending: { messageId, at: now } }));
}

/** 那張卡還在等你回嗎（被刪了、已經回了＝不在等） */
export function invitePendingHolds(msg: Pick<Message, 'type' | 'metadata'> | null | undefined): boolean {
    return !!msg && msg.type === 'bond_invite' && msg.metadata?.bondInvite?.status === 'pending';
}

/**
 * 記著「還在等你回」的線，那張卡不見了（刪掉、清空、重新開始）或已經回了：清掉，角色之後又能邀請。
 * OSContext 跟約定判定同一個 5 分鐘 tick 跑；回清掉了幾條。
 */
export async function settleBondInvitePending(): Promise<number> {
    let cleared = 0;
    for (const b of allRegisteredBonds()) {
        const pending = b.invitePending;
        if (!pending) continue;
        const msg = await DB.getMessageById(pending.messageId).catch(() => undefined);
        if (msg === undefined || invitePendingHolds(msg)) continue; // 讀不到（出錯）先不動
        await updateBond(b.id, cur => (cur.invitePending?.messageId === pending.messageId ? { ...cur, invitePending: undefined } : cur));
        cleared++;
    }
    return cleared;
}
