import { beforeEach, describe, expect, it, vi } from 'vitest';

const deliverSidePrivate = vi.fn(async (_args: any) => undefined);
const landCloudSideDm = vi.fn(async (_args: any) => 2);
const blockedKeys = new Set<string>();

vi.mock('./sideMessageRun', () => ({
    deliverSidePrivate: (a: any) => deliverSidePrivate(a),
    landCloudSideDm: (a: any) => landCloudSideDm(a),
    readSideDmLast: () => ({}),
}));
vi.mock('./activeMsgClient', () => ({ ActiveMsgClient: {} }));
vi.mock('./activeMsgStore', () => ({ ActiveMsgStore: { getGlobalConfig: async () => null } }));
vi.mock('./analytics', () => ({ trackEvent: vi.fn() }));
vi.mock('./chatBlock', () => ({ isChatBlocked: (v: any) => blockedKeys.has(v.__key) }));
vi.mock('./chatLine', () => ({ lineFor: (_c: any, key: string) => key, lineView: (c: any, key: string) => ({ ...c, __key: key }) }));
vi.mock('../components/chat/sideCloudCard', () => ({}));
vi.mock('../components/chat/sideThinkRun', () => ({ canSideThink: () => true, sideThinkInputs: async () => null }));
vi.mock('./devDebug', async (orig) => ({ ...(await orig() as object), isPersonaLinesEnabled: () => true }));

const { applySideThinkCloudResult, bindSideCloud } = await import('../components/chat/sideCloud');
const { putSideCloudPending, readSideCloudPending, sideCloudCovers, takeSideCloudPending, SIDE_CLOUD_GRACE_MS } = await import('./sideCloudPending');
const { buildSideThinkCloudResult } = await import('./sideCloudJob');
const { noteSideThinkReply, readSideThinkLines } = await import('./sideThink');

const store = new Map<string, string>();
(globalThis as any).localStorage = {
    getItem: (k: string) => store.get(k) ?? null,
    setItem: (k: string, v: string) => { store.set(k, v); },
    removeItem: (k: string) => { store.delete(k); },
};

const A = { id: 'a', name: '阿澈' } as any;
const B = { id: 'b', name: '小遙' } as any;
const chain = { id: 'ch1', hop: 1, visited: ['a', 'b'] };

function result(over: Partial<Parameters<typeof buildSideThinkCloudResult>[0]> = {}) {
    const now = Date.now();
    return buildSideThinkCloudResult({
        jobId: 'a::p1#x1', charId: 'a', personaKey: 'p1', lineKey: 'a::p1', replyAt: 1000,
        events: [
            { type: 'thought', scene: { kind: 'chat', charId: 'a', personaKey: 'p1' }, thought: '想跟她說', acted: 2, at: now },
            { type: 'private', scene: { kind: 'chat', charId: 'a', personaKey: 'p1' }, speakerId: 'a', personaKey: 'p2', toName: '小號的你', messages: ['在嗎', '剛剛想到你'], why: { kind: 'miss' } as any, at: now },
            {
                type: 'dm', scene: { kind: 'chat', charId: 'a', personaKey: 'p1' }, fromId: 'a', toId: 'b', pairId: 'pair~a~b',
                content: '你今天有空嗎', thought: '想找人聊', chain,
                rounds: [{ speakerId: 'b', lines: ['有啊'], delta: 1, learned: '', at: now + 5 }], at: now,
            },
        ],
        notified: true, generatedAt: now, ...over,
    });
}

