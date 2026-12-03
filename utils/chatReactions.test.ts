import { describe, expect, it } from 'vitest';
import {
    appendReactionNote,
    normalizeReactionEmoji,
    pushRecent,
    reactionHistoryNote,
    reactionsOf,
    setReaction,
    stripLeakedReactionNotes,
    toggleReaction,
    withReactions,
} from './chatReactions';

describe('normalizeReactionEmoji', () => {
    it('收一個表情，含 ZWJ、變體、膚色、國旗', () => {
        expect(normalizeReactionEmoji(' ❤️ ')).toBe('❤️');
        expect(normalizeReactionEmoji('❤️‍🔥')).toBe('❤️‍🔥');
        expect(normalizeReactionEmoji('👍🏽')).toBe('👍🏽');
        expect(normalizeReactionEmoji('🇹🇼')).toBe('🇹🇼');
        expect(normalizeReactionEmoji('👨‍👩‍👧')).toBe('👨‍👩‍👧');
    });
    it('兩個以上、空的、不是字串都不收', () => {
        expect(normalizeReactionEmoji('❤️😂')).toBe('');
        expect(normalizeReactionEmoji('')).toBe('');
        expect(normalizeReactionEmoji('   ')).toBe('');
        expect(normalizeReactionEmoji(undefined)).toBe('');
        expect(normalizeReactionEmoji('好好笑')).toBe('');
    });
});

describe('toggleReaction／setReaction', () => {
    it('按一下加上、同一個再按收回、別的換掉', () => {
        const a = toggleReaction(undefined, 'user', '❤️', 1);
        expect(a).toEqual({ user: { emoji: '❤️', at: 1 } });
        expect(toggleReaction(a, 'user', '❤️', 2)).toBeUndefined();
        expect(toggleReaction(a, 'user', '😂', 3)).toEqual({ user: { emoji: '😂', at: 3 } });
    });
    it('兩方各自一格，收回一方不動另一方', () => {
        const both = toggleReaction({ char: { emoji: '🔥', at: 1 } }, 'user', '👍', 2);
        expect(both).toEqual({ char: { emoji: '🔥', at: 1 }, user: { emoji: '👍', at: 2 } });
        expect(toggleReaction(both, 'user', '👍', 3)).toEqual({ char: { emoji: '🔥', at: 1 } });
    });
    it('setReaction 同一個不收回、空字串拿掉', () => {
        const a = { char: { emoji: '❤️', at: 1 } };
        expect(setReaction(a, 'char', '❤️', 5)).toEqual(a);
        expect(setReaction(a, 'char', '', 5)).toBeUndefined();
    });
});

describe('reactionsOf／withReactions', () => {
    it('壞資料丟掉', () => {
        expect(reactionsOf({ metadata: { reactions: { user: { emoji: '好多字' } } } })).toBeNull();
        expect(reactionsOf({ metadata: {} })).toBeNull();
        expect(reactionsOf({ metadata: { reactions: { user: { emoji: '❤️' } } } })).toEqual({ user: { emoji: '❤️', at: 0 } });
    });
    it('沒有回應就把欄位拿掉、其他 metadata 留著', () => {
        expect(withReactions({ a: 1, reactions: { user: { emoji: '❤️', at: 1 } } }, undefined)).toEqual({ a: 1 });
        expect(withReactions(undefined, { user: { emoji: '❤️', at: 1 } })).toEqual({ reactions: { user: { emoji: '❤️', at: 1 } } });
    });
});

describe('歷史那一行', () => {
    it('沒有回應時什麼都不加（一字不差）', () => {
        expect(reactionHistoryNote({ metadata: {} }, 'Liora')).toBe('');
        expect(appendReactionNote('原本的話', '')).toBe('原本的話');
    });
    it('你按的、角色按的', () => {
        const m = { metadata: { reactions: { user: { emoji: '❤️', at: 1 }, char: { emoji: '😂', at: 2 } } } };
        expect(reactionHistoryNote(m, 'Liora')).toBe('[反應：Liora對這則按了 ❤️]\n[反應：你對這則按了 😂]');
        expect(reactionHistoryNote({ metadata: { reactions: { user: { emoji: '👍', at: 1 } } } }, '')).toBe('[反應：對方對這則按了 👍]');
    });
    it('只接在字串後面', () => {
        const parts = [{ type: 'text', text: 'x' }];
        expect(appendReactionNote(parts, '[反應：x]')).toBe(parts);
        expect(appendReactionNote('嗨', '[反應：Liora對這則按了 ❤️]')).toBe('嗨\n[反應：Liora對這則按了 ❤️]');
    });
    it('模型照抄的那行剝掉', () => {
        expect(stripLeakedReactionNotes('好啦\n[反應：Liora對這則按了 ❤️]\n下次見')).toBe('好啦\n下次見');
        expect(stripLeakedReactionNotes('[反應: 你對這則按了 😂] 哈哈')).toBe('哈哈');
        expect(stripLeakedReactionNotes('我的反應很快')).toBe('我的反應很快');
    });
});

describe('最近用過', () => {
    it('放最前面、不重複、有上限', () => {
        expect(pushRecent(['😂', '❤️'], '❤️')).toEqual(['❤️', '😂']);
        expect(pushRecent(['a'], '不是表情的一串')).toEqual(['a']);
        expect(pushRecent(['1', '2', '3'], '4', 3)).toEqual(['4', '1', '2']);
    });
});
