import { describe, expect, it } from 'vitest';
import { parseTranscript } from './relationshipChat';
import { pairTranscript } from './pairLine';
import { adjustArchivedThru, pairTurnRefs, planDeleteMessages, planDeleteTurns, planEditMessage, planEditTurn, planRewindFrom } from './pairLineEdit';

const P = 'pair~a~b';
const m = (id: number, speaker: 'a' | 'b', content: string) =>
    ({ id, charId: P, role: 'assistant', type: 'text', content, timestamp: 1000 + id, metadata: { pairSpeakerId: speaker } }) as any;
// 第 2 則是兩行
const msgs = [m(1, 'a', '早'), m(2, 'b', '早安\n今天好冷'), m(3, 'a', '要不要喝熱的'), m(4, 'b', '好')];

describe('腳本一行一行對回訊息', () => {
    it('跟查手機看到的腳本行數、順序一致（多行訊息每行算一行）', () => {
        const refs = pairTurnRefs(msgs, 'a');
        const turns = parseTranscript(pairTranscript(msgs, 'a'));
        expect(refs.map(r => [r.isMe, r.text])).toEqual(turns.map(t => [t.isMe, t.text]));
        expect(refs.map(r => [r.messageId, r.part])).toEqual([[1, 0], [2, 0], [2, 1], [3, 0], [4, 0]]);
    });
});

describe('刪改計畫', () => {
    it('查手機刪幾行：整則刪光的刪掉、刪一部分的改內容', () => {
        const plan = planDeleteTurns(msgs, 'a', [2, 4]);
        expect(plan.deleteIds).toEqual([4]);
        expect(plan.updates).toEqual([{ id: 2, content: '早安' }]);
        expect(plan.removedTurns).toEqual([2, 4]);
    });

    it('查手機改一行：只換那一行，說話的人不變', () => {
        expect(planEditTurn(msgs, 'b', 2, '冷死了')).toEqual({ deleteIds: [], updates: [{ id: 2, content: '早安\n冷死了' }], removedTurns: [] });
        expect(planEditTurn(msgs, 'a', 9, 'x')).toBeNull();
        expect(planEditTurn(msgs, 'a', 0, '  ')).toBeNull();
    });

    it('角色私聊頁整則刪：拿掉的行照腳本算', () => {
        expect(planDeleteMessages(msgs, 'a', [2]).removedTurns).toEqual([1, 2]);
    });

    it('從這則開始全刪', () => {
        const plan = planRewindFrom(msgs, 'a', 3);
        expect(plan.deleteIds).toEqual([3, 4]);
        expect(plan.removedTurns).toEqual([3, 4]);
        expect(planRewindFrom(msgs, 'a', 99).deleteIds).toEqual([]);
    });

    it('角色私聊頁改一整則：少了幾行算拿掉、多了幾行記下來', () => {
        expect(planEditMessage(msgs, 'a', 2, '只剩一行')).toMatchObject({ updates: [{ id: 2, content: '只剩一行' }], removedTurns: [2] });
        expect(planEditMessage(msgs, 'a', 1, '早\n吃了嗎')).toMatchObject({ grow: { at: 0, by: 1 } });
        expect(planEditMessage(msgs, 'a', 1, '  \n ')).toBeNull();
        expect(adjustArchivedThru(3, [], { at: 0, by: 1 })).toBe(4);
        expect(adjustArchivedThru(3, [], { at: 4, by: 1 })).toBe(3);
    });

    it('話題盒水位線：拿掉的行在水位線以內才退', () => {
        expect(adjustArchivedThru(3, [1, 2, 4])).toBe(1);
        expect(adjustArchivedThru(undefined, [0])).toBe(0);
        expect(adjustArchivedThru(2, [5])).toBe(2);
    });
});
