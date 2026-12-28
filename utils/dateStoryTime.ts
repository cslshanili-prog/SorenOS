/**
 * 見面線下故事的時間（plans/offline-date-redesign.md 第 5 項）。跟著故事走（DateStory.time）；
 * 還沒開始故事時設的存在角色上（dateNextStoryTime），開新故事時帶進去，跟劇情大綱一樣。
 *
 * 時間來源還有第三種「關閉」（2026-11-17 併掉舊的「線下時間感知」開關）：提示詞不帶時間、記錄不標時間戳，純架空。
 *
 * |        | 流動 | 靜止 |
 * |--------|------|------|
 * | 真實   | 現狀：跟著角色時區的現實時間 | 定格在設定那一刻（開新故事時就是故事開始那一刻） |
 * | 自定義 | 從填的時間起，跟著現實經過的時間往前走（Liora 定的 A） | 停在填的時間 |
 *
 * 填的時間是角色那邊的牆上時間（docs/character-timezone.md：給角色看的時間一律按角色時區）。
 * 「真實＋流動」就是原本的樣子，什麼都不改；其餘三種在提示詞裡換掉「現在幾點」，
 * 這場故事的訊息時間也照同一個鐘換算，不然模型看到的記錄時間跟「現在」對不上。
 */

import type { CharacterProfile, DateStory, DateStoryTime, Message, WorldTimeline } from '../types';
import { isDeviceTimeZone, resolveCharTimeZone, tsInTimeZone } from './timezone';
import { calendarWallNow, formatCalendarClock, resolveCharCalendar, worldWallClockToTimestamp } from './worldCalendar';
import { activeJump, jumpsOf, segmentedMap } from './timeJump';
import type { StoryTimeMap } from './storyTimeMap';

export const isDefaultStoryTime = (time: DateStoryTime | undefined | null): boolean =>
    !time || (time.source === 'real' && time.flow !== 'frozen' && !jumpsOf(time).length);

/** 見面的時間關著（純架空）：時間來源選了「關閉」，或舊的 dateTimeAwarenessEnabled 還是 false */
export const isStoryTimeOff = (char: Pick<CharacterProfile, 'dateTimeAwarenessEnabled' | 'dateNextStoryTime' | 'chatTime'>, story: Pick<DateStory, 'time'> | null | undefined): boolean =>
    ((story ? story.time : char.dateNextStoryTime) ?? char.chatTime)?.source === 'off' || char.dateTimeAwarenessEnabled === false;

/** 這場故事的時鐘：把現實時刻換成故事裡的時刻 */
export interface DateClock {
    /** 故事裡的「現在」（絕對時間戳，照角色時區格式化） */
    now: number;
    /** 時間停著不走 */
    frozen: boolean;
    /** 自定義的時間（不是現實） */
    custom: boolean;
    /** 這場故事的 id：只有這場的訊息時間要換 */
    storyId?: string;
    /** 現實時刻 → 故事時刻 */
    map: (realMs: number) => number;
    /** 時間關著（來源「關閉」，取代舊的線下時間感知開關）：提示詞不帶時間、記錄不標時間戳。此時 now 就是現實、map 是原樣 */
    off?: boolean;
    /** 這把鐘照哪個時區讀（角色的；沒有＝跟著設備）。故事時刻是絕對的時間戳，聊天照這個時區寫成幾月幾日幾點 */
    tz?: string;
}

/** 有在走的故事時鐘（關著的不算）：提示詞裡「故事裡的時間」那幾句用這個判斷 */
export const storyClock = (clock: DateClock | null | undefined): DateClock | null => (clock && !clock.off ? clock : null);
/** 見面要不要帶時間：時鐘關著就不帶（舊的 dateTimeAwarenessEnabled === false 在 makeDateClock 裡已經算成關著） */
export const isDateTimeOn = (clock: DateClock | null | undefined): boolean => !clock?.off;

/**
 * 生效的時間設定：進行中的故事用自己的，還沒開始就用角色身上那份；兩個都沒設就跟著私聊的時鐘
 * （plans/time-system.md 第 6 節：見面沒設就跟私聊走，少設一次；見面自己設了以自己的為準）
 */
