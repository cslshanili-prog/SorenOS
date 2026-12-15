import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { CharacterProfile, GroupProfile, Message, UserProfile } from '../types';

// 讀訊息、組核心上下文、送出去都換成假的：只驗每個場合讀哪裡、能找誰、私訊帶的那一串
const pairMsgs: Message[] = [];
const groupMsgs: Message[] = [];
vi.mock('./db', () => ({
    DB: {
        getRecentMessagesByCharId: vi.fn(async () => pairMsgs),
        getRecentGroupMessagesWithCount: vi.fn(async () => ({ messages: groupMsgs, totalCount: groupMsgs.length })),
        getGroups: vi.fn(async () => []),
    },
}));
vi.mock('./context', () => ({ ContextBuilder: { buildCoreContext: (c: any) => `[CORE:${c.name}]` } }));
vi.mock('./devDebug', async (orig) => ({ ...(await orig<typeof import('./devDebug')>()), isPersonaLinesEnabled: () => true }));
vi.mock('./analytics', () => ({ trackEvent: vi.fn() }));
const dmCalls: any[] = [];
const privateCalls: any[] = [];
vi.mock('./sideMessageRun', () => ({
    deliverSideDm: vi.fn(async (a: any) => { dmCalls.push(a); return true; }),
    deliverSidePrivate: vi.fn(async (a: any) => { privateCalls.push(a); }),
    isViewingPair: () => false,
}));

import { applySideThink, prepareGroupSideThink, prepareSideThink } from '../components/chat/sideThinkRun';
import { noteGroupRoundThink, parseGroupSideThink, readSideThinkLines, sideThinkKey, type SideThinkLine } from './sideThink';

const profileBase = { name: '小星', avatar: '', bio: '', personas: [] } as unknown as UserProfile;
const ch = (id: string, patch: Partial<CharacterProfile> = {}) => ({
    id, name: id, description: '', systemPrompt: '', avatar: '', memories: [], groupId: 'w1',
    primaryPersonaKey: '__real__', knownPersonaKeys: ['__real__'], ...patch,
}) as CharacterProfile;
// 私訊只找得到朋友（關係清單上的）
// 「允許 TA 私下找別人」沒設＝關（plans/side-messages-lively.md 第 10 節），被私訊後要接著想得開著
const Julian = ch('Julian', {
    sideMessagesOff: false,
    chatApi: { baseUrl: 'https://llm.test/v1', apiKey: 'k', model: 'm' } as any,
    relationships: ['Camille', '阿澈', '老周'].map(targetId => ({ id: targetId, targetId, description: '' })),
});
const cast = [ch('Camille'), Julian, ch('阿澈'), ch('老周')];
const apiConfig = { baseUrl: 'https://llm.test/v1', apiKey: 'k', model: 'm' } as any;
const pairMsg = (speaker: string, content: string, timestamp = 1): Message => ({ id: timestamp, charId: 'pair~Camille~Julian', role: 'assistant', type: 'text', content, timestamp, metadata: { pairSpeakerId: speaker } }) as Message;
const common = { characters: cast, profileBase, apiConfig, isViewingChat: () => false, now: 100_000 };

beforeEach(() => { pairMsgs.length = 0; groupMsgs.length = 0; dmCalls.length = 0; privateCalls.length = 0; });

describe('被私訊的人想一想（dm）', () => {
    const line: SideThinkLine = {
        charId: 'Julian', personaKey: '', replyAt: 5_000,
        scene: { kind: 'dm', pairId: 'pair~Camille~Julian', otherId: 'Camille', chain: { id: 'c', hop: 1, visited: ['Camille', 'Julian'] } },
    };
    it('讀那段角色私聊、這一串碰過的人不列、你可以私下找；馬上想', async () => {
        pairMsgs.push(pairMsg('Camille', '你的小秘密終於接電話了', 1), pairMsg('Julian', 'Camille. Don\'t.', 2));
        const prep = await prepareSideThink({ ...common, char: Julian, line, groups: async () => [] });
        if (!prep || prep === 'skip') throw new Error('應該要想');
        expect(prep.targets.chars.map(c => c.id).sort()).toEqual(['老周', '阿澈'].sort());
        expect(prep.targets.personas.map(p => p.key)).toEqual(['__real__']);
        const prompt = prep.messages[1].content;
        expect(prompt).toContain('剛被「Camille」私訊');
        expect(prompt).toContain('Camille：你的小秘密終於接電話了');
        expect(prompt).toContain("Julian：Camille. Don't.");
    });
    it('角色關了「允許 TA 私下找別人」、或從沒開過（沒設＝關）：不想', async () => {
        expect(await prepareSideThink({ ...common, char: { ...Julian, sideMessagesOff: true }, line, groups: async () => [] })).toBe('skip');
        expect(await prepareSideThink({ ...common, char: { ...Julian, sideMessagesOff: undefined }, line, groups: async () => [] })).toBe('skip');
    });
    it('再私訊別人：接著同一串（第 2 手），帶著心裡話和為什麼', async () => {
        await applySideThink({
            char: Julian, line, characters: cast, profileBase, apiConfig, updateCharacter: () => {},
            result: { thought: '得先穩住阿澈', actions: [{ type: 'dm', target: '阿澈', toName: '阿澈', why: '擔心', messages: ['你最近見過 Camille 嗎', '別理她'] }] },
        });
        expect(dmCalls).toHaveLength(1);
        expect(dmCalls[0].content).toBe('你最近見過 Camille 嗎\n別理她');
        expect(dmCalls[0].meta.sideFrom).toMatchObject({
            pairId: 'pair~Camille~Julian', think: true, why: '擔心', thought: '得先穩住阿澈',
            chain: { id: 'c', hop: 2, visited: ['Camille', 'Julian', '阿澈'] },
        });
    });
    it('回頭來找你：落你的私聊，一則一則', async () => {
        await applySideThink({
            char: Julian, line, characters: cast, profileBase, apiConfig, updateCharacter: () => {},
            result: { thought: '', actions: [{ type: 'private', target: '__real__', toName: '小星', why: '擔心', messages: ['剛剛有人找你嗎', '別理她'] }] },
        });
        expect(privateCalls.map(c => c.content)).toEqual(['剛剛有人找你嗎', '別理她']);
        expect(privateCalls[0].from).toMatchObject({ think: true, why: '擔心' });
    });
});

