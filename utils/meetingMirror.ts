/**
 * 多人見面的副本落哪幾條線、長什麼樣（plans/meeting-merge.md 第 2 節）。純邏輯。
 *
 * - 正本放在主角那條線上（`source: 'date'`），多人那場每一段記 `dateOnStage`；主角那份另外記一句
 *   `dateSceneNote`（同場還有誰），私聊歷史和記憶靠它知道那段不是兩個人的事。
 * - 這一段在場的**其他**角色，每人那條線上放一份看不到的副本（`source: 'date_mirror'`）。
 *   落哪幾條線照劇情那套（utils/storyMirror.ts 的 storyMirrorTargets）：它認識、這一段在場的每張卡各一份，
 *   主看的那份以外標次要（記憶不抽兩次）；在場的你它都不認識就只寫主線、標清楚。
 * - 只有你說的和角色寫的段落有副本（系統那種不抄）。
 * 寫庫在 utils/meetingMirrorRun.ts；讀 metadata 在零依賴的 utils/meetingCastMeta.ts。
 */

import type { CharacterProfile, DateStory, Message, UserProfile } from '../types';
import { storyMirrorTargets, type StoryMirrorTarget } from './storyMirror';
import { DATE_MIRROR_SOURCE } from './meetingCastMeta';

export type MeetingActor = Pick<CharacterProfile, 'id' | 'name' | 'primaryPersonaKey' | 'knownPersonaKeys' | 'groupId'>;

export interface MeetingMirrorTarget extends StoryMirrorTarget {
    /** 同場還有誰（角色）＋這條線的你在不在、誰執筆 */
    sceneNote: string;
}

const quote = (names: string[]): string => names.map(name => `「${name}」`).join('');

/** 「同場還有「阿澈」「小林」」：這一段在場、除了 selfId 以外的角色；只有自己回空字串 */
export function castNote(stage: string[], selfId: string, nameOf: (id: string) => string | undefined): string {
    const others = stage.filter(id => id !== selfId).map(id => nameOf(id)?.trim()).filter((name): name is string => !!name);
    return others.length ? `同場還有${quote(others)}` : '';
}

/** 主角那份正本記的那句；一對一（沒有名單）不記 */
export const hostSceneNote = (stage: string[] | undefined, hostId: string, nameOf: (id: string) => string | undefined): string =>
    stage ? castNote(stage, hostId, nameOf) : '';

export interface MeetingMirrorInput {
    /** 這一段在場的角色（主角可能不在） */
    stage: string[];
    hostId: string;
    /** 這一段在場的角色檔案（拿不到的就不寫那位的副本） */
    actors: ReadonlyMap<string, MeetingActor>;
    profileBase: UserProfile;
    /** 這場的你（身份鍵）；第 5 批好幾個你之前就是主角那條線的那張卡 */
    presentPersonaKeys: string[];
    role: Message['role'];
}

/** 這一段每位在場的其他角色要寫的副本（照角色、再照線） */
export function meetingMirrorTargets(input: MeetingMirrorInput): MeetingMirrorTarget[] {
    if (input.role !== 'user' && input.role !== 'assistant') return [];
    const nameOf = (id: string) => input.actors.get(id)?.name;
    const out: MeetingMirrorTarget[] = [];
    for (const id of input.stage) {
        if (id === input.hostId) continue;
        const actor = input.actors.get(id);
        if (!actor) continue;
        const targets = storyMirrorTargets({
            actor,
            profileBase: input.profileBase,
            presentPersonaKeys: input.presentPersonaKeys,
            storyMsgs: [],
            role: input.role,
            writerKeys: input.role === 'user' ? input.presentPersonaKeys : [],
        });
        const cast = castNote(input.stage, id, nameOf);
        for (const target of targets) {
            out.push({ ...target, sceneNote: [cast, target.sceneNote].filter(Boolean).join('；') });
        }
    }
    return out;
}

/** 這場的名字（副本記著，私聊歷史寫「見面〈名字〉」）；沒取名回空字串 */
export const meetingTitleOf = (story: Pick<DateStory, 'title'>): string => story.title?.trim() || '';

