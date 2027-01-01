import { describe, it, expect } from 'vitest';
import { currentUserTurn, replyTurnNote, REPLY_TURN_CHARS, REPLY_TURN_MAX } from './replyTurn';

// 這一輪要回的（2027-01-02）：角色回了好幾天前 Napa 晚餐那句，因為用戶那句太短、後面排了好幾萬字的背景
const msg = (id: number, role: string, content: string, metadata?: any): any => ({ id, charId: 'c1', role, type: 'text', content, timestamp: id, ...(metadata ? { metadata } : {}) });

describe('這一輪要回的', () => {
    it('角色上次回覆之後用戶傳的那幾句，照順序', () => {
        const list = [msg(1, 'user', '早'), msg(2, 'assistant', '早安'), msg(3, 'user', 'sounds intriguing'), msg(4, 'user', '說說看')];
        expect(currentUserTurn(list).map(m => m.id)).toEqual([3, 4]);
        const note = replyTurnNote(list, 'Julian', 'Lily');
        expect(note.startsWith('[這一輪要回的]')).toBe(true);
        expect(note).toContain('Lily在聊天記錄最後傳來的是：');
        expect(note).toContain('「sounds intriguing」\n「說說看」');
        expect(note).toContain('你這一輪回的是這幾句');
        expect(note).toContain('不是Lily現在對你說的');
    });

    it('只有一句時說「這句」', () => {
        expect(replyTurnNote([msg(1, 'user', '在嗎')], '阿一', '小明')).toContain('你這一輪回的是這句。');
    });

    it('隱藏的提示、系統訊息、閃電催一下不算，也不擋', () => {
        const list = [msg(1, 'assistant', '在'), msg(2, 'user', '你看'), msg(3, 'system', '時間跳過'), msg(4, 'user', '提示', { hidden: true }), msg(5, 'user', '催', { proactiveHint: true })];
        expect(currentUserTurn(list).map(m => m.id)).toEqual([2]);
    });

    it('最後是角色的話（主動開口）或見面的段落：不補', () => {
        expect(replyTurnNote([msg(1, 'user', '在嗎'), msg(2, 'assistant', '在')], 'A', 'B')).toBe('');
        expect(replyTurnNote([msg(1, 'user', '見面裡說的', { source: 'date' })], 'A', 'B')).toBe('');
        expect(replyTurnNote([], 'A', 'B')).toBe('');
    });

    it('連發很多則只留最後幾則，太長的截斷，空白收成一格', () => {
        const many = Array.from({ length: REPLY_TURN_MAX + 3 }, (_, i) => msg(i + 1, 'user', `第${i + 1}句`));
        const note = replyTurnNote(many, 'A', 'B');
        expect(note).not.toContain('「第1句」');
        expect(note).toContain(`「第${REPLY_TURN_MAX + 3}句」`);
        expect(note.match(/「第/g)?.length).toBe(REPLY_TURN_MAX);
        const long = replyTurnNote([msg(1, 'user', `${'字'.repeat(REPLY_TURN_CHARS + 20)}\n\n尾巴`)], 'A', 'B');
        expect(long).toContain(`「${'字'.repeat(REPLY_TURN_CHARS)}…」`);
        expect(replyTurnNote([msg(1, 'user', '一\n\n二')], 'A', 'B')).toContain('「一 二」');
    });
});
