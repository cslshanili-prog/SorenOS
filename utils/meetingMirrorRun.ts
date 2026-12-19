/**
 * 見面訊息的寫庫（plans/meeting-merge.md 第 2 節）：存一段、改、刪、重擲。
 *
 * - **一對一照舊**：每個函式在一對一的那場（或不是多人的段落）都走原本那個 DB 呼叫，存的東西一字不差。
 * - **多人**：正本記在場名單（`dateOnStage`）和主角那句，在場的其他角色各寫一份副本，跟正本同一個事務；
 *   改內容、刪除時正本和副本一起動（一個事務）。
 * - 正本被別的路改過（照片沖洗好、補譯文…）之後叫 syncMeetingMirrors 把副本補齊。
 * - 清理主角的聊天紀錄只刪主角那份正本：別人線上的副本留著（他們記得），對不到正本也不收。
 * 落哪、長什麼樣是 utils/meetingMirror.ts 的純邏輯。
 */

import type { CharacterProfile, DateStory, Message, UserProfile } from '../types';
import { DB } from './db';
import { withLineFields } from './chatLine';
import { hasMeetingPresence, isFictionMeeting, isGroupMeeting, meetingCast, meetingThreadOf, playThreadId, segmentStage } from './meetingCast';
import {
    DATE_MIRROR_SOURCE, dateCentralIdOf, dateMirrorIdsOf, dateOnStageOf, datePresentOf, dateWritersOf, isDateMirror, isMultiMeetingRow,
    meetingStoryIdOf, stampPersonaKeys,
} from './meetingCastMeta';
import {
    centralMeetingMeta, hostSceneNote, meetingHostLine, meetingMirrorTargets, meetingTitleOf, mirrorRow, planMirrorSync, stripMeetingMeta,
    type MeetingActor,
} from './meetingMirror';
import { asTheaterWriterRows, meetingDefaultWriterKeys, meetingLinePersonaKey, meetingWriters, resolveMeetingPresence } from './meetingPresence';
import { presentStamps } from './storyPresence';
import type { DatePresentStamp } from './meetingCastMeta';

type NewRow = Omit<Message, 'id' | 'timestamp'> & { timestamp?: number };
type StoryRef = Pick<DateStory, 'id' | 'charId' | 'personaKey' | 'title' | 'cast' | 'offstageIds'> & Partial<Pick<DateStory, 'presence' | 'fiction'>>;

/** 這場的你（沒設過在場的你：主角那條線的那張卡） */
export const meetingPersonaKeys = (story: Pick<DateStory, 'personaKey'>, host: CharacterProfile | undefined, profileBase: UserProfile): string[] => {
    const key = meetingLinePersonaKey(story, host, profileBase);
    return key ? [key] : [];
};

/**
 * 設過在場的你時，這段要記的在場（datePresent）與執筆（dateWriters）；帶進來的有就照帶進來的。
 * - 在場：你寫的那段照這場現在選的；角色寫的那段照它回的那則（最近一則你寫的），開場照現在選的。
 * - 執筆：你寫的才有，「繼續」那輪不記；沒帶就照「這段是誰」的預設（上一段寫的那幾位裡還在場的）。
 */
async function presenceStampsFor(
    row: NewRow,
    story: StoryRef,
    recent: Message[],
    lineKey: string | undefined,
    profileBase: UserProfile,
): Promise<{ datePresent: DatePresentStamp[]; dateWriters?: DatePresentStamp[] }> {
    const meta = { metadata: row.metadata, role: row.role } as Pick<Message, 'metadata' | 'role'>;
    const [characters, masks] = story.fiction
        ? await Promise.all([DB.getAllCharacters().catch(() => [] as CharacterProfile[]), DB.getStoryTheaterMasks().catch(() => [])])
        : [[] as CharacterProfile[], []];
    const present = resolveMeetingPresence(story, lineKey, profileBase, characters, masks);
    let datePresent = datePresentOf(meta);
    if (!datePresent && row.role === 'assistant' && !row.metadata?.isOpening) {
        const lastUser = [...recent].reverse().find(m => m.role === 'user');
        datePresent = datePresentOf(lastUser);
    }
    datePresent ??= presentStamps(present);
    if (row.role !== 'user' || row.metadata?.meetingContinue === true) return { datePresent };
    const dateWriters = dateWritersOf(meta) ?? presentStamps(meetingWriters(present, meetingDefaultWriterKeys(present, recent)));
    return { datePresent, dateWriters };
}

