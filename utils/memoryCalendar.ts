/**
 * 記憶上的日期照世界的曆法寫（2026-12-31，plans/time-system.md 第 9 節；Liora 2026-12-30「架空安排下一趴再改」）。
 *
 * 架空曆法的世界「現在是」寫「第三紀元 3019 年 3 月 25 日」，記憶宮殿的召回、核心上下文、整理時的行首時間卻還是公元
 * （現實那天）——模型看到的是兩套日子。這裡把記憶那邊「給模型看的日期」照角色所在世界的曆法寫：
 *
 * - 架空曆法：日子照時間線平移（`3019-03-25`、「第三紀元 3019 年 3 月 25 日」），跟記錄上的時間戳同一套。
 * - 年份寫法（民國、年號）：日期戳照舊公元（記錄上的戳也是公元），寫成字的日期換年份（「民國 20 年 3 月 25 日」），
 *   跟「現在是」那句同一個寫法。
 *
 * 進來的時刻都已經是記憶那頭的牆上時間（utils/storyTimeMap.ts 換過、照設備時區讀），這裡只換寫法、不碰時區；
 * 存的東西（createdAt、dateKey、storyDateKey、記事的故事日）一律照舊是公元，只有寫給模型看的字換。
 * 模型照這套寫回來的日期用 `memoryWorldYmdToStory` 換回公元。**沒有曆法時每個函式吐出來的字跟以前一字不差。**
 */
import type { WorldTimeline } from '../types';
import { getRegisteredCharacter } from './charNameRegistry';
import { getLocalDateKey, parseLocalDateKey } from './localDate';
import { DEFAULT_EPOCH_LABEL, formatEpochYear, resolveCharCalendar, timelineDeltaDays } from './worldCalendar';

export type MemoryCalendar = WorldTimeline | undefined;

/** 一個角色的記憶照哪套曆法寫：角色所在世界的架空曆法或年份寫法；沒有＝公元 */
export const memoryCalendarFor = (charId?: string | null): MemoryCalendar =>
    charId ? resolveCharCalendar(getRegisteredCharacter<{ groupId?: string }>(charId)) : undefined;

export interface CalendarYmd { year: number; month: number; day: number }

const DAY_MS = 86_400_000;
const pad = (n: number) => String(n).padStart(2, '0');

/** UTC 的那天（年份小於 100 也照字面，不被 Date.UTC 當成 19xx） */
const utcDay = (y: number, m: number, d: number): Date => {
    const dt = new Date(0);
    dt.setUTCFullYear(y, m - 1, d);
    return dt;
};

const shiftYmd = (ymd: CalendarYmd, days: number): CalendarYmd => {
    if (!days) return ymd;
    const s = new Date(utcDay(ymd.year, ymd.month, ymd.day).getTime() + days * DAY_MS);
    return { year: s.getUTCFullYear(), month: s.getUTCMonth() + 1, day: s.getUTCDate() };
};

/** 平移幾天（年份寫法、沒曆法是 0） */
export const memoryCalendarShift = (calendar: MemoryCalendar): number => (calendar ? timelineDeltaDays(calendar) : 0);

/** 公元的那天 → 這套曆法的年月日（架空平移；年份寫法不動，只在寫成字時換年份） */
export const memoryWorldYmd = (ymd: CalendarYmd, calendar: MemoryCalendar): CalendarYmd => shiftYmd(ymd, memoryCalendarShift(calendar));

/** 照這套曆法寫的年月日（模型照行首寫回來的 date）→ 公元的那天 */
export const memoryWorldYmdToStory = (ymd: CalendarYmd, calendar: MemoryCalendar): CalendarYmd => shiftYmd(ymd, -memoryCalendarShift(calendar));

const ymdOfMs = (wallMs: number): CalendarYmd => {
    const d = new Date(wallMs);
    return { year: d.getFullYear(), month: d.getMonth() + 1, day: d.getDate() };
};

const ymdOfKey = (key: string): CalendarYmd | null => {
    const d = parseLocalDateKey(key);
    return d ? { year: d.getFullYear(), month: d.getMonth() + 1, day: d.getDate() } : null;
};

const stampOf = (p: CalendarYmd) => `${p.year}-${pad(p.month)}-${pad(p.day)}`;
const textOf = (p: CalendarYmd, calendar: MemoryCalendar) => (calendar
    ? `${formatEpochYear(calendar, p.year)} ${p.month} 月 ${p.day} 日`
    : `${p.year}年${p.month}月${p.day}日`);

/** 寫成字的日期：「2026年11月17日」／「第三紀元 3019 年 3 月 25 日」／「民國 20 年 3 月 25 日」 */
export const memoryDateText = (wallMs: number, calendar: MemoryCalendar): string =>
    textOf(memoryWorldYmd(ymdOfMs(wallMs), calendar), calendar);

