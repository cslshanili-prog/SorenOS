import { describe, expect, it, vi } from 'vitest';
import type { CharacterProfile, DateStory, DateStoryTime } from '../types';

// 見面的時間讀不懂（壞資料、舊版本留下的欄位）：makeDateClock 丟例外
vi.mock('./dateStoryTime', async (importOriginal) => {
    const actual = await importOriginal<typeof import('./dateStoryTime')>();
    return {
        ...actual,
        makeDateClock: (...args: Parameters<typeof actual.makeDateClock>) => {
            if ((args[1] as DateStory | undefined)?.id === 'broken') throw new Error('壞掉的見面時間');
            return actual.makeDateClock(...args);
        },
    };
});

const { makeLineMemoryTime } = await import('./lineStoryTime');
const { makeChatClock } = await import('./dateStoryTime');

// Liora 2026-12-31：自訂時間的私聊整理進宮殿成了現實那天——一場見面讀不懂不能讓整條線的時鐘不見
const R = new Date(2026, 11, 26, 22, 10).getTime();
const chatTime: DateStoryTime = { source: 'custom', flow: 'flowing', customStart: '2026-12-02T22:10', anchorAt: R };
const char = { id: 'c1', name: 'Julian', avatar: '', description: '', systemPrompt: '', memories: [], chatTime } as unknown as CharacterProfile;
const story = (id: string): DateStory => ({
    id, charId: 'c1', status: 'completed', createdAt: R - 3_600_000, updatedAt: R - 3_600_000,
    time: { source: 'custom', flow: 'flowing', customStart: '2026-11-20T09:00', anchorAt: R - 3_600_000 },
}) as DateStory;

describe('一場見面的時間讀不懂', () => {
    it('私聊的時鐘照樣在，那場見面的話照私聊的時鐘', () => {
        const line = makeLineMemoryTime(char, [story('broken'), story('ok')], R);
        expect(line).toBeTruthy();
        const chat = makeChatClock(char, R)!;
        const m = { timestamp: R - 60_000 };
        // 私聊那則照私聊的時鐘（不是現實）
        expect(line!.at(m)).not.toBe(m.timestamp);
        expect(new Date(line!.at(m)).getDate()).toBe(new Date(chat.map(m.timestamp)).getDate());
        // 讀不懂的那場跟著私聊；讀得懂的那場照它自己的
        const inBroken = { timestamp: R - 60_000, metadata: { source: 'date', dateStoryId: 'broken' } };
        const inOk = { timestamp: R - 60_000, metadata: { source: 'date', dateStoryId: 'ok' } };
        expect(line!.at(inBroken)).toBe(line!.at(m));
        expect(new Date(line!.at(inOk)).getDate()).toBe(20);
    });
});
