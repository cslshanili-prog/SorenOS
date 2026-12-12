// 新的朋友在 worker 那一側（plans/new-friends.md 第 4 批）
import { describe, expect, it, vi } from 'vitest';
import { altDecideHandler, strangerAddsHandler } from './newFriendsFire';
import { packStateValue } from '../../../utils/amsgFirePack';
import { AMSG_JOB_ID_KEY, AMSG_JOB_NAMESPACE } from '../../../utils/amsgTaskKinds';
import {
    ALT_DECIDE_RESULT_KIND, STRANGER_ADDS_JOB_ID, STRANGER_ADDS_JOB_KEY, STRANGER_ADDS_LOG_KEY, STRANGER_ADDS_RESULT_KIND,
    altDecideJobKey, type AltDecideJob, type StrangerAddsJob,
} from '../../../utils/newFriendsCloudJob';

const NOW = new Date('2026-12-12T08:00:00Z');
const ctxFor = (rows: Array<{ key: string; value: string }>, uuid = 'T1') => ({
    task: { id: 1, uuid, metadata: {} },
    readState: vi.fn(async (ns: string) => (ns === AMSG_JOB_NAMESPACE ? rows : [])),
    writeState: vi.fn(async () => ({ upserted: 0, skipped: 0, deleted: 1 })),
    now: NOW,
    scratch: {},
});

describe('alt-decide', () => {
    const job: AltDecideJob = {
        v: 1, jobId: 'J1', ownerId: 'c1', ownerName: '林晚', personaKey: 'pA', memoryId: 'm1', memoryDate: '2026-12-11',
        messages: [{ role: 'system', content: '（核心上下文）' }, { role: 'user', content: '想一想' }],
        addable: ['夜行貓'], canOpen: true, addsOn: true, notify: true, createdAt: 1,
    };
    const row = async (j: unknown = job) => ({ key: altDecideJobKey('J1'), value: await packStateValue(JSON.stringify(j)) });

    it('原樣把 messages 交給模型；輸入不在就跳過；角色對不上硬失敗', async () => {
        const plan = await altDecideHandler.beforeFire({ ctx: ctxFor([await row()]), charId: 'c1', taskMeta: { [AMSG_JOB_ID_KEY]: 'J1' } });
        if ('skip' in plan) throw new Error(plan.reason);
        expect(plan.messages).toEqual(job.messages);
        expect(await altDecideHandler.beforeFire({ ctx: ctxFor([]), charId: 'c1', taskMeta: { [AMSG_JOB_ID_KEY]: 'J1' } })).toMatchObject({ skip: true });
        await expect(altDecideHandler.beforeFire({ ctx: ctxFor([await row()]), charId: 'c9', taskMeta: { [AMSG_JOB_ID_KEY]: 'J1' } })).rejects.toThrow();
        await expect(altDecideHandler.beforeFire({ ctx: ctxFor([await row()]), charId: 'c1', taskMeta: {} })).rejects.toThrow();
    });

    it('送回原文、小號來加你就彈通知、刪掉輸入', async () => {
        const emitResult = vi.fn(async () => ({ messageId: 'm', pushed: true }));
        const writeState = vi.fn(async () => ({ upserted: 0, skipped: 0, deleted: 1 }));
        const raw = '{"thought":"還是想試試","open":null,"add":[{"alt":"夜行貓","greeting":"又是我"}]}';
        const out = await altDecideHandler.llmOutput({ ctx: { llmOutputText: `<think>嗯</think>${raw}`, emitResult, writeState }, state: { job } });
        expect(out).toEqual({ decision: 'skip-push', reason: 'alt-decide-result-emitted' });
        expect(emitResult).toHaveBeenCalledWith(expect.objectContaining({
            resultKind: ALT_DECIDE_RESULT_KIND, ownerId: 'c1', memoryId: 'm1', raw, notified: true,
            notification: { title: '夜行貓', body: '想加你好友：又是我' },
        }));
        expect(writeState).toHaveBeenCalledWith(AMSG_JOB_NAMESPACE, [{ key: altDecideJobKey('J1'), value: null }]);
    });

    it('什麼都不做：照樣送回（本機要記「想過了」），不彈通知；看不懂就不送', async () => {
        const emitResult = vi.fn(async () => ({ messageId: 'm', pushed: false }));
        await altDecideHandler.llmOutput({ ctx: { llmOutputText: '{"thought":"算了","open":null,"add":[]}', emitResult }, state: { job } });
        expect(emitResult).toHaveBeenCalledWith(expect.objectContaining({ notified: false, notification: { show: false } }));
        const none = vi.fn();
        const out = await altDecideHandler.llmOutput({ ctx: { llmOutputText: '不想', emitResult: none }, state: { job } });
        expect(out.reason).toBe('alt-decide-empty-generation');
        expect(none).not.toHaveBeenCalled();
    });
});