/** 這場在這一段之前最近幾則（找最近執筆的是誰） */
async function recentStoryRows(row: NewRow, storyId: string): Promise<Message[]> {
    const line = { charId: row.charId, ...(row.personaKey ? { personaKey: row.personaKey } : {}) };
    const rows = await DB.getRecentMessagesByCharIdAndSource(line, 'date', 60).catch(() => [] as Message[]);
    return rows.filter(m => meetingStoryIdOf(m) === storyId);
}

/** 讀這場的角色檔案（補好關係線欄位） */
async function loadActors(ids: string[], profileBase: UserProfile): Promise<Map<string, CharacterProfile>> {
    const out = new Map<string, CharacterProfile>();
    await Promise.all(ids.map(async id => {
        const char = await DB.getCharacter(id).catch(() => undefined);
        if (char) out.set(id, withLineFields(profileBase, char));
    }));
    return out;
}

/**
 * 存一段見面訊息。row 是原本要交給 DB.saveMessage 的那列（帶 source 'date'、dateStoryId）。
 * 一對一：就是 DB.saveMessage(row)。多人：正本記名單，在場的其他角色寫副本，一個事務。
 * stage：重擲時照那段開始時的名單；沒給用 row 裡記的、再沒有就照這場現在的名單。
 */
export async function saveDateRow(row: NewRow, story: StoryRef | null | undefined, opts: { stage?: string[] } = {}): Promise<number> {
    if (!story || !isGroupMeeting(story)) return DB.saveMessage(row);
    // 演的那場（plans/meeting-merge.md 7.3）：正本放演戲線程，不放任何人的線、不寫副本
    const fiction = isFictionMeeting(story);
    if (fiction) row = playThreadRow(row, story.id);
    const carried = dateOnStageOf({ metadata: row.metadata });
    const stage = opts.stage || carried || segmentStage(story);
    if (!stage) return DB.saveMessage(row);
    const profileBase = ((await DB.getUserProfile().catch(() => null)) || {}) as UserProfile;
    const actors = await loadActors([...new Set([story.charId, ...stage])], profileBase);
    const nameOf = (id: string) => actors.get(id)?.name;
    const timestamp = typeof row.timestamp === 'number' ? row.timestamp : Date.now();
    const host = actors.get(story.charId);

    // 在場的你：設過就照這段記的（沒記就這裡補上）；沒設過是主角那條線那張卡
    const presence = hasMeetingPresence(story);
    const hostLinePersonaKey = presence ? (meetingLinePersonaKey(story, host, profileBase) ?? '') : undefined;
    const recent = presence ? await recentStoryRows(row, story.id) : [];
    const stamps: { datePresent?: DatePresentStamp[]; dateWriters?: DatePresentStamp[] } = presence
        ? await presenceStampsFor(row, story, recent, hostLinePersonaKey || undefined, profileBase)
        : {};
    if (presence) row = { ...row, metadata: { ...(row.metadata || {}), ...stamps } };
    const presentPersonaKeys = !presence ? meetingPersonaKeys(story, host, profileBase) : stampPersonaKeys(stamps.datePresent);
    const writerKeys = presence && row.role === 'user' ? (stamps.dateWriters ? stampPersonaKeys(stamps.dateWriters) : presentPersonaKeys) : undefined;
    const storyMsgs = presence ? asTheaterWriterRows(recent) : undefined;
    const hostLine = !fiction && presence && host && stage.includes(story.charId)
        ? meetingHostLine({ host: host as MeetingActor, profileBase, presentPersonaKeys, role: row.role, writerKeys, storyMsgs, hostLinePersonaKey })
        : null;

    const note = [hostSceneNote(stage, story.charId, nameOf), hostLine?.note || ''].filter(Boolean).join('；');
    const central: NewRow = {
        ...row,
        timestamp,
        metadata: { ...stripMeetingMeta(row.metadata), ...centralMeetingMeta(stage, note, undefined, hostLine?.writerLabel) },
    };
    const targets = fiction ? [] : meetingMirrorTargets({
        stage,
        hostId: story.charId,
        actors: actors as ReadonlyMap<string, MeetingActor>,
        profileBase,
        presentPersonaKeys,
        role: row.role,
        ...(presence ? { writerKeys, storyMsgs, hostLinePersonaKey } : {}),
    });
    const mirrors = targets.map(target => ({
        key: target.key,
        // centralId 由 DB 在同一個事務裡補上
        row: mirrorRow({ ...central, timestamp } as Message, 0, target, story) as NewRow,
    }));
    if (!mirrors.length) return DB.saveMessage(central);
    const { id } = await DB.saveMessageWithMirrors(central, mirrors, { centralIdField: 'dateCentralId', mirrorIdsField: 'dateMirrorIds' });
    return id;
}

