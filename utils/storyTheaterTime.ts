/**
 * 劇情的時間（plans/story-time.md）：跟陪伴同一套 DateStoryTime（真實／自定義 × 流動／靜止，或關閉）。
 *
 * - 存在 `StoryTheaterEntry.time`；**沒有＝關閉**（舊劇情照舊：提示詞不帶時間）。
 *   跟陪伴不同的是「真實＋流動」也存一份（不然分不出是沒設還是真實）。
 * - 時區、架空曆法照第一位演員（他的世界）。
 * - 真實時間陪伴寫進私聊的鏡像，時間戳照這個時鐘換算；某位演員另外填了記憶時間的，以他填的為準。
 */

import type { CharacterProfile, DateStoryTime, StoryTheaterEntry, WorldTimeline } from '../types';
import { clockFromTime, describeClockNote, formatStoryClock, type DateClock } from './dateStoryTime';
import { TIME_JUMP_RULE } from './timeJump';
import { charTimeZoneSource, resolveCharTimeZone, tzLabel } from './timezone';
import { calendarWallNow, formatCalendarClock, resolveCharCalendar } from './worldCalendar';

export const STORY_TIME_REAL: DateStoryTime = { source: 'real', flow: 'flowing' };

/** 新劇情的預設：真實時間陪伴跟著現實走，虛構劇場關著（要時間自己設起點） */
export const defaultStoryTheaterTime = (writesToCharacterMemory: boolean, now = Date.now()): DateStoryTime | undefined =>
    writesToCharacterMemory ? { ...STORY_TIME_REAL, anchorAt: now } : undefined;

/** 時區和曆法照誰：第一位演員 */
export const storyTimeOwner = (entry: Pick<StoryTheaterEntry, 'characterIds'>, characters: CharacterProfile[]): CharacterProfile | undefined =>
    entry.characterIds.map(id => characters.find(c => c.id === id)).find(Boolean);

export interface StoryTimeZoneInfo { tz?: string; timeline?: WorldTimeline }

export const storyTimeZoneOf = (owner: CharacterProfile | undefined): StoryTimeZoneInfo =>
    owner ? { tz: resolveCharTimeZone(owner), timeline: resolveCharCalendar(owner) } : {};

/** 這齣劇情的時鐘；關著（沒設、或選了關閉）回 null */
export function storyTheaterClock(
    entry: Pick<StoryTheaterEntry, 'time' | 'createdAt'>,
    zone: StoryTimeZoneInfo,
    realNow = Date.now(),
): DateClock | null {
    const time = entry.time;
    if (!time || time.source === 'off') return null;
    const anchored: DateStoryTime = { ...time, anchorAt: time.anchorAt ?? entry.createdAt };
    // 真實＋流動：clockFromTime 回 null（陪伴的預設），劇情這裡要的是「照現實報時」
    return clockFromTime(anchored, zone.tz, realNow, undefined, zone.timeline)
        ?? { now: realNow, frozen: false, custom: false, map: (ms: number) => ms };
}

/** 提示詞那一段：故事裡現在幾點；時鐘關著回空字串（提示詞一字不差） */
export const storyTimeNote = (clock: DateClock | null, zone: StoryTimeZoneInfo): string => {
    if (!clock) return '';
    const note = describeClockNote(clock);
    return `### 故事裡的時間\n故事裡現在是 ${formatStoryClock(clock, zone.tz, zone.timeline)}。${note}\n${TIME_JUMP_RULE}`;
};

/** 鏡像進私聊的時間：演員自己填了記憶時間＞劇情的時鐘＞現實 */
export const storyMemoryTimestamp = (
    entry: Pick<StoryTheaterEntry, 'characterMemoryDates' | 'createdAt'>,
    charId: string,
    realTimestamp: number,
    clock: DateClock | null,
): number => {
    const anchorText = entry.characterMemoryDates?.[charId];
    const storyAnchor = anchorText ? new Date(anchorText).getTime() : NaN;
    if (Number.isFinite(storyAnchor)) return storyAnchor + Math.max(0, realTimestamp - entry.createdAt);
    return clock ? clock.map(realTimestamp) : realTimestamp;
};

/**
 * 帶去陪伴時把時間帶過去：陪伴那場從同一刻接著走。
 * 時鐘關著不帶（陪伴照自己的設定）；真實＋流動就是真實；其他換成「自定義、從此刻的故事時間起」。
 */
export function bridgeStoryTime(clock: DateClock | null, zone: StoryTimeZoneInfo): DateStoryTime | undefined {
    if (!clock) return undefined;
    if (!clock.custom && !clock.frozen) return { ...STORY_TIME_REAL };
    return { source: 'custom', flow: clock.frozen ? 'frozen' : 'flowing', customStart: calendarWallNow(zone.tz, zone.timeline, clock.now) };
}

/**
 * 設定頁那行：現在照誰、哪個時區、那邊此刻幾點（2026-12-04 Liora：看不出自定義的時間是誰那邊的）。
 * `hint` 是要提醒的事（還沒選演員、角色沒設時區）。
 */
export function describeStoryTimeZone(owner: CharacterProfile | undefined, realNow = Date.now()): { line: string; hint?: string } {
    if (!owner) return {
        line: '還沒選演員：先照這台手機的時區。',
        hint: '先選好演員再設時間，自定義的時間才會是 TA 那邊的；已經填好的時間不會跟著換。',
    };
    const source = charTimeZoneSource(owner);
    const zone = storyTimeZoneOf(owner);
    const nowThere = formatCalendarClock(realNow, zone.tz, zone.timeline);
    if (source === 'fictional') return { line: `照「${owner.name}」所在世界的曆法（架空，不看時區）：那邊現在是 ${nowThere}。` };
    const where = zone.tz ? tzLabel(zone.tz) : '這台手機的時區';
    const from = source === 'own' ? 'TA 自己設的時區' : source === 'world' ? '跟著 TA 所在的世界' : 'TA 沒設時區';
    return {
        line: `照「${owner.name}」那邊：${where}（${from}），那邊現在是 ${nowThere}。`,
        ...(source === 'device' ? { hint: `要照 ${owner.name} 那邊的時間，到角色頁開「自訂時區」或設 TA 所在世界的時區（所在城市只管天氣，不改時區）。` } : {}),
    };
}
