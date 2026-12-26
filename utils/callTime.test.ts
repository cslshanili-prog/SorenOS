import { afterEach, describe, expect, it, vi } from 'vitest';
import type { CharacterProfile, UserProfile, WorldTimeline } from '../types';
import { buildCallPromptParts, buildCallTimeContext } from './callPrompt';
import { callInputStamp, callPromptTimeOptions, callTimeOf } from './callTime';
import { setWorldRegistry } from './charNameRegistry';
import { RealtimeContextManager } from './realtimeContext';

// 電話跟著私聊的時鐘（plans/time-system.md）：照現實的角色一字不差；設了時間的照私聊的時鐘

const REAL = new Date(2026, 11, 25, 18, 5).getTime(); // 現實：聖誕節傍晚
const CUSTOM_START = '2026-12-05T20:45';

const baseChar = (over: Partial<CharacterProfile> = {}): CharacterProfile => ({ id: 'c1', name: '阿澈', ...over } as CharacterProfile);
const customChar = (over: Partial<CharacterProfile> = {}) => baseChar({
    chatTime: { source: 'custom', customStart: CUSTOM_START, flow: 'flowing', anchorAt: REAL } as CharacterProfile['chatTime'],
    ...over,
});

/** 改之前 buildCallPromptParts 裡那兩行的原樣 */
const legacyTimeContext = (tz?: string): string => {
    const time = RealtimeContextManager.getTimeContext(tz);
    const specialDates = RealtimeContextManager.checkSpecialDates(tz);
    return [
        `【當前時間】${time.dateStr} ${time.dayOfWeek} ${time.timeOfDay} ${time.timeStr}`,
        specialDates.length ? `【今日特殊】${specialDates.join('、')}` : '',
    ].filter(Boolean).join('\n');
};

afterEach(() => {
    vi.useRealTimers();
    setWorldRegistry([]);
});

describe('照現實走的角色：一字不差', () => {
    it('【當前時間】【今日特殊】跟以前一樣', () => {
        vi.useFakeTimers({ toFake: ['Date'] });
        vi.setSystemTime(REAL);
        const t = callTimeOf(baseChar());
        expect(t.clock).toBeNull();
        expect(buildCallTimeContext(t.tz, callPromptTimeOptions(t))).toBe(legacyTimeContext());
        expect(buildCallTimeContext(t.tz, callPromptTimeOptions(t))).toContain('【今日特殊】聖誕節');
        const before = buildCallPromptParts('小星', '阿澈', 'CORE', undefined, 'voice', undefined);
        const after = buildCallPromptParts('小星', '阿澈', 'CORE', undefined, 'voice', undefined, undefined, callPromptTimeOptions(t));
        expect(after.text).toBe(before.text);
    });
    it('現場這句的時間戳照舊寫法', () => {
        vi.useFakeTimers({ toFake: ['Date'] });
        vi.setSystemTime(REAL);
        expect(callInputStamp(callTimeOf(baseChar()))).toBe(`[${new Date(REAL).toLocaleString('zh-CN')}] `);
    });
});

describe('私聊設了時間：電話照私聊的時鐘', () => {
    it('【當前時間】是故事裡的時刻，不報現實的節日', () => {
        const t = callTimeOf(customChar(), REAL);
        expect(t.clock?.custom).toBe(true);
        const text = buildCallTimeContext(t.tz, callPromptTimeOptions(t));
        expect(text).toBe('【當前時間】2026年12月5日 週六 晚上 20:45');
        expect(text).not.toContain('聖誕節');
    });
    it('現場這句的時間戳跟歷史同一種寫法、照故事時間', () => {
        expect(callInputStamp(callTimeOf(customChar(), REAL))).toBe('[2026-12-05 20:45] ');
    });
    it('時間停著：不標時間戳（歷史也不標）', () => {
        const t = callTimeOf(customChar({ chatTime: { source: 'custom', customStart: CUSTOM_START, flow: 'frozen', anchorAt: REAL } as CharacterProfile['chatTime'] }), REAL);
        expect(t.clock?.frozen).toBe(true);
        expect(callInputStamp(t)).toBe('');
        expect(buildCallTimeContext(t.tz, callPromptTimeOptions(t))).toContain('2026年12月5日');
    });
});

describe('時間感知三檔', () => {
    it('不知道：不報時間、不標時間戳，段裡也沒有時間那段', () => {
        const t = callTimeOf(customChar({ timeAwareness: 'none' } as Partial<CharacterProfile>), REAL);
        expect(t.level).toBe('none');
        expect(callInputStamp(t)).toBe('');
        expect(buildCallTimeContext(t.tz, callPromptTimeOptions(t))).toBe('');
        const parts = buildCallPromptParts('小星', '阿澈', 'CORE', undefined, 'voice', undefined, undefined, callPromptTimeOptions(t));
        expect(parts.segments.time).toBe('');
        expect(parts.text).not.toContain('【當前時間】');
        expect(parts.text.startsWith('CORE\n\n你是阿澈')).toBe(true);
    });
    it('粗略：只有日期和早中晚，時間戳只標日期', () => {
        const t = callTimeOf(customChar({ timeAwareness: 'coarse' } as Partial<CharacterProfile>), REAL);
        expect(buildCallTimeContext(t.tz, callPromptTimeOptions(t))).toBe('【當前時間】2026年12月5日 週六 晚上');
        expect(callInputStamp(t)).toBe('[2026-12-05] ');
    });
});

