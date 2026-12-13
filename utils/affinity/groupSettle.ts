/**
 * 群聊的好感度結算（plans/affinity.md 13.1）：純邏輯，不碰資料庫。
 *
 * 一輪（導演或各自發言）結束時，每位成員對每張「這一輪說過話、他看得到、他也認識」的身份卡各算一次：
 * - 被禁言的成員不算（他不在上下文裡，什麼都沒看到）；
 * - 旁觀時打的字（offstage）成員看不到，不算；
 * - 不認識那張卡（群友、陌生人）沒有那條線，不算；
 * - 這一輪你沒說話（成員之間聊、你在旁觀）不算——好感度記的是 TA 怎麼看「你」。
 * 事件記這一輪全部的訊息 id（你說的＋成員們的回覆），重新生成、刪訊息照它撤回。
 */
import type { CharacterProfile, Message } from '../../types';
import { knowsPersona } from '../chatLine';
import { isOffstage, isUserOnly, userMessageKey } from '../groupChat/presence';

export interface GroupSettleItem {
    memberId: string;
    personaKey: string;
    /** 這一輪全部的訊息 id（照 id 排） */
    messageIds: number[];
    /** 給評估看的對話（「名字：內容」，這一輪的前面加 ▶） */
    historyText: string;
}

type Msg = Pick<Message, 'id' | 'role' | 'charId' | 'content' | 'type' | 'timestamp' | 'metadata'>;

/** 這一輪是哪幾則：roundFrom 之後成員的回覆，加上第一則回覆前面那串你說的話 */
export function groupRoundMessages(msgs: Msg[], roundFrom: number): { user: Msg[]; replies: Msg[] } {
    const sorted = [...msgs].filter(m => !isUserOnly(m)).sort((a, b) => a.id - b.id);
    const firstReply = sorted.findIndex(m => m.role === 'assistant' && (m.timestamp || 0) >= roundFrom);
    if (firstReply < 0) return { user: [], replies: [] };
    const replies = sorted.slice(firstReply).filter(m => m.role === 'assistant');
    const user: Msg[] = sorted.slice(firstReply).filter(m => m.role === 'user');
    for (let i = firstReply - 1; i >= 0; i--) {
        const m = sorted[i];
        if (m.role === 'assistant') break;
        if (m.role === 'user') user.unshift(m);
    }
    return { user, replies };
}

const lineOf = (m: Msg, nameOf: (m: Msg) => string) => {
    const text = m.type === 'text' || !m.type ? String(m.content ?? '') : `[${m.type}]`;
    return `${nameOf(m)}：${text.replace(/\s+/g, ' ').slice(0, 400)}`;
};

export function planGroupSettle(args: {
    members: Array<Pick<CharacterProfile, 'id' | 'name' | 'knownPersonaKeys' | 'primaryPersonaKey'>>;
    mutedIds?: string[];
    msgs: Msg[];
    roundFrom: number;
    /** 舊訊息沒記身份鍵時算誰（通常是第一張在場的卡） */
    fallbackKey: string;
    /** 你的名字（照卡）、成員的名字 */
    personaName: (key: string) => string;
    /** 往前帶幾則當前情 */
    contextBefore?: number;
}): GroupSettleItem[] {
    const { user, replies } = groupRoundMessages(args.msgs, args.roundFrom);
    if (!replies.length) return [];
    const visibleUser = user.filter(m => !isOffstage(m));
    if (!visibleUser.length) return [];
    const roundIds = [...user, ...replies].map(m => m.id).sort((a, b) => a - b);
    const roundSet = new Set(roundIds);
    const memberName = new Map(args.members.map(m => [m.id, m.name]));
    const nameOf = (m: Msg) => (m.role === 'user' ? args.personaName(userMessageKey(m, args.fallbackKey)) : memberName.get(m.charId) || '某人');
    const sorted = [...args.msgs].filter(m => !isUserOnly(m) && !(m.role === 'user' && isOffstage(m))).sort((a, b) => a.id - b.id);
    const firstRound = sorted.findIndex(m => roundSet.has(m.id));
    const before = firstRound > 0 ? sorted.slice(Math.max(0, firstRound - (args.contextBefore ?? 16)), firstRound) : [];
    const round = sorted.filter(m => roundSet.has(m.id));
    const historyText = [
        ...before.map(m => lineOf(m, nameOf)),
        ...round.map(m => `▶ ${lineOf(m, nameOf)}`),
    ].join('\n');
    const keys = [...new Set(visibleUser.map(m => userMessageKey(m, args.fallbackKey)))];
    const muted = new Set(args.mutedIds || []);
    const out: GroupSettleItem[] = [];
    for (const member of args.members) {
        if (muted.has(member.id)) continue;
        for (const key of keys) {
            if (!knowsPersona(member, key)) continue;
            out.push({ memberId: member.id, personaKey: key, messageIds: roundIds, historyText });
        }
    }
    return out;
}

/** 給評估的場合說明 */
export const GROUP_SETTLE_NOTE = (selfName: string, otherName: string) =>
    `這是群聊，「▶」開頭的是這一輪。只看${otherName}這一輪對${selfName}、或在${selfName}看得到的地方做了什麼；群裡別人之間的事，除非也改變了${selfName}對${otherName}的看法，不然不寫。${otherName}沒跟${selfName}互動、也沒做什麼會讓${selfName}改觀的事，就不寫 events。`;
