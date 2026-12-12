// 私下找人在 worker 那一側（plans/side-messages-lively.md 第 3 批）
import { describe, expect, it, vi } from 'vitest';
import { makeSideLlm, sideJobLineKey, sideThinkHandler, type SideThinkFireState } from './sideThinkFire';
import { packStateValue } from '../../../utils/amsgFirePack';
import { AMSG_JOB_ID_KEY, AMSG_JOB_NAMESPACE } from '../../../utils/amsgTaskKinds';
import {
    SIDE_CLOUD_NAMESPACE, SIDE_THINK_RESULT_KIND, SIDE_TIME_TOKEN, sideCardKey, sideThinkJobKey,
    type SideCard, type SideThinkJob,
} from '../../../utils/sideCloudJob';

const NOW = new Date('2026-12-12T08:00:00Z');

const card = (id: string, name: string, otherId: string, otherName: string): SideCard => ({
    v: 1, charId: id, name, refreshedAt: 0, credId: `${id}--friends`, canThink: true, thinkCore: '核心', thinkTime: null, userName: '小月',
    speakerCore: `說話核心 ${name}\n`, recent: '', targets: { personas: [{ key: 'p1', name: '小月' }], chars: [{ id: otherId, name: otherName }] }, log: [],
    edges: { [otherId]: { pairId: 'pair~a~b', otherName, time: null, palace: '', plates: '', bond: '', crossNote: '', affinity: 0, tail: [], history: [] } },
});

const job: SideThinkJob = {
    v: 1, jobId: 'a::p1#x1', charId: 'a', personaKey: 'p1', lineKey: 'a::p1', replyAt: 1, credId: 'a--friends', mainCredId: 'a--side', notify: true,
    system: `系統\n${SIDE_TIME_TOKEN}`, time: { level: 'precise', tz: 'Asia/Taipei' }, tz: 'Asia/Taipei',
    prompt: { speakerName: '阿青', userName: '小月', history: ['小月：晚安'], targets: card('a', '阿青', 'b', '白玉').targets, allowPrivate: true, allowDm: true },
    dmLast: {}, names: { a: '阿青', b: '白玉' }, createdAt: 1,
};

const ctxFor = async (j: SideThinkJob | null, cards: SideCard[] = []) => {
    const jobRows = j ? [{ key: sideThinkJobKey(j.lineKey), value: await packStateValue(JSON.stringify(j)) }] : [];
    const cardRows = await Promise.all(cards.map(async c => ({ key: sideCardKey(c.charId), value: await packStateValue(JSON.stringify(c)) })));
    return {
        task: { id: 1, uuid: 'T1', metadata: {} },
        readState: vi.fn(async (ns: string) => (ns === AMSG_JOB_NAMESPACE ? jobRows : ns === SIDE_CLOUD_NAMESPACE ? [...cardRows, { key: 'side-card:x', value: '壞的' }] : [])),
        resolveLlmCredential: vi.fn(async (id: string) => ({ apiUrl: `https://llm.test/${id}/chat/completions`, apiKey: 'k', primaryModel: 'm' })),
        now: NOW,
        scratch: {},
    };
};

