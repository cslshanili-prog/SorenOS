import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { CharacterProfile, UserProfile } from '../types';
import { buildAltDecideResult, buildStrangerAddsResult } from './newFriendsCloudJob';

const client = vi.hoisted(() => ({
    probeBackgroundJobKind: vi.fn(async () => 'supported'),
    scheduleBackgroundJob: vi.fn(async (_arg: unknown) => ({ uuid: 'task-1' })),
    cancelTask: vi.fn(async () => {}),
    clearBackgroundJobInput: vi.fn(async () => {}),
    putLlmCredentials: vi.fn(async () => {}),
    putBackgroundJobInput: vi.fn(async () => {}),
}));
const store = vi.hoisted(() => ({ config: null as unknown }));
const gate = vi.hoisted(() => ({ paused: false }));
const runs = vi.hoisted(() => ({
    applyAltDecision: vi.fn((_arg: unknown) => ({ memoryId: 'm1' })),
    planStrangerAuto: vi.fn(),
    applyStrangerAuto: vi.fn(async (_arg: unknown) => ({ ok: true, char: { name: '路人' } })),
}));

vi.mock('./activeMsgClient', () => ({ ActiveMsgClient: client }));
vi.mock('./activeMsgStore', () => ({ ActiveMsgStore: { getGlobalConfig: async () => store.config } }));
vi.mock('./amsgGlobalGate', () => ({
    isAmsg2WorkerActive: () => true,
    isAmsgMasterPausedSync: () => gate.paused,
}));
vi.mock('./analytics', () => ({ trackEvent: vi.fn() }));
vi.mock('../components/chat/altDecideRun', () => ({
    ALT_DECIDE_TEMPERATURE: 0.85, ALT_DECIDE_MAX_TOKENS: 1200, applyAltDecision: runs.applyAltDecision,
}));
vi.mock('../components/chat/strangerRun', () => ({ planStrangerAuto: runs.planStrangerAuto, applyStrangerAuto: runs.applyStrangerAuto }));

const mem = new Map<string, string>();
(globalThis as { localStorage?: unknown }).localStorage = {
    getItem: (k: string) => mem.get(k) ?? null,
    setItem: (k: string, v: string) => { mem.set(k, v); },
    removeItem: (k: string) => { mem.delete(k); },
};

const cloud = await import('../components/chat/newFriendsCloud');

const API = { baseUrl: 'https://llm.test/v1', apiKey: 'k', model: 'm' };
const char = (patch: Partial<CharacterProfile> = {}): CharacterProfile => ({ id: 'c1', name: '阿澈', ...patch } as CharacterProfile);

function bind(state: { chars: CharacterProfile[]; profile: UserProfile }) {
    const updateUserProfile = vi.fn((fn: (p: UserProfile) => Partial<UserProfile>) => { state.profile = { ...state.profile, ...fn(state.profile) }; });
    const unbind = cloud.bindNewFriendsCloud({
        characters: () => state.chars, groups: () => [], profileBase: () => state.profile, apiConfig: () => API as never,
        updateCharacter: vi.fn(), addCharacters: vi.fn(async () => {}), updateUserProfile,
    });
    return { unbind, updateUserProfile };
}

beforeEach(() => {
    mem.clear();
    gate.paused = false;
    store.config = { workerUrl: 'https://w.test', initializedAt: 1 };
    Object.values(client).forEach(f => f.mockClear());
    Object.values(runs).forEach(f => f.mockClear());
});

describe('能不能交', () => {
    it('沒連 Worker／開關關／API 不齊／Worker 不認得 都不交', async () => {
        expect(await cloud.newFriendsCloudGate('alt-decide', API, null)).toBe('no-worker');
        expect(await cloud.newFriendsCloudGate('alt-decide', API, { workerUrl: 'https://w.test', initializedAt: 1, newFriendsCloud: { enabled: false } } as never)).toBe('off');
        expect(await cloud.newFriendsCloudGate('alt-decide', { baseUrl: '', apiKey: '', model: '' }, store.config as never)).toBe('no-api');
        client.probeBackgroundJobKind.mockResolvedValueOnce('unsupported');
        expect(await cloud.newFriendsCloudGate('alt-decide', API, store.config as never)).toBe('unsupported');
        expect(await cloud.newFriendsCloudGate('alt-decide', API, store.config as never)).toBe('ok');
    });
});

