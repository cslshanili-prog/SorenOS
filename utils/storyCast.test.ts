import { describe, expect, it } from 'vitest';
import type { Message } from '../types';
import {
    applyCastTags, buildCastNote, castChangeNote, castMarkerFor, extractCastTags, lastRecordedOnStage,
    missedSegments, offstageFor, onStageIds, trailingMissed, rosterAfterMessage, lastRosterAfter, castChangeOf, castChangeLabel, undoCastChange,
} from './storyCast';
import { formatStoryHistoryText, normalizeStoryTheater } from './storyTheater';

const cast = [
    { id: 'a', name: '阿澈', aliases: ['澈哥'] },
    { id: 'b', name: '小林' },
    { id: 'c', name: '沈硯' },
];
const names = new Map(cast.map(c => [c.id, c.name]));
const msg = (id: number, role: 'user' | 'assistant', content: string, onStage?: string[]): Message => ({
    id, role, content, type: 'text', charId: 'story-theater:x', timestamp: id,
    metadata: onStage ? { theaterOnStage: onStage } : {},
} as unknown as Message);

describe('在場名單', () => {
    it('沒有 offstageIds＝全員；全被標成不在＝全員', () => {
        expect(onStageIds({ characterIds: ['a', 'b'] })).toEqual(['a', 'b']);
        expect(onStageIds({ characterIds: ['a', 'b'], offstageIds: ['b'] })).toEqual(['a']);
        expect(onStageIds({ characterIds: ['a', 'b'], offstageIds: ['a', 'b'] })).toEqual(['a', 'b']);
        expect(offstageFor(['a', 'b', 'c'], ['c'])).toEqual(['a', 'b']);
    });
    it('normalize 只留演員裡的 id、預設值不寫', () => {
        const e = normalizeStoryTheater({ id: 'x', title: 't', characterIds: ['a', 'b'], offstageIds: ['b', 'zz'], castAuto: true, returnKnowledge: 'told' } as any);
        expect(e.offstageIds).toEqual(['b']);
        expect(e.castAuto).toBeUndefined();
        expect(e.returnKnowledge).toBeUndefined();
    });
});

describe('離席／入場標籤', () => {
    it('剝掉、認出名字（可以好幾個）、容錯寫法', () => {
        const r = extractCastTags('小林拿起外套走了。\n[[離席|小林]]\n[[入場｜沈硯、澈哥]]');
        expect(r.cleanedText).toBe('小林拿起外套走了。');
        expect(r.exits).toEqual(['小林']);
        expect(r.enters).toEqual(['沈硯', '澈哥']);
        expect(extractCastTags('[[ACTION:EXIT:小林]]').exits).toEqual(['小林']);
        expect(extractCastTags('普通的 [[其他]] 標籤')).toEqual({ cleanedText: '普通的 [[其他]] 標籤', exits: [], enters: [] });
    });
    it('只認演員、要原本在場才能離開、最後一位不能走、入場只叫回不在的', () => {
        expect(applyCastTags(cast, ['a', 'b', 'c'], { exits: ['小林', '路人'], enters: [] }))
            .toEqual({ onStage: ['a', 'c'], exits: ['b'], enters: [] });
        expect(applyCastTags(cast, ['a'], { exits: ['阿澈'], enters: [] }).onStage).toEqual(['a']);
        expect(applyCastTags(cast, ['a'], { exits: [], enters: ['澈哥', '沈硯'] }))
            .toEqual({ onStage: ['a', 'c'], exits: [], enters: ['c'] });
    });
    it('同一段離開又回來＝沒變', () => {
        expect(applyCastTags(cast, ['a', 'b'], { exits: ['小林'], enters: ['小林'] }))
            .toEqual({ onStage: ['a', 'b'], exits: [], enters: [] });
    });
});

