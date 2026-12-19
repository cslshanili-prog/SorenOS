import { describe, expect, it } from 'vitest';
import type { DateStory, Message } from '../types';
import { dateWriterNames, meetingYouAcross } from './meetingCastMeta';
import { formatMeetingTranscript, meetingSummaryCast, meetingSummaryPeople, summaryCastOf } from './dateSummary';
import { meetingPalaceIntro } from './meetingPalace';
import { buildMeetingMomentImagePrompt, buildMeetingMomentSceneMessages, buildMomentReviseMessages } from './dateMoment';
import { joinedHostOf } from './dateStoryList';
import { ownOtherLineMeetings } from './meetingMirrorRun';
import { meetingRowLabel } from './messageFormat';

/**
 * 見面合併 5b 每輪之後（plans/meeting-merge.md 7.2）：記憶、總結、合照、見面記錄、私聊讀見面那行。
 * 沒設過在場的你時，這幾樣都跟以前一字不差。
 */

const at = 1_700_000_000_000;
const row = (id: number, role: 'user' | 'assistant', content: string, meta: Record<string, unknown> = {}): Message => ({
    id, charId: 'host', role, type: 'text', content, timestamp: at + id * 1000,
    metadata: { source: 'date', dateStoryId: 's1', ...meta },
} as Message);
const A = { key: 'persona:pA', name: '小雨' };
const B = { key: 'persona:pB', name: '阿霧' };

describe('在場過的你與執筆者', () => {
    it('沒記在場的段落回 undefined；記了照出現順序收名字，有空的那段算旁觀', () => {
        expect(meetingYouAcross([row(1, 'user', '嗨')])).toBeUndefined();
        expect(meetingYouAcross([
            row(1, 'user', '嗨', { datePresent: [A] }),
            row(2, 'assistant', '…', { datePresent: [A, B] }),
            row(3, 'user', '旁白', { datePresent: [] }),
        ])).toEqual({ names: ['小雨', '阿霧'], spectate: true });
    });

    it('你寫的那段標執筆的人；旁觀是「作者」；沒記、角色那段是空字串', () => {
        expect(dateWriterNames(row(1, 'user', '嗨', { dateWriters: [A, B] }))).toBe('小雨、阿霧');
        expect(dateWriterNames(row(1, 'user', '雨停了', { dateWriters: [] }))).toBe('作者');
        expect(dateWriterNames(row(1, 'user', '嗨'))).toBe('');
        expect(dateWriterNames(row(1, 'assistant', '…', { dateWriters: [A] }))).toBe('');
    });
});

describe('總結與完結', () => {
    it('沒給 you：那句跟以前一字不差', () => {
        expect(meetingSummaryPeople(['阿澈', '小禾'], '小雨')).toBe('這場見面有好幾個人：阿澈、小禾和小雨');
    });

    it('好幾個你、一位、旁觀各有寫法', () => {
        expect(meetingSummaryPeople(['阿澈'], '小雨', { names: ['小雨', '阿霧'], spectate: false }))
            .toBe('這場見面角色是阿澈；用戶這一方有小雨、阿霧（是不同的人，用戶寫的段落標了是誰寫的）');
        expect(meetingSummaryPeople(['阿澈', '小禾'], '小雨', { names: [], spectate: true }))
            .toBe('這場見面在場的角色有阿澈、小禾；用戶不在場，只當作者；標「作者」的段落是用戶不在場時寫的旁白與指示，不是任何人做的事');
    });

    it('一個角色、沒記在場的你照一對一；設過在場的你就照好幾個人的寫法', () => {
        const solo = { id: 's1', charId: 'host' } as DateStory;
        expect(summaryCastOf(solo, '阿澈')).toBeUndefined();
        const withYou = { ...solo, presence: [{ type: 'persona', key: 'pA' }, { type: 'persona', key: 'pB' }] } as DateStory;
        const names = summaryCastOf(withYou, '阿澈');
        expect(names).toEqual({ host: '阿澈' });
        expect(meetingSummaryCast(names, 'host', undefined)).toBeUndefined();
        expect(meetingSummaryCast(names, 'host', { names: ['小雨', '阿霧'], spectate: false })).toEqual({
            names: { host: '阿澈' }, hostId: 'host', you: { names: ['小雨', '阿霧'], spectate: false },
        });
    });

    it('逐字稿：在場那行照記的你、旁觀寫用戶不在場；你寫的那段標執筆者', () => {
        const text = formatMeetingTranscript([
            row(1, 'user', '我們走吧', { datePresent: [A, B], dateWriters: [B] }),
            row(2, 'assistant', '阿澈點頭', { datePresent: [A, B] }),
            row(3, 'user', '雨停了', { datePresent: [], dateWriters: [] }),
            row(4, 'assistant', '阿澈一個人收傘', { datePresent: [] }),
        ], { host: '阿澈' }, 'host', '小雨');
        expect(text).toBe([
            '〔這時在場：阿澈，還有小雨、阿霧〕\n【阿霧】\n我們走吧',
            '【見面正文】\n阿澈點頭',
            '〔這時在場：阿澈（用戶不在場）〕\n【作者】\n雨停了',
            '【見面正文】\n阿澈一個人收傘',
        ].join('\n\n'));
    });

    it('逐字稿：沒記在場的你一字不差', () => {
        const text = formatMeetingTranscript([
            row(1, 'user', '嗨', { dateOnStage: ['host', 'g1'] }),
            row(2, 'assistant', '…', { dateOnStage: ['host', 'g1'] }),
        ], { host: '阿澈', g1: '小禾' }, 'host', '小雨');
        expect(text).toBe('〔這時在場：阿澈、小禾，還有小雨〕\n【小雨】\n嗨\n\n【見面正文】\n…');
    });
});

