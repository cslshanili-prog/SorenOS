import { describe, expect, it } from 'vitest';
import type { Message } from '../types';
import {
    archiveSummariesFor, buildPlayRecapPrompt, centralSegments, cleanRecapText, fitSegments, isPlayRecap,
    pendingSegmentsFor, playRecapApplies, playRecapAutoOn, recapsOf, recapThrough,
} from './storyPlayMemory';
import { buildStoryMirrorBoundaryInstruction, formatMessageForPrompt } from './messageFormat';

const seg = (id: number, role: 'user' | 'assistant', content = `第 ${id} 段`, meta: Record<string, unknown> = {}): Message =>
    ({ id, charId: 'story-theater:t1', role, type: 'text', content, timestamp: id, metadata: { source: 'story_theater', theaterId: 't1', ...meta } }) as Message;
const recap = (id: number, through: number, theaterId = 't1'): Message =>
    ({ id, charId: 'c1', role: 'assistant', type: 'text', content: `筆記 ${id}`, timestamp: id, metadata: { source: 'story_theater_memory', theaterId, theaterTitle: '雨夜', theaterPlayRecap: true, theaterRecapThrough: through } }) as Message;

describe('演後筆記：寫到哪、還有哪些沒寫', () => {
    it('只認這齣戲的筆記，寫到哪照最後那則', () => {
        const mine = [recap(10, 4), recap(11, 9), recap(12, 99, 'other'), { ...recap(13, 50), metadata: { source: 'story_theater_memory', theaterId: 't1' } } as Message];
        expect(recapsOf(mine, 't1').map(m => m.id)).toEqual([10, 11]);
        expect(recapThrough(mine, 't1')).toBe(9);
        expect(recapThrough([], 't1')).toBe(0);
        expect(isPlayRecap(mine[3])).toBe(false);
    });
    it('只算他在場的段落；沒記在場名單的當全員在場', () => {
        const central = centralSegments([
            seg(3, 'assistant'), seg(1, 'user'), seg(2, 'assistant', '', {}),
            seg(4, 'assistant', '他不在', { theaterOnStage: ['c2'] }), seg(5, 'user', '回來了', { theaterOnStage: ['c1', 'c2'] }),
            { ...seg(6, 'assistant'), metadata: { source: 'story_theater_memory' } } as Message,
        ]);
        expect(central.map(m => m.id)).toEqual([1, 3, 4, 5]);
        expect(pendingSegmentsFor(central, 'c1', 0).map(m => m.id)).toEqual([1, 3, 5]);
        expect(pendingSegmentsFor(central, 'c1', 3).map(m => m.id)).toEqual([5]);
    });
    it('原文太長留最新的，略過的那段找事件盒摘要', () => {
        const segs = [seg(1, 'user', 'a'.repeat(10)), seg(2, 'assistant', 'b'.repeat(10)), seg(3, 'assistant', 'c'.repeat(10))];
        const { kept, dropped } = fitSegments(segs, 25);
        expect(kept.map(m => m.id)).toEqual([2, 3]);
        expect(dropped.map(m => m.id)).toEqual([1]);
        expect(fitSegments([seg(1, 'user', 'x'.repeat(99))], 10).kept.map(m => m.id)).toEqual([1]);
        const archives = [
            { id: 'a', strategy: 'summary', fromMessageId: 1, toMessageId: 1, messageCount: 1, summary: '前情', createdAt: 0 },
            { id: 'b', strategy: 'vector', fromMessageId: 1, toMessageId: 1, messageCount: 1, createdAt: 0 },
            { id: 'c', strategy: 'summary', fromMessageId: 2, toMessageId: 3, messageCount: 2, summary: '後來', createdAt: 0 },
        ] as any;
        expect(archiveSummariesFor(archives, dropped)).toEqual(['前情']);
        expect(archiveSummariesFor(archives, [])).toEqual([]);
    });
});

describe('開關與適用', () => {
    it('只有虛構劇場；自動沒設＝開', () => {
        expect(playRecapApplies({ writesToCharacterMemory: false })).toBe(true);
        expect(playRecapApplies({ writesToCharacterMemory: true })).toBe(false);
        expect(playRecapAutoOn({})).toBe(true);
        expect(playRecapAutoOn({ playMemoryAuto: false })).toBe(false);
    });
});

describe('提示詞', () => {
    it('記成一起演的戲、標出誰寫的、接著上一則', () => {
        const p = buildPlayRecapPrompt({
            actorName: '小林', title: '雨夜', premise: '民國偵探', userName: 'Liora', youPlayed: ['女記者'], coStars: ['阿澤'],
            previousRecap: '上次演到碼頭', earlierSummaries: ['開場在警局'],
            segments: [{ role: 'user', content: '我推開門', writer: '女記者' }, { role: 'assistant', content: '阿澤遞出傘' }],
        });
        expect(p.system).toContain('一起演了一齣虛構的戲《雨夜》');
        expect(p.system).toContain('這次在戲裡是：女記者');
        expect(p.system).toContain('同台的還有：阿澤');
        expect(p.system).toContain('不能寫成現實裡真的發生過');
        expect(p.user).toContain('【你上次寫的筆記】\n上次演到碼頭');
        expect(p.user).toContain('【更早演過的部分（摘要）】\n開場在警局');
        expect(p.user).toContain('〔女記者寫〕我推開門\n\n〔正文〕阿澤遞出傘');
    });
    it('旁觀：你在旁邊當作者', () => {
        const p = buildPlayRecapPrompt({ actorName: '小林', title: '', premise: '', userName: 'Liora', youPlayed: [], coStars: [], earlierSummaries: [], segments: [] });
        expect(p.system).toContain('「Liora」這次沒有上場');
        expect(p.system).not.toContain('同台');
    });
    it('剝掉包裝', () => {
        expect(cleanRecapText('「今天演得好累」')).toBe('今天演得好累');
        expect(cleanRecapText('演後筆記：好玩')).toBe('好玩');
        expect(cleanRecapText('「演後筆記：好玩」')).toBe('好玩');
        expect(cleanRecapText('  普通  ')).toBe('普通');
    });
});

describe('進記憶時的標法', () => {
    it('筆記標成角色自己的、但寫明戲是演的；也觸發人稱邊界', () => {
        const line = formatMessageForPrompt(recap(10, 4), '小林', 'Liora');
        expect(line).toBe('[小林]: 〔一起演過的戲《雨夜》：小林演完自己記下的筆記；戲裡的情節、身份、關係都是演的，不是真的發生過〕筆記 10');
        expect(buildStoryMirrorBoundaryInstruction(line, '小林')).toContain('只能記成「我們一起演了一齣戲」');
    });
});
