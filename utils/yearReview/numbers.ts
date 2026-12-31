/**
 * 年度報告的數字快照（照上游 SullyOS 改寫）：本機統計、幾張功能表的計數、點評角色那幾頁的數字組成一份純資料，
 * 頁面文案、給模型的材料、歷史紀錄都從這一份出；整份 JSON 存進歷史，回看時不重算。
 * Soren 跟上游不一樣的：沒有「超過多少人」（沒有分位點表）、沒有「大家的這一年」；
 * 小號併進本人；多了好感度、羈絆、記事牆、見面、TA 的這一年五頁。設計見 plans/year-review.md。
 */
import type { CharacterProfile, GroupProfile } from '../../types';
import { DB } from '../db';
import { getCalendarDayDifference, getLocalDateKey } from '../localDate';
import { getRoomLabel, type MemoryNode, type MemoryRoom } from '../memoryPalace/types';
import { MemoDB } from '../memoryPalace/memoStore';
import {
    readFeatureCounts, refreshUsageStats, storyHostMap, summarizeCharacterYear, summarizeDays, summarizeUsage,
    type FeatureCount, type FeatureCounts, type UsageStats,
} from '../usageStats';
import { buildPairRanking, buildUsageRanking, DELETED_CHARACTER_LABEL, DELETED_GROUP_LABEL, ownerResolver } from '../usageRanking';
import { buildYearReviewAchievements, type YearReviewAchievement } from './achievements';
import { pickBookComparison, type YearReviewBookComparison } from './books';
import { readYearReviewChat, type YearReviewChat } from './chat';
import { readYearReviewOnce, type YearReviewOnce } from './once';
import { YEAR_REVIEW_YEAR } from './opening';
import { isRememberedNode, readYearReviewPalace, type YearReviewPalace } from './palace';
import {
    buildCharBondSpace, buildYearReviewAffinity, buildYearReviewMeetings, buildYearReviewMemos, buildYearReviewTaYear,
    countMeetingRows, readAffinityLines,
    type YearReviewAffinity, type YearReviewBondSpace, type YearReviewMeetings, type YearReviewMemos, type YearReviewTaYear,
} from './soren';

/** 生活紀錄頁的幾項。前五項是當年的數，資料庫和表情包分不了年，是總數。 */
export type YearReviewLifeKey = 'diaries' | 'bankTransactions' | 'songs' | 'momentPosts' | 'anniversaries' | 'gallery' | 'emojis';
export const YEAR_REVIEW_LIFE_KEYS: YearReviewLifeKey[] = ['diaries', 'bankTransactions', 'songs', 'momentPosts', 'anniversaries', 'gallery', 'emojis'];

/** 約定：數是 0 就寫 0；讀不出來（表讀失敗）寫 null。文案層據此分別寫「還沒有」和不出這一項。 */
export interface YearReviewNumbers {
    year: number;
    /** 這份數字算到的時刻 */
    computedAt: number;
    /** 初遇：全部時間裡你最早說的一句 */
    firstDay: { at: number; daysAgo: number } | null;
    total: {
        /** 當年則數（你＋角色） */
        messages: number;
        /** 當年字數（你＋角色） */
        chars: number;
        userMessages: number;
        /** 當年你說過話的天數 */
        chatDays: number;
        book: YearReviewBookComparison | null;
        /** 全部時間的總則數 */
        allTimeMessages: number;
    };
    /** 當年則數前三名；id 是角色或群的編號，已刪除的合併行是 null，名字是當時的快照；小號併進本人 */
    topChars: { id: string | null; kind: 'character' | 'group'; name: string; messages: number; chatDays: number | null }[];
    hours: {
        /** 當年你說話在 0–23 點的分布 */
        distribution: number[];
        peakHour: number | null;
        /** 凌晨 0 到 5 點之間最晚的一次 */
        latestNight: { at: number; name: string; kind: 'character' | 'group'; id: string } | null;
        busiestDay: { date: string; messages: number } | null;
        longestStreak: number;
    };
    meet: {
        /** 當年見面場次 */
        encounters: number;
        /** 當年電話次數和總秒數 */
        calls: number;
        callSeconds: number;
    };
    memory: {
        /** 當年記下的事（記憶宮殿；摘要、被合併或重整掉的不算） */
        newThisYear: number | null;
        /** 全部時間裡放得最多的房間 */
        topRoom: { room: MemoryRoom; name: string; count: number } | null;
        /** 當年記事牆記下的小事（被換掉的那條不算） */
        memos: number | null;
    };
    life: {
        /** 只有大於 0 的項，順序固定 */
        items: { key: YearReviewLifeKey; count: number; allTime: boolean }[];
    };
    /** 角色之間私下聊的（你不在的那些），聊最多的一對 */
    pairs: { messages: number; top: { names: [string, string]; messages: number } | null };
    /** 一年裡每天一位：0 沒說過話，1 到 3 是說過話的日子照則數分成的三檔。一天都沒有時是空字串 */
    lights: string;
    /** 當年夠著檔位的成就 */
    achievements: YearReviewAchievement[];
    /** 今年只做過一次的事；讀失敗時沒有 */
    once?: YearReviewOnce[];
    /** 選了點評角色、今年又聊過才有 */
    withChar?: YearReviewWithChar;
    /** 和點評角色的記憶；沒選點評角色、讀失敗時沒有，下面幾項同 */
    palace?: YearReviewPalace;
    chat?: YearReviewChat;
    affinity?: YearReviewAffinity | null;
    bondSpace?: YearReviewBondSpace | null;
    memos?: YearReviewMemos;
    meetings?: YearReviewMeetings;
    taYear?: YearReviewTaYear;
}

