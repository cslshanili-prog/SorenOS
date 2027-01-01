import { describe, it, expect } from 'vitest';
import {
    appendBeforeFlaggedPrefill, appendBeforePrefill, aroundPrefill, dropEchoedPrefill, endsWithPrefill,
    flaggedThinkPrefill, prefillOpensThink, previewWithPrefill,
} from './presetPrefill';
import { splitThinkTags } from './thinkTags';

// 預填要在整串最後（2027-01-02）：往最後補東西一律插在預填前面
describe('預填留在最後', () => {
    const prefill = { role: 'assistant', content: '<thinking>\n' };
    const body = [{ role: 'system', content: '設定' }, { role: 'user', content: '在嗎' }];

    it('認預填只認同一個物件，不照 role 猜', () => {
        expect(endsWithPrefill([...body, prefill], prefill)).toBe(true);
        expect(endsWithPrefill([...body, { ...prefill }], prefill)).toBe(false);
        expect(endsWithPrefill([...body, prefill], null)).toBe(false);
        expect(endsWithPrefill([], prefill)).toBe(false);
    });

    it('有預填：插在它前面；沒有：接在最後', () => {
        const extra = [{ role: 'system', content: '底線' }];
        expect(appendBeforePrefill([...body, prefill], extra, prefill)).toEqual([...body, ...extra, prefill]);
        expect(appendBeforePrefill(body, extra, prefill)).toEqual([...body, ...extra]);
        // 聊天記錄本來以角色的話結尾：不是預填，照舊接在最後
        const endsWithChar = [...body, { role: 'assistant', content: '我在' }];
        expect(appendBeforePrefill(endsWithChar, extra, prefill)).toEqual([...endsWithChar, ...extra]);
        const same = [...body, prefill];
        expect(appendBeforePrefill(same, [], prefill)).toBe(same);
    });

    it('aroundPrefill：中間那串交給 fn，預填接回最後', () => {
        const seen: unknown[] = [];
        const out = aroundPrefill([...body, prefill], prefill, list => { seen.push(list[list.length - 1]); return [...list, { role: 'user', content: '接著說' }]; });
        expect(seen[0]).toEqual(body[1]);
        expect(out[out.length - 1]).toBe(prefill);
        expect(out[out.length - 2]).toEqual({ role: 'user', content: '接著說' });
    });

    it('雲端：照打包時的旗標；最後一則不是 assistant 就照舊補在最後', () => {
        const extra = [{ role: 'system', content: '時效段' }];
        expect(appendBeforeFlaggedPrefill([...body, prefill], extra, true)).toEqual([...body, ...extra, prefill]);
        expect(appendBeforeFlaggedPrefill([...body, prefill], extra, false)).toEqual([...body, prefill, ...extra]);
        expect(appendBeforeFlaggedPrefill(body, extra, true)).toEqual([...body, ...extra]);
    });

    it('flaggedThinkPrefill：只交打開了思考標籤的那則', () => {
        expect(flaggedThinkPrefill({ messages: [...body, prefill], prefillTail: true })).toBe('<thinking>\n');
        expect(flaggedThinkPrefill({ messages: [...body, prefill] })).toBeUndefined();
        expect(flaggedThinkPrefill({ messages: [...body, { role: 'assistant', content: '好的：' }], prefillTail: true })).toBeUndefined();
        expect(flaggedThinkPrefill(null)).toBeUndefined();
    });
});

describe('預填打開了思考標籤', () => {
    it('打開沒關才算', () => {
        expect(prefillOpensThink('<thinking>\n')).toBe(true);
        expect(prefillOpensThink('<think>我先想想')).toBe(true);
        expect(prefillOpensThink('<thinking>想好了</thinking>\n')).toBe(false);
        expect(prefillOpensThink('好的，我接著寫：')).toBe(false);
        expect(prefillOpensThink(undefined)).toBe(false);
    });

    it('模型沒思考直接回：回覆原樣、拆完整段都是回覆', () => {
        const reply = dropEchoedPrefill('好啊，今晚見。', '<thinking>\n');
        expect(reply).toBe('好啊，今晚見。');
        expect(splitThinkTags(reply)).toMatchObject({ visible: '好啊，今晚見。', blocks: [] });
    });

    it('模型接著寫了思考：回覆只有結尾標籤，前面那段是思考', () => {
        const reply = dropEchoedPrefill('兩封信……\n</thinking>\n好啊，今晚見。', '<thinking>\n');
        const split = splitThinkTags(reply);
        expect(split.visible.trim()).toBe('好啊，今晚見。');
        expect(split.blocks.join('')).toContain('兩封信');
    });

    it('中轉照抄預填：拿掉照抄的那段，不會把沒思考的回覆吞掉', () => {
        expect(dropEchoedPrefill('<thinking>\n好啊，今晚見。', '<thinking>\n')).toBe('好啊，今晚見。');
        const thought = dropEchoedPrefill('<thinking>\n想一想</thinking>好啊', '<thinking>\n');
        expect(splitThinkTags(thought).visible.trim()).toBe('好啊');
    });

    it('預填沒打開思考標籤：回覆一律不動', () => {
        expect(dropEchoedPrefill('好的，我接著寫：嗯', '好的，我接著寫：')).toBe('好的，我接著寫：嗯');
        expect(dropEchoedPrefill('<thinking>x</thinking>y', null)).toBe('<thinking>x</thinking>y');
    });

    it('串流預覽：還沒收到結尾標籤前都當思考看，已經照抄的不重複接', () => {
        expect(previewWithPrefill('兩封信', '<thinking>\n')).toBe('<thinking>\n兩封信');
        expect(splitThinkTags(previewWithPrefill('兩封信', '<thinking>\n')).visible.trim()).toBe('');
        expect(previewWithPrefill('<thinking>\n兩封信', '<thinking>\n')).toBe('<thinking>\n兩封信');
        expect(previewWithPrefill('好啊', '好的：')).toBe('好啊');
    });
});