describe('stranger-adds', () => {
    const job: StrangerAddsJob = {
        v: 1, personaKey: 'pB', tzId: 'Asia/Taipei', refreshedAt: NOW.getTime() - 3600_000, nextAt: NOW.getTime() - 60_000, taskUuid: 'T1', notify: true,
        plan: { source: 'seen', charId: 'c2', charName: '阿岳', messages: [{ role: 'system', content: '設定' }, { role: 'user', content: '要不要來' }], temperature: 0.9, maxTokens: 800, retry: false },
    };
    const row = async (j: unknown = job) => ({ key: STRANGER_ADDS_JOB_KEY, value: await packStateValue(JSON.stringify(j)) });
    const meta = { [AMSG_JOB_ID_KEY]: STRANGER_ADDS_JOB_ID };

    it('到了就把 plan 的 messages 交給模型；還沒到、跑過、舊任務、沒人可來都跳過', async () => {
        const plan = await strangerAddsHandler.beforeFire({ ctx: ctxFor([await row()]), charId: 'c2', taskMeta: meta });
        if ('skip' in plan) throw new Error(plan.reason);
        expect(plan.messages).toEqual(job.plan!.messages);
        expect(await strangerAddsHandler.beforeFire({ ctx: ctxFor([await row({ ...job, nextAt: NOW.getTime() + 1 })]), charId: 'c2', taskMeta: meta })).toMatchObject({ skip: true });
        const ran = [await row(), { key: STRANGER_ADDS_LOG_KEY, value: JSON.stringify({ refreshedAt: job.refreshedAt, at: 1 }) }];
        expect(await strangerAddsHandler.beforeFire({ ctx: ctxFor(ran), charId: 'c2', taskMeta: meta })).toMatchObject({ skip: true });
        expect(await strangerAddsHandler.beforeFire({ ctx: ctxFor([await row()], 'T0'), charId: 'c2', taskMeta: meta })).toMatchObject({ skip: true });
        expect(await strangerAddsHandler.beforeFire({ ctx: ctxFor([await row({ ...job, plan: null })]), charId: 'c2', taskMeta: meta })).toMatchObject({ skip: true });
        expect(await strangerAddsHandler.beforeFire({ ctx: ctxFor([]), charId: 'c2', taskMeta: meta })).toMatchObject({ skip: true });
        await expect(strangerAddsHandler.beforeFire({ ctx: ctxFor([await row({ v: 2 })]), charId: 'c2', taskMeta: meta })).rejects.toThrow();
    });

    it('送回原文、來了彈通知、記下這一份跑過了', async () => {
        const emitResult = vi.fn(async () => ({ messageId: 'm', pushed: true }));
        const writeState = vi.fn(async () => ({ upserted: 1, skipped: 0, deleted: 0 }));
        const raw = '{"come":true,"reason":"讀書會","greeting":"在讀書會看過你"}';
        await strangerAddsHandler.llmOutput({ ctx: { llmOutputText: raw, emitResult, writeState }, state: { job } });
        expect(emitResult).toHaveBeenCalledWith(expect.objectContaining({
            resultKind: STRANGER_ADDS_RESULT_KIND, personaKey: 'pB', source: 'seen', charId: 'c2', raw, notified: true, jobRefreshedAt: job.refreshedAt,
            notification: { title: '阿岳', body: '想加你好友：在讀書會看過你' },
        }));
        const [ns, entries] = writeState.mock.calls[0] as unknown as [string, Array<{ key: string; value: string }>];
        expect(ns).toBe(AMSG_JOB_NAMESPACE);
        expect(entries[0].key).toBe(STRANGER_ADDS_LOG_KEY);
        expect(JSON.parse(entries[0].value).refreshedAt).toBe(job.refreshedAt);
    });

    it('不來也送回（本機要排下一次），不彈通知；看不懂不送也不記帳', async () => {
        const emitResult = vi.fn(async () => ({ messageId: 'm', pushed: false }));
        await strangerAddsHandler.llmOutput({ ctx: { llmOutputText: '{"come":false,"reason":"不了"}', emitResult }, state: { job } });
        expect(emitResult).toHaveBeenCalledWith(expect.objectContaining({ notified: false, notification: { show: false } }));
        const writeState = vi.fn();
        const out = await strangerAddsHandler.llmOutput({ ctx: { llmOutputText: '嗯……', emitResult: vi.fn(), writeState }, state: { job } });
        expect(out.reason).toBe('stranger-adds-empty-generation');
        expect(writeState).not.toHaveBeenCalled();
    });
});
