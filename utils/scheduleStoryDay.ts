/**
 * 日程生成照私聊的時鐘（2026-12-16 Liora：私聊停在 12/4，日程卻照現實的 12/16 寫，
 * 意識流裡的「十天沒說話」每一輪都帶進私聊、情緒評估和心聲）。
 *
 * 日程的日期 key 照舊是真實日子（存、查、行事曆都照它），只有給模型看的「這天是哪天」換成故事裡的日子：
 * 拿那天跟現在同一個時刻照時鐘換過去，看落在故事裡哪天，差幾天就是 shift。
 * 時間停著時每一天都落在停住的那天；自定義＋流動照錨點平移；跳過時間照跳過之後的。
 * 一週一起排時整批用第一天的 shift（連續幾天、不會撞在同一天），模型回的日期再照它換回真實日子。
 * 沒設時間（真實＋流動）shift 是 0，提示詞一字不差。
 */
import type { DateClock } from './dateStoryTime';
import { getLocalDateKey } from './localDate';
import { nowInTimeZone } from './timezone';
import { addDaysKey } from './amsgScheduleJob';

const DAY = 86_400_000;

const keyUtc = (key: string): number => Date.UTC(Number(key.slice(0, 4)), Number(key.slice(5, 7)) - 1, Number(key.slice(8, 10)));

/** 兩個 'YYYY-MM-DD' 差幾天（to − from） */
export const daysBetweenKeys = (from: string, to: string): number => Math.round((keyUtc(to) - keyUtc(from)) / DAY);

/** 真實的這天在故事裡差幾天；沒時鐘或時間關著回 0 */
export const scheduleStoryShift = (
    clock: Pick<DateClock, 'map' | 'off'> | null | undefined,
    tz: string | undefined,
    realDateKey: string,
    realNow: number,
): number => {
    if (!clock || clock.off) return 0;
    const realToday = getLocalDateKey(nowInTimeZone(tz, new Date(realNow)));
    const story = clock.map(realNow + daysBetweenKeys(realToday, realDateKey) * DAY);
    if (!Number.isFinite(story)) return 0;
    return daysBetweenKeys(realDateKey, getLocalDateKey(nowInTimeZone(tz, new Date(story))));
};

/** 照 shift 換日期：真實 → 故事（toStory）、故事 → 真實（toReal）；shift 0 原樣 */
export const storyDayLabels = (shift: number) => ({
    toStory: (key: string): string => (shift ? addDaysKey(key, shift) : key),
    toReal: (key: string): string => (shift ? addDaysKey(key, -shift) : key),
});
