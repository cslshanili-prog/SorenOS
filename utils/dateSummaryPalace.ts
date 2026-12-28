/**
 * 見面總結送進記憶宮殿（utils/dateSummary.ts 的另一半，分開是因為這裡會拉進整個記憶宮殿管線）。
 * 跟見面每輪的記憶整理用同一套設定：角色開了記憶宮殿、設了 Embedding 才送；
 * 副 API 沒設就用主 API（同 DateApp 的 runMemoryPalacePostHook）。
 */

import type { CharacterProfile, DatePalaceDup, DatePalaceGuestState, DateStory, DateStorySummary, Message } from '../types';
import type { EmbeddingConfig, MemoryNode } from './memoryPalace/types';
import { importDateStorySummary, importDateStorySummaryForOwners, type DateStorySummaryImportResult, type LightLLMConfig } from './memoryPalace/pipeline';
import { stripSourcePrefix } from './memoryPalace/sourceLabel';
import { updateDateSummary } from './dateSummary';
import { dateStoryLabel, patchDateStory } from './dateStory';
import { meetingWriteClock } from './lineStoryTimeLoad';
import { isFictionMeeting, isMultiMeeting, meetingCast, meetingGuests } from './meetingCast';
import { guestResultState, mergeGuestStates, planSummaryGuests, summaryRangeOf } from './meetingSummaryPalace';
import { meetingOwnerLine } from './meetingPalace';

export interface DatePalaceConfig { embedding: EmbeddingConfig; llm: LightLLMConfig }

/**
 * 總結送進宮殿時開頭那一句（plans/memory-palace-detail.md 3.3）：總結是第三人稱的回顧，
 * 召回時要看得出不是角色自己的第一人稱記憶。final＝完結時的故事總覽，否則是其中一段的劇情摘要。
 * host（主角那張卡）給了，沒取名的故事照故事裡開始的那天叫（見面設在 12/5 就是「12月5日開始的故事」）
 */
export const datePalaceSummaryContent = (story: DateStory, text: string, final: boolean, host?: CharacterProfile | null): string =>
    `〔見面〈${dateStoryLabel(story, host)}〉的${final ? '故事總覽' : '劇情摘要'}〕${text.trim()}`;

/** 總結送進宮殿那條的來源；好幾個人的見面記這場的名單（跟照場景整理那條一樣） */
export const datePalaceSummarySource = (story: DateStory, host?: CharacterProfile | null) => ({
    kind: 'date' as const, label: dateStoryLabel(story, host), refId: story.id, overview: true,
    ...(isMultiMeeting(story) ? { cast: meetingCast(story) } : {}),
});

export const resolveDatePalaceConfig = (
    char: CharacterProfile,
    memoryPalaceConfig: { embedding?: EmbeddingConfig; lightLLM?: LightLLMConfig } | undefined,
    apiConfig: { baseUrl: string; apiKey: string; model: string },
): DatePalaceConfig | null => {
    if (!char.memoryPalaceEnabled) return null;
    const embedding = memoryPalaceConfig?.embedding;
    if (!embedding?.baseUrl || !embedding?.apiKey) return null;
    const light = memoryPalaceConfig?.lightLLM;
    const llm = light?.baseUrl ? light : { baseUrl: apiConfig.baseUrl, apiKey: apiConfig.apiKey, model: apiConfig.model };
    if (!llm.baseUrl) return null;
    return { embedding, llm };
};

/** 送完要記在總結上的：存了記時間和那條記憶；撞上很像的只記撞了哪條（不打勾，讓用戶看了再決定）；送過了就不在排隊 */
export const palaceResultPatch = (result: DateStorySummaryImportResult, now = Date.now()): { palaceAt?: number; palaceMemoryId?: string; palaceDup?: DatePalaceDup; palaceQueuedAt?: undefined } =>
    result.stored > 0
        ? { palaceAt: now, palaceMemoryId: result.nodeId, palaceDup: undefined, palaceQueuedAt: undefined }
        : { palaceDup: { ...(result.dupOf?.memoryId ? { memoryId: result.dupOf.memoryId } : {}), why: result.dupOf?.why || 'judged', at: now }, palaceQueuedAt: undefined };

/**
 * 送一段總結進宮殿；存了就在總結上記下時間和那條記憶，撞上很像的就記撞了哪條（不打勾）。回傳要給用戶看的結果。
 * force：用戶看過很像的那條、說還是要存（一模一樣的照樣不存）
 */