export const effectiveStoryTime = (char: CharacterProfile, story: DateStory | null | undefined): DateStoryTime | undefined =>
    (story ? story.time : char.dateNextStoryTime) ?? char.chatTime;

/** 見面有沒有自己設時間（沒有就是跟著私聊） */
export const storyTimeIsOwn = (char: CharacterProfile, story: DateStory | null | undefined): boolean =>
    !!(story ? story.time : char.dateNextStoryTime);

/** 一份時間設定 → 時鐘（見面和私聊共用）；預設（真實＋流動）回 null */
export const clockFromTime = (time: DateStoryTime | undefined, tz: string | undefined, realNow: number, storyId?: string, timeline?: WorldTimeline): DateClock | null => {
    if (time?.source === 'off') {
        return { now: realNow, frozen: false, custom: false, storyId, map: (realMs: number) => realMs, off: true };
    }
    if (isDefaultStoryTime(time)) return null;
    const anchor = time!.anchorAt ?? realNow;
    const frozen = time!.flow === 'frozen';
    // 時間跳轉（utils/timeJump.ts）：之前的記錄照原本的時鐘，跳過之後照跳到的時刻
    const jumps = jumpsOf(time);
    let base = anchor;
    let plain = time!.source === 'real' && !frozen;
    if (time!.source === 'custom') {
        // 架空曆法的世界：填的是世界的日期，先換回現實（utils/worldCalendar.ts）
        const custom = time!.customStart ? worldWallClockToTimestamp(time!.customStart, tz, timeline) : NaN;
        // 自定義沒填或填壞了：當成真實
        if (!Number.isFinite(custom)) {
            if (!frozen) plain = true;
        } else {
            base = custom;
        }
    }
    if (plain && !jumps.length) return null;
    const baseMap = (realMs: number) => (plain ? realMs : frozen ? base : base + (realMs - anchor));
    const map = jumps.length ? segmentedMap(baseMap, time!.anchorAt, jumps) : baseMap;
    // 靜止看這一刻落在哪一段；跳過之後就算故事裡的時間，設定頁切回現實的那一段（kind: 'real'）不算
    const now = map(realNow);
    const seg = activeJump(time, realNow);
    const segmentFrozen = seg ? seg.frozen : frozen;
    const custom = seg ? seg.kind !== 'real' : time!.source === 'custom';
    return { now, frozen: segmentFrozen, custom, storyId, map, ...(tz ? { tz } : {}) };
};

/**
 * 記憶那邊的日期照這把鐘的時區讀（2026-12-28，Liora：角色在舊金山、自定義 12/12，寫進宮殿成了 12/13）。
 * 故事時刻是絕對的時間戳，聊天照角色時區寫成「12/12 20:00」；記憶那一整套（行首時間、場景、存前補日期、
 * 召回的日期、記事的故事日）都用設備的時區排日期，台北看舊金山晚上已經是隔天。這裡把故事時刻換成
 * 「照設備讀出來正好是這把鐘那個時區牆上時間」的時刻（`tsInTimeZone`，聊天記錄的時間戳也是這樣換），
 * 記憶那邊不用改讀法。角色沒設時區、或跟設備同一個時區時一字不差。
 */
export const clockWall = (clock: Pick<DateClock, 'tz'> | null | undefined) =>
    (storyMs: number): number => tsInTimeZone(storyMs, clock?.tz);

/** 寫進記憶時用的那把尺（現實時刻 → 照這把鐘的時區讀的牆上時間）；沒有時鐘或時間關著回 undefined */
export const clockWallMap = (clock: DateClock | null | undefined): ((realMs: number) => number) | undefined => {
    if (!clock || clock.off) return undefined;
    const wall = clockWall(clock);
    return (realMs: number) => wall(clock.map(realMs));
};

