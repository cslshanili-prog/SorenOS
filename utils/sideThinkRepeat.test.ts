import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { CharacterProfile, Message, UserProfile } from '../types';

// 2027-01-02：手機的小設定區（localStorage）存不住，「想過了」沒記住，「聊完想一想」每 30 秒打一次 API，連打三十幾次
const chatMsgs: Message[] = [];
const assets = new Map<string, unknown>();
vi.mock('./db', () => ({
    DB: {
        getRecentMessagesByCharId: vi.fn(async () => chatMsgs),
        getRecentGroupMessagesWithCount: vi.fn(async () => ({ messages: [], totalCount: 0 })),
        getGroups: vi.fn(async () => []),
        saveAssetRaw: vi.fn(async (id: string, data: unknown) => { assets.set(id, structuredClone(data)); }),
        getAssetRaw: vi.fn(async (id: string) => assets.get(id) ?? null),
    },
}));
vi.mock('./context', () => ({ ContextBuilder: { buildCoreContext: (c: any) => `[CORE:${c.name}]` } }));
vi.mock('./devDebug', async (orig) => ({ ...(await orig<typeof import('./devDebug')>()), isPersonaLinesEnabled: () => true }));
vi.mock('./analytics', () => ({ trackEvent: vi.fn() }));
const fetchJson = vi.fn(async () => ({ choices: [{ message: { content: '{"thought":"不找了","actions":[]}' } }] }));
vi.mock('./safeApi', async (orig) => ({ ...(await orig<typeof import('./safeApi')>()), safeFetchJson: (...a: unknown[]) => (fetchJson as any)(...a) }));

const ch = (id: string, patch: Partial<CharacterProfile> = {}) => ({
    id, name: id, description: '', systemPrompt: '', avatar: '', memories: [], groupId: 'w1',
    primaryPersonaKey: '__real__', knownPersonaKeys: ['__real__'], ...patch,
}) as CharacterProfile;
const julian = ch('Julian', {
    sideMessagesOff: false,
    relationships: [{ id: 'r', targetId: 'Camille', description: '' }] as any,
});
const T0 = Date.UTC(2027, 0, 2, 6, 37);
const MIN = 60_000;
const args = (now: number) => ({
    characters: [julian, ch('Camille')], profileBase: { name: '小星', avatar: '', bio: '', personas: [] } as unknown as UserProfile,
    apiConfig: { baseUrl: 'https://llm.test/v1', apiKey: 'k', model: 'm' } as any,
    updateCharacter: () => {}, isViewingChat: () => true, now,
});

/** 重開 App：模組重新載入，記憶體那份沒了，localStorage 和資料庫還在 */
const reopen = async () => {
    vi.resetModules();
    return { run: await import('../components/chat/sideThinkRun'), side: await import('./sideThink') };
};
/** 從 from 起每 30 秒看一次，看 n 次 */
const tick = async (run: typeof import('../components/chat/sideThinkRun'), from: number, n: number) => {
    for (let i = 0; i < n; i += 1) {
        await run.runDueSideThink(args(from + i * 30_000));
        await new Promise(r => setTimeout(r, 2));
    }
};
/** 滿了：變長的一律拋錯 */
const fullStorage = () => {
    const real = localStorage.setItem.bind(localStorage);
    return vi.spyOn(localStorage, 'setItem').mockImplementation((k: string, v: string) => {
        if (String(v).length > (localStorage.getItem(k)?.length ?? 0)) throw new DOMException('full', 'QuotaExceededError');
        real(k, v);
    });
};
/** iPhone 那種：當下收下、不報錯，過一下整格退回原本那份 */
const rollbackStorage = () => {
    const real = localStorage.setItem.bind(localStorage);
    const realRemove = localStorage.removeItem.bind(localStorage);
    const stored = new Map<string, string | null>();
    const put = (k: string, v: string | null) => {
        if (!stored.has(k)) stored.set(k, localStorage.getItem(k));
        if (v === null) realRemove(k); else real(k, v);
        setTimeout(() => { const back = stored.get(k) ?? null; if (back === null) realRemove(k); else real(k, back); }, 0);
    };
    vi.spyOn(localStorage, 'setItem').mockImplementation(put);
    vi.spyOn(localStorage, 'removeItem').mockImplementation(k => put(k, null));
};