/** 演的那場的一列：搬到演戲線程（charId 換成 meet-play:<故事 id>，不帶 personaKey） */
export function playThreadRow<T extends { charId: string; personaKey?: string }>(row: T, storyId: string): T {
    const { personaKey: _line, ...rest } = row;
    return { ...rest, charId: playThreadId(storyId) } as T;
}

/** 這幾則正本連同副本的 id（多人的段落才讀庫拿最新的副本清單） */
async function withMirrorIds(messages: Array<Pick<Message, 'id' | 'metadata'>>): Promise<number[]> {
    const ids = new Set<number>();
    for (const message of messages) {
        ids.add(message.id);
        if (!isMultiMeetingRow(message)) continue;
        const fresh = await DB.getMessageById(message.id).catch(() => null);
        for (const mirrorId of dateMirrorIdsOf(fresh || message)) ids.add(mirrorId);
    }
    return [...ids];
}

/** 刪一則見面訊息：一對一就是 DB.deleteMessage；多人的段落連副本一起刪（一個事務） */
export async function deleteDateRow(message: Pick<Message, 'id' | 'metadata'>): Promise<void> {
    if (!isMultiMeetingRow(message)) return DB.deleteMessage(message.id);
    return DB.deleteMessages(await withMirrorIds([message]));
}

/** 刪好幾則：一對一就是 DB.deleteMessages；有多人的段落就連副本 */
export async function deleteDateRows(messages: Array<Pick<Message, 'id' | 'metadata'>>): Promise<void> {
    if (!messages.some(isMultiMeetingRow)) return DB.deleteMessages(messages.map(m => m.id));
    return DB.deleteMessages(await withMirrorIds(messages));
}

/**
 * 改一則的內容（可以順便合併幾個 metadata 欄位到正本上）。
 * 一對一：DB.updateMessage（＋DB.updateMessageMetadata）。多人：正本和副本同一個事務改內容。
 */
export async function editDateRowContent(message: Pick<Message, 'id' | 'metadata'>, content: string, metaPatch?: Record<string, unknown>): Promise<void> {
    if (!isMultiMeetingRow(message)) {
        await DB.updateMessage(message.id, content);
        if (metaPatch) await DB.updateMessageMetadata(message.id, prev => ({ ...(prev || {}), ...metaPatch }));
        return;
    }
    const current = await DB.getMessageById(message.id);
    if (!current) throw new Error('Message not found');
    await DB.patchMessages([
        { id: current.id, fields: { content, ...(metaPatch ? { metadata: { ...(current.metadata || {}), ...metaPatch } } : {}) } },
        ...dateMirrorIdsOf(current).map(id => ({ id, fields: { content } })),
    ]);
}