/**
 * 照現實的角色在跟設備不同的時區（2026-12-28 第二件，Liora：「照現實時間的角色就按照他的時區比較合理」）：
 * 時間沒設、記憶那邊照角色那邊的牆上時間讀日期（跟聊天記錄的時間戳同一套，`tsInTimeZone`）。
 * 角色沒有時區、或跟設備同一個時區回 undefined＝照現實、一字不差。
 */
export const tzWallMap = (tz: string | undefined): ((realMs: number) => number) | undefined =>
    !tz || isDeviceTimeZone(tz) ? undefined : (realMs: number) => tsInTimeZone(realMs, tz);

/**
 * 記憶用的那把尺：有在走的時鐘照時鐘（clockWallMap）；沒有時鐘或時間關著，照 `tz`（角色那邊）的牆上時間。
 * 都不用換回 undefined。
 */
export const memoryWallMap = (clock: DateClock | null | undefined, tz: string | undefined): ((realMs: number) => number) | undefined =>
    clockWallMap(clock) ?? tzWallMap(clock?.tz ?? tz);

/**
 * 記憶的日期、心聲的「上一次」照這個時鐘說（utils/storyTimeMap.ts）：跟聊天記錄的時間戳同一個 map，
 * 時間停著時以前的事都在停住的那一刻（2026-12-16 Liora：照現實間隔往回推會把十幾個小時前的事說成十天前）。
 * 沒有時鐘或時間關著：給了 `tz`（角色那邊的時區）又跟設備不同，照那邊的牆上時間（tzWallMap）；
 * 不然回 undefined＝照現實、一字不差。
 */
export const memoryTimeOf = (clock: DateClock | null | undefined, tz?: string, realNow = Date.now()): StoryTimeMap | undefined => {
    if (clock && !clock.off) return { now: clockWall(clock)(clock.now), at: clockWallMap(clock)! };
    const wall = tzWallMap(tz);
    return wall ? { now: wall(clock ? clock.now : realNow), at: wall } : undefined;
};

/** 私聊這條線的時鐘換算記憶的日期（char 給線上的樣子）；照現實的角色在別的時區照那邊的日期 */
export const chatMemoryTime = (char: Pick<CharacterProfile, 'chatTime' | 'customTimezoneEnabled' | 'customTimezone'>, realNow = Date.now()): StoryTimeMap | undefined =>
    memoryTimeOf(makeChatClock(char, realNow), resolveCharTimeZone(char as CharacterProfile, new Date(realNow)), realNow);

/** 預設（真實＋流動）回 null：呼叫端照原本的路走 */
export const makeDateClock = (
    char: CharacterProfile,
    story: DateStory | null | undefined,
    realNow = Date.now(),
): DateClock | null => {
    if (isStoryTimeOff(char, story)) {
        return { now: realNow, frozen: false, custom: false, storyId: story?.id, map: (realMs: number) => realMs, off: true };
    }
    return clockFromTime(effectiveStoryTime(char, story), resolveCharTimeZone(char), realNow, story?.id, resolveCharCalendar(char));
};

/**
 * 私聊這條線的時鐘（plans/time-system.md 第 2b 節）：讀 char.chatTime，預設回 null。
 * 私聊沒有「關閉」那檔（要角色沒時間概念是角色卡的時間感知「不知道」），存成 off 也當真實。
 */
export const makeChatClock = (char: Pick<CharacterProfile, 'chatTime' | 'customTimezoneEnabled' | 'customTimezone'>, realNow = Date.now()): DateClock | null => {
    const time = char.chatTime;
    if (!time || time.source === 'off') return null;
    return clockFromTime(time, resolveCharTimeZone(char as CharacterProfile), realNow, undefined, resolveCharCalendar(char as CharacterProfile));
};

/**
 * 私聊歷史照時鐘換算，「距離上次多久」照換算後的算；靜止的話每則都會變成同一個時刻，標了只是噪音，改成不標、也不算距離。
 * 帶了這條線的故事時間線（utils/lineStoryTime.ts）就照它一則一則放：見面裡說的話照那場見面的時間，其餘照私聊的時鐘；
 * 沒帶就整條線一把尺。
 */
