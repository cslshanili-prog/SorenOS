import { beforeEach, describe, expect, it } from 'vitest';
import { DB, openDB } from './db';
import { readCachedUsageStats, readFeatureCounts, refreshUsageStats, storyHostMap, summarizeCharacterYear, summarizeDays, summarizeUsage } from './usageStats';
import { buildPairRanking, buildUsageRanking } from './usageRanking';

// fake-indexeddb 由 test-setup.ts 掛上。訊息直接照指定編號寫進表，好控制落在哪一段。

async function write(store: string, put: unknown[], remove: IDBValidKey[] = []) {
    const db = await openDB();
    await new Promise<void>((resolve, reject) => {
        const tx = db.transaction(store, 'readwrite');
        for (const row of put) tx.objectStore(store).put(row);
        for (const key of remove) tx.objectStore(store).delete(key);
        tx.oncomplete = () => resolve();
        tx.onerror = () => reject(tx.error);
    });
}

async function clear(...stores: string[]) {
    const db = await openDB();
    await new Promise<void>((resolve, reject) => {
        const tx = db.transaction(stores, 'readwrite');
        for (const store of stores) tx.objectStore(store).clear();
        tx.oncomplete = () => resolve();
        tx.onerror = () => reject(tx.error);
    });
}

const at = (y: number, m: number, d: number, h = 12, min = 0) => new Date(y, m - 1, d, h, min).getTime();
const msg = (id: number, charId: string, role: string, timestamp: number, extra: Record<string, unknown> = {}) =>
    ({ id, charId, role, type: 'text', content: '好', timestamp, ...extra });

beforeEach(() => clear('messages', 'assets', 'diaries', 'gallery', 'memory_nodes', 'memory_memos', 'calendar_events', 'moment_posts', 'bonds'));

