/**
 * 年度報告寫進角色記憶的那一條（第 4 批「角色記得」）。這裡先放認法：
 * 那條記憶的 id 一律用這個開頭，報告自己數「這一年記下了幾件」時不把它算進去。
 */

export const YEAR_REVIEW_MEMORY_PREFIX = 'year_review_memory_';

export const isYearReviewMemory = (node: { id: string }): boolean => node.id.startsWith(YEAR_REVIEW_MEMORY_PREFIX);
