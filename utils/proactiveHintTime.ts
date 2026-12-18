/**
 * 延遲自動回覆、本機主動消息那條背景路徑（OSContext 的 runProactive）給角色的隱藏提示裡，
 * 「現在是幾點」「對方多久沒找你」「是不是剛見完面」「挺久沒找你」這幾樣怎麼算。
 *
 * 2026-12-16 Liora：私聊時間停在 12/4，這條路的提示卻照現實寫「現在是 12/16」「已經 X 天沒找你」，
 * 跟系統提示裡照私聊時鐘寫的「現在是」打架。私聊設了時間就照這條線的故事時間線（utils/lineStoryTime.ts）：
 * - 現在幾點：私聊時鐘的「現在」，照角色時區、世界曆法寫（跟「### 當前時間」那段同一個寫法）
 * - 多久沒找你：故事裡的現在減你在故事時間線上最後一次開口；時鐘靜止就不寫（故事裡時間不走，
 *   跟雲端 fireTimeSinceUser、本機私聊「靜止不算距離」一樣）
 * - 剛見完面：最後一句是見面裡說的、而且故事裡離現在不到 3 小時
 *
 * 2026-12-17 Liora：「不知道」的角色提示裡還是有日期。改成照角色的時間感知三檔（utils/timeAwareness.ts）：
 * - 精確：照上面；沒設時鐘時照角色那邊的鐘（以前拿設備的鐘，角色在別的時區就跟系統提示打架），
 *   世界有架空曆法就照曆法寫
 * - 粗略：只有日期＋早中晚；隔了多久只說幾天，不滿一天不提
 * - 不知道：不報時、不提隔了多久（剛見完面照舊，那是發生過的事、不是時間）
 * 「挺久沒找你」那句以前讀 timeSinceUser 開頭的數字（30 分鐘算久、兩天不算），改成看真的隔了多久：
 * 精確滿 3 小時、粗略滿 1 天。
 * 精確、沒設時鐘、角色沒設時區也不在架空曆法的世界時，「現在是」跟以前一字不差。
 */
import type { Message, WorldTimeline } from '../types';
import { lastUserStoryAt, type LineStoryTime } from './lineStoryTime';
import { formatCalendarText } from './worldCalendar';
import { nowInTimeZone } from './timezone';
import { coarseNowText, timeOfDayWord, type TimeAwarenessLevel } from './timeAwareness';

type HintMessage = Pick<Message, 'role' | 'timestamp'> & { metadata?: Message['metadata'] | null };

export const DATE_AFTERGLOW_MS = 3 * 60 * 60 * 1000;
/** 精確那檔：隔滿這麼久才算「挺久沒找你」 */
export const LONG_AWAY_MIN = 3 * 60;
const DAY_MIN = 24 * 60;

export interface ProactiveHintTime {
    /** 「現在是 …」後面那段；不報時是空字串 */
    timeStr: string;
    /** 「X分鐘」「X小時Y分鐘」「X天Y小時」（粗略只有「X天」）；不寫時是空字串 */
    timeSinceUser: string;
    /** 剛在線下見過面（3 小時內） */
    justMetOffline: boolean;
    /** 挺久沒找你了（可以表達想念、小小抱怨） */
    longAway: boolean;
}

/** 跟以前同一個寫法 */
export const formatGapMinutes = (gapMin: number): string => {
    if (gapMin < 60) return `${gapMin}分鐘`;
    if (gapMin < 1440) return `${Math.floor(gapMin / 60)}小時${gapMin % 60 > 0 ? gapMin % 60 + '分鐘' : ''}`;
    return `${Math.floor(gapMin / 1440)}天${Math.floor((gapMin % 1440) / 60)}小時`;
};

/** 以前的寫法 YYYY-MM-DD HH:mm；傳進來的是那邊牆上的鐘 */
const wallTimeStr = (now: Date): string =>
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
    /** 角色那邊的時區、世界曆法 */
    tz?: string;
    timeline?: WorldTimeline;
    /** 角色的時間感知（resolveTimeAwareness）；沒給當精確 */
    level?: TimeAwarenessLevel;
}): ProactiveHintTime {
    const { realNow, line, tz, timeline } = input;
    const level = input.level ?? 'precise';
    const nowMs = line ? line.chat.now : realNow;
    const lastRaw = input.lastRealMessage ?? null;
    // 多人見面在這條線上的副本也算剛見完面（plans/meeting-merge.md）
    const lastSource = (lastRaw?.metadata as { source?: unknown } | null | undefined)?.source;
    const fromDate = lastSource === 'date' || lastSource === 'date_mirror';
    const justMetOffline = !!lastRaw && fromDate
        && (line ? Math.max(0, nowMs - line.at(lastRaw)) : realNow - lastRaw.timestamp) < DATE_AFTERGLOW_MS;

    if (level === 'none') return { timeStr: '', timeSinceUser: '', justMetOffline, longAway: false };

    // 隔了多久（分鐘）：故事時間線上最後一次開口；時鐘靜止不算
    let gapMin: number | null = null;
    if (line) {
        if (!line.chat.frozen) {
            const last = lastUserStoryAt(input.recentMessages, line);
            if (last != null) gapMin = Math.max(0, Math.floor((nowMs - last) / 60000));
        }
    } else {
        const lastUser = [...input.recentMessages].reverse().find(isRealUser);
        if (lastUser) gapMin = Math.floor((realNow - lastUser.timestamp) / 60000);
    }

    const hour = nowInTimeZone(tz, new Date(nowMs)).getHours();
    if (level === 'coarse') {
        const days = gapMin != null && gapMin >= DAY_MIN ? Math.floor(gapMin / DAY_MIN) : 0;
        return {
            timeStr: coarseNowText(nowMs, tz, timeline, hour),
            timeSinceUser: days > 0 ? `${days}天` : '',
            justMetOffline,
            longAway: days > 0,
        };
    }

    return {
        // 沒設時鐘、不在架空曆法的世界：照以前的寫法，只是換成角色那邊的鐘（沒設時區就是設備的，一字不差）
        timeStr: !line && !timeline
            ? wallTimeStr(nowInTimeZone(tz, new Date(realNow)))
            : formatCalendarText(nowMs, tz, timeline, { timeOfDay: timeOfDayWord(hour) }),
        timeSinceUser: gapMin != null ? formatGapMinutes(gapMin) : '',
        justMetOffline,
        longAway: gapMin != null && gapMin >= LONG_AWAY_MIN,
    };
}
