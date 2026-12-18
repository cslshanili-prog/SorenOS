import { describe, expect, it } from 'vitest';
import type { Message } from '../types';
import { buildDirectFirstTurnNote, buildDirectStartInstruction, canDiscardDirectStory, currentSessionMessages, DATE_ENTRY_CHOICES, DIRECT_OPENING_META, entryChoiceLabel, entryChoiceNote, entryChoicesFor, isDirectFirstTurn, parseEntryChoice, storyIsFresh } from './dateEntry';

let nextId = 1;
const msg = (role: 'user' | 'assistant', metadata: Record<string, any> = {}): Message => ({
    id: nextId++, charId: 'c1', role, type: 'text', content: `m${nextId}`, timestamp: nextId * 1000,
    metadata: { source: 'date', ...metadata },
} as Message);

describe('見面入口的三張票', () => {
    it('順序與文字照上游：靠近 TA、讓 TA 靠近、直接見面（繁體）', () => {
        expect(DATE_ENTRY_CHOICES.map(c => c.id)).toEqual(['approach', 'invite', 'direct']);
        expect(DATE_ENTRY_CHOICES.map(c => c.label)).toEqual(['靠近 TA', '讓 TA 靠近', '直接見面']);
    });

    it('記住的選擇：認得三種，其餘當靠近 TA（以前存的 approach／invite 照讀）', () => {
        expect(parseEntryChoice('invite')).toBe('invite');
        expect(parseEntryChoice('direct')).toBe('direct');
        expect(parseEntryChoice('approach')).toBe('approach');
        expect(parseEntryChoice(null)).toBe('approach');
        expect(parseEntryChoice('whatever')).toBe('approach');
    });

    it('確認鍵底下那行說清楚直接見面不寫開場', () => {
        expect(entryChoiceNote('direct')).toContain('不寫開場');
        expect(entryChoiceNote('direct')).toContain('繼續');
        expect(entryChoiceNote('invite')).toContain('來找你');
    });

    it('有人一起來（見面合併第 3 批）：票上換成「他們」，id 不變、一位時照舊', () => {
        expect(entryChoicesFor(false)).toBe(DATE_ENTRY_CHOICES);
        expect(entryChoicesFor(true).map(c => c.id)).toEqual(['approach', 'invite', 'direct']);
        expect(entryChoicesFor(true).map(c => c.label)).toEqual(['靠近他們', '讓他們靠近', '直接見面']);
        expect(entryChoiceNote('invite', true)).toContain('他們');
        expect(entryChoiceNote('invite')).toBe(entryChoiceNote('invite', false));
        expect(entryChoiceLabel('approach', true)).toBe('靠近他們');
        expect(entryChoiceLabel('invite')).toBe('讓 TA 靠近');
    });

    it('直接見面的第一則記成這場的起點', () => {
        expect(DIRECT_OPENING_META).toEqual({ isOpening: true, dateOpeningMode: 'direct' });
    });
});

describe('這場故事有沒有訊息', () => {
    it('一則都沒有才算剛開', () => {
        const old = [msg('assistant', { isOpening: true, dateStoryId: 'old' }), msg('user', { dateStoryId: 'old' })];
        expect(storyIsFresh(old, 'new')).toBe(true);
        expect(storyIsFresh([...old, msg('user', { dateStoryId: 'new' })], 'new')).toBe(false);
        expect(storyIsFresh(old, null)).toBe(false);
    });
});

