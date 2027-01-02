import { afterEach, describe, expect, it, vi } from 'vitest';

import type { CharacterProfile, DateStory } from '../../types';
import type { MemoryNode } from './types';
import { writeClockOf } from '../storyTimeMap';
import {
    PENDING_BUSY_RETRY_MS, PENDING_HOLD_MS, PENDING_WAIT_RETRY_MS, PendingWriteDB,
    __resetPendingRuntimeForTest, busyPending, dateSummaryPendingKey, discardPending, dropPendingByKey, failPending,
    pendingBackoffMs, pendingErrorText, queuePendingDateSummary, queuePendingNodes, queuePendingSummary, releasePending,
    resolvePendingConfig, retryPendingPalaceWrites, settleNodesForQueue, storyPendingKey,
} from './pendingWrites';

// 2026-12-21 Liora：「網友使用 sully 或我們 soren 口碑其實是記憶比別人強很多，把記憶搞崩網友會崩潰」。
// 寫好了卻沒存進記憶宮殿的（向量化失敗、宮殿正忙、存到一半關掉）不再丟掉，放進待存記憶、背景再存。

const at = (d: number, h = 12) => new Date(2026, 11, d, h).getTime();
const emb = { baseUrl: 'https://e.test/v1', apiKey: 'k', model: 'emb', dimensions: 8 };
const llm = { baseUrl: 'https://l.test/v1', apiKey: 'k', model: 'l' };
const palaceConfig = { embedding: emb, lightLLM: llm };
const apiConfig = { baseUrl: 'https://main.test/v1', apiKey: 'k', model: 'main' };
const char = (id: string, extra: Partial<CharacterProfile> = {}): CharacterProfile =>
    ({ id, name: `角色${id}`, memoryPalaceEnabled: true, ...extra } as unknown as CharacterProfile);
const node = (id: string, charId: string, content: string, extra: Partial<MemoryNode> = {}): MemoryNode => ({
    id, charId, content, room: 'living_room', tags: ['日常'], importance: 5, mood: 'neutral',
    embedded: false, createdAt: at(19), lastAccessedAt: at(19), accessCount: 0, ...extra,
});

const json = (body: unknown) => new Response(JSON.stringify(body), { status: 200, headers: { 'Content-Type': 'application/json' } });
let vectorSeed = 0;
/** 向量化能不能用；模型一律說是新的 */
const stubFetch = (opts: { embeddingDown?: boolean } = {}) => {
    const fn = vi.fn(async (url: any, init?: any) => {
        if (String(url).includes('/embeddings')) {
            if (opts.embeddingDown) return new Response('bad gateway', { status: 502 });
            const input = JSON.parse(String(init?.body || '{}')).input;
            const count = Array.isArray(input) ? input.length : 1;
            // 每條給不一樣的向量，不撞查重
            return json({ data: Array.from({ length: count }, (_, index) => {
                vectorSeed++;
                return { index, embedding: Array.from({ length: 8 }, (_, i) => Math.sin(vectorSeed * 7 + i)) };
            }) });
        }
        return json({ choices: [{ message: { content: '[]' } }] });
    });
    vi.stubGlobal('fetch', fn);
    return fn;
};

afterEach(async () => {
    vi.unstubAllGlobals();
    __resetPendingRuntimeForTest();
    for (const e of await PendingWriteDB.all()) await PendingWriteDB.delete(e.id);
});

