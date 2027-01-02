import { describe, expect, it } from 'vitest';
import {
    buildManualNudgeHint, followChatDeferral, formatGapZh, formatProactiveRange,
    normalizeProactiveRange, proactiveStopIndex, resolveManualTriggerMode, rollProactiveDelayMs,
    PROACTIVE_INTERVAL_STOPS,
} from './proactiveTiming';

const MIN = 60_000;
const HOUR = 60 * MIN;

describe('normalizeProactiveRange', () => {
    it('收斂到刻度上、最短 5 分鐘，最長不小於最短', () => {
        expect(normalizeProactiveRange(1)).toEqual({ minMinutes: 5, maxMinutes: 5 });
        expect(normalizeProactiveRange(5, 10)).toEqual({ minMinutes: 5, maxMinutes: 10 });
        expect(normalizeProactiveRange(47, 30)).toEqual({ minMinutes: 45, maxMinutes: 45 });
        expect(normalizeProactiveRange(60, 180)).toEqual({ minMinutes: 60, maxMinutes: 180 });
        expect(normalizeProactiveRange(100, 5000)).toEqual({ minMinutes: 105, maxMinutes: 1440 });
    });
    it('刻度前密後疏，舊的固定檔位都在刻度上', () => {
        expect(PROACTIVE_INTERVAL_STOPS.slice(0, 3)).toEqual([5, 10, 15]);
        expect(PROACTIVE_INTERVAL_STOPS).toContain(75);
        expect(PROACTIVE_INTERVAL_STOPS).toContain(210);
        expect(PROACTIVE_INTERVAL_STOPS).not.toContain(225);
        for (const m of [30, 60, 120, 240, 480, 720, 1440]) expect(PROACTIVE_INTERVAL_STOPS[proactiveStopIndex(m)]).toBe(m);
        expect(PROACTIVE_INTERVAL_STOPS.length).toBe(46);
    });
});

describe('rollProactiveDelayMs', () => {
    it('固定間隔就是最短', () => {
        expect(rollProactiveDelayMs(HOUR, undefined, () => 0.9)).toBe(HOUR);
        expect(rollProactiveDelayMs(HOUR, HOUR, () => 0.9)).toBe(HOUR);
    });
    it('範圍內抽，兩端都抽得到，取整到分鐘', () => {
        expect(rollProactiveDelayMs(HOUR, 3 * HOUR, () => 0)).toBe(HOUR);
        expect(rollProactiveDelayMs(HOUR, 3 * HOUR, () => 0.999999)).toBe(3 * HOUR);
        const mid = rollProactiveDelayMs(HOUR, 3 * HOUR, () => 0.5);
        expect(mid % MIN).toBe(0);
        expect(mid).toBeGreaterThan(HOUR);
        expect(mid).toBeLessThan(3 * HOUR);
    });
});

describe('followChatDeferral', () => {
    const now = 10 * HOUR;
    it('最近才聊過就延到最後一則＋重新抽的間隔', () => {
        expect(followChatDeferral(now - 20 * MIN, now, HOUR, undefined)).toBe(now - 20 * MIN + HOUR);
        const at = followChatDeferral(now - 20 * MIN, now, HOUR, 3 * HOUR, () => 0.999999);
        expect(at).toBe(now - 20 * MIN + 3 * HOUR);
    });
    it('夠久了、沒聊過、時間戳在未來都照常發', () => {
        expect(followChatDeferral(now - HOUR, now, HOUR)).toBeNull();
        expect(followChatDeferral(undefined, now, HOUR)).toBeNull();
        expect(followChatDeferral(now + MIN, now, HOUR)).toBeNull();
    });
});

describe('formatProactiveRange / formatGapZh', () => {
    it('範圍文案', () => {
        expect(formatProactiveRange(30)).toBe('30 分鐘');
        expect(formatProactiveRange(120, 120)).toBe('2 小時');
        expect(formatProactiveRange(60, 180)).toBe('1～3 小時');
        expect(formatProactiveRange(30, 120)).toBe('30 分鐘～2 小時');
        expect(formatProactiveRange(90, 240)).toBe('1.5～4 小時');
        expect(formatProactiveRange(45, 180)).toBe('45 分鐘～3 小時');
        expect(formatProactiveRange(75, 195)).toBe('1 小時 15 分～3 小時 15 分');
        expect(formatProactiveRange(105)).toBe('1 小時 45 分');
    });
    it('間隔文案', () => {
        expect(formatGapZh(12 * MIN)).toBe('12分鐘');
        expect(formatGapZh(3 * HOUR + 5 * MIN)).toBe('3小時5分鐘');
        expect(formatGapZh(52 * HOUR)).toBe('2天4小時');
    });
});

