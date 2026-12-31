/**
 * 私聊（和電話、主動消息…）讀到見面訊息時的樣子（2026-12-15，Liora 回報一次私聊送了 57 萬 token）。
 *
 * 兩件事：
 * 1. 套那場見面用的預設裡勾了「只改送出」的正則（stage 'prompt'）。見面裡送出去前本來就會跑，
 *    狀態欄、裝飾這類存在原文裡、只給畫面看的東西會被拿掉；私聊讀同一批訊息時以前沒跑，原樣送出去。
 *    現在私聊看到的跟見面裡模型看到的是同一份。
 * 2. 完結、而且已經照場景整理進記憶宮殿的那場（utils/dateStoryPalace.ts 寫的 palaceExtractedThroughId 涵蓋了
 *    視窗裡這場的每一則）：前面的原話收成那場的總覽（完結總結＞對話總結），只留最後幾輪原話，
 *    總覽接在留下來的第一則前面。原話已經在記憶裡，召回找得到；沒有總覽可寫就照舊整場原話。
 *
 * 3. 多人見面（plans/meeting-merge.md）：主角線上主角沒在場的那幾段，主角當沒發生（witnessedBy），拿掉；
 *    別人的見面在這條線上的副本（source 'date_mirror'）照樣套那場預設的正則。副本不收成總覽
 *    （每個人自己視角的記憶是第 4 批的事，在那之前副本是他們記得那場的唯一來源）。
 *
 * 見面裡讀歷史只做第 2、3 件、而且跳過正在進行的這場（見面自己組請求時會跑一次正則，不重跑；這場誰在場由見面自己照名單組）。
 * 純邏輯在 viewMeetingHistory，讀資料庫在 prepareMeetingHistory；出錯一律原樣回去。
 */

import type { CharacterProfile, DateStory, Message, UserProfile } from '../types';
import type { MeetingPresetRecord, MeetingRegexScript } from './meetingPreset/types';
import type { MacroEnv } from './meetingPreset/macros';
import { applyRegexScripts, REGEX_PLACEMENT } from './meetingPreset/regex';
import { isMessageSemanticallyRelevant } from './messageFormat';
import { isMeetingRow, meetingStoryIdOf, witnessedBy } from './meetingCastMeta';
import { isLegacyArchivedRow, isLegacyTheaterRow, legacyTheaterBody } from './legacyTheaterMeta';

/** 收起來的那場留幾則原話（約三輪） */
export const MEETING_KEEP_TAIL = 6;

export type MeetingViewStory = Pick<DateStory, 'id' | 'status' | 'title' | 'finalSummary' | 'summaries' | 'palaceExtractedThroughId' | 'createdAt'>;

export interface MeetingViewInput {
    stories: ReadonlyMap<string, MeetingViewStory>;
    /** 這則見面訊息要跑的正則；不給＝不清 */
    scriptsFor?: (message: Message) => MeetingRegexScript[] | undefined;
    env?: MacroEnv;
    keepTail?: number;
    /** 不收起來的那場（見面裡正在進行的） */
    skipStoryId?: string;
    /**
     * 正則的深度往後推幾則：主模型送出時你新打的那句排最新，角色剛寫的那則是 1；
     * 「幫我回覆」沒有那句，帶 1 才跟主模型看到的一樣（只有最新一則留狀態欄這種正則才不會反過來）。
     */
    depthOffset?: number;
}

const storyIdOf = (m: Message): string | undefined => {
    if (m.metadata?.source !== 'date') return undefined;
    const id = m.metadata?.dateStoryId;
    return typeof id === 'string' && id ? id : undefined;
};

/** 這場的總覽：完結總結＞對話總結接起來；都沒有回空字串 */
export function meetingRecapText(story: Pick<DateStory, 'finalSummary' | 'summaries'>): string {
    const final = story.finalSummary?.text?.trim();
    if (final) return final;
    return (story.summaries || []).map(s => s.text?.trim()).filter(Boolean).join('\n');
}