export const sendDateSummaryToPalace = async (input: {
    char: CharacterProfile;
    story: DateStory;
    summary: DateStorySummary;
    happenedAt: number;
    config: DatePalaceConfig;
    final?: boolean;
    /** 用戶在這場叫什麼（照內容分房間時用） */
    userName?: string;
    force?: boolean;
}): Promise<'stored' | 'duplicate' | 'busy' | 'error'> => {
    const result = await importDateStorySummary({
        charId: input.char.id,
        content: datePalaceSummaryContent(input.story, input.summary.text, !!input.final, input.char),
        happenedAt: input.happenedAt,
        final: input.final,
        tags: [dateStoryLabel(input.story, input.char)],
        source: datePalaceSummarySource(input.story, input.char),
        // 好幾個人的見面：這條提到一起的人（照人找想得起來）
        ...(isMultiMeeting(input.story) ? { aboutIds: meetingGuests(input.story) } : {}),
        // 總結裡的「今天、今晚」照這場見面的時鐘定成故事裡的那天（見面設在 12/5 就是 12 月 5 日）
        clock: meetingWriteClock(input.char, input.story),
        // 房間、標籤、心情照內容分（存前檢查那一次順便，classifyRules.ts）
        charName: input.char.name, ...(input.userName ? { userName: input.userName } : {}),
        ...(input.force ? { force: true } : {}),
        // 順便寫的記事標這場見面那條線（plans/memory-memos.md 第 3 批）
        ...(input.story.personaKey ? { memoLine: { personaKey: input.story.personaKey } } : {}),
    }, input.config.embedding, input.config.llm);
    if (result.error === 'lock') return 'busy';
    if (result.error) return 'error';
    // 撞上很像的不再當送過了（以前會打勾，宮殿裡其實沒有這段；2026-12-21 Liora）
    await updateDateSummary(input.story.id, input.summary.id, palaceResultPatch(result));
    return result.stored > 0 ? 'stored' : 'duplicate';
};

/** 送給一位的結果（跟主角那條同一套說法） */
export type GuestPalaceOutcome = 'stored' | 'duplicate' | 'busy' | 'error';

const withGuests = <T extends { palaceGuests?: Record<string, DatePalaceGuestState> }>(target: T, patch: Record<string, Partial<DatePalaceGuestState> | null>): T => {
    const merged = mergeGuestStates(target.palaceGuests, patch);
    const { palaceGuests: _old, ...rest } = target;
    return (merged ? { ...rest, palaceGuests: merged } : rest) as T;
};

/** 改一段總結（summaryId 沒給＝整場總覽）上其他人的狀態；null＝拿掉那一位 */
export const patchSummaryGuests = (storyId: string, summaryId: string | undefined, patch: Record<string, Partial<DatePalaceGuestState> | null>) =>
    patchDateStory(storyId, prev => summaryId
        ? { summaries: (prev.summaries || []).map(s => (s.id === summaryId ? withGuests(s, patch) : s)) }
        : prev.finalSummary ? { finalSummary: withGuests(prev.finalSummary, patch) } : {});

/**
 * 好幾個人的見面：同一段總結（summary 沒給＝整場總覽）也送進其他全程在場的角色的宮殿（plans/meeting-merge.md 6.6）。
 * 所有人併成一次請求（importDateStorySummaryForOwners）；每一位的記憶標他自己跟你的那條線（主看那份副本的線）、
 * 提到這場的其他人；時間照這場的時鐘。送完把每一位的結果記在總結的 palaceGuests 上。
 * guests 由呼叫的人照 meetingSummaryPalace.planSummaryGuests 挑；messages 是主角那條線的見面訊息（找每一位的線）。
 */
