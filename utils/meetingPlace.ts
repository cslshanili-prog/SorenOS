/**
 * 好幾個人的見面「大家在哪」（2026-12-29 Liora：八個角色在不同國家開線上會議，又設了時間，以誰為準？
 * 例如從 Lily 進來、她在洛杉磯、設 12/12 晚上六點，上海那位就是 12/13 早上十點）。純邏輯。
 *
 * 時間永遠是同一刻（存的是絕對時刻，跳轉也是），差的是「照哪裡的鐘讀」：
 * - 沒設＝同一個地方，時間照主角那邊（跟以前一字不差）
 * - 同一個地方＋那個地方的時區：大家都在那裡（例如一起去巴黎），故事裡的時間照那邊讀：
 *   給模型看的「現在」、時間頁的輸入與顯示、AI 寫的跳轉時刻、記憶的日期都照它
 * - 各在各的地方（線上：視訊、通話、線上會議）：每個人照自己那邊的當地時間。提示詞列出每位在場的人那邊幾點，
 *   記憶的日期各照各的時區；時間頁的輸入與跳轉照主角那邊（共用的基準），底下列每個人的當地時間
 *
 * 只有照好幾個人寫法的那場（utils/meetingCast.ts 的 isGroupMeeting）才看，一對一的提示詞與存法不動。
 * 不從大綱的文字自己猜：在不在同一個地方由見面設定「這場見面」那格決定（components/date/DateMeetingSettings.tsx）。
 */

import type { CharacterProfile, DateStory, MeetingPlace, UserProfile } from '../types';
import type { DateClock } from './dateStoryTime';
import { isGroupMeeting } from './meetingCast';
import { memoryTimeOf } from './dateStoryTime';
import type { StoryTimeMap } from './storyTimeMap';
import { coarseNowText, resolveTimeAwareness, type TimeAwarenessLevel } from './timeAwareness';
import { nowInTimeZone, resolveCharTimeZone, tzShortLabel } from './timezone';
import { formatCalendarClock, resolveCharCalendar, isFictionalCalendar } from './worldCalendar';
import { placeOf, resolveCharPlace } from './location';

type PlaceStory = Pick<DateStory, 'charId'> & Partial<Pick<DateStory, 'cast' | 'offstageIds' | 'presence' | 'fiction' | 'place'>>;

/** 這場設的地方：照好幾個人寫法的那場才算；同一個地方沒設時區＝跟沒設一樣（回 undefined） */
export const meetingPlaceOf = (story: PlaceStory | null | undefined): MeetingPlace | undefined => {
    if (!story || !isGroupMeeting(story)) return undefined;
    const p = story.place;
    if (!p) return undefined;
    if (p.mode === 'apart') return { mode: 'apart' };
    return p.mode === 'together' && p.tz ? { mode: 'together', tz: p.tz } : undefined;
};

/** 各在各的地方（線上） */
export const isApartMeeting = (story: PlaceStory | null | undefined): boolean => meetingPlaceOf(story)?.mode === 'apart';

/**
 * 這場的鐘照哪個時區讀：給模型看的「現在」、時間頁的輸入與顯示、AI 寫的跳轉時刻、見面畫面上的時間。
 * 同一個地方設了時區照它；其餘照主角那邊（各在各的地方時主角那邊是共用的基準）。
 * 架空曆法的世界沒有時區（日期照世界的曆法），設的地方不看。
 */
export const meetingClockTz = (story: PlaceStory | null | undefined, host: CharacterProfile, at: Date = new Date()): string | undefined => {
    const p = meetingPlaceOf(story);
    if (p?.mode === 'together' && !isFictionalCalendar(resolveCharCalendar(host))) return p.tz;
    return resolveCharTimeZone(host, at);
};

