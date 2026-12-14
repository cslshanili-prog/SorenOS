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
vi.mock('./context', () => ({ ContextBuilder: { buildCoreContext: () => '[CORE]' } }));
vi.mock('./devDebug', async (orig) => ({ ...(await orig<typeof import('./devDebug')>()), isPersonaLinesEnabled: () => true }));
vi.mock('./analytics', () => ({ trackEvent: vi.fn() }));
const dmCalls: any[] = [];
const privateCalls: any[] = [];
vi.mock('./sideMessageRun', () => ({
    deliverSideDm: vi.fn(async (a: any) => { dmCalls.push(a); return true; }),
    deliverSidePrivate: vi.fn(async (a: any) => { privateCalls.push(a); }),
    isViewingPair: () => false,
}));

import { applySideThink, prepareSideThink } from '../components/chat/sideThinkRun';
import type { SideThinkLine } from './sideThink';

const profileBase = { name: '小星', avatar: '', bio: '', personas: [] } as unknown as UserProfile;
const ch = (id: string, patch: Partial<CharacterProfile> = {}) => ({
    id, name: id, description: '', systemPrompt: '', avatar: '', memories: [], groupId: 'w1',
    primaryPersonaKey: '__real__', knownPersonaKeys: ['__real__'], ...patch,
}) as CharacterProfile;
// 私訊只找得到朋友（關係清單上的）
const Julian = ch('Julian', {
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
    it('角色關了「允許 TA 私下找別人」：不想', async () => {
        expect(await prepareSideThink({ ...common, char: { ...Julian, sideMessagesOff: true }, line, groups: async () => [] })).toBe('skip');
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
    it('照這一對自己的設定：關了私訊角色就只列你；對面那位不列', async () => {
        const camille = ch('Camille', { pairLineSettings: { Julian: { sideDmOff: true } } } as any);
        const prep = await prepareSideThink({ ...common, characters: [camille, Julian, ch('阿澈')], char: Julian, line, groups: async () => [] });
        if (!prep || prep === 'skip') throw new Error('應該要想');
        expect(prep.allowDm).toBe(false);
        expect(prep.targets.chars).toEqual([]);
        expect(prep.targets.personas.map(p => p.key)).toEqual(['__real__']);
        expect(prep.messages[1].content).toContain('剛跟「Camille」私下聊完一段');
    });
    it('還沒停夠久（30 秒內）：先不想', async () => {
        pairMsgs.push(pairMsg('Julian', '嗯', 90_000));
        expect(await prepareSideThink({ ...common, char: Julian, line, groups: async () => [] })).toBeNull();
    });
});

describe('群聊一輪結束（group）', () => {
    const line: SideThinkLine = { charId: 'Julian', personaKey: '', replyAt: 5_000, scene: { kind: 'group', groupId: 'g1' } };
    const group = { id: 'g1', name: '週末群', members: ['Julian', 'Camille'], createdAt: 1 } as GroupProfile;
    it('讀群訊息（旁觀時你打的不算），照群設定', async () => {
        groupMsgs.push(
            { id: 1, charId: 'Camille', groupId: 'g1', role: 'assistant', type: 'text', content: 'Julian 你臉紅什麼', timestamp: 1 } as Message,
            { id: 2, charId: 'user', groupId: 'g1', role: 'user', type: 'text', content: '偷偷說', timestamp: 2, metadata: { offstage: true } } as Message,
        );
        const prep = await prepareSideThink({ ...common, char: Julian, line, groups: async () => [group] });
        if (!prep || prep === 'skip') throw new Error('應該要想');
        const prompt = prep.messages[1].content;
        expect(prompt).toContain('剛在群「週末群」裡聊完一輪');
        expect(prompt).toContain('Camille：Julian 你臉紅什麼');
        expect(prompt).not.toContain('偷偷說');
    });
    it('群把兩種私下找人都關了、或已經不在群裡：不想', async () => {
        expect(await prepareSideThink({ ...common, char: Julian, line, groups: async () => [{ ...group, sidePrivateOff: true, sideDmOff: true }] })).toBe('skip');
        expect(await prepareSideThink({ ...common, char: Julian, line, groups: async () => [{ ...group, members: ['Camille'] }] })).toBe('skip');
    });
});