describe('小號的判斷結果', () => {
    const payload = (patch = {}) => buildAltDecideResult({
        jobId: 'j1', ownerId: 'c1', personaKey: 'p1', memoryId: 'm1', memoryDate: '2026-12-11', raw: '{}', notified: true, generatedAt: Date.now(), ...patch,
    });

    it('OSContext 還沒綁好時不銷帳', async () => {
        expect(await cloud.applyAltDecideResult(payload())).toBe(false);
        expect(runs.applyAltDecision).not.toHaveBeenCalled();
    });

    it('照雲端那條落地：申請當場到', async () => {
        const { unbind } = bind({ chars: [char()], profile: {} as UserProfile });
        expect(await cloud.applyAltDecideResult(payload())).toBe(true);
        expect(runs.applyAltDecision).toHaveBeenCalledTimes(1);
        expect(runs.applyAltDecision.mock.calls[0][0]).toMatchObject({ arriveNow: true, where: 'cloud', personaKey: 'p1', memory: { id: 'm1' } });
        unbind();
    });

    it('本機已經照同一筆想過、或角色刪了：收下但不再想', async () => {
        const { unbind } = bind({ chars: [char({ altThought: { memoryId: 'm1' } as never })], profile: {} as UserProfile });
        expect(await cloud.applyAltDecideResult(payload())).toBe(true);
        expect(await cloud.applyAltDecideResult(payload({ ownerId: 'gone' }))).toBe(true);
        expect(runs.applyAltDecision).not.toHaveBeenCalled();
        unbind();
    });

    it('形狀不對的直接丟', async () => {
        expect(await cloud.applyAltDecideResult({ resultKind: 'alt-decide', v: 1 })).toBe(true);
    });
});

describe('陌生人自己來的結果', () => {
    const payload = (patch = {}) => buildStrangerAddsResult({
        personaKey: '__real__', source: 'new', charId: 'c1', raw: '{}', retry: false, notified: true, jobRefreshedAt: 1000, generatedAt: Date.now(), ...patch,
    });

    it('收下、排好下一次；同一份送兩次只落一次', async () => {
        const state = { chars: [char()], profile: { strangerAdds: { frequency: 'often', nextAt: 1 } } as UserProfile };
        const { unbind, updateUserProfile } = bind(state);
        expect(await cloud.applyStrangerAddsResult(payload())).toBe(true);
        expect(runs.applyStrangerAuto).toHaveBeenCalledTimes(1);
        expect(runs.applyStrangerAuto.mock.calls[0][0]).toMatchObject({ where: 'cloud', source: 'new', personaKey: '__real__' });
        expect(updateUserProfile).toHaveBeenCalledTimes(1);
        expect(state.profile.strangerAdds?.lastAt).toBeGreaterThan(0);
        expect(state.profile.strangerAdds?.nextAt).toBeGreaterThan(state.profile.strangerAdds!.lastAt!);
        expect(await cloud.applyStrangerAddsResult(payload())).toBe(true);
        expect(runs.applyStrangerAuto).toHaveBeenCalledTimes(1);
        unbind();
    });

    it('這份 job 之後本機已經來過一次：不來第二個', async () => {
        const state = { chars: [char()], profile: { strangerAdds: { lastAt: 5000, nextAt: 9_999_999 } } as UserProfile };
        const { unbind, updateUserProfile } = bind(state);
        expect(await cloud.applyStrangerAddsResult(payload({ jobRefreshedAt: 2000 }))).toBe(true);
        expect(runs.applyStrangerAuto).not.toHaveBeenCalled();
        expect(updateUserProfile).not.toHaveBeenCalled();
        unbind();
    });

    it('這張卡還有沒回的申請：排下一次，但不疊一個', async () => {
        const state = {
            chars: [char(), char({ id: 'c2', incomingFriendRequests: { __real__: { status: 'pending' } } as never })],
            profile: {} as UserProfile,
        };
        const { unbind, updateUserProfile } = bind(state);
        expect(await cloud.applyStrangerAddsResult(payload({ jobRefreshedAt: 3000 }))).toBe(true);
        expect(updateUserProfile).toHaveBeenCalledTimes(1);
        expect(runs.applyStrangerAuto).not.toHaveBeenCalled();
        unbind();
    });
});

