/**
 * 完結線下故事（plans/offline-date-redesign.md 第 8 項）：寫整場總結、標成已完結、送進記憶宮殿。
 *
 * 整場總結怎麼來：先把還沒總結的尾巴總結成一段（跟「立即總結」同一套），再把這場所有分段總結
 * 收成一份回顧。只有一段就直接用那段，不多叫一次模型。這樣故事再長，餵給模型的也只是總結，不會爆上下文。
 * 送宮殿：選了「完結時送一份故事總覽」才送，標成總覽（這場的原文另外照場景整理進宮殿，utils/dateStoryPalace.ts）。
 * 任何一步失敗都不完結，原樣丟錯，讓用戶選要重試還是直接結束。
 */

import type { CharacterProfile, DateStory, Message } from '../types';
import type { ApiMessage } from './datePrompts';
import { DB } from './db';
import { completeDateStory, patchDateStory, dateStoryLabel, storySpanText } from './dateStory';
import { callDateSummaryLLM, DATE_SUMMARY_PURPOSE, dateSummaryMeta, MEETING_SUMMARY_CAST_RULE, meetingSummaryCast, meetingSummaryPeople, resolveDateSummaryConfig, runDateSummary, storyMessages, summaryCastOf, summaryYouOf, waitDateSummaryIdle, type DateSummaryApi } from './dateSummary';
import type { MeetingYouAcross } from './meetingCastMeta';
import { importDateStorySummary } from './memoryPalace/pipeline';
import { isFictionMeeting, isMultiMeeting, meetingGuests } from './meetingCast';
import { datePalaceSummaryContent, datePalaceSummarySource, palaceResultPatch, sendSummaryToGuestsOrQueue, type DatePalaceConfig, type GuestPalaceOutcome } from './dateSummaryPalace';
import { planSummaryGuests } from './meetingSummaryPalace';
import { meetingWriteClock } from './lineStoryTimeLoad';

export const DEFAULT_DATE_FINAL_PROMPT = `這場故事已經結束。把下面各段總結整理成整場故事的回顧（約 300–600 字），用第三人稱、照時間順序。
要寫出：故事怎麼開始、經過了哪些重要的事、兩人關係最後走到哪裡、留下了什麼約定或懸念。
不要條列、不要評論、不要加沒發生的事。`;

/** 好幾個人的見面（plans/meeting-merge.md 第 5 節）的整場回顧 */
export const DEFAULT_MEETING_FINAL_PROMPT = `這場故事已經結束。把下面各段總結整理成整場故事的回顧（約 400–800 字），用第三人稱、照時間順序。
要寫出：故事怎麼開始、誰在什麼時候來了或走了、經過了哪些重要的事、在場每個人之間的關係最後走到哪裡（角色和角色之間、每一位和用戶之間）、留下了什麼約定或懸念。
不要條列、不要評論、不要加沒發生的事。`;

export const buildDateFinalSummaryMessages = (input: {
    charName: string;
    userName: string;
    scenario?: string;
    summaries: string[];
    /** 用戶的總結要求（當文風參考） */
    style?: string;
    /** 好幾個人的見面：這場在場過的角色名字；沒給＝一對一，一字不差 */
    castNames?: string[];
    /** 設過在場的你：這場在場過的你（summaryYouOf） */
    you?: MeetingYouAcross;
    /** 這場在故事裡是什麼時候（dateStory.ts 的 storySpanText）；沒有時鐘不給，一字不差 */
    storyTime?: string;
}): ApiMessage[] => {
    const userName = input.userName || '用戶';
    const multi = !!input.castNames?.length;
    const system = [
        multi
            ? `你是一場線下故事的記錄者。${meetingSummaryPeople(input.castNames!, userName, input.you)}。`
            : `你是一場線下故事的記錄者。故事的主角是${input.charName}和${userName}。`,
        input.scenario?.trim() ? `這場故事的大綱：\n${input.scenario.trim()}` : '',
        input.storyTime ? `這場故事在故事裡的時間：${input.storyTime}。回顧裡寫到日期、時間就照故事裡的，不寫「今天、昨天、今晚」這類說法。` : '',
        multi ? `${DEFAULT_MEETING_FINAL_PROMPT}\n${MEETING_SUMMARY_CAST_RULE}` : DEFAULT_DATE_FINAL_PROMPT,
        input.style?.trim() ? `文風、人稱照用戶的總結要求：\n${input.style.trim()}` : '',
        '只輸出回顧本身，不要標題、不要前言。',
    ].filter(Boolean).join('\n\n');
    const body = input.summaries.map((text, index) => `（第 ${index + 1} 段）\n${text.trim()}`).join('\n\n');
    return [
        { role: 'system', content: system },
        { role: 'user', content: `以下是這場故事的分段總結：\n\n${body}` },
    ];
};

