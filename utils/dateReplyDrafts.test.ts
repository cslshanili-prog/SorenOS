import { describe, expect, it } from 'vitest';
import type { CharacterProfile, Message } from '../types';
import { buildDateReplyDraftPrompt, dateDraftHistory, parseDateReplyDrafts, visibleDateText } from './dateReplyDrafts';
import { parseReplyDrafts } from './replyDrafts';

let nextId = 1;
const msg = (role: 'user' | 'assistant', content: string, metadata: Record<string, any> = {}, type = 'text'): Message => ({
    id: nextId++, charId: 'c1', role, type, content, timestamp: nextId * 1000, metadata: { source: 'date', ...metadata },
} as Message);

const char = { name: '阿澈', briefPersona: '嘴硬心軟的咖啡師', userViewRelationship: '曖昧中' } as CharacterProfile;
const user = { name: '小雨', bio: '研究生' };

describe('角色回覆只留看得到的正文', () => {
    it('剝掉思考、觀測卡、語氣標籤、HTML 裝飾、譯文、標記', () => {
        const raw = '<thinking>想想</thinking>⟦OBSERVE⟧心情：好⟦/OBSERVE⟧<div class="status">好感 50</div>\n他把杯子推過來。\n[softly] 「喝吧。」<翻譯><原文>x</原文><譯文>Drink.</譯文></翻譯>[[時間|一小時後]]';
        const text = visibleDateText(raw);
        expect(text).toContain('他把杯子推過來。');
        expect(text).toContain('「喝吧。」');
        expect(text).not.toMatch(/thinking|想想|OBSERVE|softly|Drink|時間|<|>/);
    });
});

describe('這一場的歷史', () => {
    it('你寫的照原樣、角色的留尾巴、繼續寫成沒說話、照片一行', () => {
        const long = '甲'.repeat(700) + '最後這句';
        const lines = dateDraftHistory([
            msg('assistant', long),
            msg('user', '（坐下）「今天好冷。」'),
            msg('user', '（繼續）', { meetingContinue: true }),
            msg('assistant', 'photo', { dateMoment: true }, 'image'),
            msg('assistant', '<think>x</think>', {}),
        ], '阿澈', '小雨');
        expect(lines[0].startsWith('阿澈：…')).toBe(true);
        expect(lines[0].endsWith('最後這句')).toBe(true);
        expect(lines[1]).toBe('小雨：（坐下）「今天好冷。」');
        expect(lines[2]).toBe('小雨：（沒說話，讓 阿澈 繼續）');
        expect(lines[3]).toBe('（拍下了這一刻的照片）');
        // 只有思考的那則沒有正文，不列
        expect(lines).toHaveLength(4);
    });

    it('隱藏的、系統的不列', () => {
        expect(dateDraftHistory([msg('assistant', '藏起來', { hidden: true })], '阿澈', '小雨')).toEqual([]);
    });
});

describe('提示詞', () => {
    it('說清楚是面對面、寫你這一輪、不替角色寫、照你平常的寫法', () => {
        const prompt = buildDateReplyDraftPrompt({ char, user, history: ['阿澈：「來了？」'], scenario: '雨天的咖啡店' });
        expect(prompt).toContain('面對面的線下見面');
        expect(prompt).toContain('不要替 阿澈 寫任何反應');
        expect(prompt).toContain('動作怎麼標');
        expect(prompt).toContain('【這場見面的大綱】\n雨天的咖啡店');
        expect(prompt).toContain('嘴硬心軟的咖啡師');
        expect(prompt).toContain('小雨 認為兩人的關係：曖昧中');
        expect(prompt).toContain('{"drafts"');
    });

    it('打了一半：順著那個意思寫', () => {
        expect(buildDateReplyDraftPrompt({ char, user, history: [], partial: '想約他' })).toContain('【小雨 已經寫了一半】\n「想約他」');
    });

    it('直接見面的第一句：交代已經面對面、還沒人開口', () => {
        const prompt = buildDateReplyDraftPrompt({ char, user, history: [], firstTurn: true });
        expect(prompt).toContain('這場見面剛開始，沒有寫開場');
        expect(prompt).toContain('第一句');
    });
});

describe('解析', () => {
    it('動作和整句台詞的引號都留著，長一點也收', () => {
        const raw = JSON.stringify({ drafts: ['「你來了。」', '（把傘收好）今天雨好大。', '乙'.repeat(200)] });
        const drafts = parseDateReplyDrafts(raw);
        expect(drafts[0]).toBe('「你來了。」');
        expect(drafts[1]).toBe('（把傘收好）今天雨好大。');
        expect(drafts[2]).toHaveLength(200);
    });

    it('私聊那頭照舊：剝引號、150 字上限', () => {
        const raw = JSON.stringify({ drafts: ['「你來了。」', '乙'.repeat(200)] });
        const drafts = parseReplyDrafts(raw, false);
        expect(drafts[0]).toBe('你來了。');
        expect(drafts[1].length).toBe(151);
    });
});

describe('好幾個人的見面：幫我回覆知道在場有誰（plans/meeting-merge.md 第 5 節）', () => {
    const shen = { name: '沈晏', briefPersona: '話少的調酒師' } as CharacterProfile;
    const meeting = { names: { c1: '阿澈', c2: '沈晏' }, hostId: 'c1', onStage: [char, shen] };

    it('歷史：角色那邊標「見面正文」、在場的人換了插一行、說話的人標籤剝掉', () => {
        const history = dateDraftHistory([
            msg('user', '「晚安。」', { dateOnStage: ['c1', 'c2'] }),
            msg('assistant', '[@阿澈][soft] 「來了？」', { dateOnStage: ['c1', 'c2'] }),
            msg('user', '', { meetingContinue: true, dateOnStage: ['c2'] }),
            msg('assistant', '阿澈走了。', { dateOnStage: ['c2'] }),
        ], '阿澈', '小雨', meeting);
        expect(history).toEqual([
            '〔這時在場：阿澈、沈晏，還有小雨〕',
            '小雨：「晚安。」',
            '見面正文：「來了？」',
            '〔這時在場：沈晏，還有小雨〕',
            '小雨：（沒說話，讓大家繼續）',
            '見面正文：阿澈走了。',
        ]);
    });

    it('提示詞：寫出在場的每一位、每位是怎樣的人、誰都不替他們寫', () => {
        const prompt = buildDateReplyDraftPrompt({ char, user, history: ['見面正文：「來了？」'], meeting });
        expect(prompt).toContain('在場的有 阿澈、沈晏 和 小雨');
        expect(prompt).toContain('【阿澈 是怎樣的人】');
        expect(prompt).toContain('【沈晏 是怎樣的人】');
        expect(prompt).toContain('不要替 阿澈、沈晏 任何一位寫');
        expect(prompt).toContain('小雨 認為和 阿澈 的關係：曖昧中');
        // 主角先走了：只剩沈晏，不寫主角那邊的關係
        const onlyShen = buildDateReplyDraftPrompt({ char, user, history: [], meeting: { ...meeting, onStage: [shen] } });
        expect(onlyShen).toContain('在場的有 沈晏 和 小雨');
        expect(onlyShen).not.toContain('曖昧中');
    });

    it('沒帶 meeting 時跟以前一字不差', () => {
        const a = buildDateReplyDraftPrompt({ char, user, history: ['阿澈：「來了？」'] });
        expect(a).toContain(`這是面對面的線下見面（不是手機聊天），你寫的是 小雨 這一輪的輸入。`);
        expect(a).not.toContain('見面正文');
    });
});