/** 這場在各角色線上的副本（主角別條線的也算：設過在場的你時主角也可能有） */
export async function loadStoryMirrors(story: Pick<DateStory, 'id' | 'charId' | 'cast'>): Promise<Message[]> {
    const ids = meetingCast(story);
    const lists = await Promise.all(ids.map(id => DB.getMessagesBySourceAllLines(id, DATE_MIRROR_SOURCE).catch(() => [] as Message[])));
    return lists.flat().filter(m => m.metadata?.dateStoryId === story.id);
}

/**
 * 正本被別的路改過之後補齊副本：內容對不上的改成正本的（一個事務）。正本不在了的副本留著
 * （主角清了自己的紀錄，別人還記得）。一對一（名單只有主角）什麼都不做。
 */
export async function syncMeetingMirrors(storyId: string | undefined): Promise<void> {
    if (!storyId) return;
    const story = await DB.getDateStory(storyId).catch(() => undefined);
    if (!story || !isGroupMeeting(story)) return;
    const mirrors = await loadStoryMirrors(story);
    if (!mirrors.length) return;
    const centrals = new Map<number, Message>();
    await Promise.all([...new Set(mirrors.map(m => Number(m.metadata?.dateCentralId)).filter(Number.isFinite))].map(async id => {
        const central = await DB.getMessageById(id).catch(() => null);
        if (central && central.metadata?.dateStoryId === story.id) centrals.set(id, central);
    }));
    const plan = planMirrorSync(centrals, mirrors);
    if (plan.updates.length) await DB.patchMessages(plan.updates.map(u => ({ id: u.id, fields: { content: u.content, type: u.type } })));
}

/** 改名：副本記的名字跟著改 */
export async function retitleMeetingMirrors(story: Pick<DateStory, 'id' | 'charId' | 'cast' | 'title'> & Partial<Pick<DateStory, 'presence' | 'fiction'>>): Promise<void> {
    if (!isGroupMeeting(story)) return;
    const mirrors = await loadStoryMirrors(story);
    if (!mirrors.length) return;
    const title = meetingTitleOf(story);
    await DB.patchMessages(mirrors.map(m => {
        const { dateTitle: _old, ...rest } = m.metadata || {};
        return { id: m.id, fields: { metadata: { ...rest, ...(title ? { dateTitle: title } : {}) } } };
    }));
}

/**
 * 跳回見面原文（羈絆的拾光、記憶宮殿）：碰到多人見面在別人線上的副本，改跳主角線上那則正本；
 * 身份卡照那場見面掛的那張（被找來的角色跟主角那場可能是不同的線）。找不到那場就照原樣跳。
 */
export async function resolveDateJump(target: { charId: string; messageId: number; storyId?: string }): Promise<{ charId: string; messageId: number; storyId?: string; personaKey?: string }> {
    const msg = await DB.getMessageById(target.messageId).catch(() => null);
    const storyId = (msg && meetingStoryIdOf(msg)) || target.storyId;
    const story = storyId ? await DB.getDateStory(storyId).catch(() => undefined) : undefined;
    if (!story) return target;
    const central = msg && isDateMirror(msg) ? dateCentralIdOf(msg) : undefined;
    return {
        charId: story.charId,
        messageId: central ?? target.messageId,
        storyId: story.id,
        ...(story.personaKey ? { personaKey: story.personaKey } : {}),
    };
}

