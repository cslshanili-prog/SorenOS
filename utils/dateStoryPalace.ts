/**
 * 見面完結時把這一場照場景整理進記憶宮殿（plans/memory-palace-detail.md 3.3）。
 *
 * 不等水位線：完結（或離開一場沒完結的見面超過一天）就把這一場的原文用區間總結那套整理
 * （processMessageRange 的 filter：只整理這場的訊息、中間夾著的私聊不算整理過），記進已整理範圍，
 * 之後水位線走到這段會跳過。來源是場景自帶的 { kind: 'date', label: 故事名 }。
 * 整理到哪一則記在故事上（palaceExtractedThroughId），之後這場又多了訊息就接著整理新的。
 *
 * 好幾個人的見面（plans/meeting-merge.md 第 3 節）改走 utils/meetingPalace.ts：一次請求替每個在場的人各寫一份。
 */

import type { CharacterProfile, DateStory, Message } from '../types';
import type { DatePalaceConfig } from './dateSummaryPalace';
import { DB } from './db';
import { messageBelongsToStory, patchDateStory } from './dateStory';
import { isMessageSemanticallyRelevant } from './messageFormat';
import { witnessedBy } from './meetingCastMeta';
import { isFictionMeeting, isGroupMeeting } from './meetingCast';
import { extractMeetingToPalace, meetingPalaceCandidates, meetingStoryMessages } from './meetingPalace';

/** 沒完結的見面放著多久就整理 */
export const DATE_STALE_MS = 24 * 60 * 60 * 1000;
/** 背景檢查只看最近這麼久有動靜的故事（更早的交給水位線） */
export const DATE_PALACE_LOOKBACK_MS = 14 * 24 * 60 * 60 * 1000;
/** 整理失敗後隔多久再自動試（按次收費，不每 5 分鐘重打） */
export const DATE_PALACE_RETRY_MS = 60 * 60 * 1000;

/** 這場故事裡要整理的訊息（照 id 排）；多人見面裡主角沒在場的那幾段主角沒看到，不算 */
export const datePalaceMessages = (messages: Message[], story: DateStory): Message[] =>
    messages.filter(m => messageBelongsToStory(m, story) && isMessageSemanticallyRelevant(m) && witnessedBy(m, story.charId)).sort((a, b) => a.id - b.id);

/**
 * 這場現在該不該整理（純判斷）：完結了，或最後一則已經放了超過一天；而且有還沒整理的訊息
 */
export function dateStoryPalaceDue(story: DateStory, storyMsgs: Message[], now: number): boolean {
    const last = storyMsgs[storyMsgs.length - 1];
    if (!last) return false;
    if (last.id <= (story.palaceExtractedThroughId ?? 0)) return false;
    if (story.palaceTriedAt && now - story.palaceTriedAt < DATE_PALACE_RETRY_MS) return false;
    if (story.status === 'completed') return true;
    return now - (last.timestamp || 0) >= DATE_STALE_MS;
}

export type DateStoryPalaceOutcome = 'stored' | 'nothing' | 'busy' | 'error' | 'skipped';

const running = new Set<string>();

/**
 * 把這場還沒整理的原文整理進角色的記憶宮殿。沒開宮殿（config 是 null）回 skipped。永遠不丟例外。
 */
