/**
 * 讀這條線的見面故事、組好故事時間線（純邏輯在 utils/lineStoryTime.ts）。
 * 私聊沒設時間就不讀資料庫、回 null。
 */
import type { CharacterProfile, DateStory, Message } from '../types';
import { chatHistoryTimeOptions, chatMemoryTime, clockWallMap, makeChatClock, memoryWallMap } from './dateStoryTime';
import { parsePairLineId } from './pairLine';
import { pairClockFor } from './pairSettings';
import { resolveCharTimeZone } from './timezone';
import { getRegisteredCharacter } from './charNameRegistry';
import { meetingCast } from './meetingCast';
import { clockInTz, meetingActorTz, meetingClockTz, meetingPlaceOf } from './meetingPlace';
import { storyClockFor, storyLineChar } from './dateStory';
import { writeClockOf, type MemoryNodeTime, type MemoryWriteClock, type StoryTimeMap } from './storyTimeMap';
import { DB } from './db';
import { emitSystemLog } from './systemLogStore';
import { lineArgOf, lineFor, lineKey, lineView, lineViewPersonaKey } from './chatLine';
import { makeLineMemoryTime, makeLineStoryTime, makeMeetingOnlyLineTime, needsLineStories, type LineMemoryTime, type LineStoryTime } from './lineStoryTime';

export async function loadLineStoryTime(char: CharacterProfile, realNow = Date.now()): Promise<LineStoryTime | null> {
    if (!needsLineStories(char)) return null;
    let stories: Awaited<ReturnType<typeof DB.getDateStories>> = [];
    try { stories = await DB.getDateStories(lineArgOf(char)); } catch { /* 讀不到就當沒有見面：照私聊的時鐘 */ }
    // 被找去的多人見面：這條線上的副本照主角那場的時間（plans/meeting-merge.md）
    const joined: Array<{ story: (typeof stories)[number]; host: CharacterProfile }> = [];
    try {
        const hosts = new Map<string, CharacterProfile | undefined>();
        for (const story of await DB.getDateStoriesJoinedBy(char.id)) {
            if (!hosts.has(story.charId)) hosts.set(story.charId, await DB.getCharacter(story.charId).catch(() => undefined) || undefined);
            const host = hosts.get(story.charId);
            if (host) joined.push({ story, host });
        }
    } catch { /* 讀不到就照私聊的時鐘 */ }
    return makeLineStoryTime(char, stories, realNow, joined);
}

/**
 * 私聊歷史的時間選項（buildMessageHistory 用）：見面裡的話照那場見面的時間、其餘照私聊的時鐘。
 * 私聊照現實時，這條線上自己設了時間的見面那幾則照那場的時間（loadMeetingOnlyLineTime）；都沒設回 {}＝一字不差。
 */
export async function chatHistoryTimeOptionsFor(char: CharacterProfile, realNow = Date.now()): Promise<ReturnType<typeof chatHistoryTimeOptions>> {
    const clock = makeChatClock(char, realNow);
    if (!clock) {
        const meeting = await loadMeetingOnlyLineTime(char, realNow).catch(() => null);
        return meeting ? { mapMessageTime: meeting.at } : {};
    }
    return chatHistoryTimeOptions(clock, await loadLineStoryTime(char, realNow));
}

/** 私聊照現實時，這條線上自己設了時間的見面（utils/lineStoryTime.ts 的 makeMeetingOnlyLineTime）；沒有回 null。一次讀全部見面故事 */
export async function loadMeetingOnlyLineTime(char: CharacterProfile, realNow = Date.now()): Promise<{ at: (m: Message) => number } | null> {
    if (makeChatClock(char, realNow)) return null;
    const { all, joined } = await loadMemoryStories(char);
    const personaKey = lineViewPersonaKey(char) || undefined;
    const own = all.filter(story => story.charId === char.id && (story.personaKey || undefined) === personaKey);
    return makeMeetingOnlyLineTime(char, own, realNow, joined);
}

type StoryRows = Awaited<ReturnType<typeof DB.getDateStories>>;
type JoinedRows = Array<{ story: StoryRows[number]; host: CharacterProfile }>;

/** 一次讀全部見面故事，再挑這個角色被找去的多人見面（主角的卡一起讀） */
async function loadMemoryStories(char: CharacterProfile): Promise<{ all: StoryRows; joined: JoinedRows }> {
    let all: StoryRows = [];
    try { all = await DB.getDateStories(); } catch { /* 讀不到就當沒有見面：照私聊的時鐘 */ }
    // 被找去的多人見面：這條線上的副本照主角那場的時間（plans/meeting-merge.md）
    const joined: JoinedRows = [];
    const hosts = new Map<string, CharacterProfile | undefined>();
    for (const story of all) {
        if (story.charId === char.id || !Array.isArray(story.cast) || !story.cast.includes(char.id)) continue;
        if (!hosts.has(story.charId)) hosts.set(story.charId, await DB.getCharacter(story.charId).catch(() => undefined) || undefined);
        const host = hosts.get(story.charId);
        if (host) joined.push({ story, host });
    }
    return { all, joined };
}