export const chatHistoryTimeOptions = (
    clock: DateClock | null,
    line?: { at: (m: Message) => number } | null,
): { mapTimestamp?: (ts: number) => number; mapMessageTime?: (m: Message) => number; showTimestamps?: boolean; skipTimeGapHint?: boolean } => {
    if (!clock || clock.off) return {};
    if (clock.frozen) return { showTimestamps: false, skipTimeGapHint: true };
    return line ? { mapMessageTime: line.at } : { mapTimestamp: clock.map };
};

/**
 * 這場故事的訊息換成故事時間（別場、聊天的不動）。
 * 「距離上次多久」和「哪些訊息標時間」交給 buildMessageHistory 的選項（見 historyTimeOptions），
 * 不再借角色的 timeAwarenessEnabled 開關：那個開關現在一關就連時間戳都不給，借了會把故事時間一起拿掉。
 */
export const applyClockToHistory = (messages: Message[], char: CharacterProfile, clock: DateClock | null): { messages: Message[]; char: CharacterProfile } => {
    if (!clock || clock.off) return { messages, char };
    return {
        messages: messages.map(message => (clock.storyId && message.metadata?.dateStoryId === clock.storyId && typeof message.timestamp === 'number'
            ? { ...message, timestamp: clock.map(message.timestamp) }
            : message)),
        char,
    };
};

/**
 * 見面歷史給 buildMessageHistory 的時間選項：
 * - 線下時間感知關掉：一則都不標、不算距離上次多久（純架空，以前戳還在，模型照樣對得出日期）
 * - 自定義時鐘：只有這場故事的訊息標（已換成故事時間）；聊天記錄、上一場的是另一把尺，不標
 *   （2026-11-17 Liora 實測：設了凌晨三點，模型照著幾十個真實時間戳寫成上個月傍晚）
 * - 真實時鐘（流動或靜止）：照舊都標，只是不算距離上次多久
 */
export const historyTimeOptions = (char: CharacterProfile, clock: DateClock | null): { showTimestamps: boolean | ((m: Message) => boolean); skipTimeGapHint: boolean } => {
    if (clock?.off || char.dateTimeAwarenessEnabled === false) return { showTimestamps: false, skipTimeGapHint: true };
    if (!clock) return { showTimestamps: true, skipTimeGapHint: false };
    return {
        showTimestamps: clock.custom ? (m: Message) => !!clock.storyId && m.metadata?.dateStoryId === clock.storyId : true,
        skipTimeGapHint: true,
    };
};

/** 給模型看的一句：故事裡現在幾點 */
export const describeClockNote = (clock: DateClock): string =>
    [clock.custom ? '這是故事裡的時間，跟現實不同；記錄裡標了時間的都是故事裡的時間。' : '',
        clock.frozen ? '時間停在這一刻，不會往前走。' : ''].filter(Boolean).join('');

/** 每輪貼在用戶那句後面的一小句：故事裡現在幾點（放在最末尾，離生成最近，模型才不會跟著記錄裡的舊時間走） */
export const clockTurnNote = (clock: DateClock, tz?: string, timeline?: WorldTimeline): string => `故事裡現在是 ${formatStoryClock(clock, tz, timeline)}。`;

/** 私聊是故事時間線（自定義、靜止或跳過過）：見面往前走時私聊跟著（utils/timeJumpRun.ts）；照現實走的不拉離現實 */
export const chatHasStoryTime = (char: Pick<CharacterProfile, 'chatTime'>, realNow = Date.now()): boolean => {
    const chat = char.chatTime;
    return !!chat && chat.source !== 'off' && !isDefaultStoryTime(chat) && !followsRealNow(chat, realNow);
};

/**
 * 這一刻照現實走（真實＋流動）：在時間設定裡切回真實之後，之前的段還留著（以前的訊息照原本的時間），
 * 但已經不是故事時間線了（utils/timeModeEdit.ts）。時區和曆法不影響這個判斷。
 */
