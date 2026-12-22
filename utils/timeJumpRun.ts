/**
 * 時間跳轉存到哪、怎麼撤回（plans/time-jump.md；算法在 utils/timeJump.ts）。
 *
 * 見面（Liora 2026-12-15 定）：
 * - 這場見面自己設了時間 → 只跳這場（`DateStory.time`）
 * - 見面跟著私聊、私聊是自定義或靜止（故事裡的時間線）→ 私聊一起跳（寫進 `chatTime`），回私聊角色也知道過了多久
 * - 見面跟著私聊、私聊照現實走 → 只跳這場（不把私聊拉離現實）
 * - 時間關著 → 不能跳
 * - 演的那場（plans/meeting-merge.md 7.3）→ 只跳這場，戲裡過了多久不算私聊的；這場沒自己設時間時從私聊現在那份抄一份再跳
 * 私聊設定裡按的跳轉直接寫 `chatTime`；劇情寫 `StoryTheaterEntry.time`（關著不能跳）。
 *
 * 2026-12-23 Liora 改：見面跟私聊是同一個故事，見面往前走私聊就該跟著走。
 * - 這場自己設了時間、私聊是故事時間線（自定義或靜止）→ 跳這場，私聊也跟著往前跳到同一刻（`mirrorOf` 指回這場那筆；
 *   私聊已經比那一刻晚就不動，只往前不往回）；撤回、重擲、刪那段一起撤
 * - 見面結束（完結、存檔離開、快速離開）時這場比私聊晚 → 私聊接上（`catchUp`，chatCatchUpToMeeting）
 * - 演的那場、私聊照現實走的照舊不動私聊
 */

import type { CharacterProfile, DateStory, DateStoryTime, StoryTheaterEntry, StoryTimeJump } from '../types';
import { patchDateStory } from './dateStory';
import { chatHasStoryTime, isDefaultStoryTime, isStoryTimeOff, makeChatClock, makeDateClock } from './dateStoryTime';
export { chatHasStoryTime };
import { aiJumpTarget, jumpsForMessages, jumpsOf, newJumpId, withJump, withoutJump } from './timeJump';
import { resolveCharTimeZone } from './timezone';
import { resolveCharCalendar } from './worldCalendar';

export type MeetingJumpHost = 'story' | 'chat' | 'none';

/** 見面裡的跳轉存在哪 */
export const meetingJumpHost = (
    char: Pick<CharacterProfile, 'dateTimeAwarenessEnabled' | 'dateNextStoryTime' | 'chatTime'>,
    story: (Pick<DateStory, 'time'> & Partial<Pick<DateStory, 'fiction'>>) | null | undefined,
): MeetingJumpHost => {
    if (!story || isStoryTimeOff(char, story)) return 'none';
    if (story.time || story.fiction === true) return 'story';
    return chatHasStoryTime(char) ? 'chat' : 'story';
};

/** 一場見面的時間設定加一次跳轉後長什麼樣（沒自己設、跟著現實的，從真實＋流動開始） */
const storyTimeWithJump = (story: Pick<DateStory, 'time'>, jump: StoryTimeJump, base?: DateStoryTime): DateStoryTime =>
    withJump(story.time ?? base, jump);

/** 拿掉之後只剩真實＋流動的話就還原成「沒設」（跟著私聊），跟原本一樣 */
const normalizeMeetingTime = (time: DateStoryTime | undefined): DateStoryTime | undefined =>
    time && time.source === 'real' && time.flow === 'flowing' && !jumpsOf(time).length && time.anchorAt === undefined ? undefined : time;

export interface MeetingJumpResult {
    jump: StoryTimeJump;
    host: Exclude<MeetingJumpHost, 'none'>;
    /** 這場自己設了時間、私聊跟著跳的那一筆（私聊照現實、演的那場、私聊已經比較晚就沒有） */
    chatJump?: StoryTimeJump;
}