describe('訊息累加與彙總', () => {
    const fixture = [
        msg(1, 'a', 'user', at(2025, 12, 30, 10), { content: '你好呀' }),
        // 雙語只數原文
        msg(2, 'a', 'assistant', at(2025, 12, 30, 10, 1), { content: '早安%%BILINGUAL%%Good morning' }),
        msg(3, 'a', 'user', at(2025, 12, 31, 23), { type: 'image', content: 'blobref:abc' }),
        // 文字訊息裡的圖片正文不算字數
        msg(4, 'a', 'user', at(2026, 1, 1, 3, 30), { content: 'data:image/png;base64,AAAA' }),
        msg(5, 'a', 'user', at(2026, 1, 1, 1, 0), { content: '嗯' }),
        msg(6, 'a', 'user', at(2026, 1, 2, 9), { groupId: 'g1', content: '大家好' }),
        // 見面照故事算場次
        msg(7, 'a', 'assistant', at(2026, 1, 2, 10), { metadata: { source: 'date', dateStoryId: 's1', isOpening: true } }),
        msg(8, 'a', 'user', at(2026, 1, 2, 10, 5), { metadata: { source: 'date', dateStoryId: 's1' } }),
        // 多人見面的副本不算
        msg(9, 'b', 'assistant', at(2026, 1, 2, 10, 6), { metadata: { source: 'date_mirror', dateStoryId: 's1' } }),
        // 沒有故事 id 的舊見面數開場
        msg(10, 'a', 'assistant', at(2026, 1, 5, 10), { metadata: { source: 'date', isOpening: true } }),
        msg(11, 'a', 'system', at(2026, 1, 2, 20), { type: 'system', metadata: { source: 'call-end-popup', durationSec: 125 } }),
        msg(12, 'a', 'user', at(2026, 1, 2, 19), { metadata: { source: 'call' } }),
        // 系統訊息（分隔線）不算
        msg(13, 'a', 'system', at(2026, 1, 2, 21), { type: 'system', content: '── 時間跳轉 ──' }),
        msg(14, 'b', 'user', at(2026, 1, 4, 8), { type: 'vr_card' }),
        // 演後筆記、隱藏的不算
        msg(15, 'b', 'assistant', at(2026, 1, 4, 8, 3), { metadata: { source: 'story_theater_memory', hidden: true } }),
        msg(16, 'b', 'user', at(2026, 1, 4, 8, 4), { type: 'emoji', content: 'https://x/1.png' }),
        msg(17, 'b', 'assistant', at(2026, 1, 4, 8, 5), { type: 'voice', content: '語音' }),
        // 刪掉的角色照常照自己的 id 算
        msg(18, 'gone', 'assistant', at(2026, 1, 4, 9), { content: '再見' }),
        // 角色私聊不算你聊的，另外記
        msg(19, 'pair~a~b', 'assistant', at(2026, 1, 6, 9), { metadata: { pairSpeakerId: 'a' } }),
        msg(20, 'pair~a~b', 'assistant', at(2026, 1, 6, 9, 1), { metadata: { pairSpeakerId: 'b' } }),
        // 演的那場：算見面、照故事併回主角
        msg(21, 'meet-play:p1', 'assistant', at(2026, 1, 7, 9), { metadata: { source: 'date', dateStoryId: 'p1' } }),
        msg(22, 'meet-play:p1', 'user', at(2026, 1, 7, 9, 1), { metadata: { source: 'date', dateStoryId: 'p1' } }),
    ];

    it('分類、字數、電話、見面、天數和照年篩', async () => {
        await write('messages', fixture);
        const { stats, rowsRead } = await refreshUsageStats();
        expect(rowsRead).toBe(22);

        const all = summarizeUsage(stats, 'all');
        expect(all.years).toEqual([2025, 2026]);
        // 不算：副本、通話結束標記、分隔線、演後筆記、兩則角色私聊
        expect(all.messages).toBe(16);
        expect(all.categories).toEqual({ private: 8, group: 1, date: 5, call: 1, vrWorld: 1, other: 0 });
        expect(all.calls).toBe(1);
        expect(all.callSeconds).toBe(125);
        expect(all.encounters).toBe(3); // s1、p1、一場沒有故事 id 的舊見面
        expect(all.image).toBe(1);
        expect(all.emoji).toBe(1);
        expect(all.voice).toBe(1);
        expect(all.pairMessages).toBe(2);
        expect(all.pairs).toEqual([{ pairId: 'pair~a~b', messages: 2 }]);
        // 你說話的日子：12-30、12-31、01-01、01-02、01-04、01-07
        expect(all.chatDays).toBe(6);
        expect(all.longestStreak).toBe(4);
        expect(all.firstUserMessageAt).toBe(at(2025, 12, 30, 10));

        const y2026 = summarizeUsage(stats, 2026);
        expect(y2026.chatDays).toBe(4);
        expect(y2026.latestNight).toEqual({ timestamp: at(2026, 1, 1, 3, 30), kind: 'character', id: 'a' });
        expect(summarizeUsage(stats, 2025).latestNight).toBeNull();

        const a = y2026.objects.find(o => o.id === 'a')!;
        expect(a).toMatchObject({ kind: 'character', calls: 1, callSeconds: 125, encounters: 2, chatDays: 2 });
        expect(a.firstPrivateAt).toBe(at(2025, 12, 30, 10));
        // 演的那場沒給主角對照時自己一列
        expect(y2026.objects.find(o => o.id === 'p1')).toMatchObject({ messages: 2, encounters: 1 });

        // 給了故事 → 主角，就併回主角
        const folded = summarizeUsage(stats, 2026, { storyHost: { p1: 'a' } });
        expect(folded.objects.find(o => o.id === 'p1')).toBeUndefined();
        expect(folded.objects.find(o => o.id === 'a')).toMatchObject({ messages: a.messages + 2, encounters: 3 });
    });

    it('主動消息 1.0 的隱藏提示記在你名下，不算說過話', async () => {
        await write('messages', [
            msg(1, 'a', 'user', at(2026, 3, 1, 21)),
            msg(2, 'a', 'user', at(2026, 3, 2, 4, 50), { content: '[系統提示]', metadata: { proactiveHint: true, hidden: true } }),
            msg(3, 'a', 'assistant', at(2026, 3, 2, 4, 51)),
        ]);
        const summary = summarizeUsage((await refreshUsageStats()).stats, 2026);
        expect(summary).toMatchObject({ messages: 2, userMessages: 1, userChars: 1, chatDays: 1, latestNight: null });
    });

    it('一段超過一頁時分頁讀全', async () => {
        await write('messages', Array.from({ length: 4500 }, (_, i) => msg(i + 1, 'a', 'user', at(2026, 3, 1))));
        const { stats, rowsRead } = await refreshUsageStats();
        expect(rowsRead).toBe(4500);
        expect(summarizeUsage(stats, 2026).messages).toBe(4500);
    });

    it('跟一個角色的一年、每天亮燈', async () => {
        await write('messages', [
            msg(1, 'a', 'user', at(2026, 1, 1)), msg(2, 'a', 'assistant', at(2026, 1, 1)),
            msg(3, 'a', 'user', at(2026, 1, 2)),
            msg(4, 'a', 'user', at(2026, 1, 4)),
            msg(5, 'meet-play:p1', 'user', at(2026, 1, 5), { metadata: { source: 'date', dateStoryId: 'p1' } }),
            msg(6, 'b', 'user', at(2026, 2, 1)),
        ]);
        const { stats } = await refreshUsageStats();
        const year = summarizeCharacterYear(stats, 'a', 2026, { storyHost: { p1: 'a' } });
        expect(year).toMatchObject({ messages: 5, chatDays: 4, streak: { days: 2, from: '2026-01-01', to: '2026-01-02' } });
        expect(year.months[0]).toBe(5);
        const days = summarizeDays(stats, 2026);
        expect(days.length).toBe(365);
        expect(days.slice(0, 5)).toEqual([2, 1, 0, 1, 1]);
    });
});