describe('resolveManualTriggerMode', () => {
    const msg = (role: string, timestamp: number, metadata?: any) => ({ role, timestamp, metadata });
    it('最後一則是用戶就照常回覆', () => {
        expect(resolveManualTriggerMode([msg('assistant', 1), msg('user', 2)]).mode).toBe('reply');
    });
    it('最後一則是角色、或沒聊過就是 nudge；系統卡片與隱藏提示不算', () => {
        const r = resolveManualTriggerMode([
            msg('user', 1), msg('assistant', 2), msg('system', 3),
            msg('user', 4, { proactiveHint: true, hidden: true }),
        ]);
        expect(r).toEqual({ mode: 'nudge', lastCharMessageAt: 2, lastUserMessageAt: 1 });
        expect(resolveManualTriggerMode([]).mode).toBe('nudge');
    });
});

describe('buildManualNudgeHint', () => {
    const base = { userName: '小莉', timeStr: '2026-10-08 10:00', now: 10 * HOUR };
    it('剛說完：追一句，提到對方還沒回、不要重複', () => {
        const hint = buildManualNudgeHint({ ...base, lastCharMessageAt: 10 * HOUR - 5 * MIN, lastUserMessageAt: 9 * HOUR });
        expect(hint).toContain('5分鐘前傳的，小莉還沒回');
        expect(hint).toContain('不要重複');
        expect(hint.startsWith('[系統提示（非小莉發言）')).toBe(true);
    });
    it('隔很久：主動找對方，帶上用戶多久沒說話', () => {
        const hint = buildManualNudgeHint({ ...base, lastCharMessageAt: 5 * HOUR, lastUserMessageAt: 4 * HOUR });
        expect(hint).toContain('小莉已經 6小時沒有找你說話了');
        expect(hint).toContain('你想主動找小莉');
    });
    it('完全沒聊過：開個頭', () => {
        expect(buildManualNudgeHint(base)).toContain('自然地開個頭');
    });
    it('時間感知「不知道」：沒有「現在是」，也不說隔了多久', () => {
        const none = { ...base, timeStr: '', level: 'none' as const };
        const follow = buildManualNudgeHint({ ...none, lastCharMessageAt: 10 * HOUR - 5 * MIN, lastUserMessageAt: 9 * HOUR });
        expect(follow).not.toContain('現在是');
        expect(follow).toContain('你剛傳了訊息，小莉還沒回');
        expect(follow).not.toContain('分鐘');
        const away = buildManualNudgeHint({ ...none, lastCharMessageAt: 5 * HOUR, lastUserMessageAt: 4 * HOUR });
        expect(away).not.toContain('沒有找你說話');
        expect(away).toContain('你想主動找小莉');
        expect(away.startsWith('[系統提示（非小莉發言）: 你上一則訊息之後')).toBe(true);
    });
    it('時間感知「粗略」：不滿一天不說，滿一天只說幾天', () => {
        const coarse = { ...base, timeStr: '2026年10月8日 週四 上午', level: 'coarse' as const };
        const hours = buildManualNudgeHint({ ...coarse, lastCharMessageAt: 5 * HOUR, lastUserMessageAt: 4 * HOUR });
        expect(hours).toContain('現在是 2026年10月8日 週四 上午。');
        expect(hours).not.toContain('沒有找你說話');
        const days = buildManualNudgeHint({ ...coarse, now: 80 * HOUR, lastCharMessageAt: 5 * HOUR, lastUserMessageAt: 4 * HOUR });
        expect(days).toContain('小莉已經 3天沒有找你說話了');
        const follow = buildManualNudgeHint({ ...coarse, lastCharMessageAt: 10 * HOUR - 5 * MIN });
        expect(follow).toContain('你剛傳了訊息，小莉還沒回');
    });
});

describe('proactiveDueLabel（下一次主動消息：你這邊＋TA 那邊）', () => {
    it('沒設角色時區、或兩邊鐘面一樣：只寫一個', async () => {
        const { proactiveDueLabel } = await import('./proactiveTiming');
        const now = new Date(2026, 11, 2, 12, 0).getTime();
        const due = new Date(2026, 11, 2, 20, 4).getTime();
        expect(proactiveDueLabel(due, undefined, now)).toBe('20:04');
        expect(proactiveDueLabel(due, 'Not/AZone', now)).toBe('20:04');
        expect(proactiveDueLabel(new Date(2026, 11, 3, 7, 4).getTime(), undefined, now)).toBe('12/3 07:04');
    });
    it('角色在別的時區：括號補 TA 那邊幾點，跨日也寫日期', async () => {
        const { proactiveDueLabel } = await import('./proactiveTiming');
        const now = Date.UTC(2026, 11, 2, 4, 0);
        const due = Date.UTC(2026, 11, 2, 23, 4); // 東京是 12/3 08:04
        const label = proactiveDueLabel(due, 'Asia/Tokyo', now);
        expect(label).toMatch(/（TA 那邊 12\/3 08:04）$/);
    });
});