describe('角色私聊聊完（pair）', () => {
    const line: SideThinkLine = { charId: 'Julian', personaKey: '', replyAt: 5_000, scene: { kind: 'pair', pairId: 'pair~Camille~Julian', otherId: 'Camille' } };
    // 這一對兩種都打開（沒設＝關）
    const bothOn = ch('Camille', { pairLineSettings: { Julian: { sidePrivateOff: false, sideDmOff: false } } } as any);
    it('照這一對自己的設定：關了私訊角色就只列你；對面那位不列', async () => {
        const camille = ch('Camille', { pairLineSettings: { Julian: { sidePrivateOff: false, sideDmOff: true } } } as any);
        const prep = await prepareSideThink({ ...common, characters: [camille, Julian, ch('阿澈')], char: Julian, line, groups: async () => [] });
        if (!prep || prep === 'skip') throw new Error('應該要想');
        expect(prep.allowDm).toBe(false);
        expect(prep.targets.chars).toEqual([]);
        expect(prep.targets.personas.map(p => p.key)).toEqual(['__real__']);
        expect(prep.messages[1].content).toContain('剛跟「Camille」私下聊完一段');
    });
    it('還沒停夠久（30 秒內）：先不想', async () => {
        pairMsgs.push(pairMsg('Julian', '嗯', 90_000));
        expect(await prepareSideThink({ ...common, characters: [bothOn, Julian, ch('阿澈')], char: Julian, line, groups: async () => [] })).toBeNull();
    });
    it('這一對從沒設過（沒設＝關）：不想', async () => {
        expect(await prepareSideThink({ ...common, char: Julian, line, groups: async () => [] })).toBe('skip');
    });
    it('這一輪擲出來的 allow：只有擲中的那種才列', async () => {
        const rolled: SideThinkLine = { ...line, scene: { kind: 'pair', pairId: 'pair~Camille~Julian', otherId: 'Camille', allow: { private: false, dm: true } } };
        const prep = await prepareSideThink({ ...common, characters: [bothOn, Julian, ch('阿澈')], char: Julian, line: rolled, groups: async () => [] });
        if (!prep || prep === 'skip') throw new Error('應該要想');
        expect(prep.allowPrivate).toBe(false);
        expect(prep.targets.personas).toEqual([]);
        expect(prep.targets.chars.map(c => c.id)).toEqual(['阿澈']);
        const none: SideThinkLine = { ...line, scene: { kind: 'pair', pairId: 'pair~Camille~Julian', otherId: 'Camille', allow: { private: false, dm: false } } };
        expect(await prepareSideThink({ ...common, characters: [bothOn, Julian, ch('阿澈')], char: Julian, line: none, groups: async () => [] })).toBe('skip');
    });
});

