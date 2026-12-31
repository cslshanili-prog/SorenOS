import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import type { CharacterProfile, Message } from '../types';
import { buildDateReplyDraftPrompt, dateDraftHistory, dateReplyView, latestStartIndex, parseDateReplyDrafts, visibleDateText, type DateDraftHistory } from './dateReplyDrafts';
import { parseReplyDrafts } from './replyDrafts';

let nextId = 1;
const msg = (role: 'user' | 'assistant', content: string, metadata: Record<string, any> = {}, type = 'text'): Message => ({
    id: nextId++, charId: 'c1', role, type, content, timestamp: nextId * 1000, metadata: { source: 'date', ...metadata },
} as Message);

const flat = (h: DateDraftHistory) => [...h.earlier, ...h.latest];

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
        const lines = flat(dateDraftHistory([
            msg('user', '「先坐吧。」'),
            msg('assistant', long),
            msg('user', '（坐下）「今天好冷。」'),
            msg('user', '（繼續）', { meetingContinue: true }),
            msg('assistant', 'photo', { dateMoment: true }, 'image'),
            msg('assistant', '<think>x</think>', {}),
            msg('assistant', '乙'.repeat(700) + '舊的這句'),
            msg('user', '「好。」'),
        ], '阿澈', '小雨'));
        expect(lines[0]).toBe('小雨：「先坐吧。」');
        // 【剛才】之前的角色那則留尾巴（600 字）
        expect(lines[1].startsWith('阿澈：…')).toBe(true);
        expect(lines[1].endsWith('最後這句')).toBe(true);
        expect(lines[1].length).toBeLessThan(620);
        expect(lines[2]).toBe('小雨：（坐下）「今天好冷。」');
        expect(lines[3]).toBe('小雨：（沒說話，讓 阿澈 繼續）');
        expect(lines[4]).toBe('（拍下了這一刻的照片）');
        // 只有思考的那則沒有正文，不列；【剛才】那則 700 多字整則都在
        expect(lines[5]).toBe(`阿澈：${'乙'.repeat(700)}舊的這句`);
        expect(lines[6]).toBe('小雨：「好。」');
        expect(lines).toHaveLength(7);
    });

    it('隱藏的、系統的不列', () => {
        expect(dateDraftHistory([msg('assistant', '藏起來', { hidden: true })], '阿澈', '小雨')).toEqual({ earlier: [], latest: [], latestExtras: false });
    });

    it('【剛才】＝角色最後寫的那則，加上它前面你那幾句、後面你又寫的', () => {
        const h = dateDraftHistory([
            msg('user', '「去海邊嗎？」'),
            msg('assistant', '「好啊。」'),
            msg('user', '（走到門口）'),
            msg('user', '「那走吧。」'),
            msg('assistant', '他接過你的包。'),
            msg('assistant', '「我明天要搬走了。」'),
        ], '阿澈', '小雨');
        expect(h.earlier).toEqual(['小雨：「去海邊嗎？」', '阿澈：「好啊。」']);
        expect(h.latest).toEqual(['小雨：（走到門口）', '小雨：「那走吧。」', '阿澈：他接過你的包。', '阿澈：「我明天要搬走了。」']);
    });

    it('角色那則的狀態欄、劇情回顧不再黏在最後一句台詞後面（網友回報 2026-12-31）', () => {
        const reply = [
            '<thinking>他要說出口了</thinking>',
            '<content>',
            '他放下杯子，低聲說：「我明天要搬走了。」',
            '</content>',
            '<status>',
            '時間：晚上九點',
            '劇情回顧：兩人約好要去看海，聊到小時候去過的遊樂園。',
            '</status>',
        ].join('\n');
        const h = dateDraftHistory([
            msg('assistant', '<content>「遊樂園那次你哭了。」</content>\n<status>劇情回顧：聊小時候</status>'),
            msg('user', '「才沒有。」'),
            msg('assistant', reply),
        ], '阿澈', '小雨');
        // 更早的那則只留正文
        expect(h.earlier).toEqual(['阿澈：「遊樂園那次你哭了。」']);
        expect(h.latest[0]).toBe('小雨：「才沒有。」');
        const [body, ...extras] = h.latest[1].split('\n');
        expect(body).toBe('阿澈：他放下杯子，低聲說：「我明天要搬走了。」');
        expect(extras).toEqual(['〔status〕時間：晚上九點 劇情回顧：兩人約好要去看海，聊到小時候去過的遊樂園。']);
        expect(h.latestExtras).toBe(true);
        expect(h.latest.join('\n')).not.toContain('thinking');
    });

    it('好幾個人的見面也分【剛才】，在場那行跟著它那一段', () => {
        const meeting = { names: { c1: '阿澈', c2: '沈晏' }, hostId: 'c1', onStage: [char] };
        const h = dateDraftHistory([
            msg('assistant', '「來了？」', { dateOnStage: ['c1'] }),
            msg('user', '「嗯。」', { dateOnStage: ['c1', 'c2'] }),
            msg('assistant', '沈晏推門進來。', { dateOnStage: ['c1', 'c2'] }),
        ], '阿澈', '小雨', meeting);
        expect(h.earlier).toEqual(['〔這時在場：阿澈，還有小雨〕', '見面正文：「來了？」']);
        expect(h.latest).toEqual(['〔這時在場：阿澈、沈晏，還有小雨〕', '小雨：「嗯。」', '見面正文：沈晏推門進來。']);
    });
});