const storyTitle = (story: MeetingViewStory): string => {
    if (story.title?.trim()) return story.title.trim();
    const d = new Date(story.createdAt || 0);
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')} 的見面`;
};

/** 留下來的第一則前面接的那段 */
export function formatMeetingRecap(title: string, recap: string, content: string): string {
    const head = `[見面「${title}」前面的經過已經收進你的記憶，這裡是總覽；原話只留最後幾輪]\n${recap}\n[最後幾輪原話]`;
    return content ? `${head}\n${content}` : head;
}

/** 視窗裡這場能不能收起來：完結、有總覽、這場有語義的訊息都整理過了 */
const collapsible = (story: MeetingViewStory | undefined, msgs: Message[], skip?: string): story is MeetingViewStory => {
    if (!story || story.id === skip || story.status !== 'completed') return false;
    if (!meetingRecapText(story)) return false;
    const through = story.palaceExtractedThroughId ?? 0;
    if (through <= 0) return false;
    return msgs.every(m => !isMessageSemanticallyRelevant(m) || m.id <= through);
};

export function viewMeetingHistory(messages: Message[], input: MeetingViewInput): Message[] {
    if (!messages.some(isMeetingRow)) return messages;
    const keepTail = Math.max(1, Math.floor(input.keepTail ?? MEETING_KEEP_TAIL));

    // 0. 多人見面裡這條線的角色沒在場的段落：當沒發生（正在進行的那場不擋，見面自己照名單組）
    //    從劇情搬過來、虛構劇場已經收進事件盒的舊正文也不送（前情提要裡有；plans/meeting-merge.md 第 6 批）
    const unseen = (m: Message) => (!witnessedBy(m) && meetingStoryIdOf(m) !== input.skipStoryId) || isLegacyArchivedRow(m);
    const seen = messages.some(unseen) ? messages.filter(m => !unseen(m)) : messages;

    // 1. 收起完結、整理過的那幾場
    const byStory = new Map<string, Message[]>();
    for (const m of seen) {
        const id = storyIdOf(m);
        if (!id) continue;
        const list = byStory.get(id);
        if (list) list.push(m); else byStory.set(id, [m]);
    }
    const drop = new Set<number>();
    const recapAt = new Map<number, { title: string; recap: string }>();
    for (const [id, msgs] of byStory) {
        const story = input.stories.get(id);
        if (!collapsible(story, msgs, input.skipStoryId) || msgs.length <= keepTail) continue;
        let from = msgs.length - keepTail;
        // 留下來的從你說的那句開始，接得比較順；這幾則裡沒有你說的就照數的
        const firstUser = msgs.findIndex((m, i) => i >= from && m.role === 'user');
        if (firstUser > from) from = firstUser;
        for (let i = 0; i < from; i++) drop.add(msgs[i].id);
        recapAt.set(msgs[from].id, { title: storyTitle(story), recap: meetingRecapText(story) });
    }
    let list = drop.size ? seen.filter(m => !drop.has(m.id)) : seen;

    // 2. 套「只改送出」的正則；深度照整串算（同見面裡：最新一則是 0）
    //    從劇情搬過來的舊段落（plans/meeting-merge.md 第 6 批）不套見面的正則：角色寫的只取正文和場景頭
    const scriptsFor = input.scriptsFor;
    const hasLegacy = list.some(isLegacyTheaterRow);
    if (!scriptsFor && recapAt.size === 0 && !hasLegacy) return list;
    const total = list.length;
    let changed = list !== messages;
    const out: Message[] = [];
    list.forEach((m, index) => {
        if (!isMeetingRow(m) || typeof m.content !== 'string') { out.push(m); return; }
        const legacy = hasLegacy && isLegacyTheaterRow(m);
        let content = legacy && m.role === 'assistant' ? legacyTheaterBody(m.content) : m.content;
        const scripts = legacy ? undefined : scriptsFor?.(m);
        if (scripts?.length && m.type === 'text') {
            content = applyRegexScripts(content, scripts, {
                placement: m.role === 'user' ? REGEX_PLACEMENT.userInput : REGEX_PLACEMENT.aiOutput,
                stage: 'prompt',
                depth: total - 1 - index + (input.depthOffset ?? 0),
                env: input.env ? { ...input.env, vars: { ...input.env.vars }, globalVars: { ...input.env.globalVars } } : undefined,
            }).trim();
        }
        const recap = recapAt.get(m.id);
        if (recap) content = formatMeetingRecap(recap.title, recap.recap, content);
        if (content === m.content) { out.push(m); return; }
        changed = true;
        // 正則清完什麼都不剩的（純狀態欄）就不送
        if (!content.trim()) return;
        out.push({ ...m, content });
    });
    return changed ? out : messages;
}