export const sendSummaryToGuests = async (input: {
    host: CharacterProfile;
    story: DateStory;
    /** 沒給＝整場總覽 */
    summary?: DateStorySummary;
    guests: Array<{ char: CharacterProfile; config: DatePalaceConfig }>;
    happenedAt: number;
    messages: Message[];
    userName?: string;
    force?: boolean;
}): Promise<Record<string, GuestPalaceOutcome>> => {
    const out: Record<string, GuestPalaceOutcome> = {};
    if (!input.guests.length || isFictionMeeting(input.story)) return out;
    const final = !input.summary;
    const text = (input.summary ? input.summary.text : input.story.finalSummary?.text) || '';
    if (!text.trim()) return out;
    const cast = meetingCast(input.story);
    const owners = [];
    for (const { char, config } of input.guests) {
        const line = await meetingOwnerLine(char.id, input.story, input.messages).catch(() => ({} as { personaKey?: string; withPersonaKeys?: string[] }));
        owners.push({
            charId: char.id, charName: char.name, embeddingConfig: config.embedding,
            aboutIds: cast.filter(id => id !== char.id),
            ...(line.personaKey ? { personaKey: line.personaKey } : {}),
            ...(line.withPersonaKeys?.length ? { withPersonaKeys: line.withPersonaKeys } : {}),
        });
    }
    const results = await importDateStorySummaryForOwners(owners, {
        content: datePalaceSummaryContent(input.story, text, final, input.host),
        happenedAt: input.happenedAt,
        final,
        tags: final ? [dateStoryLabel(input.story, input.host), '完結'] : [dateStoryLabel(input.story, input.host)],
        source: datePalaceSummarySource(input.story, input.host),
        clock: meetingWriteClock(input.host, input.story),
        ...(input.userName ? { userName: input.userName } : {}),
        ...(input.force ? { force: true } : {}),
    }, input.guests[0].config.llm);
    const patch: Record<string, Partial<DatePalaceGuestState>> = {};
    for (const { char } of input.guests) {
        const r = results[char.id];
        if (!r) { out[char.id] = 'error'; continue; }
        if (r.error === 'lock') { out[char.id] = 'busy'; continue; }
        const state = guestResultState(r);
        if (!state) { out[char.id] = 'error'; continue; }
        // 存了就把以前撞上的、排隊的那幾格清掉
        patch[char.id] = state.at ? { ...state, dup: undefined, queuedAt: undefined } : { ...state, at: undefined, memoryId: undefined, queuedAt: undefined };
        out[char.id] = state.at ? 'stored' : 'duplicate';
    }
    if (Object.keys(patch).length) await patchSummaryGuests(input.story.id, input.summary?.id, patch);
    return out;
};

/**
 * 主角那段送出去時順手送給其他全程在場、還沒送過的人（送過的、撞上很像的、排著的不動；那幾位畫面上自己按）。
 * 主角沒開宮殿也照送。summary 沒給＝整場總覽
 */
export const sendSummaryToUnsentGuests = async (input: {
    host: CharacterProfile;
    story: DateStory;
    summary?: DateStorySummary;
    messages: Message[];
    characters: CharacterProfile[];
    configFor: (char: CharacterProfile) => DatePalaceConfig | null;
    happenedAt: number;
    userName?: string;
}): Promise<Record<string, GuestPalaceOutcome | 'queued'>> => {
    if (!isMultiMeeting(input.story) || isFictionMeeting(input.story)) return {};
    const target = input.summary || input.story.finalSummary;
    if (!target?.text?.trim()) return {};
    const plan = planSummaryGuests({
        story: input.story, messages: input.messages, characters: input.characters, configFor: input.configFor,
        ...(input.summary ? { range: summaryRangeOf(input.summary) } : {}),
    });
    const guests = plan.send.filter(g => !target.palaceGuests?.[g.char.id]);
    if (!guests.length) return {};
    return sendSummaryToGuestsOrQueue({
        host: input.host, story: input.story, ...(input.summary ? { summary: input.summary } : {}), guests,
        happenedAt: input.happenedAt, messages: input.messages, ...(input.userName ? { userName: input.userName } : {}),
    });
};

/** 送給其他人的結果寫成一句（toast 用）；沒有送任何人回空字串 */
export const guestOutcomeText = (out: Record<string, GuestPalaceOutcome | 'queued'>, nameOf: (id: string) => string): string => {
    const pick = (kind: GuestPalaceOutcome | 'queued') => Object.keys(out).filter(id => out[id] === kind).map(nameOf).filter(Boolean);
    const parts: string[] = [];
    const stored = pick('stored');
    const dup = pick('duplicate');
    const queued = pick('queued');
    const failed = [...pick('error'), ...pick('busy')];
    if (stored.length) parts.push(`也送進了${stored.join('、')}的記憶宮殿`);
    if (dup.length) parts.push(`${dup.join('、')}的宮殿裡有很像的、先沒存`);
    if (queued.length) parts.push(`${queued.join('、')}的先排進待存記憶`);
    if (failed.length) parts.push(`${failed.join('、')}的沒送成`);
    return parts.join('；');
};

