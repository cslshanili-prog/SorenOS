import { describe, expect, it, vi } from 'vitest';

import type { CharacterProfile, DateStory, DateStorySummary } from '../types';
import { DB } from './db';
import {
    findSummaryInPalace, markDateSummaryInPalace, palaceResultPatch, palaceSnapshot, sendDateSummaryToPalace, summaryPalaceState,
} from './dateSummaryPalace';

// 2026-12-21 Liora：總結被判成「宮殿裡已經有很像的」也會打勾（✓ 已在記憶宮殿），宮殿裡其實沒有，按鈕也不見了，
// 想重送都沒辦法。現在撞上很像的只記撞了哪條、不打勾；以前打的假勾照內容去宮殿裡找，找不到就讓人再送一次。

const text = '12月5日晚上，他在燈塔下第一次說了喜歡，她紅著臉點頭，兩人沿著海堤走回民宿，一路上誰都沒說話卻一直牽著手。';

describe('送完記在總結上的', () => {
    it('存了：打勾、記那條記憶、清掉撞上的；撞上很像的：不打勾、記撞了哪條', () => {
        expect(palaceResultPatch({ stored: 1, skipped: 0, nodeId: 'mn1' }, 100)).toEqual({ palaceAt: 100, palaceMemoryId: 'mn1', palaceDup: undefined });
        expect(palaceResultPatch({ stored: 0, skipped: 1, dupOf: { memoryId: 'old', why: 'judged' } }, 100)).toEqual({ palaceDup: { memoryId: 'old', why: 'judged', at: 100 } });
        expect(palaceResultPatch({ stored: 0, skipped: 1 }, 100)).toEqual({ palaceDup: { why: 'judged', at: 100 } });
    });
});

describe('以前送的總結在不在宮殿裡', () => {
    const stored = { id: 'mn_date_1', content: `〔見面〈12月3日開始的故事〉的劇情摘要〕${text.replace('12月5日晚上', '那天晚上')}` };
    const other = { id: 'mn_2', content: '〔見面〈12月3日開始的故事〉的劇情摘要〕12月3日，兩人在海邊散步，聊到小時候，她說想再來一次。' };

    it('照內容找（開頭的來源、存的時候改了幾個字都認得）；只是同一場、同兩個人的不算', () => {
        expect(findSummaryInPalace(text, [other, stored])).toBe('mn_date_1');
        expect(findSummaryInPalace(text, [other])).toBeNull();
        expect(findSummaryInPalace('', [stored])).toBeNull();
    });

    it('狀態：在／打了勾卻找不到／撞上很像的／還沒送；宮殿還沒讀到先照打的勾', () => {
        const palace = palaceSnapshot([
            { ...stored, tags: ['見面', '線下故事'] },
            { ...other, tags: [] },
            { id: 'chat1', content: text, tags: ['日常'] },
        ]);
        // 見面來的才拿去照內容比（私聊那條內容一樣也不算）
        expect(palace.dateNodes.map(n => n.id)).toEqual(['mn_date_1', 'mn_2']);
        expect(summaryPalaceState({ text, palaceAt: 1 }, palace)).toBe('in');
        expect(summaryPalaceState({ text: '完全不同的一段：她一個人去了圖書館，借了三本關於星星的書。', palaceAt: 1 }, palace)).toBe('missing');
        expect(summaryPalaceState({ text, palaceAt: 1, palaceMemoryId: 'gone' }, palace)).toBe('missing');
        expect(summaryPalaceState({ text, palaceAt: 1, palaceMemoryId: 'chat1' }, palace)).toBe('in');
        expect(summaryPalaceState({ text, palaceDup: { why: 'judged', at: 1 } }, palace)).toBe('dup');
        expect(summaryPalaceState({ text }, palace)).toBe('none');
        expect(summaryPalaceState({ text: '不在的', palaceAt: 1 }, null)).toBe('in');
    });
});

