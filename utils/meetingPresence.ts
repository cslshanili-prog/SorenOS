/**
 * 見面裡在場的你（plans/meeting-merge.md 7.1）。純邏輯，不碰資料庫；口徑跟劇情同一套（utils/storyPresence.ts）。
 *
 * - `DateStory.presence` 沒有＝這條線的那張卡一位，跟以前一樣；`[]`＝旁觀（你只當作者）。
 * - 設過就算（`hasMeetingPresence`）：之後照「好幾個你」的寫法（utils/meetingCast.ts 的 isGroupMeeting）。
 * - 不是演的那場只能選身份卡：寫進真實記憶的必須是真的你。演的那場還能選原創人物（面具）和你演的角色。
 * - 每段訊息記這段在場的你（`datePresent`）與你寫的那段是誰寫的（`dateWriters`）；讀在零依賴的 utils/meetingCastMeta.ts。
 */

import type { CharacterProfile, DateStory, Message, StoryTheaterMask, StoryTheaterMaskSelection, UserProfile } from '../types';
import {
    isPersonaSelection, joinPresentNames, presenceChangeNote, presentStamps, resolveStoryPresent, selectionKey,
    storyPromptIdentityName, storyYouLabel, type StoryPresent, type StoryPresentStamp,
} from './storyPresence';
import { datePresentOf, dateWritersOf, type DatePresentStamp } from './meetingCastMeta';
import { hasMeetingPresence, isFictionMeeting, isMultiMeeting } from './meetingCast';
import { globalPersonaKey, personaKeyForChar } from './userPersona';

type PresenceStory = Pick<DateStory, 'charId'> & Partial<Pick<DateStory, 'personaKey' | 'presence' | 'fiction'>>;

/** 這場那條線的那張卡（身份鍵）：故事記的 > 主角的主線 > 照主角算的 */
export const meetingLinePersonaKey = (
    story: Pick<DateStory, 'personaKey'>,
    host: Pick<CharacterProfile, 'id' | 'primaryPersonaKey'> | undefined,
    profileBase: UserProfile,
): string | undefined =>
    story.personaKey || host?.primaryPersonaKey || (host ? personaKeyForChar(profileBase, host as CharacterProfile) : undefined);

/** 這場的在場選項（還沒濾刪了的）：設過照它；沒設是這條線那張卡一位 */
export const meetingPresenceSelections = (story: Pick<DateStory, 'presence'>, lineKey: string | undefined): StoryTheaterMaskSelection[] =>
    story.presence ? story.presence : [lineKey ? { type: 'persona', key: lineKey } : { type: 'user' }];

/** 這場能選哪種：不是演的只能選身份卡 */
export const presenceSelectionAllowed = (story: Pick<DateStory, 'fiction'>, selection: StoryTheaterMaskSelection): boolean =>
    story.fiction === true || isPersonaSelection(selection);

/**
 * 這場現在在場的你（照選的順序）。
 * - 濾掉刪了的卡、面具、角色，和這場不能選的種類；同一個人只算一次。
 * - 原本有選、濾完全沒了：回到這條線那張卡（跟劇情「卡都刪了」同一個做法）。
 * - 本來就是空的：旁觀，回 []。
 */
export function resolveMeetingPresence(
    story: PresenceStory,
    lineKey: string | undefined,
    profileBase: UserProfile,
    characters: CharacterProfile[] = [],
    masks: StoryTheaterMask[] = [],
): StoryPresent[] {
    const selections = meetingPresenceSelections(story, lineKey);
    if (selections.length === 0) return [];
    const seen = new Set<string>();
    const out: StoryPresent[] = [];
    for (const selection of selections) {
        if (!presenceSelectionAllowed(story, selection)) continue;
        // 你演的角色不能同時是這場的演員
        if (selection.type === 'character' && (selection.id === story.charId)) continue;
        const present = resolveStoryPresent(selection, profileBase, characters, masks);
        if (!present || seen.has(present.key)) continue;
        seen.add(present.key);
        out.push(present);
    }
    if (out.length === 0) {
        const fallback = resolveStoryPresent(lineKey ? { type: 'persona', key: lineKey } : { type: 'user' }, profileBase, characters, masks);
        return fallback ? [fallback] : [];
    }
    return out;
}

/** 在場的只有這條線那張卡一位（設過也算回到一對一） */
export const presenceIsLineOnly = (present: Array<Pick<StoryPresent, 'personaKey'>>, lineKey: string | undefined): boolean =>
    present.length === 1 && !!lineKey && present[0].personaKey === lineKey;

/**
 * 這一輪的提示詞走多人那套嗎：好幾個角色、演的那場、或在場的你不是只有這條線那張卡（好幾位、旁觀、換了別張卡）。
 * 其他（含設過在場、又只剩這條線那張卡）照一對一，一字不差。
 */
export function meetingGroupPrompt(
    story: PresenceStory & Partial<Pick<DateStory, 'cast' | 'offstageIds'>>,
    present: Array<Pick<StoryPresent, 'personaKey'>> | undefined,
    lineKey: string | undefined,
): boolean {
    if (isMultiMeeting(story) || isFictionMeeting(story)) return true;
    if (!hasMeetingPresence(story)) return false;
    return !presenceIsLineOnly(present || [], lineKey);
}

/** 在場的你裡的身份卡（身份鍵）；面具、你演的角色不算 */
export const meetingPresentPersonaKeys = (present: Array<Pick<StoryPresent, 'personaKey'>>): string[] =>
    [...new Set(present.flatMap(p => (p.personaKey ? [p.personaKey] : [])))];

