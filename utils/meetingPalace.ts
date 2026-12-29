/**
 * 好幾個人的見面整理進記憶宮殿（plans/meeting-merge.md 第 3 節）。
 *
 * 一對一照舊走 utils/dateStoryPalace.ts（主角一個人的區間總結）。好幾個人的那場改成照群聊那套：
 * 主角線上的正本照場景切好，**一次請求**替每個在場過、開了記憶宮殿的角色各用自己的「我」寫
 * （memoryPalace/perspectiveExtraction.ts），存前檢查所有人併一次（pipeline.storeMemoriesForOwners）。
 *
 * - 誰在場照正本每段記的 `dateOnStage`；不在場的那幾段行首標〔這段在場：…〕，模型不替不在的人寫。
 * - 加人之前、只有主角的那幾段（沒有名單）主角自己那條線可能已經整理過了：整理過的不送，
 *   沒整理過的一起送、寫好後記成主角整理過（processedRanges）。
 * - 好幾個人的那幾段（正本、副本）各自那條線的自動整理與區間總結一律跳過（meetingCastMeta 的 handledByMeetingPalace），
 *   同一件事不會寫兩次。
 * - 記憶的身份卡照那個人自己那條線：主角照正本的線，其他人照主看那份副本的線（personaKey／withPersonaKeys）。
 * - 來源 `{ kind: 'date', label: 故事名, refId: 故事 id, cast }`；看原文跳主角線上那則正本（resolveDateJump）。
 *
 * 整理到哪一則照舊記在故事上（palaceExtractedThroughId）。
 */

import type { CharacterProfile, DateStory, Message } from '../types';
import type { DatePalaceConfig } from './dateSummaryPalace';
import type { DateStoryPalaceOutcome } from './dateStoryPalace';
import type { MemoryNode } from './memoryPalace/types';
import type { MemoStateUpdate, ParsedMemo } from './memoryPalace/memos';
import { DB } from './db';
import { dateStoryLabel, messageBelongsToStory, patchDateStory } from './dateStory';
import { isMessageSemanticallyRelevant, normalizeMessageContent } from './messageFormat';
import {
    dateMirrorKeyCharId, dateMirrorWithKeys, dateOnStageOf, datePresentOf, dateWriterLabel, isDateMirror, isMultiMeetingRow, isSecondaryDateMirror,
    meetingYouAcross, stampPersonaKeys, type MeetingYouAcross,
} from './meetingCastMeta';
import { meetingWriterName } from './meetingPresence';
import { knowsPersona } from './chatLine';
import { meetingCast } from './meetingCast';
import { charAliases, charNameLine, charOneLiner } from './charIdentity';
import { trackEvent } from './analytics';
import { meetingWriteClock } from './lineStoryTimeLoad';
import { meetingApartPalaceNote } from './meetingPlace';

/** 這一段誰看到了：正本記的名單；沒有名單＝只有主角 */
export const meetingWitnesses = (message: Pick<Message, 'metadata'>, story: Pick<DateStory, 'charId'>): string[] =>
    dateOnStageOf(message) ?? [story.charId];

/** 主角那條線上這場的正本（照 id 排；副本不算） */
export const meetingStoryMessages = (messages: Message[], story: DateStory): Message[] =>
    messages
        .filter(m => !isDateMirror(m) && messageBelongsToStory(m, story) && isMessageSemanticallyRelevant(m))
        .sort((a, b) => a.id - b.id);

export interface MeetingPalacePlan {
    /** 這場還沒整理的（整理到哪記在故事上） */
    fresh: Message[];
    /** 真的要送的那幾段 */
    messages: Message[];
    /** 要替誰寫（至少看到其中一段的） */
    ownerIds: string[];
    /** 一起送了的「只有主角」那幾段（寫好後記成主角整理過） */
    hostOnlyIds: number[];
}

/**
 * 這次要送哪幾段、替誰寫（純邏輯）。
 * candidateIds：開了記憶宮殿、設定齊全的在場角色；hostProcessed：主角那條線整理過這則沒有。
 */
