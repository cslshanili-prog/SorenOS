/**
 * 世界的自定義時間（2026-12-30，Liora：網友玩民國、某個年份的卡，只能每個角色一個一個調；plans/time-system.md 第 8 節）。
 *
 * 神經鏈接「世界與分組」的曆法多一個「自定義」：世界設一個「現在是」（流動或靜止，可以跳轉），存在 `CharacterGroup.time`。
 * 世界裡**沒自己設時間的聊天都跟著它**——私聊的時鐘一律從 `lineChatTime` 拿設定，記憶日期、日程、情緒褪色、
 * 群聊、角色私聊、見面、電話、主動消息本來就照私聊的時鐘，自然跟上。
 *
 * - 「現在是」照世界的時區填（世界那格沒設照設備）。全世界是同一刻：成員自己設了時區的，起點換成那邊的牆上時間
 *   （上海晚上八點＝巴黎下午一點），跳轉本來就是絕對時刻不用換
 * - 跟著世界＝私聊沒設（`chatTime` 沒有）、或設成「真實＋流動」又沒帶 `own`（以前撤回跳轉留下的空殼也算跟著）
 * - 這條聊天自己設：`chatTime` 有內容；要自己照現實走帶 `own: true`
 * - 某條聊天自己跳時間（見面裡跳、聊天設定按跳轉）＝從世界那份抄一份再跳，從此這條自己設（世界和其他人不動）；
 *   跳轉都撤回、剩下的跟世界那份一樣時收回成跟著世界（`settleLineChatTime`）
 * - 架空曆法的世界不看這個（二選一）；世界沒設時間時一切照舊、一字不差
 */

import type { CharacterProfile, DateStoryTime } from '../types';
import { getWorld, type WorldRegistryEntry } from './charNameRegistry';
import { nowInTimeZone, resolveCharTimeZone, wallClockToTimestamp } from './timezone';

/** 讀私聊時間設定要的那幾格（線的樣子；groupId 找世界、時區換算起點） */
export type LineTimeChar = Pick<CharacterProfile, 'chatTime' | 'groupId' | 'customTimezoneEnabled' | 'customTimezone'> & { id?: string };

type WorldLike = Pick<WorldRegistryEntry, 'time' | 'timezone' | 'timeline'> | null | undefined;

const pad = (n: number) => String(n).padStart(2, '0');
const wallText = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;

/** 架空曆法的世界（填好對應點才算） */
const isFictionalWorld = (world: WorldLike): boolean => !!(world?.timeline?.anchorReal && world.timeline.anchorWorld);

/** 世界的自定義時間：設了「現在是」才有；架空曆法的世界不算 */
export const worldTimeOf = (world: WorldLike): DateStoryTime | undefined => {
    if (!world || isFictionalWorld(world)) return undefined;
    const time = world.time as DateStoryTime | undefined;
    return time && time.source === 'custom' ? time : undefined;
};

/** 世界的「現在是」照哪個時區填、照哪個時區讀：世界的時區，沒設照設備（undefined） */
export const worldTimeTz = (world: Pick<WorldRegistryEntry, 'timezone'> | null | undefined): string | undefined => world?.timezone || undefined;

const deviceTz = (): string => {
    try { return Intl.DateTimeFormat().resolvedOptions().timeZone; } catch { return ''; }
};
const sameTz = (a?: string, b?: string): boolean => (a || deviceTz()) === (b || deviceTz());

/**
 * 世界的時間設定換成某位成員那邊的：起點是牆上時間，從世界的時區換到成員的時區（同一刻）；
 * 跳轉是絕對時刻不用換。時區一樣原樣回傳。
 */
export const worldTimeForTz = (time: DateStoryTime, worldTz: string | undefined, memberTz: string | undefined): DateStoryTime => {
    if (!time.customStart || sameTz(worldTz, memberTz)) return time;
    const at = wallClockToTimestamp(time.customStart, worldTz);
    if (!Number.isFinite(at)) return time;
    return { ...time, customStart: wallText(nowInTimeZone(memberTz, new Date(at))) };
};

