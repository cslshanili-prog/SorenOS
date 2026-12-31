/**
 * 照天總結私聊（聊天設定的「全量歸檔」、神經鏈接的「歸檔某日」與「批量總結」）時給模型看的那一天
 * （2026-12-21，Liora：私聊、角色私聊的時間設在過去，總結內文寫的日期卻是現實的當下）。
 *
 * 分天、存下來的 `MemoryFragment.date` 照舊是現實那天（記憶上存的日期本來就是現實的，想起來時才照時鐘換，
 * 見 utils/storyTimeMap.ts 的 storyDateLabel）；提示詞裡的「當前日期」（模板的 `${dateStr}`）和每則訊息前的時刻，
 * 照這條線故事的時鐘（utils/lineStoryTimeLoad.ts 的 lineMemoryWriteClock：見面的話照那場見面，其餘照私聊）。
 * 沒有時鐘＝原樣，送出去的字一字不差。
 */
import type { Message } from '../types';
import type { MemoryWriteClock } from './storyTimeMap';
import { getLocalDateKey } from './localDate';

export interface ArchiveDayView {
    /** 填進模板 `${dateStr}` 的日期：故事裡的那天（這一天的話跨了故事裡兩天就寫「A～B」） */
    dateText: string;
    /** 這一天的對話原文，每則的時刻照故事裡的 */
    rawLog: string;
    /** 這一天第一則在故事裡的時刻（牆上時間）：存下來的那一條記成 storyDate（utils/memoryFragmentDate.ts）；沒有時鐘＝沒有 */
    storyAt?: number;
}

export function archiveDayView(
    dayMsgs: Message[],
    realDateStr: string,
    clock: MemoryWriteClock | undefined,
    /** 一則訊息寫成一行（傳進來的訊息時間戳已經換成故事裡的時刻） */
    lineOf: (m: Message) => string,
): ArchiveDayView {
    if (!clock) return { dateText: realDateStr, rawLog: dayMsgs.map(lineOf).join('\n') };
    const story = dayMsgs.map(m => (m.timestamp > 0 ? { ...m, timestamp: clock.timeOf(m) } : m));
    const stamps = story.filter(m => m.timestamp > 0).map(m => m.timestamp);
    const keys = stamps.map(t => getLocalDateKey(new Date(t))).sort();
    const first = keys[0];
    const last = keys[keys.length - 1];
    const dateText = !first ? realDateStr : first === last ? first : `${first}～${last}`;
    const storyAt = stamps.length ? Math.min(...stamps) : undefined;
    return { dateText, rawLog: story.map(lineOf).join('\n'), ...(storyAt !== undefined ? { storyAt } : {}) };
}