/** 只算和點評角色的部分（本人＋小號）：和 TA 的三頁用。 */
export interface YearReviewWithChar {
    /** 點評角色的 id（本人的） */
    id: string;
    /** 生成時的角色名 */
    name: string;
    messages: number;
    userChars: number;
    charChars: number;
    chatDays: number;
    /** 第一則私聊；沒有私聊過是 null */
    first: { at: number; daysAgo: number } | null;
    /** 12 個月各月則數 */
    months: number[];
    streak: { days: number; from: string; to: string } | null;
    /**
     * 跟 TA 見面的場次（TA 那條線上的，演的那場也算）、跟 TA 打的電話。
     * 2026-12-31 以前存的快照沒有：那時「見面與電話」那頁寫的是跟所有角色加起來的。
     */
    meet?: { encounters: number; calls: number; callSeconds: number };
}

/** 說過話的日子照則數從少到多排，前三分之一算 1，中間算 2，最多的算 3。 */
export function dayLights(days: number[]): string {
    const spoken = days.filter(n => n > 0).sort((a, b) => a - b);
    if (!spoken.length) return '';
    const [low, high] = [spoken[Math.floor(spoken.length / 3)], spoken[Math.floor(spoken.length * 2 / 3)]];
    return days.map(n => (!n ? 0 : n >= high ? 3 : n >= low ? 2 : 1)).join('');
}

type Named = { id: string; name: string; altOf?: string };

/** 組快照要的全部原料，都是已經讀好的數。 */
export interface YearReviewSources {
    year: number;
    now: number;
    stats: UsageStats;
    /** 演的那場的故事 id → 主角 */
    storyHost: Record<string, string>;
    /** 幾張功能表各自的計數，讀失敗的那項是 null */
    features: Record<keyof FeatureCounts, FeatureCount | null> | null;
    /** 表情包總數；讀失敗是 null */
    emojis: number | null;
    /** 記憶宮殿：當年記下幾件、各房間幾件；讀失敗是 null */
    palace: { newThisYear: number; rooms: Partial<Record<MemoryRoom, number>> } | null;
    characters: Named[];
    groups: Named[];
    /** 記憶宮殿「用戶房間」顯示成「某某的房間」要用 */
    userName: string;
    /** 選書用的亂數 */
    random?: () => number;
}

const daysBetween = (at: number, now: number) =>
    Math.max(0, getCalendarDayDifference(getLocalDateKey(new Date(at)), getLocalDateKey(new Date(now))) ?? 0);

/** 本人＋小號的 id，本人在前 */
export function ownIds(characters: Named[], charId: string): string[] {
    return [charId, ...characters.filter(c => c.altOf === charId && c.id !== charId).map(c => c.id)];
}

