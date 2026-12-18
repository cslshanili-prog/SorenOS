import { describe, expect, it } from 'vitest';
import { closeOpenTags, liveReplyClosed, liveReplySource, liveReplyStripped, regexTagNames } from './dateLiveView';
import { applyRegexScripts, REGEX_PLACEMENT, runRegexScript } from './meetingPreset/regex';
import type { MeetingRegexScript } from './meetingPreset/types';
import { contentFromDateRaw } from './dateReply';
import { splitDisplaySegments } from './meetingPreset/display';

const script = (over: Partial<MeetingRegexScript>): MeetingRegexScript => ({
    id: 'r1', scriptName: 'r1', findRegex: '', replaceString: '', trimStrings: [], placement: [2],
    disabled: false, markdownOnly: false, promptOnly: false, runOnEdit: true, substituteRegex: 0, minDepth: null, maxDepth: null,
    ...over,
});
const env = (seed?: number) => ({ charName: '煦', userName: 'Liora', vars: {}, globalVars: {}, ...(seed !== undefined ? { randomSeed: seed } : {}) });

describe('closeOpenTags', () => {
    it('寫完的不動', () => {
        const done = '<content>\n「早。」\n</content>\n<gossip><div class="a">x</div></gossip>';
        expect(closeOpenTags(done)).toBe(done);
    });

    it('沒關的標籤照順序倒著補', () => {
        expect(closeOpenTags('<content>\n「早。」<gossip><div class="x">寫到')).toBe('<content>\n「早。」<gossip><div class="x">寫到</div></gossip></content>');
    });

    it('結尾寫到一半的標籤先拿掉', () => {
        expect(closeOpenTags('<content>正文</cont')).toBe('<content>正文</content>');
        expect(closeOpenTags('<content>正文<')).toBe('<content>正文</content>');
        expect(closeOpenTags('正文<div class="card')).toBe('正文');
        expect(closeOpenTags('正文<!-')).toBe('正文');
        expect(closeOpenTags('<meow_FM>電台')).toBe('<meow_FM>電台</meow_FM>');
    });

    it('中文標籤名、自己關上的、沒有結尾的標籤', () => {
        expect(closeOpenTags('<狀態欄>心情：好<br>地點：家<img src="a"><x/>')).toBe('<狀態欄>心情：好<br>地點：家<img src="a"><x/></狀態欄>');
    });

    it('結尾對不上的一路關到對上的那個', () => {
        expect(closeOpenTags('<a><b><c>x</b>y')).toBe('<a><b><c>x</b>y</a>');
    });

    it('沒關的註解補 -->，註解裡的標籤不算', () => {
        expect(closeOpenTags('正文<!-- <div> 段評')).toBe('正文<!-- <div> 段評-->');
        expect(closeOpenTags('<!-- <div> -->正文<p>')).toBe('<!-- <div> -->正文<p></p>');
    });

    it('<style> 裡的字不當標籤看', () => {
        expect(closeOpenTags('<div><style>.a > .b { color: red }')).toBe('<div><style>.a > .b { color: red }</style></div>');
        expect(closeOpenTags('<style>a<b{}</style><div>卡')).toBe('<style>a<b{}</style><div>卡</div>');
    });

    it('沒關的 ``` 補一個，裡面沒關的標籤先關', () => {
        expect(closeOpenTags('前\n```html\n<div>卡片')).toBe('前\n```html\n<div>卡片</div>\n```');
        expect(closeOpenTags('前\n```html\n<div>卡</div>\n```\n後')).toBe('前\n```html\n<div>卡</div>\n```\n後');
        expect(closeOpenTags('前\n``')).toBe('前\n');
    });

    it('寫到一半的 [[…]]、[…] 標記拿掉', () => {
        expect(closeOpenTags('「走吧。」[[時間|+3')).toBe('「走吧。」');
        expect(closeOpenTags('「嗯。」[sig')).toBe('「嗯。」');
    });

    it('一般文字裡的 < 不當標籤', () => {
        expect(closeOpenTags('a < b，3<5')).toBe('a < b，3<5');
    });
});

describe('有種子的 {{random}}', () => {
    const rx = script({ findRegex: '/<roll>/g', replaceString: '{{random::甲::乙::丙::丁::戊::己::庚::辛}}' });

    it('同一個種子跑幾次都一樣；每個命中各自算', () => {
        const text = '<roll><roll><roll><roll><roll><roll>';
        const a = runRegexScript(rx, text, env(42));
        expect(runRegexScript(rx, text, env(42))).toBe(a);
        expect(new Set(a.split('')).size).toBeGreaterThan(1);
    });

    it('寫到一半時前面幾個命中的結果，跟寫完時一樣', () => {
        const partial = runRegexScript(rx, '<roll><roll>', env(7));
        const full = runRegexScript(rx, '<roll><roll><roll><roll>', env(7));
        expect(full.startsWith(partial)).toBe(true);
    });

    it('沒給種子照舊用 Math.random', () => {
        const seen = new Set(Array.from({ length: 40 }, () => runRegexScript(rx, '<roll>', env())));
        expect(seen.size).toBeGreaterThan(1);
    });
});