/** 用戶看過那一位很像的那條，說算它已經在那一位的宮殿裡 */
export const markGuestSummaryInPalace = (storyId: string, summaryId: string | undefined, charId: string, dup?: DatePalaceDup) =>
    patchSummaryGuests(storyId, summaryId, { [charId]: { at: Date.now(), dup: undefined, queuedAt: undefined, ...(dup?.memoryId ? { memoryId: dup.memoryId } : {}) } });

/** 那一位沒送進去（正忙、沒送成）：排進待存記憶（一位一筆），總結上那一位記「排隊中」 */
export const queueGuestSummaryForPalace = async (input: {
    host: CharacterProfile; guest: CharacterProfile; story: DateStory; summaryId?: string; happenedAt: number;
    userName?: string; busy?: boolean; error?: unknown; force?: boolean;
}): Promise<boolean> => {
    const { queuePendingDateSummary } = await import('./memoryPalace/pendingWrites');
    const id = await queuePendingDateSummary({
        charId: input.guest.id, charName: input.guest.name,
        label: `見面〈${dateStoryLabel(input.story, input.host)}〉的${input.summaryId ? '劇情摘要' : '故事總覽'}`,
        storyId: input.story.id, ...(input.summaryId ? { summaryId: input.summaryId } : {}), happenedAt: input.happenedAt,
        guest: true,
        ...(input.userName ? { userName: input.userName } : {}),
        ...(input.force ? { force: true } : {}),
        ...(input.busy ? { busy: true } : { error: input.error ?? '送進記憶宮殿沒成功' }),
    });
    if (!id) return false;
    await patchSummaryGuests(input.story.id, input.summaryId, { [input.guest.id]: { queuedAt: Date.now() } });
    return true;
};

/**
 * 送給其他人＋沒送成的排進待存記憶（畫面、完結、待存記憶重試都走這條）。回傳每一位最後的結果（排進去了是 queued）
 */
export const sendSummaryToGuestsOrQueue = async (input: Parameters<typeof sendSummaryToGuests>[0]): Promise<Record<string, GuestPalaceOutcome | 'queued'>> => {
    let out: Record<string, GuestPalaceOutcome | 'queued'> = {};
    try {
        out = await sendSummaryToGuests(input);
    } catch (e) {
        for (const { char } of input.guests) out[char.id] = 'error';
        console.warn('🏰 [DateSummary] 送給其他人沒成功', e);
    }
    for (const { char } of input.guests) {
        const r = out[char.id];
        if (r !== 'busy' && r !== 'error') continue;
        const queued = await queueGuestSummaryForPalace({
            host: input.host, guest: char, story: input.story, ...(input.summary ? { summaryId: input.summary.id } : {}),
            happenedAt: input.happenedAt, ...(input.userName ? { userName: input.userName } : {}),
            ...(input.force ? { force: true } : {}), ...(r === 'busy' ? { busy: true } : {}),
        }).catch(() => false);
        if (queued) out[char.id] = 'queued';
    }
    return out;
};

/** 用戶看過很像的那條，說算它已經在宮殿裡：打勾、記那條記憶 */
export const markDateSummaryInPalace = (storyId: string, summary: DateStorySummary) =>
    updateDateSummary(storyId, summary.id, {
        palaceAt: Date.now(), palaceDup: undefined, palaceQueuedAt: undefined,
        ...(summary.palaceDup?.memoryId ? { palaceMemoryId: summary.palaceDup.memoryId } : {}),
    });

/**
 * 這段總結沒送進去（宮殿正在整理別的、或沒送成）：排進待存記憶，背景會自動再送（plans/memory-palace-detail.md 5.6）。
 * 總結上記 palaceQueuedAt，畫面顯示「排隊中」；之後用戶自己按送、或看過很像的那條，排的那筆就不送了。
 */
export const queueDateSummaryForPalace = async (input: {
    char: CharacterProfile; story: DateStory; summary: DateStorySummary; happenedAt: number;
    userName?: string; busy?: boolean; error?: unknown;
    /** 用戶看過很像的那條、說還是要存 */
    force?: boolean;
}): Promise<boolean> => {
    const { queuePendingDateSummary } = await import('./memoryPalace/pendingWrites');
    const id = await queuePendingDateSummary({
        charId: input.char.id, charName: input.char.name,
        label: `見面〈${dateStoryLabel(input.story, input.char)}〉的劇情摘要`,
        storyId: input.story.id, summaryId: input.summary.id, happenedAt: input.happenedAt,
        ...(input.userName ? { userName: input.userName } : {}),
        ...(input.force ? { force: true } : {}),
        ...(input.busy ? { busy: true } : { error: input.error ?? '送進記憶宮殿沒成功' }),
    });
    if (!id) return false;
    await updateDateSummary(input.story.id, input.summary.id, { palaceQueuedAt: Date.now() });
    return true;
};

