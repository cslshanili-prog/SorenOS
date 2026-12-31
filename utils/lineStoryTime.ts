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
import { clockWall, clockWallMap, isDefaultStoryTime, makeChatClock, makeDateClock, tzWallMap, type DateClock } from './dateStoryTime';
import { lineChatTime, type LineTimeChar } from './worldTime';
import { resolveCharTimeZone } from './timezone';
import { emitSystemLog } from './systemLogStore';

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

/**
 * 私聊照現實、這條線上有見面自己設了時間（2026-12-31，時間收尾；Liora 12-21：見面設在 12/5、私聊照現實，
 * 私聊記錄上那場見面的話卻標成現實的 12/18）：那場見面的話照那場的時鐘放，其餘照現實。
 * 私聊設了時間的走 makeLineStoryTime；這條線上沒有自己設了時間的見面回 null（呼叫端照原本的路走，一字不差）。
 * 時間「關閉」的見面當成私聊的（現實）。
 */
export function makeMeetingOnlyLineTime(
    char: CharacterProfile,
    stories: DateStory[] | null | undefined,
    realNow = Date.now(),
    joined?: Array<{ story: DateStory; host: CharacterProfile }>,
): { at: (m: TimedMessage) => number } | null {
    if (makeChatClock(char, realNow)) return null;
    const byStory = new Map<string, (realMs: number) => number>();
    const add = (story: DateStory, owner: CharacterProfile) => {
        if (byStory.has(story.id)) return;
        const clock = makeDateClock(owner, story, realNow);
        if (clock && !clock.off) byStory.set(story.id, clock.map);
    };
    for (const story of stories || []) add(story, char);
    for (const { story, host } of joined || []) add(story, host);
    if (!byStory.size) return null;
    return {
        at: (m) => {
            const storyId = (m.metadata as { dateStoryId?: unknown } | null | undefined)?.dateStoryId;
            const map = typeof storyId === 'string' ? byStory.get(storyId) : undefined;
            return map ? map(m.timestamp) : m.timestamp;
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

/** 這條線要不要讀見面的故事：私聊設了時間才要（沒設照現實，用不到；跟著世界的自定義時間也算設了） */
export const needsLineStories = (char: LineTimeChar): boolean => {
    const time = lineChatTime(char);
    return !!time && time.source !== 'off' && !isDefaultStoryTime(time);
};

/**
 * 記憶（寫進宮殿、召回）照的這條線的時間（2026-12-21，Liora：見面設在 12/5、私聊照現實，
 * 那場見面的記憶卻寫成現實的 12/18、12/19）。跟 makeLineStoryTime 同一套，差在**私聊沒設時間、
 * 只有某場見面自己設了時間也算**：私聊照現實，那場見面照它自己的時鐘。照現實的部分，角色在跟設備不同的時區時
 * 照角色那邊的牆上時間（2026-12-28）。私聊和見面都沒設、角色也跟設備同一個時區回 null（一字不差）。
 */
export interface LineMemoryTime {
    /** 私聊的「現在」（私聊沒設時間就是現實） */
    now: number;
    /** 私聊的時鐘（沒設＝原樣） */
    chatAt: (realMs: number) => number;
    /** 那場見面的時鐘；這條線上沒有這場就回 undefined（呼叫端照私聊的） */
    storyAt: (storyId: string) => ((realMs: number) => number) | undefined;
    /** 一則訊息在故事時間線上的時刻 */
    at: (m: TimedMessage) => number;
}

/** 時鐘算不出來：寫進錯誤記錄（不帶設定內容），那一段照現實或私聊的時鐘走 */
function reportLineClockError(char: Pick<CharacterProfile, 'name'>, what: string, error: unknown): void {
    const message = error instanceof Error ? error.message : String(error);
    console.warn(`[lineStoryTime] ${char.name} ${what}算不出時鐘：${message}`);
    emitSystemLog({ type: 'error', source: '記憶的故事時間', message: `${char.name}：${what}算不出時鐘，這一段照現實的時間寫`, detail: message.slice(0, 300) });
}

export function makeLineMemoryTime(
    char: CharacterProfile,
    stories: DateStory[] | null | undefined,
    realNow = Date.now(),
    joined?: Array<{ story: DateStory; host: CharacterProfile }>,
): LineMemoryTime | null {
    // 一份讀不懂的設定（或一場見面）不能讓整條線的時鐘不見（2026-12-31，Liora：自訂時間的私聊整理進宮殿成了現實那天）
    let chat: DateClock | null = null;
    try { chat = makeChatClock(char, realNow); } catch (error) { reportLineClockError(char, '私聊的時間設定', error); }
    // 記憶那邊用設備的時區排日期：每把鐘換成照它那個時區讀的牆上時間（dateStoryTime.ts 的 clockWallMap，
    // 2026-12-28 角色在舊金山、自定義 12/12，寫進宮殿成了 12/13）。照現實的那段照角色那邊的牆上時間
    // （tzWallMap：角色在跟設備不同的時區才換，同一個時區就是現實的時刻）
    const real = tzWallMap(resolveCharTimeZone(char, new Date(realNow)));
    const identity = real ?? ((realMs: number) => realMs);
    const chatAt = chat ? clockWallMap(chat)! : identity;
    const byStory = new Map<string, (realMs: number) => number>();
    let storyClock = false;
    const add = (story: DateStory, owner: CharacterProfile) => {
        if (byStory.has(story.id)) return;
        let clock: DateClock | null;
        try { clock = makeDateClock(owner, story, realNow); } catch (error) {
            // 這場見面的時間讀不懂：它的話照私聊的時鐘，其餘照常
            reportLineClockError(char, `見面「${story.title || story.id}」的時間設定`, error);
            byStory.set(story.id, chatAt);
            return;
        }
        // 明確設了「真實」＝現實的時刻；時間「關閉」當成私聊的（同 makeLineStoryTime）
        if (clock && !clock.off) storyClock = true;
        byStory.set(story.id, clock ? (clock.off ? chatAt : clockWallMap(clock)!) : identity);
    };
    for (const story of stories || []) add(story, char);
    for (const { story, host } of joined || []) add(story, host);
    if (!chat && !storyClock && !real) return null;
    return {
        now: chat ? clockWall(chat)(chat.now) : identity(realNow),
        chatAt,
        storyAt: (storyId) => byStory.get(storyId),
        at: (m) => {
            const storyId = (m.metadata as { dateStoryId?: unknown } | null | undefined)?.dateStoryId;
            const map = typeof storyId === 'string' ? byStory.get(storyId) : undefined;
            return map ? map(m.timestamp) : chatAt(m.timestamp);
        },
    };
}
