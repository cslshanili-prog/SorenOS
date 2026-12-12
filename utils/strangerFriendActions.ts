/**
 * 陌生人與配角的好友申請，「你回覆」那一步（plans/new-friends.md 第 3 批）。純狀態轉換在 utils/strangerFriend.ts。
 *
 * 通過＝那張卡加進它認識的卡（本來誰都不認識的路人就當主線），在那條線落「它的招呼 → 你通過了」兩則。
 */
import type { CharacterProfile } from '../types';
import { DB } from './db';
import { meetPersona } from './chatLine';
import { decideIncomingRequest, incomingAcceptedNote, type IncomingAction } from './strangerFriend';

/** 回傳要寫回角色的欄位（呼叫端 updateCharacter）；申請不在、不是等你回的就回 null */
export async function answerIncomingRequest(char: CharacterProfile, personaKey: string, action: IncomingAction, now = Date.now()): Promise<Partial<CharacterProfile> | null> {
    const req = char.incomingFriendRequests?.[personaKey];
    if (!req || req.status !== 'pending') return null;
    const decided = decideIncomingRequest(req, action, now);
    const requests = { ...(char.incomingFriendRequests || {}), [personaKey]: decided };
    if (action !== 'accept') return { incomingFriendRequests: requests };
    const met = meetPersona(char, personaKey);
    const primary = met?.primaryPersonaKey ?? char.primaryPersonaKey;
    // 主線的訊息不寫 personaKey（utils/chatLine.ts），別條線要寫
    const line = primary === personaKey ? { charId: char.id } : { charId: char.id, personaKey };
    if (req.greeting) await DB.saveMessage({ ...line, role: 'assistant', type: 'text', content: req.greeting, timestamp: Math.min(req.at, now - 1), metadata: { friendRequest: true } });
    await DB.saveMessage({ ...line, role: 'system', type: 'text', content: incomingAcceptedNote(char.name), timestamp: now });
    return { incomingFriendRequests: requests, ...(met || {}) };
}
