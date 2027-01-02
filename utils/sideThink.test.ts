import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { CharacterProfile, UserProfile } from '../types';
import { sideTargets } from './sideMessage';
import {
    chainCanContinue, chainOfMeta, nextChain, noteSideThinkScene, sideMotiveOf, sideThinkKey, SIDE_CHAIN_MAX_HOPS,
    buildSideThinkPrompt, markSideThought, noteSideSent, noteSideThinkReply, parseSideThink, readSideThinkLines, sideLogFor,
    sideThinkCandidates, sideThinkDue, sideThinkLineKey, SIDE_THINK_IDLE_MS, SIDE_THINK_LEAVE_IDLE_MS,
    chatSideOn, sideSegmentHit,
    rollSideRoundNow, sideActsLeft, sideActsLeftIn, sideStoppedAt, sideStoppedSince, stopAllSide, pendingSideThinks, SIDE_HOURLY_MAX,
    __resetSideMemory,
} from './sideThink';
import { __resetDoneMarks } from './doneMarks';
import { parsePairReply, plainChatLines } from './pairSpeakerCore';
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

beforeEach(() => { localStorage.clear(); __resetSideMemory(); __resetDoneMarks(); });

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
        markSideThought(key, 50_000, '他一定會氣炸');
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
    it('沒事不找是常態、名單帶關係、不寫罕見（第 11 節）', () => {
        const p = buildSideThinkPrompt(base);
        expect(p).toContain('大部分時候就是聊完了');
        expect(p).toContain('具體的事');
        expect(p).toContain('有衝突就對質');
        expect(p).toContain('"actions": []（大部分時候都是這樣）');
        expect(p).toContain('actions 最多 1 個');
        expect(p).not.toContain('私下跟你說的');
        expect(p).toContain('「Julian」〔暗戀他很久〕');
        expect(p).toContain('「身份B」');
        expect(p).toContain('小星：妳是誰？');
        expect(p).not.toContain('罕見');
        // 理由是理由，口氣照人設（內斂的角色別突然「誒誒我跟你說」）
        expect(p).toContain('照你的人設來，別 OOC');
        expect(p).toContain('話多的人才連發，話少的一則就夠');
        expect(p).not.toContain('像真的在手機上連發');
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
    it('寬鬆收：外面包字、why 不在清單當其他、最多 1 個（第 11 節）、每個最多 3 則、標記剝掉', () => {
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
        expect(r.actions).toHaveLength(1);
        expect(r.actions[0]).toEqual({ type: 'dm', target: 'Julian', toName: 'Julian', why: '衝突', messages: ['你的小秘密終於接電話了', '她以為我是你朋友', '笑死'] });
        // 第一個沒認出來時往下找第一個認得出來的
        const r2 = parseSideThink(JSON.stringify({ thought: '', actions: [
            { type: 'dm', to: '路人', messages: ['x'] }, { type: 'private', to: '身份B', why: '奇怪的', messages: ['嗨'] },
        ] }), args)!;
        expect(r2.actions).toEqual([expect.objectContaining({ type: 'private', target: 'pB', why: '其他' })]);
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

describe('第 2 批：別的場合、一串傳幾手', () => {
    const T = 1_000_000_000;
    it('鍵：跟你私聊照舊，別的場合帶前綴', () => {
        expect(sideThinkKey('A', undefined, 'pB')).toBe('A::pB');
        expect(sideThinkKey('A', { kind: 'pair', pairId: 'pair~A~B', otherId: 'B' })).toBe('pair:pair~A~B:A');
        expect(sideThinkKey('A', { kind: 'group', groupId: 'g1' })).toBe('group:g1:A');
    });
    it('被私訊的人聊完馬上想（不等停下來），排在最前面', () => {
        const chain = { id: 'c', hop: 1, visited: ['Camille', 'Julian'] };
        expect(sideThinkDue({ replyAt: T, scene: { kind: 'dm', pairId: 'p', otherId: 'Camille', chain } }, { now: T, lastAt: T, viewing: true })).toBe(true);
        noteSideThinkScene('小雨', { kind: 'group', groupId: 'g1' }, T - 60_000);
        noteSideThinkScene('Julian', { kind: 'dm', pairId: 'pair~Camille~Julian', otherId: 'Camille', chain }, T);
        expect(sideThinkCandidates(readSideThinkLines(), T).map(l => l.charId)).toEqual(['Julian', '小雨']);
    });
    it('群聊、角色私聊照停多久（你開著那頁 3 分鐘、離開 30 秒）', () => {
        const line = { replyAt: T, scene: { kind: 'group' as const, groupId: 'g1' } };
        expect(sideThinkDue(line, { now: T + SIDE_THINK_LEAVE_IDLE_MS, lastAt: T, viewing: true })).toBe(false);
        expect(sideThinkDue(line, { now: T + SIDE_THINK_LEAVE_IDLE_MS, lastAt: T, viewing: false })).toBe(true);
    });
    it('一串：新開是第 1 手；接著傳 hop+1、碰過的人記著；傳到第 2 手就停（第 11 節）', () => {
        const first = nextChain(null, 'Camille', 'Julian', () => 'c1');
        expect(first).toEqual({ id: 'c1', hop: 1, visited: ['Camille', 'Julian'] });
        expect(chainCanContinue(first)).toBe(true);
        const second = nextChain(first, 'Julian', '阿澈', () => 'x');
        expect(second).toEqual({ id: 'c1', hop: 2, visited: ['Camille', 'Julian', '阿澈'] });
        expect(second.hop).toBe(SIDE_CHAIN_MAX_HOPS);
        expect(chainCanContinue(second)).toBe(false);
    });
    it('從私訊的 metadata 讀回那一串；格式不對就當沒有', () => {
        const chain = { id: 'c', hop: 2, visited: ['A', 'B', 'C'] };
        expect(chainOfMeta({ sideFrom: { think: true, chain } })).toEqual(chain);
        expect(chainOfMeta({ chain })).toEqual(chain);
        expect(chainOfMeta({ sideFrom: { chain: { id: 'c' } } })).toBeNull();
        expect(chainOfMeta(undefined)).toBeNull();
    });
    it('提示詞開頭跟著場合換；被私訊時寫出一路傳過來的', () => {
        const base = { speakerName: 'Julian', userName: '', history: ['Camille：你的小秘密終於接電話了'], targets: minusMe, allowPrivate: true, allowDm: true };
        const dm = buildSideThinkPrompt({ ...base, where: { kind: 'dm', otherName: 'Camille', path: ['小星', 'Camille'] } });
        expect(dm).toContain('你（Julian）剛被「Camille」私訊');
        expect(dm).toContain('「小星」 → 「Camille」 → 你');
        expect(dm).toContain('私下找你認識的這幾個人');
        expect(dm).not.toContain('以外、你認識的');
        expect(buildSideThinkPrompt({ ...base, where: { kind: 'pair', otherName: 'Camille' } })).toContain('剛跟「Camille」私下聊完一段');
        expect(buildSideThinkPrompt({ ...base, where: { kind: 'group', groupName: '週末群' }, sent: ['小雨'] })).toContain('剛在群「週末群」裡聊完一輪');
        expect(buildSideThinkPrompt({ ...base, where: { kind: 'group', groupName: '週末群' }, sent: ['小雨'] })).toContain('剛才說話的時候，你已經私下找過：「小雨」');
    });
});


describe('上帝視角：私訊的那一則', () => {
    it('聊完想一想找的：帶為什麼、心裡話、第幾手', () => {
        expect(sideMotiveOf({ sideFrom: { chatOf: 'A', think: true, why: '衝突', thought: '讓他知道', chain: { id: 'c', hop: 2, visited: ['A', 'B', 'C'] } } }))
            .toEqual({ after: true, why: '衝突', thought: '讓他知道', hop: 2 });
    });
    it('說話當下順手找的、群裡私訊的：只標私下找來的', () => {
        expect(sideMotiveOf({ sideFrom: { pairId: 'p' } })).toEqual({ after: false });
        expect(sideMotiveOf({ fromGroupId: 'g1' })).toEqual({ after: false });
    });
    it('一般訊息：null', () => {
        expect(sideMotiveOf({ pairSpeakerId: 'A' })).toBeNull();
        expect(sideMotiveOf(undefined)).toBeNull();
    });
});

describe('你的私聊：一段擲一次（第 10 節）', () => {
    it('頻率 100：一定中、不擲', () => {
        const rand = vi.fn(() => 0.99);
        expect(sideSegmentHit('Camille', '', 100, 1_000, rand)).toBe(true);
        expect(rand).not.toHaveBeenCalled();
    });
    it('同一段答案一樣；想過之後是新的一段、重擲；改了頻率也重擲', () => {
        expect(sideSegmentHit('Camille', '', 30, 1_000, () => 0.9)).toBe(false);
        // 同一段：不管亂數怎麼變，答案照第一次
        expect(sideSegmentHit('Camille', '', 30, 2_000, () => 0)).toBe(false);
        // 換別條線各擲各的
        expect(sideSegmentHit('Camille', 'pB', 30, 2_000, () => 0)).toBe(true);
        // 改了頻率：重擲
        expect(sideSegmentHit('Camille', '', 50, 3_000, () => 0.4)).toBe(true);
        // 這段想過了 → 下一段重擲
        noteSideThinkReply('Camille', '', 3_500);
        markSideThought(sideThinkLineKey('Camille', ''), 4_000);
        expect(sideSegmentHit('Camille', '', 50, 5_000, () => 0.9)).toBe(false);
    });
    it('chatSideOn：開關沒開（沒設＝關）就不擲；開了照頻率', () => {
        const rand = vi.spyOn(Math, 'random').mockReturnValue(0.99);
        expect(chatSideOn({ id: 'Julian', sideMessagesOff: undefined }, '', 1_000)).toBe(false);
        expect(chatSideOn({ id: 'Julian', sideMessagesOff: true }, '', 1_000)).toBe(false);
        expect(chatSideOn({ id: 'Julian', sideMessagesOff: false }, '', 1_000)).toBe(true);
        expect(chatSideOn({ id: 'Julian', sideMessagesOff: false, sideMessagesRate: 30 }, '', 1_000)).toBe(false);
        rand.mockRestore();
    });
});

describe('第 11 節：收斂（一小時總量、全部停下、私訊只留打出去的字）', () => {
    const H = 3_600_000;
    it('一小時總量：私下找你連發幾則、一分鐘內同一對算一次；超過一小時的不算', () => {
        const now = 10 * H;
        expect(sideActsLeftIn([], now)).toBe(SIDE_HOURLY_MAX);
        const log = [
            { from: 'A', kind: 'private', toName: '小星', at: now - 1000 },
            { from: 'A', kind: 'private', toName: '小星', at: now - 900 },
            { from: 'A', kind: 'private', toName: '小星', at: now - 800 },
            { from: 'A', kind: 'dm', toName: 'B', at: now - 500 },
            { from: 'B', kind: 'dm', toName: 'C', at: now - 400 },
            { from: 'A', kind: 'private', toName: '小星', at: now - 2 * H },
        ];
        expect(sideActsLeftIn(log, now)).toBe(SIDE_HOURLY_MAX - 3);
        // 同一對隔了一分鐘以上就是另一次
        expect(sideActsLeftIn([...log, { from: 'A', kind: 'private', toName: '小星', at: now - 1000 + 61_000 }], now + 61_000)).toBe(SIDE_HOURLY_MAX - 4);
    });
    it('找滿了：群聊／角色私聊這一輪都不中、你的私聊不教', () => {
        const now = 10 * H;
        for (let i = 0; i < SIDE_HOURLY_MAX; i++) noteSideSent({ from: `c${i}`, kind: 'dm', toName: 'x', gist: 'g', at: now - i * 1000, timing: 'after' });
        expect(sideActsLeft(now)).toBe(0);
        const spy = vi.spyOn(Math, 'random').mockReturnValue(0);
        expect(rollSideRoundNow({ sidePrivateOff: false, sideDmOff: false, sidePrivateRate: 100, sideDmRate: 100 } as any, 100, now)).toEqual({ private: false, dm: false });
        expect(chatSideOn(ch('A', { sideMessagesOff: false, sideMessagesRate: 100 }), '__real__', now)).toBe(false);
        spy.mockRestore();
        // 一小時後又能找
        expect(sideActsLeft(now + H)).toBe(SIDE_HOURLY_MAX);
    });
    it('全部停下：還沒想的全部當想過、記下時間；之後新的回覆照常', () => {
        noteSideThinkReply('Camille', '__real__', 1_000);
        noteSideThinkReply('Julian', '__real__', 2_000);
        markSideThought(sideThinkLineKey('Julian', '__real__'), 2_500);
        expect(pendingSideThinks()).toHaveLength(1);
        expect(stopAllSide(3_000)).toBe(1);
        expect(pendingSideThinks()).toHaveLength(0);
        expect(sideStoppedAt()).toBe(3_000);
        expect(sideStoppedSince(2_000)).toBe(true);
        expect(sideStoppedSince(3_001)).toBe(false);
        noteSideThinkReply('Camille', '__real__', 4_000);
        expect(pendingSideThinks()).toHaveLength(1);
    });
    it('私訊只留打出去的字：*動作*、（旁白）、【標題】拿掉，「」拆掉；最多 3 行', () => {
        expect(plainChatLines('*7:29 a.m.，舊金山。*\n（他看著螢幕）\n【語音訊息】\n「嗯，我在」\n剛起床 *揉眼睛*')).toBe('嗯，我在\n剛起床');
        const r = parsePairReply('Julian: 一\n*走過去*\n二\n三\n四\n[[Δ:+2]][[完]]', 'Julian', undefined, { plain: true, maxLines: 3 });
        expect(r.text).toBe('一\n二\n三');
        expect(r.delta).toBe(2);
        expect(r.ended).toBe(true);
        // 沒給選項時照舊
        expect(parsePairReply('一\n*走過去*', 'Julian').text).toBe('一\n*走過去*');
    });
});