describe('小工具', () => {
    it('退避：2、5、15、30、60、120、240、360 分鐘，之後一直 6 小時，不放棄', () => {
        expect([1, 2, 3, 4, 5, 6, 7, 8, 9, 30].map(n => pendingBackoffMs(n) / 60_000)).toEqual([2, 5, 15, 30, 60, 120, 240, 360, 360, 360]);
    });

    it('錯誤原因不帶 Key', () => {
        const text = pendingErrorText(new Error('401 invalid api key sk-abcdefghijklmnop1234 for Bearer abcdefghijklmnopqrstuvwxyz0123456789'));
        expect(text).not.toContain('sk-abcdefghijklmnop1234');
        expect(text).not.toContain('abcdefghijklmnopqrstuvwxyz0123456789');
        expect(text).toContain('401');
        expect(pendingErrorText('')).toBe('沒存成');
        expect(pendingErrorText('x'.repeat(500)).length).toBeLessThanOrEqual(200);
    });

    it('排隊前照時鐘定好日期：「今天」換成故事裡那天，再定一次不變', () => {
        const n = node('t1', 'c', '今天他在燈塔下說了喜歡。', { createdAt: at(19) });
        const clock = writeClockOf(ms => ms - 14 * 86400_000);
        settleNodesForQueue([n], clock);
        expect(n.content).toContain('12月5日');
        expect(n.content).not.toContain('今天');
        const once = n.content;
        settleNodesForQueue([n], clock);
        expect(n.content).toBe(once);
    });
});

describe('用哪組設定再存（照當下的設定，不存 Key）', () => {
    it('記憶宮殿關著、沒設 Embedding、沒有可用的 API：先等', () => {
        expect(resolvePendingConfig({}, char('a', { memoryPalaceEnabled: false }), { palaceConfig, apiConfig })).toEqual({ waiting: 'palace-off' });
        expect(resolvePendingConfig({}, char('a'), { palaceConfig: {}, apiConfig })).toEqual({ waiting: 'no-embedding' });
        expect(resolvePendingConfig({}, char('a'), { palaceConfig: { embedding: emb }, apiConfig: { baseUrl: '', apiKey: '', model: '' } })).toEqual({ waiting: 'no-llm' });
    });

    it('私聊那條是全局 Embedding 優先；群聊（own-first）是角色自己的優先；副 API 沒設用主 API', () => {
        const own = { ...emb, baseUrl: 'https://own.test/v1' };
        const c = char('a', { embeddingConfig: own } as any);
        const global = resolvePendingConfig({}, c, { palaceConfig: { embedding: emb }, apiConfig });
        expect('embedding' in global && global.embedding.baseUrl).toBe('https://e.test/v1');
        expect('llm' in global && global.llm.model).toBe('main');
        const group = resolvePendingConfig({ embeddingRule: 'own-first' }, c, { palaceConfig, apiConfig });
        expect('embedding' in group && group.embedding.baseUrl).toBe('https://own.test/v1');
        expect('llm' in group && group.llm.model).toBe('l');
        // 全局沒設、角色自己有：照角色的
        const fallback = resolvePendingConfig({}, c, { palaceConfig: {}, apiConfig });
        expect('embedding' in fallback && fallback.embedding.baseUrl).toBe('https://own.test/v1');
    });
});

