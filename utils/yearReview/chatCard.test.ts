import { describe, expect, it } from 'vitest';
import type { Message } from '../../types';
import { ChatPrompts } from '../chatPrompts';
import { DB } from '../db';
import { normalizeMessageContent } from '../messageFormat';
import { buildYearReviewCard, formatYearReviewCardForContext, parseYearReviewCard, sendYearReviewCard, yearReviewCardDetail } from './chatCard';
import type { YearReviewPageText } from './copy';

const page = (over: Partial<YearReviewPageText>): YearReviewPageText => ({
    id: 'total', name: '這一年', title: '', blocks: [], itemsTitle: null, items: [], speech: [], reply: null,
    secret: false, data: [], plainText: '', ...over,
} as YearReviewPageText);

const total = page({ data: ['這一年我們說了 9584 句話', '有 314 天在聊天'], speech: [{ speaker: '小周', text: '每一句我都回了。' }], reply: '你也是嘴硬' });
const affinity = page({ id: 'affinity', name: '我們之間', data: ['從「首次相處」走到「穩定偏好」'], speech: [{ speaker: '小周', text: '我慢慢信你了。' }] });

describe('年度報告卡片', () => {
    it('一頁：寫頁名、點評是誰寫的、評論是你寫的', () => {
        const card = buildYearReviewCard({ year: 2026, userName: '小明', charName: '小周', pages: [total] });
        expect(card.type).toBe('year_review_card');
        expect(yearReviewCardDetail(card)).toBe('這一年 · 1 則評論');
        expect(card.summary).toContain('小明傳來了 Soren 的 2026 年度報告其中一頁。');
        expect(card.summary).toContain('「點評」是 小周 陪小明看報告時寫的。');
        expect(card.summary).toContain('「評論」是小明看到那一頁時寫的。');
        expect(card.summary).toContain('【這一年】\n這一年我們說了 9584 句話\n有 314 天在聊天\n小周 的點評：每一句我都回了。\n小明 的評論：你也是嘴硬');
    });

    it('整份：寫頁數；沒點評、沒評論就不提', () => {
        const card = buildYearReviewCard({ year: 2026, userName: '小明', charName: null, pages: [page({}), page({ id: 'meet', name: '見面' })] });
        expect(yearReviewCardDetail(card)).toBe('2 頁');
        expect(card.summary.startsWith('小明傳來了 Soren 的 2026 年度報告，共 2 頁。\n\n')).toBe(true);
        expect(card.summary).not.toContain('點評');
        expect(card.summary).not.toContain('評論');
    });

    it('讀卡片：別的卡片類型不認', () => {
        const card = buildYearReviewCard({ year: 2026, userName: '小明', charName: '小周', pages: [total] });
        expect(parseYearReviewCard(card)).toBe(card);
        expect(parseYearReviewCard({ type: 'diary_card' })).toBeNull();
        expect(parseYearReviewCard({ type: 'year_review_card', pages: [], summary: '' })).toBeNull();
        expect(parseYearReviewCard(null)).toBeNull();
    });

    it('給角色看：點評是 TA 寫的才點明', () => {
        const card = buildYearReviewCard({ year: 2026, userName: '小明', charName: '小周', pages: [total, affinity] });
        expect(formatYearReviewCardForContext(card, { charName: '小周', asChar: true })).toBe(`[年度報告] ${card.summary}\n（這份報告上的點評是你寫的。）`);
        expect(formatYearReviewCardForContext(card, { charName: '阿遠', asChar: true })).toBe(`[年度報告] ${card.summary}`);
        expect(formatYearReviewCardForContext(card, { charName: '小周', asChar: false })).toBe('[年度報告] 小明傳來了一份 2026 年度報告');
    });

    it('發給 TA：寫成你傳的一則卡片，私聊歷史讀得到全文，記憶整理只有一句（報告裡別的角色的事不進記憶）', async () => {
        const card = buildYearReviewCard({ year: 2026, userName: '小明', charName: '小周', pages: [total, affinity] });
        const now = Date.now() - 60_000;
        const id = await sendYearReviewCard('c-year-card', card, now);
        const rows = await DB.getMessagesByCharId('c-year-card', true);
        const row = rows.find(m => m.id === id) as Message;
        expect(row).toMatchObject({ role: 'user', type: 'score_card', content: '2026 年度報告 · 2 頁 · 1 則評論', timestamp: now });
        expect(parseYearReviewCard(row.metadata?.scoreCard)).toEqual(card);

        const { apiMessages } = ChatPrompts.buildMessageHistory([row], 10, { id: 'c-year-card', name: '小周' } as any, { name: '小明' } as any, []);
        const sent = JSON.stringify(apiMessages);
        expect(sent).toContain('[年度報告] 小明傳來了 Soren 的 2026 年度報告');
        expect(sent).toContain('我慢慢信你了。');
        expect(sent).toContain('這份報告上的點評是你寫的');

        const archived = normalizeMessageContent(row, '小周', '小明');
        expect(archived).toBe('[年度報告] 小明傳來了一份 2026 年度報告');
    });
});