describe('陌生人自己來跟雲端對帳', () => {
    const plan = () => ({
        kind: 'plan', personaKey: '__real__', source: 'seen', char: char(), retry: false,
        call: { api: API, messages: [{ role: 'user', content: 'hi' }], temperature: 0.9, maxTokens: 800 },
    });

    it('排一條每天的任務、上傳 job；雲端接手時本機不跑「到了」', async () => {
        runs.planStrangerAuto.mockResolvedValue(plan());
        const state = { chars: [char()], profile: { strangerAdds: { frequency: 'often', nextAt: Date.now() + 3600_000 } } as UserProfile };
        const { unbind } = bind(state);
        await cloud.syncStrangerAddsCloud();
        expect(client.scheduleBackgroundJob).toHaveBeenCalledTimes(1);
        const arg = client.scheduleBackgroundJob.mock.calls[0][0] as { kind: string; credRow: { credId: string }; recurring: { recurrenceType: string } };
        expect(arg.kind).toBe('stranger-adds');
        expect(arg.credRow.credId).toContain('friends');
        expect(arg.recurring.recurrenceType).toBe('daily');
        expect(client.putBackgroundJobInput).toHaveBeenCalledTimes(1);
        expect(cloud.strangerCloudCovers(state.profile)).toBe(true);
        expect(cloud.strangerCloudStatus(state.profile)?.fireAt).toMatch(/^\d{2}:\d{2}$/);

        // 什麼都沒變：不重排
        await cloud.syncStrangerAddsCloud();
        expect(client.scheduleBackgroundJob).toHaveBeenCalledTimes(1);

        // nextAt 變了（本機或雲端來過一次）：本機不再當雲端在接手，下一輪重傳 job、任務不換
        state.profile = { strangerAdds: { frequency: 'often', nextAt: Date.now() + 7200_000 } } as UserProfile;
        expect(cloud.strangerCloudCovers(state.profile)).toBe(false);
        await cloud.syncStrangerAddsCloud();
        expect(client.scheduleBackgroundJob).toHaveBeenCalledTimes(1);
        expect(client.putLlmCredentials).toHaveBeenCalledTimes(1);
        expect(client.putBackgroundJobInput).toHaveBeenCalledTimes(2);
        expect(cloud.strangerCloudCovers(state.profile)).toBe(true);

        // 頻率關了：撤掉
        state.profile = { strangerAdds: { frequency: 'off' } } as UserProfile;
        await cloud.syncStrangerAddsCloud();
        expect(client.cancelTask).toHaveBeenCalledWith('task-1');
        expect(cloud.strangerCloudStatus(state.profile)).toBeNull();
        unbind();
    });

    it('雲端開關關著：不排，本機照舊', async () => {
        runs.planStrangerAuto.mockResolvedValue(plan());
        store.config = { workerUrl: 'https://w.test', initializedAt: 1, newFriendsCloud: { enabled: false } };
        const state = { chars: [char()], profile: { strangerAdds: { nextAt: Date.now() + 3600_000 } } as UserProfile };
        const { unbind } = bind(state);
        await cloud.syncStrangerAddsCloud();
        expect(client.scheduleBackgroundJob).not.toHaveBeenCalled();
        expect(cloud.strangerCloudCovers(state.profile)).toBe(false);
        unbind();
    });

    it('總開關暫停：任務不動、本機接手', async () => {
        runs.planStrangerAuto.mockResolvedValue(plan());
        const state = { chars: [char()], profile: { strangerAdds: { nextAt: Date.now() + 3600_000 } } as UserProfile };
        const { unbind } = bind(state);
        await cloud.syncStrangerAddsCloud();
        expect(cloud.strangerCloudCovers(state.profile)).toBe(true);
        gate.paused = true;
        expect(cloud.strangerCloudCovers(state.profile)).toBe(false);
        await cloud.syncStrangerAddsCloud();
        expect(client.cancelTask).not.toHaveBeenCalled();
        unbind();
    });
});
