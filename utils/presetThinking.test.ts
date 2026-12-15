import { describe, expect, it } from 'vitest';
import { messagesCarryPresetThinking, PRESET_THINKING_MARK, presetThinkingEntry, presetThinkingLock } from './presetThinking';

// 預設自帶思考格式（2026-12-16，「情书·线上」預設實測）

const lettersEntry = {
    id: 'nuojiji_thinking_custom',
    name: 'Thinking / 雙信思考引導',
    enabled: true,
    content: '<thinking>\n每轮在本区域呈现两封信：角色信在前，情书信在后。\n以“To {{user}}”开头。\n</thinking>',
};

describe('presetThinkingEntry', () => {
    it('開著、整條用 <thinking> 包起來的條目＝思考歸預設管', () => {
        expect(presetThinkingEntry([{ id: 'a', name: '主提示', enabled: true, content: '<concept>情书</concept>' }, lettersEntry]))
            .toEqual({ id: 'nuojiji_thinking_custom', name: 'Thinking / 雙信思考引導', tag: 'thinking' });
    });

    it('<think> 也認，格式行照預設自己用的標籤講', () => {
        const entry = presetThinkingEntry([{ id: 'cot', name: 'CoT', enabled: true, content: '<think>先想清楚人物現在的處境、情緒和這一輪要回應的重點，再開始寫。</think>' }]);
        expect(entry?.tag).toBe('think');
        expect(presetThinkingLock(entry!, '小明')).toContain('<think> 開頭、</think> 結尾');
    });

    it('關掉的、資料佔位、「不要輸出 <think></think>」這種空殼都不算', () => {
        expect(presetThinkingEntry([{ ...lettersEntry, enabled: false }])).toBeNull();
        expect(presetThinkingEntry([{ id: 'chatHistory', name: '聊天記錄', enabled: true, content: '<thinking>這是佔位裡不該出現的字但就算有也不算數</thinking>', slot: 'chatHistory' }])).toBeNull();
        expect(presetThinkingEntry([{ id: 'x', name: '禁止', enabled: true, content: '不要輸出 <think></think> 標籤。' }])).toBeNull();
        expect(presetThinkingEntry([{ id: 'y', name: '短', enabled: true, content: '<thinking>想一下</thinking>' }])).toBeNull();
        expect(presetThinkingEntry(undefined)).toBeNull();
    });
});

describe('presetThinkingLock／messagesCarryPresetThinking', () => {
    it('格式行帶標記、條目名字、對方名字；worker 從 messages 認得出來', () => {
        const lock = presetThinkingLock(presetThinkingEntry([lettersEntry])!, 'Lily');
        expect(lock.startsWith(PRESET_THINKING_MARK)).toBe(true);
        expect(lock).toContain('「Thinking / 雙信思考引導」');
        expect(lock).toContain('發給Lily');
        expect(messagesCarryPresetThinking([{ content: '你是誰' }, { content: lock }])).toBe(true);
        expect(messagesCarryPresetThinking([{ content: [{ type: 'text', text: lock }] }])).toBe(true);
        expect(messagesCarryPresetThinking([{ content: '你是誰' }])).toBe(false);
        expect(messagesCarryPresetThinking(undefined)).toBe(false);
    });
});