export function planMeetingPalace(input: {
    story: DateStory;
    messages: Message[];
    candidateIds: string[];
    hostProcessed: (id: number) => boolean;
    /** 從哪一則之後（不含）；沒給＝故事記的整理到哪（替晚開宮殿的人補寫時給他寫到的那則） */
    after?: number;
    /** 到哪一則（含）；沒給＝最後一則 */
    until?: number;
}): MeetingPalacePlan {
    const { story } = input;
    const candidates = new Set(input.candidateIds);
    const after = input.after ?? story.palaceExtractedThroughId ?? 0;
    const fresh = meetingStoryMessages(input.messages, story)
        .filter(m => m.id > after && (input.until === undefined || m.id <= input.until));
    const messages: Message[] = [];
    const hostOnlyIds: number[] = [];
    const owners = new Set<string>();
    for (const m of fresh) {
        if (isMultiMeetingRow(m)) {
            const seen = meetingWitnesses(m, story).filter(id => candidates.has(id));
            if (!seen.length) continue;
            messages.push(m);
            seen.forEach(id => owners.add(id));
        } else if (candidates.has(story.charId) && !input.hostProcessed(m.id)) {
            messages.push(m);
            hostOnlyIds.push(m.id);
            owners.add(story.charId);
        }
    }
    return { fresh, messages, ownerIds: input.candidateIds.filter(id => owners.has(id)), hostOnlyIds };
}

/** 一則印成「誰: 〔這段在場…〕內容」；不在場的人寫在標記裡（純邏輯） */
export function meetingPalaceLineOf(input: {
    story: Pick<DateStory, 'charId'>;
    hostName: string;
    userName: string;
    ownerIds: string[];
    nameOf: (id: string) => string | undefined;
}) {
    return (m: Message): string => {
        const stage = meetingWitnesses(m, input.story);
        const missing = input.ownerIds.filter(id => !stage.includes(id));
        const names = (ids: string[]) => ids.map(id => input.nameOf(id)).filter((n): n is string => !!n).join('、');
        const note = missing.length ? `〔這段在場：${names(stage) || '沒有別人'}；${names(missing)}不在場〕` : '';
        // 設過在場的你：照這段記的執筆者（旁觀是「作者」）
        const who = m.role === 'user' ? (meetingWriterName(m) || dateWriterLabel(m) || input.userName || '用戶')
            : m.role === 'assistant' ? '見面正文'
            : '系統';
        return `${who}: ${note}${normalizeMessageContent(m, input.hostName, input.userName)}`;
    };
}

/** 這幾段裡在場過的你（設過在場的你才有） */
export type MeetingPalaceYou = MeetingYouAcross;
export const meetingPalaceYouOf = (messages: Message[]): MeetingPalaceYou | undefined => meetingYouAcross(messages);

const PALACE_TEXT_RULE = '「見面正文」是這場的旁白與台詞，裡面誰說了什麼、做了什麼照文中寫的人算，別人做的事不是 who 那一位做的。';
const PALACE_STAGE_RULE = '行首標了〔這段在場：…〕的那幾段，名單外的人不在場，沒看到也沒聽到，不要替他寫那幾段的事；之後有人告訴他、他回來時被提起的，照他聽到的寫。';

/** 開頭交代的那段（純邏輯）；you 給了照在場的你寫（好幾個你、旁觀），沒給一字不差 */
export function meetingPalaceIntro(input: { title: string; names: string[]; userName: string; you?: MeetingPalaceYou; apartNote?: string }): string {
    const where = input.title ? `見面《${input.title}》` : '一場見面';
    // 各在各的地方（utils/meetingPlace.ts 的 meetingApartPalaceNote）：接在最後；沒有就一字不差
    const apart = input.apartNote ? `\n${input.apartNote}` : '';
    if (!input.you) {
        return `下面是${where}的經過：好幾個角色同場，${input.userName || '用戶'}（用戶）也在。在場過的角色：${input.names.join('、')}。
${PALACE_TEXT_RULE}
${PALACE_STAGE_RULE}${apart}`;
    }
    const { names: yous, spectate } = input.you;
    const cast = input.names.length > 1 ? `好幾個角色同場，在場過的角色：${input.names.join('、')}` : `角色是${input.names[0] || '主角'}`;
    const youLine = yous.length >= 2
        ? `用戶這一方在場過的有 ${yous.join('、')}（是不同的人，都由用戶執筆；用戶寫的段落開頭標了是誰寫的，照標的人算，不要把他們混成一個人）`
        : yous.length === 1
            ? `${yous[0]}（用戶）也在`
            : '用戶不在場，只當作者';
    const spectateLine = spectate
        ? `
標「作者」的段落是用戶不在場時寫的旁白與指示，不是任何人做的事；那幾段沒有用戶，不要寫成誰跟用戶相處。`
        : '';
    return `下面是${where}的經過：${cast}；${youLine}。
${PALACE_TEXT_RULE}
${PALACE_STAGE_RULE}${spectateLine}${apart}`;
}

