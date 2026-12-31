import { describe, expect, it } from 'vitest';
import { parseCallAssistantMessage } from './callReplyFormat';
import { assembleGroupPreset, groupFormatLock } from './groupPresetSession';
import { buildDirectorInstruction, buildRoundRobinInstruction, withPresetThinkingRule, withoutGroupStyle } from './groupChat/prompts';
import { PRESET_THINKING_MARK } from './presetThinking';

// 電話、群聊套的預設自帶思考條目＝思考歸預設管（2026-12-31 小 bug，plans/preset-library.md「補：預設自帶的思考格式」）

const lettersEntry = {
    id: 'nuojiji_thinking_custom',
    name: 'Thinking / 雙信思考引導',
    enabled: true,
    role: 'system',
    content: '<thinking>\n每轮在本区域呈现两封信：角色信在前，情书信在后。\n以“To {{user}}”开头。\n</thinking>',
};
const doc = (withThinking: boolean): any => ({
    schema: 'soren.meeting-preset', version: 1, name: '情书', generation: {}, regexScripts: [], groups: [], globalVars: {},
    prompts: [
        { id: 'main', name: '主提示', enabled: true, role: 'system', content: '你要扮演{{char}}。' },
        ...(withThinking ? [lettersEntry] : []),
        { id: 'chatHistory', name: '聊天記錄', enabled: true, role: 'system', content: '', slot: 'chatHistory' },
    ],
});
const history = { text: '小星: 晚安', attachedImages: [], attachedImagesNote: '' };

describe('電話：心象卡片照預設的標籤', () => {
    const message = { reasoning_content: '使用者在問晚餐。我應該…', content: '<thinking>To 小星\n今天的雨很好聽。</thinking>\n喂，你到家了嗎？' };

    it('思考歸預設管：有標籤那塊就只放它，原生思考不混進來', () => {
        const parsed = parseCallAssistantMessage(message, true, true);
        expect(parsed.text).toBe('喂，你到家了嗎？');
        expect(parsed.thinkingChain).toBe('To 小星\n今天的雨很好聽。');
    });

    it('沒寫標籤就退回原生思考；平常照舊接在一起', () => {
        expect(parseCallAssistantMessage({ reasoning_content: '先想想', content: '喂？' }, true, true).thinkingChain).toBe('先想想');
        expect(parseCallAssistantMessage(message, true).thinkingChain).toBe('使用者在問晚餐。我應該…\n\nTo 小星\n今天的雨很好聽。');
    });

    it('只有結尾的標籤：前面全部是那一塊', () => {
        const parsed = parseCallAssistantMessage({ content: 'To 小星\n雨停了。</thinking>\n到家了沒？' }, true, true);
        expect(parsed.text).toBe('到家了沒？');
        expect(parsed.thinkingChain).toBe('To 小星\n雨停了。');
    });
});

describe('群聊：預設自帶思考條目', () => {
    it('沒有這種條目時格式行一字不差', () => {
        expect(groupFormatLock('director')).toBe(groupFormatLock('director', undefined, null));
        expect(groupFormatLock('roundRobin', '阿澈')).toBe(groupFormatLock('roundRobin', '阿澈', null));
        expect(groupFormatLock('director')).not.toContain(PRESET_THINKING_MARK);
        const plain = assembleGroupPreset({ doc: doc(false), mode: 'director', scene: '場景', members: '成員', task: '任務', memberNames: ['阿澈'], userName: '小星' });
        expect(JSON.stringify(plain)).not.toContain(PRESET_THINKING_MARK);
    });

    it('有：格式行改成先寫標籤那塊、再只放 JSON／台詞', () => {
        const director = assembleGroupPreset({ doc: doc(true), mode: 'director', scene: '場景', members: '成員', task: '任務', memberNames: ['阿澈', '小遙'], userName: '小星' });
        const lastDirector = String(director[director.length - 1].content);
        expect(lastDirector.startsWith('【輸出格式（最後確認）】' + PRESET_THINKING_MARK)).toBe(true);
        expect(lastDirector).toContain('<thinking> 開頭、</thinking> 結尾');
        expect(lastDirector).toContain('JSON 陣列');
        const turn = assembleGroupPreset({ doc: doc(true), mode: 'roundRobin', scene: '場景', members: '成員', task: '任務', memberNames: ['阿澈'], userName: '小星' });
        const lastTurn = String(turn[turn.length - 1].content);
        expect(lastTurn).toContain('雙信思考引導');
        expect(lastTurn).toContain('只輸出「阿澈」自己要在群裡發的話');
    });

    it('任務裡「不要寫思考」那句換成寫在標籤裡（兩種模式都換得到）', () => {
        const entry = { name: 'Thinking / 雙信思考引導', tag: 'thinking' };
        const director = withoutGroupStyle(buildDirectorInstruction(history, ''));
        const swappedDirector = withPresetThinkingRule(director, 'director', entry);
        expect(swappedDirector).not.toBe(director);
        expect(swappedDirector).not.toContain('**不要**輸出思考過程、分析、`<thinking>` 之類的標籤');
        expect(swappedDirector).toContain('在 JSON 陣列之前');
        const turn = buildRoundRobinInstruction('阿澈', history, '');
        const swappedTurn = withPresetThinkingRule(turn, 'roundRobin', entry);
        expect(swappedTurn).not.toBe(turn);
        expect(swappedTurn).toContain('**台詞以外的寫進標籤**');
        expect(swappedTurn).toContain('關上標籤後第一行就是你要發的第一句');
    });

    it('內建的指令字樣沒變（抽成常數只是為了換得準）', () => {
        expect(buildDirectorInstruction(history, '')).toContain('- content 裡只放角色真的會發在群裡的話。**不要**輸出思考過程、分析、`<thinking>` 之類的標籤，也不要寫「讓我看看現在的狀況」');
        expect(buildRoundRobinInstruction('阿澈', history, '')).toContain('9. **只寫台詞，不寫思考**：直接輸出你要在群裡發的話，第一行就是你要發的第一句。不要輸出思考過程、分析、`<thinking>` 之類的標籤，不要寫「讓我看看現在的狀況」');
    });
});
