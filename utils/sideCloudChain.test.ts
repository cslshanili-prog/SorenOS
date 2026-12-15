import { describe, expect, it, vi } from 'vitest';
import { runSideCloudChain, sideThinkMessages, type SideLlmCall } from './sideCloudChain';
import {
    fillSideCore, parseSideCard, parseSideThinkCloudResult, parseSideThinkJob, sideCloudNotice, buildSideThinkCloudResult,
    SIDE_PALACE_TOKEN, SIDE_PLATES_TOKEN, SIDE_TIME_TOKEN, type SideCard, type SideEdge, type SideThinkJob,
} from './sideCloudJob';
import { renderTimeBlock } from './timeBlockCore';

const edge = (pairId: string, otherName: string, extra: Partial<SideEdge> = {}): SideEdge => ({
    pairId, otherName, time: null, palace: '', plates: '', bond: '', crossNote: '', affinity: 10, tail: [], history: [], ...extra,
});

const card = (id: string, name: string, edges: Record<string, SideEdge>, extra: Partial<SideCard> = {}): SideCard => ({
    v: 1, charId: id, name, refreshedAt: 0, credId: `${id}--side`, canThink: true, thinkCore: `核心 ${name}\n${SIDE_TIME_TOKEN}`, thinkTime: null,
    userName: '小月', speakerCore: `說話核心 ${name}\n`, recent: '（暫無最近聊天）',
    targets: { personas: [{ key: 'p1', name: '小月' }], chars: [{ id: 'a', name: '阿青' }, { id: 'b', name: '白玉' }, { id: 'c', name: '春生' }].filter(c => c.id !== id) as any },
    log: [], edges, ...extra,
});

const cards: Record<string, SideCard> = {
    a: card('a', '阿青', { b: edge('pair~a~b', '白玉'), c: edge('pair~a~c', '春生') }),
    b: card('b', '白玉', { a: edge('pair~a~b', '阿青', { tail: [{ isMe: true, text: '早' }], history: [{ isMe: true, text: '早' }] }), c: edge('pair~b~c', '春生') }),
    c: card('c', '春生', { a: edge('pair~a~c', '阿青'), b: edge('pair~b~c', '白玉') }),
};

const job: SideThinkJob = {
    v: 1, jobId: 'j1', charId: 'a', personaKey: 'p1', lineKey: 'a::p1', replyAt: 1000, credId: 'a--side', mainCredId: 'legacy-main', notify: true,
    system: `系統\n${SIDE_TIME_TOKEN}`, time: null, tz: 'Asia/Taipei',
    prompt: { speakerName: '阿青', userName: '小月', history: ['小月：晚安', '阿青：晚安'], targets: cards.a.targets, allowPrivate: true, allowDm: true },
    dmLast: {}, names: { a: '阿青', b: '白玉', c: '春生' }, createdAt: 1000,
};

const clock = () => { let t = 10_000; return () => (t += 1000); };

describe('fillSideCore', () => {
    it('時間到點現寫、記憶宮殿空的連換行拿掉', () => {
        const tpl = `前\n${SIDE_TIME_TOKEN}中\n${SIDE_PLATES_TOKEN}\n${SIDE_PALACE_TOKEN}\n\n後`;
        const time = { level: 'precise' as const, tz: 'Asia/Taipei' };
        const now = Date.UTC(2026, 11, 12, 6, 0);
        expect(fillSideCore(tpl, { time, palace: '', plates: '' }, now)).toBe(`前\n${renderTimeBlock(time, now)}中\n後`);
        expect(fillSideCore(tpl, { time: null, palace: '召回', plates: '門牌' }, now)).toBe('前\n中\n門牌\n召回\n\n後');
    });
    it('自訂時鐘：差值與停住', () => {
        const now = Date.UTC(2026, 11, 12, 6, 0);
        const frozen = fillSideCore(SIDE_TIME_TOKEN, { time: { level: 'precise', tz: 'UTC', frozenAt: Date.UTC(2020, 0, 1, 9, 0) } }, now);
        expect(frozen).toContain('2020');
        const shifted = fillSideCore(SIDE_TIME_TOKEN, { time: { level: 'precise', tz: 'UTC', offsetMs: 3_600_000 } }, now);
        expect(shifted).toBe(renderTimeBlock({ level: 'precise', tz: 'UTC' }, now + 3_600_000));
    });
});

describe('sideThinkMessages', () => {
    it('系統段填好時間、提示詞帶現在幾點', () => {
        const [sys, user] = sideThinkMessages({ ...job, time: { level: 'coarse' } }, Date.UTC(2026, 11, 12, 6, 0));
        expect(sys.content).not.toContain(SIDE_TIME_TOKEN);
        expect(sys.content).toContain('### 當前時間');
        expect(user.content).toContain('現在是 ');
        expect(user.content).toContain('小月：晚安');
    });
});

