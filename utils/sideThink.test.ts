import { beforeEach, describe, expect, it } from 'vitest';
import type { CharacterProfile, UserProfile } from '../types';
import { sideTargets } from './sideMessage';
import {
    buildSideThinkPrompt, markSideThought, noteSideSent, noteSideThinkReply, parseSideThink, readSideThinkLines, sideLogFor,
    sideThinkCandidates, sideThinkDue, sideThinkLineKey, SIDE_THINK_IDLE_MS, SIDE_THINK_LEAVE_IDLE_MS,
} from './sideThink';
import { strangerMotiveNote } from './strangerFriend';
import { altMotiveNote } from './altDecide';

const profileBase = { name: '小星', avatar: '', bio: '', personas: [{ id: 'pB', name: '身份B', avatar: '', bio: '', createdAt: 1, updatedAt: 1 }] } as unknown as UserProfile;
const ch = (id: string, patch: Partial<CharacterProfile> = {}) => ({ id, name: id, description: '', systemPrompt: '', avatar: '', memories: [], ...patch }) as CharacterProfile;
const Camille = ch('Camille', {
    groupId: 'w1', primaryPersonaKey: '__real__', knownPersonaKeys: ['__real__', 'pB'],
    relationships: [{ id: 'r', targetId: 'Julian', description: '暗戀他很久' }],
});
const cast = [Camille, ch('Julian', { groupId: 'w1' }), ch('路人', { groupId: 'w1' })];
const targets = sideTargets(Camille, { characters: cast, profileBase, multiPersona: true });
const minusMe = { ...targets, personas: targets.personas.filter(p => p.key !== '__real__') };

beforeEach(() => { localStorage.clear(); });

describe('什麼時候想', () => {
    const T = 1_000_000_000;
    it('開著聊天頁：最後一則之後停 3 分鐘', () => {
        expect(sideThinkDue({ replyAt: T }, { now: T + SIDE_THINK_IDLE_MS - 1, lastAt: T, viewing: true })).toBe(false);
        expect(sideThinkDue({ replyAt: T }, { now: T + SIDE_THINK_IDLE_MS, lastAt: T, viewing: true })).toBe(true);
    });
    it('你又說了話：從你說的那則重算', () => {
        expect(sideThinkDue({ replyAt: T }, { now: T + SIDE_THINK_IDLE_MS, lastAt: T + 60_000, viewing: true })).toBe(false);
    });
    it('離開聊天頁：30 秒就想', () => {
        expect(sideThinkDue({ replyAt: T }, { now: T + SIDE_THINK_LEAVE_IDLE_MS, lastAt: T, viewing: false })).toBe(true);
        expect(sideThinkDue({ replyAt: T }, { now: T + SIDE_THINK_LEAVE_IDLE_MS - 1, lastAt: T, viewing: false })).toBe(false);
    });
    it('一段只想一次：想過之後要再回過你才算新的一段', () => {
        expect(sideThinkDue({ replyAt: T, thoughtAt: T + 5 }, { now: T + 10 * SIDE_THINK_IDLE_MS, lastAt: T, viewing: false })).toBe(false);
        expect(sideThinkDue({ replyAt: T + 10, thoughtAt: T + 5 }, { now: T + 10 * SIDE_THINK_IDLE_MS, lastAt: T, viewing: false })).toBe(true);
    });
});

describe('登記表', () => {
    it('回了就登記，順手找過的人記在這一段；想過之後新的一段重記', () => {
        noteSideThinkReply('Camille', '__real__', 1000, ['Julian']);
        noteSideThinkReply('Camille', '__real__', 2000, ['']);
        const key = sideThinkLineKey('Camille', '__real__');
        expect(readSideThinkLines()[key]).toMatchObject({ replyAt: 2000, sent: ['Julian'] });
        expect(sideThinkCandidates(readSideThinkLines(), 2000 + SIDE_THINK_LEAVE_IDLE_MS).map(l => l.charId)).toEqual(['Camille']);
        markSideThought('Camille', '__real__', 50_000, '他一定會氣炸');
        expect(sideThinkCandidates(readSideThinkLines(), 60_000)).toEqual([]);
        expect(readSideThinkLines()[key].thought).toBe('他一定會氣炸');
        noteSideThinkReply('Camille', '__real__', 70_000);
        expect(readSideThinkLines()[key].sent).toBeUndefined();
        expect(sideThinkCandidates(readSideThinkLines(), 70_000 + SIDE_THINK_LEAVE_IDLE_MS)).toHaveLength(1);
    });
    it('最近私下找過誰：只看自己的、7 天內', () => {
        const now = 100 * 24 * 3600_000;
        noteSideSent({ from: 'Camille', kind: 'dm', toName: 'Julian', gist: '你的小秘密終於接電話了', at: now - 8 * 24 * 3600_000, timing: 'now' });
        noteSideSent({ from: 'Camille', kind: 'dm', toName: 'Julian', gist: '她以為我是你朋友', at: now - 1000, timing: 'after' });
        noteSideSent({ from: 'Julian', kind: 'private', toName: '小星', gist: '別理她', at: now - 500, timing: 'after' });
        expect(sideLogFor('Camille', now).map(e => e.gist)).toEqual(['她以為我是你朋友']);
    });
});