/** 把和這個角色的部分補進快照；今年沒聊過就不補，報告裡也就沒有和 TA 的那幾頁。 */
export function addCharacterNumbers(numbers: YearReviewNumbers, stats: UsageStats, char: Named, ids: string[], storyHost: Record<string, string> = {}): YearReviewNumbers {
    const { messages, userChars, assistantChars, chatDays, months, streak, firstPrivateAt } = summarizeCharacterYear(stats, ids, numbers.year, { storyHost });
    if (!messages) return numbers;
    const meet = { encounters: 0, calls: 0, callSeconds: 0 };
    for (const o of summarizeUsage(stats, numbers.year, { storyHost }).objects) {
        if (o.kind !== 'character' || !ids.includes(o.id)) continue;
        meet.encounters += o.encounters;
        meet.calls += o.calls;
        meet.callSeconds += o.callSeconds;
    }
    return {
        ...numbers,
        withChar: {
            id: char.id, name: char.name, messages, userChars, charChars: assistantChars, chatDays, months, streak,
            first: firstPrivateAt === null ? null : { at: firstPrivateAt, daysAgo: daysBetween(firstPrivateAt, numbers.computedAt) },
            meet,
        },
    };
}

/** 純函式：原料 → 快照。 */
export function buildYearReviewNumbers(src: YearReviewSources): YearReviewNumbers {
    const { year, now, stats, features } = src;
    const options = { storyHost: src.storyHost };
    const thisYear = summarizeUsage(stats, year, options);
    const allTime = summarizeUsage(stats, 'all', options);
    const ownerOf = ownerResolver(src.characters);

    const names = { character: new Map(src.characters.map(c => [c.id, c.name])), group: new Map(src.groups.map(g => [g.id, g.name])) };
    const nameOf = (kind: 'character' | 'group', id: string) =>
        names[kind].get(kind === 'character' ? ownerOf(id) : id) ?? (kind === 'group' ? DELETED_GROUP_LABEL : DELETED_CHARACTER_LABEL);

    const firstAt = allTime.firstUserMessageAt;
    const chars = thisYear.userChars + thisYear.assistantChars;

    const topChars = buildUsageRanking(thisYear.objects, src.characters, src.groups).slice(0, 3).map(row => {
        const id = row.deleted ? null : row.id;
        // 已刪除的那行、併了小號的那行是好幾個對象合起來的，各自的天數會重疊，不給天數
        const own = id === null ? [] : thisYear.objects.filter(o => o.kind === row.kind && (row.kind === 'group' ? o.id === id : ownerOf(o.id) === id));
        const chatDays = own.length === 1 ? own[0].chatDays : null;
        return { id, kind: row.kind, name: row.name, messages: row.messages, chatDays };
    });

    const peak = Math.max(...thisYear.hours);
    const night = thisYear.latestNight;

    let topRoom: YearReviewNumbers['memory']['topRoom'] = null;
    for (const [room, count] of Object.entries(src.palace?.rooms ?? {}) as [MemoryRoom, number][]) {
        if (count > 0 && (!topRoom || count > topRoom.count)) topRoom = { room, name: getRoomLabel(room, src.userName || undefined), count };
    }

    const inYear = (count: FeatureCount | null | undefined) => (count ? count.byYear?.[year] ?? 0 : null);
    const lifeCandidates: { key: YearReviewLifeKey; count: number | null; allTime: boolean }[] = [
        { key: 'diaries', count: inYear(features?.diaries), allTime: false },
        { key: 'bankTransactions', count: inYear(features?.bankTransactions), allTime: false },
        { key: 'songs', count: inYear(features?.songs), allTime: false },
        { key: 'momentPosts', count: inYear(features?.momentPosts), allTime: false },
        { key: 'anniversaries', count: inYear(features?.anniversaries), allTime: false },
        { key: 'gallery', count: features?.gallery?.total ?? null, allTime: true },
        { key: 'emojis', count: src.emojis, allTime: true },
    ];
    const lifeItems = lifeCandidates.filter((item): item is YearReviewNumbers['life']['items'][number] => !!item.count && item.count > 0);

    const pairRows = buildPairRanking(thisYear.pairs, src.characters);
    const memories = src.palace ? src.palace.newThisYear : null;
    const diaries = inYear(features?.diaries);

    return {
        year,
        computedAt: now,
        firstDay: firstAt === null ? null : { at: firstAt, daysAgo: daysBetween(firstAt, now) },
        total: {
            messages: thisYear.messages,
            chars,
            userMessages: thisYear.userMessages,
            chatDays: thisYear.chatDays,
            book: pickBookComparison(chars, src.random),
            allTimeMessages: allTime.messages,
        },
        topChars,
        hours: {
            distribution: thisYear.hours,
            peakHour: peak > 0 ? thisYear.hours.indexOf(peak) : null,
            latestNight: night ? { at: night.timestamp, name: nameOf(night.kind, night.id), kind: night.kind, id: night.kind === 'character' ? ownerOf(night.id) : night.id } : null,
            busiestDay: thisYear.busiestDay,
            longestStreak: thisYear.longestStreak,
        },
        meet: { encounters: thisYear.encounters, calls: thisYear.calls, callSeconds: thisYear.callSeconds },
        memory: { newThisYear: memories, topRoom, memos: inYear(features?.memos) },
        life: { items: lifeItems },
        pairs: {
            messages: thisYear.pairMessages,
            top: pairRows[0] ? { names: pairRows[0].names, messages: pairRows[0].messages } : null,
        },
        lights: dayLights(summarizeDays(stats, year)),
        achievements: buildYearReviewAchievements(thisYear, { memories, diaries }),
    };
}