describe('liveReplySource', () => {
    const hideThinking = script({ id: 'hide', findRegex: '/<electric>[\\s\\S]*?<\\/electric>/g', replaceString: '' });
    const card = script({ id: 'card', findRegex: '/<gossip>([\\s\\S]*?)<\\/gossip>/g', replaceString: '<div class="g">$1 {{random::★::☆}}</div>' });
    const scripts = [hideThinking, card];

    it('預設的思維鏈還沒寫完也藏起來（補了結尾，成對的正則才對得上）', () => {
        expect(liveReplySource('<electric>\n我在想今天要不要', { regexScripts: scripts, env: env(1) })).toBe('');
        // <content> 沒有哪條正則在找：不補結尾（畫面上的文字段本來就會拿掉標籤）
        expect(liveReplySource('<electric>想完了</electric>\n<content>「早。」', { regexScripts: scripts, env: env(1) })).toBe('<content>「早。」');
    });

    it('思考標籤照 thinkTags 拆；沒正則也能顯示', () => {
        expect(liveReplySource('<thinking>想一下</thinking>「嗯。」')).toBe('「嗯。」');
        expect(liveReplySource('<think>還在想')).toBe('');
    });

    it('寫完時跟正式那則同一個結果（同一個種子）', () => {
        const raw = '<electric>想</electric>\n<content>「早。」</content>\n<gossip>八卦一則</gossip>';
        const final = contentFromDateRaw(raw, scripts, env(99));
        expect(liveReplySource(raw, { regexScripts: scripts, env: env(99) })).toBe(final);
    });

    it('卡片寫到一半就長出來，寫完那刻內容不換', () => {
        const half = liveReplySource('<content>正文</content>\n<gossip>八卦寫到一半', { regexScripts: scripts, env: env(5) });
        const html = splitDisplaySegments(half).find(s => s.type === 'html');
        expect(html && html.type === 'html' && html.html).toContain('八卦寫到一半');
        const star = (s: string) => s.match(/[★☆]/)?.[0];
        const done = liveReplySource('<content>正文</content>\n<gossip>八卦寫到一半，寫完了</gossip>', { regexScripts: scripts, env: env(5) });
        expect(star(done)).toBe(star(half));
    });

    it('時間跳轉、加入的標記剝掉；SAR 外殼那輪先不給看', () => {
        expect(liveReplySource('「走。」\n[[時間|+3小時]]')).toBe('「走。」');
        expect(liveReplySource('「走。」', { hide: true })).toBe('');
    });

    it('applyRegexScripts 帶種子的結果跟 runRegexScript 一致', () => {
        const a = applyRegexScripts('<gossip>x</gossip>', [card], { placement: REGEX_PLACEMENT.aiOutput, stage: 'store', env: env(3) });
        expect(a).toBe(runRegexScript(card, '<gossip>x</gossip>', env(3)));
    });
});

// 2026-12-19：有正則時只補正則在找的標籤。模型順手寫的 <giggle>、正文裡的 <user> 補了結尾，
// 會變成卡片裡多出來的一串 </giggle></user>（截圖裡看到的 &lt;/giggle>&lt;/user>…）
describe('只補正則在找的標籤', () => {
    it('regexTagNames 認得各種寫法', () => {
        const names = regexTagNames([
            script({ id: 'a', findRegex: '/<snow>([\\s\\S]*?)<\\/snow>/g' }),
            script({ id: 'b', findRegex: '/<(gossip|hc)>[\\s\\S]*?<\\/(?:gossip|hc)>/gi' }),
            script({ id: 'c', findRegex: '</?Meow_FM[^>]*>' }),
            script({ id: 'd', findRegex: '/<狀態欄>/g' }),
            script({ id: 'off', findRegex: '/<secret>/g', disabled: true }),
        ]);
        expect([...names].sort()).toEqual(['gossip', 'hc', 'meow_fm', 'snow', '狀態欄'].sort());
    });

    it('closeOpenTags 的 only：沒在找的不補，外層照順序關', () => {
        const text = '<snow>雪<gossip>八卦<hc>心<giggle>嘻<user>你';
        expect(closeOpenTags(text, { only: new Set(['snow', 'gossip', 'hc']) })).toBe(`${text}</hc></gossip></snow>`);
        expect(closeOpenTags(text)).toBe(`${text}</user></giggle></hc></gossip></snow>`);
    });

    it('<style>、<script>、``` 一定補', () => {
        expect(closeOpenTags('<div><style>.a{}', { only: new Set() })).toBe('<div><style>.a{}</style>');
        expect(closeOpenTags('```html\n<div>x', { only: new Set() })).toBe('```html\n<div>x\n```');
    });

    it('卡片裡不再多出沒在找的結尾', () => {
        const snow = script({ id: 'snow', findRegex: '/<snow>([\\s\\S]*?)<\\/snow>/g', replaceString: '<div class="snow">$1</div>' });
        const out = liveReplySource('<snow>落雪<giggle>嘻嘻<user>你', { regexScripts: [snow], env: env(1) });
        expect(out).toBe('<div class="snow">落雪<giggle>嘻嘻<user>你</div>');
        expect(out).not.toContain('</giggle>');
    });

    it('前後兩半接起來跟 liveReplySource 一樣（背景執行緒跑中間那段正則）', () => {
        const card = script({ id: 'card', findRegex: '/<gossip>([\\s\\S]*?)<\\/gossip>/g', replaceString: '<div>$1 {{random::★::☆}}</div>' });
        const raw = '<thinking>想</thinking>「早。」<gossip>八卦寫到一半[[時間|+1小時]]';
        const closed = liveReplyClosed(raw, { regexScripts: [card] });
        const stored = applyRegexScripts(closed, [card], { placement: REGEX_PLACEMENT.aiOutput, stage: 'store', env: env(8) });
        expect(liveReplyStripped(stored)).toBe(liveReplySource(raw, { regexScripts: [card], env: env(8) }));
        expect(liveReplyClosed(raw, { hide: true })).toBe('');
    });
});
