/**
 * 年度成就的檔位（照上游的五級門檻）。每一類只取夠得著的最高一檔，第幾檔就是第幾級。
 * Soren 沒有自己的全體分布，獎章上不寫「超過了多少人」（plans/year-review.md「跟上游不一樣的」第 1 條）。
 */

import type { UsageSummary } from '../usageStats';

export type YearReviewAchievementKey = 'messages' | 'chars' | 'chatDays' | 'memories' | 'date' | 'calls' | 'group' | 'diaries';

export interface YearReviewAchievement {
    key: YearReviewAchievementKey;
    /** 這一年的數 */
    count: number;
    /** 夠著的那一檔 */
    tier: number;
    /** 從 1 起 */
    level: number;
}

/** 每類都是 5 檔，由低到高；排列順序也是同級時的先後。 */
export const YEAR_REVIEW_ACHIEVEMENTS: Record<YearReviewAchievementKey, { name: string; unit: string; tiers: readonly number[] }> = {
    messages: { name: '聊天', unit: '則', tiers: [1000, 5000, 10000, 50000, 100000] },
    chars: { name: '聊天字數', unit: '字', tiers: [50000, 200000, 500000, 1000000, 5000000] },
    chatDays: { name: '聊天天數', unit: '天', tiers: [7, 30, 100, 200, 300] },
    memories: { name: '記憶', unit: '件', tiers: [100, 500, 1000, 2000, 5000] },
    date: { name: '見面說的話', unit: '則', tiers: [100, 500, 1000, 5000, 10000] },
    calls: { name: '電話', unit: '通', tiers: [1, 5, 10, 20, 30] },
    group: { name: '群聊', unit: '則', tiers: [100, 500, 1000, 5000, 10000] },
    diaries: { name: '日記', unit: '篇', tiers: [1, 5, 10, 20, 50] },
};
export const YEAR_REVIEW_ACHIEVEMENT_LEVELS = 5;

/** 拿到的成就，等級高的排前面，同級照上面的順序。 */
export function buildYearReviewAchievements(
    year: Pick<UsageSummary, 'messages' | 'userChars' | 'assistantChars' | 'chatDays' | 'categories' | 'calls'>,
    features: { memories: number | null; diaries: number | null },
): YearReviewAchievement[] {
    const counts: Record<YearReviewAchievementKey, number> = {
        messages: year.messages,
        chars: year.userChars + year.assistantChars,
        chatDays: year.chatDays,
        memories: features.memories ?? 0,
        date: year.categories.date,
        calls: year.calls,
        group: year.categories.group,
        diaries: features.diaries ?? 0,
    };
    const keys = Object.keys(YEAR_REVIEW_ACHIEVEMENTS) as YearReviewAchievementKey[];
    return keys.flatMap(key => {
        const { tiers } = YEAR_REVIEW_ACHIEVEMENTS[key];
        const level = tiers.filter(tier => counts[key] >= tier).length;
        return level ? [{ key, count: counts[key], tier: tiers[level - 1], level }] : [];
    }).sort((a, b) => b.level - a.level || keys.indexOf(a.key) - keys.indexOf(b.key));
}