/** 這位角色在這場照哪個時區：各在各的照自己那邊，其餘照這場的鐘 */
export const meetingActorTz = (story: PlaceStory | null | undefined, host: CharacterProfile, actor: CharacterProfile, at: Date = new Date()): string | undefined =>
    isApartMeeting(story) ? resolveCharTimeZone(actor, at) : meetingClockTz(story, host, at);

/** 同一把鐘換一個時區讀（絕對時刻不變；記憶那邊照 clock.tz 讀牆上時間，utils/dateStoryTime.ts 的 clockWall） */
export const clockInTz = (clock: DateClock, tz: string | undefined): DateClock => {
    const { tz: _old, ...rest } = clock;
    return tz ? { ...rest, tz } : rest;
};

/** 這場的鐘（主角那條線的時鐘）照這場的時區讀：沒設地方、或時區一樣，原樣回 */
export const meetingClockFor = <C extends DateClock | null | undefined>(clock: C, story: PlaceStory | null | undefined, host: CharacterProfile, at?: Date): C => {
    if (!clock || !meetingPlaceOf(story)) return clock;
    const tz = meetingClockTz(story, host, at);
    return (clock.tz === tz ? clock : clockInTz(clock, tz)) as C;
};

/**
 * 好幾個人的見面裡這位角色的記憶日期照哪把尺（召回、檔案裡的月度總結與詳細回憶）。
 * 沒設地方一字不差（有時鐘照時鐘那個時區、沒時鐘照角色自己那邊）；設了就照 meetingActorTz。
 */
export const meetingActorMemoryTime = (
    rawClock: DateClock | null | undefined,
    story: PlaceStory | null | undefined,
    host: CharacterProfile,
    actor: CharacterProfile,
    realNow = Date.now(),
): StoryTimeMap | undefined => {
    if (!meetingPlaceOf(story)) return memoryTimeOf(rawClock, resolveCharTimeZone(actor), realNow);
    const tz = meetingActorTz(story, host, actor, new Date(realNow));
    return memoryTimeOf(rawClock ? clockInTz(rawClock, tz) : rawClock, tz, realNow);
};

// ── 每個人那邊幾點 ──

/** 一個人那邊的當地時間（照時間感知三檔：不知道＝空字串、粗略＝日期＋早中晚、精確＝到分鐘） */
export const localTimeText = (now: number, tz: string | undefined, timeline: ReturnType<typeof resolveCharCalendar>, level: TimeAwarenessLevel): string => {
    if (level === 'none') return '';
    if (level === 'coarse') return coarseNowText(now, tz, timeline, nowInTimeZone(tz, new Date(now)).getHours());
    return formatCalendarClock(now, tz, timeline);
};

/** 一個人那邊的地名：自己填的所在地 ＞ 時區的地名 ＞ 空（跟設備同一個時區又沒填所在地） */
const whereOf = (placeName: string | undefined, tz: string | undefined): string => (placeName || '').trim() || (tz ? tzShortLabel(tz) : '');

export interface MeetingLocalTime {
    /** 角色 id（你那一方沒有） */
    id?: string;
    name: string;
    /** 在哪（地名；空＝說不出來） */
    where: string;
    tz?: string;
    /** 那邊的當地時間（照時間感知；不知道時間＝空） */
    text: string;
    level: TimeAwarenessLevel;
    /** 用戶這一方的人 */
    you?: boolean;
}

/** 你這一方的一個人（身份卡）：名字、時區、所在地 */
export interface MeetingYouPlace { name: string; tz?: string; where?: string }

/** 身份卡那邊：所在地的時區（UserProfile.timezone）＋所在城市的地名 */
export const youPlaceOf = (profile: Pick<UserProfile, 'name' | 'timezone' | 'locationCity' | 'locationName'>, name?: string): MeetingYouPlace => {
    const tz = profile.timezone || undefined;
    return { name: name || profile.name || '', ...(tz ? { tz } : {}), where: placeOf(profile.locationCity, profile.locationName)?.name || '' };
};