describe('sendDateSummaryToPalace（走真庫）', () => {
    const emb = { baseUrl: 'https://e.test/v1', apiKey: 'k', model: 'emb', dimensions: 8 };
    const llm = { baseUrl: 'https://l.test/v1', apiKey: 'k', model: 'l' };
    const vector = Array.from({ length: 8 }, (_, i) => (i + 1) / 10);
    const json = (body: unknown) => new Response(JSON.stringify(body), { status: 200, headers: { 'Content-Type': 'application/json' } });
    const char = { id: 'sp1', name: '凱恩', avatar: '', description: '', systemPrompt: '', memories: [], memoryPalaceEnabled: true } as unknown as CharacterProfile;
    const summary = (id: string, body: string): DateStorySummary => ({ id, text: body, fromMessageId: 1, toMessageId: 2, messageCount: 2, createdAt: 1, kind: 'all' });

    it('模型說已經記過：不打勾、記撞了哪條；用戶說還是要存：存進去、打勾、清掉撞上的；說算它在宮殿裡：打勾、記那條', async () => {
        const story = { id: 'sps1', charId: 'sp1', status: 'ongoing', createdAt: 1, updatedAt: 1,
            summaries: [summary('s1', '12月3日，兩人在海邊散步，聊到小時候。'), summary('s2', text), summary('s3', '12月6日，她做了早餐，兩人一起去市場。')] } as unknown as DateStory;
        await DB.saveDateStory(story);
        const verdicts = [
            [{ n: 'N0', verdict: 'new' }],
            [{ n: 'N0', verdict: 'dup', target: 'N0-O0' }],
            [{ n: 'N0', verdict: 'dup', target: 'N0-O0' }],
            [{ n: 'N0', verdict: 'dup', target: 'N0-O0' }],
        ];
        let k = 0;
        const realFetch = globalThis.fetch;
        globalThis.fetch = vi.fn(async (url: any) => String(url).includes('/embeddings')
            ? json({ data: [{ index: 0, embedding: vector }] })
            : json({ choices: [{ message: { content: JSON.stringify(verdicts[k++] || []) } }] })) as any;
        try {
            const config = { embedding: emb, llm };
            const get = async (id: string) => (await DB.getDateStory('sps1'))!.summaries!.find(s => s.id === id)!;
            expect(await sendDateSummaryToPalace({ char, story, summary: await get('s1'), happenedAt: 10, config })).toBe('stored');
            const first = await get('s1');
            expect(first.palaceAt).toBeGreaterThan(0);
            expect(first.palaceMemoryId).toBeTruthy();

            expect(await sendDateSummaryToPalace({ char, story, summary: await get('s2'), happenedAt: 10, config })).toBe('duplicate');
            const dup = await get('s2');
            expect(dup.palaceAt).toBeUndefined();
            expect(dup.palaceDup).toMatchObject({ memoryId: first.palaceMemoryId, why: 'judged' });

            expect(await sendDateSummaryToPalace({ char, story, summary: dup, happenedAt: 10, config, force: true })).toBe('stored');
            const forced = await get('s2');
            expect(forced.palaceAt).toBeGreaterThan(0);
            expect(forced.palaceDup).toBeUndefined();
            expect(forced.palaceMemoryId).not.toBe(first.palaceMemoryId);

            expect(await sendDateSummaryToPalace({ char, story, summary: await get('s3'), happenedAt: 10, config })).toBe('duplicate');
            await markDateSummaryInPalace('sps1', await get('s3'));
            const accepted = await get('s3');
            expect(accepted.palaceAt).toBeGreaterThan(0);
            expect(accepted.palaceDup).toBeUndefined();
            // 撞上的是宮殿裡兩條裡最像的那條（兩條一樣像，哪條都行）
            expect([first.palaceMemoryId, forced.palaceMemoryId]).toContain(accepted.palaceMemoryId);
        } finally {
            globalThis.fetch = realFetch;
        }
    });
});
