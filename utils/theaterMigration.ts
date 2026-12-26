/**
 * 舊劇情搬成一場見面（plans/meeting-merge.md 第 8 節、第 6 批）。純邏輯：給一齣劇情和它的訊息，
 * 算出要存的那場見面（DateStory）和每則訊息搬家後的樣子；寫庫在 components/date/theaterMigrationRun.ts。
 *
 * - 主角＝第一位還在的演員（你演的角色不算）。這場掛在主角那條線上。
 * - **真實時間陪伴**：每段在主角那條線上本來就有一份鏡像，它直接變成正本（id 不變，私聊裡的順序、
 *   記憶宮殿與羈絆指著它的都不用改）；其他演員的鏡像變成副本。主角那段沒在場、沒有鏡像的，
 *   把劇情中央線程那則原地搬到主角那條線當正本（主角那邊照 witnessedBy 當沒看到）。
 *   只有一位演員、一張你、就是那條線的你：變成一般的一對一見面。
 * - **虛構劇場**：中央線程那幾則原地搬進演戲線程（`meet-play:<這場 id>`），演後筆記的「寫到哪」跟著指過去。
 * - 事件盒變成這場的總結（前情提要）；向量分區（`story-theater:<劇情 id>`）留著，這場照樣從那裡召回。
 * - 每則記 `dateLegacyTheater`（搬家前的樣子一起存，之後要還原照它）；這場記 `fromTheaterId`。
 * - 這場的 id 是固定的（theaterStoryId），已經有了就不再搬；還原舊備份時劇情和訊息回到搬家前，會再搬一次。
 */

import type { CharacterProfile, DateStory, DateStorySummary, DateStoryTime, Message, StoryTheaterEntry, StoryTheaterMaskSelection, UserProfile } from '../types';
import { lineFor, lineKey } from './chatLine';
import { DATE_MIRROR_SOURCE } from './meetingCastMeta';
import { castNote } from './meetingMirror';
import { playThreadId } from './meetingCast';
import { globalPersonaKey } from './userPersona';
import type { LegacyTheaterStamp } from './legacyTheaterMeta';

/** 這齣劇情搬過來那場見面的 id（固定的，才認得出搬過了沒） */
export const theaterStoryId = (theaterId: string): string => `theater-${theaterId}`;

/** 舊劇情的向量分區（虛構劇場封存成向量的舊正文；跟 utils/storyTheater.ts 的 storyTheaterThreadId 同一個） */
export const theaterVectorPartition = (theaterId: string): string => `story-theater:${theaterId}`;

export type TheaterActor = Pick<CharacterProfile, 'id' | 'name' | 'primaryPersonaKey' | 'knownPersonaKeys'>;

export interface TheaterMigrationInput {
    entry: StoryTheaterEntry;
    /** 劇情中央線程的訊息（`story-theater:<id>`） */
    centrals: Message[];
    /** 各角色線上這齣劇情的鏡像（source story_theater_memory、theaterId 是它；含「你不在的時候」、演後筆記） */
    mirrors: Message[];
    /** 角色（補好關係線欄位） */
    characters: TheaterActor[];
    profileBase: UserProfile;
    /** 每個角色記憶宮殿的水位線（整理到哪一則）：已經被各自那條線整理過的段落不再由見面那條整理 */
    highWaterMarks?: Record<string, number>;
    now: number;
}

export interface TheaterMigrationPlan {
    story: DateStory;
    /** 要整列換掉的訊息（id 不變） */
    rows: Message[];
    /** 統計：一共幾段、幾份副本 */
    counts: { segments: number; mirrors: number; moved: number };
}

export type TheaterMigrationSkip = { skip: 'no-actor' };

const THEATER_KEY = /^theater[A-Z]/;

/** 拿掉劇情那套欄位（theater*、source），其他照留（翻譯、表情回應、時間跳轉…） */
const keepNonTheater = (metadata: Record<string, unknown> | undefined): Record<string, unknown> => {
    const out: Record<string, unknown> = {};
    for (const [key, value] of Object.entries(metadata || {})) {
        if (key === 'source' || THEATER_KEY.test(key)) continue;
        out[key] = value;
    }
    return out;
};

const idList = (value: unknown): string[] => (Array.isArray(value) ? value.filter((id): id is string => typeof id === 'string' && !!id) : []);

const stampsOf = (value: unknown): Array<{ key: string; name: string }> | undefined => (Array.isArray(value)
    ? value.filter((item: any) => !!item && typeof item.key === 'string' && typeof item.name === 'string').map((item: any) => ({ key: item.key, name: item.name }))
    : undefined);

