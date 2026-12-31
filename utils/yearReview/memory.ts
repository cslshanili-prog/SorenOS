/**
 * 點評寫好後，給點評的角色記一條「我們一起看了這一年的報告」（plans/year-review.md「跟上游不一樣的」第 6 條）。
 * 照上游：報告裡的主要數字＋TA 自己寫的話，第一人稱；同一年同一個角色只留最新一條（固定 id，再生成就換掉）。
 * 照 Soren 的路存：
 * - 開了記憶宮殿：先排進待存記憶（先寫後存），再照一般的路存進宮殿，日期照這條線的故事時鐘；
 *   存不成、或還沒設好 Embedding，就留在待存記憶等背景補，不會丟。
 * - 沒開宮殿：寫進那一天的每日記憶（日子照這條線的故事時鐘）。
 * 不寫分數；聊天原文、口頭禪這類具體內容不寫進來（報告裡的原話只在報告裡）。
 */
import type { CharacterProfile, MemoryFragment } from '../../types';
import { getLocalDateKey } from '../localDate';
import type { MemoryWriteClock } from '../storyTimeMap';
import type { MemoryNode } from '../memoryPalace/types';
import type { YearReviewAi, YearReviewCommentKey } from './ai';
import { YEAR_REVIEW_MEMORY_PREFIX, isYearReviewMemory } from './memoryNote';
import type { YearReviewNumbers } from './numbers';
import { withLatinGap } from './copy';

export { isYearReviewMemory };

/** 固定編號：再生成一份直接換掉上一條 */
export const yearReviewMemoryId = (charId: string, year: number) => `${YEAR_REVIEW_MEMORY_PREFIX}${year}_${charId}`;

export const YEAR_REVIEW_MEMORY_LIMIT = 900;

const fmt = (n: number) => n.toLocaleString('en-US');
const clip = (text: string, limit: number) => {
    const chars = Array.from(text.replace(/\s+/g, ' ').trim());
    return chars.length > limit ? `${chars.slice(0, limit).join('')}…` : chars.join('');
};

/** 點評的鍵在記憶裡怎麼稱呼 */
const COMMENT_LABELS: [YearReviewCommentKey, string][] = [
    ['total', '說了多少'], ['topChar', '最常聊的人'], ['time', '時間習慣'], ['habits', '小習慣'], ['meet', '見面與電話'],
    ['meetings', '我們見面'], ['memos', '記事牆'], ['affinity', '我對你的感覺'], ['bond', '我們的羈絆'], ['taYear', '我的這一年'],
    ['life', '生活紀錄'],
];

/**
 * 記憶的內文：角色自己的口吻，只寫數字和 TA 寫過的話。
 * 報告的日子是現實裡用 Soren 的日子，跟故事裡的日子不一定是同一套，所以這裡只寫多少、多久，不寫具體哪一天。
 */
export function yearReviewMemoryText(input: { numbers: YearReviewNumbers; ai: YearReviewAi; userName: string }): string {
    const { numbers: n, ai } = input;
    const user = withLatinGap(input.userName?.trim() || '對方');
    const w = n.withChar;
    const night = n.hours.latestNight;
    const affinity = n.affinity;
    const facts = [
        w?.messages ? `這一年我和${user}說了 ${fmt(w.messages)} 則，聊了 ${fmt(w.chatDays)} 天` : '',
        w?.streak && w.streak.days > 1 ? `最長連著聊了 ${fmt(w.streak.days)} 天` : '',
        n.chat?.apart ? `最久一次隔了 ${fmt(n.chat.apart.days)} 天沒來` : '',
        n.palace?.memories ? `我記下了 ${fmt(n.palace.memories)} 件事` : '',
        `${user}這一年在 Soren 一共說了 ${fmt(n.total.messages)} 則、${fmt(n.total.chatDays)} 天`,
        night ? `最晚的一次聊到凌晨，${w && night.kind === 'character' && night.id === w.id ? '是跟我' : `是跟${night.name}`}` : '',
        n.hours.busiestDay ? `話最多的一天說了 ${fmt(n.hours.busiestDay.messages)} 則` : '',
        n.meetings?.meetings ? `我們見了 ${fmt(n.meetings.meetings)} 次面` : (n.meet.encounters ? `${user}一共見了 ${fmt(n.meet.encounters)} 次面` : ''),
        n.meet.calls ? `通了 ${fmt(n.meet.calls)} 次電話` : '',
        n.memos?.noted ? `記事牆上記下 ${fmt(n.memos.noted)} 件小事` : '',
        affinity && affinity.stageTo > affinity.stageFrom ? `我對${user}的感覺從「${affinity.stageFromName}」走到了「${affinity.stageToName}」` : '',
        n.taYear?.messages ? `我私下跟別的角色聊了 ${fmt(n.taYear.messages)} 則` : '',
    ].filter(Boolean).join('；');
    const said = [['開場', ai.opening] as const, ...COMMENT_LABELS.map(([key, label]) => [label, ai.comments[key]] as const)]
        .filter(([, text]) => text?.trim())
        .map(([label, text]) => `${label}：「${clip(text!, 50)}」`)
        .join('；');
    return clip([
        `${user}打開了 Soren 的 ${n.year} 年度報告，請我寫點評。`,
        `報告裡的數字：${facts}。`,
        said ? `我寫的點評：${said}。` : '',
        ai.title ? `我給${user}的年度稱號是「${ai.title}」。` : '',
        ai.keywords.length ? `我選的關鍵詞是${ai.keywords.map(k => `「${k.word}」`).join('')}。` : '',
        `我在最後的寄語裡寫：「${clip(ai.letter, 220)}」`,
    ].filter(Boolean).join(''), YEAR_REVIEW_MEMORY_LIMIT);
}