/** 一個人的記憶標上他那條線（主角照正本的線；其他人照主看那份副本的線） */
export async function meetingOwnerLine(ownerId: string, story: Pick<DateStory, 'charId'>, messages: Message[]): Promise<{ personaKey?: string; withPersonaKeys?: string[] }> {
    if (ownerId === story.charId) {
        const key = messages.find(m => m.personaKey)?.personaKey;
        return key ? { personaKey: key } : {};
    }
    for (const m of messages) {
        const ids = m.metadata?.dateMirrorIds;
        if (!ids || typeof ids !== 'object') continue;
        const mine = Object.entries(ids as Record<string, unknown>)
            .filter(([key, id]) => dateMirrorKeyCharId(key) === ownerId && typeof id === 'number')
            .map(([, id]) => id as number);
        if (!mine.length) continue;
        const rows = (await Promise.all(mine.map(id => DB.getMessageById(id).catch(() => null)))).filter((r): r is Message => !!r);
        const main = rows.find(r => !isSecondaryDateMirror(r)) || rows[0];
        if (!main) continue;
        const withKeys = dateMirrorWithKeys(main);
        return {
            ...(main.personaKey ? { personaKey: main.personaKey } : {}),
            ...(withKeys.length ? { withPersonaKeys: withKeys } : {}),
        };
    }
    return {};
}

/** 這場在場過、開了記憶宮殿的角色（照名單順序） */
export function meetingPalaceCandidates(
    story: DateStory,
    characters: CharacterProfile[],
    configFor: (char: CharacterProfile) => DatePalaceConfig | null,
): Array<{ char: CharacterProfile; config: DatePalaceConfig }> {
    return meetingCast(story).flatMap(id => {
        const char = characters.find(c => c.id === id);
        const config = char ? configFor(char) : null;
        return char && config ? [{ char, config }] : [];
    });
}

/** 每個人寫到哪一則（純邏輯）：故事上記的；舊故事沒記的，宮殿裡有這場照場景寫的記憶＝寫到故事記的那則，沒有＝還沒寫 */
export function meetingPalaceDoneOf(story: Pick<DateStory, 'palaceExtractedThroughId' | 'palaceExtractedBy'>, charId: string, hasSceneMemory: boolean): number {
    const explicit = story.palaceExtractedBy?.[charId];
    if (explicit !== undefined) return explicit;
    return hasSceneMemory ? (story.palaceExtractedThroughId ?? 0) : 0;
}

/** 這條記憶是不是這場照場景寫的（故事總覽不算） */
export const isMeetingSceneMemory = (node: Pick<MemoryNode, 'source'>, storyId: string): boolean =>
    node.source?.kind === 'date' && node.source.refId === storyId && !node.source.overview;

/** 讀每個人寫到哪（沒記的才翻宮殿） */
export async function loadMeetingPalaceDone(story: DateStory, charIds: string[]): Promise<Record<string, number>> {
    const out: Record<string, number> = {};
    for (const id of charIds) {
        if (story.palaceExtractedBy?.[id] !== undefined) { out[id] = story.palaceExtractedBy[id]; continue; }
        let has = false;
        if ((story.palaceExtractedThroughId ?? 0) > 0) {
            const { MemoryNodeDB } = await import('./memoryPalace/db');
            const nodes = await MemoryNodeDB.getByCharId(id).catch(() => [] as MemoryNode[]);
            has = nodes.some(n => isMeetingSceneMemory(n, story.id));
        }
        out[id] = meetingPalaceDoneOf(story, id, has);
    }
    return out;
}

/** 照場景整理每一位的狀態（畫面用） */
export type MeetingPalacePersonState = 'done' | 'behind' | 'off';
export interface MeetingPalacePerson {
    char: CharacterProfile;
    state: MeetingPalacePersonState;
    /** behind：還沒寫的、他在場的那幾則 */
    missing: number;
}

/**
 * 這場每個在場過的人照場景整理寫到了沒。沒完結的只看故事記的整理到哪之前（之後的等完結時一起寫）；
 * 完結了的看到最後一則（該寫的都該寫了）
 */