/** 這條聊天自己設了時間（世界設了時間時才有分別）：有內容，或明說自己照現實走 */
export const hasOwnChatTime = (time: DateStoryTime | null | undefined): boolean => {
    if (!time) return false;
    if (time.own === true || time.source !== 'real' || time.flow === 'frozen') return true;
    return (time.jumps ?? []).length > 0;
};

/** 世界那份換成這條線的樣子（照這位的時區）；世界沒設回 undefined */
export const worldChatTimeFor = (char: LineTimeChar): DateStoryTime | undefined => {
    const world = getWorld(char.groupId);
    const time = worldTimeOf(world);
    if (!time) return undefined;
    return worldTimeForTz(time, worldTimeTz(world), resolveCharTimeZone(char as CharacterProfile));
};

/**
 * 這條私聊線的時間設定：自己設了照自己的，沒設跟著世界的自定義時間；世界沒設時就是 `chatTime` 本身（一字不差）。
 * **私聊的時鐘一律從這裡拿**（makeChatClock 等），寫跳轉也從這份抄（不然跟著世界的線一跳就掉回現實）。
 */
export const lineChatTime = (char: LineTimeChar): DateStoryTime | undefined => {
    const own = char.chatTime ?? undefined;
    if (hasOwnChatTime(own)) return own;
    return worldChatTimeFor(char) ?? own;
};

/**
 * 同 `lineChatTime`，成員那邊的時區自己給。判斷「這天在不在旅行」要用原本那邊的時區
 * （utils/scheduleStoryDay.ts 的 charTripDayKey），不能再問 resolveCharTimeZone，不然會繞回自己。
 */
export const lineChatTimeInTz = (char: LineTimeChar, memberTz: string | undefined): DateStoryTime | undefined => {
    const own = char.chatTime ?? undefined;
    if (hasOwnChatTime(own)) return own;
    const world = getWorld(char.groupId);
    const time = worldTimeOf(world);
    return time ? worldTimeForTz(time, worldTimeTz(world), memberTz) : own;
};

/** 這條聊天現在跟著世界的時間走 */
export const followsWorldTime = (char: LineTimeChar): boolean =>
    !hasOwnChatTime(char.chatTime) && !!worldTimeOf(getWorld(char.groupId));

/** 這位所在的世界設了自定義時間（聊天設定要給「跟著世界／自己設」） */
export const charWorldTime = (char: Pick<CharacterProfile, 'groupId'>): { worldId: string; name: string; time: DateStoryTime; tz?: string } | null => {
    const world = getWorld(char.groupId);
    const time = worldTimeOf(world);
    return world && time ? { worldId: world.id, name: world.name || '', time, tz: worldTimeTz(world) } : null;
};

/** 照內容比（鍵的順序不算、own 不算） */
const canon = (v: unknown): unknown => {
    if (Array.isArray(v)) return v.map(canon);
    if (v && typeof v === 'object') {
        const out: Record<string, unknown> = {};
        for (const k of Object.keys(v as object).sort()) {
            const x = (v as Record<string, unknown>)[k];
            if (x !== undefined) out[k] = canon(x);
        }
        return out;
    }
    return v;
};
const sameTime = (a: DateStoryTime, b: DateStoryTime): boolean => {
    const strip = ({ own: _own, ...rest }: DateStoryTime) => rest;
    return JSON.stringify(canon(strip(a))) === JSON.stringify(canon(strip(b)));
};

/**
 * 撤回跳轉之後要寫回的私聊設定：剩下的跟世界那份一模一樣（從世界抄來跳、跳轉又都撤回了）就收回成跟著世界。
 * 世界沒設、或還有自己的東西照原樣。
 */
export const settleLineChatTime = (char: LineTimeChar, next: DateStoryTime | undefined): DateStoryTime | undefined => {
    if (!next || next.own === true) return next;
    const world = worldChatTimeFor(char);
    if (!world) return next;
    return sameTime(next, world) ? undefined : next;
};

/** 世界裡自己設了時間的線（世界頁「改回跟著世界」用）：給線的樣子（主線、別條線都算） */
export const linesWithOwnTime = <C extends LineTimeChar>(lines: readonly C[]): C[] =>
    lines.filter(c => hasOwnChatTime(c.chatTime));