/** 宮殿那條的樣子（還沒存＝embedded false） */
export function yearReviewMemoryNode(input: { charId: string; year: number; text: string; now: number }): MemoryNode {
    return {
        id: yearReviewMemoryId(input.charId, input.year), charId: input.charId, content: input.text,
        room: 'bedroom', tags: ['年度報告', String(input.year)], importance: 7, mood: 'nostalgic',
        origin: 'system', source: { kind: 'other', label: `${input.year} 年度報告` },
        embedded: false, createdAt: input.now, lastAccessedAt: input.now, accessCount: 0, pinnedUntil: null, eventBoxId: null,
    };
}

export type YearReviewMemoryResult =
    /** 存進宮殿或每日記憶了 */
    | { status: 'saved'; where: 'palace' | 'daily' }
    /** 宮殿那條沒存成（或還沒設好 Embedding），留在待存記憶等背景補 */
    | { status: 'queued'; reason: string };

type MemoryChar = Pick<CharacterProfile, 'id' | 'name' | 'memoryPalaceEnabled'> & Partial<CharacterProfile>;

/**
 * 記一條。宮殿那條先排進待存記憶再存：存好拿掉、沒存成留著讓背景補（記憶最重要，不會因為這次沒連上就丟）。
 * clock：這條線的寫入時鐘（lineMemoryWriteClock）；沒給照現實。
 * 只有寫每日記憶那條路會用到 updateCharacter。
 */
export async function saveYearReviewMemory(input: {
    char: MemoryChar;
    numbers: YearReviewNumbers;
    ai: YearReviewAi;
    userName: string;
    apiConfig: { baseUrl: string; apiKey: string; model: string };
    updateCharacter: (id: string, update: (char: CharacterProfile) => Partial<CharacterProfile>) => void;
    clock?: MemoryWriteClock;
    now?: number;
}): Promise<YearReviewMemoryResult> {
    const { char, numbers, clock, now = Date.now() } = input;
    const id = yearReviewMemoryId(char.id, numbers.year);
    const text = yearReviewMemoryText(input);
    if (!char.memoryPalaceEnabled) {
        const storyNow = clock ? clock.atFor()(now) : now;
        const memory: MemoryFragment = { id, date: getLocalDateKey(new Date(storyNow)), summary: text, mood: 'nostalgic' };
        input.updateCharacter(char.id, current => ({ memories: [...(current.memories ?? []).filter(old => old.id !== id), memory] }));
        return { status: 'saved', where: 'daily' };
    }

    const [{ MemoryNodeDB }, { deleteMemoryNodeFully }, pipeline, pending, { resolveDatePalaceConfig }] = await Promise.all([
        import('../memoryPalace/db'), import('../memoryPalace/nodeDeletion'), import('../memoryPalace/pipeline'),
        import('../memoryPalace/pendingWrites'), import('../dateSummaryPalace'),
    ]);
    // 上一份報告那條可能已經連了線、進了事件盒：走完整的刪除一起斷開再寫新的
    const old = await MemoryNodeDB.getById(id).catch(() => undefined);
    if (old) await deleteMemoryNodeFully(old, { archiveChoice: 'delete', remoteVectorConfig: pipeline.getRemoteVectorConfig() });

    const node = yearReviewMemoryNode({ charId: char.id, year: numbers.year, text, now });
    const queue = (error?: unknown) => pending.queuePendingNodes({
        charId: char.id, charName: char.name, origin: 'year-review', label: `${numbers.year} 年度報告`,
        nodes: [node], key: `year-review:${numbers.year}:${char.id}`, ...(clock ? { clock } : {}),
        ...(input.userName ? { userName: input.userName } : {}), ...(error !== undefined ? { error } : {}),
    }, now);
    const config = resolveDatePalaceConfig(char as CharacterProfile, readPalaceConfig(), input.apiConfig);
    if (!config) {
        await queue('記憶宮殿還沒設好 Embedding');
        return { status: 'queued', reason: '記憶宮殿還沒設好 Embedding' };
    }
    const pendingId = await queue().catch(() => null);
    try {
        const outcomes = await pipeline.storeMemoriesForOwners(
            [{ charId: char.id, charName: char.name, memories: [node], embeddingConfig: config.embedding }],
            config.llm,
            { ...(input.userName ? { userName: input.userName } : {}), ...(clock ? { clock } : {}) },
        );
        const outcome = outcomes[char.id];
        if (outcome && !outcome.error) {
            await pending.releasePending(pendingId);
            return { status: 'saved', where: 'palace' };
        }
        const reason = outcome?.error || '沒存成';
        await pending.failPending(pendingId, reason);
        return { status: 'queued', reason };
    } catch (error) {
        await pending.failPending(pendingId, error);
        return { status: 'queued', reason: error instanceof Error ? error.message : String(error) };
    }
}

function readPalaceConfig(): { embedding?: any; lightLLM?: any } {
    try {
        const cfg = JSON.parse(localStorage.getItem('os_memory_palace_config') || '{}');
        return { embedding: cfg?.embedding, lightLLM: cfg?.lightLLM };
    } catch { return {}; }
}
