/**
 * 延遲自動回覆、本機主動消息那條背景路徑（OSContext 的 runProactive）給角色的隱藏提示裡，
 * 「現在是幾點」「對方多久沒找你」「是不是剛見完面」這三樣怎麼算。
 *
 * 2026-12-16 Liora：私聊時間停在 12/4，這條路的提示卻照現實寫「現在是 12/16」「已經 X 天沒找你」，
 * 跟系統提示裡照私聊時鐘寫的「現在是」打架。私聊設了時間就照這條線的故事時間線（utils/lineStoryTime.ts）：
 * - 現在幾點：私聊時鐘的「現在」，照角色時區、世界曆法寫（跟「### 當前時間」那段同一個寫法）
 * - 多久沒找你：故事裡的現在減你在故事時間線上最後一次開口；時鐘靜止就不寫（故事裡時間不走，
 *   跟雲端 fireTimeSinceUser、本機私聊「靜止不算距離」一樣）
 * - 剛見完面：最後一句是見面裡說的、而且故事裡離現在不到 3 小時
 * 沒設時間（line 是 null）時照現實，跟以前一字不差。
 */
import type { Message, WorldTimeline } from '../types';
import { lastUserStoryAt, type LineStoryTime } from './lineStoryTime';
import { formatCalendarText } from './worldCalendar';
import { nowInTimeZone } from './timezone';
import { timeOfDayWord } from './timeAwareness';

type HintMessage = Pick<Message, 'role' | 'timestamp'> & { metadata?: Message['metadata'] | null };

export const DATE_AFTERGLOW_MS = 3 * 60 * 60 * 1000;

export interface ProactiveHintTime {
    /** 「現在是 …」後面那段 */
    timeStr: string;
    /** 「X分鐘」「X小時Y分鐘」「X天Y小時」；不寫時是空字串 */
    timeSinceUser: string;
    /** 剛在線下見過面（3 小時內） */
    justMetOffline: boolean;
}

/** 跟以前同一個寫法（「挺久沒找你」那句靠 parseInt 讀開頭的數字） */
export const formatGapMinutes = (gapMin: number): string => {
    if (gapMin < 60) return `${gapMin}分鐘`;
    if (gapMin < 1440) return `${Math.floor(gapMin / 60)}小時${gapMin % 60 > 0 ? gapMin % 60 + '分鐘' : ''}`;
    return `${Math.floor(gapMin / 1440)}天${Math.floor((gapMin % 1440) / 60)}小時`;
};

/** 現實時間的寫法（設備時間 YYYY-MM-DD HH:mm），沒設時鐘時照舊 */
const realTimeStr = (now: Date): string =>
    `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')} ${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`;

const isRealUser = (m: HintMessage): boolean =>
    m.role === 'user' && !(m.metadata as { proactiveHint?: unknown } | null | undefined)?.proactiveHint;

export function proactiveHintTime(input: {
    realNow: number;
    /** 這條線的故事時間線；私聊沒設時間是 null */
    line: LineStoryTime | null;
    /** 最近的訊息（找你最後一次開口） */
    recentMessages: HintMessage[];
    /** 最後一則真實訊息（含已歸檔的，判斷剛見完面） */
    lastRealMessage?: HintMessage | null;
    /** 角色那邊的時區、世界曆法（只在有時鐘時用） */
    tz?: string;
    timeline?: WorldTimeline;
}): ProactiveHintTime {
    const { realNow, line } = input;
    const lastRaw = input.lastRealMessage ?? null;
    const fromDate = (lastRaw?.metadata as { source?: unknown } | null | undefined)?.source === 'date';

    if (!line) {
        const lastUser = [...input.recentMessages].reverse().find(isRealUser);
        return {
            timeStr: realTimeStr(new Date(realNow)),
            timeSinceUser: lastUser ? formatGapMinutes(Math.floor((realNow - lastUser.timestamp) / 60000)) : '',
            justMetOffline: !!lastRaw && fromDate && (realNow - lastRaw.timestamp) < DATE_AFTERGLOW_MS,
        };
    }

    const storyNow = line.chat.now;
    const hour = nowInTimeZone(input.tz, new Date(storyNow)).getHours();
    const timeStr = formatCalendarText(storyNow, input.tz, input.timeline, { timeOfDay: timeOfDayWord(hour) });
    let timeSinceUser = '';
    if (!line.chat.frozen) {
        const last = lastUserStoryAt(input.recentMessages, line);
        if (last != null) timeSinceUser = formatGapMinutes(Math.max(0, Math.floor((storyNow - last) / 60000)));
    }
    const justMetOffline = !!lastRaw && fromDate && Math.max(0, storyNow - line.at(lastRaw)) < DATE_AFTERGLOW_MS;
    return { timeStr, timeSinceUser, justMetOffline };
}
