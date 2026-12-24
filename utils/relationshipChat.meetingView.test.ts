/**
 * 角色之間說話時讀的「你跟用戶最近聊的」：見面那段跟私聊、電話讀的是同一份（prepareMeetingHistory，2026-12-24）。
 * 完結又整理進宮殿的那場收成總覽＋最後幾輪，不再整串原文都給（不然角色私聊看到的見面比見面本身還多）。
 */
import { describe, expect, it } from 'vitest';
import { DB } from './db';
import { speakerCloudBase } from './relationshipChat';
import type { DateStory } from '../types';

describe('角色私聊讀你的私聊：見面照 prepareMeetingHistory', () => {
    it('完結又整理過的那場收成總覽，私聊那句照舊', async () => {
        const char = { id: 'rmv-a', name: '凱恩' } as any;
        await DB.saveDateStory({
            id: 'rmv-s1', charId: char.id, status: 'completed', title: '海邊', createdAt: 1, updatedAt: 1,
            finalSummary: { text: '兩人在海邊散步，聊到小時候。', createdAt: 1 },
            palaceExtractedThroughId: Number.MAX_SAFE_INTEGER,
        } as unknown as DateStory);
        for (let i = 0; i < 12; i++) {
            await DB.saveMessage({
                charId: char.id, role: i % 2 === 0 ? 'user' : 'assistant', type: 'text', content: `見面第${i}則`,
                timestamp: 1_000 + i, metadata: { source: 'date', dateStoryId: 'rmv-s1' },
            } as any);
        }
        await DB.saveMessage({ charId: char.id, role: 'user', type: 'text', content: '回到私聊', timestamp: 2_000 } as any);

        const { recent } = await speakerCloudBase(char, { name: '小雨' } as any);
        expect(recent).toContain('見面「海邊」前面的經過');
        expect(recent).toContain('兩人在海邊散步');
        expect(recent).not.toContain('見面第0則');
        expect(recent).toContain('見面第11則');
        expect(recent.trim().split('\n').pop()).toBe('小雨: 回到私聊');
    });
});
