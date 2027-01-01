/**
 * 這一輪要回的（2027-01-02，Liora 回報）
 *
 * 私聊送出去的順序是 設定 → 聊天記錄 → 實時狀態。實時狀態裡有角色私聊的原文、近期群聊、
 * 別張身份卡那幾條線、記憶宮殿召回、記事……加起來動輒好幾萬字，全部排在用戶最後那句後面。
 * 用戶那句一短（「sounds intriguing」），模型往上找「她在說什麼事」，就抓到那些原文裡的某一句，
 * 當成用戶這一輪剛說的來回——Julian 回了好幾天前 Napa 晚餐那句，分析裡寫著
 * 「framing Lily's sentence」。
 *
 * 所以送出前在最後補一行：引用角色上次回覆之後用戶傳的那幾句，講清楚上面的都是背景。
 * 內建和自訂預設都補（chatRequestPayload），雲端即時對話吃的是同一串 messages。
 * 角色上次回覆之後用戶沒傳新的（角色主動開口、閃電催一下），就不補。
 */
import type { Message } from '../types';
import { normalizeMessageContent } from './messageFormat';
import { isMeetingRow } from './meetingCastMeta';

/** 最多引用幾則（連發很多則時只留最後這幾則） */
export const REPLY_TURN_MAX = 8;
/** 每則最多引用幾個字，再長就截斷（全文在聊天記錄裡） */
export const REPLY_TURN_CHARS = 300;

/** 系統自己塞的、不是用戶傳的（隱藏的提示、閃電催一下那則） */
const skipped = (m: Message): boolean =>
    m.role === 'system' || !!m.metadata?.hidden || !!m.metadata?.proactiveHint;

/**
 * 角色上次回覆之後，用戶在這個私聊傳的訊息（照時間順序）。
 * 碰到角色的回覆或見面裡的段落就停：見面是另一個場合，不算這一輪在私聊傳來的。
 */
export function currentUserTurn(messages: Message[]): Message[] {
    const out: Message[] = [];
    for (let i = messages.length - 1; i >= 0; i--) {
        const m = messages[i];
        if (skipped(m)) continue;
        if (m.role !== 'user' || isMeetingRow(m)) break;
        out.unshift(m);
    }
    return out;
}

const clip = (text: string): string =>
    Array.from(text).length > REPLY_TURN_CHARS ? `${Array.from(text).slice(0, REPLY_TURN_CHARS).join('')}…` : text;

/** 補在整串最後的那一行；這一輪用戶沒有新訊息時回空字串 */
export function replyTurnNote(messages: Message[], charName: string, userName: string): string {
    const lines = currentUserTurn(messages)
        .slice(-REPLY_TURN_MAX)
        .map(m => clip(normalizeMessageContent(m, charName, userName).replace(/\s+/g, ' ').trim()))
        .filter(Boolean);
    if (!lines.length) return '';
    return [
        '[這一輪要回的]',
        `${userName}在聊天記錄最後傳來的是：`,
        ...lines.map(line => `「${line}」`),
        `你這一輪回的是這${lines.length > 1 ? '幾' : ''}句。上面給你的角色私聊、群聊、別的聊天、記憶和記事都是背景：你可以自己想起來、順著提，但那些話不是${userName}現在對你說的，別當成${userName}剛說的來回。`,
    ].join('\n');
}
