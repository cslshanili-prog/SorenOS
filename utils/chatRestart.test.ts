import { describe, expect, it } from 'vitest';
import { lineMemories, lineMemoryNodes, onThisLine, restartLinePatch, restartMessageIds } from './chatRestart';

describe('私聊重新開始：哪些算這條線', () => {
    it('寫了卡鍵照卡分；沒寫的是主線的', () => {
        expect(onThisLine(undefined, 'pA', 'pA')).toBe(true);
        expect(onThisLine(undefined, 'pB', 'pA')).toBe(false);
        expect(onThisLine('pB', 'pB', 'pA')).toBe(true);
        expect(onThisLine('pA', 'pB', 'pA')).toBe(false);
        expect(onThisLine(undefined, undefined, undefined)).toBe(true);
    });

    it('記憶宮殿：群聊來的不算，別條線的不算', () => {
        const nodes = [
            { id: '1' }, { id: '2', personaKey: 'pB' }, { id: '3', groupId: 'g1' }, { id: '4', personaKey: 'pA' },
        ] as any[];
        expect(lineMemoryNodes(nodes, 'pA', 'pA').map(n => n.id)).toEqual(['1', '4']);
        expect(lineMemoryNodes(nodes, 'pB', 'pA').map(n => n.id)).toEqual(['2']);
    });

    it('日度記憶照線篩', () => {
        const mems = [{ id: 'a' }, { id: 'b', personaKey: 'pB' }] as any[];
        expect(lineMemories(mems, 'pB', 'pA').map(m => m.id)).toEqual(['b']);
    });

    it('見面的訊息不刪', () => {
        const msgs = [{ id: 1 }, { id: 2, metadata: { source: 'date' } }, { id: 3, metadata: { source: 'call' } }] as any[];
        expect(restartMessageIds(msgs)).toEqual([1, 3]);
    });

    it('沒勾記憶只歸零上下文起點；勾了連印象、注入快照一起清', () => {
        expect(Object.keys(restartLinePatch({ memories: false, bond: false }))).toEqual(['contextUserStartMessageId', 'hideBeforeMessageId']);
        expect(restartLinePatch({ memories: true, bond: false })).toHaveProperty('impression', undefined);
    });
});