/**
 * 每位在場的人那邊現在幾點（同一刻 now，照各自的時區、曆法讀）：角色照自己的時間感知；你這一方照主角的時間感知
 * （共用的時間本來就照主角那份給）。timeOn 關著（純架空）就只寫在哪、不寫時間。
 */
export function meetingLocalTimes(input: {
    now: number;
    host: CharacterProfile;
    actors: CharacterProfile[];
    you?: MeetingYouPlace[];
    timeOn: boolean;
    at?: Date;
    /** 給你看的（時間頁、見面設定）：不管時間感知，一律寫到分鐘 */
    precise?: boolean;
}): MeetingLocalTime[] {
    const at = input.at ?? new Date(input.now);
    const rows: MeetingLocalTime[] = input.actors.map(actor => {
        const tz = resolveCharTimeZone(actor, at);
        const level = input.precise ? 'precise' : resolveTimeAwareness(actor);
        return {
            id: actor.id, name: actor.name, tz, level,
            where: whereOf(resolveCharPlace(actor, at)?.name, tz),
            text: input.timeOn ? localTimeText(input.now, tz, resolveCharCalendar(actor), level) : '',
        };
    });
    const youLevel = input.precise ? 'precise' : resolveTimeAwareness(input.host);
    const timeline = resolveCharCalendar(input.host);
    for (const y of input.you || []) {
        const tz = isFictionalCalendar(timeline) ? undefined : y.tz;
        rows.push({
            name: y.name, tz, level: youLevel, you: true,
            where: whereOf(y.where, tz),
            text: input.timeOn ? localTimeText(input.now, tz, timeline, youLevel) : '',
        });
    }
    return rows;
}

const rowLine = (row: MeetingLocalTime, userWord: string): string => {
    const who = row.you ? `${row.name}（${userWord}）` : `【${row.name}】`;
    const where = row.where ? `在${row.where}` : '';
    if (row.text) return `- ${who}${where ? `${where}，` : ''}當地 ${row.text}`;
    if (!row.you && row.level === 'none') return `- ${who}${where}（TA 對時間沒有概念：別替 TA 報時）`;
    return `- ${who}${where}`;
};

/**
 * 「大家在哪」那段（各在各的地方時放在共用的場景裡，取代主角那份「當前時間」）。
 * hostName：記錄的時間戳與時間跳轉照誰那邊；jumpRule：時間開著（記錄有標時間、有教 [[時間|…]]）才提；castTags：有教離席／入場才說它們在線上是什麼意思。
 */
export function meetingApartBlock(input: {
    rows: MeetingLocalTime[];
    hostName: string;
    /** 這是故事裡的時間那句（describeClockNote） */
    clockNote?: string;
    jumpRule?: boolean;
    castTags?: boolean;
    spectate?: boolean;
}): string {
    const listed = input.rows.filter(r => r.text || r.where || (!r.you && r.level === 'none'));
    const lines = [
        '### 大家在哪（各在各的地方）',
        `這場不是面對面：${input.spectate ? '在場的角色' : '大家'}各在各的地方，是在線上見的（視訊、通話、線上會議）。同一刻，每個人那邊的時間不一樣：誰那邊天亮還是天黑、在吃早餐還是剛下班、睏不睏，照 TA 自己那邊的時間寫；身邊的環境、聲音、穿著也是 TA 自己那邊的。`,
        ...listed.map(r => rowLine(r, '用戶這一方')),
    ];
    if (input.clockNote) lines.push(input.clockNote);
    lines.push('隔著螢幕：看得到的是鏡頭裡的畫面，聽得到的是麥克風收進來的聲音；沒有肢體接觸，不能遞東西、碰到彼此。');
    if (input.castTags) lines.push('有人下線、關鏡頭或暫時走開算離開（[[離席|名字]]），上線、回到鏡頭前算回來（[[入場|名字]]）。');
    if (input.jumpRule) lines.push(`這場記錄裡標的時間、時間跳轉（[[時間|…]]）寫的時刻，都照【${input.hostName}】那邊的時間。`);
    return lines.join('\n');
}