const beforeOf = (row: Message): LegacyTheaterStamp['before'] => ({
    charId: row.charId,
    ...(row.personaKey ? { personaKey: row.personaKey } : {}),
    timestamp: row.timestamp,
    metadata: { ...(row.metadata || {}) },
});

/** 劇情的在場（舊的 { type: 'user' } 換成當時那張卡）；真實時間陪伴只留身份卡 */
export function theaterPresence(entry: Pick<StoryTheaterEntry, 'presence' | 'mask' | 'writesToCharacterMemory'>, profileBase: UserProfile): StoryTheaterMaskSelection[] {
    const raw = entry.presence ? entry.presence : [entry.mask || { type: 'user' as const }];
    const seen = new Set<string>();
    const out: StoryTheaterMaskSelection[] = [];
    for (const item of raw) {
        const sel: StoryTheaterMaskSelection = item.type === 'user' ? { type: 'persona', key: globalPersonaKey(profileBase) } : item;
        if (entry.writesToCharacterMemory && sel.type !== 'persona') continue;
        const key = sel.type === 'persona' ? `p:${sel.key}` : `${sel.type}:${sel.id}`;
        if (seen.has(key)) continue;
        seen.add(key);
        out.push(sel);
    }
    return out;
}

/** 劇情的時間換成見面的：劇情沒設＝關閉（見面沒設是真實＋流動，要明講關閉） */
function storyTimeOf(entry: Pick<StoryTheaterEntry, 'time'>, idMap: Map<number, number>, storyId: string): DateStoryTime {
    if (!entry.time) return { source: 'off', flow: 'flowing' };
    const jumps = entry.time.jumps?.map(jump => {
        const { theaterId: _theater, messageId: rawId, ...rest } = jump;
        const messageId = rawId !== undefined ? (idMap.get(rawId) ?? rawId) : undefined;
        return { ...rest, ...(messageId !== undefined ? { messageId } : {}), storyId };
    });
    return { ...entry.time, ...(jumps ? { jumps } : {}) };
}

/** 事件盒 → 這場的總結（前情提要）；向量那種沒有文字，不算 */
const summariesOf = (entry: Pick<StoryTheaterEntry, 'archives'>): DateStorySummary[] => (entry.archives || [])
    .filter(archive => !!archive.summary?.trim())
    .map(archive => ({
        id: `theater-${archive.id}`,
        text: archive.summary!.trim(),
        fromMessageId: archive.fromMessageId,
        toMessageId: archive.toMessageId,
        messageCount: archive.messageCount,
        createdAt: archive.createdAt,
        kind: 'auto' as const,
    }))
    .sort((a, b) => a.fromMessageId - b.fromMessageId || a.createdAt - b.createdAt);

/** 主角那條線：主角收到最多鏡像的那條（一樣多照主線）；一份都沒有回 undefined */
function hostLineKeyOf(hostId: string, centrals: Message[]): string | undefined {
    const counts = new Map<string, number>();
    for (const central of centrals) {
        for (const key of Object.keys((central.metadata?.theaterMirrorIds || {}) as Record<string, unknown>)) {
            if (key.split('::')[0] !== hostId) continue;
            counts.set(key, (counts.get(key) || 0) + 1);
        }
    }
    if (!counts.size) return undefined;
    let best = hostId;
    let bestCount = counts.get(hostId) || 0;
    for (const [key, count] of counts) {
        if (count > bestCount) { best = key; bestCount = count; }
    }
    return best;
}

/** 主角一份鏡像都沒有：照在場的你裡它認識的第一張卡 */
function hostLineFromPresence(host: TheaterActor, personaKeys: string[]): string {
    const known = new Set([...(host.knownPersonaKeys || []), ...(host.primaryPersonaKey ? [host.primaryPersonaKey] : [])]);
    const key = personaKeys.find(k => known.has(k));
    return key ? lineKey(lineFor(host, key)) : host.id;
}

