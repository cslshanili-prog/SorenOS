/**
 * 電話的「現在」跟著這條線的私聊時鐘（plans/time-system.md：電話跟私聊同一把尺）。
 *
 * 私聊設了自定義、靜止或跳過時間，電話裡角色說的現在幾點、記錄的時間戳、隔了多久、記憶的日期都照私聊的時鐘；
 * 時間感知三檔照角色卡（不知道＝不報時間，粗略＝只有日期和早中晚）；架空曆法的世界照世界的日期寫、不報現實的節日。
 * 私聊照現實走（沒有時鐘）、時間感知精確、沒有自訂時區與曆法的角色，送出去的字跟以前一字不差。
 */
import type { CharacterProfile, WorldTimeline } from '../types';
import { makeChatClock, type DateClock } from './dateStoryTime';
import { dateStamp, resolveTimeAwareness, type TimeAwarenessLevel } from './timeAwareness';
import { resolveCharTimeZone } from './timezone';
import { calendarStamp, resolveCharCalendar } from './worldCalendar';
import type { CallTimeOptions } from './callPrompt';

export interface CallTime {
    /** 這條線的私聊時鐘；照現實走是 null */
    clock: DateClock | null;
    level: TimeAwarenessLevel;
    /** 角色那邊的時區（沒有＝設備的） */
    tz?: string;
    timeline?: WorldTimeline;
    /** 這一刻（現實） */
    realNow: number;
}

/** char 給這條線的樣子（CallApp 的 lineView），chatTime 才是這條線的 */
export const callTimeOf = (char: CharacterProfile, realNow = Date.now()): CallTime => ({
    clock: makeChatClock(char, realNow),
    level: resolveTimeAwareness(char),
    tz: resolveCharTimeZone(char),
    timeline: resolveCharCalendar(char),
    realNow,
});

/** 電話裡的「現在」：有時鐘照故事的，沒有照現實 */
export const callNow = (t: CallTime): number => t.clock?.now ?? t.realNow;

/** 【當前時間】那兩行要的東西（utils/callPrompt.ts 的 buildCallTimeContext） */
export const callPromptTimeOptions = (t: CallTime): CallTimeOptions => ({
    ...(t.clock ? { nowMs: t.clock.now } : {}),
    level: t.level,
    ...(t.timeline ? { timeline: t.timeline } : {}),
    // 私聊有時鐘時不報現實的節日（跟私聊的實時感知那段一樣）；故事裡的日子照日期自己知道
    ...(t.clock ? { noSpecialDates: true } : {}),
});

/**
 * 現場這句前面的時間戳（含結尾空格），跟歷史的時間戳同一種寫法：
 * 不知道時間的角色不標；時間停著不標（歷史也不標，標了只是同一個時刻）；粗略只標日期。
 * 照現實、精確、沒有自訂時區與曆法：照舊的寫法（toLocaleString）。
 */
export const callInputStamp = (t: CallTime): string => {
    if (t.level === 'none') return '';
    if (t.clock?.frozen) return '';
    const now = callNow(t);
    if (t.level === 'coarse') return `[${dateStamp(now, t.tz, t.timeline)}] `;
    if (!t.clock && !t.timeline && !t.tz) return `[${new Date(now).toLocaleString('zh-CN')}] `;
    return `[${calendarStamp(now, t.tz, t.timeline)}] `;
};