describe('一批記憶（角色私聊、群聊、多人見面）', () => {
    it('沒存成：排進去（試過 1 次、2 分鐘後再試），時間到了背景補存，存好就拿掉', async () => {
        stubFetch();
        const now = at(19);
        const id = await queuePendingNodes({
            charId: 'n1', charName: '凱恩', origin: 'pair', label: '和「莉亞」私下聊的',
            nodes: [node('mn_n1_a', 'n1', '他們在頂樓聊到天亮。'), node('mn_n1_b', 'n1', '她答應週末一起去海邊。')],
            error: new Error('向量化失敗 502'),
        }, now);
        expect(id).toBeTruthy();
        const entry = await PendingWriteDB.get(id!);
        expect(entry).toMatchObject({ kind: 'nodes', attempts: 1, nextAt: now + 2 * 60_000, lastError: '向量化失敗 502' });
        expect(entry?.nodes?.every(n => n.embedded === false)).toBe(true);

        const chars = [char('n1')];
        // 還沒到時間：不試
        expect(await retryPendingPalaceWrites({ characters: chars, palaceConfig, apiConfig, now: now + 60_000 })).toEqual({ tried: 0, done: 0, left: 1 });
        const r = await retryPendingPalaceWrites({ characters: chars, palaceConfig, apiConfig, now: now + 3 * 60_000 });
        expect((await PendingWriteDB.get(id!))?.lastError).toBeUndefined();
        expect(r).toEqual({ tried: 1, done: 1, left: 0 });
        expect(await PendingWriteDB.get(id!)).toBeUndefined();
        const { MemoryNodeDB } = await import('./db');
        const stored = await MemoryNodeDB.getByCharId('n1');
        expect(stored.map(n => n.id).sort()).toEqual(['mn_n1_a', 'mn_n1_b']);
        expect(stored.every(n => n.embedded)).toBe(true);
    });

    it('年度報告那條（2027-01-02 起不再寫進記憶）：以前排著的不自動存、也不丟；用戶點那一筆才存', async () => {
        stubFetch();
        const now = at(19);
        const id = await queuePendingNodes({
            charId: 'yr1', charName: '艾德蒙', origin: 'year-review', label: '2026 年度報告',
            nodes: [node('year_review_memory_2026_yr1', 'yr1', '小明打開了 Soren 的 2026 年度報告，請我寫點評。')], error: 'x',
        }, now);
        const ctx = { characters: [char('yr1')], palaceConfig, apiConfig, now: now + 86400_000 };
        const { MemoryNodeDB } = await import('./db');
        expect(await retryPendingPalaceWrites(ctx)).toEqual({ tried: 0, done: 0, left: 1 });
        expect(await retryPendingPalaceWrites({ ...ctx, force: true })).toEqual({ tried: 0, done: 0, left: 1 });
        expect(await MemoryNodeDB.getByCharId('yr1')).toHaveLength(0);
        expect(await PendingWriteDB.all()).toHaveLength(1);
        expect(await retryPendingPalaceWrites({ ...ctx, force: true, onlyIds: [id!] })).toMatchObject({ done: 1, left: 0 });
        expect(await MemoryNodeDB.getByCharId('yr1')).toHaveLength(1);
    });

    it('再存還是不行：次數加一、照退避排下次、記原因', async () => {
        stubFetch({ embeddingDown: true });
        const now = at(19);
        const id = await queuePendingNodes({ charId: 'n2', origin: 'group', label: '群聊【週末】', nodes: [node('mn_n2', 'n2', '群裡在約烤肉。')], embeddingRule: 'own-first', error: 'x' }, now);
        const r = await retryPendingPalaceWrites({ characters: [char('n2')], palaceConfig, apiConfig, now: now + 3 * 60_000 });
        expect(r).toEqual({ tried: 1, done: 0, left: 1 });
        const entry = await PendingWriteDB.get(id!);
        expect(entry?.attempts).toBe(2);
        expect(entry?.nextAt).toBe(now + 3 * 60_000 + 5 * 60_000);
        expect(entry?.lastError).toBeTruthy();
        expect(entry?.embeddingRule).toBe('own-first');
    });

    it('上次其實已經存進去的（存到一半頁面關掉）不再存一次', async () => {
        const fetchFn = stubFetch();
        const { MemoryNodeDB } = await import('./db');
        await MemoryNodeDB.save({ ...node('mn_n3', 'n3', '早就存了。'), embedded: true });
        const id = await queuePendingNodes({ charId: 'n3', origin: 'meeting', label: '見面〈雨夜書店〉', nodes: [node('mn_n3', 'n3', '早就存了。')], error: 'x' }, at(19));
        const r = await retryPendingPalaceWrites({ characters: [char('n3')], palaceConfig, apiConfig, force: true });
        expect(r.done).toBe(1);
        expect(await PendingWriteDB.get(id!)).toBeUndefined();
        expect(fetchFn).not.toHaveBeenCalled();
        expect(await MemoryNodeDB.getByCharId('n3')).toHaveLength(1);
    });

    it('先寫後存：原本那條路還在存，背景（連用戶按全部再試）都不碰；存好 release 拿掉', async () => {
        stubFetch();
        const now = at(19);
        const id = await queuePendingNodes({ charId: 'n4', origin: 'pair', label: 'x', nodes: [node('mn_n4', 'n4', 'a')] }, now);
        const entry = await PendingWriteDB.get(id!);
        expect(entry).toMatchObject({ attempts: 0, nextAt: now + PENDING_HOLD_MS });
        expect(entry?.lastError).toBeUndefined();
        expect(await retryPendingPalaceWrites({ characters: [char('n4')], palaceConfig, apiConfig, force: true })).toEqual({ tried: 0, done: 0, left: 1 });
        await releasePending(id);
        expect(await PendingWriteDB.get(id!)).toBeUndefined();
    });

    it('先寫後存、頁面中途關掉：重開以後過了 hold，背景補存', async () => {
        stubFetch();
        const now = at(19);
        const id = await queuePendingNodes({ charId: 'n5', origin: 'pair', label: 'x', nodes: [node('mn_n5', 'n5', '關掉之前寫好的。')] }, now);
        __resetPendingRuntimeForTest(); // 重開頁面
        expect((await retryPendingPalaceWrites({ characters: [char('n5')], palaceConfig, apiConfig, now: now + 60_000 })).tried).toBe(0);
        expect(await retryPendingPalaceWrites({ characters: [char('n5')], palaceConfig, apiConfig, now: now + PENDING_HOLD_MS + 1 })).toEqual({ tried: 1, done: 1, left: 0 });
        expect(await PendingWriteDB.get(id!)).toBeUndefined();
    });

    it('先寫後存、原本那條路沒存成：fail 記一次、照退避；正忙：不算一次、一分鐘後', async () => {
        const now = at(19);
        const a = await queuePendingNodes({ charId: 'n6', origin: 'pair', label: 'x', nodes: [node('mn_n6a', 'n6', 'a')] }, now);
        await failPending(a, new Error('embedding 500'), now + 10);
        expect(await PendingWriteDB.get(a!)).toMatchObject({ attempts: 1, nextAt: now + 10 + pendingBackoffMs(1), lastError: 'embedding 500' });
        const b = await queuePendingNodes({ charId: 'n6', origin: 'pair', label: 'x', nodes: [node('mn_n6b', 'n6', 'b')] }, now);
        await busyPending(b, now + 10);
        expect(await PendingWriteDB.get(b!)).toMatchObject({ attempts: 0, waiting: 'busy', nextAt: now + 10 + PENDING_BUSY_RETRY_MS });
        // 不再算在跑：背景時間到了就試
        stubFetch();
        expect((await retryPendingPalaceWrites({ characters: [char('n6')], palaceConfig, apiConfig, force: true })).done).toBe(2);
    });

    it('記憶宮殿關著：不試、不算一次，十分鐘後再看；角色刪了：跟著不要了', async () => {
        const fetchFn = stubFetch();
        const now = at(19);
        const off = await queuePendingNodes({ charId: 'n7', origin: 'pair', label: 'x', nodes: [node('mn_n7', 'n7', 'a')], error: 'x' }, now);
        const gone = await queuePendingNodes({ charId: 'n7-gone', origin: 'pair', label: 'x', nodes: [node('mn_n7g', 'n7-gone', 'a')], error: 'x' }, now);
        const r = await retryPendingPalaceWrites({ characters: [char('n7', { memoryPalaceEnabled: false })], palaceConfig, apiConfig, now: now + 3 * 60_000 });
        expect(r).toEqual({ tried: 0, done: 0, left: 1 });
        expect(await PendingWriteDB.get(off!)).toMatchObject({ attempts: 1, waiting: 'palace-off', nextAt: now + 3 * 60_000 + PENDING_WAIT_RETRY_MS });
        expect(await PendingWriteDB.get(gone!)).toBeUndefined();
        expect(fetchFn).not.toHaveBeenCalled();
    });

    it('同一件事只排一筆（換掉舊的、留最早的時間）；撤回一章照 key 開頭拿掉；不要了', async () => {
        const a = await queuePendingNodes({ charId: 'n8', origin: 'pair', label: 'x', key: 'k:1', nodes: [node('mn_n8a', 'n8', 'a')], error: 'x' }, 100);
        const b = await queuePendingNodes({ charId: 'n8', origin: 'pair', label: 'x', key: 'k:1', nodes: [node('mn_n8b', 'n8', 'b')], error: 'x' }, 200);
        const all = await PendingWriteDB.all();
        expect(all.map(e => e.id)).toEqual([b]);
        expect(all[0].createdAt).toBe(100);
        expect(await PendingWriteDB.get(a!)).toBeUndefined();

        await queuePendingNodes({ charId: 'n8', origin: 'pair', label: 'x', key: 'story:s1:n8:0', nodes: [node('mn_n8c', 'n8', 'c')], error: 'x' }, 300);
        await queuePendingNodes({ charId: 'n8', origin: 'pair', label: 'x', key: 'story:s10:n8:0', nodes: [node('mn_n8d', 'n8', 'd')], error: 'x' }, 300);
        expect(await dropPendingByKey(`${storyPendingKey('s1')}:`, { prefix: true })).toBe(1);
        expect((await PendingWriteDB.all()).map(e => e.key).sort()).toEqual(['k:1', 'story:s10:n8:0']);

        await discardPending(b!);
        expect(await PendingWriteDB.get(b!)).toBeUndefined();
    });
});

