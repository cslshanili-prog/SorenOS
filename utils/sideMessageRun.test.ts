import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { CharacterProfile, UserProfile } from '../types';

// 角色私聊一回合換成假的：照腳本回、記下誰被叫
type Round = { aReplied: boolean; added: number; result: { aEnded?: boolean }; savedIds?: number[] };
const calls: Array<{ a: string; b: string; asB?: string; aReplyOnly?: boolean; endNote?: boolean; model?: string }> = [];
let script: Round[] = [];
vi.mock('./pairChatRun', () => ({
    runPairRound: vi.fn(async (p: any) => {
        calls.push({ a: p.a.id, b: p.b.id, asB: p.asB, aReplyOnly: p.aReplyOnly, endNote: p.endNote, model: p.api?.model });
        const r = script.shift() || { aReplied: false, added: 0, result: {} };
        return { savedIds: [], ...r };
    }),
    commitPairToPhones: vi.fn(),
    loadPairMessages: vi.fn(async () => savedPair.map((m, i) => ({ ...m, id: i + 1 }))),
    settlePairLine: vi.fn(async () => 0),
}));
const savedPair: any[] = [];
vi.mock('./db', () => ({ DB: { saveMessage: vi.fn(async (m: any) => { savedPair.push(m); return 1; }) } }));
vi.mock('./analytics', () => ({ trackEvent: vi.fn() }));
// 好感度結算（plans/affinity.md 13.3）另外測；這裡只看它被叫到
vi.mock('../components/affinity/pairSettleRun', () => ({ settlePairRound: vi.fn(async () => []) }));

import { commitPairToPhones, settlePairLine } from './pairChatRun';
import { settlePairRound } from '../components/affinity/pairSettleRun';
import { deliverSideDm, landCloudSideDm, lastSideDmAt, PAIR_UNREAD_EVENT, SIDE_DM_PAIR_GAP_MS } from './sideMessageRun';
import { __resetSideMemory, readSideThinkLines, sideLogFor } from './sideThink';
import { pairLineId } from './pairLine';

const ch = (id: string) => ({ id, name: id }) as CharacterProfile;
const from = ch('Camille');
// 被找的那位要開著「允許 TA 私下找別人」才會接著想（沒設＝關，plans/side-messages-lively.md 第 10 節）
const to = { ...ch('Julian'), sideMessagesOff: false } as ReturnType<typeof ch>;
const base = { from, to, content: '她以為我是你朋友', apiConfig: {} as any, profileBase: { name: '小星' } as UserProfile, updateCharacter: () => {} };
const replied = (n = 1, ended = false): Round => ({ aReplied: true, added: n, result: { aEnded: ended } });

beforeEach(() => { localStorage.clear(); __resetSideMemory(); calls.length = 0; script = []; savedPair.length = 0; vi.mocked(commitPairToPhones).mockClear(); });