/** 私聊跟著見面往前到 to：私聊時鐘上加的那一筆；不用跟（私聊照現實、已經比 to 晚）回 null */
const chatFollowJump = (char: Pick<CharacterProfile, 'chatTime' | 'customTimezoneEnabled' | 'customTimezone'>, to: number, realNow: number, extra: Partial<StoryTimeJump> & Pick<StoryTimeJump, 'by'>): StoryTimeJump | null => {
    if (!chatHasStoryTime(char)) return null;
    const clock = makeChatClock(char, realNow);
    if (!clock || clock.off || !(to > clock.now)) return null;
    return { id: newJumpId(), at: realNow, to, from: clock.now, frozen: char.chatTime!.flow === 'frozen' || !!clock.frozen, ...extra };
};

/** 見面裡跳到故事裡的 to；跳不了回 null */
export const applyMeetingJump = async (args: {
    char: CharacterProfile;
    story: DateStory;
    to: number;
    by: StoryTimeJump['by'];
    messageId?: number;
    updateCharacter: (id: string, patch: Partial<CharacterProfile>) => void;
    realNow?: number;
}): Promise<MeetingJumpResult | null> => {
    const { char, story, to, by, messageId, updateCharacter } = args;
    const realNow = args.realNow ?? Date.now();
    const host = meetingJumpHost(char, story);
    if (host === 'none' || !Number.isFinite(to)) return null;
    const clock = makeDateClock(char, story, realNow);
    const frozen = (host === 'chat' ? char.chatTime : story.time)?.flow === 'frozen' || !!clock?.frozen;
    const jump: StoryTimeJump = {
        id: newJumpId(), at: realNow, to, from: clock?.now ?? realNow, frozen, by,
        ...(messageId !== undefined ? { messageId } : {}), storyId: story.id,
    };
    if (host === 'chat') {
        updateCharacter(char.id, { chatTime: withJump(char.chatTime, jump) });
        return { jump, host };
    }
    // 演的那場跟著私聊的時鐘時：抄私聊現在那份當起點（跳之前的時間跟原本一樣，之後只動這場）
    const base = story.fiction === true && !story.time && char.chatTime && !isDefaultStoryTime(char.chatTime) ? char.chatTime : undefined;
    await patchDateStory(story.id, prev => ({ time: storyTimeWithJump(prev, jump, base) }));
    // 這場自己設了時間：私聊是故事時間線就跟著往前（演的那場不算）
    const chatJump = story.fiction === true ? null : chatFollowJump(char, to, realNow, {
        by, ...(messageId !== undefined ? { messageId } : {}), storyId: story.id, mirrorOf: jump.id,
    });
    if (chatJump) updateCharacter(char.id, { chatTime: withJump(char.chatTime, chatJump) });
    return { jump, host, ...(chatJump ? { chatJump } : {}) };
};

/** 見面結束時私聊差多少才接（流動的時鐘幾秒的差不算） */
export const CHAT_CATCH_UP_MIN_MS = 60_000;

/**
 * 見面結束（完結、存檔離開、快速離開）時私聊接上這場的時間：這場自己設了時間、私聊是故事時間線、這場比私聊晚才接。
 * 演的那場、時間關著、跟著私聊走的（本來就同一個時鐘）不接。回傳新的 chatTime，不用接回 null。
 */
export const chatCatchUpToMeeting = (
    char: CharacterProfile,
    story: DateStory | null | undefined,
    realNow = Date.now(),
): DateStoryTime | null => {
    if (!story || story.fiction === true || !story.time || meetingJumpHost(char, story) !== 'story') return null;
    const clock = makeDateClock(char, story, realNow);
    if (!clock || clock.off) return null;
    const chat = makeChatClock(char, realNow);
    if (chat && clock.now - chat.now < CHAT_CATCH_UP_MIN_MS) return null;
    const jump = chatFollowJump(char, clock.now, realNow, { by: 'user', storyId: story.id, catchUp: true });
    return jump ? withJump(char.chatTime, jump) : null;
};