describe('提示詞', () => {
    const base = {
        speakerName: 'Camille', userName: '小星', history: ['小星：妳是誰？', 'Camille：Julian 的朋友呀'],
        targets: minusMe, allowPrivate: true, allowDm: true,
    };
    it('活潑的寫法、名單帶關係、不寫罕見', () => {
        const p = buildSideThinkPrompt(base);
        expect(p).toContain('有衝突就去對質');
        expect(p).toContain('「Julian」〔暗戀他很久〕');
        expect(p).toContain('「身份B」');
        expect(p).toContain('小星：妳是誰？');
        expect(p).not.toContain('罕見');
    });
    it('帶上順手找過的、最近找過的、來加你的由頭', () => {
        const p = buildSideThinkPrompt({
            ...base, sent: ['Julian'],
            recent: [{ from: 'Camille', kind: 'dm', toName: 'Julian', gist: '她以為我是你朋友', at: 1, timing: 'after' }],
            motive: '### 你當初為什麼加「小星」\n想看看 Julian 的新歡長什麼樣',
        });
        expect(p).toContain('你已經私下找過：「Julian」');
        expect(p).toContain('- 私訊「Julian」：她以為我是你朋友');
        expect(p).toContain('想看看 Julian 的新歡長什麼樣');
    });
    it('沒有可私訊的角色：那一段不出現', () => {
        const p = buildSideThinkPrompt({ ...base, targets: { ...minusMe, chars: [] } });
        expect(p).not.toContain('私訊別的角色');
    });
});

describe('解析', () => {
    const args = { speaker: Camille, targets: minusMe, allowPrivate: true, allowDm: true };
    it('寬鬆收：外面包字、why 不在清單當其他、最多 2 個、每個最多 3 則、標記剝掉', () => {
        const raw = '好的\n```json\n' + JSON.stringify({
            thought: '讓他知道',
            actions: [
                { type: 'dm', to: '「Julian」', why: '衝突', messages: ['你的小秘密終於接電話了', '她以為我是你朋友 [[DM|x: y]]', '笑死', '第四則'] },
                { type: 'private', to: '身份B', why: '奇怪的', messages: ['嗨'] },
                { type: 'dm', to: '路人', why: '八卦', messages: ['你知道嗎'] },
            ],
        }) + '\n```';
        const r = parseSideThink(raw, args)!;
        expect(r.thought).toBe('讓他知道');
        expect(r.actions).toHaveLength(2);
        expect(r.actions[0]).toEqual({ type: 'dm', target: 'Julian', toName: 'Julian', why: '衝突', messages: ['你的小秘密終於接電話了', '她以為我是你朋友', '笑死'] });
        expect(r.actions[1]).toMatchObject({ type: 'private', target: 'pB', why: '其他' });
    });
    it('名單外的、空訊息的、重複的丟掉；不想找人＝空陣列', () => {
        const r = parseSideThink(JSON.stringify({ thought: '算了', actions: [
            { type: 'dm', to: '不認識', messages: ['嗨'] },
            { type: 'dm', to: 'Julian', messages: [' '] },
            { type: 'dm', to: 'Julian', messages: ['a'] },
            { type: 'dm', to: 'Julian', messages: ['b'] },
        ] }), args)!;
        expect(r.actions.map(a => a.messages)).toEqual([['a']]);
        expect(parseSideThink('{"thought":"沒事","actions":[]}', args)).toEqual({ thought: '沒事', actions: [] });
    });
    it('關掉的那種不收；看不懂回 null', () => {
        const r = parseSideThink(JSON.stringify({ actions: [{ type: 'dm', to: 'Julian', messages: ['a'] }] }), { ...args, allowDm: false })!;
        expect(r.actions).toEqual([]);
        expect(parseSideThink('我不知道', args)).toBeNull();
    });
});

describe('記得自己為什麼來（2.5）', () => {
    const DAY = 24 * 3600_000;
    const req = { personaKey: '__real__', greeting: '嗨', reason: '想看看 Julian 的新歡長什麼樣', source: 'seen' as const, at: 0, status: 'accepted' as const, decidedAt: DAY };
    it('陌生人：通過之後 14 天內帶，之後、沒通過、別張卡都不帶', () => {
        const c = { incomingFriendRequests: { __real__: req } };
        expect(strangerMotiveNote(c, '__real__', '小星', 2 * DAY)).toContain('想看看 Julian 的新歡長什麼樣');
        expect(strangerMotiveNote(c, '__real__', '小星', 16 * DAY)).toBe('');
        expect(strangerMotiveNote(c, 'pB', '小星', 2 * DAY)).toBe('');
        expect(strangerMotiveNote({ incomingFriendRequests: { __real__: { ...req, status: 'pending' } } }, '__real__', '小星', 2 * DAY)).toBe('');
        expect(strangerMotiveNote({}, '__real__', '小星', 2 * DAY)).toBe('');
    });
    it('小號：本人開的就是它、14 天內才帶', () => {
        const owner = { altThought: { at: 0, memoryId: 'm', date: '2026-12-01', thought: '換個身份接近她', opened: '夜航' } };
        expect(altMotiveNote({ name: '夜航', altOf: 'A' }, owner, DAY)).toContain('換個身份接近她');
        expect(altMotiveNote({ name: '別的', altOf: 'A' }, owner, DAY)).toBe('');
        expect(altMotiveNote({ name: '夜航', altOf: 'A' }, owner, 15 * DAY)).toBe('');
        expect(altMotiveNote({ name: '夜航' }, owner, DAY)).toBe('');
    });
});
