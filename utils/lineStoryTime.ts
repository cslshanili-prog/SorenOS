/**
 * 一條聊天線的故事時間線（2026-12-14，Liora：自定義時間 12/4 晚上、見面上次是 12/4 上午，
 * 雲端主動消息卻說「兩天半沒你的消息」——那是照現實時間、拿見面裡最後一句算的）。
 *
 * 私聊設了自己的時間（plans/time-system.md）以後，同一條線上的訊息照各自的時鐘放回故事裡：
 * - 見面裡說的話（`metadata.dateStoryId`）照那場見面的時間（見面自己沒設就是跟著私聊；
 *   那場明確設了「真實」就是現實的時刻；見面時間「關閉」的當成私聊的）
 * - 其餘（私聊、電話、劇情鏡像…）照私聊的時鐘
 *
 * 「距離上次多久」就拿私聊現在的故事時刻減這條時間線上最晚的那句，不再拿現實時間減。
 * 私聊沒設時間（真實＋流動）回 null，呼叫端照原本的路走，一字不差。
 */
import type { CharacterProfile, DateStory, Message } from '../types';
import { isDefaultStoryTime, makeChatClock, makeDateClock, type DateClock } from './dateStoryTime';

type TimedMessage = Pick<Message, 'timestamp'> & { metadata?: Message['metadata'] | null };

export interface LineStoryTime {
    /** 私聊的時鐘（「現在」就是 chat.now） */
    chat: DateClock;
    /** 一則訊息在故事時間線上的時刻 */
    at: (m: TimedMessage) => number;
}

export function makeLineStoryTime(
    char: CharacterProfile,
    stories: DateStory[] | null | undefined,
    realNow = Date.now(),
    /** 被找去的多人見面（這條線上只有副本）：時鐘照主角那場算（plans/meeting-merge.md） */
    joined?: Array<{ story: DateStory; host: CharacterProfile }>,
): LineStoryTime | null {
    const chat = makeChatClock(char, realNow);
    if (!chat) return null;
    const byStory = new Map<string, DateClock | null>();
    for (const story of stories || []) {
        const clock = makeDateClock(char, story, realNow);
        byStory.set(story.id, clock?.off ? chat : clock);
    }
    for (const { story, host } of joined || []) {
        if (byStory.has(story.id)) continue;
        const clock = makeDateClock(host, story, realNow);
        byStory.set(story.id, clock?.off ? chat : clock);
    }
    return {
        chat,
        at: (m) => {
            const ts = m.timestamp;
            const storyId = (m.metadata as { dateStoryId?: unknown } | null | undefined)?.dateStoryId;
            if (typeof storyId === 'string' && byStory.has(storyId)) {
                const clock = byStory.get(storyId);
                return clock ? clock.map(ts) : ts;
            }
            return chat.map(ts);
        },
    };
}

/** 「真實用戶消息」：跟 amsg2ExpireGuard 的定義一樣（主動消息的隱藏提示不算） */
const isRealUserMessage = (m: { role: string; metadata?: unknown }): boolean =>
    m.role === 'user' && !(m.metadata as { proactiveHint?: unknown } | null | undefined)?.proactiveHint;

/**
 * 你在故事時間線上最後一次開口是什麼時候：取故事時刻最晚、又不晚於「現在」的那句
 * （排在最後的不一定最晚：見面那場的時間可能比後來的私聊還晚或還早）。都晚於現在就取最早的那句。
 */
export function lastUserStoryAt(messages: Array<TimedMessage & { role: string }>, line: LineStoryTime): number | null {
    let best: number | null = null;
    let earliestFuture: number | null = null;
    for (const m of messages) {
        if (!isRealUserMessage(m) || typeof m.timestamp !== 'number') continue;
        const t = line.at(m);
        if (!Number.isFinite(t)) continue;
        if (t <= line.chat.now) {
            if (best == null || t > best) best = t;
        } else if (earliestFuture == null || t < earliestFuture) {
            earliestFuture = t;
        }
    }
    return best ?? earliestFuture;
}

/** 這條線要不要讀見面的故事：私聊設了時間才要（沒設照現實，用不到） */
export const needsLineStories = (char: Pick<CharacterProfile, 'chatTime'>): boolean =>
    !!char.chatTime && char.chatTime.source !== 'off' && !isDefaultStoryTime(char.chatTime);
