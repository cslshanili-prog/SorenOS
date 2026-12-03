import { describe, it, expect } from 'vitest';
import { groupingNeighbor, isActionBubble } from './chatActionGroup';

const ai = (content: string) => ({ role: 'assistant' as const, type: 'text' as const, content, metadata: undefined });
const me = (content: string) => ({ role: 'user' as const, type: 'text' as const, content, metadata: undefined });

describe('動作旁白不佔分組', () => {
    it('認得動作旁白；你的訊息、語氣標籤、一般台詞不算', () => {
        expect(isActionBubble(ai('（揉了揉眼睛）'))).toBe(true);
        expect(isActionBubble(ai('剛睡醒'))).toBe(false);
        expect(isActionBubble(me('（揉了揉眼睛）'))).toBe(false);
        expect(isActionBubble(ai('(laughs)'))).toBe(false);
    });

    it('一輪開頭是動作：第一句台詞往前找會跳過動作，碰到你的訊息 → 它就是組首', () => {
        const list = [me('早'), ai('（揉了揉眼睛）'), ai('剛睡醒'), ai('你呢')];
        expect(groupingNeighbor(list, 2, -1)).toBe(list[0]);
        // 動作自己照實際鄰居
        expect(groupingNeighbor(list, 1, -1)).toBe(list[0]);
        expect(groupingNeighbor(list, 1, 1)).toBe(list[2]);
    });

    it('一輪結尾是動作：最後一句台詞往後找跳過動作 → 沒有下一則，它就是組末', () => {
        const list = [ai('晚安'), ai('（關了燈）')];
        expect(groupingNeighbor(list, 0, 1)).toBeNull();
    });

    it('動作夾在中間：前後台詞照樣同一組', () => {
        const list = [ai('等等'), ai('（翻了個身）'), ai('好了')];
        expect(groupingNeighbor(list, 2, -1)).toBe(list[0]);
        expect(groupingNeighbor(list, 0, 1)).toBe(list[2]);
    });
});