export function planTheaterMigration(input: TheaterMigrationInput): TheaterMigrationPlan | TheaterMigrationSkip {
    const { entry, profileBase, now } = input;
    const byId = new Map(input.characters.map(c => [c.id, c]));
    const presence = theaterPresence(entry, profileBase);
    const played = new Set(presence.flatMap(sel => (sel.type === 'character' ? [sel.id] : [])));
    const actorIds = [...new Set(entry.characterIds)].filter(id => byId.has(id) && !played.has(id));
    if (!actorIds.length) return { skip: 'no-actor' };
    const hostId = actorIds[0];
    const host = byId.get(hostId)!;
    const storyId = theaterStoryId(entry.id);
    const fiction = !entry.writesToCharacterMemory;
    const nameOf = (id: string) => byId.get(id)?.name;
    const title = entry.title?.trim() || '';

    const centrals = input.centrals
        .filter(m => m.metadata?.source === 'story_theater' && (m.role === 'user' || m.role === 'assistant'))
        .sort((a, b) => a.id - b.id);
    const mirrorById = new Map(input.mirrors.map(m => [m.id, m]));

    // 主角那條線（真實時間陪伴照鏡像落最多的那條；虛構劇場沒有線，掛主線）
    const personaKeys = presence.flatMap(sel => (sel.type === 'persona' ? [sel.key] : []));
    const hostKey = fiction ? hostId : (hostLineKeyOf(hostId, centrals) ?? hostLineFromPresence(host, personaKeys));
    const hostPersonaKey = hostKey.includes('::') ? hostKey.slice(hostKey.indexOf('::') + 2) : undefined;
    const anyCastChange = centrals.some(m => Array.isArray(m.metadata?.theaterOnStage) || !!m.metadata?.theaterCastChange);
    // 一位演員、一張你、就是主角那條線的你：一般的一對一見面
    const oneToOne = !fiction && actorIds.length === 1 && personaKeys.length === 1
        && lineKey(lineFor(host, personaKeys[0])) === hostKey && !anyCastChange;

    const stageOf = (central: Message): string[] | undefined => {
        if (oneToOne) return undefined;
        const raw = central.metadata?.theaterOnStage;
        if (!Array.isArray(raw)) return [...actorIds];
        const stage = actorIds.filter(id => raw.includes(id));
        return stage.length ? stage : [...actorIds];
    };

    const rows: Message[] = [];
    const idMap = new Map<number, number>();
    const counts = { segments: 0, mirrors: 0, moved: 0 };
    /** 每段：正本 id、誰看到了（正本在主角線上、主角在場才算；副本只算主看的那份）→ 算宮殿整理到哪 */
    const seen: Array<{ centralId: number; rows: Array<{ charId: string; id: number }> }> = [];

    const stampOf = (central: Message, extra: Partial<LegacyTheaterStamp>, before: Message): LegacyTheaterStamp => ({
        theaterId: entry.id,
        centralId: central.id,
        ...(central.metadata?.theaterAffinityInputs || central.metadata?.theaterAffinityInput || central.metadata?.theaterAffinityLanded
            ? { panel: {
                ...(central.metadata?.theaterAffinityInputs ? { affinityInputs: central.metadata.theaterAffinityInputs }
                    : central.metadata?.theaterAffinityInput ? { affinityInputs: [central.metadata.theaterAffinityInput] } : {}),
                ...(central.metadata?.theaterAffinityLanded ? { landed: central.metadata.theaterAffinityLanded } : {}),
            } }
            : {}),
        ...(central.metadata?.theaterArchived === true ? { archived: true as const } : {}),
        ...extra,
        before: beforeOf(before),
        at: now,
    });

    /** 正本的見面欄位（多人才有名單、在場、執筆；一對一只有 dateStoryId） */
    const centralFields = (central: Message, stage: string[] | undefined, note: string, writerLabel?: string): Record<string, unknown> => {
        const present = stampsOf(central.metadata?.theaterPresent);
        const writers = stampsOf(central.metadata?.theaterWriters);
        const change = central.metadata?.theaterCastChange;
        return {
            source: 'date',
            dateStoryId: storyId,
            ...(stage ? { dateOnStage: stage } : {}),
            ...(note ? { dateSceneNote: note } : {}),
            ...(writerLabel ? { dateWriterLabel: writerLabel } : {}),
            ...(!oneToOne && present ? { datePresent: present } : {}),
            ...(!oneToOne && central.role === 'user' && writers ? { dateWriters: writers } : {}),
            ...(!oneToOne && change && typeof change === 'object' && idList((change as any).before).length ? { dateCastChange: change } : {}),
            ...(central.metadata?.theaterContinue === true ? { meetingContinue: true } : {}),
        };
    };

    // 中央那則在「你不在的時候」記的副本 id → 這段
    const hearsayCentral = new Map<number, Message>();
    for (const central of centrals) {
        const ids = Array.isArray(central.metadata?.theaterHearsayIds) ? central.metadata!.theaterHearsayIds as unknown[] : [];
        for (const id of ids) if (typeof id === 'number') hearsayCentral.set(id, central);
    }

    for (const central of centrals) {
        const stage = stageOf(central);
        counts.segments += 1;
        if (fiction) {
            // 原地搬進演戲線程
            const row: Message = {
                ...central,
                charId: playThreadId(storyId),
                metadata: {
                    ...keepNonTheater(central.metadata),
                    ...centralFields(central, stage, castNote(stage || [hostId], hostId, nameOf)),
                    dateLegacyTheater: stampOf(central, {}, central),
                },
            };
            delete (row as { personaKey?: string }).personaKey;
            rows.push(row);
            idMap.set(central.id, central.id);
            seen.push({ centralId: central.id, rows: [] });
            continue;
        }

        const mirrorIds = (central.metadata?.theaterMirrorIds || {}) as Record<string, number>;
        const hostMirror = mirrorById.get(Number(mirrorIds[hostKey]));
        const hostOnStage = !stage || stage.includes(hostId);
        const cast = stage ? castNote(stage, hostId, nameOf) : '';
        let centralRow: Message;
        if (hostMirror) {
            const note = [cast, typeof hostMirror.metadata?.theaterSceneNote === 'string' ? hostMirror.metadata.theaterSceneNote : ''].filter(Boolean).join('；');
            const writerLabel = typeof hostMirror.metadata?.theaterWriterLabel === 'string' ? hostMirror.metadata.theaterWriterLabel : undefined;
            centralRow = {
                ...hostMirror,
                timestamp: central.timestamp,
                metadata: {
                    ...keepNonTheater(hostMirror.metadata),
                    ...(central.metadata?.timeJump ? { timeJump: central.metadata.timeJump } : {}),
                    ...centralFields(central, stage, oneToOne ? '' : note, oneToOne ? undefined : writerLabel),
                    dateLegacyTheater: stampOf(central, {}, hostMirror),
                },
            };
        } else {
            // 主角這段沒有鏡像（沒在場）：中央那則原地搬到主角那條線
            centralRow = {
                ...central,
                charId: hostId,
                ...(hostPersonaKey ? { personaKey: hostPersonaKey } : {}),
                metadata: {
                    ...keepNonTheater(central.metadata),
                    ...centralFields(central, stage, cast),
                    dateLegacyTheater: stampOf(central, {}, central),
                },
            };
            if (!hostPersonaKey) delete (centralRow as { personaKey?: string }).personaKey;
            counts.moved += 1;
        }
        const centralId = centralRow.id;
        idMap.set(central.id, centralId);
        const dateMirrorIds: Record<string, number> = {};
        const segSeen: Array<{ charId: string; id: number }> = hostOnStage ? [{ charId: hostId, id: centralId }] : [];
        for (const [key, rawId] of Object.entries(mirrorIds)) {
            const mirror = mirrorById.get(Number(rawId));
            if (!mirror || mirror.id === centralId) continue;
            const mirrorChar = key.split('::')[0];
            const secondary = mirror.metadata?.theaterMirrorSecondary === true || mirrorChar === hostId;
            const note = [stage ? castNote(stage, mirrorChar, nameOf) : '', typeof mirror.metadata?.theaterSceneNote === 'string' ? mirror.metadata.theaterSceneNote : ''].filter(Boolean).join('；');
            const withKeys = idList(mirror.metadata?.theaterWithKeys);
            const writerLabel = typeof mirror.metadata?.theaterWriterLabel === 'string' ? mirror.metadata.theaterWriterLabel : '';
            rows.push({
                ...mirror,
                timestamp: central.timestamp,
                metadata: {
                    ...keepNonTheater(mirror.metadata),
                    source: DATE_MIRROR_SOURCE,
                    dateStoryId: storyId,
                    dateCentralId: centralId,
                    ...(title ? { dateTitle: title } : {}),
                    ...(secondary ? { dateMirrorSecondary: true } : {}),
                    ...(withKeys.length ? { dateWithKeys: withKeys } : {}),
                    ...(note ? { dateSceneNote: note } : {}),
                    ...(writerLabel ? { dateWriterLabel: writerLabel } : {}),
                    dateLegacyTheater: stampOf(central, {}, mirror),
                },
            });
            dateMirrorIds[key] = mirror.id;
            counts.mirrors += 1;
            if (!secondary) segSeen.push({ charId: mirror.charId, id: mirror.id });
        }
        if (Object.keys(dateMirrorIds).length) centralRow.metadata = { ...centralRow.metadata, dateMirrorIds };
        rows.push(centralRow);
        seen.push({ centralId, rows: segSeen });
    }

    // 「你不在的時候」（回來的人大概知道）：變成見面的聽說副本
    if (!fiction) {
        for (const mirror of input.mirrors) {
            if (mirror.metadata?.theaterHearsay !== true || mirror.metadata?.theaterId !== entry.id) continue;
            const central = hearsayCentral.get(mirror.id);
            const centralId = central ? idMap.get(central.id) : undefined;
            const withKeys = idList(mirror.metadata?.theaterWithKeys);
            const note = typeof mirror.metadata?.theaterSceneNote === 'string' ? mirror.metadata.theaterSceneNote : '';
            rows.push({
                ...mirror,
                ...(central ? { timestamp: central.timestamp } : {}),
                metadata: {
                    ...keepNonTheater(mirror.metadata),
                    source: DATE_MIRROR_SOURCE,
                    dateStoryId: storyId,
                    ...(centralId ? { dateCentralId: centralId } : {}),
                    ...(title ? { dateTitle: title } : {}),
                    dateHearsay: true,
                    ...(mirror.metadata?.theaterMirrorSecondary === true ? { dateMirrorSecondary: true } : {}),
                    ...(withKeys.length ? { dateWithKeys: withKeys } : {}),
                    ...(note ? { dateSceneNote: note } : {}),
                    dateLegacyTheater: { theaterId: entry.id, centralId: central?.id ?? 0, before: beforeOf(mirror), at: now } satisfies LegacyTheaterStamp,
                },
            });
            counts.mirrors += 1;
        }
    }

    // 演後筆記：「寫到哪」照演戲線程認（中央那幾則搬過去 id 不變，theaterRecapThrough 照舊對得上）
    if (fiction) {
        for (const mirror of input.mirrors) {
            if (mirror.metadata?.theaterPlayRecap !== true || mirror.metadata?.theaterId !== entry.id) continue;
            rows.push({ ...mirror, metadata: { ...(mirror.metadata || {}), theaterId: playThreadId(storyId), legacyTheaterId: entry.id } });
        }
    }

    // 記憶宮殿：每個看到的人都已經被自己那條線整理過的那幾段，不再由見面那條整理
    const hwm = input.highWaterMarks || {};
    let palaceThrough: number | undefined;
    if (!fiction) {
        for (const seg of seen) {
            if (!seg.rows.every(r => r.id <= (hwm[r.charId] ?? 0))) break;
            palaceThrough = seg.centralId;
        }
    }

    const lastArchived = fiction ? [...centrals].reverse().find(m => m.metadata?.theaterArchived === true)?.id : undefined;
    const summaries = summariesOf(entry);
    const lastAt = centrals.length ? Math.max(...centrals.map(m => m.timestamp || 0)) : 0;
    const story: DateStory = {
        id: storyId,
        charId: hostId,
        ...(hostPersonaKey ? { personaKey: hostPersonaKey } : {}),
        status: 'ongoing',
        ...(title ? { title } : {}),
        ...(entry.premise?.trim() ? { scenario: entry.premise.trim() } : {}),
        createdAt: entry.createdAt || now,
        updatedAt: Math.max(entry.updatedAt || 0, lastAt) || now,
        time: storyTimeOf(entry, idMap, storyId),
        ...(summaries.length ? { summaries } : {}),
        ...(lastArchived ? { summarizedThroughId: lastArchived } : {}),
        ...(palaceThrough !== undefined ? { palaceExtractedThroughId: palaceThrough, palaceExtractedAt: now } : {}),
        ...(!oneToOne && actorIds.length > 1 ? { cast: actorIds } : {}),
        ...(!oneToOne && entry.offstageIds?.length ? (() => {
            const off = entry.offstageIds!.filter(id => actorIds.includes(id));
            return off.length && off.length < actorIds.length ? { offstageIds: off } : {};
        })() : {}),
        ...(entry.castAuto === false ? { castAuto: false } : {}),
        ...(entry.returnKnowledge === 'gist' ? { returnKnowledge: 'gist' as const } : {}),
        ...(!oneToOne ? { presence } : {}),
        ...(fiction ? { fiction: true as const } : {}),
        ...(fiction && entry.carryCharacterMemory ? { carryMemory: true } : {}),
        ...(fiction && entry.playMemoryAuto === false ? { playMemoryAuto: false } : {}),
        fromTheaterId: entry.id,
        ...(fiction && entry.archives?.some(a => a.strategy === 'vector') ? { theaterVector: true } : {}),
    };
    return { story, rows, counts };
}