/** 收掉一場（直接見面沒開口就走）時拿掉私聊為它接上的那幾筆 */
export const chatWithoutCatchUps = (time: DateStoryTime | undefined, storyId: string): DateStoryTime | undefined => {
    let next = time;
    for (const j of jumpsOf(time)) if (j.catchUp && j.storyId === storyId) next = withoutJump(next, j.id);
    return next;
};

/** 撤回見面裡的一次跳轉（兩個地方都找，找到就拿掉） */
export const undoMeetingJump = async (args: {
    char: CharacterProfile;
    storyId: string | undefined;
    jumpId: string;
    updateCharacter: (id: string, patch: Partial<CharacterProfile>) => void;
}): Promise<boolean> => {
    const { char, storyId, jumpId, updateCharacter } = args;
    let found = false;
    // 見面那筆和私聊跟著跳的那筆一起拿掉
    const chatHits = jumpsOf(char.chatTime).filter(j => j.id === jumpId || j.mirrorOf === jumpId);
    if (chatHits.length) {
        let next = char.chatTime;
        for (const j of chatHits) next = withoutJump(next, j.id);
        updateCharacter(char.id, { chatTime: next });
        found = chatHits.some(j => j.id === jumpId);
    }
    if (storyId) {
        await patchDateStory(storyId, prev => {
            if (!jumpsOf(prev.time).some(j => j.id === jumpId)) return {};
            found = true;
            return { time: normalizeMeetingTime(withoutJump(prev.time, jumpId)) };
        });
    }
    return found;
};

/** 重新生成、刪掉見面的某幾段：那幾段帶來的跳轉一起撤回 */
export const undoMeetingJumpsForMessages = async (args: {
    char: CharacterProfile;
    storyId: string | undefined;
    messageIds: number[];
    updateCharacter: (id: string, patch: Partial<CharacterProfile>) => void;
}): Promise<number> => {
    const { char, storyId, messageIds, updateCharacter } = args;
    if (!messageIds.length) return 0;
    let count = 0;
    const fromChat = jumpsForMessages(char.chatTime, messageIds).filter(j => !storyId || !j.storyId || j.storyId === storyId);
    if (fromChat.length) {
        let next = char.chatTime;
        for (const j of fromChat) next = withoutJump(next, j.id);
        updateCharacter(char.id, { chatTime: next });
        count += fromChat.length;
    }
    if (storyId) {
        await patchDateStory(storyId, prev => {
            const hits = jumpsForMessages(prev.time, messageIds);
            if (!hits.length) return {};
            count += hits.length;
            let next = prev.time;
            for (const j of hits) next = withoutJump(next, j.id);
            return { time: normalizeMeetingTime(next) };
        });
    }
    return count;
};

/**
 * 見面現在能看到的跳轉（這場自己的＋私聊時鐘上在這場跳的；新的在前）。
 * 私聊跟著跳的那筆不另列，算在見面那筆上（chatToo）；見面結束時私聊接上的那筆不是見面裡的事，不列。
 */
export const meetingJumps = (char: Pick<CharacterProfile, 'chatTime'>, story: Pick<DateStory, 'id' | 'time'> | null | undefined): Array<StoryTimeJump & { host: 'story' | 'chat'; chatToo?: boolean }> => {
    const chat = jumpsOf(char.chatTime);
    const mirrored = new Set(chat.map(j => j.mirrorOf).filter((id): id is string => !!id));
    return [
        ...jumpsOf(story?.time).map(j => ({ ...j, host: 'story' as const, ...(mirrored.has(j.id) ? { chatToo: true } : {}) })),
        ...chat.filter(j => !j.mirrorOf && !j.catchUp).map(j => ({ ...j, host: 'chat' as const })),
    ].filter((j, i, all) => all.findIndex(o => o.id === j.id) === i).sort((a, b) => b.at - a.at);
};

// ── 私聊 ──

