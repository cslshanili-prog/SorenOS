import { describe, expect, it } from 'vitest';
import { pickThinkingChain, splitThinkTags, stripThinkTags, thinkBlocksOf } from './thinkTags';

// 思考標籤的拆法（2026-12-16）：成對、只有開頭、只有結尾三種都認，本機和 worker 同一份

const letters = 'To Lily\n剛回到公寓……\n爱来自Julian Sterling\n\nTo Lily\n本輪承接……\n爱来自情书\n2026年12月4日 21:36';

describe('splitThinkTags', () => {
    it('成對的整塊剝掉（跟舊的 replace 一樣，不吃旁邊的空白）', () => {
        const out = splitThinkTags(`<thinking>\n${letters}\n</thinking>\nJust got back.`);
        expect(out.visible).toBe('\nJust got back.');
        expect(out.blocks).toEqual([letters]);
    });

    it('只有結尾（開頭被吃掉）：結尾前面全是思考——Liora 實測那種', () => {
        const out = splitThinkTags(`${letters}</thinking>Just got back.\nProbably gonna grab a shower.`);
        expect(out.visible).toBe('Just got back.\nProbably gonna grab a shower.');
        expect(out.blocks).toEqual([letters]);
    });

    it('只有開頭（被截斷或忘了關）：開頭之後到最後都是思考', () => {
        const out = splitThinkTags('嗨\n<think>還在想要怎麼回');
        expect(out.visible).toBe('嗨\n');
        expect(out.blocks).toEqual(['還在想要怎麼回']);
    });

    it('寫錯成對（<thinking>…</think>）也算一塊，不會把後面的回覆整段吃掉', () => {
        const out = splitThinkTags('<thinking>想一想</think>好啊');
        expect(out.visible).toBe('好啊');
        expect(out.blocks).toEqual(['想一想']);
    });

    it('好幾塊、大小寫、標籤裡有空白都認', () => {
        const out = splitThinkTags('<THINK>一</THINK>甲<thought>二</thought>乙< /thinking >丙');
        expect(out.visible).toBe('丙');
        expect(out.blocks).toEqual(['甲乙', '一', '二']);
    });

    it('沒有標籤：原樣', () => {
        expect(splitThinkTags('普通的一句話 <b>粗體</b>')).toEqual({ visible: '普通的一句話 <b>粗體</b>', blocks: [] });
        expect(stripThinkTags('')).toBe('');
        expect(thinkBlocksOf('沒有思考')).toEqual([]);
    });
});

describe('pickThinkingChain（心象卡片放什麼）', () => {
    it('平常：原生思考＋正文裡的思考接在一起（跟以前一樣）', () => {
        expect(pickThinkingChain({ native: '嗯……', rawText: '<think>她在等</think>好' })).toBe('嗯……\n\n她在等');
    });

    it('預設自帶思考格式：有標籤就只放標籤裡的', () => {
        expect(pickThinkingChain({ native: 'The user said hi.', rawText: `<thinking>${letters}</thinking>Hi`, presetOwned: true })).toBe(letters);
        expect(pickThinkingChain({ native: 'The user said hi.', rawText: `${letters}</thinking>Hi`, presetOwned: true })).toBe(letters);
    });

    it('預設自帶思考格式但模型沒寫標籤：退回原生思考', () => {
        expect(pickThinkingChain({ native: '原生', rawText: '直接回覆', presetOwned: true })).toBe('原生');
        expect(pickThinkingChain({ native: null, rawText: '直接回覆', presetOwned: true })).toBe('');
    });
});
