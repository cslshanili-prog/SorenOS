/**
 * 角色按你的訊息（plans/chat-reactions.md 第 2 批）：把 `[[REACT|…]]` 寫到那條線你的訊息上。
 *
 * 本機回覆（applyAssistantPostProcessing，雲端即時對話、主動消息收件也走它）和
 * 背景延遲回覆（OSContext）都叫這裡。拉黑中不寫；同一個表情不收回（setReaction）。
 */
import type { CharacterProfile, Message } from '../types';
import { DB } from './db';
import { lineArgOf } from './chatLine';
import { trackEvent } from './analytics';
import { planCharReactions, reactionsOf, setReaction, withReactions, type ReactDirective } from './chatReactions';

/** 寫好的訊息 id（沒寫就空陣列） */
export async function applyCharReactions(
    char: CharacterProfile,
    reacts: ReactDirective[],
): Promise<number[]> {
    if (!reacts.length || char.chatBlock) return [];
    let recent: Message[] = [];
    try {
        recent = await DB.getRecentMessagesByCharId(lineArgOf(char), 200);
    } catch (e) {
        console.warn('[reaction] 讀不到這條線的訊息，這次不按', e);
        return [];
    }
    const plan = planCharReactions(recent, reacts);
    const done: number[] = [];
    for (const p of plan) {
        try {
            await DB.updateMessageMetadata(p.id, prev => withReactions(prev, setReaction(reactionsOf({ metadata: prev }), 'char', p.emoji)));
            done.push(p.id);
            trackEvent('角色给消息按表情', { 对象: p.pointed ? '指定那则' : '最近那则' });
        } catch (e) {
            console.warn('[reaction] 角色的表情沒寫上', e);
        }
    }
    return done;
}