describe('見面畫面只顯示這一場', () => {
    const prev = () => [
        msg('assistant', { isOpening: true, dateStoryId: 'old' }),
        msg('user', { dateStoryId: 'old' }),
        msg('assistant', { dateStoryId: 'old' }),
    ];

    it('一般情況：從最後一則開場起', () => {
        const list = [...prev(), msg('assistant', { isOpening: true, dateStoryId: 's' }), msg('user', { dateStoryId: 's' })];
        expect(currentSessionMessages(list, { storyId: 's' })).toEqual(list.slice(3));
        // 還不知道是哪場（故事還在讀）：照舊從最後一則開場起
        expect(currentSessionMessages(list, {})).toEqual(list.slice(3));
    });

    it('直接見面還沒開口：上一場一則都不露', () => {
        expect(currentSessionMessages(prev(), { storyId: 'fresh' })).toEqual([]);
    });

    it('直接見面開口後：第一則就是起點', () => {
        const first = msg('user', { ...DIRECT_OPENING_META, dateStoryId: 'd' });
        const reply = msg('assistant', { dateStoryId: 'd' });
        const list = [...prev(), first, reply];
        expect(currentSessionMessages(list, { storyId: 'd' })).toEqual([first, reply]);
    });

    it('還沒開口先記了別的（例如時間跳轉）：只列這場的', () => {
        const jump = msg('assistant', { dateStoryId: 'd', timeJump: true });
        expect(currentSessionMessages([...prev(), jump], { storyId: 'd' })).toEqual([jump]);
    });

    it('舊記錄的開場沒標故事：照舊從那則起', () => {
        const legacy = [msg('user'), msg('assistant', { isOpening: true }), msg('user')];
        expect(currentSessionMessages(legacy, { storyId: 's' })).toEqual(legacy.slice(1));
    });

    it('窗裡沒有開場、只有這場的（很長的一場）：全部顯示', () => {
        const long = [msg('user', { dateStoryId: 's' }), msg('assistant', { dateStoryId: 's' })];
        expect(currentSessionMessages(long, { storyId: 's' })).toEqual(long);
    });

    it('閱讀頁整場都讀', () => {
        const list = prev();
        expect(currentSessionMessages(list, { storyId: 'x', reader: true })).toEqual(list);
    });
});

describe('直接見面的第一幕', () => {
    const story = { id: 'd', openingMode: 'direct' as const };
    it('只有直接見面開的、還沒有訊息的那場才算第一幕', () => {
        expect(isDirectFirstTurn(story, [])).toBe(true);
        expect(isDirectFirstTurn(story, [msg('user', { dateStoryId: 'd' })])).toBe(false);
        expect(isDirectFirstTurn({ id: 'a' }, [])).toBe(false);
        expect(isDirectFirstTurn(null, [])).toBe(false);
    });

    it('沒開口就離開才收回：有訊息、跳過時間（這場的或記在私聊時鐘上的）都留著', () => {
        expect(canDiscardDirectStory(story, [])).toBe(true);
        expect(canDiscardDirectStory(story, [msg('user', { dateStoryId: 'd' })])).toBe(false);
        expect(canDiscardDirectStory({ ...story, time: { source: 'custom', jumps: [{ at: 1, to: 2 }] } as any }, [])).toBe(false);
        expect(canDiscardDirectStory(story, [], [{ storyId: 'd' }])).toBe(false);
        expect(canDiscardDirectStory(story, [], [{ storyId: 'other' }])).toBe(true);
        // 不是直接見面開的不碰
        expect(canDiscardDirectStory({ id: 'a' }, [])).toBe(false);
    });

    it('按繼續起頭：說清楚已經面對面、不要遠遠走來、不替你補行為', () => {
        const text = buildDirectStartInstruction('小雨', '阿澈');
        expect(text).toContain('第一幕');
        expect(text).toContain('小雨和阿澈此刻已經在同一個地方');
        expect(text).toContain('不要替小雨補寫新的行為');
        expect(buildDirectStartInstruction('', '')).toContain('用戶和角色');
    });

    it('你先開口：附一段說明，交代場景再照常回應', () => {
        const note = buildDirectFirstTurnNote('小雨', '阿澈');
        expect(note).toContain('小雨剛說的就是這場的第一句');
        expect(note).toContain('不要在正文中暴露這條說明');
    });
});