describe('分段快取', () => {
    const seedSegments = () => write('messages', [
        msg(1, 'a', 'user', at(2026, 2, 1)), msg(2, 'a', 'user', at(2026, 2, 1)), msg(3, 'a', 'user', at(2026, 2, 1)),
        msg(5001, 'a', 'user', at(2026, 2, 2)), msg(5002, 'a', 'user', at(2026, 2, 2)),
        msg(10001, 'a', 'user', at(2026, 2, 3)),
    ]);

    it('沒有快取時讀不到；什麼都沒變時刷新讀 0 行，結果跟上次一樣', async () => {
        expect(await readCachedUsageStats()).toBeNull();
        await seedSegments();
        const first = await refreshUsageStats();
        expect(first.rowsRead).toBe(6);
        const second = await refreshUsageStats();
        expect(second.rowsRead).toBe(0);
        expect(summarizeUsage(second.stats, 'all')).toEqual(summarizeUsage(first.stats, 'all'));
        expect(summarizeUsage((await readCachedUsageStats())!, 'all').messages).toBe(6);
    });

    it('加新訊息只重讀最後一段，刪掉舊段的一則只重讀那一段', async () => {
        await seedSegments();
        await refreshUsageStats();
        await write('messages', [msg(10002, 'a', 'user', at(2026, 2, 3))]);
        const appended = await refreshUsageStats();
        expect(appended.rowsRead).toBe(2);
        expect(summarizeUsage(appended.stats, 'all').messages).toBe(7);

        await write('messages', [], [2]);
        const removed = await refreshUsageStats();
        expect(removed.rowsRead).toBe(2);
        expect(summarizeUsage(removed.stats, 'all').busiestDay).toEqual({ date: '2026-02-01', messages: 2 });

        // 整段刪空，那段從結果裡消失
        await write('messages', [], [5001, 5002]);
        const emptied = await refreshUsageStats();
        expect(emptied.rowsRead).toBe(0);
        expect(summarizeUsage(emptied.stats, 'all').messages).toBe(4);
    });

    it('時區變了或強制重算都整表重讀；時區不對的快取不拿來顯示', async () => {
        await seedSegments();
        await refreshUsageStats();
        const cache = JSON.parse((await DB.getAsset('usage_stats_v1'))!);
        await DB.saveAsset('usage_stats_v1', JSON.stringify({ ...cache, timeZone: 'Mars/Olympus' }));
        expect(await readCachedUsageStats()).toBeNull();
        expect((await refreshUsageStats()).rowsRead).toBe(6);
        expect((await refreshUsageStats()).rowsRead).toBe(0);
        expect((await refreshUsageStats({ force: true })).rowsRead).toBe(6);
    });

    it('以前的版本存下的快取整表重讀', async () => {
        await write('messages', [msg(1, 'a', 'user', at(2026, 3, 1))]);
        await refreshUsageStats();
        const { version: _, ...old } = JSON.parse((await DB.getAsset('usage_stats_v1'))!);
        await DB.saveAsset('usage_stats_v1', JSON.stringify(old));
        expect((await refreshUsageStats()).rowsRead).toBe(1);
    });

    it('進度回報已讀行數', async () => {
        await seedSegments();
        const progress: { read: number; total: number }[] = [];
        await refreshUsageStats({ onProgress: p => progress.push(p) });
        expect(progress.at(-1)).toEqual({ read: 6, total: 6 });
    });
});