/**
 * 這個角色被找去的多人見面（見面記錄裡也列出來）：那幾場和主角線上的正本。
 * 讀主角所有線上的見面訊息再照那場挑（那場掛在哪條線上照 story 本身，不用另外對線）。
 * 給了 view（看的是哪條線、那條線是哪張卡）：自己當主角、掛在別條線上，這張卡也在場過的那場也列出來
 * （plans/meeting-merge.md 7.2：設過在場的你、現在的名單有這張卡，或哪一段記了它在場）。
 * 演的那場（7.4）的訊息在演戲線程裡，照那場讀（loadPlayThreadRows）。
 */
export async function loadJoinedMeetings(charId: string, view?: { line: { personaKey?: string }; cardKey?: string }): Promise<{ stories: DateStory[]; messages: Message[] }> {
    const guestOf = await DB.getDateStoriesJoinedBy(charId).catch(() => [] as DateStory[]);
    const others = view?.cardKey
        ? (await DB.getDateStories().catch(() => [] as DateStory[]))
            .filter(s => s.charId === charId && (s.personaKey || undefined) !== (view.line.personaKey || undefined))
        : [];
    if (!guestOf.length && !others.length) return { stories: [], messages: [] };
    const realHosts = [...new Set([...guestOf.filter(s => !isFictionMeeting(s)).map(s => s.charId), ...(others.some(s => !isFictionMeeting(s)) ? [charId] : [])])];
    const rows = [
        ...(await Promise.all(realHosts.map(h => DB.getMessagesBySourceAllLines(h, 'date').catch(() => [] as Message[])))).flat(),
        ...await loadPlayThreadRows([...guestOf, ...others]),
    ];
    const ownOther = view?.cardKey ? ownOtherLineMeetings(others, rows, view.cardKey) : [];
    const stories = ownOther.length ? [...guestOf, ...ownOther] : guestOf;
    if (!stories.length) return { stories: [], messages: [] };
    const ids = new Set(stories.map(s => s.id));
    return { stories, messages: rows.filter(m => ids.has(meetingStoryIdOf(m) || '')) };
}

/** 演的那場的訊息（演戲線程裡的；不是演的那場略過）。見面記錄、被找去的那場都用它 */
export async function loadPlayThreadRows(stories: DateStory[]): Promise<Message[]> {
    const plays = stories.filter(isFictionMeeting);
    if (!plays.length) return [];
    return (await Promise.all(plays.map(s => DB.getRecentMessagesByCharIdAndSource(meetingThreadOf(s), 'date', Number.MAX_SAFE_INTEGER).catch(() => [] as Message[])))).flat();
}

/** 主角在別條線上、這張卡也在場過的那場：現在的在場名單有它，或哪一段記了它在場（設過又改回來的那場照段落算） */
export function ownOtherLineMeetings(others: DateStory[], rows: Array<Pick<Message, 'metadata'>>, cardKey: string): DateStory[] {
    if (!others.length) return [];
    const stampKey = `persona:${cardKey}`;
    const listed = new Set(others.filter(s => s.presence?.some(sel => sel.type === 'persona' && sel.key === cardKey)).map(s => s.id));
    const pending = new Set(others.map(s => s.id).filter(id => !listed.has(id)));
    if (pending.size) {
        for (const m of rows) {
            const id = meetingStoryIdOf(m);
            if (id && pending.has(id) && datePresentOf(m)?.some(p => p.key === stampKey)) { listed.add(id); pending.delete(id); }
        }
    }
    return others.filter(s => listed.has(s.id));
}

/** 被找去的那場：正本的 id 換成這個角色線上副本的 id（收存到羈絆用；沒在場的段落沒有副本，略過） */
export async function mirrorIdsOnLine(centralIds: number[], key: string): Promise<number[]> {
    const out: number[] = [];
    for (const id of centralIds) {
        const msg = await DB.getMessageById(id).catch(() => null);
        const mirror = Number((msg?.metadata?.dateMirrorIds as Record<string, unknown> | undefined)?.[key]);
        if (Number.isFinite(mirror) && mirror > 0) out.push(mirror);
    }
    return out;
}
