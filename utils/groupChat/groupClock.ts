/**
 * 群聊現在幾點（2026-12-24，Liora：群聊還沒接上自訂時間）。
 *
 * 跟角色私聊（utils/pairSettings.ts 的 pairTimeSource）同一套口徑：
 * - 沒設＝自動：跟著成員跟你私聊的時鐘。看的是群裡在場的那張卡在那位成員身上的那條線
 *   （旁觀時看它的主線，跟 requestBuild 組成員檔案時同一條）；只有一位設了時間就跟那位，
 *   好幾位都設了、又不一樣，就跟最早的那位（誰都不會記到自己還沒走到的日子）；大家都照現實＝沒有時鐘。
 * - 指定跟著某位成員（`timeFrom` 是那位的 id）：那位那條線的私聊時鐘（連同跳轉；見面往前跳、私聊跟著跳，這裡也跟著）。
 * - 自己設（`timeFrom: 'own'`，用 `time`）：真實／自定義 × 流動／靜止，能跳轉。自定義的時間照你這邊
 *   （群裡那張卡的所在地，沒填照手機）的牆上時間填；成員都在同一個有架空曆法的世界時照那個曆法。
 *
 * 時鐘每次讀的時候現算、不另存；沒有時鐘回 null，群聊的提示詞跟以前一字不差。
 * 群的時間跳了，成員的私聊不跟著跳（只有見面那種真的在一起，才帶著私聊往前走）。
 */
import type { CharacterProfile, DateStoryTime, GroupProfile, StoryTimeJump, UserProfile, WorldTimeline } from '../../types';
import { clockFromTime, isDefaultStoryTime, makeChatClock, type DateClock } from '../dateStoryTime';
import { lineChatTime, type LineTimeChar } from '../worldTime';
import { knowsPersona, lineFor, lineView } from '../chatLine';
import { personaKeyForChar, personaKeyForGroup, profileForPersonaKey } from '../userPersona';
import { resolveCharTimeZone } from '../timezone';
import { calendarStamp, calendarWallNow, resolveCharCalendar } from '../worldCalendar';
import { newJumpId, withJump } from '../timeJump';
import { focalKnownKey, memberPresence, presentPersonaKeys } from './presence';

type ClockGroup = Pick<GroupProfile, 'id' | 'members'> & Partial<Pick<GroupProfile, 'time' | 'timeFrom'>>;

/** 算群時鐘要的那幾樣（群聊頁、上下文統計、私聊裡的「近期群聊」各自整理好傳進來） */
export interface GroupClockEnv {
    group: ClockGroup;
    /** 全部角色（從裡面挑成員） */
    characters: CharacterProfile[];
    profileBase: UserProfile;
    /** 在場的身份；一張都沒有＝旁觀 */
    presentKeys: string[];
    /** 群裡「你」那張卡的鍵（presentKeys 第一張，或群指定的） */
    groupPersonaKey: string;
    /** 群裡「你」那張卡的所在地（自己設的時間照這裡填）；沒有照手機 */
    userTz?: string;
}

export type GroupTimeSource =
    /** 自己設的（time 沒有＝照現實） */
    | { mode: 'own'; time?: DateStoryTime }
    /**
     * 跟著某位成員那條線的私聊時鐘；follow 沒有＝都照現實（或指定的那位照現實）。
     * auto＝沒指定、自動挑的；member 是那位成員的角色卡（名字、id），follow 是那條線的樣子
     */
    | { mode: 'follow'; auto: boolean; member?: CharacterProfile; follow?: CharacterProfile };

export interface GroupClock {
    clock: DateClock;
    /** 照哪個時區說（跟著成員＝那位的；自己設＝你的） */
    tz?: string;
    timeline?: WorldTimeline;
    /** 跟著哪位成員（自己設的沒有） */
    followName?: string;
}

/** 這條線跟你私聊設了時間沒（沒設、關閉、真實＋流動都算沒設；帶著跳轉的不算預設） */
const lineClockSet = (c: LineTimeChar): boolean => {
    const t = lineChatTime(c);
    return !!t && t.source !== 'off' && !isDefaultStoryTime(t);
};