describe('歷史標記與錯過的段落', () => {
    const history = [
        msg(1, 'user', '大家一起吃飯'),
        msg(2, 'assistant', '吃飯中', ['a', 'b', 'c']),
        msg(3, 'user', '小林先走了，剩我們', ['a', 'c']),
        msg(4, 'assistant', '兩人私下談了很多', ['a', 'c']),
        msg(5, 'user', '小林回來了', ['a', 'b', 'c']),
    ];
    it('沒有人離開過的歷史一字不差', () => {
        const old = [msg(1, 'user', '嗨'), msg(2, 'assistant', '嗨～')];
        expect(formatStoryHistoryText(old, '妹妹', { ids: ['a', 'b'], names }))
            .toBe(formatStoryHistoryText(old, '妹妹'));
    });
    it('名單變了的地方插一行', () => {
        const text = formatStoryHistoryText(history, '妹妹', { ids: ['a', 'b', 'c'], names });
        expect(text).toContain('〔這一段起在場的角色：「阿澈」「沈硯」；不在場：「小林」〕\n[妹妹給出的推進（用戶側）]\n小林先走了');
        expect(text).toContain('〔這一段起在場的角色：「阿澈」「小林」「沈硯」〕\n[妹妹給出的推進（用戶側）]\n小林回來了');
        expect(text.match(/〔/g)).toHaveLength(2);
        expect(castMarkerFor(undefined, undefined, ['a'], names)).toBe('');
    });
    it('誰錯過了什麼', () => {
        const missed = missedSegments(history, ['a', 'b', 'c']);
        expect([...missed.keys()]).toEqual(['b']);
        expect(missed.get('b')!.map(m => m.id)).toEqual([3, 4]);
        expect(trailingMissed(history.slice(0, 4), 'b').map(m => m.id)).toEqual([3, 4]);
        expect(trailingMissed(history, 'b')).toEqual([]);
        expect(lastRecordedOnStage(history)).toEqual(['a', 'b', 'c']);
    });
    it('提示詞段：全員在場又沒人錯過＝空；有人不在、有人錯過寫清楚；told／gist 兩種', () => {
        expect(buildCastNote({ cast, onStage: ['a', 'b', 'c'], history: history.slice(0, 2), knowledge: 'told', teachTags: false })).toBe('');
        const away = buildCastNote({ cast, onStage: ['a', 'c'], history: history.slice(0, 4), knowledge: 'told', teachTags: true });
        expect(away).toContain('現在不在場：「小林」');
        expect(away).toContain('[[離席|名字]]');
        const back = buildCastNote({ cast, onStage: ['a', 'b', 'c'], history, knowledge: 'told', teachTags: false });
        expect(back).toContain('「小林」錯過了「小林先走了，剩我們」到「兩人私下談了很多」那 2 段');
        expect(back).toContain('他不知道');
        expect(buildCastNote({ cast, onStage: ['a', 'b', 'c'], history, knowledge: 'gist', teachTags: false })).toContain('大概知道');
    });
    it('手動換人提醒一次', () => {
        expect(castChangeNote(undefined, ['a'], names)).toBe('');
        expect(castChangeNote(['a', 'b'], ['a', 'b'], names)).toBe('');
        expect(castChangeNote(['a', 'b'], ['a', 'c'], names)).toContain('「小林」這一段起不在場');
    });
});

describe('AI 改名單、撤回', () => {
    const change = { before: ['a', 'b', 'c'], after: ['a', 'c'], exits: ['b'], enters: [] };
    const m = (meta: Record<string, unknown>) => ({ metadata: meta }) as unknown as Message;
    it('寫完之後的名單：改過照改過、撤回了照這一段記的', () => {
        expect(rosterAfterMessage(m({ theaterOnStage: ['a', 'b', 'c'], theaterCastChange: change }))).toEqual(['a', 'c']);
        expect(rosterAfterMessage(m({ theaterOnStage: ['a', 'b', 'c'], theaterCastChange: { ...change, undone: true } }))).toEqual(['a', 'b', 'c']);
        expect(lastRosterAfter([m({ theaterOnStage: ['a'] }), m({})])).toEqual(['a']);
        expect(castChangeOf(m({ theaterCastChange: 'x' }))).toBeUndefined();
    });
    it('小字、撤回', () => {
        expect(castChangeLabel({ ...change, enters: ['c'] }, names)).toBe('小林離席了，沈硯到場了');
        expect(undoCastChange(['a', 'b', 'c'], ['a', 'c'], change)).toEqual(['a', 'b', 'c']);
        expect(undoCastChange(['a', 'b'], ['b'], { before: ['a'], after: ['b'], exits: [], enters: ['b'] })).toEqual(['b']);
    });
});