export async function loadMeetingPalaceProgress(input: {
    story: DateStory;
    characters: CharacterProfile[];
    configFor: (char: CharacterProfile) => DatePalaceConfig | null;
    messages: Message[];
}): Promise<MeetingPalacePerson[]> {
    const { story } = input;
    const current = story.palaceExtractedThroughId ?? 0;
    const people = meetingCast(story).flatMap(id => {
        const char = input.characters.find(c => c.id === id);
        return char ? [char] : [];
    });
    const done = await loadMeetingPalaceDone(story, people.map(c => c.id));
    const all = meetingStoryMessages(input.messages, story);
    const until = story.status === 'completed' ? Infinity : current;
    return people.map(char => {
        const seen = all.filter(m => m.id > done[char.id] && m.id <= until && meetingWitnesses(m, story).includes(char.id)).length;
        if (!input.configFor(char)) return { char, state: 'off' as const, missing: seen };
        return { char, state: seen > 0 ? 'behind' as const : 'done' as const, missing: seen };
    });
}

interface MeetingPassContext {
    story: DateStory;
    host: Pick<CharacterProfile, 'id' | 'name'>;
    characters: CharacterProfile[];
    userName: string;
    hostHwm: number;
}

interface MeetingPassResult {
    /** 整段都寫到了 */
    ok: boolean;
    /** 一次都沒成功（什麼都沒寫） */
    failed: boolean;
    uncoveredFromId?: number;
    stored: number;
    memosStored: number;
    /** 這次寫到哪一則（沒寫完停在沒寫到的前面） */
    reached: number;
}