describe('私下找人交給雲端：本機讓路', () => {
    beforeEach(() => store.clear());

    it('交出去的那段到點半小時內本機不想；之後又回你的新一段照舊想', () => {
        putSideCloudPending('a::p1', { jobId: 'j1', uuid: 'u1', fireAt: 10_000, replyAt: 1000, at: 1000 });
        expect(sideCloudCovers('a::p1', 1000, 5000)).toBe(true);
        expect(sideCloudCovers('a::p1', 1000, 10_000 + SIDE_CLOUD_GRACE_MS - 1)).toBe(true);
        expect(sideCloudCovers('a::p1', 1000, 10_000 + SIDE_CLOUD_GRACE_MS)).toBe(false);
        expect(sideCloudCovers('a::p1', 2000, 5000)).toBe(false);
        expect(sideCloudCovers('a::p2', 1000, 5000)).toBe(false);
    });

    it('jobId 對不上的結果不銷（後來又交了一份，那份還在等）', () => {
        putSideCloudPending('a::p1', { jobId: 'j2', uuid: 'u2', fireAt: 10_000, replyAt: 2000, at: 2000 });
        expect(takeSideCloudPending('a::p1', 'j1')).toBeNull();
        expect(readSideCloudPending()['a::p1']?.jobId).toBe('j2');
        expect(takeSideCloudPending('a::p1', 'j2')?.uuid).toBe('u2');
        expect(readSideCloudPending()['a::p1']).toBeUndefined();
    });
});

describe('私下找人交給雲端：結果落地', () => {
    let unbind: () => void = () => undefined;
    beforeEach(() => {
        store.clear();
        blockedKeys.clear();
        deliverSidePrivate.mockClear();
        landCloudSideDm.mockClear();
        unbind();
        unbind = bindSideCloud({ characters: () => [A, B], profileBase: () => ({}) as any, apiConfig: () => ({}) as any, updateCharacter: vi.fn() });
    });

    it('還沒綁好不銷帳', async () => {
        unbind();
        expect(await applySideThinkCloudResult(result())).toBe(false);
        expect(deliverSidePrivate).not.toHaveBeenCalled();
    });

    it('私下找你一則一則落（帶當時的時間、雲端、為什麼），私訊整段交給 landCloudSideDm', async () => {
        expect(await applySideThinkCloudResult(result())).toBe(true);
        expect(deliverSidePrivate).toHaveBeenCalledTimes(2);
        const first = deliverSidePrivate.mock.calls[0][0];
        expect(first).toMatchObject({ speaker: A, personaKey: 'p2', toName: '小號的你', content: '在嗎', cloud: true });
        expect(first.from).toEqual({ chatOf: 'a', think: true, why: { kind: 'miss' } });
        expect(deliverSidePrivate.mock.calls[1][0].at).toBe(first.at + 1);
        expect(landCloudSideDm).toHaveBeenCalledTimes(1);
        const dm = landCloudSideDm.mock.calls[0][0];
        expect(dm).toMatchObject({ from: A, to: B, pairId: 'pair~a~b', content: '你今天有空嗎' });
        expect(dm.meta).toEqual({ sideFrom: { chatOf: 'a', think: true, thought: '想找人聊', chain } });
        expect(dm.rounds).toHaveLength(1);
    });

    it('同一份送到兩次只落一次', async () => {
        await applySideThinkCloudResult(result());
        expect(await applySideThinkCloudResult(result())).toBe(true);
        expect(deliverSidePrivate).toHaveBeenCalledTimes(2);
        expect(landCloudSideDm).toHaveBeenCalledTimes(1);
    });

    it('落地前那張卡的線拉黑了：私下找你不落', async () => {
        blockedKeys.add('p2');
        await applySideThinkCloudResult(result());
        expect(deliverSidePrivate).not.toHaveBeenCalled();
        expect(landCloudSideDm).toHaveBeenCalledTimes(1);
    });

    it('這一段記成想過了；之後又回你的新一段不算想過', async () => {
        noteSideThinkReply('a', 'p1', 1000);
        await applySideThinkCloudResult(result());
        const line = readSideThinkLines()['a::p1'];
        expect(line.thoughtAt).toBeGreaterThanOrEqual(1000);
        expect(line.thought).toBe('想跟她說');

        store.clear();
        noteSideThinkReply('a', 'p1', 5000);
        await applySideThinkCloudResult(result({ jobId: 'a::p1#x2' }));
        expect(readSideThinkLines()['a::p1'].thoughtAt).toBeUndefined();
    });

    it('太舊的結果丟掉', async () => {
        expect(await applySideThinkCloudResult(result(), { createdAt: Date.now() - 4 * 86_400_000 } as any)).toBe(true);
        expect(deliverSidePrivate).not.toHaveBeenCalled();
    });
});