describe('群聊一輪結束（group，第 10 節：一個群一筆、併成一次挑一位）', () => {
    const group = { id: 'g1', name: '週末群', members: ['Julian', 'Camille', '阿澈'], createdAt: 1, sidePrivateOff: false, sideDmOff: false } as GroupProfile;
    const camille = ch('Camille', { relationships: [{ id: 'r', targetId: '老周', description: '老同學' }] as any });
    const people = [camille, Julian, ch('阿澈'), ch('老周')];
    const roundLine = (allow = { private: true, dm: true }, members = ['Julian', 'Camille']): SideThinkLine =>
        ({ charId: '', personaKey: '', replyAt: 5_000, scene: { kind: 'group', groupId: 'g1', members, allow } });
    const gArgs = { characters: people, profileBase, apiConfig, now: 100_000 };

    it('舊版每位成員各一筆的登記：當想過、不再跑', async () => {
        const legacy: SideThinkLine = { charId: 'Julian', personaKey: '', replyAt: 5_000, scene: { kind: 'group', groupId: 'g1' } };
        expect(await prepareSideThink({ ...common, char: Julian, line: legacy, groups: async () => [group] })).toBe('skip');
    });
    it('開口的成員放進同一個請求：各自的檔案在 system、名單照各自的、群訊息（旁觀時你打的不算）', async () => {
        groupMsgs.push(
            { id: 1, charId: 'Camille', groupId: 'g1', role: 'assistant', type: 'text', content: 'Julian 你臉紅什麼', timestamp: 1 } as Message,
            { id: 2, charId: 'user', groupId: 'g1', role: 'user', type: 'text', content: '偷偷說', timestamp: 2, metadata: { offstage: true } } as Message,
        );
        const prep = await prepareGroupSideThink({ ...gArgs, line: roundLine(), groups: async () => [group] });
        if (!prep || prep === 'skip') throw new Error('應該要想');
        expect(prep.members.map(m => m.speaker.id)).toEqual(['Julian', 'Camille']);
        expect(prep.messages[0].content).toContain('[CORE:Julian]');
        expect(prep.messages[0].content).toContain('[CORE:Camille]');
        const prompt = prep.messages[1].content;
        expect(prompt).toContain('群「週末群」剛聊完一輪');
        expect(prompt).toContain('誰都不去是最常見的結果');
        expect(prompt).toContain('actions 最多 1 個');
        expect(prompt).toContain('Camille：Julian 你臉紅什麼');
        expect(prompt).not.toContain('偷偷說');
        expect(prompt).toContain('「老周」〔老同學〕');
        expect(prompt).toContain('"who"');
    });
    it('這一輪只剩私訊（私下找你當下用掉了）：名單不列你、格式只教 dm', async () => {
        const prep = await prepareGroupSideThink({ ...gArgs, line: roundLine({ private: false, dm: true }), groups: async () => [group] });
        if (!prep || prep === 'skip') throw new Error('應該要想');
        expect(prep.allowPrivate).toBe(false);
        expect(prep.members.every(m => !m.targets.personas.length)).toBe(true);
        expect(prep.messages[1].content).not.toContain('type: "private"');
    });
    it('群把開關關了（或從沒開過）、成員都不在群裡了：不想', async () => {
        expect(await prepareGroupSideThink({ ...gArgs, line: roundLine(), groups: async () => [{ ...group, sidePrivateOff: undefined, sideDmOff: undefined }] })).toBe('skip');
        expect(await prepareGroupSideThink({ ...gArgs, line: roundLine(), groups: async () => [{ ...group, members: ['阿澈'] }] })).toBe('skip');
    });
    it('還沒停夠久：先不想', async () => {
        groupMsgs.push({ id: 3, charId: 'Julian', groupId: 'g1', role: 'assistant', type: 'text', content: '沒有', timestamp: 90_000 } as Message);
        expect(await prepareGroupSideThink({ ...gArgs, line: roundLine(), groups: async () => [group] })).toBeNull();
    });
    it('解析：who 對到成員、每一種最多一個、只認那位自己名單上的', async () => {
        const prep = await prepareGroupSideThink({ ...gArgs, line: roundLine(), groups: async () => [group] });
        if (!prep || prep === 'skip') throw new Error('應該要想');
        const raw = JSON.stringify({
            who: 'Camille', thought: '得讓老周知道',
            actions: [
                { type: 'dm', to: '老周', why: '八卦', messages: ['Julian 剛臉紅了'] },
                { type: 'dm', to: '阿澈', why: '八卦', messages: ['第二個私訊不收'] },
            ],
        });
        const parsed = parseGroupSideThink(raw, { members: prep.members, allowPrivate: true, allowDm: true });
        expect(parsed?.index).toBe(1);
        expect(parsed?.result.actions.map(a => a.toName)).toEqual(['老周']);
        expect(parseGroupSideThink('{"who": "", "actions": []}', { members: prep.members, allowPrivate: true, allowDm: true })?.index).toBe(-1);
        expect(parseGroupSideThink('{"who": "路人", "actions": []}', { members: prep.members, allowPrivate: true, allowDm: true })?.index).toBe(-1);
        expect(parseGroupSideThink('看不懂', { members: prep.members, allowPrivate: true, allowDm: true })).toBeNull();
    });
    it('登記：一個群一筆；還沒想的話，下一輪併進去（成員聯集、allow 取或）；什麼都沒擲中不登記', () => {
        localStorage.clear();
        noteGroupRoundThink('g1', ['Julian'], { private: true, dm: false }, 1_000);
        noteGroupRoundThink('g1', ['Camille', 'Julian'], { private: false, dm: true }, 2_000);
        noteGroupRoundThink('g2', ['Julian'], { private: false, dm: false }, 2_000);
        const lines = readSideThinkLines();
        expect(Object.keys(lines)).toEqual([sideThinkKey('', { kind: 'group', groupId: 'g1' })]);
        expect(lines['group:g1']).toMatchObject({ charId: '', replyAt: 2_000, scene: { kind: 'group', groupId: 'g1', members: ['Julian', 'Camille'], allow: { private: true, dm: true } } });
    });
});
