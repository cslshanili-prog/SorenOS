/**
 * 角色頁「上下文」第 2 批（plans/context-insight.md）：見面、電話、群聊的「只看不送」跟真的送出去是同一份，
 * 分類加起來等於總數。
 */
import { describe, expect, it, vi } from 'vitest';
import { DatePrompts } from './datePrompts';
import { buildCallRequest } from './callRequest';
import { summarizeSceneInsight } from './contextInsight';
import { buildGroupDirectorRequest, buildGroupHistory, buildGroupSystemHeader, buildGroupTurnMessages, type GroupPromptEnv } from './groupChat/requestBuild';

const join = (messages: Array<{ content: any }>): string =>
    messages.map(m => (typeof m.content === 'string' ? m.content : JSON.stringify(m.content))).join('\n');

const user = { name: 'Liora' } as any;
const msg = (id: number, role: 'user' | 'assistant', content: string, extra: any = {}) =>
    ({ id, charId: 'c-insight', role, type: 'text', content, timestamp: 1_760_000_000_000 + id * 60_000, ...extra });

describe('見面', () => {
    it('只看不送跟真的一字不差，另外交出各段；角色身上上一輪的召回被清掉', async () => {
        // 每輪的聚焦線索是隨機抽的：兩次抽同一條
        const rnd = vi.spyOn(Math, 'random').mockReturnValue(0.3);
        const base = { id: 'c-insight', name: '悠真', description: '溫柔的鄰居' } as any;
        const allMsgs = [msg(1, 'user', '你好', { metadata: { source: 'date' } }), msg(2, 'assistant', '嗯，來啦', { metadata: { source: 'date' } })] as any[];
        const real = await DatePrompts.buildSessionPayload({ char: { ...base }, userProfile: user, allMsgs, emojis: [], userText: '', variant: 'send' });
        const char = { ...base, memoryPalaceInjection: '上一輪的召回' };
        const insp = await DatePrompts.buildSessionPayload({ char, userProfile: user, allMsgs, emojis: [], userText: '', variant: 'send', inspect: true });
        expect(join(insp.messages)).toBe(join(real.messages));
        expect(real.inspection).toBeUndefined();
        expect(insp.inspection!.prose.length).toBeGreaterThan(0);
        expect(insp.inspection!.turn).toBe(insp.messages[insp.messages.length - 1].content);
        expect(char.memoryPalaceInjection).toBe('');
        rnd.mockRestore();
    });
});

describe('電話', () => {
    it('共用的組請求：只看不送跟真的一字不差，系統段在最前面', async () => {
        const base = { id: 'c-call-insight', name: '悠真' } as any;
        const real = await buildCallRequest({ char: { ...base }, userProfile: user, input: '在嗎', callMode: 'voice' });
        const insp = await buildCallRequest({ char: { ...base }, userProfile: user, input: '在嗎', callMode: 'voice', inspect: true });
        const a = real.compose(real.requestMessages, real.systemPrompt);
        const b = insp.compose(insp.requestMessages, insp.systemPrompt);
        // 時間戳到分鐘一樣就好（兩次之間可能跨秒）
        const strip = (t: string) => t.replace(/\d{1,2}:\d{2}:\d{2}/g, 'T');
        expect(strip(join(b))).toBe(strip(join(a)));
        expect(a[0].role).toBe('system');
        expect(real.inspection).toBeUndefined();
        expect(insp.inspection!.segments.talk.length).toBeGreaterThan(0);
        expect(String(a[a.length - 1].content)).toContain('[通話] 在嗎');
    });
});

describe('分類（見面、電話、群聊共用）', () => {
    it('沒放進去的段不算，加起來＝總數，深度世界書從聊天記錄分出來', () => {
        const core = { identity: '身'.repeat(50), worldview: '沒放進預設的世界觀' } as any;
        const history = [{ content: '聊'.repeat(30) }, { content: '深'.repeat(10) }];
        const full = [{ content: core.identity + '任'.repeat(20) }, ...history];
        const insight = summarizeSceneInsight({
            scene: 'date', fullMessages: full, core,
            parts: [{ group: 'task', key: 't', label: '說明', text: '任'.repeat(20) }, { group: 'task', key: 'x', label: '不在', text: '不在裡面' }],
            historyMessages: history,
            worldbook: [{ id: 'd', title: '深度', chars: 10, status: 'constant', counted: true, position: 4, global: false }],
            history: { count: 1, mode: 'adaptive', hwm: 0 }, rawHistory: [],
        });
        expect(insight.groups.reduce((n, g) => n + g.chars, 0)).toBe(insight.total);
        expect(insight.groups.find(g => g.key === 'other')).toBeUndefined();
        expect(insight.groups.find(g => g.key === 'character')!.chars).toBe(50);
        expect(insight.groups.find(g => g.key === 'worldbook')!.chars).toBe(10);
        expect(insight.history.chars).toBe(30);
    });
});

describe('群聊', () => {
    const members = [
        { id: 'g-a', name: '阿澈' },
        { id: 'g-b', name: '小雨' },
    ] as any[];
    const group = { id: 'grp-insight', name: '週末小組', members: ['g-a', 'g-b'], announcement: '週六爬山' } as any;
    const env = (inspect = false): GroupPromptEnv => ({
        group, characters: members.map(m => ({ ...m })), profileBase: user, groupUserProfile: user, groupPersonaKey: '__real__',
        presentKeys: ['__real__'], personaLinesEnabled: false, virtualTime: { hours: 20, minutes: 5 }, totalMsgCount: 2,
        emojis: [], categories: [], inspect, now: 1_760_000_600_000,
    });
    const groupMsgs = [
        { id: 11, charId: 'g-a', groupId: 'grp-insight', role: 'assistant', type: 'text', content: '明天幾點？', timestamp: 1_760_000_000_000 },
        { id: 12, charId: 'user', groupId: 'grp-insight', role: 'user', type: 'text', content: '八點吧', timestamp: 1_760_000_060_000 },
    ] as any[];

    it('群頭帶群名、公告、話題，共享場景只描述一次', () => {
        const { header, sharedScene } = buildGroupSystemHeader(env(), groupMsgs, members);
        expect(header).toContain('當前群名: "週末小組"');
        expect(header).toContain('群公告: "週六爬山"');
        expect(header).toContain(sharedScene.text);
        expect(header).toContain('20:05');
    });

    it('導演模式：只看不送跟真的一字不差，每位成員一塊檔案，歷史塞在指令裡', async () => {
        const e = env();
        const history = buildGroupHistory(e, groupMsgs, false);
        const real = await buildGroupDirectorRequest(e, { currentMsgs: groupMsgs, history });
        const insp = await buildGroupDirectorRequest(env(true), { currentMsgs: groupMsgs, history });
        expect(join(insp.messages)).toBe(join(real.messages));
        expect(insp.parts.memberBlocks.map(b => b.member.name)).toEqual(['阿澈', '小雨']);
        expect(insp.parts.instruction).toContain(history.text);
        expect(String(real.messages[0].content)).toContain('<<< 角色檔案 START: 阿澈');
    });

    it('各自發言：一拍只帶自己的檔案塊，格式在最後', () => {
        const e = env();
        const history = buildGroupHistory(e, groupMsgs, false);
        const { messages, instruction } = buildGroupTurnMessages(e, {
            member: members[1], header: '【頭】', memberBlock: '【小雨的檔案】', history, groupMembers: members, groupPreset: null,
        });
        const text = String(messages[0].content);
        expect(text.startsWith('【頭】【小雨的檔案】')).toBe(true);
        expect(text.endsWith(`${instruction}\n`)).toBe(true);
    });
});