/** 寫整場總結存到故事上（不完結、不送宮殿）。這場一句話都沒有就回 null */
export const writeDateFinalSummary = async (input: {
    char: CharacterProfile;
    story: DateStory;
    userName: string;
    api: DateSummaryApi;
    messages: Message[];
    fetchImpl?: typeof fetch;
    /** 好幾個人的見面：名字怎麼查（預設同步登記表） */
    nameOf?: (id: string) => string | null | undefined;
}): Promise<DateStory | null> => {
    // 背景的自動總結正在跑：等它跑完、讀回最新的進度再補（以前直接跳過，整場總結沒寫也沒說）
    await waitDateSummaryIdle(input.story.id);
    const fresh = (await DB.getDateStory(input.story.id)) || input.story;
    await runDateSummary({ ...input, story: fresh, kind: 'all' });
    const latest = (await DB.getDateStory(input.story.id)) || input.story;
    const texts = (latest.summaries || []).map(summary => summary.text).filter(text => text.trim());
    if (!texts.length) return storyMessages(input.messages, latest).length ? latest : null;
    const all = storyMessages(input.messages, latest);
    const cast = meetingSummaryCast(summaryCastOf(latest, input.char.name, input.nameOf), latest.charId, summaryYouOf(all));
    const storyTime = all.length ? storySpanText(input.char, latest, all[0].timestamp, all[all.length - 1].timestamp) : undefined;
    const text = texts.length === 1
        ? texts[0].trim()
        : await callDateSummaryLLM(input.api, buildDateFinalSummaryMessages({
            charName: input.char.name,
            userName: input.userName,
            scenario: latest.scenario,
            summaries: texts,
            style: resolveDateSummaryConfig(input.char).prompt,
            ...(cast ? { castNames: Object.values(cast.names), ...(cast.you ? { you: cast.you } : {}) } : {}),
            ...(storyTime ? { storyTime } : {}),
        }), input.fetchImpl, dateSummaryMeta(input.char, DATE_SUMMARY_PURPOSE.final));
    return patchDateStory(latest.id, { finalSummary: { text, createdAt: Date.now() } });
};

/** queued＝宮殿正忙或沒送成，排進待存記憶了（背景會自動再送） */
export type DatePalaceOutcome = 'stored' | 'duplicate' | 'busy' | 'error' | 'skipped' | 'queued';

/**
 * 整場總結送進記憶宮殿（比分段重要），存了記下時間和那條記憶；撞上很像的只記撞了哪條（不打勾）。
 * force：用戶看過很像的那條、說還是要存
 */
export const sendDateFinalToPalace = async (input: {
    char: CharacterProfile;
    story: DateStory;
    config: DatePalaceConfig;
    happenedAt: number;
    /** 用戶在這場叫什麼（照內容分房間時用） */
    userName?: string;
    force?: boolean;
}): Promise<DatePalaceOutcome> => {
    // 演的那場不進記憶宮殿（plans/meeting-merge.md 7.3；演員記得的是演後筆記）
    if (isFictionMeeting(input.story)) return 'skipped';
    const text = input.story.finalSummary?.text;
    if (!text?.trim()) return 'skipped';
    const result = await importDateStorySummary({
        charId: input.char.id, content: datePalaceSummaryContent(input.story, text, true, input.char), happenedAt: input.happenedAt, final: true,
        tags: [dateStoryLabel(input.story, input.char), '完結'], source: datePalaceSummarySource(input.story, input.char),
        clock: meetingWriteClock(input.char, input.story),
        charName: input.char.name, ...(input.userName ? { userName: input.userName } : {}),
        ...(input.force ? { force: true } : {}),
        ...(input.story.personaKey ? { memoLine: { personaKey: input.story.personaKey } } : {}),
        // 好幾個人的見面：這條提到一起的人
        ...(isMultiMeeting(input.story) ? { aboutIds: meetingGuests(input.story) } : {}),
    }, input.config.embedding, input.config.llm);
    if (result.error === 'lock') return 'busy';
    if (result.error) return 'error';
    const patch = palaceResultPatch(result);
    await patchDateStory(input.story.id, prev => ({ finalSummary: prev.finalSummary ? { ...prev.finalSummary, ...patch } : prev.finalSummary }));
    return result.stored > 0 ? 'stored' : 'duplicate';
};

/** 用戶看過很像的那條，說算整場總結已經在宮殿裡：打勾、記那條記憶 */
export const markDateFinalInPalace = (storyId: string) =>
    patchDateStory(storyId, prev => prev.finalSummary ? {
        finalSummary: {
            ...prev.finalSummary, palaceAt: Date.now(), palaceDup: undefined, palaceQueuedAt: undefined,
            ...(prev.finalSummary.palaceDup?.memoryId ? { palaceMemoryId: prev.finalSummary.palaceDup.memoryId } : {}),
        },
    } : {});

