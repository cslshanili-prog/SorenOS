/**
 * 神經鏈接「記憶」那一條（MemoryFragment）在故事裡是哪一天（2026-12-31，Liora：自訂時間的角色，
 * 檔案室照現實那天分組、內文卻寫故事裡的 12/4，想要能照故事的日子看、也能自己改）。
 *
 * - `date` 照舊是現實那天：「重新總結」照它找原文、月份資料夾、月度精煉與激活月份都照它，不動。
 * - `storyDate`（YYYY-MM-DD，公元）是故事裡那天：寫的時候照那條線的時鐘記，用戶也能在編輯框改；
 *   有它就照它，沒有就拿現實那天照這條線的時鐘換（跟提示詞「本月詳細記錄」原本那套同一把尺）。
 * - 給模型看時再照世界的曆法寫（utils/memoryCalendar.ts）；沒有 storyDate 的條目送出去的字一字不差。
 */

import type { MemoryFragment } from '../types';
import { memoryDayStamp, type MemoryCalendar } from './memoryCalendar';
import { storyAtFor, storyDateLabel, type StoryTimeMap } from './storyTimeMap';

const DAY_RE = /^(\d{4})[-/年](\d{1,2})[-/月](\d{1,2})日?$/;

const pad = (n: number) => String(n).padStart(2, '0');

/** 'YYYY-MM-DD'（容 2026/1/5、2026年1月5日）→ 正規的鍵；認不得回 undefined */
export function normalizeDayKey(text: string | null | undefined): string | undefined {
    const m = DAY_RE.exec((text || '').trim());
    if (!m) return undefined;
    const y = Number(m[1]), mo = Number(m[2]), d = Number(m[3]);
    if (mo < 1 || mo > 12 || d < 1 || d > 31) return undefined;
    return `${y}-${pad(mo)}-${pad(d)}`;
}

/** 照設備時區讀一個（牆上）時刻是哪天 */
export const wallDayKey = (wallMs: number): string => {
    const d = new Date(wallMs);
    return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
};

/** 那天中午（設備時區）的時刻：日期鍵換回時刻時用，避開換日線 */
const noonOf = (dayKey: string): number => {
    const [y, mo, d] = dayKey.split('-').map(Number);
    return new Date(y, mo - 1, d, 12).getTime();
};

/** 存的 storyDate 能不能用 */
export const fragmentOwnStoryDate = (m: Pick<MemoryFragment, 'storyDate'>): string | undefined => normalizeDayKey(m.storyDate);

/**
 * 這一條在故事裡是哪天（YYYY-MM-DD）：有 storyDate 照它；沒有就把現實那天中午照這條線的時鐘換
 * （`time` 是那條線的記憶時間，utils/dateStoryTime.ts 的 chatMemoryTime；沒有＝照現實）。
 * `date` 不是日期格式（舊的 unknown 之類）原樣回。
 */
export function fragmentStoryDay(m: Pick<MemoryFragment, 'date' | 'storyDate'>, time?: StoryTimeMap): string {
    const own = fragmentOwnStoryDate(m);
    if (own) return own;
    const real = normalizeDayKey(m.date);
    if (!real) return m.date;
    return time ? wallDayKey(storyAtFor(time)(noonOf(real))) : real;
}

/** 給模型看的日期（「本月詳細記錄」「詳細回憶」那幾行）：有 storyDate 照它、照世界的曆法寫；沒有照原本那套換 */
export function fragmentDateLabel(m: Pick<MemoryFragment, 'date' | 'storyDate'>, time: StoryTimeMap | undefined, calendar?: MemoryCalendar): string {
    const own = fragmentOwnStoryDate(m);
    if (own) return memoryDayStamp(noonOf(own), calendar);
    return storyDateLabel(m.date, time, calendar);
}

/** 檔案室的日期標題：架空曆法／年份寫法的世界照世界的寫；公元原樣 */
export function fragmentDayLabel(dayKey: string, calendar?: MemoryCalendar): string {
    const key = normalizeDayKey(dayKey);
    return key && calendar ? memoryDayStamp(noonOf(key), calendar) : dayKey;
}

/**
 * 編輯框存下的日期：跟照時鐘算出來的一樣就不存（之後改了時間設定還會跟著走）、不一樣才記成 storyDate。
 * `picked` 空的＝回到照時間設定算。
 */
export function withStoryDate(m: MemoryFragment, picked: string | null | undefined, computed: string): MemoryFragment {
    const key = normalizeDayKey(picked);
    const { storyDate: _old, ...rest } = m;
    if (!key || key === computed) return rest;
    return { ...rest, storyDate: key };
}

/**
 * 寫一條新的時，照那則訊息（或那條記憶）在故事裡的時刻記 storyDate。沒有時鐘（`storyWallMs` 沒給）不記＝一字不差；
 * 有時鐘就一定記（就算跟現實同一天）：之後改了時間設定，這條照寫的那一刻算、不跟著改。
 */
export function storyDateFields(storyWallMs: number | undefined): { storyDate?: string } {
    if (storyWallMs === undefined || !Number.isFinite(storyWallMs)) return {};
    return { storyDate: wallDayKey(storyWallMs) };
}