/** 用戶自己要送（或看過很像的那條決定了）：排著的那筆拿掉，之後背景不再送一次 */
export const dropQueuedDateSummary = async (storyId: string, summaryId?: string, guestId?: string): Promise<void> => {
    const { dropPendingByKey, dateSummaryPendingKey } = await import('./memoryPalace/pendingWrites');
    await dropPendingByKey(dateSummaryPendingKey(storyId, summaryId, guestId)).catch(() => 0);
};

/** 兩個字一組（拿掉空白和開頭的〔來源〕） */
const bigrams = (text: string): Set<string> => {
    const plain = stripSourcePrefix(text || '').replace(/\s+/g, '');
    const out = new Set<string>();
    for (let i = 0; i < plain.length - 1; i++) out.add(plain.slice(i, i + 2));
    return out;
};

/** 算「宮殿裡有這段」要多少比例的兩字組對得上：存的時候「今天」換成了日期，改不了幾個字 */
const IN_PALACE_RATIO = 0.6;

/**
 * 這段總結在宮殿裡的哪一條（2026-12-21 以前送的沒記 palaceMemoryId，照內容找）：
 * 總結的兩字組有六成以上出現在某條記憶裡就算是它；找不到回 null。
 * 以前撞上很像的也會打勾，靠這個認出「打了勾、宮殿裡其實沒有」的那幾段。
 */
export function findSummaryInPalace(text: string, nodes: Pick<MemoryNode, 'id' | 'content'>[]): string | null {
    const want = bigrams(text);
    if (want.size === 0) return null;
    let best: { id: string; ratio: number } | null = null;
    for (const node of nodes) {
        const content = node.content || '';
        if (content.length < want.size * 0.5) continue;
        const have = bigrams(content);
        let hit = 0;
        for (const gram of want) if (have.has(gram)) hit++;
        const ratio = hit / want.size;
        if (ratio >= IN_PALACE_RATIO && (!best || ratio > best.ratio)) best = { id: node.id, ratio };
    }
    return best?.id ?? null;
}

/** 畫面要的宮殿快照：所有記憶 id、見面來的那幾條的內文（照內容找以前送的總結用） */
export interface PalaceSnapshot {
    ids: Set<string>;
    dateNodes: Pick<MemoryNode, 'id' | 'content'>[];
}

/** 從宮殿的記憶做快照；見面來的＝標籤有「見面」、來源是見面、或內文開頭是〔見面〈…〉 */
export function palaceSnapshot(nodes: Pick<MemoryNode, 'id' | 'content' | 'tags' | 'source'>[]): PalaceSnapshot {
    return {
        ids: new Set(nodes.map(node => node.id)),
        dateNodes: nodes
            .filter(node => node.tags?.includes('見面') || node.source?.kind === 'date' || (node.content || '').startsWith('〔見面'))
            .map(node => ({ id: node.id, content: node.content })),
    };
}

/** 畫面要的一段總結在宮殿裡的狀態：in＝在、missing＝打了勾但宮殿裡找不到、dup＝撞上很像的沒存、queued＝排在待存記憶等背景送、none＝還沒送 */
export type SummaryPalaceState = 'in' | 'missing' | 'dup' | 'queued' | 'none';

export function summaryPalaceState(
    summary: { text: string; palaceAt?: number; palaceMemoryId?: string; palaceDup?: DatePalaceDup; palaceQueuedAt?: number },
    palace: PalaceSnapshot | null,
): SummaryPalaceState {
    if (summary.palaceAt) {
        // 宮殿還沒讀到就先照打的勾
        if (!palace) return 'in';
        if (summary.palaceMemoryId) return palace.ids.has(summary.palaceMemoryId) ? 'in' : 'missing';
        return findSummaryInPalace(summary.text, palace.dateNodes) ? 'in' : 'missing';
    }
    if (summary.palaceQueuedAt) return 'queued';
    return summary.palaceDup ? 'dup' : 'none';
}