describe('架空曆法的世界', () => {
    const tl: WorldTimeline = { epochLabel: '第三紀元 {年} 年', anchorReal: '2026-11-17', anchorWorld: '3019-03-25' };
    it('日期照世界的寫，不報現實的節日', () => {
        setWorldRegistry([{ id: 'w1', timeline: tl }]);
        const t = callTimeOf(baseChar({ groupId: 'w1' } as Partial<CharacterProfile>), REAL);
        const text = buildCallTimeContext(t.tz, callPromptTimeOptions(t));
        expect(text.startsWith('【當前時間】第三紀元 3019 年')).toBe(true);
        expect(text).not.toContain('2026');
        expect(text).not.toContain('聖誕節');
        expect(callInputStamp(t).startsWith('[3019-')).toBe(true);
    });
});

describe('電話的歷史與現場這句（buildCallHistoryMessages）', () => {
    it('記錄的時間戳、現場這句、隔了多久都照私聊的時鐘', async () => {
        vi.useFakeTimers({ toFake: ['Date'] });
        vi.setSystemTime(REAL);
        const { DB } = await import('./db');
        const { buildCallHistoryMessages } = await import('./callRequest');
        const char = customChar({ id: 'call-clock-1' });
        await DB.saveMessage({ charId: char.id, role: 'user', type: 'text', content: '晚點打給你', timestamp: REAL - 3 * 3600_000 } as any);
        await DB.saveMessage({ charId: char.id, role: 'assistant', type: 'text', content: '好', timestamp: REAL - 3 * 3600_000 + 60_000 } as any);
        const msgs = await buildCallHistoryMessages(char, { name: '小星' } as UserProfile, '喂？');
        const all = msgs.map(m => String(m.content)).join('\n');
        expect(all).toContain('2026-12-05 17:45');
        expect(all).not.toContain('2026-12-25');
        const last = String(msgs[msgs.length - 1].content);
        expect(last.startsWith('[2026-12-05 20:45] [通話] 喂？')).toBe(true);
        expect(last).toContain('距離上一條消息: 2 小時');
    });
    it('照現實的角色：現場這句照舊、隔多久照現實', async () => {
        vi.useFakeTimers({ toFake: ['Date'] });
        vi.setSystemTime(REAL);
        const { DB } = await import('./db');
        const { buildCallHistoryMessages } = await import('./callRequest');
        const char = baseChar({ id: 'call-clock-2' });
        await DB.saveMessage({ charId: char.id, role: 'user', type: 'text', content: '晚點打給你', timestamp: REAL - 3 * 3600_000 } as any);
        const msgs = await buildCallHistoryMessages(char, { name: '小星' } as UserProfile, '喂？');
        const last = String(msgs[msgs.length - 1].content);
        expect(last.startsWith(`[${new Date(REAL).toLocaleString('zh-CN')}] [通話] 喂？`)).toBe(true);
        expect(last).toContain('距離上一條消息: 3 小時');
    });
});

describe('電話整串（buildCallRequest）', () => {
    it('系統段的「現在是」和【當前時間】都照私聊的時鐘', async () => {
        vi.useFakeTimers({ toFake: ['Date'] });
        vi.setSystemTime(REAL);
        const { buildCallRequest } = await import('./callRequest');
        const char = customChar({ id: 'call-clock-3' });
        const req = await buildCallRequest({ char, userProfile: { name: '小星' } as UserProfile, input: '喂？', callMode: 'voice' });
        expect(req.systemPrompt).toContain('現在是 2026年12月5日 週六 晚上 20:45');
        expect(req.systemPrompt).toContain('【當前時間】2026年12月5日 週六 晚上 20:45');
        expect(req.systemPrompt).toContain('這是故事裡的時間，跟現實不同');
        expect(req.systemPrompt).not.toContain('2026年12月25日');
        expect(req.systemPrompt).not.toContain('聖誕節');
    });
    it('照現實的角色：系統段照現實', async () => {
        vi.useFakeTimers({ toFake: ['Date'] });
        vi.setSystemTime(REAL);
        const { buildCallRequest } = await import('./callRequest');
        const req = await buildCallRequest({ char: baseChar({ id: 'call-clock-4' }), userProfile: { name: '小星' } as UserProfile, input: '喂？', callMode: 'voice' });
        expect(req.systemPrompt).toContain(legacyTimeContext());
        expect(req.systemPrompt).toContain('現在是 2026年12月25日');
        expect(req.systemPrompt).not.toContain('這是故事裡的時間');
    });
});
