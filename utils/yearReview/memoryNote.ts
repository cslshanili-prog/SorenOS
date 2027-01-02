/**
 * 2026-12-31～2027-01-02 的版本會把報告寫成一條角色的記憶，內容打破第四面牆（App 外面的數字、別的世界的角色），
 * 2027-01-02 起不再寫。已經寫進去的還在用戶的宮殿／每日記憶裡，這裡留著認法：
 * id 一律是 `year_review_memory_<年份>_<角色 id>`，報告數「這一年記下了幾件」時不把它算進去。
 */

export const YEAR_REVIEW_MEMORY_PREFIX = 'year_review_memory_';

export const isYearReviewMemory = (node: { id: string }): boolean => node.id.startsWith(YEAR_REVIEW_MEMORY_PREFIX);