describe('其餘幾張表', () => {
    it('能分年的照年給，資料庫只給總數，羈絆只算開著的', async () => {
        await write('diaries', [
            { id: 'd1', charId: 'a', timestamp: at(2025, 6, 1) },
            { id: 'd2', charId: 'a', timestamp: at(2026, 6, 1) },
            { id: 'd3', charId: 'a', timestamp: at(2026, 7, 1) },
        ]);
        await write('memory_nodes', [{ id: 'm1', charId: 'a', room: 'living_room', embedded: false, createdAt: at(2026, 1, 1) }]);
        await write('memory_memos', [
            { id: 'k1', charId: 'a', text: '喜歡貓', at: at(2026, 3, 1), status: 'active' },
            { id: 'k2', charId: 'a', text: '舊的', at: at(2026, 3, 1), status: 'changed' },
        ]);
        await write('gallery', [{ id: 'p1', charId: 'a', url: 'data:image/png;base64,AAAA', timestamp: at(2026, 1, 1) }]);
        await write('calendar_events', [
            { id: 'n1', kind: 'anniversary', title: '在一起', date: '2026-02-14', createdAt: at(2026, 2, 14) },
            { id: 'n2', kind: 'todo', title: '買花', date: '2026-02-14', createdAt: at(2026, 2, 14) },
        ]);
        await write('moment_posts', [{ id: 'mp1', content: '今天', createdAt: at(2026, 2, 1) }]);
        await write('bonds', [
            { id: 'a::user', openState: { state: 'open', at: at(2026, 1, 1), via: 'user' } },
            { id: 'b::user', openState: { state: 'closed', at: at(2026, 1, 1), via: 'user' } },
            { id: 'c::user' },
        ]);
        const counts = await readFeatureCounts();
        expect(counts.diaries).toEqual({ total: 3, byYear: { 2025: 1, 2026: 2 } });
        expect(counts.palaceMemories).toEqual({ total: 1, byYear: { 2026: 1 } });
        expect(counts.memos).toEqual({ total: 1, byYear: { 2026: 1 } });
        expect(counts.gallery).toEqual({ total: 1, byYear: null });
        expect(counts.anniversaries).toEqual({ total: 1, byYear: { 2026: 1 } });
        expect(counts.momentPosts).toEqual({ total: 1, byYear: { 2026: 1 } });
        expect(counts.bondSpaces).toEqual({ total: 1, byYear: null });
        expect(counts.bankTransactions).toEqual({ total: 0, byYear: {} });
    });
});

describe('排行', () => {
    it('刪掉的併成一行、照條數排；角色私聊兩個都刪了的不列', () => {
        const objects = [
            { kind: 'character' as const, id: 'a', messages: 5, chars: 0, chatDays: 1, encounters: 1, calls: 0, callSeconds: 0, firstPrivateAt: 10 },
            { kind: 'character' as const, id: 'x', messages: 3, chars: 0, chatDays: 1, encounters: 0, calls: 1, callSeconds: 0, firstPrivateAt: 5 },
            { kind: 'character' as const, id: 'y', messages: 4, chars: 0, chatDays: 1, encounters: 0, calls: 0, callSeconds: 0, firstPrivateAt: 7 },
            { kind: 'group' as const, id: 'g1', messages: 6, chars: 0, chatDays: 1, encounters: 0, calls: 0, callSeconds: 0, firstPrivateAt: null },
        ];
        const rows = buildUsageRanking(objects, [{ id: 'a', name: '阿澈' }], [{ id: 'g1', name: '週末' }]);
        expect(rows.map(r => [r.name, r.messages])).toEqual([['已刪除的角色', 7], ['週末', 6], ['阿澈', 5]]);
        expect(rows[0]).toMatchObject({ deleted: true, id: null, calls: 1, firstChatAt: 5 });
        expect(rows[2].id).toBe('a');

        const pairs = buildPairRanking([
            { pairId: 'pair~a~b', messages: 3 },
            { pairId: 'pair~x~y', messages: 9 },
            { pairId: 'pair~a~z', messages: 5 },
        ], [{ id: 'a', name: '阿澈' }, { id: 'b', name: '小雨' }]);
        expect(pairs.map(p => [p.names, p.messages])).toEqual([[['阿澈', '已刪除的角色'], 5], [['阿澈', '小雨'], 3]]);
    });

    it('小號併進本人；本人刪了才照小號自己列', () => {
        const row = (id: string, messages: number) => ({ kind: 'character' as const, id, messages, chars: 0, chatDays: 1, encounters: 0, calls: 0, callSeconds: 0, firstPrivateAt: null });
        const chars = [{ id: 'a', name: '阿澈' }, { id: 'alt', name: '路人甲', altOf: 'a' }, { id: 'lone', name: '孤號', altOf: 'gone' }, { id: 'b', name: '小雨' }];
        expect(buildUsageRanking([row('a', 2), row('alt', 3), row('lone', 1)], chars, []).map(r => [r.name, r.messages]))
            .toEqual([['阿澈', 5], ['孤號', 1]]);
        expect(buildPairRanking([{ pairId: 'pair~a~b', messages: 2 }, { pairId: 'pair~alt~b', messages: 4 }], chars).map(p => [p.names, p.messages]))
            .toEqual([[['阿澈', '小雨'], 6]]);
    });

    it('演的那場照每個角色身上的見面故事找主角', () => {
        expect(storyHostMap([{ id: 'a', dateStories: [{ id: 's1' }] }, { id: 'b', dateStories: [{ id: 's2' }, { id: 's1' }] }]))
            .toEqual({ s1: 'a', s2: 'b' });
    });
});
