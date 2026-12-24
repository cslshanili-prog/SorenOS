import { leakedBubbleIds, stripLeakedReasoning } from '../reasoningLeak';
import { Message } from '../../types';
import { messageLogText } from './format';
import { formatRelativeAge } from './relativeTime';

export const DEFAULT_MEMBER_TIMELINE_CAP = 40;

/** 時間線單行正文的截斷長度——比舊版"50 字"寬鬆，保住情緒細節又不至於撐爆 prompt */
const LINE_MAX_CHARS = 80;

const truncate = (text: string, max: number): string =>
    text.length > max ? `${text.slice(0, max)}…` : text;

const formatTime = (ts: number): string => {
    const d = new Date(ts);
    const mm = String(d.getMonth() + 1).padStart(2, '0');
    const dd = String(d.getDate()).padStart(2, '0');
    const hh = String(d.getHours()).padStart(2, '0');
    const mi = String(d.getMinutes()).padStart(2, '0');
    return `${mm}-${dd} ${hh}:${mi}`;
};

export interface MemberTimelineOptions {
    /** 該成員的私聊消息（建議 DB.getRecentMessagesByCharId(id, cap, true) 取最近 cap 條） */
    privateMsgs: Message[];
    /** 群聊消息（當前群，內存裡已有的即可） */
    groupMsgs: Message[];
    /** 合併排序後取末 N 條 */
    cap: number;
    /** 群消息說話人解析：charId → 顯示名（user 角色不經過它） */
    resolveSpeaker: (m: Message) => string;
    /** 表情包 URL → 名稱（佔位符用） */
    stickerName?: (url: string) => string;
    /** 群裡用戶那一行怎麼稱呼（多身份：別的身份用卡名）；不給就是「用戶」。私聊行一律「用戶」 */
    userSpeaker?: (m: Message) => string;
    /**
     * 在場好幾張它認識的卡（關係線第 5 批）：主私聊（privateMsgs）是哪張卡的線。給了就標
     * `[私聊·名字]`、用戶那行寫名字，不給照舊 `[私聊]`／「用戶」。
     */
    privateName?: string;
    /** 它也認識、也在場的其他卡，各自那條線的私聊（標 `[私聊·名字]`）。 */
    extraPrivate?: Array<{ msgs: Message[]; name: string }>;
    /**
     * 群或私聊有故事時鐘時（utils/groupChat/groupClock.ts）：每一行時間怎麼標，回空字串＝不標（時間停著）。
     * 回的是括號裡那段（例如 `2026-12-06 19:29 · 約 3 小時前`）。不給照現實、一字不差。
     */
    stampOf?: (m: Message, isGroup: boolean) => string;
}

/**
 * 構建某成員的"私聊 + 群聊合併時間線"——按時間戳升序、帶來源標籤。
 * 這是群聊裡角色感情與私聊銜接的關鍵：舊版只帶"最後 10 條私聊 × 截斷 50 字"
 * 且與群歷史隔離，角色看不到兩條線的先後關係。
 *
 * 輸出形如：
 *   [私聊][07-10 22:14] 用戶: 今天好累……
 *   [私聊][07-10 22:15] 我: 那早點睡，別刷手機了
 *   [群聊][07-11 09:02] 小夏: 早啊！
 */
export function buildMemberTimeline(opts: MemberTimelineOptions): string {
    const { privateMsgs, groupMsgs, cap, resolveSpeaker, stickerName, userSpeaker, privateName, extraPrivate, stampOf } = opts;

    const tagged: Array<{ m: Message; isGroup: boolean; lineName?: string }> = [
        ...privateMsgs.slice(-cap).map(m => ({ m, isGroup: false, lineName: privateName })),
        ...(extraPrivate || []).flatMap(src => src.msgs.slice(-cap).map(m => ({ m, isGroup: false, lineName: src.name }))),
        // 以前漏進群裡、被拆成一則一則氣泡的思考過程整串拿掉（見 reasoningLeak.ts）
        ...(() => { const leaked = leakedBubbleIds(groupMsgs as any); return groupMsgs.filter(m => !leaked.has(m.id)); })()
            .slice(-cap).map(m => ({ m, isGroup: true })),
    ];
    tagged.sort((a, b) => a.m.timestamp - b.m.timestamp);

    return tagged
        .slice(-cap)
        .map(({ m, isGroup, lineName }) => {
            const tag = isGroup ? '[群聊]' : lineName ? `[私聊·${lineName}]` : '[私聊]';
            // 私聊行的"我"= 該成員本人；群聊行用真名，成員才能分清誰說的
            const speaker = m.role === 'user'
                ? (isGroup && userSpeaker ? userSpeaker(m) : (!isGroup && lineName) || '用戶')
                : (isGroup ? resolveSpeaker(m) : '我');
            // 群裡以前漏出來的思考過程（見 reasoningLeak.ts）不再當範例給這位成員看
            const logText = isGroup && m.role === 'assistant' ? stripLeakedReasoning(messageLogText(m, stickerName)).content : messageLogText(m, stickerName);
            if (!logText.trim()) return '';
            const text = truncate(logText, LINE_MAX_CHARS);
            if (stampOf) {
                const stamp = stampOf(m, isGroup);
                return `${tag}${stamp ? `[${stamp}]` : ''} ${speaker}: ${text}`;
            }
            return `${tag}[${formatTime(m.timestamp)} · ${formatRelativeAge(m.timestamp)}] ${speaker}: ${text}`;
        })
        .filter(Boolean)
        .join('\n');
}
