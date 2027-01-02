/**
 * 查手機「Memo（小紙條）」：角色隨手留給自己的心情小紙條。純邏輯，有測試。
 *
 * 原本是查手機自己的一份朋友圈，貼文池上線後改名 Memo（plans/moments-pool-design.md「第三個池子」）。
 * 存法沒變：`phoneState.records` 裡 `type: 'social'` 的記錄（以前生成的照樣讀得到），
 * title＝什麼時候、在哪留的，value＝當時的心情（以前的沒有），detail＝紙條上的字。
 */
import type { PhoneEvidence } from '../types';

/** 詳情頁、首頁動態、同步到私聊的卡片都叫這個（進角色上下文是「你手機的小紙條」） */
export const PHONE_MEMO_LABEL = '小紙條';
/** 模型漏寫「什麼時候留的」時用 */
export const PHONE_MEMO_TITLE_FALLBACK = '隨手記的';

const newestFirst = (a: PhoneEvidence, b: PhoneEvidence) => b.timestamp - a.timestamp;

/** 查手機裡的小紙條，新的在前 */
export function phoneMemosOf(records: PhoneEvidence[]): PhoneEvidence[] {
    return records.filter(r => r.type === 'social').sort(newestFirst);
}

/** 生成小紙條的任務說明（前面已經有人設、最近聊天和視角鎖定，見 CheckPhone 的 handleGenerate） */
export function buildPhoneMemoInstruction(userName: string, past: PhoneEvidence[]): string {
    const recent = [...past].sort(newestFirst).slice(0, 12)
        .map(r => `- ${r.title}：${r.detail.replace(/\s+/g, ' ').slice(0, 60)}`);
    const avoid = recent.length
        ? `\n\n### 已經留過的紙條\n${recent.join('\n')}\n這次寫別的事。同一件事後來心情變了可以再寫一張，但要看得出變了什麼。`
        : '';
    return `翻開你手機裡的「小紙條」：你平常隨手記心情的地方。寫給自己看，不發給任何人，也不會有人回。
請寫出你最近這幾天留下的 3～4 張小紙條。

要求：
1. **寫當下的心情和念頭**：沒說出口的話、忽然想起的事、一個人待著時的感覺、對某件小事的在意、給自己的提醒。從你最近的生活、最近的聊天和你記得的事裡長出來，寫具體的那一件，不要寫放在誰身上都成立的感想。
2. **自言自語的口吻，照你的個性寫**：話少的人可能只有半句，心事多的人會寫一整段。幾張的長短和心情要不一樣，也不必每張都跟「${userName}」有關。
3. **這不是朋友圈，也不是日記**：沒有寫給別人看的開場，不加 hashtag、不 @ 人、不提按讚留言，也不用把一整天交代清楚。
4. "title" 寫什麼時候、在哪留的（如「昨晚一點多，還沒睡」「等車的時候」），要跟上面的當前時間對得上；"value" 寫當時的心情，兩到六個字；"detail" 是紙條上的字，可以換行。由舊到新排，最近留的放最後。
格式JSON數組: [{ "title": "什麼時候、在哪留的", "value": "當時的心情", "detail": "紙條上的字" }, ...]${avoid}`;
}

/** 紙的顏色：深色手機上壓低一點，不刺眼 */
const PAPERS = [
    { paper: '#efe5cf', ink: '#4a3f2c' },
    { paper: '#e3daf0', ink: '#3f3554' },
    { paper: '#d7e4ea', ink: '#2c4350' },
    { paper: '#dde7d3', ink: '#37452b' },
    { paper: '#f0dad9', ink: '#573738' },
] as const;

export interface PhoneMemoLook { paper: string; ink: string; tilt: number }

/** 這張紙長什麼樣：照編號固定，重開、刪掉別張都不會變 */
export function phoneMemoLook(id: string): PhoneMemoLook {
    let hash = 0;
    for (let i = 0; i < id.length; i++) hash = (hash * 31 + id.charCodeAt(i)) >>> 0;
    const { paper, ink } = PAPERS[hash % PAPERS.length];
    // 歪一點點：-1.5～1.5 度
    return { paper, ink, tilt: ((Math.floor(hash / PAPERS.length) % 7) - 3) * 0.5 };
}

/** 兩欄貼法：照順序往比較短的那欄貼（字數估高度），新的在最上面 */
export function splitPhoneMemos(memos: PhoneEvidence[]): [PhoneEvidence[], PhoneEvidence[]] {
    const columns: [PhoneEvidence[], PhoneEvidence[]] = [[], []];
    const heights = [0, 0];
    for (const memo of memos) {
        const col = heights[1] < heights[0] ? 1 : 0;
        columns[col].push(memo);
        // 一行大約 10 個字；標題、心情、留白大約抵 4 行；太長的會收起來，最多算 12 行
        const lines = memo.detail.split('\n').reduce((n, line) => n + Math.max(1, Math.ceil(line.length / 10)), 0);
        heights[col] += 4 + Math.min(12, lines);
    }
    return columns;
}