export const followsRealNow = (time: DateStoryTime | null | undefined, realNow = Date.now()): boolean => {
    if (!time || time.source === 'off') return !time;
    const clock = clockFromTime(time, undefined, realNow);
    return !clock || (!clock.custom && !clock.frozen);
};

/**
 * 一場故事收回去（直接見面沒開口就走）：它的時間設定原樣還給下一場（起算點、跳轉不帶）。
 * 角色身上另外設了下一場的就用角色的；真實＋流動就沒什麼好留的。
 */
export const storyTimeDraftBack = (char: Pick<CharacterProfile, 'dateNextStoryTime'>, story: Pick<DateStory, 'time'>): DateStoryTime | undefined => {
    if (!isDefaultStoryTime(char.dateNextStoryTime)) return char.dateNextStoryTime;
    if (isDefaultStoryTime(story.time)) return undefined;
    const { anchorAt: _anchor, jumps: _jumps, ...rest } = story.time!;
    return isDefaultStoryTime(rest) ? undefined : rest;
};

/**
 * 一場故事完結後，下一場從哪裡接（2026-11-17 Liora 實測：故事進行中設了自定義時間，按「開始新的故事」新的一場又變回真實）。
 * - 角色身上另外設了下一場的 → 用角色的
 * - 演的那場 → 戲裡的時間不帶
 * - 時間關著 → 下一場也關著
 * - 私聊是故事時間線（自定義或靜止）→ 不帶，下一場跟著私聊（完結時私聊已經接上這場，utils/timeJumpRun.ts 的 chatCatchUpToMeeting）
 * - 其餘故事時間跟現實不一樣（自定義、跳過）→ 從這場結束的那一刻接著（2026-12-23 Liora：以前帶回舊的起點，下一場倒回去了）
 * - 真實＋靜止 → 照舊帶（下一場定格在它開始的那一刻）
 */
export const nextStoryTimeAfter = (
    char: Pick<CharacterProfile, 'dateNextStoryTime' | 'chatTime' | 'customTimezoneEnabled' | 'customTimezone'>,
    finished: Pick<DateStory, 'time'> & Partial<Pick<DateStory, 'fiction'>>,
    realNow = Date.now(),
): DateStoryTime | undefined => {
    if (!isDefaultStoryTime(char.dateNextStoryTime)) return char.dateNextStoryTime;
    if (finished.fiction === true) return undefined;
    const time = finished.time;
    if (isDefaultStoryTime(time)) return undefined;
    // 跳轉是那一場的事，下一場不帶（跟起算點一樣）
    const { anchorAt: _anchor, jumps: _jumps, ...rest } = time!;
    if (rest.source === 'off') return rest;
    if (chatHasStoryTime(char)) return undefined;
    if (rest.source === 'custom' || jumpsOf(time).length) {
        const tz = resolveCharTimeZone(char as CharacterProfile);
        const timeline = resolveCharCalendar(char as CharacterProfile);
        const clock = clockFromTime(time, tz, realNow, undefined, timeline);
        // 流動照這一刻那一段（在時間設定裡切過流動／靜止的，起點那份不準）；最後切回真實的照真實
        if (clock && !clock.off && !clock.custom) return clock.frozen ? { source: 'real', flow: 'frozen' } : undefined;
        if (clock && !clock.off) return { source: 'custom', flow: clock.frozen ? 'frozen' : 'flowing', customStart: calendarWallNow(tz, timeline, clock.now) };
    }
    return isDefaultStoryTime(rest) ? undefined : rest;
};

/** 新故事的時間設定：帶進故事、從故事開始那一刻起算 */
export const startStoryTime = (draft: DateStoryTime | undefined, startAt: number): DateStoryTime | undefined =>
    isDefaultStoryTime(draft) ? undefined : { ...draft!, anchorAt: startAt };

/** 故事裡的「現在」照角色時區（和世界的曆法）寫成「2026-11-07 21:30 週六」（給設定頁預覽和自訂預設用） */
export const formatStoryClock = (clock: Pick<DateClock, 'now'>, tz?: string, timeline?: WorldTimeline): string =>
    formatCalendarClock(clock.now, tz, timeline);