describe('記憶宮殿開頭那段', () => {
    it('沒給 you 一字不差', () => {
        expect(meetingPalaceIntro({ title: '雨夜', names: ['阿澈', '小禾'], userName: '小雨' })).toBe([
            '下面是見面《雨夜》的經過：好幾個角色同場，小雨（用戶）也在。在場過的角色：阿澈、小禾。',
            '「見面正文」是這場的旁白與台詞，裡面誰說了什麼、做了什麼照文中寫的人算，別人做的事不是 who 那一位做的。',
            '行首標了〔這段在場：…〕的那幾段，名單外的人不在場，沒看到也沒聽到，不要替他寫那幾段的事；之後有人告訴他、他回來時被提起的，照他聽到的寫。',
        ].join('\n'));
    });

    it('好幾個你寫明是不同的人；旁觀交代作者段落', () => {
        const many = meetingPalaceIntro({ title: '', names: ['阿澈'], userName: '小雨', you: { names: ['小雨', '阿霧'], spectate: false } });
        expect(many.startsWith('下面是一場見面的經過：角色是阿澈；用戶這一方在場過的有 小雨、阿霧（是不同的人')).toBe(true);
        const watch = meetingPalaceIntro({ title: '', names: ['阿澈', '小禾'], userName: '小雨', you: { names: [], spectate: true } });
        expect(watch).toContain('好幾個角色同場，在場過的角色：阿澈、小禾；用戶不在場，只當作者。');
        expect(watch).toContain('標「作者」的段落是用戶不在場時寫的旁白與指示');
    });
});