/** 群裡的角色成員（照群的順序；NPC 不算，找不到的跳過） */
export const groupClockMembers = (env: Pick<GroupClockEnv, 'group' | 'characters'>): CharacterProfile[] =>
    env.group.members.map(id => env.characters.find(c => c.id === id)).filter((c): c is CharacterProfile => !!c);

/**
 * 這位成員在這個群裡跟你的那條線（線的樣子）：認識在場的卡＝那條線（好幾張照主線、再照在場順序），
 * 旁觀＝它的主線；在場的它一張都不認識＝null（它在群裡只是群友，私聊不算數）。
 */
export function memberGroupLine(member: CharacterProfile, env: Pick<GroupClockEnv, 'profileBase' | 'presentKeys' | 'groupPersonaKey'>): CharacterProfile | null {
    if (!env.presentKeys.length) {
        const primary = member.primaryPersonaKey || personaKeyForChar(env.profileBase, member);
        return lineView(member, lineFor(member, primary));
    }
    const { known } = memberPresence(member, env.presentKeys);
    const ordered = known.includes(env.groupPersonaKey) ? [env.groupPersonaKey, ...known.filter(k => k !== env.groupPersonaKey)] : known;
    const key = focalKnownKey(member, ordered, [], env.groupPersonaKey);
    return key && knowsPersona(member, key) ? lineView(member, lineFor(member, key)) : null;
}

/** 這個群的時間從哪裡來（設定頁顯示、groupClockFor 都照這個） */
export function groupTimeSource(env: GroupClockEnv, realNow = Date.now()): GroupTimeSource {
    const g = env.group;
    if (g.timeFrom === 'own' || (!g.timeFrom && g.time)) return { mode: 'own', time: g.time };
    const members = groupClockMembers(env);
    const picked = g.timeFrom ? members.find(m => m.id === g.timeFrom) : undefined;
    if (picked) {
        const line = memberGroupLine(picked, env);
        return { mode: 'follow', auto: false, member: picked, ...(line && lineClockSet(line) ? { follow: line } : {}) };
    }
    // 自動（指定的那位退群了也算自動）：設了時間的那幾位裡挑最早的；一樣早照群裡的順序
    let best: { member: CharacterProfile; line: CharacterProfile; at: number } | null = null;
    for (const member of members) {
        const line = memberGroupLine(member, env);
        if (!line || !lineClockSet(line)) continue;
        const at = makeChatClock(line, realNow)?.now ?? realNow;
        if (!best || at < best.at) best = { member, line, at };
    }
    return { mode: 'follow', auto: true, ...(best ? { member: best.member, follow: best.line } : {}) };
}

/** 自己設的時間照哪個曆法：成員都在同一個有架空曆法的世界才用那個曆法 */
export function groupOwnTimeline(env: Pick<GroupClockEnv, 'group' | 'characters'>): WorldTimeline | undefined {
    const members = groupClockMembers(env);
    if (!members.length) return undefined;
    const world = members[0].groupId;
    if (!world || members.some(m => m.groupId !== world)) return undefined;
    return resolveCharCalendar(members[0]);
}

/**
 * 這個群的時鐘：照 groupTimeSource。都照現實（或自己設了真實＋流動）回 null（提示詞一字不差）。
 * 跟著成員＝那位那條線的私聊時鐘、照那位的時區；自己設＝照你的時區和成員共同的曆法換算。
 */
export function groupClockFor(env: GroupClockEnv, realNow = Date.now()): GroupClock | null {
    const src = groupTimeSource(env, realNow);
    if (src.mode === 'follow') {
        if (!src.follow) return null;
        const clock = makeChatClock(src.follow, realNow);
        if (!clock) return null;
        return { clock, tz: resolveCharTimeZone(src.follow), timeline: resolveCharCalendar(src.follow), followName: src.member?.name };
    }
    const time = src.time;
    if (!time || time.source === 'off' || isDefaultStoryTime(time)) return null;
    const timeline = groupOwnTimeline(env);
    const clock = clockFromTime(time, env.userTz, realNow, undefined, timeline);
    return clock ? { clock, tz: env.userTz, timeline } : null;
}

/** 設定頁「自己設」改了時間：記成自己設；真實＋流動不存時間（＝照現實），其他的從這一刻起算（跳轉照留） */
/**
 * 時間設定那幾格改了（utils/timeModeEdit.ts）：照原樣存。改動是從改的那一刻起加的一段，
 * 起算點不再蓋成存的那一刻（2026-12-27：蓋了之前的訊息會被新設定重算）。
 */