/** 分頁讀一次 memory_nodes：當年記下幾件、全部時間各房間幾件（摘要、被合併或重整掉的、年度報告寫進去的那條都不算）。 */
export async function readPalaceTotals(year: number): Promise<{ newThisYear: number; rooms: Partial<Record<MemoryRoom, number>> }> {
    const rooms: Partial<Record<MemoryRoom, number>> = {};
    let newThisYear = 0;
    let after: IDBValidKey | null = null;
    for (;;) {
        const page = await DB.getStoreRowsPage('memory_nodes', after, 500);
        for (const node of page.rows as MemoryNode[]) {
            if (!node || !isRememberedNode(node)) continue;
            if (node.room) rooms[node.room] = (rooms[node.room] ?? 0) + 1;
            if (typeof node.createdAt === 'number' && new Date(node.createdAt).getFullYear() === year) newThisYear++;
        }
        if (page.lastKey === null || page.rows.length < 500) break;
        after = page.lastKey;
    }
    return { newThisYear, rooms };
}

/**
 * 從本機讀出全部原料再組快照。stats 不傳就核對刷新一次本機統計（快取新鮮時很快）。
 * 角色和群聊清單由呼叫的地方給（畫面手上本來就有）。
 */
export async function collectYearReviewNumbers(input: {
    characters: CharacterProfile[];
    groups: Pick<GroupProfile, 'id' | 'name'>[];
    userName: string;
    now?: number;
    stats?: UsageStats;
    onProgress?: (progress: { read: number; total: number }) => void;
    signal?: AbortSignal;
    random?: () => number;
}): Promise<YearReviewNumbers> {
    const stats = input.stats ?? (await refreshUsageStats({ onProgress: input.onProgress, signal: input.signal })).stats;
    const [features, emojis, palace, once] = await Promise.all([
        readFeatureCounts().catch(() => null),
        DB.countStoreRows('emojis').catch(() => null),
        readPalaceTotals(YEAR_REVIEW_YEAR).catch(() => null),
        readYearReviewOnce(input.characters, YEAR_REVIEW_YEAR).catch(error => {
            console.warn('[YearReview] 只有過一次的事沒能讀出來，這份報告不帶那一頁', error);
            return undefined;
        }),
    ]);
    const numbers = buildYearReviewNumbers({
        year: YEAR_REVIEW_YEAR,
        now: input.now ?? Date.now(),
        stats, storyHost: storyHostMap(input.characters), features, emojis, palace,
        characters: input.characters, groups: input.groups, userName: input.userName,
        random: input.random,
    });
    return once ? { ...numbers, once } : numbers;
}

/**
 * 點評角色那幾頁：和 TA 的數字、記憶、聊天裡翻出來的、好感度、羈絆、記事牆、見面、TA 的這一年。
 * 私聊只讀一趟（聊天那頁和見面那頁共用）；哪一頁讀失敗就不帶那一頁，不拖累其他頁。
 */