/** 同一年裡的第二個日子（「～11月20日」）：「11月20日」／「3 月 20 日」 */
export const memoryMonthDayText = (wallMs: number, calendar: MemoryCalendar): string => {
    const p = memoryWorldYmd(ymdOfMs(wallMs), calendar);
    return calendar ? `${p.month} 月 ${p.day} 日` : `${p.month}月${p.day}日`;
};

/** 兩個時刻在這套曆法裡是不是同一年 */
export const memorySameYear = (a: number, b: number, calendar: MemoryCalendar): boolean =>
    memoryWorldYmd(ymdOfMs(a), calendar).year === memoryWorldYmd(ymdOfMs(b), calendar).year;

/** 日期戳 `2026-11-17`／`3019-03-25`（年份寫法照舊公元，跟記錄上的戳一樣） */
export const memoryDayStamp = (wallMs: number, calendar: MemoryCalendar): string =>
    calendar ? stampOf(memoryWorldYmd(ymdOfMs(wallMs), calendar)) : getLocalDateKey(new Date(wallMs));

/** 時間戳 `2026-11-17 14:16`（行首、場景時間） */
export const memoryClockStamp = (wallMs: number, calendar: MemoryCalendar): string => {
    const d = new Date(wallMs);
    return `${memoryDayStamp(wallMs, calendar)} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
};

/** 公元的日期鍵（'2026-11-17'）寫成字；看不懂回 null */
export const memoryKeyText = (key: string, calendar: MemoryCalendar): string | null => {
    const p = ymdOfKey(key);
    return p ? textOf(memoryWorldYmd(p, calendar), calendar) : null;
};

/** 公元的日期鍵換成這套曆法的戳；看不懂原樣回 */
export const memoryKeyStamp = (key: string, calendar: MemoryCalendar): string => {
    if (!calendar) return key;
    const p = ymdOfKey(key);
    return p ? stampOf(memoryWorldYmd(p, calendar)) : key;
};

/** 公元的日期鍵那天在這套曆法的年月日；看不懂回 null */
export const memoryKeyWorldYmd = (key: string, calendar: MemoryCalendar): CalendarYmd | null => {
    const p = ymdOfKey(key);
    return p ? memoryWorldYmd(p, calendar) : null;
};

/** 這套曆法的某一年寫成字（「去年」的標籤）：「2025年」／「第三紀元 3018 年」／「民國 19 年」 */
export const memoryYearText = (worldYear: number, calendar: MemoryCalendar): string =>
    calendar ? formatEpochYear(calendar, worldYear) : `${worldYear}年`;

/** 這套曆法的某個月寫成字（「上個月」的標籤）：「2026年10月」／「第三紀元 3019 年 2 月」 */
export const memoryMonthText = (worldYear: number, month: number, calendar: MemoryCalendar): string =>
    calendar ? `${formatEpochYear(calendar, worldYear)} ${month} 月` : `${worldYear}年${month}月`;

/** 公元的月份鍵（'2026-11'）換成這套曆法的戳（取那個月 15 號換）；看不懂原樣回 */
export const memoryMonthStamp = (year: number, month: number, calendar: MemoryCalendar): string => {
    const p = memoryWorldYmd({ year, month, day: 15 }, calendar);
    return `${p.year}-${pad(p.month)}`;
};

/**
 * 說到日子時的年份寫法（「民國 20 年」「第三紀元 3019 年」）換成照這套曆法的數字年「20年」→ 公元「1931年」、
 * 「第三紀元 3019 年」→「3019年」，讓照日期找的召回讀得懂（dateResolver.ts）。沒曆法原樣回。
 */
export const normalizeEpochYears = (text: string, calendar: MemoryCalendar): string => {
    if (!calendar) return text;
    // 跟 formatEpochYear 同一份寫法：沒填用預設；沒有 {年} 的年份接在後面
    const label = (calendar.epochLabel || '').trim() || DEFAULT_EPOCH_LABEL;
    const at = label.indexOf('{年}');
    const esc = (s: string) => s.trim().replace(/\s+/g, '').split('').map(c => c.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('\\s*');
    const head = esc(at < 0 ? label : label.slice(0, at));
    const tail = (at < 0 ? '' : esc(label.slice(at + 3))) || '年?';
    if (!head) return text;
    const re = new RegExp(`${head}\\s*(\\d{1,6})\\s*${tail}`, 'gu');
    return text.replace(re, (_all, num: string) => {
        const n = Number(num);
        if (calendar.kind === 'era') {
            const start = Number(calendar.eraStart);
            return Number.isFinite(start) && n >= 1 ? `${start + n - 1}年` : `${n}年`;
        }
        return `${n}年`;
    });
};
