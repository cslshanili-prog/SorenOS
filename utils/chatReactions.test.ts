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

import { extractReactTags, pickReactTarget, planCharReactions } from './chatReactions';
import { REACT_TAG_RE } from './reactTagParse';
import { stripReactTags } from './sanitize';

describe('角色的 [[REACT|…]]（第 2 批）', () => {
    it('剝掉標籤、認出表情和指定那則', () => {
        const r = extractReactTags('[[REACT|😂]]\n哈哈你很煩欸\n[[REACT｜❤️｜今天好累]]');
        expect(r.cleanedText).toBe('哈哈你很煩欸');
        expect(r.reacts).toEqual([{ emoji: '😂' }, { emoji: '❤️', quote: '今天好累' }]);
    });
    it('寫法容錯：ACTION 前綴、冒號、中文別名；表情不合格的丟掉', () => {
        const r = extractReactTags('[[ACTION:REACT:👍]] 好 [[反應|好好笑]] [[按表情|🥺|「你在嗎」]]');
        expect(r.reacts).toEqual([{ emoji: '👍' }, { emoji: '🥺', quote: '你在嗎' }]);
        expect(r.cleanedText).not.toMatch(/REACT|反應|按表情/);
    });
    it('沒有標籤時原樣回去', () => {
        expect(extractReactTags('  你好\n')).toEqual({ cleanedText: '  你好\n', reacts: [] });
    });
    it('一輪最多三個', () => {
        expect(extractReactTags('[[REACT|1️⃣]][[REACT|2️⃣]][[REACT|3️⃣]][[REACT|4️⃣]]').reacts.map(r => r.emoji)).toEqual(['2️⃣', '3️⃣', '4️⃣']);
    });
    const msgs = [
        { id: 1, role: 'user', content: '今天好累喔，加班到現在' },
        { id: 2, role: 'assistant', content: '辛苦了' },
        { id: 3, role: 'user', content: '原文\n%%BILINGUAL%%\n譯文那句' },
        { id: 4, role: 'user', content: '晚安' },
        { id: 5, role: 'assistant', content: '晚安～' },
    ];
    it('沒指定＝你最近那則；指定的照開頭找，雙語兩邊都比；對不上就最近那則', () => {
        expect(pickReactTarget(msgs)).toBe(4);
        expect(pickReactTarget(msgs, '今天好累')).toBe(1);
        expect(pickReactTarget(msgs, '譯文那')).toBe(3);
        expect(pickReactTarget(msgs, '完全沒說過')).toBe(4);
        expect(pickReactTarget([{ id: 9, role: 'assistant', content: 'x' }])).toBeNull();
    });
    it('同一則只留最後一個', () => {
        expect(planCharReactions(msgs, [{ emoji: '😂' }, { emoji: '❤️', quote: '今天好累' }, { emoji: '🥺' }]))
            .toEqual([{ id: 1, emoji: '❤️', pointed: true }, { id: 4, emoji: '🥺', pointed: false }]);
    });
    it('兜底剝除漏到氣泡的標籤；worker 正則跟客戶端同一條', () => {
        expect(stripReactTags('好[[REACT|❤️]]喔')).toBe('好喔');
        expect(new RegExp(REACT_TAG_RE.source, REACT_TAG_RE.flags).test('[[REACT|❤️|晚安]]')).toBe(true);
    });
});