/** 一份副本的 metadata（沒有的欄位不寫） */
export function mirrorMetadata(
    central: Pick<Message, 'metadata'>,
    centralId: number,
    target: MeetingMirrorTarget,
    story: Pick<DateStory, 'id' | 'title'>,
    extra: Record<string, unknown> = {},
): Record<string, unknown> {
    const presetName = central.metadata?.datePresetName;
    const title = meetingTitleOf(story);
    return {
        source: DATE_MIRROR_SOURCE,
        dateStoryId: story.id,
        dateCentralId: centralId,
        ...(title ? { dateTitle: title } : {}),
        ...(typeof presetName === 'string' && presetName ? { datePresetName: presetName } : {}),
        ...(target.secondary ? { dateMirrorSecondary: true } : {}),
        ...(target.withKeys.length > 0 ? { dateWithKeys: target.withKeys } : {}),
        ...(target.sceneNote ? { dateSceneNote: target.sceneNote } : {}),
        ...(target.writerLabel ? { dateWriterLabel: target.writerLabel } : {}),
        ...extra,
    };
}

/** 一份副本整列（還沒有 id）：內容、角色、類型、時間照正本 */
export function mirrorRow(
    central: Pick<Message, 'role' | 'type' | 'content' | 'timestamp' | 'metadata'>,
    centralId: number,
    target: MeetingMirrorTarget,
    story: Pick<DateStory, 'id' | 'title'>,
): Omit<Message, 'id'> {
    return {
        charId: target.charId,
        ...(target.personaKey ? { personaKey: target.personaKey } : {}),
        role: central.role,
        type: central.type,
        content: central.content,
        timestamp: central.timestamp,
        metadata: mirrorMetadata(central, centralId, target, story),
    };
}

/** 正本要記的欄位（多人那場才有）：在場名單、主角那句、副本在哪 */
export function centralMeetingMeta(stage: string[] | undefined, note: string, mirrorIds?: Record<string, number>): Record<string, unknown> {
    if (!stage) return {};
    return {
        dateOnStage: stage,
        ...(note ? { dateSceneNote: note } : {}),
        ...(mirrorIds && Object.keys(mirrorIds).length ? { dateMirrorIds: mirrorIds } : {}),
    };
}

/** 存一段之前要從帶進來的 metadata 拿掉的（重擲時從舊那則抄過來的副本、名單不能沿用；名單另外給） */
export function stripMeetingMeta(metadata: Record<string, unknown> | undefined): Record<string, unknown> {
    if (!metadata) return {};
    const { dateMirrorIds: _ids, dateOnStage: _stage, dateSceneNote: _note, ...rest } = metadata;
    return rest;
}

export interface MirrorSyncPlan {
    /** 內容跟正本對不上的副本：改成正本的內容 */
    updates: Array<{ id: number; content: string; type: Message['type'] }>;
    /** 對不到正本的副本（主角清掉了自己那份；留著，只是不改） */
    orphans: number[];
}

/**
 * 正本被別的路改了內容（照片沖洗好、翻譯補上…）之後，副本跟著改；對不到正本的列出來（不動）。
 * centrals：這場的正本（照 id）；mirrors：這場在各線的副本。
 */
export function planMirrorSync(centrals: ReadonlyMap<number, Pick<Message, 'content' | 'type'>>, mirrors: Array<Pick<Message, 'id' | 'content' | 'type' | 'metadata'>>): MirrorSyncPlan {
    const updates: MirrorSyncPlan['updates'] = [];
    const orphans: number[] = [];
    for (const mirror of mirrors) {
        const centralId = Number(mirror.metadata?.dateCentralId);
        const central = Number.isFinite(centralId) ? centrals.get(centralId) : undefined;
        if (!central) { orphans.push(mirror.id); continue; }
        if (central.content !== mirror.content || central.type !== mirror.type) updates.push({ id: mirror.id, content: central.content, type: central.type });
    }
    return { updates, orphans };
}