/** 照訊息上的 datePresetName 找預設；同一場沒寫的（你說的話）跟著那場的；都沒有用角色現在的見面預設 */
export function meetingScriptsResolver(
    messages: Message[],
    presets: MeetingPresetRecord[],
    fallbackPresetId: string | undefined,
): (message: Message) => MeetingRegexScript[] | undefined {
    const byName = (name: string) => presets.find(p => p.doc?.name === name || p.name === name);
    const storyPreset = new Map<string, string>();
    for (const m of messages) {
        const name = m.metadata?.datePresetName;
        const id = meetingStoryIdOf(m);
        if (id && typeof name === 'string' && name) storyPreset.set(id, name);
    }
    const fallback = fallbackPresetId ? presets.find(p => p.id === fallbackPresetId) : undefined;
    return (m) => {
        const own = typeof m.metadata?.datePresetName === 'string' ? m.metadata.datePresetName : '';
        const sid = meetingStoryIdOf(m);
        const name = own || (sid ? storyPreset.get(sid) : undefined);
        const record = (name ? byName(name) : undefined) || fallback;
        return record?.doc?.regexScripts;
    };
}

/**
 * 讀資料庫組好再交給 viewMeetingHistory。沒有見面訊息就原樣回去（同一個陣列）。
 * regex: false＝只收起來不清（見面裡用）。
 */
export async function prepareMeetingHistory(
    messages: Message[],
    char: CharacterProfile,
    userName: string | undefined,
    opts: { regex?: boolean; skipStoryId?: string; depthOffset?: number } = {},
): Promise<Message[]> {
    if (!messages.some(isMeetingRow)) return messages;
    try {
        const { DB } = await import('./db');
        const ids = [...new Set(messages.map(storyIdOf).filter((id): id is string => !!id))];
        const stories = new Map<string, MeetingViewStory>();
        await Promise.all(ids.map(async id => {
            const story = await DB.getDateStory(id).catch(() => undefined);
            if (story) stories.set(id, story);
        }));
        let scriptsFor: MeetingViewInput['scriptsFor'];
        let env: MacroEnv | undefined;
        if (opts.regex !== false) {
            const [presets, profile, { resolveDatePresetId }, { affinityMacroValues }] = await Promise.all([
                DB.getMeetingPresets().catch(() => [] as MeetingPresetRecord[]),
                DB.getUserProfile().catch(() => null),
                import('./presetBinding'),
                import('./affinity/presetMacros'),
            ]);
            if (presets.length) {
                const fallbackId = resolveDatePresetId(char, (profile || {}) as UserProfile, id => presets.some(p => p.id === id));
                scriptsFor = meetingScriptsResolver(messages, presets, fallbackId);
                env = { charName: char.name, userName: userName || profile?.name || '', vars: {}, globalVars: {}, affinity: affinityMacroValues(char) };
            }
        }
        return viewMeetingHistory(messages, { stories, scriptsFor, env, skipStoryId: opts.skipStoryId, depthOffset: opts.depthOffset });
    } catch (e) {
        console.warn('[meetingHistoryView] 見面訊息沒整理，照原樣送', e);
        return messages;
    }
}