describe('角色回覆拆成正文與附欄', () => {
    it('有 <content>／<正文>：只取裡面，外面的照標籤分欄', () => {
        const view = dateReplyView('<正文>\n她笑了。\n</正文>\n<summary_box>今天：看海</summary_box>\n<!-- 註解 -->');
        expect(view.body).toBe('她笑了。');
        expect(view.extras).toEqual([{ label: 'summary_box', text: '今天：看海' }]);
    });

    it('沒包正文：自成一行的整塊標籤各成一欄、同一行裡夾著的當排版', () => {
        const view = dateReplyView('他看著你，<b>笑了</b>。\n「走吧。」\n<recap>\n上次：遊樂園\n</recap>');
        expect(view.body).toBe('他看著你，笑了。\n「走吧。」');
        expect(view.extras).toEqual([{ label: 'recap', text: '上次：遊樂園' }]);
    });

    it('div 包著的狀態欄也認得出來；style、script 整塊不要', () => {
        const view = dateReplyView('<style>.a{color:red}</style>\n「早。」他說。\n<div class="card">\n<status>心情：好</status>\n</div>\n<script>alert(1)</script>');
        expect(view.body).toBe('「早。」他說。');
        expect(view.extras).toEqual([{ label: 'status', text: '心情：好' }]);
    });

    it('摺起來的 details：標題當欄名', () => {
        const view = dateReplyView('「晚安。」\n<details><summary>他的心聲</summary>其實不想走。</details>');
        expect(view.body).toBe('「晚安。」');
        expect(view.extras).toEqual([{ label: '他的心聲', text: '其實不想走。' }]);
    });

    it('正文整段包在自己取名的標籤裡：最長那欄當正文', () => {
        const view = dateReplyView('<narrative>\n雨下得很大，他撐開傘，往你這邊靠了一點，說：「一起走吧，我送你到車站。」\n</narrative>\n<status>時間：晚上</status>');
        expect(view.body).toContain('一起走吧');
        expect(view.extras).toEqual([{ label: 'status', text: '時間：晚上' }]);
    });

    it('【剛才】從哪起：最後一則角色寫的往前那串你寫的', () => {
        expect(latestStartIndex(['user', 'char', 'user', 'user', 'char', 'char'])).toBe(2);
        expect(latestStartIndex(['char', 'user'])).toBe(0);
        expect(latestStartIndex(['user', 'user'])).toBe(2);
        expect(latestStartIndex([])).toBe(0);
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
        const history = flat(dateDraftHistory([
            msg('user', '「晚安。」', { dateOnStage: ['c1', 'c2'] }),
            msg('assistant', '[@阿澈][soft] 「來了？」', { dateOnStage: ['c1', 'c2'] }),
            msg('user', '', { meetingContinue: true, dateOnStage: ['c2'] }),
            msg('assistant', '阿澈走了。', { dateOnStage: ['c2'] }),
        ], '阿澈', '小雨', meeting));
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

    it('提示詞：有【剛才】時分兩段、要求的第一條就是接住它，附欄另外說一聲', () => {
        const prompt = buildDateReplyDraftPrompt({
            char, user, history: ['阿澈：「遊樂園那次你哭了。」'],
            latest: ['小雨：「才沒有。」', '阿澈：「我明天要搬走了。」\n〔status〕劇情回顧：看海'],
            latestExtras: true,
        });
        expect(prompt).toContain('【這場見面更早的經過（舊到新，只當背景）】\n阿澈：「遊樂園那次你哭了。」');
        expect(prompt).toContain('【剛才（小雨 要接的就是這一段）】\n小雨：「才沒有。」');
        expect(prompt).toMatch(/要求：\n- 三個草稿都要直接接住【剛才】：回應 阿澈 最後做的事、說的話或問的問題/);
        expect(prompt).toContain('不要回頭去接已經過去的話題或事件');
        expect(prompt).toContain('用〔〕標出來的是回覆附帶的欄位');
        expect(prompt.indexOf('【剛才')).toBeGreaterThan(prompt.indexOf('更早的經過'));
        // 沒有附欄就不說那句
        expect(buildDateReplyDraftPrompt({ char, user, history: [], latest: ['阿澈：「嗯。」'] })).not.toContain('用〔〕標出來');
        // 多人、好幾個你、旁觀都帶
        expect(buildDateReplyDraftPrompt({ char, user, history: [], latest: ['見面正文：「嗯。」'], meeting })).toContain('三個草稿都要直接接住【剛才】：回應最後那段見面正文');
        expect(buildDateReplyDraftPrompt({ char, user, history: [], latest: ['見面正文：「嗯。」'], meeting: { ...meeting, you: [] } })).toContain('三個草稿都要接著【剛才】最後的局面往下寫');
    });

    it('沒有【剛才】（還沒有角色寫的）跟以前一樣是一整塊', () => {
        const a = buildDateReplyDraftPrompt({ char, user, history: ['小雨：「嗨。」'] });
        expect(a).toContain('【這場見面到目前（舊到新）】\n小雨：「嗨。」');
        expect(a).not.toContain('【剛才');
        expect(a).toMatch(/要求：\n- 站在 小雨 的立場/);
    });

    it('沒帶 meeting 時跟以前一字不差', () => {
        const a = buildDateReplyDraftPrompt({ char, user, history: ['阿澈：「來了？」'] });
        expect(a).toContain(`這是面對面的線下見面（不是手機聊天），你寫的是 小雨 這一輪的輸入。`);
        expect(a).not.toContain('見面正文');
    });
});

describe('接線：草稿看到的跟主模型一樣、過時的草稿收起來', () => {
    const read = (relative: string): string => readFileSync(fileURLToPath(new URL(relative, import.meta.url)), 'utf8');
    it('見面：正則深度往後推一則；這場的訊息變了就收起草稿', () => {
        expect(read('../apps/DateApp.tsx')).toMatch(/prepareMeetingHistory\(session, char, dateUserProfile\?\.name, \{ skipStoryId: story\?\.id, depthOffset: 1 \}\)/);
        const session = read('../components/date/DateSession.tsx');
        expect(session).toContain('const replyDraftsBasis = React.useMemo(');
        expect(session).toMatch(/replyDraftsBasisRef\.current = replyDraftsBasis;\s*closeReplyDrafts\(\);/);
    });
    it('私聊：宮殿整理過的也讀、見面訊息先過 prepareMeetingHistory；最後一則換了就收起草稿', () => {
        const drafts = read('./replyDrafts.ts');
        expect(drafts).toContain('DB.getRecentMessagesByCharId(lineArgOf(char), 60, true)');
        expect(drafts).toContain('prepareMeetingHistory(recent, char, user.name, { depthOffset: 1 })');
        const chat = read('../apps/Chat.tsx');
        expect(chat).toMatch(/replyDraftsBasisRef\.current = replyDraftsBasis;\s*closeReplyDrafts\(\);/);
    });
});