/** 這份卡（可能是線視圖）那條線的記憶時間：這條線自己的見面＋被找去的 */
function lineMemoryTimeFrom(char: CharacterProfile, all: StoryRows, joined: JoinedRows, realNow: number): LineMemoryTime | null {
    const personaKey = lineViewPersonaKey(char) || undefined;
    const own = all.filter(story => story.charId === char.id && (story.personaKey || undefined) === personaKey);
    return makeLineMemoryTime(char, own, realNow, joined);
}

/**
 * 記憶照的這條線的時間（utils/lineStoryTime.ts 的 makeLineMemoryTime）：私聊設了時間，或這條線上有見面自己設了時間才有。
 * 一次讀全部見面故事，這條線的和被找去的多人見面一起挑。
 */
export async function loadLineMemoryTime(char: CharacterProfile, realNow = Date.now()): Promise<LineMemoryTime | null> {
    const { all, joined } = await loadMemoryStories(char);
    return lineMemoryTimeFrom(char, all, joined, realNow);
}

/**
 * 角色私聊來的記憶（`source.kind === 'pair'`、refId 是 `pair~A~B`）照那一對的時鐘（utils/pairSettings.ts 的 pairClockFor，
 * 照那一對的牆上時間）。那一對沒有時鐘（兩人都照現實）回 undefined＝照這條線原本那把（2026-12-31，時間收尾）。
 * 兩個人的卡從登記表拿（照各自原本那張卡算時間來源）；同一次召回裡同一對只算一次。
 */
export function pairMemoryAtLookup(owner: CharacterProfile, realNow = Date.now()): (pairId: string) => ((realMs: number) => number) | undefined {
    const cache = new Map<string, ((realMs: number) => number) | undefined>();
    return (pairId) => {
        if (cache.has(pairId)) return cache.get(pairId);
        let out: ((realMs: number) => number) | undefined;
        const ids = parsePairLineId(pairId);
        if (ids) {
            const [a, b] = ids.map(id => getRegisteredCharacter<CharacterProfile>(id) ?? (id === owner.id ? owner : undefined));
            const clock = a && b ? pairClockFor(a, b, realNow) : null;
            out = clock && !clock.off ? clockWallMap(clock) : undefined;
        }
        cache.set(pairId, out);
        return out;
    };
}

/**
 * 一個角色所有記憶照哪把尺（utils/storyTimeMap.ts 的 MemoryNodeTime）：每條照它那條線（`personaKey`）的私聊時鐘，
 * 見面來的（`source.kind === 'date'`）照那場見面。事件盒整合、消化、整理記憶、存前查重用。
 * 整個角色（每條線、每場見面）都沒有時鐘回 undefined＝照現實、一字不差。給角色 id 就自己讀卡。
 */
export async function loadMemoryNodeTime(charOrId: CharacterProfile | string, realNow = Date.now()): Promise<MemoryNodeTime | undefined> {
    const char = typeof charOrId === 'string'
        ? await DB.getCharacter(charOrId).catch(() => undefined) || undefined
        : charOrId;
    if (!char) return undefined;
    const { all, joined } = await loadMemoryStories(char);
    const lines = new Map<string, LineMemoryTime | null>();
    const lineOfKey = (personaKey?: string): LineMemoryTime | null => {
        const line = lineFor(char, personaKey);
        const key = lineKey(line);
        if (!lines.has(key)) lines.set(key, lineMemoryTimeFrom(lineView(char, line), all, joined, realNow));
        return lines.get(key)!;
    };
    // 先把可能有時鐘的線都算一遍：主線、存過設定的線、有見面的線；都沒有就整個角色照現實
    const keys = new Set<string | undefined>([undefined, ...Object.keys(char.lines || {}), ...all.filter(s => s.charId === char.id).map(s => s.personaKey || undefined)]);
    let any = false;
    for (const key of keys) if (lineOfKey(key)) any = true;
    if (!any) return undefined;
    const identity = (realMs: number) => realMs;
    const pairAt = pairMemoryAtLookup(char, realNow);
    return {
        at: (node) => {
            const line = lineOfKey(node.personaKey);
            if (!line) return identity;
            const fromStory = node.source?.kind === 'date' && node.source.refId ? line.storyAt(node.source.refId) : undefined;
            const fromPair = !fromStory && node.source?.kind === 'pair' && node.source.refId ? pairAt(node.source.refId) : undefined;
            return fromStory ?? fromPair ?? line.chatAt;
        },
        now: (node) => lineOfKey(node.personaKey)?.now ?? realNow,
    };
}