describe('side-think', () => {
    it('編號照線取輸入；被後來的取代就安靜跳過；角色對不上硬失敗', async () => {
        expect(sideJobLineKey('a::p1#x1')).toBe('a::p1');
        expect(sideJobLineKey('x')).toBeNull();
        const plan = await sideThinkHandler.beforeFire({ ctx: await ctxFor(job, [card('b', '白玉', 'a', '阿青')]), charId: 'a', taskMeta: { [AMSG_JOB_ID_KEY]: job.jobId } });
        if ('skip' in plan) throw new Error(plan.reason);
        expect(plan.messages[0].content).toContain('### 當前時間');
        expect(plan.messages[0].content).not.toContain(SIDE_TIME_TOKEN);
        expect(plan.totalTimeoutMs).toBe(600_000);
        expect(Object.keys((plan.state as SideThinkFireState).cards)).toEqual(['b']);
        expect(await sideThinkHandler.beforeFire({ ctx: await ctxFor(job), charId: 'a', taskMeta: { [AMSG_JOB_ID_KEY]: 'a::p1#old' } })).toMatchObject({ skip: true });
        expect(await sideThinkHandler.beforeFire({ ctx: await ctxFor(null), charId: 'a', taskMeta: { [AMSG_JOB_ID_KEY]: job.jobId } })).toMatchObject({ skip: true });
        await expect(sideThinkHandler.beforeFire({ ctx: await ctxFor(job), charId: 'z', taskMeta: { [AMSG_JOB_ID_KEY]: job.jobId } })).rejects.toThrow();
    });

    it('跑完整串送回去、有人私下找你就彈通知', async () => {
        const emitResult = vi.fn(async () => ({ messageId: 'm', pushed: true }));
        const raw = JSON.stringify({ thought: '想她', actions: [{ type: 'private', to: '小月', why: '擔心', messages: ['睡了嗎'] }] });
        const state: SideThinkFireState = { job, cards: {}, startedAt: Date.now() };
        const out = await sideThinkHandler.llmOutput({ ctx: { llmOutputText: `<think>嗯</think>${raw}`, emitResult }, state });
        expect(out).toEqual({ decision: 'skip-push', reason: 'side-think-result-emitted' });
        expect(emitResult).toHaveBeenCalledWith(expect.objectContaining({
            resultKind: SIDE_THINK_RESULT_KIND, jobId: job.jobId, lineKey: 'a::p1', notified: true,
            notification: { title: '阿青', body: '睡了嗎' },
        }));
    });

    it('看不懂也送回去（本機記「看不懂」），不彈通知', async () => {
        const emitResult = vi.fn(async () => ({ messageId: 'm', pushed: false }));
        await sideThinkHandler.llmOutput({ ctx: { llmOutputText: '不知道', emitResult }, state: { job, cards: {}, startedAt: Date.now() } });
        expect(emitResult).toHaveBeenCalledWith(expect.objectContaining({ unreadable: true, notified: false, notification: { show: false } }));
    });
});

describe('makeSideLlm', () => {
    it('照名字讀憑據（同一個只讀一次）、照格式送、剝掉思考', async () => {
        const resolve = vi.fn(async (id: string) => ({ apiUrl: `https://llm.test/${id}/chat/completions`, apiKey: 'k', primaryModel: 'gpt' }));
        const fetchImpl = vi.fn(async () => new Response(JSON.stringify({ choices: [{ message: { content: '<think>…</think>好' } }] }), { status: 200 }));
        const llm = makeSideLlm(resolve, fetchImpl as unknown as typeof fetch);
        const call = { credId: 'a--side', messages: [{ role: 'user' as const, content: 'hi' }], temperature: 0.85, purpose: 'speak' as const, charId: 'a' };
        expect(await llm(call)).toBe('好');
        await llm({ ...call, maxTokens: 10 });
        expect(resolve).toHaveBeenCalledTimes(1);
        const [url, init] = fetchImpl.mock.calls[1] as unknown as [string, RequestInit];
        expect(url).toBe('https://llm.test/a--side/chat/completions');
        expect(JSON.parse(String(init.body))).toEqual({ model: 'gpt', messages: call.messages, temperature: 0.85, max_tokens: 10 });
        expect((init.headers as Record<string, string>).Authorization).toBe('Bearer k');
    });
    it('沒憑據、HTTP 錯就拋', async () => {
        await expect(makeSideLlm(undefined)({ credId: 'x', messages: [], temperature: 1, purpose: 'think', charId: 'a' })).rejects.toThrow();
        await expect(makeSideLlm(async () => null)({ credId: 'x', messages: [], temperature: 1, purpose: 'think', charId: 'a' })).rejects.toThrow();
        const bad = vi.fn(async () => new Response('no', { status: 500 }));
        await expect(makeSideLlm(async () => ({ apiUrl: 'u', apiKey: '', primaryModel: 'm' }), bad as unknown as typeof fetch)({ credId: 'x', messages: [], temperature: 1, purpose: 'think', charId: 'a' })).rejects.toThrow('LLM 500');
    });
});