/** 你演的角色（演的那場）：不當演員，也不能被加進來 */
export const meetingPlayedCharacterIds = (story: Pick<DateStory, 'presence' | 'fiction'>): string[] =>
    story.fiction === true ? (story.presence || []).flatMap(s => (s.type === 'character' ? [s.id] : [])) : [];

/**
 * 選好的在場的你要不要存：只有這條線那張卡一位＝不存（一對一）；其他（好幾位、旁觀、換了別張卡）存陣列。
 * keepArray：這場已經設過（開始之後再改）＝一律存陣列，歷史裡已經有好幾個你的段落，之後照好幾個你的寫法。
 * 選的一律點名寫（不寫舊的 { type: 'user' }）。
 */
export function presenceToStore(selections: StoryTheaterMaskSelection[], lineKey: string | undefined, profileBase: UserProfile, keepArray = false): StoryTheaterMaskSelection[] | undefined {
    const pinned = selections.map(s => (s.type === 'user' ? { type: 'persona', key: globalPersonaKey(profileBase) } as StoryTheaterMaskSelection : s));
    if (!keepArray && pinned.length === 1 && lineKey && selectionKey(pinned[0], profileBase) === `persona:${lineKey}`) return undefined;
    return pinned;
}

// ── 每段訊息記的 ──

/** 要寫進這段的在場與執筆者（旁觀時兩個都是空的，照樣記）；沒設過在場的你的那場什麼都不寫 */
export function presenceMeta(
    story: Pick<DateStory, 'presence'> | null | undefined,
    present: StoryPresent[],
    writers?: StoryPresent[],
): { datePresent?: StoryPresentStamp[]; dateWriters?: StoryPresentStamp[] } {
    if (!story || !Array.isArray(story.presence)) return {};
    return {
        datePresent: presentStamps(present),
        ...(writers ? { dateWriters: presentStamps(writers) } : {}),
    };
}

/** 給 storyPresence／storyActorView 那幾個函式看的樣子（它們讀 theaterWriters） */
export const asTheaterWriterRows = (rows: Array<Pick<Message, 'role' | 'metadata'>>): Array<Pick<Message, 'role' | 'metadata'>> =>
    rows.map(row => ({ role: row.role, metadata: { theaterWriters: dateWritersOf(row) } }));

/** 「這段是誰」預設選誰：上一段你寫的那幾位裡還在場的；沒有就是全部在場的人 */
export function meetingDefaultWriterKeys(present: StoryPresent[], rows: Array<Pick<Message, 'role' | 'metadata'>>): string[] {
    const inScene = new Set(present.map(p => p.key));
    for (let i = rows.length - 1; i >= 0; i--) {
        if (rows[i].role !== 'user') continue;
        const writers = dateWritersOf(rows[i]);
        if (!writers) continue;
        const kept = writers.map(w => w.key).filter(key => inScene.has(key));
        if (kept.length > 0) return kept;
        break;
    }
    return present.map(p => p.key);
}

/** 選好的執筆者照在場的順序排；一個都沒選（或選的都不在場了）就當全部 */
export function meetingWriters(present: StoryPresent[], chosenKeys: string[] | null | undefined): StoryPresent[] {
    const chosen = new Set(chosenKeys || []);
    const picked = present.filter(p => chosen.has(p.key));
    return picked.length > 0 ? picked : present;
}

/** 這一段之前最後記下的在場的你（找不到回 undefined） */
export function lastMeetingPresent(rows: Array<Pick<Message, 'metadata'>>): DatePresentStamp[] | undefined {
    for (let i = rows.length - 1; i >= 0; i--) {
        const present = datePresentOf(rows[i]);
        if (present) return present;
    }
    return undefined;
}

/** 在場的你換了的那一輪說一次（照劇情那句）；上一段沒記就不說 */
export const meetingPresenceChangeNote = (previous: DatePresentStamp[] | undefined, present: StoryPresent[]): string =>
    presenceChangeNote(previous, present);

/** 提示詞裡「用戶側」叫什麼（{{user}}）：一位照他的名字，好幾位用頓號接，旁觀是「作者」 */
export const meetingIdentityName = (present: Array<Pick<StoryPresent, 'name'>>): string => storyPromptIdentityName(present);

/** 畫面上「你」那格：旁觀／你／你（名字）／你（妹妹、姊姊） */
export const meetingYouLabel = (present: Array<Pick<StoryPresent, 'name' | 'selection'>>): string => storyYouLabel(present);

/** 名字用頓號接 */
export const meetingPresentNames = (present: Array<Pick<StoryPresent, 'name'>>): string => joinPresentNames(present.map(p => p.name));

/**
 * 這場的經過裡你寫的段落前面那句：旁觀時〔作者的旁白與指示〕；在場兩位以上時〔這段是「A」寫的〕。
 * 只有一位在場、或舊訊息沒記：回空字串。
 */
export function meetingWriterMarker(row: Pick<Message, 'role' | 'metadata'>): string {
    if (row.role !== 'user') return '';
    const writers = dateWritersOf(row);
    if (!writers) return '';
    if (writers.length === 0) return '〔作者的旁白與指示〕';
    const present = datePresentOf(row) || writers;
    if (present.length < 2) return '';
    return `〔這段是${writers.map(w => `「${w.name}」`).join('')}寫的〕`;
}

/** 這段的作者那格（記憶、總結的逐字稿用）：旁觀是「作者」，好幾位用頓號接；沒記回空字串 */
export function meetingWriterName(row: Pick<Message, 'role' | 'metadata'>): string {
    if (row.role !== 'user') return '';
    const writers = dateWritersOf(row);
    if (!writers) return '';
    return writers.length === 0 ? '作者' : writers.map(w => w.name).join('、');
}