describe('deliverSideDm · 一段來回（plans/side-messages-lively.md 2.4）', () => {
    it('對方回、找人的接、對方再回……最多 3 回合（被找的人回 3 次）', async () => {
        script = [replied(2), replied(), replied(), replied(), replied(), replied(), replied()];
        expect(await deliverSideDm({ ...base, now: 1 })).toBe(true);
        expect(calls.map(c => c.a)).toEqual(['Julian', 'Camille', 'Julian', 'Camille', 'Julian']);
        expect(calls[0]).toMatchObject({ asB: '她以為我是你朋友', endNote: true });
        expect(calls.slice(1).every(c => c.aReplyOnly && c.endNote)).toBe(true);
    });
    it('用系統設置的主動消息單獨 API，不看角色在 2.0 開的那組；系統沒設才照誰說話用誰的對話模型', async () => {
        script = [replied(), replied(), replied(1, true)];
        const julian = { ...to, activeMsg2Config: { useSecondaryApi: true, secondaryApi: { baseUrl: 'u', apiKey: 'k', model: 'julian-own' } }, chatApi: { baseUrl: 'c', apiKey: 'k', model: 'julian-chat' } } as CharacterProfile;
        await deliverSideDm({ ...base, to: julian, apiConfig: { baseUrl: 'm', apiKey: 'k', model: 'main', amsgApi: { baseUrl: 'g', apiKey: 'k', model: 'global-light' } } as any, now: 1 });
        expect(calls.map(c => [c.a, c.model])).toEqual([['Julian', 'global-light'], ['Camille', 'global-light'], ['Julian', 'global-light']]);
        calls.length = 0;
        script = [replied(), replied(1, true)];
        await deliverSideDm({ ...base, to: julian, apiConfig: { baseUrl: 'm', apiKey: 'k', model: 'main' } as any, now: 10_000_000 });
        expect(calls.map(c => [c.a, c.model])).toEqual([['Julian', 'julian-chat'], ['Camille', 'main']]);
    });
    it('誰寫了 [[完]] 就停', async () => {
        script = [replied(), replied(1, true)];
        await deliverSideDm({ ...base, now: 1 });
        expect(calls.map(c => c.a)).toEqual(['Julian', 'Camille']);
    });
    it('整段來回結束後結算一次好感度，帶每一回合存下的訊息', async () => {
        vi.mocked(settlePairRound).mockClear();
        script = [{ ...replied(), savedIds: [11, 12] }, { ...replied(1, true), savedIds: [13] }];
        await deliverSideDm({ ...base, now: 1 });
        expect(vi.mocked(settlePairRound)).toHaveBeenCalledTimes(1);
        expect(vi.mocked(settlePairRound).mock.calls[0][0]).toMatchObject({ a: from, b: to, messageIds: [11, 12, 13] });
    });
    it('整段來回落下來之後看一次要不要整理記憶（不另外補拾光）；一句都沒落就不看', async () => {
        vi.mocked(settlePairLine).mockClear();
        script = [{ ...replied(), savedIds: [11, 12] }, { ...replied(1, true), savedIds: [13] }];
        await deliverSideDm({ ...base, now: 1 });
        expect(vi.mocked(settlePairLine)).toHaveBeenCalledTimes(1);
        expect(vi.mocked(settlePairLine).mock.calls[0][0]).toMatchObject({ a: from, b: to, fragments: false });
        vi.mocked(settlePairLine).mockClear();
        script = [{ aReplied: false, added: 0, result: {} }];
        await deliverSideDm({ ...base, now: 10_000_000 });
        expect(vi.mocked(settlePairLine)).not.toHaveBeenCalled();
    });
    it('對方不回就停，回傳 false', async () => {
        script = [{ aReplied: false, added: 1, result: {} }];
        expect(await deliverSideDm({ ...base, now: 1 })).toBe(false);
        expect(calls).toHaveLength(1);
    });
    it('maxRounds 1：對方回一次就停、不教 [[完]]', async () => {
        script = [replied(), replied()];
        await deliverSideDm({ ...base, now: 1, maxRounds: 1 });
        expect(calls).toHaveLength(1);
        expect(calls[0].endNote).toBe(false);
    });
    it('同一對 10 分鐘內不再送；記一筆最近找過', async () => {
        script = [{ aReplied: false, added: 1, result: {} }];
        const now = 1_000_000;
        await deliverSideDm({ ...base, now });
        expect(lastSideDmAt(pairLineId('Camille', 'Julian'))).toBe(now);
        expect(await deliverSideDm({ ...base, from: to, to: from, now: now + SIDE_DM_PAIR_GAP_MS - 1 })).toBe(false);
        expect(calls).toHaveLength(1);
        expect(sideLogFor('Camille', now).map(e => [e.toName, e.timing])).toEqual([['Julian', 'now']]);
    });
    it('聊完想一想送的：記成 after', async () => {
        await deliverSideDm({ ...base, now: 5, meta: { sideFrom: { chatOf: 'Camille', think: true } } });
        expect(sideLogFor('Camille', 5)[0].timing).toBe('after');
    });
});

describe('deliverSideDm · 被找的人接著想（第 2 批）', () => {
    it('對方回了：登記被找的那位聊完想一想（第 1 手）', async () => {
        script = [replied(), { aReplied: false, added: 0, result: {} }];
        await deliverSideDm({ ...base, now: 1 });
        const lines = Object.values(readSideThinkLines());
        expect(lines).toHaveLength(1);
        expect(lines[0]).toMatchObject({ charId: 'Julian', scene: { kind: 'dm', otherId: 'Camille', chain: { hop: 1, visited: ['Camille', 'Julian'] } } });
    });
    it('沒回：不登記', async () => {
        script = [{ aReplied: false, added: 0, result: {} }];
        await deliverSideDm({ ...base, now: 1 });
        expect(Object.values(readSideThinkLines())).toEqual([]);
    });
    it('已經傳到第 2 手（第 11 節：一串最多 2 手）：被找的人不再想', async () => {
        script = [replied(), { aReplied: false, added: 0, result: {} }];
        await deliverSideDm({ ...base, now: 1, meta: { sideFrom: { think: true, chain: { id: 'c', hop: 2, visited: ['X', 'Camille', 'Julian'] } } } });
        expect(Object.values(readSideThinkLines())).toEqual([]);
    });
    it('被找的那位沒開「允許 TA 私下找別人」（沒設＝關）：不登記', async () => {
        script = [replied(), { aReplied: false, added: 0, result: {} }];
        await deliverSideDm({ ...base, to: ch('Julian'), now: 1 });
        expect(Object.values(readSideThinkLines())).toEqual([]);
    });
    it('被找的那位的多常沒擲中：不登記', async () => {
        script = [replied(), { aReplied: false, added: 0, result: {} }];
        const spy = vi.spyOn(Math, 'random').mockReturnValue(0.99);
        await deliverSideDm({ ...base, to: { ...to, sideMessagesRate: 30 }, now: 1 });
        spy.mockRestore();
        expect(Object.values(readSideThinkLines())).toEqual([]);
    });
    it('第 1 手：被找的人還能想，帶著同一串', async () => {
        script = [replied(), { aReplied: false, added: 0, result: {} }];
        await deliverSideDm({ ...base, now: 1, meta: { sideFrom: { think: true, chain: { id: 'c', hop: 1, visited: ['Camille', 'Julian'] } } } });
        expect(Object.values(readSideThinkLines())[0].scene).toMatchObject({ kind: 'dm', chain: { id: 'c', hop: 1 } });
    });
});