describe('合照', () => {
    it('沒給 yous：名單後面是你一位（跟以前一樣）', () => {
        const system = buildMeetingMomentSceneMessages({ names: ['阿澈', '小禾'], userName: '小雨', transcript: '…' })[0].content as string;
        expect(system).toContain('這是一張 3 個人的合照：人物一是阿澈，人物二是小禾，人物三是小雨。');
    });

    it('好幾個你都入鏡；旁觀只拍角色（一位時是照片）', () => {
        const many = buildMeetingMomentSceneMessages({ names: ['阿澈'], userName: '小雨', transcript: '…', yous: ['小雨', '阿霧'] })[0].content as string;
        expect(many).toContain('這是一張 3 個人的合照：人物一是阿澈，人物二是小雨，人物三是阿霧。');
        const watch = buildMeetingMomentSceneMessages({ names: ['阿澈'], userName: '小雨', transcript: '…', yous: [] })[0].content as string;
        expect(watch).toContain('這是一張 1 個人的照片：人物一是阿澈。');
    });

    it('生圖提示詞：每位你一行、人數照實算；旁觀沒有你那行', () => {
        const prompt = buildMeetingMomentImagePrompt({
            scene: '雨後的街角',
            people: [{ appearance: '黑髮', ref: true }],
            users: [{ appearance: '短髮', gender: 'female', ref: true }, { ref: false }],
        });
        expect(prompt).toContain('人物二：');
        expect(prompt).toContain('人物三：照劇情自然發揮');
        expect(prompt).toContain('畫面裡剛好 3 個人。');
        expect(prompt).toContain('沒有參考圖的人別套用別人的長相');
        const watch = buildMeetingMomentImagePrompt({ scene: '街角', people: [{ ref: false }, { ref: false }], users: [] });
        expect(watch).not.toContain('人物三');
        expect(watch).toContain('畫面裡剛好 2 個人。');
    });

    it('改描述：好幾個你、旁觀照實寫人數；沒給照舊', () => {
        const old = buildMomentReviseMessages({ scene: 's', instruction: 'i', charName: '阿澈', userName: '小雨' })[0].content as string;
        expect(old).toContain('畫面裡有兩個人：人物一是阿澈，人物二是小雨。');
        const watch = buildMomentReviseMessages({ scene: 's', instruction: 'i', charName: '阿澈', userName: '小雨', names: ['阿澈'], yous: [] })[0].content as string;
        expect(watch).toContain('畫面裡有 1 個人：人物一是阿澈。');
        const many = buildMomentReviseMessages({ scene: 's', instruction: 'i', charName: '阿澈', userName: '小雨', names: ['阿澈'], yous: ['小雨', '阿霧'] })[0].content as string;
        expect(many).toContain('畫面裡有 3 個人');
        expect(many).toContain('「人物三」');
    });
});

describe('見面記錄：主角別條線那場', () => {
    const story = (id: string, extra: Partial<DateStory> = {}) => ({ id, charId: 'host', ...extra } as DateStory);

    it('給了看的那條線：主角掛在別條線的那場當成「別人那場」（只能讀）；同一條線、沒給照舊', () => {
        const other = { story: story('a', { personaKey: 'pA' }) };
        expect(joinedHostOf(other, 'host', { personaKey: 'pB' })).toBe('host');
        expect(joinedHostOf(other, 'host', { personaKey: 'pA' })).toBeUndefined();
        expect(joinedHostOf(other, 'host')).toBeUndefined();
        expect(joinedHostOf({ story: story('b') }, 'host', {})).toBeUndefined();
        expect(joinedHostOf({ story: story('b') }, 'host', { personaKey: 'pB' })).toBe('host');
    });

    it('別條線那場：現在的在場名單有這張卡、或哪一段記了它在場，才列', () => {
        const listedNow = story('now', { personaKey: 'pA', presence: [{ type: 'persona', key: 'pA' }, { type: 'persona', key: 'pB' }] });
        const listedBefore = story('before', { personaKey: 'pA' });
        const never = story('never', { personaKey: 'pA', presence: [{ type: 'persona', key: 'pA' }] });
        const rows = [
            row(1, 'user', '嗨', { dateStoryId: 'before', datePresent: [A, B] }),
            row(2, 'user', '嗨', { dateStoryId: 'never', datePresent: [A] }),
        ];
        expect(ownOtherLineMeetings([listedNow, listedBefore, never], rows, 'pB').map(s => s.id)).toEqual(['now', 'before']);
        expect(ownOtherLineMeetings([], rows, 'pB')).toEqual([]);
    });
});

describe('私聊讀見面：旁觀那段', () => {
    it('作者寫的是走向，不是誰說的話', () => {
        const label = meetingRowLabel(row(1, 'user', '雨停了', { dateOnStage: ['host'], dateWriterLabel: '作者', dateSceneNote: '用戶不在場，是角色們自己的戲' }), '阿澈', '小雨');
        expect(label).toEqual({ sender: '作者', note: '〔見面：用戶不在場，這是用戶當作者寫的走向，不是誰說的話；用戶不在場，是角色們自己的戲〕' });
        const writer = meetingRowLabel(row(1, 'user', '嗨', { dateOnStage: ['host'], dateWriterLabel: '阿霧' }), '阿澈', '小雨');
        expect(writer?.sender).toBe('阿霧');
    });
});
