import { beforeEach, describe, expect, it } from 'vitest';
import {
    attachCloudToDelayedReply, cancelDelayedReply, computeReplyDelayMs, getPendingDelayedReply,
    listOverdueCloudDelayedReplies, normalizeDelayedReply, replyDelayBand, scheduleDelayedReply, settleCloudDelayedReply,
    takeDueDelayedReplies,
} from './delayedReply';
import { __resetDoneMarks } from './doneMarks';

const settings = { enabled: true, minMinutes: 1, maxMinutes: 61 };

describe('normalizeDelayedReply', () => {
    it('補預設、最短不大於最長', () => {
        expect(normalizeDelayedReply(undefined)).toEqual({ enabled: false, minMinutes: 1, maxMinutes: 60 });
        expect(normalizeDelayedReply({ enabled: true, minMinutes: 30, maxMinutes: 5 })).toEqual({ enabled: true, minMinutes: 30, maxMinutes: 30 });
        expect(normalizeDelayedReply({ minMinutes: -3, maxMinutes: 99999 }).maxMinutes).toBe(1440);
    });
});

describe('computeReplyDelayMs', () => {
    const minutes = (ms: number) => ms / 60_000;

    it('睡覺落在後四成，在忙落在後六成五（不會次次壓線）', () => {
        expect(minutes(computeReplyDelayMs(settings, { slotKind: 'sleep', recentlyActive: false }, 0))).toBe(37);
        expect(minutes(computeReplyDelayMs(settings, { slotKind: 'busy', recentlyActive: true }, 0))).toBe(22);
        expect(minutes(computeReplyDelayMs(settings, { slotKind: 'busy', recentlyActive: false }, 1))).toBe(61);
    });

    it('空閒時偏前段，正聊得起勁更快', () => {
        expect(minutes(computeReplyDelayMs(settings, { slotKind: null, recentlyActive: false }, 1))).toBe(46);
        expect(minutes(computeReplyDelayMs(settings, { slotKind: null, recentlyActive: true }, 1))).toBe(22);
    });

    it('各段互相重疊：同一個時間點，睡覺、在忙、空閒都可能抽到', () => {
        const at = (ctx: Parameters<typeof replyDelayBand>[0]) => replyDelayBand(ctx);
        const sleep = at({ slotKind: 'sleep', recentlyActive: false });
        const busy = at({ slotKind: 'busy', recentlyActive: false });
        const free = at({ slotKind: null, recentlyActive: false });
        expect(sleep[0]).toBeLessThan(free[1]);
        expect(busy[0]).toBeLessThan(free[1]);
    });

    it('至少等 10 秒', () => {
        expect(computeReplyDelayMs({ enabled: true, minMinutes: 0, maxMinutes: 0 }, { slotKind: null, recentlyActive: true }, 0)).toBe(10_000);
    });
});

describe('待回清單', () => {
    beforeEach(() => { localStorage.clear(); __resetDoneMarks(); });

    it('已經排著的不會被後面的訊息往後推', () => {
        scheduleDelayedReply('a', 60_000, 1000);
        scheduleDelayedReply('a', 999_000, 5000);
        expect(getPendingDelayedReply('a')).toEqual({ dueAt: 61_000, scheduledAt: 1000 });
    });

    it('取走之後 localStorage 又長回來（手機存不住）：不會每 10 秒再回一次，之後新排的照常', () => {
        scheduleDelayedReply('a', 1000, 0);
        const stored = localStorage.getItem('soren_delayed_replies')!;
        expect(takeDueDelayedReplies(5000)).toHaveLength(1);
        localStorage.setItem('soren_delayed_replies', stored);
        expect(takeDueDelayedReplies(15_000)).toEqual([]);
        expect(getPendingDelayedReply('a')).toBeNull();
        scheduleDelayedReply('a', 1000, 20_000);
        expect(takeDueDelayedReplies(25_000)).toHaveLength(1);
    });

    it('到點的取出後移除，沒到點的留著', () => {
        scheduleDelayedReply('a', 1000, 0);
        scheduleDelayedReply('b', 10_000, 0);
        expect(takeDueDelayedReplies(5000).map(d => d.charId)).toEqual(['a']);
        expect(getPendingDelayedReply('a')).toBeNull();
        expect(getPendingDelayedReply('b')).not.toBeNull();
        expect(takeDueDelayedReplies(5000)).toEqual([]);
    });

    it('取消', () => {
        scheduleDelayedReply('a', 1000, 0);
        cancelDelayedReply('a');
        expect(getPendingDelayedReply('a')).toBeNull();
    });

    it('壞掉的存檔當作空的', () => {
        localStorage.setItem('soren_delayed_replies', '{not json');
        expect(takeDueDelayedReplies()).toEqual([]);
    });
});

describe('交給雲端的待回', () => {
    beforeEach(() => { localStorage.clear(); __resetDoneMarks(); });

    it('只記在同一筆上：dueAt 變了或已經記過就記不上', () => {
        scheduleDelayedReply('a', 60_000, 0);
        expect(attachCloudToDelayedReply('a', 999, { uuid: 'u1', sendAt: 120_000 })).toBe(false);
        expect(attachCloudToDelayedReply('a', 60_000, { uuid: 'u1', sendAt: 120_000 })).toBe(true);
        expect(attachCloudToDelayedReply('a', 60_000, { uuid: 'u2', sendAt: 120_000 })).toBe(false);
        expect(attachCloudToDelayedReply('b', 60_000, { uuid: 'u3', sendAt: 120_000 })).toBe(false);
        expect(getPendingDelayedReply('a')?.cloud?.uuid).toBe('u1');
    });

    it('頁面看得見、離雲端那條還遠：本地搶；太近或在背景：留給雲端', () => {
        scheduleDelayedReply('a', 60_000, 0);
        attachCloudToDelayedReply('a', 60_000, { uuid: 'u1', sendAt: 120_000 });
        expect(takeDueDelayedReplies(70_000, { visible: false })).toEqual([]);
        expect(takeDueDelayedReplies(105_000, { visible: true })).toEqual([]);
        const taken = takeDueDelayedReplies(70_000, { visible: true });
        expect(taken.map(d => d.entry.cloud?.uuid)).toEqual(['u1']);
        expect(getPendingDelayedReply('a')).toBeNull();
    });

    it('雲端的回覆落地就銷帳，只認同一條任務', () => {
        scheduleDelayedReply('a', 60_000, 0);
        attachCloudToDelayedReply('a', 60_000, { uuid: 'u1', sendAt: 120_000 });
        expect(settleCloudDelayedReply('a', 'other')).toBe(false);
        expect(settleCloudDelayedReply('a', undefined)).toBe(false);
        expect(settleCloudDelayedReply('a', 'u1')).toBe(true);
        expect(getPendingDelayedReply('a')).toBeNull();
    });

    it('過點三分鐘還沒回覆的才列出來', () => {
        scheduleDelayedReply('a', 60_000, 0);
        attachCloudToDelayedReply('a', 60_000, { uuid: 'u1', sendAt: 120_000 });
        scheduleDelayedReply('b', 60_000, 0);
        expect(listOverdueCloudDelayedReplies(250_000)).toEqual([]);
        expect(listOverdueCloudDelayedReplies(301_000).map(d => d.charId)).toEqual(['a']);
    });
});
