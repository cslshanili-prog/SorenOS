import { describe, expect, it } from 'vitest';
import type { CharacterProfile, Message, StoryTheaterEntry } from '../types';
import {
    buildCompanionOpeningTask, buildCompanionStoryEntry, buildJoinRule, buildToStoryRecapPrompt, companionScenarioNote,
    dateToStoryOf, defaultToStoryTitle, extractJoinTags, formatToStoryContent, fromCompanionOf, joinCandidates, joinProposalOf,
    joinProposalPool, meetingSegments, parseToStoryRecap, resolveJoinProposal, stripJoinTags, toStoryTail, toStoryTime,
} from './companionToStory';

const ch = (id: string, extra: Partial<CharacterProfile> = {}): CharacterProfile => ({ id, name: id.toUpperCase(), avatar: '', systemPrompt: '', ...extra } as CharacterProfile);

describe('誰能加進來', () => {
    const me = ch('a', { groupId: 'w1', relationships: [{ targetId: 'c' } as any] });
    const all = [me, ch('b', { groupId: 'w1' }), ch('c'), ch('d'), ch('alt', { altOf: 'a' }), ch('altx', { altOf: 'd' }), ch('bench', { benchedAt: 1 } as any)];
    it('不含自己、小號、下戲的；朋友先、同世界其次', () => {
        expect(joinCandidates(me, all).map(c => c.char.id)).toEqual(['c', 'b', 'd']);
    });
    it('提議名單只給朋友和同世界的', () => {
        expect(joinProposalPool(me, all).map(c => c.id)).toEqual(['c', 'b']);
        expect(buildJoinRule([])).toBe('');
        expect(buildJoinRule([ch('c', { aliases: ['阿西'] })])).toContain('C（又叫 阿西）');
    });
});

describe('[[加入|…]]', () => {
    it('剝標籤、收名字和怎麼來的', () => {
        const r = extractJoinTags('他抬頭。\n[[加入|小林|剛好下班路過]]\n[[加入｜阿哲]]');
        expect(r.cleaned).toBe('他抬頭。');
        expect(r.tags).toEqual([{ name: '小林', how: '剛好下班路過' }, { name: '阿哲' }]);
        expect(stripJoinTags('沒有標籤')).toBe('沒有標籤');
    });
    it('照名單認人，認不出來的丟掉', () => {
        const pool = [ch('x', { name: '小林' } as any), ch('y', { name: '阿哲', aliases: ['哲哥'] } as any)];
        expect(resolveJoinProposal([{ name: '路人' }], pool)).toBeNull();
        expect(resolveJoinProposal([{ name: '哲哥', how: '來接人' }, { name: '小林' }, { name: '阿哲' }], pool))
            .toEqual({ ids: ['y', 'x'], names: ['阿哲', '小林'], how: '來接人' });
    });
});

describe('前情', () => {
    const msgs = [
        { id: 3, role: 'user', type: 'text', content: '我們去河邊吧', metadata: { source: 'date', dateStoryId: 's1' } },
        { id: 1, role: 'assistant', type: 'text', content: '<b>他</b>笑了[[時間|+1小時]]', metadata: { source: 'date', dateStoryId: 's1' } },
        { id: 2, role: 'assistant', type: 'image', content: 'data:x', metadata: { source: 'date', dateStoryId: 's1' } },
        { id: 4, role: 'assistant', type: 'text', content: '別場', metadata: { source: 'date', dateStoryId: 's2' } },
        { id: 5, role: 'assistant', type: 'text', content: '私聊', metadata: { source: 'chat' } },
    ] as unknown as Message[];
    it('只挑這場的文字段落、照順序；原文去掉標籤', () => {
        const seg = meetingSegments(msgs, 's1');
        expect(seg.map(m => m.id)).toEqual([1, 3]);
        expect(toStoryTail(seg, 3, '阿澤', '小米')).toBe('〔阿澤〕他笑了\n\n〔小米〕我們去河邊吧');
        expect(toStoryTail(seg, 0, '阿澤', '小米')).toBe('');
    });
    it('提示詞分兩段、解析兩段；沒照格式整段當場景', () => {
        const p = buildToStoryRecapPrompt({ charName: '阿澤', userName: '小米', joinerNames: ['小林'], how: '路過', segments: [] });
        expect(p.system).toContain('【眼前的場景】');
        expect(p.user).toContain('「小林」怎麼加進來：路過');
        expect(parseToStoryRecap('【眼前的場景】\n河邊長椅。\n【只有他們知道的】\n剛吵完架。')).toEqual({ scene: '河邊長椅。', privateNote: '剛吵完架。' });
        expect(parseToStoryRecap('就是河邊。')).toEqual({ scene: '就是河邊。', privateNote: '' });
    });
});