describe('landCloudSideDm · 雲端跑完的一段私訊落地（第 3 批）', () => {
    it('私訊那幾句記成 from 說的（帶 sideFrom）、來回逐行照時間存，每回合寫回兩邊手機，記一筆、加未讀', async () => {
        const unread: any[] = [];
        const onUnread = (e: Event) => unread.push((e as CustomEvent).detail);
        const win = new EventTarget();
        vi.stubGlobal('window', win);
        win.addEventListener(PAIR_UNREAD_EVENT, onUnread);
        const meta = { sideFrom: { chatOf: 'Camille', think: true, chain: { id: 'c', hop: 1, visited: ['Camille', 'Julian'] } } };
        const saved = await landCloudSideDm({
            ...base, pairId: pairLineId('Camille', 'Julian'), content: '在嗎\n有件事想問你', meta, at: 1000,
            rounds: [
                { speakerId: 'Julian', lines: ['在', '怎麼了'], delta: 2, learned: '她最近很忙', at: 2000 },
                { speakerId: 'Camille', lines: ['沒事啦'], delta: 0, learned: '', at: 3000 },
            ],
        });
        vi.unstubAllGlobals();
        expect(saved).toBe(5);
        expect(savedPair.map(m => [m.content, m.timestamp])).toEqual([['在嗎', 1000], ['有件事想問你', 1001], ['在', 2000], ['怎麼了', 2001], ['沒事啦', 3000]]);
        expect(savedPair[0].metadata).toMatchObject({ pairSpeakerId: 'Camille', ...meta });
        expect(savedPair[2].metadata?.sideFrom).toBeUndefined();
        const commits = vi.mocked(commitPairToPhones).mock.calls.map(c => c[0]);
        expect(commits.map(c => [c.a.id, c.b.id, c.round.result.aDelta, c.round.result.aLearnedNew, c.now])).toEqual([
            ['Julian', 'Camille', 2, '她最近很忙', 2000], ['Camille', 'Julian', 0, '', 3000],
        ]);
        expect(commits[0].round.aFull).toContain('怎麼了');
        expect(lastSideDmAt(pairLineId('Camille', 'Julian'))).toBe(1000);
        expect(sideLogFor('Camille', 1000)[0]).toMatchObject({ toName: 'Julian', timing: 'after' });
        expect(unread).toEqual([{ pairId: pairLineId('Camille', 'Julian'), count: 5 }]);
        // 被找的那位雲端已經想過了：本機不再登記
        expect(Object.values(readSideThinkLines())).toEqual([]);
    });
    it('有 apiConfig 才在落地之後看一次要不要整理記憶', async () => {
        vi.mocked(settlePairLine).mockClear();
        const args = { ...base, pairId: pairLineId('Camille', 'Julian'), content: '在嗎', at: 1000, rounds: [{ speakerId: 'Julian', lines: ['在'], delta: 0, learned: '', at: 2000 }] };
        await landCloudSideDm({ ...args, apiConfig: undefined } as any);
        expect(vi.mocked(settlePairLine)).not.toHaveBeenCalled();
        await landCloudSideDm({ ...args, apiConfig: { baseUrl: 'https://x', apiKey: 'k', model: 'm' } } as any);
        expect(vi.mocked(settlePairLine)).toHaveBeenCalledTimes(1);
        expect(vi.mocked(settlePairLine).mock.calls[0][0]).toMatchObject({ a: from, b: to, fragments: false });
    });
});