describe('一條總結（他們的故事回寫）', () => {
    it('排隊時先取好 id；上次其實存進去了的再送不存第二份', async () => {
        stubFetch();
        const queued = await queuePendingSummary({
            origin: 'story', label: '他們的故事〈第一章〉（和「莉亞」）', key: `${storyPendingKey('ch1')}:s1:0`,
            summary: { charId: 's1', content: '他們在雨裡第一次牽手。', happenedAt: at(19) },
            then: { kind: 'story-derived', entryId: 'ch1-gone' }, error: 'x',
        }, at(19));
        expect(queued?.nodeId).toMatch(/^mn_date_/);
        const { importDateStorySummary } = await import('./pipeline');
        // 原本那條路其實存進去了（只是頁面關掉沒收尾）
        const first = await importDateStorySummary({ charId: 's1', content: '他們在雨裡第一次牽手。', happenedAt: at(19), nodeId: queued!.nodeId }, emb, llm);
        expect(first.nodeId).toBe(queued!.nodeId);
        const again = await importDateStorySummary({ charId: 's1', content: '他們在雨裡第一次牽手。', happenedAt: at(19), nodeId: queued!.nodeId }, emb, llm);
        expect(again).toMatchObject({ stored: 0, alreadyStored: true, nodeId: queued!.nodeId });

        // 那一章刪了（then 找不到）：記憶照算存了、不出錯
        expect(await retryPendingPalaceWrites({ characters: [char('s1')], palaceConfig, apiConfig, force: true })).toEqual({ tried: 1, done: 1, left: 0 });
        const { MemoryNodeDB } = await import('./db');
        expect(await MemoryNodeDB.getByCharId('s1')).toHaveLength(1);
    });

    it('沒存成的總結背景補存：照排隊時定好的 id 存進去', async () => {
        stubFetch();
        const queued = await queuePendingSummary({
            origin: 'story', label: 'x', summary: { charId: 's2', content: '她把信放進了時光膠囊。', happenedAt: at(19) }, error: 'x',
        }, at(19));
        expect(await retryPendingPalaceWrites({ characters: [char('s2')], palaceConfig, apiConfig, force: true })).toMatchObject({ done: 1 });
        const { MemoryNodeDB } = await import('./db');
        expect((await MemoryNodeDB.getById(queued!.nodeId))?.content).toContain('時光膠囊');
    });

    it('先寫後存（hold）與正忙（busy）：都不算一次', async () => {
        const now = at(19);
        const hold = await queuePendingSummary({ origin: 'story', label: 'x', summary: { charId: 's3', content: 'a', happenedAt: now }, hold: true }, now);
        expect(await PendingWriteDB.get(hold!.id)).toMatchObject({ attempts: 0, nextAt: now + PENDING_HOLD_MS });
        const busy = await queuePendingSummary({ origin: 'story', label: 'x', summary: { charId: 's3', content: 'b', happenedAt: now }, busy: true }, now);
        expect(await PendingWriteDB.get(busy!.id)).toMatchObject({ attempts: 0, waiting: 'busy', nextAt: now + PENDING_BUSY_RETRY_MS });
    });
});