describe('劇情草稿', () => {
    const from = { charId: 'a', personaKey: 'p1', dateStoryId: 's1', dateTitle: '篝火約會', scene: '河邊', privateNote: '剛告白', how: '路過', tail: '〔A〕嗯', joinerIds: ['c'], at: 1 };
    it('真實時間陪伴、在場是那張卡、TA 排第一、第一幕交給 AI', () => {
        const base = { id: 't1', title: '', premise: '', characterIds: [], archives: [], characterContextLimits: {}, characterMemoryDates: {} } as unknown as StoryTheaterEntry;
        const e = buildCompanionStoryEntry(base, { title: defaultToStoryTitle('阿澤', '篝火約會'), premise: 'p', charId: 'a', joinerIds: ['c', 'a'], personaKey: 'p1', worldbookIds: ['wb'], fromCompanion: from, time: { source: 'real', flow: 'flowing' } });
        expect(e.title).toBe('和阿澤的篝火約會');
        expect(e.characterIds).toEqual(['a', 'c']);
        expect(e.presence).toEqual([{ type: 'persona', key: 'p1' }]);
        expect(e.writesToCharacterMemory).toBe(true);
        expect(e.openingMode).toBe('assistant');
        expect(e.characterContextLimits).toEqual({ a: 100, c: 100 });
        expect(fromCompanionOf(e)).toEqual(from);
        expect(fromCompanionOf({ fromCompanion: { bad: 1 } as any })).toBeNull();
    });
    it('時間：關著不帶、真實就真實、自定義從此刻起', () => {
        const wall = () => '2026-01-01T20:00';
        expect(toStoryTime({ off: true, custom: false, frozen: false, now: 0 }, wall)).toBeUndefined();
        expect(toStoryTime({ custom: false, frozen: false, now: 0 }, wall, 9)).toEqual({ source: 'real', flow: 'flowing', anchorAt: 9 });
        expect(toStoryTime({ custom: true, frozen: true, now: 0 }, wall, 9)).toEqual({ source: 'custom', flow: 'frozen', customStart: '2026-01-01T20:00', anchorAt: 9 });
    });
    it('前提那段和第一幕：剛到的人不知道私下的事', () => {
        const names = { char: '阿澤', user: '小米', joiners: ['小林'], title: 'T' };
        const note = companionScenarioNote(from, names);
        expect(note).toContain('只有阿澤和小米知道的（小林不知道');
        expect(note).toContain('剛告白');
        const task = buildCompanionOpeningTask(from, names);
        expect(task).toContain('小林（路過）加進來了');
        expect(task).toContain('〔A〕嗯');
        expect(task).not.toContain('剛告白');
    });
});

describe('metadata', () => {
    it('分隔線那筆與歷史後綴', () => {
        const meta = dateToStoryOf({ metadata: { dateToStory: { theaterId: 't', title: '河邊', joinerNames: ['小林'] } } } as any);
        expect(formatToStoryContent('原文', meta)).toBe('原文\n\n[之後小林加進來，轉到劇情《河邊》]');
        expect(formatToStoryContent('原文', null)).toBe('原文');
        expect(dateToStoryOf({ metadata: { dateToStory: {} } } as any)).toBeNull();
    });
    it('提議小卡', () => {
        expect(joinProposalOf({ metadata: { dateJoinProposal: { ids: ['c'], names: ['C'], dismissed: true } } } as any)).toEqual({ ids: ['c'], names: ['C'], dismissed: true });
        expect(joinProposalOf({ metadata: { dateJoinProposal: { ids: [] } } } as any)).toBeNull();
    });
});