/** 私聊設定裡按的跳轉：寫進 chatTime；回傳新的 chatTime（給設定頁的草稿對齊） */
export const chatTimeWithJump = (char: CharacterProfile, to: number, realNow = Date.now()): DateStoryTime => {
    const clock = makeChatClock(char, realNow);
    const jump: StoryTimeJump = { id: newJumpId(), at: realNow, to, from: clock?.now ?? realNow, frozen: !!clock?.frozen, by: 'user' };
    return withJump(char.chatTime, jump);
};

// ── 劇情 ──

/** 劇情加一次跳轉（時間關著回 null） */
export const theaterWithJump = (
    entry: StoryTheaterEntry,
    jump: Omit<StoryTimeJump, 'id' | 'frozen' | 'theaterId'> & { frozen?: boolean },
): StoryTheaterEntry | null => {
    const time = entry.time;
    if (!time || time.source === 'off') return null;
    const full: StoryTimeJump = { ...jump, id: newJumpId(), frozen: jump.frozen ?? time.flow === 'frozen', theaterId: entry.id };
    // 劇情的起算點沒存就是建立的時候（storyTheaterClock 也是這樣算），補上才不會被當成剛改過設定
    return { ...entry, time: withJump({ ...time, anchorAt: time.anchorAt ?? entry.createdAt }, full) };
};

export const theaterWithoutJumps = (entry: StoryTheaterEntry, jumpIds: string[]): StoryTheaterEntry => {
    let time = entry.time;
    for (const id of jumpIds) time = withoutJump(time, id);
    return { ...entry, time };
};

export const theaterJumpsForMessages = (entry: Pick<StoryTheaterEntry, 'time'>, messageIds: number[]): StoryTimeJump[] =>
    jumpsForMessages(entry.time, messageIds);

// ── AI 在見面裡寫的 [[時間|…]] ──

/**
 * 見面回覆裡 AI 寫了時間跳轉：照這一輪生成時故事裡的現在算出跳到哪，存好、在那則記一筆 `metadata.timeJump`。
 * 只收往前跳、不離譜的（`aiJumpTarget`）；時間關著不跳。回傳跳了什麼（給 toast）。
 */
export const applyAiMeetingJump = async (args: {
    char: CharacterProfile;
    story: DateStory | null | undefined;
    raws: string[];
    replyId: number;
    /** 這一輪生成時故事裡的現在（沒有故事時鐘就是現實） */
    storyNow: number;
    updateCharacter: (id: string, patch: Partial<CharacterProfile>) => void;
    saveMeta: (replyId: number, meta: { timeJump: { id: string; to: number; from: number; host: 'story' | 'chat' } }) => Promise<void>;
}): Promise<MeetingJumpResult | null> => {
    const { char, story, raws, replyId, storyNow, updateCharacter, saveMeta } = args;
    if (!raws.length || !story) return null;
    const to = aiJumpTarget(raws, storyNow, resolveCharTimeZone(char), resolveCharCalendar(char));
    if (to === null) return null;
    const done = await applyMeetingJump({ char, story, to, by: 'ai', messageId: replyId, updateCharacter });
    if (!done) return null;
    await saveMeta(replyId, { timeJump: { id: done.jump.id, to, from: done.jump.from, host: done.host } });
    return done;
};

/** 重新生成時算這一輪的時鐘：被換掉的那段帶來的跳轉不算（它要被撤回） */
export const meetingWithoutMessageJumps = <C extends Pick<CharacterProfile, 'chatTime'>, S extends Pick<DateStory, 'time'>>(
    char: C, story: S | null | undefined, messageIds: number[],
): { char: C; story: S | null | undefined } => {
    const strip = (time: DateStoryTime | undefined) => {
        let next = time;
        for (const j of jumpsForMessages(time, messageIds)) next = withoutJump(next, j.id);
        return next;
    };
    return {
        char: jumpsForMessages(char.chatTime, messageIds).length ? { ...char, chatTime: strip(char.chatTime) } : char,
        story: story && jumpsForMessages(story.time, messageIds).length ? { ...story, time: normalizeMeetingTime(strip(story.time)) } : story,
    };
};