export async function collectYearReviewCharacter(input: {
    numbers: YearReviewNumbers;
    stats: UsageStats;
    char: CharacterProfile;
    characters: CharacterProfile[];
    userName: string;
    signal?: AbortSignal;
}): Promise<YearReviewNumbers> {
    const { char, characters, stats } = input;
    const year = input.numbers.year;
    const ids = ownIds(characters, char.id);
    const storyHost = storyHostMap(characters);
    const withChar = addCharacterNumbers(input.numbers, stats, char, ids, storyHost);
    if (!withChar.withChar) return withChar;
    const now = withChar.computedAt;
    const profiles = characters.filter(c => ids.includes(c.id));
    const names = new Map(characters.map(c => [c.id, c.name]));
    const ownerOf = ownerResolver(characters);
    const nameOf = (id: string) => names.get(ownerOf(id));
    const warn = (what: string) => (error: unknown) => { console.warn(`[YearReview] ${what}沒能讀出來，這份報告不帶那一頁`, error); return undefined; };

    const meetingRows = new Map<string, number>();
    const [palace, chat, affinityLines, bondData, memos, stories] = await Promise.all([
        readYearReviewPalace(char, year, input.userName).catch(warn('和 TA 的記憶')),
        readYearReviewChat({ ids, name: char.name }, year, input.userName, now, input.signal, m => countMeetingRows(meetingRows, m)).catch(warn('聊天裡翻出來的')),
        DB.getAffinityRecords().then(records => readAffinityLines(ids, records, id => DB.getAffinityEvents(id))).catch(warn('好感度')),
        Promise.all([DB.getAllBonds(), DB.getAllBondEntries(), DB.getAllBondLedger(), DB.getAllMallOrders()]).catch(warn('羈絆')),
        Promise.all(ids.map(id => MemoDB.getByCharId(id))).then(list => list.flat()).catch(warn('記事牆')),
        DB.getDateStories().catch(warn('見面')),
    ]);
    const pairs = summarizeUsage(stats, year, { storyHost }).pairs;
    return {
        ...withChar,
        ...(palace ? { palace } : {}),
        ...(chat ? { chat } : {}),
        ...(affinityLines ? { affinity: buildYearReviewAffinity(affinityLines, year, now) } : {}),
        ...(bondData ? {
            bondSpace: buildCharBondSpace({
                char, profiles, charIds: ids, year, now,
                bonds: bondData[0], bondEntries: bondData[1], ledger: bondData[2], orders: bondData[3],
            }),
        } : {}),
        ...(memos ? { memos: buildYearReviewMemos(memos, year) } : {}),
        ...(stories && chat ? { meetings: buildYearReviewMeetings({ stories, charIds: ids, year, rows: meetingRows, nameOf }) } : {}),
        taYear: buildYearReviewTaYear(pairs, ids, nameOf, ownerOf),
    };
}

/** 選點評角色用：照當年和這個角色（含小號）的則數從多到少排，沒聊過的排在後面、保持原順序；小號不列。 */
/** 今年和每位角色聊的則數，小號併進本人；選人頁那行「今年聊了幾則」和排序同一份。 */
export function yearMessagesByOwner<T extends { id: string; altOf?: string }>(
    stats: UsageStats, characters: T[], year = YEAR_REVIEW_YEAR, storyHost: Record<string, string> = {},
): Map<string, number> {
    const ownerOf = ownerResolver(characters.map(c => ({ ...c, name: '' })));
    const messages = new Map<string, number>();
    for (const o of summarizeUsage(stats, year, { storyHost }).objects) {
        if (o.kind !== 'character') continue;
        const owner = ownerOf(o.id);
        messages.set(owner, (messages.get(owner) ?? 0) + o.messages);
    }
    return messages;
}

export function sortCharactersByYearMessages<T extends { id: string; altOf?: string }>(
    stats: UsageStats, characters: T[], year = YEAR_REVIEW_YEAR, storyHost: Record<string, string> = {},
): T[] {
    const messages = yearMessagesByOwner(stats, characters, year, storyHost);
    const visible = characters.filter(c => !c.altOf || !characters.some(o => o.id === c.altOf));
    return [...visible].sort((a, b) => (messages.get(b.id) ?? 0) - (messages.get(a.id) ?? 0));
}