beforeEach(() => {
    localStorage.clear();
    assets.clear();
    fetchJson.mockClear();
    chatMsgs.length = 0;
    chatMsgs.push({ id: 1, charId: 'Julian', role: 'user', type: 'text', content: '在嗎', timestamp: T0 } as Message);
});
afterEach(() => { vi.restoreAllMocks(); });

describe('小設定區存不住時，聊完想一想一段也只打一次 API', () => {
    it.each([['滿了、寫不進去', fullStorage], ['收下之後又退回（iPhone）', rollbackStorage]])('%s：15 分鐘只想一次，重開 App 也不重想', async (_name, breakStorage) => {
        const { run, side } = await reopen();
        side.noteSideThinkReply('Julian', '', T0 - MIN);
        breakStorage();
        await tick(run, T0 + 3 * MIN, 30);
        expect(fetchJson).toHaveBeenCalledTimes(1);

        await vi.waitFor(() => expect(assets.has('done_marks_v1')).toBe(true));
        const again = await reopen();
        await tick(again.run, T0 + 20 * MIN, 5);
        expect(fetchJson).toHaveBeenCalledTimes(1);
    });

    it('存得住之後角色又回了一則：那是新的一段，照常想一次', async () => {
        const { run, side } = await reopen();
        side.noteSideThinkReply('Julian', '', T0 - MIN);
        const full = fullStorage();
        await tick(run, T0 + 3 * MIN, 3);
        full.mockRestore();
        chatMsgs.push({ id: 2, charId: 'Julian', role: 'assistant', type: 'text', content: '在', timestamp: T0 + 10 * MIN } as Message);
        side.noteSideThinkReply('Julian', '', T0 + 10 * MIN);
        await tick(run, T0 + 14 * MIN, 3);
        expect(fetchJson).toHaveBeenCalledTimes(2);
    });

    it('不管登記表因為什麼壞掉：沒有人再說話，同一段就不想第二次；有新訊息照常想', async () => {
        const { run, side } = await reopen();
        for (let i = 0; i < 6; i += 1) {
            // 每輪都被當成「剛回了你」重新登記
            side.noteSideThinkReply('Julian', '', T0 + i * 5 * MIN);
            await tick(run, T0 + i * 5 * MIN + 4 * MIN, 1);
        }
        expect(fetchJson).toHaveBeenCalledTimes(1);

        chatMsgs.push({ id: 2, charId: 'Julian', role: 'assistant', type: 'text', content: '在', timestamp: T0 + 40 * MIN } as Message);
        side.noteSideThinkReply('Julian', '', T0 + 40 * MIN);
        await tick(run, T0 + 44 * MIN, 1);
        expect(fetchJson).toHaveBeenCalledTimes(2);
    });

    it('光是在想、沒找人也算得出來：正在想的是誰、這陣子想了幾次；按「全部停下」就歸零', async () => {
        const { run, side } = await reopen();
        let during = '';
        fetchJson.mockImplementationOnce(async () => {
            during = side.sideThinkingNow();
            return { choices: [{ message: { content: '{"thought":"不找了","actions":[]}' } }] };
        });
        side.noteSideThinkReply('Julian', '', T0);
        await tick(run, T0 + 4 * MIN, 1);
        expect(during).toBe('Julian');
        expect(side.sideThinkingNow()).toBe('');
        expect(side.sideThinksWithin(T0 + 5 * MIN, 15 * MIN)).toBe(1);
        expect(side.sideActsWithin(T0 + 5 * MIN, 15 * MIN)).toBe(0);
        side.stopAllSide(T0 + 5 * MIN);
        expect(side.sideThinksWithin(T0 + 5 * MIN, 15 * MIN)).toBe(0);
    });

    it('「全部停下」和一小時的上限也照樣算數', async () => {
        const { run, side } = await reopen();
        side.noteSideThinkReply('Julian', '', T0 - MIN);
        rollbackStorage();
        side.stopAllSide(T0);
        for (let i = 0; i < side.SIDE_HOURLY_MAX; i += 1) side.noteSideSent({ at: T0 - 30 * MIN + i * 2 * MIN, from: 'Julian', toName: 'Camille', kind: 'dm', gist: '嗨', timing: 'after' });
        await tick(run, T0 + 3 * MIN, 3);
        expect(fetchJson).not.toHaveBeenCalled();
        expect(side.sideStoppedSince(T0 - 1)).toBe(true);
        expect(side.sideActsLeft(T0 + MIN)).toBe(0);
    });
});