export async function extractDateStoryToPalace(input: {
    char: Pick<CharacterProfile, 'id' | 'name'>;
    story: DateStory;
    /** 這條線的見面訊息（沒給就自己讀） */
    messages?: Message[];
    config: DatePalaceConfig | null;
    userName: string;
    /** 好幾個人的見面：所有角色＋每個人的宮殿設定（沒給就只替主角寫） */
    characters?: CharacterProfile[];
    configFor?: (char: CharacterProfile) => DatePalaceConfig | null;
    /** 好幾個人的見面：只替晚開宮殿的人補寫（新的那段留給完結時；utils/meetingPalace.ts） */
    catchUpOnly?: boolean;
}): Promise<DateStoryPalaceOutcome> {
    // 演的那場不進記憶宮殿（plans/meeting-merge.md 7.3）
    if (isFictionMeeting(input.story)) return 'skipped';
    // 好幾個人、設過在場的你（好幾個你、旁觀）：照好幾個人那條寫（每段都記了 dateOnStage，一對一那條會跳過）
    const multi = isGroupMeeting(input.story) && !!input.characters && !!input.configFor;
    if (!input.config && !multi) return 'skipped';
    if (running.has(input.story.id)) return 'busy';
    running.add(input.story.id);
    try {
        const story = (await DB.getDateStory(input.story.id)) || input.story;
        if (multi && isGroupMeeting(story)) {
            return await extractMeetingToPalace({
                story, host: input.char, characters: input.characters!, configFor: input.configFor!,
                userName: input.userName, messages: input.messages,
                ...(input.catchUpOnly ? { catchUpOnly: true } : {}),
            });
        }
        if (!input.config || input.catchUpOnly) return 'skipped';
        const msgs = input.messages || await DB.getRecentMessagesByCharIdAndSource(
            story.personaKey ? { charId: story.charId, personaKey: story.personaKey } : story.charId, 'date', 4000,
        );
        const fresh = datePalaceMessages(msgs, story).filter(m => m.id > (story.palaceExtractedThroughId ?? 0));
        if (fresh.length === 0) return 'nothing';
        const from = fresh[0].id;
        const to = fresh[fresh.length - 1].id;
        const { processMessageRange } = await import('./memoryPalace/pipeline');
        const result = await processMessageRange(
            input.char.id, input.char.name, input.config.embedding, input.config.llm, from, to, input.userName, undefined,
            { onlyUnprocessed: true, filter: m => messageBelongsToStory(m, story) && witnessedBy(m, story.charId) },
        );
        if (result.error === 'lock') return 'busy';
        const whole = result.batches.every(batch => batch.ok);
        const settled = !result.error || result.error === 'empty' || result.error === 'all_processed' || result.error === 'no_memories';
        if (settled && whole) {
            await patchDateStory(story.id, { palaceExtractedThroughId: to, palaceExtractedAt: Date.now() });
            return result.stored > 0 ? 'stored' : 'nothing';
        }
        await patchDateStory(story.id, { palaceTriedAt: Date.now() }).catch(() => null);
        return 'error';
    } catch (e: any) {
        console.warn(`🏰 [DatePalace] 「${input.story.title || input.story.id}」沒整理進記憶宮殿: ${e?.message || e}`);
        return 'error';
    } finally {
        running.delete(input.story.id);
    }
}

/**
 * 背景檢查（OSContext 每 5 分鐘）：找一場該整理的（完結了、或放了超過一天），整理一場就停。
 * 每個角色先看他的故事，最近有動靜的優先。
 */
export async function runDueDateStoryPalace(args: {
    characters: CharacterProfile[];
    configFor: (char: CharacterProfile) => DatePalaceConfig | null;
    userNameFor: (char: CharacterProfile) => string;
    now?: number;
}): Promise<DateStoryPalaceOutcome | null> {
    const now = args.now ?? Date.now();
    const byId = new Map(args.characters.map(c => [c.id, c]));
    let stories: DateStory[] = [];
    try { stories = await DB.getDateStories(); } catch { return null; }
    const candidates = stories
        .filter(s => byId.has(s.charId) && now - (s.updatedAt || s.createdAt) <= DATE_PALACE_LOOKBACK_MS)
        .sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0));
    for (const story of candidates) {
        const char = byId.get(story.charId)!;
        const config = args.configFor(char);
        // 好幾個人的見面：在場過的人有一位開了宮殿就整理（替開了的那幾位寫）
        if (isFictionMeeting(story)) continue;
        const multi = isGroupMeeting(story);
        if (!config && !(multi && meetingPalaceCandidates(story, args.characters, args.configFor).length)) continue;
        const msgs = await DB.getRecentMessagesByCharIdAndSource(
            story.personaKey ? { charId: story.charId, personaKey: story.personaKey } : story.charId, 'date', 4000,
        ).catch(() => [] as Message[]);
        if (!dateStoryPalaceDue(story, multi ? meetingStoryMessages(msgs, story) : datePalaceMessages(msgs, story), now)) continue;
        return extractDateStoryToPalace({
            char, story, messages: msgs, config, userName: args.userNameFor(char),
            characters: args.characters, configFor: args.configFor,
        });
    }
    return null;
}