/** 照一份計畫替那幾位寫一次（送、存、沒存成排進待存記憶、主角那幾段記成整理過）。不動故事記的整理到哪 */
async function writeMeetingPass(
    ctx: MeetingPassContext,
    plan: MeetingPalacePlan,
    owners: Array<{ char: CharacterProfile; config: DatePalaceConfig }>,
    after: number,
): Promise<MeetingPassResult> {
    const { story } = ctx;
    const lastFresh = plan.fresh[plan.fresh.length - 1]?.id ?? after;
    if (!plan.messages.length || !owners.length) return { ok: true, failed: false, stored: 0, memosStored: 0, reached: lastFresh };
    const nameOf = (id: string) => ctx.characters.find(c => c.id === id)?.name || (id === ctx.host.id ? ctx.host.name : undefined);
    const title = story.title?.trim() || '';
    const ownerIds = owners.map(o => o.char.id);
    // 設過在場的你：開頭寫在場過的你是誰（旁觀寫用戶不在場），規則裡的「用戶」照這場那條線的那位（不在就第一位）
    const you = meetingPalaceYouOf(plan.messages);
    const userLabel = you
        ? (you.names.includes(ctx.userName) ? ctx.userName : you.names[0])
        : ctx.userName;
    const lineOf = meetingPalaceLineOf({ story, hostName: ctx.host.name, userName: userLabel || '作者', ownerIds, nameOf });
    const hostChar = ctx.characters.find(c => c.id === story.charId);
    const apartNote = hostChar
        ? meetingApartPalaceNote(story, hostChar, meetingCast(story).map(id => ctx.characters.find(x => x.id === id)).filter((c): c is CharacterProfile => !!c))
        : '';
    const intro = meetingPalaceIntro({ title, names: meetingCast(story).map(id => {
        const c = ctx.characters.find(x => x.id === id);
        return c ? charNameLine(c) : (nameOf(id) || '');
    }).filter(Boolean), userName: ctx.userName, ...(you ? { you } : {}), ...(apartNote ? { apartNote } : {}) });
    const llm = owners[0].config.llm;
    const sizeLabel = owners.length >= 3 ? '3+' : String(owners.length);
    // 這場的時鐘（見面設了時間就照它，沒設跟著主角那條線的私聊）：行首、日期、「今天」照故事裡的時刻寫
    const writeClock = hostChar ? meetingWriteClock(hostChar, story) : undefined;

    const { extractPerspectives } = await import('./memoryPalace/perspectiveExtraction');
    const { chunkOwners } = await import('./memoryPalace/groupPipeline');
    const chunks = chunkOwners(owners);
    const byOwner: Record<string, MemoryNode[]> = {};
    const memosByOwner: Record<string, ParsedMemo[]> = {};
    const memoUpdatesByOwner: Record<string, MemoStateUpdate[]> = {};
    // 每個人記憶的身份卡照自己那條線（主角照正本、其他人照主看那份副本）；先算好，記事也照它挑「已經記得的」、照它存
    const lines: Record<string, { personaKey?: string; withPersonaKeys?: string[] }> = {};
    for (const { char } of owners) {
        const line = await meetingOwnerLine(char.id, story, plan.messages);
        // 主角：同場、它也認識的其他卡記 withPersonaKeys（正本就在這條線，副本只是次要的）
        if (char.id === story.charId) {
            const hostLine = line.personaKey || story.personaKey || char.primaryPersonaKey;
            const others = [...new Set(plan.messages.flatMap(m => stampPersonaKeys(datePresentOf(m))))]
                .filter(key => key !== hostLine && knowsPersona(char, key));
            if (others.length) line.withPersonaKeys = others;
        }
        lines[char.id] = line;
    }
    const { loadKnownMemosForOwners, memoStoryDate } = await import('./memoryPalace/memoStore');
    const knownByOwner = await loadKnownMemosForOwners(owners.map(({ char }) => ({ id: char.id, personaKey: lines[char.id]?.personaKey })));
    let uncoveredFromId: number | undefined;
    let anyOk = false;
    for (let i = 0; i < chunks.length; i++) {
        const result = await extractPerspectives({
            messages: plan.messages,
            owners: chunks[i].map(({ char }) => ({
                id: char.id, name: char.name, aliases: charAliases(char),
                brief: charOneLiner(char).replace(/\s+/g, ' ').trim().slice(0, 80) || undefined,
            })),
            lineOf,
            setting: { kind: 'date', label: title || '見面', refId: story.id },
            intro,
            userLabel: userLabel || undefined,
            people: ctx.characters.map(c => ({ id: c.id, name: c.name, aliases: charAliases(c) })),
            llm,
            meta: { appName: '記憶宮殿', purpose: `見面記憶整理 · ${title || '好幾個人的見面'}${chunks.length > 1 ? `（${i + 1}/${chunks.length}）` : ''}`, charId: ctx.host.id, charName: ctx.host.name },
            ...(writeClock ? { timeOf: writeClock.timeOf } : {}),
            ...(writeClock?.timeOfFor ? { dayOfFor: writeClock.timeOfFor } : {}),
            ...(knownByOwner ? { memos: { knownByOwner, dateOf: memoStoryDate } } : {}),
        });
        if (!result.failed) anyOk = true;
        if (result.uncoveredFromId !== undefined) {
            uncoveredFromId = uncoveredFromId === undefined ? result.uncoveredFromId : Math.min(uncoveredFromId, result.uncoveredFromId);
        }
        for (const [id, nodes] of Object.entries(result.byOwner)) (byOwner[id] ||= []).push(...nodes);
        for (const [id, memos] of Object.entries(result.memosByOwner || {})) (memosByOwner[id] ||= []).push(...memos);
        for (const [id, ups] of Object.entries(result.memoUpdatesByOwner || {})) (memoUpdatesByOwner[id] ||= []).push(...ups);
    }
    if (!anyOk) {
        trackEvent('见面多人记忆', { 人数: sizeLabel, 结果: '失败' });
        return { ok: false, failed: true, stored: 0, memosStored: 0, reached: after };
    }

    const cast = meetingCast(story);
    for (const { char } of owners) {
        const nodes = byOwner[char.id];
        if (!nodes?.length) continue;
        const line = lines[char.id] || {};
        for (const node of nodes) {
            if (line.personaKey) node.personaKey = line.personaKey;
            if (line.withPersonaKeys?.length) node.withPersonaKeys = line.withPersonaKeys;
            if (node.source) node.source.cast = cast;
        }
    }

    const { storeMemoriesForOwners } = await import('./memoryPalace/pipeline');
    const outcomes = await storeMemoriesForOwners(
        owners.map(({ char, config }) => ({
            charId: char.id, charName: char.name, memories: byOwner[char.id] || [], embeddingConfig: config.embedding,
            ...(memosByOwner[char.id]?.length ? { memos: memosByOwner[char.id] } : {}),
            ...(memoUpdatesByOwner[char.id]?.length ? { memoUpdates: memoUpdatesByOwner[char.id] } : {}),
            ...(memosByOwner[char.id]?.length || memoUpdatesByOwner[char.id]?.length ? { memoLine: lines[char.id] || {} } : {}),
        })),
        llm,
        { bindEventBoxes: true, userName: ctx.userName, ...(writeClock ? { clock: writeClock } : {}) },
    );
    const stored = owners.reduce((n, { char }) => n + (outcomes[char.id]?.stored || 0), 0);
    const memosStored = owners.reduce((n, { char }) => n + (outcomes[char.id]?.memosStored || 0), 0);
    // 有人的沒存成（向量化失敗之類）：不丟，放進待存記憶（日期照這場的時鐘先定好），背景自動再存（plans/memory-palace-detail.md 5.6）
    const queuedIds = new Set<string>();
    const failedOwners = owners.filter(({ char }) => outcomes[char.id]?.error && (byOwner[char.id] || []).length > 0);
    if (failedOwners.length) {
        const { queuePendingNodes } = await import('./memoryPalace/pendingWrites');
        for (const { char } of failedOwners) {
            const id = await queuePendingNodes({
                charId: char.id, charName: char.name, origin: 'meeting', label: `見面〈${title || dateStoryLabel(story, ctx.characters.find(c => c.id === story.charId) || null)}〉`,
                nodes: byOwner[char.id], ...(writeClock ? { clock: writeClock } : {}), bindEventBoxes: true, userName: ctx.userName,
                error: outcomes[char.id]?.error || '沒存成',
            });
            if (id) queuedIds.add(char.id);
        }
    }

    // 寫到哪一則：全部寫到＝這段最後一則（整理過、不用送的也算）；有沒寫到的停在它前面
    const coveredIds = new Set(plan.messages.filter(m => uncoveredFromId === undefined || m.id < uncoveredFromId).map(m => m.id));
    const reached = uncoveredFromId === undefined
        ? lastFresh
        : Math.max(after, ...plan.fresh.filter(m => m.id < uncoveredFromId!).map(m => m.id));
    // 一起送了的「只有主角」那幾段記成主角整理過（主角自己那條線之後不再整理一次）
    const hostOutcome = outcomes[story.charId];
    // 主角的沒存成但排進待存記憶了，也算整理過（不然主角那條線之後又整理一次，存兩份）
    if (plan.hostOnlyIds.length && hostOutcome && (!hostOutcome.error || queuedIds.has(story.charId))) {
        const done = plan.hostOnlyIds.filter(id => coveredIds.has(id));
        if (done.length) {
            try {
                const { loadRangeMessageContents } = await import('./memoryPalace/rangeMessagePage');
                const { coveredRuns, recordManualRange } = await import('./memoryPalace/processedRanges');
                const lo = Math.min(...done);
                const hi = Math.max(...done);
                const lineIds = (await loadRangeMessageContents(story.charId, lo, hi)).map(m => m.id).sort((a, b) => a - b);
                for (const [a, b] of coveredRuns(lineIds, new Set(done))) await recordManualRange(story.charId, a, b, ctx.hostHwm);
            } catch (e: any) {
                console.warn(`🏰 [MeetingPalace] 主角那幾段沒記成整理過（不影響記憶）: ${e?.message || e}`);
            }
        }
    }
    trackEvent('见面多人记忆', { 人数: sizeLabel, 结果: stored > 0 ? '写入' : '没有' });
    return { ok: uncoveredFromId === undefined, failed: false, ...(uncoveredFromId !== undefined ? { uncoveredFromId } : {}), stored, memosStored, reached };
}