describe('你又說了話、TA 還沒回完，不算聊完', () => {
    const line = { charId: 'Julian' };
    it.each<[string, (now: number) => Promise<() => void>]>([
        ['雲端還沒送回來', async now => {
            const m = await import('./amsgInstantChat');
            m.setInstantChatPending('Julian', 'u1', now, 'Julian');
            return () => { m.clearInstantChatPending('Julian'); };
        }],
        ['本機正在寫', async () => (await import('./chatReplyLock')).acquireChatReply('Julian')!],
        ['排著晚點回', async now => {
            const m = await import('./delayedReply');
            m.scheduleDelayedReply('Julian', 20 * MIN, now);
            return () => m.cancelDelayedReply('Julian');
        }],
    ])('%s：先不想；回覆到了、停下來才想一次', async (_name, startWaiting) => {
        const { run, side } = await reopen();
        side.noteSideThinkReply('Julian', '', T0 - 5 * MIN);
        const arrive = await startWaiting(T0);
        await tick(run, T0 + 3 * MIN, 6);
        expect(fetchJson).not.toHaveBeenCalled();

        arrive();
        chatMsgs.push({ id: 2, charId: 'Julian', role: 'assistant', type: 'text', content: '在', timestamp: T0 + 6 * MIN } as Message);
        side.noteSideThinkReply('Julian', '', T0 + 6 * MIN);
        await tick(run, T0 + 9 * MIN, 6);
        expect(fetchJson).toHaveBeenCalledTimes(1);
    });

    it('等到最後沒回成：前面聊的那段照樣想一次，不會一直擱著', async () => {
        const { run, side } = await reopen();
        const m = await import('./amsgInstantChat');
        side.noteSideThinkReply('Julian', '', T0 - 5 * MIN);
        m.setInstantChatPending('Julian', 'u1', T0, 'Julian');
        await tick(run, T0 + 3 * MIN, 4);
        m.clearInstantChatPending('Julian');
        await tick(run, T0 + 6 * MIN, 4);
        expect(fetchJson).toHaveBeenCalledTimes(1);
    });

    it('比 TA 上次開口還早的舊帳不算在等', async () => {
        await reopen();
        const { isReplyAwaited } = await import('./replyAwaiting');
        (await import('./amsgInstantChat')).setInstantChatPending('Julian', 'old', T0, 'Julian');
        expect(isReplyAwaited(line, T0 - MIN)).toBe(true);
        expect(isReplyAwaited(line, T0 + MIN)).toBe(false);
    });

    it('交給雲端想的那份，你又說話就撤掉', async () => {
        const { run, side } = await reopen();
        const pending = await import('./sideCloudPending');
        const { ActiveMsgClient } = await import('./activeMsgClient');
        const cancel = vi.spyOn(ActiveMsgClient, 'cancelTask').mockResolvedValue(undefined as any);
        side.noteSideThinkReply('Julian', '', T0 - MIN);
        const key = side.sideThinkLineKey('Julian', '');
        pending.putSideCloudPending(key, { jobId: 'j1', uuid: 'cloud-1', fireAt: T0 + 2 * MIN, replyAt: T0 - MIN, at: T0 - MIN });
        (await import('./amsgInstantChat')).setInstantChatPending('Julian', 'u1', T0, 'Julian');
        await tick(run, T0 + MIN, 3);
        expect(cancel).toHaveBeenCalledTimes(1);
        expect(cancel).toHaveBeenCalledWith('cloud-1');
        expect(pending.readSideCloudPending()[key]).toBeUndefined();
        expect(fetchJson).not.toHaveBeenCalled();
    });
});

describe('小設定區存不住時，當場試一次看是哪一種', () => {
    const freezeAfterDelete = () => {
        const real = localStorage.removeItem.bind(localStorage);
        vi.spyOn(localStorage, 'removeItem').mockImplementation(k => { const old = localStorage.getItem(k)!; real(k); setTimeout(() => localStorage.setItem(k, old), 0); });
    };
    it.each<[string, () => unknown, string]>([
        ['正常', () => {}, '這次寫和刪都正常'],
        ['滿了', fullStorage, '一寫就報錯（滿了）'],
        ['寫了退回', rollbackStorage, '寫進去，過幾秒又變回去'],
        ['刪了退回', freezeAfterDelete, '刪掉，過幾秒又回來'],
    ])('%s', async (_name, breakStorage, expected) => {
        const { probeLocalStorage } = await import('./settledStorage');
        breakStorage();
        expect(await probeLocalStorage(5)).toBe(expected);
    });
});