/** 每輪最後那句（離生成最近）：各自那邊現在幾點；沒有人有時間回空字串 */
export function meetingApartTurnNote(rows: MeetingLocalTime[], story: boolean): string {
    const parts = rows.filter(r => r.text).map(r => `${r.name} ${r.text}`);
    if (!parts.length) return '';
    return `${story ? '故事裡現在' : '現在'}各自那邊是：${parts.join('、')}。`;
}

/** 好幾個人的見面「大家在哪」的場景那兩行（取代「大家現在面對面」） */
export const MEETING_APART_SCENE_LINES = `- **Location**: 大家**各在各的地方**，在線上見（視訊、通話、線上會議），隔著螢幕；每個人在哪、當地幾點見「大家在哪」那段。
- **Context**: 參考這場的經過。如果剛剛才看到開場白（Opening），請自然接話。`;

export const MEETING_APART_SPECTATE_SCENE_LINES = `- **Location**: 在場的角色各在各的地方，在線上見（視訊、通話、線上會議）；用戶這一方沒有人在場。每個人在哪、當地幾點見「大家在哪」那段。
- **Context**: 參考這場的經過。如果剛剛才看到開場（Opening），請自然接下去。`;

/** 給畫面的一行：這場大家在哪（見面設定、時間頁） */
export const meetingPlaceLabel = (story: PlaceStory | null | undefined, host: CharacterProfile): string => {
    const p = meetingPlaceOf(story);
    if (p?.mode === 'apart') return '各在各的地方（線上）';
    if (p?.mode === 'together' && p.tz) return `同一個地方：${tzShortLabel(p.tz)}`;
    const tz = resolveCharTimeZone(host);
    return `同一個地方（照${host.name}那邊${tz ? `：${tzShortLabel(tz)}` : ''}）`;
};

/** 兩個時區此刻差幾分鐘（b 比 a 快為正） */
const tzDiffMinutes = (a: string | undefined, b: string | undefined, at: Date): number =>
    Math.round((nowInTimeZone(b, at).getTime() - nowInTimeZone(a, at).getTime()) / 60000);

const diffText = (minutes: number): string => {
    if (minutes === 0) return '跟記錄同一個時間';
    const abs = Math.abs(minutes);
    const h = Math.floor(abs / 60);
    const m = abs % 60;
    return `比記錄${minutes > 0 ? '快' : '慢'} ${h ? `${h} 小時` : ''}${h && m ? ' ' : ''}${m ? `${m} 分` : ''}`;
};

/**
 * 整理記憶（見面完結、好幾個人一次寫）時給模型的那句：各在各的地方時，記錄裡的時間是主角那邊的，
 * 內文的時刻、早晚照每個人自己那邊寫；date 照記錄寫（存的時候照每個人那邊換成日期）。不是各在各的回空字串。
 */
export function meetingApartPalaceNote(story: PlaceStory | null | undefined, host: CharacterProfile, actors: CharacterProfile[], at: Date = new Date()): string {
    if (!isApartMeeting(story)) return '';
    const hostTz = resolveCharTimeZone(host, at);
    const others = actors.filter(a => a.id !== host.id).map(a => `${a.name}${diffText(tzDiffMinutes(hostTz, resolveCharTimeZone(a, at), at))}`);
    return [
        `這場是線上見面，大家各在各的地方。記錄裡標的時間是「${host.name}」那邊的。`,
        others.length ? `寫每個人的記憶時，內文提到的時刻、早上晚上照 TA 自己那邊：${others.join('、')}。` : '',
        '每條記憶的 date 照記錄裡的日期寫就好，存的時候會換成各自那邊的日期。',
    ].filter(Boolean).join('');
}
