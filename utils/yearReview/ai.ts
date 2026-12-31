/**
 * 年度報告的點評：角色一次請求寫完的全部內容（第 4 批的請求、解析、重試寫在這裡；這一批先定好形狀，文案層照它疊上去）。
 * 沒有點評、或點評沒寫成時是 null，報告照寫死的文案也能看。
 */

/** 各頁一句的鍵。跟上游一樣的六個，加 Soren 多的五頁。 */
export type YearReviewCommentKey =
    | 'total' | 'topChar' | 'time' | 'habits' | 'meet' | 'life'
    | 'meetings' | 'memos' | 'affinity' | 'bond' | 'taYear';

export const YEAR_REVIEW_COMMENT_KEYS: YearReviewCommentKey[] = [
    'total', 'topChar', 'time', 'habits', 'meet', 'life', 'meetings', 'memos', 'affinity', 'bond', 'taYear',
];

export interface YearReviewAi {
    /** 封面的開場白 */
    opening: string;
    /** 各頁一句；那一頁沒出現、或模型沒寫，就沒有 */
    comments: Partial<Record<YearReviewCommentKey, string>>;
    /** 年度回憶：TA 從這一年的記憶裡挑的幾件，一件一句 */
    memories: { month: number; text: string }[];
    /** 三個關鍵詞，各帶一句為什麼 */
    keywords: { word: string; reason: string }[];
    /** 年度稱號 */
    title: string;
    /** 寄語；缺了這份點評就算沒寫成 */
    letter: string;
}