export const groupTimePatch = (next: DateStoryTime | undefined): Pick<GroupProfile, 'time' | 'timeFrom'> =>
    ({ timeFrom: 'own', time: !next || next.source === 'off' || isDefaultStoryTime(next) ? undefined : next });

/** 跟著成員（或照現實）的群改成自己設時的起點：從群現在的時刻接著走（流動照流動、停著照停著），照你這邊的時區寫 */
const groupOwnBase = (env: GroupClockEnv, realNow: number): DateStoryTime | undefined => {
    const gc = groupClockFor(env, realNow);
    if (!gc) return undefined;
    const flow = gc.clock.frozen ? 'frozen' : 'flowing';
    if (!gc.clock.custom) return gc.clock.frozen ? { source: 'real', flow, anchorAt: realNow } : undefined;
    return { source: 'custom', flow, customStart: calendarWallNow(env.userTz, groupOwnTimeline(env), gc.clock.now), anchorAt: realNow };
};

/** 從「跟著誰」換成「自己設」：從群現在的時間接著走（以前換過去一律變回現實） */
export const groupOwnFromCurrent = (env: GroupClockEnv, realNow = Date.now()): Pick<GroupProfile, 'time' | 'timeFrom'> =>
    groupTimeSource(env, realNow).mode === 'own' ? { timeFrom: 'own', time: env.group.time } : groupTimePatch(groupOwnBase(env, realNow));

/** 設定頁選了跟著誰：'auto'＝自動（清掉）、成員 id＝跟著那位；自己設走 groupTimePatch */
export const groupTimeFromPatch = (choice: 'auto' | string): Pick<GroupProfile, 'time' | 'timeFrom'> =>
    ({ timeFrom: choice === 'auto' ? undefined : choice, time: undefined });

/**
 * 群裡按了時間跳轉：自己設的直接加一筆；跟著成員（或照現實）的先改成自己設、從群現在的時刻接著走
 * （流動照流動、停著照停著），再加這一筆。成員的私聊不動。
 */
export function groupTimeWithJump(env: GroupClockEnv, to: number, realNow = Date.now()): Pick<GroupProfile, 'time' | 'timeFrom'> {
    const src = groupTimeSource(env, realNow);
    const gc = groupClockFor(env, realNow);
    const from = gc?.clock.now ?? realNow;
    const jump: StoryTimeJump = { id: newJumpId(), at: realNow, to, from, frozen: !!gc?.clock.frozen, by: 'user' };
    if (src.mode === 'own') return { timeFrom: 'own', time: withJump(src.time, jump) };
    return { timeFrom: 'own', time: withJump(groupOwnBase(env, realNow) ?? { source: 'real', flow: 'flowing', anchorAt: realNow }, jump) };
}

/**
 * 話題盒原文、近期群聊那種一行一行的時間：照群的時鐘寫 `2026-12-06 19:29`；時間停著回空字串（不標）。
 * 群沒有時鐘時不要用它（呼叫端照現實、一字不差）。
 */
export const groupTopicTimeLabel = (gc: GroupClock) => (m: { timestamp: number }): string =>
    gc.clock.frozen ? '' : calendarStamp(gc.clock.map(m.timestamp), gc.tz, gc.timeline);

/**
 * 不在群聊畫面裡的地方（私聊裡的「近期群聊」、角色頁統計以外的背景路）：照群聊畫面那套自己算出在場的卡、
 * 群身份與你那張卡的所在地，再取群的時鐘。沒有時鐘＝null。
 */
export function groupClockForGroup(
    group: GroupProfile,
    characters: CharacterProfile[],
    profileBase: UserProfile,
    realNow = Date.now(),
): GroupClock | null {
    const presentKeys = presentPersonaKeys(profileBase, group, characters);
    const groupPersonaKey = presentKeys[0] ?? personaKeyForGroup(profileBase, group, characters);
    return groupClockFor({
        group, characters, profileBase, presentKeys, groupPersonaKey,
        userTz: profileForPersonaKey(profileBase, groupPersonaKey).timezone,
    }, realNow);
}
