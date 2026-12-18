import { describe, expect, it } from 'vitest';
import { aiDisplayParts, displayPartsAfterRegex } from './dateDisplayParts';
import { runLiveRegex } from './dateLiveRegex';
import type { MeetingRegexScript } from './meetingPreset/types';

const script = (over: Partial<MeetingRegexScript>): MeetingRegexScript => ({
    id: 'r1', scriptName: 'r1', findRegex: '', replaceString: '', trimStrings: [], placement: [2],
    disabled: false, markdownOnly: true, promptOnly: false, runOnEdit: true, substituteRegex: 0, minDepth: null, maxDepth: null,
    ...over,
});
const env = { charName: '煦', userName: 'Liora', vars: {}, globalVars: {}, randomSeed: 11 };

// 生成中那則把顯示正則交給背景執行緒，回來接 displayPartsAfterRegex；寫完那則在列表走 aiDisplayParts。
// 兩邊要一模一樣，寫完換上時才不會跳
describe('生成中與寫完的顯示同一份', () => {
    const card = script({ findRegex: '/<gossip>([\\s\\S]*?)<\\/gossip>/g', replaceString: '```html\n<div class="g">$1 {{random::a::b::c}}</div>\n```' });
    const shown = '「早。」\n*他笑了笑*\n<gossip>八卦</gossip>\n「走吧。」';

    it('有預設：拆成文字段和卡片', () => {
        const viaWorker = displayPartsAfterRegex(runLiveRegex(shown, [card], env, 'display', 0, env.randomSeed), true);
        expect(viaWorker).toEqual(aiDisplayParts(shown, { regex: [card], env, depth: 0 }));
        expect(viaWorker.some(p => p.type === 'html')).toBe(true);
    });

    it('內建規則：不切卡片', () => {
        expect(displayPartsAfterRegex(shown, false)).toEqual(aiDisplayParts(shown, { regex: null, env }));
        expect(displayPartsAfterRegex(shown, false).every(p => p.type === 'text')).toBe(true);
    });
});
