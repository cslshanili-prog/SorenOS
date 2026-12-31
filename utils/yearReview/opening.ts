/**
 * 年度報告什麼時候出現（plans/year-review.md「跟上游不一樣的」第 8 條）。
 * Soren 做好就開，不像上游等到 12-28；開場頁到 2027-01-31 只出一次，關掉或進去看過就不再出。
 * 只看本機時間，不聯網判斷。看過的標記是這台裝置的狀態（localStorage），不進備份。
 */

/** 回顧的自然年，照手機時區切。 */
export const YEAR_REVIEW_YEAR = 2026;

/** 開場頁「出過／進去過」的標記。 */
export const YEAR_REVIEW_INTRO_SEEN_KEY = 'year_review_intro_2026_v1';

/** 報告裡那份指引「看過」的標記。 */
export const YEAR_REVIEW_GUIDE_SEEN_KEY = 'year_review_guide_2026_v1';

const toMs = (now: Date | number) => (typeof now === 'number' ? now : now.getTime());

/** 卡片一直都在：做好就開，過了開場期也能回看、再生成。 */
export function isYearReviewOpen(_now: Date | number = Date.now()): boolean {
    return true;
}

/** 開場頁只在 2027-01-31（含）以前出。 */
export function isYearReviewIntroPeriod(now: Date | number = Date.now()): boolean {
    return isYearReviewOpen(now) && toMs(now) < new Date(YEAR_REVIEW_YEAR + 1, 1, 1).getTime();
}

function flagSet(key: string): boolean {
    try {
        return localStorage.getItem(key) === '1';
    } catch {
        // 讀不了本機存儲就當看過，免得每次開機都擋一下
        return true;
    }
}

function setFlag(key: string): void {
    try {
        localStorage.setItem(key, '1');
    } catch { /* 寫不進去只會多出一次 */ }
}

/** 開場期內、這台裝置還沒出過開場頁時為 true。 */
export function shouldShowYearReviewIntro(now: Date | number = Date.now()): boolean {
    return isYearReviewIntroPeriod(now) && !flagSet(YEAR_REVIEW_INTRO_SEEN_KEY);
}

/** 開場頁關掉、或進去看過報告時叫，之後不再出。 */
export function markYearReviewIntroSeen(): void {
    setFlag(YEAR_REVIEW_INTRO_SEEN_KEY);
}

/** 第一次翻開報告時為 true。 */
export function shouldShowYearReviewGuide(): boolean {
    return !flagSet(YEAR_REVIEW_GUIDE_SEEN_KEY);
}

export function markYearReviewGuideSeen(): void {
    setFlag(YEAR_REVIEW_GUIDE_SEEN_KEY);
}

/** 清掉開場頁和指引的看過標記，下次再出一次（開發調試用）。 */
export function resetYearReviewIntroSeen(): void {
    try {
        localStorage.removeItem(YEAR_REVIEW_INTRO_SEEN_KEY);
        localStorage.removeItem(YEAR_REVIEW_GUIDE_SEEN_KEY);
    } catch { /* 清不掉就還是不出 */ }
}
