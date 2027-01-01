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
        expect(presetThinkingEntry([{ id: 'y', name: '關掉思考', enabled: true, content: '<think>\n\n</think>' }])).toBeNull();
        expect(presetThinkingEntry([{ id: 'z', name: '禁用', enabled: true, content: '禁用思考：<think>略</think>' }])).toBeNull();
        expect(presetThinkingEntry([{ id: 'w', name: '正文', enabled: true, content: '正文裡不要出現 <thinking> 標籤，也別寫分析。' }])).toBeNull();
        expect(presetThinkingEntry(undefined)).toBeNull();
    });
});

describe('放寬（2027-01-01，網友：自己加了「務必寫在 <thinking>…</thinking> 之間」，信還是漏成氣泡）', () => {
    const P = (id: string, content: string, extra: Record<string, unknown> = {}) => ({ id, name: id, enabled: true, content, ...extra });

    it('一句話叫模型寫在標籤裡＝算（網友加的那一句）', () => {
        expect(presetThinkingEntry([P('格式', '思考鏈及兩封信務必寫在 <thinking>…</thinking> 之間輸出，寫完關上標籤，再寫正式回覆。')]))
            .toEqual({ id: '格式', name: '格式', tag: 'thinking' });
        expect(presetThinkingEntry([P('fmt', '不要省略，回覆前先在<think>標籤內完成思考，再寫正文。')])?.tag).toBe('think');
        expect(presetThinkingEntry([P('en', 'Always wrap your reasoning inside <thinking> tags before replying.')])?.tag).toBe('thinking');
    });

    it('開頭、結尾分在不同條目＝算，記中間那段內容的條目', () => {
        expect(presetThinkingEntry([
            P('主提示', '你是一位作家。'),
            P('思考開始', '<thinking>'),
            P('雙信', '每輪在本區域呈現兩封信，一封角色信，一封情書，各一百字以上。'),
            P('思考結束', '</thinking>'),
        ])).toEqual({ id: '雙信', name: '雙信', tag: 'thinking' });
        // 中間好幾條：格式行把它們都點名
        const many = presetThinkingEntry([
            P('思考開始', '<thinking>'),
            P('步驟一', '先寫一封給對方的信，一百字以上，用第一人稱。'),
            P('步驟二', '再寫一封給自己的信，一百字以上，寫心裡沒說出口的。'),
            P('思考結束', '</thinking>'),
        ]);
        expect(many).toEqual({ id: '步驟一', name: '步驟一」「步驟二', tag: 'thinking' });
        expect(presetThinkingLock(many!, 'Lily')).toContain('預設的「步驟一」「步驟二」要你寫的東西');
        // 關掉中間那條、剩下開頭結尾兩個空殼：不算
        expect(presetThinkingEntry([P('思考開始', '<thinking>'), P('思考結束', '</thinking>')])).toBeNull();
    });

    it('條目名字就是標籤、內文是那一區要寫的東西＝算', () => {
        expect(presetThinkingEntry([P('<thinking>', '每輪在本區域呈現兩封信，一封角色信，一封情書，各一百字以上。')])?.tag).toBe('thinking');
        expect(presetThinkingEntry([P('<thinking>', '略')])).toBeNull();
    });

    it('短的格式範本、帶屬性的標籤也算', () => {
        expect(presetThinkingEntry([P('輸出格式', '【輸出格式】\n<thinking>\n（在此思考）\n</thinking>\n<content>正文</content>')])?.tag).toBe('thinking');
        expect(presetThinkingEntry([P('cot', '<thinking lang="zh">\n先想清楚人物現在的處境、情緒和這一輪要回應的重點。\n</thinking>')])?.tag).toBe('thinking');
    });

    it('assistant 的預填拿來跳過思考的（短、空）不算；長的照舊算', () => {
        expect(presetThinkingEntry([P('預填', '<think>\n我會直接回覆。\n</think>', { role: 'assistant' })])).toBeNull();
        expect(presetThinkingEntry([P('預填', '好的，我會把思考寫在<thinking>裡', { role: 'assistant' })])).toBeNull();
        expect(presetThinkingEntry([P('預填', '<thinking>\n先想清楚人物現在的處境、情緒和這一輪要回應的重點。\n</thinking>', { role: 'assistant' })])?.tag).toBe('thinking');
    });

    it('資料佔位、關掉的條目不參與分段判斷', () => {
        expect(presetThinkingEntry([
            P('思考開始', '<thinking>'),
            P('雙信', '每輪在本區域呈現兩封信，一封角色信，一封情書，各一百字以上。', { enabled: false }),
            P('思考結束', '</thinking>'),
        ])).toBeNull();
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