/**
 * 整場總結沒送進去（宮殿正在整理別的、或沒送成）：排進待存記憶，背景會自動再送（plans/memory-palace-detail.md 5.6）。
 * 總覽上記 palaceQueuedAt，畫面顯示「排隊中」。回傳排進去了沒
 */
export const queueDateFinalForPalace = async (input: {
    char: CharacterProfile; story: DateStory; happenedAt: number; userName?: string; busy?: boolean; error?: unknown;
    /** 用戶看過很像的那條、說還是要存 */
    force?: boolean;
}): Promise<boolean> => {
    if (isFictionMeeting(input.story) || !input.story.finalSummary?.text?.trim()) return false;
    const { queuePendingDateSummary } = await import('./memoryPalace/pendingWrites');
    const id = await queuePendingDateSummary({
        charId: input.char.id, charName: input.char.name,
        label: `見面〈${dateStoryLabel(input.story, input.char)}〉的故事總覽`,
        storyId: input.story.id, happenedAt: input.happenedAt,
        ...(input.userName ? { userName: input.userName } : {}),
        ...(input.force ? { force: true } : {}),
        ...(input.busy ? { busy: true } : { error: input.error ?? '送進記憶宮殿沒成功' }),
    });
    if (!id) return false;
    await patchDateStory(input.story.id, prev => prev.finalSummary ? { finalSummary: { ...prev.finalSummary, palaceQueuedAt: Date.now() } } : {});
    return true;
};

/** 完結並總結：寫整場總結 → 標成已完結 → 選了「完結時送」才把故事總覽送進宮殿。回傳要寫回角色的欄位和宮殿結果 */
export const finishDateStoryWithSummary = async (input: {
    char: CharacterProfile;
    story: DateStory;
    userName: string;
    api: DateSummaryApi;
    messages: Message[];
    palace: DatePalaceConfig | null;
    /** 好幾個人的見面：故事總覽也送給全程在場、開了宮殿的其他角色（plans/meeting-merge.md 6.6）；沒給只送主角 */
    guests?: { characters: CharacterProfile[]; configFor: (char: CharacterProfile) => DatePalaceConfig | null };
    fetchImpl?: typeof fetch;
}): Promise<{ story: DateStory; charPatch: Partial<CharacterProfile>; palace: DatePalaceOutcome; guests?: Record<string, GuestPalaceOutcome | 'queued'> }> => {
    const written = (await writeDateFinalSummary(input)) || input.story;
    const done = await completeDateStory(written);
    const config = resolveDateSummaryConfig(input.char);
    let palace: DatePalaceOutcome = 'skipped';
    let guests: Record<string, GuestPalaceOutcome | 'queued'> | undefined;
    const last = storyMessages(input.messages, done.story).pop();
    const happenedAt = last?.timestamp ?? Date.now();
    if (config.palaceMode === 'final' && input.palace && done.story.finalSummary) {
        let error: unknown;
        try {
            palace = await sendDateFinalToPalace({ char: input.char, story: done.story, config: input.palace, happenedAt, userName: input.userName });
        } catch (e) {
            palace = 'error';
            error = e;
        }
        // 宮殿正忙、沒送成：不丟，排進待存記憶，背景會自動再送（plans/memory-palace-detail.md 5.6）
        if (palace === 'busy' || palace === 'error') {
            const latest = (await DB.getDateStory(done.story.id)) || done.story;
            const queued = await queueDateFinalForPalace({
                char: input.char, story: latest, happenedAt, userName: input.userName,
                ...(palace === 'busy' ? { busy: true } : { error: error ?? '送進記憶宮殿沒成功' }),
            }).catch(() => false);
            if (queued) palace = 'queued';
        }
    }
    // 其他全程在場的人（主角沒開宮殿也照送）
    if (config.palaceMode === 'final' && input.guests && done.story.finalSummary && !isFictionMeeting(done.story)) {
        const plan = planSummaryGuests({ story: done.story, messages: input.messages, characters: input.guests.characters, configFor: input.guests.configFor });
        if (plan.send.length) {
            const latest = (await DB.getDateStory(done.story.id)) || done.story;
            guests = await sendSummaryToGuestsOrQueue({
                host: input.char, story: latest, guests: plan.send, happenedAt, messages: input.messages, userName: input.userName,
            });
        }
    }
    return { story: (await DB.getDateStory(done.story.id)) || done.story, charPatch: done.charPatch, palace, ...(guests ? { guests } : {}) };
};
