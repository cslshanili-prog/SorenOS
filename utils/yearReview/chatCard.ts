/**
 * 發到私聊裡的年度報告卡片：整份或一頁都是同一種。聊天裡只佔一小塊，點開看全文；角色讀到的是完整文字。
 * 存成 score_card（metadata.scoreCard.type = 'year_review_card'），照上游。給角色看的文字在 summary，
 * 私聊歷史（chatPrompts）讀全文，雲端吃的是本機組好的同一份歷史；記憶整理（messageFormat）只讀一句「傳來了年度報告」。
 * 發出去不觸發回覆、不跳去聊天（plans/year-review.md 第 4 批）。
 */
import type { Message } from '../../types';
import { DB } from '../db';
import type { YearReviewPageText } from './copy';

export interface YearReviewChatCardPage {
    name: string;
    data: string[];
    speech: { speaker: string; text: string }[];
    reply: string | null;
}

export interface YearReviewChatCard {
    type: 'year_review_card';
    year: number;
    userName: string;
    /** 寫點評的角色；沒點評是 null */
    charName: string | null;
    pages: YearReviewChatCardPage[];
    summary: string;
}

/** 「26 頁 · 5 則評論」，只有一頁時寫頁名 */
export function yearReviewCardDetail(card: Pick<YearReviewChatCard, 'pages'>): string {
    const replies = card.pages.filter(page => page.reply).length;
    return [card.pages.length === 1 ? card.pages[0].name : `${card.pages.length} 頁`, replies ? `${replies} 則評論` : ''].filter(Boolean).join(' · ');
}

export function buildYearReviewCard(input: { year: number; userName: string; charName: string | null; pages: YearReviewPageText[] }): YearReviewChatCard {
    const user = input.userName || '我';
    const pages = input.pages.map(({ name, data, speech, reply }) => ({ name, data, speech, reply }));
    const has = { speech: pages.some(page => page.speech.length), reply: pages.some(page => page.reply) };
    const intro = [
        `${user}傳來了 Soren 的 ${input.year} 年度報告${pages.length === 1 ? '其中一頁' : `，共 ${pages.length} 頁`}。`,
        has.speech && input.charName ? `「點評」是 ${input.charName} 陪${user}看報告時寫的。` : '',
        has.reply ? `「評論」是${user}看到那一頁時寫的。` : '',
    ].join('');
    const body = pages.map(page => [
        `【${page.name}】`, ...page.data,
        ...page.speech.map(s => `${s.speaker} 的點評：${s.text}`),
        ...(page.reply ? [`${user} 的評論：${page.reply}`] : []),
    ].join('\n'));
    return { type: 'year_review_card', year: input.year, userName: input.userName, charName: input.charName, pages, summary: [intro, ...body].join('\n\n') };
}

export function parseYearReviewCard(raw: unknown): YearReviewChatCard | null {
    const card = raw as Partial<YearReviewChatCard> | null;
    return card?.type === 'year_review_card' && Array.isArray(card.pages) && card.pages.length > 0 && typeof card.summary === 'string' ? card as YearReviewChatCard : null;
}

/**
 * 給模型看的那一段。viewer 是讀的人：私聊歷史裡是收到卡片的角色（寫點評的就是 TA 時點明那是 TA 寫的）；
 * 記憶整理只寫一句有這回事——全文有別的世界、別的角色的數字，整理進記憶就拿不掉了（2027-01-02）。
 */
export function formatYearReviewCardForContext(card: YearReviewChatCard, viewer: { charName?: string; asChar: boolean }): string {
    if (!viewer.asChar) return `[年度報告] ${card.userName || '對方'}傳來了一份 ${card.year} 年度報告`;
    const own = !!card.charName && card.charName === viewer.charName;
    return [`[年度報告] ${card.summary}`, own ? '（這份報告上的點評是你寫的。）' : ''].filter(Boolean).join('\n');
}

/** 照你傳的一則訊息寫進和這個角色的私聊，不觸發回覆。回新訊息的編號。 */
export function sendYearReviewCard(charId: string, card: YearReviewChatCard, now = Date.now()): Promise<number> {
    return DB.saveMessage({
        charId, role: 'user', type: 'score_card', content: `${card.year} 年度報告 · ${yearReviewCardDetail(card)}`, timestamp: now,
        metadata: { scoreCard: card },
    } as Omit<Message, 'id'>);
}
