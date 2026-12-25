import { describe, expect, it } from 'vitest';

import type { Message } from '../../types';
import { buildMemoDraftPrompt, parseMemoDraft } from './memoDraft';

// 私聊長按「記到記事牆」（plans/memory-memos.md 第 2 批）：提示詞只記那一則、回的每條都算那一則

const T0 = new Date(2026, 11, 24, 15, 0).getTime();
const msg = (id: number, role: 'user' | 'assistant', content: string, ts = T0 + id * 60_000): Message => ({
    id, charId: 'c1', role, type: 'text', content, timestamp: ts,
} as Message);

const messages = [
    msg(10, 'user', '我妹妹下週要來台北'),
    msg(11, 'assistant', '那要不要一起吃飯？'),
    msg(12, 'user', '好啊，不過她對貓毛過敏，別約貓咖'),
];

describe('幫寫一句的提示詞', () => {
    it('分出前面幾則和要記的這則、帶已經記得的、行首照故事的時鐘', () => {
        const { system, user } = buildMemoDraftPrompt({
            charName: '小雨', userLabel: 'Lily', messages, targetIndex: 2,
            known: [{ id: 'k1', text: 'Lily有一個妹妹', date: '12/20' }],
            timeOf: m => m.timestamp - 19 * 24 * 60 * 60 * 1000,
        });
        expect(system).toContain('小雨寫「我」，對方寫「Lily」');
        expect(system).toContain('- taste 喜好與禁忌');
        expect(system).toContain('"replaces": "K3"');
        expect(user).toContain('K0. [12/20] Lily有一個妹妹');
        expect(user).toContain('## 前面幾則\n[M0] [2026-12-05 15:10]');
        expect(user).toMatch(/## 要記的這則\n\[M2\] \[2026-12-05 15:12\] .*貓毛過敏/);
    });
    it('沒有已經記得的就不提 replaces', () => {
        const { system, user } = buildMemoDraftPrompt({ charName: '小雨', userLabel: 'Lily', messages: messages.slice(2), targetIndex: 0 });
        expect(system).not.toContain('replaces');
        expect(user).not.toContain('前面幾則');
    });
});

describe('讀回覆', () => {
    const ctx = {
        charId: 'c1', charName: '小雨', userLabel: 'Lily', messages, targetIndex: 2,
        people: [{ id: 'c2', name: '阿哲' }],
        known: [{ id: 'k1', text: 'Lily的妹妹喜歡貓' }],
        timeOf: (m: Message) => m.timestamp - 19 * 24 * 60 * 60 * 1000,
        now: T0 + DAY_MS(),
    };
    function DAY_MS() { return 24 * 60 * 60 * 1000; }

    it('每條都算那一則：時間、故事日、來源；最多三條、標成手寫', () => {
        const raw = '```json\n[{"memo":"Lily的妹妹對貓毛過敏","kind":"people","about":"Lily","from":"M0","replaces":"K0"},'
            + '{"memo":"Lily的妹妹下週來台北","kind":"people","about":"Lily"},'
            + '{"memo":"我想約Lily和妹妹吃飯","kind":"thought"},{"memo":"多的一條","kind":"item"}]\n```';
        const out = parseMemoDraft(raw, ctx);
        expect(out).toHaveLength(3);
        expect(out[0].memo).toMatchObject({
            text: 'Lily的妹妹對貓毛過敏', kind: 'people', subject: 'user', at: messages[2].timestamp,
            storyDateKey: '2026-12-05', source: { kind: 'chat', messageId: 12 }, origin: 'manual',
        });
        expect(out[0].replacesId).toBe('k1');
        expect(out[2].memo).toMatchObject({ kind: 'thought', subject: 'self' });
    });
    it('讀不出來回空陣列', () => {
        expect(parseMemoDraft('抱歉我不知道', ctx)).toEqual([]);
        expect(parseMemoDraft('', ctx)).toEqual([]);
    });
});