describe('見面的總結（照見面故事現在的樣子再送）', () => {
    const story = (id: string, summaries: DateStory['summaries'], extra: Partial<DateStory> = {}): DateStory => ({
        id, charId: 'd1', status: 'ongoing', createdAt: at(19), updatedAt: at(19), summaries, ...extra,
    } as DateStory);
    const seg = (id: string, extra: Record<string, unknown> = {}) => ({
        id, text: '他們在書店躲雨，聊到各自喜歡的詩。', fromMessageId: 1, toMessageId: 5, messageCount: 5, createdAt: at(19), kind: 'auto' as const, ...extra,
    });

    it('還在排隊：送進去、打勾、不再排隊', async () => {
        stubFetch();
        const { DB } = await import('../db');
        await DB.saveDateStory(story('ds1', [seg('g1', { palaceQueuedAt: at(19) })]));
        await queuePendingDateSummary({ charId: 'd1', label: 'x', storyId: 'ds1', summaryId: 'g1', happenedAt: at(19), error: 'x' }, at(19));
        expect(await retryPendingPalaceWrites({ characters: [char('d1')], palaceConfig, apiConfig, force: true })).toMatchObject({ tried: 1, done: 1 });
        const after = (await DB.getDateStory('ds1'))?.summaries?.[0];
        expect(after?.palaceAt).toBeTruthy();
        expect(after?.palaceMemoryId).toBeTruthy();
        expect(after?.palaceQueuedAt).toBeUndefined();
        expect(await PendingWriteDB.all()).toHaveLength(0);
    });

    it('用戶自己送過了、不在排隊了、那段刪了、故事刪了：不送', async () => {
        const fetchFn = stubFetch();
        const { DB } = await import('../db');
        await DB.saveDateStory(story('ds2', [seg('done', { palaceQueuedAt: at(19), palaceAt: at(19) }), seg('notq')]));
        for (const summaryId of ['done', 'notq', 'deleted']) {
            await queuePendingDateSummary({ charId: 'd1', label: 'x', storyId: 'ds2', summaryId, happenedAt: at(19), error: 'x' }, at(19));
        }
        await queuePendingDateSummary({ charId: 'd1', label: 'x', storyId: 'ds-gone', happenedAt: at(19), error: 'x' }, at(19));
        expect(await retryPendingPalaceWrites({ characters: [char('d1')], palaceConfig, apiConfig, force: true })).toEqual({ tried: 4, done: 4, left: 0 });
        expect(fetchFn).not.toHaveBeenCalled();
    });

    it('同一段只排一筆', async () => {
        await queuePendingDateSummary({ charId: 'd1', label: 'x', storyId: 'ds3', summaryId: 'g', happenedAt: 1, busy: true }, 10);
        await queuePendingDateSummary({ charId: 'd1', label: 'x', storyId: 'ds3', summaryId: 'g', happenedAt: 1, error: 'x' }, 20);
        await queuePendingDateSummary({ charId: 'd1', label: 'x', storyId: 'ds3', happenedAt: 1, error: 'x' }, 20);
        const all = await PendingWriteDB.all();
        expect(all.map(e => e.key).sort()).toEqual([dateSummaryPendingKey('ds3'), dateSummaryPendingKey('ds3', 'g')].sort());
        expect(all.find(e => e.key === dateSummaryPendingKey('ds3', 'g'))).toMatchObject({ createdAt: 10, attempts: 1, origin: 'date-segment' });
        expect(all.find(e => e.key === dateSummaryPendingKey('ds3'))?.origin).toBe('date-final');
    });
});

describe('總結上的排隊中', () => {
    it('summaryPalaceState：排著的是 queued；送進去了就不是', async () => {
        const { summaryPalaceState } = await import('../dateSummaryPalace');
        expect(summaryPalaceState({ text: 'a', palaceQueuedAt: 1 }, null)).toBe('queued');
        expect(summaryPalaceState({ text: 'a', palaceQueuedAt: 1, palaceAt: 2 }, null)).toBe('in');
    });
});