/**
 * 私聊組提示詞時記憶的日期照哪把尺（utils/storyTimeMap.ts）：私聊的時鐘，見面來的記憶照那場見面的時間，
 * 跟私聊歷史的時間戳同一套。私聊照現實、只有某場見面自己設了時間時，那場見面的記憶照那場的時間、其餘照現實。
 * 都沒設回 undefined＝照現實。
 */
export async function chatMemoryTimeFor(char: CharacterProfile, realNow = Date.now()): Promise<StoryTimeMap | undefined> {
    const line = await loadLineMemoryTime(char, realNow);
    if (!line) return undefined;
    return { now: line.now, at: line.chatAt, atStory: (storyId) => line.storyAt(storyId), atPair: pairMemoryAtLookup(char, realNow) };
}

/**
 * 私聊這條線的記憶**寫進**宮殿時照哪把尺（utils/storyTimeMap.ts 的 MemoryWriteClock）：
 * 每則訊息照它自己的時鐘（見面的照那場見面），一條記憶照它的來源挑尺。都沒設回 undefined＝照現實、一字不差。
 */
export async function lineMemoryWriteClock(char: CharacterProfile, realNow = Date.now()): Promise<MemoryWriteClock | undefined> {
    let line: LineMemoryTime | null;
    try {
        line = await loadLineMemoryTime(char, realNow);
    } catch (error) {
        // 讀見面那邊出事：私聊的時鐘照樣要在（2026-12-31，以前整把尺一起不見，整理進宮殿就照現實寫了）
        const message = error instanceof Error ? error.message : String(error);
        console.warn(`[lineMemoryWriteClock] ${char.name} 讀見面的時間失敗，只照私聊的時鐘：${message}`);
        emitSystemLog({ type: 'error', source: '記憶的故事時間', message: `${char.name}：讀見面的時間失敗，這次只照私聊的時鐘寫`, detail: message.slice(0, 300) });
        line = makeLineMemoryTime(char, [], realNow);
    }
    if (!line) return undefined;
    return {
        timeOf: (m) => line.at(m as { timestamp: number; metadata?: Message['metadata'] }),
        atFor: (node) => (node?.source?.kind === 'date' && node.source.refId ? line.storyAt(node.source.refId) : undefined) ?? line.chatAt,
    };
}

/**
 * 一場見面的記憶寫進宮殿時照那場的時鐘（見面沒設時間就是主角那條線私聊的時鐘）：
 * 見面完結時照場景整理、好幾個人的見面一次寫每個人、總結送進宮殿都用它。
 * 時間沒設或關著：主角在跟設備不同的時區就照那邊的牆上時間（dateStoryTime.ts 的 memoryWallMap），不然回 undefined＝照現實。
 */
export function meetingWriteClock(host: CharacterProfile, story: DateStory, realNow = Date.now()): MemoryWriteClock | undefined {
    const lineChar = storyLineChar(host, story);
    const tz = resolveCharTimeZone(lineChar, new Date(realNow));
    const clock = storyClockFor(host, story, realNow);
    const place = meetingPlaceOf(story);
    if (!place) return writeClockOf(memoryWallMap(clock, tz));
    // 大家在哪（utils/meetingPlace.ts）：同一個地方設了時區照那邊；各在各的，記錄照主角那邊、每個人的日期照自己那邊
    const at = new Date(realNow);
    const wallFor = (zone: string | undefined) => memoryWallMap(clock ? clockInTz(clock, zone) : clock, zone);
    if (place.mode === 'together') return writeClockOf(wallFor(meetingClockTz(story, lineChar, at)));
    const hostMap = memoryWallMap(clock, tz);
    const maps = new Map<string, ((realMs: number) => number) | undefined>();
    const mapFor = (charId: string) => {
        if (!maps.has(charId)) {
            const who = charId === host.id ? lineChar : getRegisteredCharacter<CharacterProfile>(charId);
            maps.set(charId, who ? wallFor(meetingActorTz(story, lineChar, who, at)) : hostMap);
        }
        return maps.get(charId);
    };
    // 誰的鐘都跟現實一樣（沒有時鐘、大家都跟設備同一個時區）：照現實、一字不差
    if (!hostMap && meetingCast(story).every(id => !mapFor(id))) return undefined;
    const same = (ms: number) => ms;
    return {
        timeOf: m => (hostMap ?? same)(m.timestamp),
        atFor: node => (node?.charId ? mapFor(node.charId) : hostMap) ?? same,
        timeOfFor: charId => { const map = mapFor(charId) ?? same; return m => map(m.timestamp); },
    };
}
