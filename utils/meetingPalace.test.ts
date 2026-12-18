import { describe, expect, it } from 'vitest';
import type { DateStory, Message } from '../types';
import { handledByMeetingPalace } from './meetingCastMeta';
import { meetingPalaceIntro, meetingPalaceLineOf, meetingStoryMessages, meetingWitnesses, planMeetingPalace } from './meetingPalace';
import { isRedoEligible } from './memoryPalace/redo';
import type { MemoryNode } from './memoryPalace/types';

const story = (over: Partial<DateStory> = {}): DateStory => ({
    id: 's1', charId: 'host', title: '河堤散步', status: 'completed', createdAt: 0, updatedAt: 0, cast: ['host', 'g1', 'g2'], ...over,
} as DateStory);

const row = (id: number, role: 'user' | 'assistant', content: string, stage?: string[], extra: Record<string, unknown> = {}): Message => ({
    id, charId: 'host', role, type: 'text', content, timestamp: 1_700_000_000_000 + id * 60_000,
    metadata: { source: 'date', dateStoryId: 's1', ...(stage ? { dateOnStage: stage } : {}), ...extra },
} as Message);

const names: Record<string, string> = { host: '林知夏', g1: '沈晏', g2: '阿澈' };

describe('好幾個人的見面整理進記憶宮殿：要送哪幾段、替誰寫', () => {
    it('多人那幾段照名單、只有主角那幾段看主角整理過沒有；副本、別場、整理過的都不送', () => {
        const msgs = [
            row(1, 'assistant', '加人之前，主角一個人', undefined),
            row(2, 'user', '主角整理過的', undefined),
            row(3, 'assistant', '三個人都在', ['host', 'g1', 'g2']),
            row(4, 'assistant', '主角先走了', ['g1', 'g2']),
            row(5, 'assistant', '只有阿澈', ['g2']),
            row(6, 'assistant', '別場', ['host', 'g1'], { dateStoryId: 'other' }),
            { ...row(7, 'assistant', '副本', ['host']), metadata: { source: 'date_mirror', dateStoryId: 's1', dateCentralId: 3 } } as Message,
        ];
        const plan = planMeetingPalace({ story: story(), messages: msgs, candidateIds: ['host', 'g1'], hostProcessed: id => id === 2 });
        expect(plan.fresh.map(m => m.id)).toEqual([1, 2, 3, 4, 5]);
        // 只有阿澈看到的那段：阿澈沒開宮殿，沒人要寫
        expect(plan.messages.map(m => m.id)).toEqual([1, 3, 4]);
        expect(plan.hostOnlyIds).toEqual([1]);
        expect(plan.ownerIds).toEqual(['host', 'g1']);
    });

    it('整理到哪記在故事上：之前的不再送；主角沒開宮殿時只有主角那幾段不送', () => {
        const msgs = [row(1, 'assistant', '主角一個人'), row(2, 'assistant', '兩個人', ['host', 'g1'])];
        const plan = planMeetingPalace({ story: story({ palaceExtractedThroughId: 1 }), messages: msgs, candidateIds: ['g1'], hostProcessed: () => false });
        expect(plan.messages.map(m => m.id)).toEqual([2]);
        expect(plan.ownerIds).toEqual(['g1']);
        const none = planMeetingPalace({ story: story(), messages: [row(1, 'assistant', '主角一個人')], candidateIds: ['g1'], hostProcessed: () => false });
        expect(none.messages).toEqual([]);
        expect(none.ownerIds).toEqual([]);
        expect(none.fresh.map(m => m.id)).toEqual([1]);
    });

    it('誰看到了：有名單照名單，沒有＝只有主角', () => {
        expect(meetingWitnesses(row(1, 'assistant', 'x', ['g1']), story())).toEqual(['g1']);
        expect(meetingWitnesses(row(1, 'assistant', 'x'), story())).toEqual(['host']);
        expect(meetingStoryMessages([row(2, 'assistant', 'b'), row(1, 'user', 'a')], story()).map(m => m.id)).toEqual([1, 2]);
    });

    it('一則印成「誰: 〔這段在場…〕內容」：不在場的人寫出來', () => {
        const lineOf = meetingPalaceLineOf({ story: story(), hostName: '林知夏', userName: '小雨', ownerIds: ['host', 'g1'], nameOf: id => names[id] });
        expect(lineOf(row(3, 'assistant', '大家一起笑了', ['host', 'g1']))).toBe('見面正文: 大家一起笑了');
        expect(lineOf(row(4, 'assistant', '他們兩個留下來', ['g1', 'g2']))).toBe('見面正文: 〔這段在場：沈晏、阿澈；林知夏不在場〕他們兩個留下來');
        expect(lineOf(row(5, 'user', '我也走了吧', ['g1']))).toBe('小雨: 〔這段在場：沈晏；林知夏不在場〕我也走了吧');
        expect(lineOf(row(1, 'assistant', '只有主角'))).toBe('見面正文: 〔這段在場：林知夏；沈晏不在場〕只有主角');
    });

    it('開頭交代在場的人與不在場的規則', () => {
        const intro = meetingPalaceIntro({ title: '河堤散步', names: ['林知夏', '沈晏'], userName: '小雨' });
        expect(intro).toContain('見面《河堤散步》');
        expect(intro).toContain('小雨（用戶）也在');
        expect(intro).toContain('在場過的角色：林知夏、沈晏');
        expect(intro).toContain('名單外的人不在場');
    });
});

describe('各自那條線不再寫一次', () => {
    it('多人那幾段（正本、副本）交給見面那條；一對一、聽來的照舊', () => {
        expect(handledByMeetingPalace(row(1, 'assistant', 'x', ['host', 'g1']))).toBe(true);
        expect(handledByMeetingPalace({ metadata: { source: 'date_mirror', dateCentralId: 1 } })).toBe(true);
        expect(handledByMeetingPalace({ metadata: { source: 'date_mirror', dateHearsay: true } })).toBe(false);
        expect(handledByMeetingPalace(row(1, 'assistant', 'x'))).toBe(false);
        expect(handledByMeetingPalace({ metadata: { source: 'chat' } })).toBe(false);
    });

    it('一次替每個人寫的記憶，照新寫法重整一段不碰', () => {
        const base = { id: 'm1', charId: 'host', content: 'x', room: 'living_room', tags: [], importance: 5, mood: 'neutral', createdAt: 0, lastAccessedAt: 0, accessCount: 0, embedded: true } as unknown as MemoryNode;
        expect(isRedoEligible({ ...base, source: { kind: 'date', refId: 's1' } })).toBe(true);
        expect(isRedoEligible({ ...base, source: { kind: 'date', refId: 's1', cast: ['host', 'g1'] } })).toBe(false);
    });
});
