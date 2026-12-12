import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { CharacterProfile, UserProfile } from '../types';

// 角色私聊一回合換成假的：照腳本回、記下誰被叫
type Round = { aReplied: boolean; added: number; result: { aEnded?: boolean } };
const calls: Array<{ a: string; b: string; asB?: string; aReplyOnly?: boolean; endNote?: boolean }> = [];
let script: Round[] = [];
vi.mock('./pairChatRun', () => ({
    runPairRound: vi.fn(async (p: any) => {
        calls.push({ a: p.a.id, b: p.b.id, asB: p.asB, aReplyOnly: p.aReplyOnly, endNote: p.endNote });
        return script.shift() || { aReplied: false, added: 0, result: {} };
    }),
    commitPairToPhones: vi.fn(),
}));
vi.mock('./db', () => ({ DB: { saveMessage: vi.fn(async () => 1) } }));
vi.mock('./analytics', () => ({ trackEvent: vi.fn() }));

import { deliverSideDm, lastSideDmAt, SIDE_DM_PAIR_GAP_MS } from './sideMessageRun';
import { readSideThinkLines, sideLogFor } from './sideThink';
import { pairLineId } from './pairLine';

const ch = (id: string) => ({ id, name: id }) as CharacterProfile;
const from = ch('Camille');
const to = ch('Julian');
const base = { from, to, content: '她以為我是你朋友', apiConfig: {} as any, profileBase: { name: '小星' } as UserProfile, updateCharacter: () => {} };
const replied = (n = 1, ended = false): Round => ({ aReplied: true, added: n, result: { aEnded: ended } });

beforeEach(() => { localStorage.clear(); calls.length = 0; script = []; });

describe('deliverSideDm · 一段來回（plans/side-messages-lively.md 2.4）', () => {
    it('對方回、找人的接、對方再回……最多 3 回合（被找的人回 3 次）', async () => {
        script = [replied(2), replied(), replied(), replied(), replied(), replied(), replied()];
        expect(await deliverSideDm({ ...base, now: 1 })).toBe(true);
        expect(calls.map(c => c.a)).toEqual(['Julian', 'Camille', 'Julian', 'Camille', 'Julian']);
        expect(calls[0]).toMatchObject({ asB: '她以為我是你朋友', endNote: true });
        expect(calls.slice(1).every(c => c.aReplyOnly && c.endNote)).toBe(true);
    });
    it('誰寫了 [[完]] 就停', async () => {
        script = [replied(), replied(1, true)];
        await deliverSideDm({ ...base, now: 1 });
        expect(calls.map(c => c.a)).toEqual(['Julian', 'Camille']);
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
    it('已經傳到第 3 手：被找的人不再想', async () => {
        script = [replied(), { aReplied: false, added: 0, result: {} }];
        await deliverSideDm({ ...base, now: 1, meta: { sideFrom: { think: true, chain: { id: 'c', hop: 3, visited: ['X', 'Y', 'Camille', 'Julian'] } } } });
        expect(Object.values(readSideThinkLines())).toEqual([]);
    });
    it('第 2 手：被找的人還能想，帶著同一串', async () => {
        script = [replied(), { aReplied: false, added: 0, result: {} }];
        await deliverSideDm({ ...base, now: 1, meta: { sideFrom: { think: true, chain: { id: 'c', hop: 2, visited: ['X', 'Camille', 'Julian'] } } } });
        expect(Object.values(readSideThinkLines())[0].scene).toMatchObject({ kind: 'dm', chain: { id: 'c', hop: 2 } });
    });
});