describe('runSideCloudChain', () => {
    it('私訊來回＋被私訊的人接著想（一次只做一件事，第 11 節）', async () => {
        const calls: SideLlmCall[] = [];
        const replies = [
            '白玉：你昨天去哪了？\n[[Δ:+3]]\n[[瞭解:阿青很在意]]',
            '就出去走走\n[[Δ:0]]',
            '好吧[[完]]',
            JSON.stringify({ thought: '想跟小月說', actions: [{ type: 'private', to: '小月', why: '八卦', messages: ['阿青剛剛來問我'] }, { type: 'dm', to: '阿青', why: '其他', messages: ['再問一次'] }] }),
        ];
        const llm = async (c: SideLlmCall) => { calls.push(c); return replies.shift() || ''; };
        const out = await runSideCloudChain({
            job, cards, llm, now: clock(), startedAt: 10_000, newId: () => 'chain1',
            firstRaw: JSON.stringify({ thought: '有點吃醋', actions: [{ type: 'dm', to: '白玉', why: '衝突', messages: ['你昨天怎麼不理我', '說清楚'] }, { type: 'private', to: '小月', why: '擔心', messages: ['你還好嗎'] }] }),
        });
        expect(out.unreadable).toBe(false);
        // 第二件（私下找你）不做：一次只做一件
        expect(out.events.map(e => e.type)).toEqual(['thought', 'dm', 'thought', 'private']);
        const dm = out.events[1] as any;
        expect(dm.content).toBe('你昨天怎麼不理我\n說清楚');
        expect(dm.chain).toEqual({ id: 'chain1', hop: 1, visited: ['a', 'b'] });
        expect(dm.rounds.map((r: any) => [r.speakerId, r.lines, r.delta])).toEqual([
            ['b', ['你昨天去哪了？'], 3], ['a', ['就出去走走'], 0], ['b', ['好吧'], 0],
        ]);
        expect(dm.rounds[0].learned).toBe('阿青很在意');
        // 白玉回第一句時看到的是：原本的「早」＋阿青私訊的那兩行（一則）
        expect(calls[0].messages[0].content).toContain('白玉: 早\n阿青: 你昨天怎麼不理我\n說清楚');
        // 誰說話就用誰自己的主動消息 API（名片上的 credId），不再是想的那位的主 API
        expect(calls[0].credId).toBe('b--side');
        expect(calls[1].credId).toBe('a--side');
        // 阿青接著回時：私訊那兩行已經在對話裡、排在白玉的回覆前面
        expect(calls[1].messages[0].content).toContain('阿青: 你昨天怎麼不理我\n阿青: 說清楚\n白玉: 你昨天去哪了？');
        // 白玉接著想：用自己的主動消息 API、名單扣掉這一串碰過的人、歷史帶上這段
        expect(calls[3].credId).toBe('b--side');
        expect(calls[3].messages[1].content).toContain('白玉：好吧');
        expect(calls[3].messages[1].content).not.toContain('· 阿青');
        const follow = out.events[2] as any;
        expect(follow.scene).toEqual({ kind: 'dm', charId: 'b', pairId: 'pair~a~b', otherId: 'a', chain: dm.chain });
        expect(follow.acted).toBe(1);
        expect((out.events[3] as any).speakerId).toBe('b');
        expect(sideCloudNotice(out.events, job.names, true)).toEqual({ title: '白玉', body: '阿青剛剛來問我' });
        expect(sideCloudNotice(out.events, job.names, false)).toBeNull();
    });

    it('私訊回話：短、只留打出去的字（沒開動作描寫）', async () => {
        const replies = ['*7:29 a.m.，舊金山。*\n（他看著螢幕）\n「嗯，我在」\n剛起床\n你呢\n第四行不要\n[[Δ:0]][[完]]'];
        const out = await runSideCloudChain({
            job, cards, llm: async () => replies.shift() || '', now: clock(), startedAt: 10_000, newId: () => 'x',
            firstRaw: JSON.stringify({ thought: '', actions: [{ type: 'dm', to: '白玉', messages: ['在嗎'] }] }),
        });
        const dm = out.events.find(e => e.type === 'dm') as any;
        expect(dm.rounds[0].lines).toEqual(['嗯，我在', '剛起床', '你呢']);
    });

    it('一小時的總量：任務帶的 left 用完就停', async () => {
        const none = await runSideCloudChain({
            job: { ...job, left: 0 }, cards, llm: async () => '', now: clock(), startedAt: 10_000, newId: () => 'x',
            firstRaw: JSON.stringify({ thought: '想找她', actions: [{ type: 'private', to: '小月', messages: ['在嗎'] }] }),
        });
        expect(none.events.map(e => e.type)).toEqual(['thought']);
        // 剩 1 次：私訊做了，被找的人不再接著想
        const replies = ['嗯\n[[Δ:0]][[完]]', JSON.stringify({ thought: '', actions: [{ type: 'private', to: '小月', messages: ['x'] }] })];
        const one = await runSideCloudChain({
            job: { ...job, left: 1 }, cards, llm: async () => replies.shift() || '', now: clock(), startedAt: 10_000, newId: () => 'x',
            firstRaw: JSON.stringify({ thought: '', actions: [{ type: 'dm', to: '白玉', messages: ['在嗎'] }] }),
        });
        expect(one.events.map(e => e.type)).toEqual(['thought', 'dm']);
    });

    it('拉黑中的那張卡寫了也不落', async () => {
        const out = await runSideCloudChain({
            job: { ...job, blocked: ['p1'] }, cards, llm: async () => '', now: clock(), startedAt: 10_000, newId: () => 'x',
            firstRaw: JSON.stringify({ thought: '想找她', actions: [{ type: 'private', to: '小月', messages: ['在嗎'] }] }),
        });
        expect(out.events).toEqual([expect.objectContaining({ type: 'thought', acted: 0 })]);
    });

    it('第一次就看不懂', async () => {
        const out = await runSideCloudChain({ job, cards, llm: async () => '', firstRaw: '嗯……', now: clock(), startedAt: 10_000, newId: () => 'x' });
        expect(out).toMatchObject({ unreadable: true, events: [] });
    });

    it('10 分鐘內私訊過同一對就不送', async () => {
        const out = await runSideCloudChain({
            job: { ...job, dmLast: { 'pair~a~b': 9_500 } }, cards, llm: async () => 'x', now: clock(), startedAt: 10_000, newId: () => 'x',
            firstRaw: JSON.stringify({ thought: '', actions: [{ type: 'dm', to: '白玉', messages: ['在嗎'] }] }),
        });
        expect(out.events.map(e => e.type)).toEqual(['thought']);
    });

    it('次數用完就停、標記還有沒跑的', async () => {
        const out = await runSideCloudChain({
            job, cards, llm: async () => '嗯\n[[Δ:0]]', now: clock(), startedAt: 10_000, newId: () => 'x', maxCalls: 2,
            firstRaw: JSON.stringify({ thought: '', actions: [{ type: 'dm', to: '白玉', messages: ['在嗎'] }] }),
        });
        const dm = out.events[1] as any;
        expect(dm.rounds).toHaveLength(1);
        expect(out.truncated).toBe(true);
        expect(out.calls).toBe(2);
    });

    it('被私訊的那位頻率沒擲中（名片 thinkRate）：私訊照落、不接著想', async () => {
        const replies = ['嗯？\n[[Δ:0]]', '沒事[[完]]'];
        const llm = vi.fn(async () => replies.shift() || '');
        const out = await runSideCloudChain({
            job, cards: { ...cards, b: { ...cards.b, thinkRate: 30 } }, llm, now: clock(), startedAt: 10_000, newId: () => 'x', rand: () => 0.5,
            firstRaw: JSON.stringify({ thought: '', actions: [{ type: 'dm', to: '白玉', messages: ['在嗎'] }] }),
        });
        expect(out.events.map(e => e.type)).toEqual(['thought', 'dm']);
        expect(llm).toHaveBeenCalledTimes(2);
        const hit = await runSideCloudChain({
            job, cards: { ...cards, b: { ...cards.b, thinkRate: 30 } }, llm: async () => '{"thought":"","actions":[]}', now: clock(), startedAt: 10_000, newId: () => 'x', rand: () => 0.1,
            firstRaw: JSON.stringify({ thought: '', actions: [{ type: 'dm', to: '白玉', messages: ['在嗎'] }] }),
        });
        expect(hit.events.filter(e => e.type === 'thought')).toHaveLength(2);
    });

    it('對方說不想理（沒寫正文）就停、不接著想', async () => {
        const out = await runSideCloudChain({
            job, cards, llm: async () => '[[Δ:-2]][[完]]', now: clock(), startedAt: 10_000, newId: () => 'x',
            firstRaw: JSON.stringify({ thought: '', actions: [{ type: 'dm', to: '白玉', messages: ['在嗎'] }] }),
        });
        expect(out.events.map(e => e.type)).toEqual(['thought', 'dm']);
        expect((out.events[1] as any).rounds).toEqual([{ speakerId: 'b', lines: [], delta: -2, learned: '', at: expect.any(Number) }]);
    });
});

describe('契約解析', () => {
    it('名片、任務、結果來回', () => {
        expect(parseSideCard(JSON.stringify(cards.b))?.edges.a.tail).toEqual([{ isMe: true, text: '早' }]);
        expect(parseSideCard({ ...cards.b, v: 2 })).toBeNull();
        expect(parseSideThinkJob(JSON.stringify(job))?.notify).toBe(true);
        expect(parseSideThinkJob({ ...job, prompt: {} })).toBeNull();
        const r = buildSideThinkCloudResult({ jobId: 'j1', charId: 'a', personaKey: 'p1', lineKey: 'a::p1', replyAt: 1, events: [{ type: 'thought', scene: { kind: 'chat', charId: 'a', personaKey: 'p1' }, thought: '', acted: 0, at: 1 }], notified: false, generatedAt: 2 });
        expect(parseSideThinkCloudResult(JSON.parse(JSON.stringify(r)))).toEqual(r);
        expect(parseSideThinkCloudResult({ ...r, resultKind: 'x' })).toBeNull();
    });
});