/**
 * 把這場還沒整理的那段一次替每個在場的人寫進記憶宮殿。永遠不丟例外。
 * 呼叫的人（dateStoryPalace.extractDateStoryToPalace）已經拿著這場的鎖。
 *
 * 每個人寫到哪記在 palaceExtractedBy（plans/meeting-merge.md 6.6）：之前沒開宮殿、後來才開的人
 * 先補寫他在場、還沒寫的那段（同樣寫到哪的人併一次），再跟大家一起寫新的。
 * catchUpOnly：只補寫落後的人（畫面上的「補寫」），新的那段留給完結時。
 */
export async function extractMeetingToPalace(input: {
    story: DateStory;
    host: Pick<CharacterProfile, 'id' | 'name'>;
    characters: CharacterProfile[];
    configFor: (char: CharacterProfile) => DatePalaceConfig | null;
    userName: string;
    /** 主角那條線的見面訊息（沒給就自己讀） */
    messages?: Message[];
    catchUpOnly?: boolean;
}): Promise<DateStoryPalaceOutcome> {
    const { story } = input;
    const candidates = meetingPalaceCandidates(story, input.characters, input.configFor);
    if (!candidates.length) return 'skipped';
    const msgs = input.messages || await DB.getRecentMessagesByCharIdAndSource(
        story.personaKey ? { charId: story.charId, personaKey: story.personaKey } : story.charId, 'date', 4000,
    );

    const hostIsOwner = candidates.some(c => c.char.id === story.charId);
    const { getReliableMemoryPalaceHighWaterMark } = await import('./memoryPalace/highWaterMark');
    const { loadManualRanges, wasProcessed } = await import('./memoryPalace/processedRanges');
    const hostHwm = hostIsOwner ? await getReliableMemoryPalaceHighWaterMark(story.charId) : 0;
    const hostRanges = hostIsOwner ? await loadManualRanges(story.charId) : [];
    const hostProcessed = (id: number) => wasProcessed(id, hostHwm, hostRanges);
    const ctx: MeetingPassContext = { story, host: input.host, characters: input.characters, userName: input.userName, hostHwm };
    const title = story.title?.trim() || '';
    const current = story.palaceExtractedThroughId ?? 0;
    const doneOf = await loadMeetingPalaceDone(story, candidates.map(c => c.char.id));
    const by: Record<string, number> = { ...(story.palaceExtractedBy || {}) };
    let stored = 0;
    let memosStored = 0;
    let failed = false;
    let partial = false;

    // 1. 晚開宮殿的人：補寫他在場、還沒寫的那段（到故事記的整理到哪為止）
    const behind = candidates.filter(c => doneOf[c.char.id] < current);
    const groups = new Map<number, typeof behind>();
    for (const c of behind) groups.set(doneOf[c.char.id], [...(groups.get(doneOf[c.char.id]) || []), c]);
    for (const [after, group] of [...groups.entries()].sort((a, b) => a[0] - b[0])) {
        const plan = planMeetingPalace({ story, messages: msgs, candidateIds: group.map(c => c.char.id), hostProcessed, after, until: current });
        const owners = group.filter(c => plan.ownerIds.includes(c.char.id));
        const res = await writeMeetingPass(ctx, plan, owners, after);
        if (res.failed) { failed = true; continue; }
        if (!res.ok) partial = true;
        stored += res.stored;
        memosStored += res.memosStored;
        // 這段沒在場的人也算寫到了（他沒有要寫的）
        const reached = res.ok ? current : res.reached;
        for (const c of group) by[c.char.id] = reached;
    }
    if (behind.length) console.log(`✅ [MeetingPalace] 「${title || story.id}」替晚開宮殿的 ${behind.length} 位補寫，存入 ${stored} 條`);

    // 2. 新的那段：跟上了的人一起寫
    let through = current;
    if (!input.catchUpOnly) {
        const ready = candidates.filter(c => (by[c.char.id] ?? doneOf[c.char.id]) >= current);
        const plan = planMeetingPalace({ story, messages: msgs, candidateIds: ready.map(c => c.char.id), hostProcessed });
        if (plan.fresh.length) {
            const owners = ready.filter(c => plan.ownerIds.includes(c.char.id));
            const res = await writeMeetingPass(ctx, plan, owners, current);
            if (res.failed) failed = true;
            else {
                if (!res.ok) partial = true;
                stored += res.stored;
                memosStored += res.memosStored;
                through = res.reached;
                for (const c of ready) by[c.char.id] = through;
            }
        } else if (!behind.length) {
            return 'nothing';
        }
    }
    await patchDateStory(story.id, {
        ...(through > current ? { palaceExtractedThroughId: through, palaceExtractedAt: Date.now() } : {}),
        ...(failed || partial ? { palaceTriedAt: Date.now() } : {}),
        palaceExtractedBy: by,
    }).catch(() => null);
    console.log(`✅ [MeetingPalace] 「${title || story.id}」替 ${candidates.length} 位寫好、存入 ${stored} 條${memosStored ? `、記事 ${memosStored} 條` : ''}，寫到 ${current} → ${through}`);
    if (failed && stored === 0) return 'error';
    if (partial) return stored > 0 ? 'stored' : 'error';
    return stored > 0 ? 'stored' : 'nothing';
}
