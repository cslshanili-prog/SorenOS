import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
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

    it('標籤帶屬性也認；自己關上的只拿掉標籤本身', () => {
        const out = splitThinkTags('<thinking type="letters">兩封信</thinking >好啊');
        expect(out.visible).toBe('好啊');
        expect(out.blocks).toEqual(['兩封信']);
        expect(stripThinkTags('前<thinking/>後')).toBe('前後');
        expect(stripThinkTags('<think>想<thinking />想</think>好')).toBe('好');
    });

    it('像 thinkpad、thoughtful 這種開頭相同的字不算標籤', () => {
        expect(stripThinkTags('<thinkpad>筆電</thinkpad>')).toBe('<thinkpad>筆電</thinkpad>');
        expect(stripThinkTags('<thoughtful>嗯</thoughtful>')).toBe('<thoughtful>嗯</thoughtful>');
    });

    it('前面已經有一塊成對的、最後又多一個結尾：只拿掉那個多的標籤', () => {
        expect(stripThinkTags('<think>想</think>我去看看。\n</think>')).toBe('我去看看。\n');
        // 結尾後面還有字：照舊算前面都是思考（兩封信只開了一次頭、關了兩次）
        const out = splitThinkTags('<thinking>信一</thinking>信二</thinking>回覆');
        expect(out.visible).toBe('回覆');
        expect(out.blocks).toEqual(['信二', '信一']);
    });

    it('寫歪的標籤（HTML 實體、全形、markdown 跳脫）也認（2027-01-01，網友：信還是漏成氣泡）', () => {
        expect(splitThinkTags('&lt;thinking&gt;信一\n信二&lt;/thinking&gt;\n你好呀')).toEqual({ visible: '\n你好呀', blocks: ['信一\n信二'] });
        expect(splitThinkTags('＜thinking＞信一＜／thinking＞你好呀')).toEqual({ visible: '你好呀', blocks: ['信一'] });
        expect(splitThinkTags('\\<thinking\\>信一\\</thinking\\>你好呀')).toEqual({ visible: '你好呀', blocks: ['信一'] });
        // 只有結尾被轉成實體：照樣當落單的結尾
        expect(splitThinkTags('To Lily 信&lt;/thinking&gt;回來了')).toEqual({ visible: '回來了', blocks: ['To Lily 信'] });
        // 一般文字裡的 &lt; 不動
        expect(splitThinkTags('a &lt; b，我在想')).toEqual({ visible: 'a &lt; b，我在想', blocks: [] });
    });

    it('思考包在程式碼區塊裡：拆完剩下的空 ``` 一起拿掉，別的程式碼區塊不動', () => {
        expect(splitThinkTags('```xml\n<thinking>\n信一\n</thinking>\n```\n你好呀')).toEqual({ visible: '\n你好呀', blocks: ['信一'] });
        expect(splitThinkTags('<thinking>想</thinking>看這段：\n```js\nconst a = 1;\n```')).toEqual({ visible: '看這段：\n```js\nconst a = 1;\n```', blocks: ['想'] });
        // 沒有思考的空區塊不動
        expect(splitThinkTags('```\n\n```')).toEqual({ visible: '```\n\n```', blocks: [] });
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

// 2026-12-16：延遲自動回覆那條背景路徑只剝 <think>，<thinking> 整段原樣變成氣泡。
// 思考標籤一律照 utils/thinkTags.ts 拆（AGENTS.md），這裡擋住又有人寫只認 <think> 的正則。
describe('不再自己寫只認 <think> 的正則', () => {
    const ROOTS = ['apps', 'components', 'context', 'features', 'hooks', 'utils', 'worker/amsg/src'];
    const THINK_ONLY = /<think>\[\\s\\S\]/;
    const walk = (dir: string, out: string[]) => {
        let names: string[] = [];
        try { names = readdirSync(dir); } catch { return; }
        for (const name of names) {
            if (name === 'node_modules') continue;
            const full = join(dir, name);
            if (statSync(full).isDirectory()) walk(full, out);
            else if (/\.(ts|tsx)$/.test(name) && !/\.test\.ts$/.test(name)) out.push(full);
        }
    };
    it('原始碼裡沒有 /<think>[\s\S]…/ 這種只認一種名字的剝法', () => {
        const files: string[] = [];
        ROOTS.forEach(root => walk(root, files));
        expect(files.length).toBeGreaterThan(100);
        const offenders = files.filter(f => THINK_ONLY.test(readFileSync(f, 'latin1')));
        expect(offenders).toEqual([]);
    });
});
