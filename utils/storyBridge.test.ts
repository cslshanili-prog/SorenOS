import { describe, expect, it } from 'vitest';
import type { Message } from '../types';
import {
    bridgeOf, bridgePersonas, bridgeTail, buildBridgeOpeningTask, buildBridgeRecapPrompt, formatBridgeContent, segmentsActorSaw,
} from './storyBridge';

const seg = (id: number, role: 'user' | 'assistant', content: string, onStage?: string[], extra: Record<string, unknown> = {}): Message => ({
    id, role, content, type: 'text', charId: 'story-theater:x', timestamp: id,
    metadata: { source: 'story_theater', ...(onStage ? { theaterOnStage: onStage } : {}), ...extra },
} as unknown as Message);

const history = [
    seg(1, 'user', '大家一起吃飯'),
    seg(2, 'assistant', '<scene>熱鬧的晚餐</scene>', ['a', 'b']),
    seg(3, 'user', '小林走後，阿澈不在時我跟小林說了秘密', ['b']),
    seg(4, 'assistant', '阿澈回來了[[入場|阿澈]]', ['a', 'b']),
    seg(5, 'user', '舊的', ['a', 'b'], { theaterArchived: true }),
];

describe('dateBridge 讀寫與歷史前綴', () => {
    it('壞資料當沒有；沒有 bridge 一字不差', () => {
        expect(bridgeOf({ metadata: {} })).toBeNull();
        expect(bridgeOf({ metadata: { dateBridge: { title: 'x' } } })).toBeNull();
        expect(formatBridgeContent('開場', null)).toBe('開場');
    });
    it('前情、原文接在前面', () => {
        const b = bridgeOf({ metadata: { dateBridge: { theaterId: 't', title: '下班後', recap: ' 兩人留下來 ', tail: '〔正文〕x' } } });
        expect(b).toEqual({ theaterId: 't', title: '下班後', recap: '兩人留下來', tail: '〔正文〕x' });
        expect(formatBridgeContent('開場', b)).toBe('[從劇情《下班後》接過來]\n前情：兩人留下來\n剛才的最後幾段：\n〔正文〕x\n\n開場');
        expect(formatBridgeContent('開場', { theaterId: 't', title: 'T', recap: '' })).toBe('[從劇情《T》接過來]\n\n開場');
    });
});

describe('誰能帶', () => {
    const actor = { name: '阿澈', knownPersonaKeys: ['__real__', 'p1'], primaryPersonaKey: '__real__' };
    it('旁觀、面具、都不認識時帶不過去', () => {
        expect(bridgePersonas(actor, []).ok).toBe(false);
        const mask = bridgePersonas(actor, [{ kind: 'custom', name: '騎士' }]);
        expect(mask.ok).toBe(false);
        expect(!mask.ok && mask.reason).toContain('騎士');
        expect(bridgePersonas(actor, [{ kind: 'persona', personaKey: 'zz', name: '陌生' }]).ok).toBe(false);
    });
    it('只列他認識的卡', () => {
        expect(bridgePersonas(actor, [{ kind: 'persona', personaKey: 'p1', name: 'A' }, { kind: 'persona', personaKey: 'zz', name: 'B' }]))
            .toEqual({ ok: true, personaKeys: ['p1'] });
    });
});

describe('段落', () => {
    it('只挑他在場的（舊訊息沒記＝在場）', () => {
        expect(segmentsActorSaw(history, 'a').map(m => m.id)).toEqual([1, 2, 4, 5]);
    });
    it('最後幾段原文：不含歸檔、剝標籤、0 段是空的', () => {
        const tail = bridgeTail(history, 'a', 2, '妹妹');
        expect(tail).toBe('〔正文〕熱鬧的晚餐\n\n〔正文〕阿澈回來了');
        expect(bridgeTail(history, 'a', 0, '妹妹')).toBe('');
        expect(bridgeTail(history, 'a', 9, '妹妹')).toContain('〔妹妹〕大家一起吃飯');
    });
    it('前情提示詞：只帶他在場的段落；開場任務停在留給你回應', () => {
        const p = buildBridgeRecapPrompt({ title: '下班後', actorName: '阿澈', userName: '妹妹', seen: segmentsActorSaw(history, 'a'), othersGone: ['小林'] });
        expect(p.user).not.toContain('秘密');
        expect(p.system).toContain('「小林」已經離開或不在');
        const task = buildBridgeOpeningTask({ theaterId: 't', title: '下班後', recap: '兩人留下來' }, '阿澈', '妹妹');
        expect(task).toContain('只剩阿澈和妹妹兩個人');
        expect(task).toContain('不要重新安排見面');
    });
});
