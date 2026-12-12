import { describe, expect, it } from 'vitest';
import type { CharacterProfile, IncomingFriendRequest, MomentPost, UserProfile } from '../types';
import {
    buildFreshStrangerPrompt, buildSeekPrompt, canSeekPersona, clueScore, decideIncomingRequest, dueIncomingEntries, hasPendingIncoming,
    incomingStatusText, nextStrangerAt, parseFreshStranger, parseSeekDecision, personaTraces, pickAutoSource, pickSeenCandidate,
    planIncomingRequest, strangerAddsSettings, strangerAutoStep, strangerClues, unblockIncomingRequest,
} from './strangerFriend';
import { friendInbox, heldFriendRequestCount } from './newFriends';
import { knowsPersona, meetPersona, withLineFields } from './chatLine';
import { knowPersonaDirectly } from './friendRequest';
import { buildFriendGraph, canViewMoment } from './momentsPool';

const NOW = 1_800_000_000_000;
const DAY = 86400_000;

const char = (id: string, extra: Partial<CharacterProfile> = {}): CharacterProfile => ({
    id, name: id.toUpperCase(), avatar: '', description: '', systemPrompt: '', memories: [],
    primaryPersonaKey: 'pA', knownPersonaKeys: ['pA'], ...extra,
} as CharacterProfile);

const req = (extra: Partial<IncomingFriendRequest> = {}): IncomingFriendRequest => ({
    personaKey: 'pB', greeting: '嗨', reason: '看到你', source: 'seen', at: NOW - 1, status: 'pending', ...extra,
});

const post = (extra: Partial<MomentPost>): MomentPost => ({
    id: Math.random().toString(36), author: { kind: 'user', id: 'user', name: '你', personaKey: 'pB' }, content: '今天的晚霞很好看',
    images: [], visibility: { mode: 'friends' }, likes: [], comments: [], createdAt: NOW - DAY, source: 'manual', ...extra,
} as MomentPost);

describe('頻率設定', () => {
    it('沒設＝偶爾、兩種來源都開', () => {
        expect(strangerAddsSettings(undefined)).toEqual({ frequency: 'rare', seen: true, fresh: true });
        expect(strangerAddsSettings({ strangerAdds: { frequency: 'often', fresh: false, nextAt: 5 } })).toEqual({ frequency: 'often', seen: true, fresh: false, nextAt: 5 });
        expect(strangerAddsSettings({ strangerAdds: { frequency: 'weird' as any } }).frequency).toBe('rare');
    });
    it('下一次照檔位的天數', () => {
        expect(nextStrangerAt('off', NOW)).toBeUndefined();
        expect(nextStrangerAt('rare', NOW, 0)).toBe(NOW + 10 * DAY);
        expect(nextStrangerAt('often', NOW, 1)).toBe(NOW + 3 * DAY);
    });
    it('自動那一步：關著不跑、第一次先排、到了才來', () => {
        expect(strangerAutoStep({ strangerAddsEnabled: false }, NOW)).toBe('idle');
        expect(strangerAutoStep({ strangerAdds: { frequency: 'off' } }, NOW)).toBe('idle');
        expect(strangerAutoStep({ strangerAdds: { seen: false, fresh: false } }, NOW)).toBe('idle');
        expect(strangerAutoStep({}, NOW)).toBe('schedule');
        expect(strangerAutoStep({ strangerAdds: { nextAt: NOW + 1 } }, NOW)).toBe('wait');
        expect(strangerAutoStep({ strangerAdds: { nextAt: NOW } }, NOW)).toBe('due');
    });
});

describe('誰可以來', () => {
    it('不是小號、在戲裡、還不認識；拒絕過的可以再來，等回覆、封鎖、加過的不行', () => {
        expect(canSeekPersona(char('a'), 'pB')).toBe(true);
        expect(canSeekPersona(char('a'), 'pA')).toBe(false);
        expect(canSeekPersona(char('a', { altOf: 'x' }), 'pB')).toBe(false);
        expect(canSeekPersona(char('a', { benchedAt: 1 }), 'pB')).toBe(false);
        for (const status of ['pending', 'blocked', 'accepted'] as const) {
            expect(canSeekPersona(char('a', { incomingFriendRequests: { pB: req({ status }) } }), 'pB')).toBe(false);
        }
        expect(canSeekPersona(char('a', { incomingFriendRequests: { pB: req({ status: 'rejected' }) } }), 'pB')).toBe(true);
        // 誰都不認識的路人：哪張卡都還不認識
        expect(canSeekPersona(char('n', { knowsNobody: true, primaryPersonaKey: undefined, knownPersonaKeys: undefined }), 'pA')).toBe(true);
    });
    it('這張卡還有申請沒回就不叫新的', () => {
        expect(hasPendingIncoming([char('a', { incomingFriendRequests: { pB: req() } })], 'pB')).toBe(true);
        expect(hasPendingIncoming([char('a', { incomingFriendRequests: { pB: req() } })], 'pC')).toBe(false);
    });
});

describe('由頭', () => {
    const me = char('me', { phoneState: { records: [], contacts: [{ id: 'k', name: 'F', identity: '', kind: 'real', linkedCharId: 'f', affinity: 0, status: 'friend', createdAt: 0 }] } as any });
    const friend = char('f', { knownPersonaKeys: ['pA', 'pB'] });
    const chars = [me, friend];
    it('群、貼文互動、朋友貼文底下的留言、共同朋友都算；分量照輕重', () => {
        const clues = strangerClues({
            char: me, personaKey: 'pB', chars, now: NOW,
            groups: [{ id: 'g', name: '讀書會', members: ['me', 'f'], present: ['pB'] }, { id: 'h', name: '別的', members: ['me'], present: ['pA'] }],
            posts: [
                post({ comments: [{ id: 'c', actor: { kind: 'character', id: 'me', name: 'ME' }, content: '同感', at: NOW }] }),
                post({ author: { kind: 'character', id: 'f', name: 'F' }, comments: [{ id: 'c2', actor: { kind: 'user', id: 'user', name: '你', personaKey: 'pB' }, content: '好可愛', at: NOW }] }),
                post({ visibility: { mode: 'public' }, content: '公開的' }),
                post({ createdAt: NOW - 90 * DAY, visibility: { mode: 'public' }, content: '太舊' }),
            ],
        });
        expect(clues.map(c => c.kind)).toEqual(['group', 'post', 'comment', 'post', 'mutual']);
        expect(clues[0].text).toContain('讀書會');
        expect(clues[1].text).toContain('同感');
        expect(clues[2].text).toContain('「F」的貼文底下');
        expect(clues.some(c => c.text.includes('太舊'))).toBe(false);
        expect(clueScore(clues)).toBe(3 + 4 + 2 + 2 + 1);
    });
    it('別張卡的貼文、不熟的人的貼文不算', () => {
        const clues = strangerClues({
            char: me, personaKey: 'pB', chars: [me, friend, char('s')], groups: [], now: NOW,
            posts: [
                post({ author: { kind: 'user', id: 'user', name: '你', personaKey: 'pA' }, visibility: { mode: 'public' } }),
                post({ author: { kind: 'character', id: 's', name: 'S' }, comments: [{ id: 'c', actor: { kind: 'user', id: 'user', name: '你', personaKey: 'pB' }, content: 'hi', at: NOW }] }),
            ],
        });
        expect(clues.map(c => c.kind)).toEqual(['mutual']);
    });
    it('在它自己的貼文底下留言最重', () => {
        const clues = strangerClues({
            char: me, personaKey: 'pB', chars, groups: [], now: NOW,
            posts: [post({ author: { kind: 'character', id: 'me', name: 'ME' }, comments: [{ id: 'c', actor: { kind: 'user', id: 'user', name: '你', personaKey: 'pB' }, content: '哈', at: NOW }] })],
        });
        expect(clues[0]).toMatchObject({ kind: 'onMyPost', weight: 4 });
    });
    it('自動挑人照分量加權，被拒過的減半，沒由頭不挑', () => {
        const a = { char: 'a', clues: [{ kind: 'group' as const, text: '', weight: 3 }], retry: false };
        const b = { char: 'b', clues: [{ kind: 'group' as const, text: '', weight: 3 }], retry: true };
        const z = { char: 'z', clues: [], retry: false };
        expect(pickSeenCandidate([z], 0.5)).toBeNull();
        expect(pickSeenCandidate([a, b, z], 0.1)?.char).toBe('a');
        expect(pickSeenCandidate([a, b, z], 0.9)?.char).toBe('b');
    });
    it('自動走哪個來源', () => {
        expect(pickAutoSource({ seen: true, fresh: true, bestSeenScore: 3, rand: 0.1 })).toBe('seen');
        expect(pickAutoSource({ seen: true, fresh: true, bestSeenScore: 3, rand: 0.9 })).toBe('new');
        expect(pickAutoSource({ seen: true, fresh: true, bestSeenScore: 1, rand: 0.1 })).toBe('new');
        expect(pickAutoSource({ seen: true, fresh: false, bestSeenScore: 1 })).toBe('seen');
        expect(pickAutoSource({ seen: true, fresh: false, bestSeenScore: 0 })).toBeNull();
        expect(pickAutoSource({ seen: false, fresh: false, bestSeenScore: 9 })).toBeNull();
    });
    it('痕跡：貼文、留言、群、認識的人', () => {
        const traces = personaTraces({
            personaKey: 'pB', chars, now: NOW, groups: [{ id: 'g', name: '讀書會', members: [], present: ['pB'] }],
            posts: [post({}), post({ author: { kind: 'character', id: 'f', name: 'F' }, comments: [{ id: 'c', actor: { kind: 'user', id: 'user', name: '你', personaKey: 'pB' }, content: '好', at: NOW }] })],
        });
        expect(traces).toHaveLength(4);
        expect(traces[3]).toContain('「F」');
    });
});

describe('提示詞與解析', () => {
    const face = { name: '小霧', aliases: ['霧霧'], gender: '女', bio: '喜歡拍晚霞' };
    it('世界裡的人：對方對外的樣子、由頭、被拒過的、你叫的一定要來', () => {
        const p = buildSeekPrompt({ charName: 'ME', face, clues: [{ kind: 'group', text: '你們都在群「讀書會」裡', weight: 3 }], prev: { rejectCount: 2, lastRejectedGreeting: '上次的' }, manual: true, direction: '想找麻煩' });
        expect(p).toContain('小霧（也叫：霧霧）');
        expect(p).toContain('讀書會');
        expect(p).toContain('加過 TA 2 次');
        expect(p).toContain('come 一定是 true');
        expect(p).toContain('補充：想找麻煩');
        const auto = buildSeekPrompt({ charName: 'ME', face, clues: [], manual: false });
        expect(auto).toContain('沒有明確的交集');
        expect(auto).toContain('不是每次都要加');
    });
    it('解析：要有招呼才算來；你叫的寫了招呼就算', () => {
        expect(parseSeekDecision('{"come":true,"reason":"好奇","greeting":"「在讀書會看到你」"}')).toEqual({ come: true, reason: '好奇', greeting: '在讀書會看到你' });
        expect(parseSeekDecision('{"come":true,"greeting":""}')?.come).toBe(false);
        expect(parseSeekDecision('{"come":false,"greeting":"嗨"}')?.come).toBe(false);
        expect(parseSeekDecision('{"come":false,"greeting":"嗨"}', true)?.come).toBe(true);
        expect(parseSeekDecision('沒有 JSON')).toBeNull();
    });
    it('新的路人：世界、痕跡、不寫跟你的關係；解析出卡和招呼', () => {
        const p = buildFreshStrangerPrompt({
            lead: { name: 'LEAD', description: '刑警', systemPrompt: '人設', worldview: '架空城市', mountedWorldbooks: [] } as any,
            worldChars: [{ name: 'F', description: '花店老闆' } as any], face, traces: ['TA 在群 「讀書會」 裡'],
        });
        expect(p).toContain('LEAD');
        expect(p).toContain('花店老闆');
        expect(p).toContain('讀書會');
        expect(p).toContain('不要寫跟 TA 的關係');
        expect(p).toContain('「小霧」');
        const r = parseFreshStranger('```json\n{"name":"阿澈","bio":"樓下的學生","persona":"【個性與說話方式】\\n安靜","appearance":"短髮","relations":[{"target":"F","relation":"常去的花店老闆"}],"reason":"在F的貼文底下看到她","greeting":"你好，我在F那邊看到你"}\n```');
        expect(r?.draft.name).toBe('阿澈');
        expect(r?.draft.relations[0].target).toBe('F');
        expect(r?.greeting).toBe('你好，我在F那邊看到你');
        expect(parseFreshStranger('{"name":"阿澈"}')).toBeNull();
    });
});

describe('申請', () => {
    it('自動 10～40 分鐘後到、再來 5～20 分鐘、你叫的馬上到；加過、封鎖不排', () => {
        const base = { personaKey: 'pB', greeting: '嗨', reason: 'r', source: 'seen' as const, now: NOW };
        expect(planIncomingRequest(undefined, { ...base, trigger: 'auto', rand: 0 })!.at).toBe(NOW + 10 * 60_000);
        expect(planIncomingRequest(req({ status: 'rejected', rejectCount: 1 }), { ...base, trigger: 'auto', rand: 1 })).toMatchObject({ at: NOW + 20 * 60_000, rejectCount: 1, status: 'pending' });
        expect(planIncomingRequest(undefined, { ...base, trigger: 'manual' })!.at).toBe(NOW);
        expect(planIncomingRequest(req({ status: 'accepted' }), { ...base, trigger: 'auto' })).toBeNull();
        expect(planIncomingRequest(req({ status: 'blocked' }), { ...base, trigger: 'auto' })).toBeNull();
        expect(planIncomingRequest(req({ at: 5 }), { ...base, greeting: '新的', trigger: 'auto' })).toMatchObject({ at: 5, greeting: '新的' });
    });
    it('回覆與解除封鎖', () => {
        expect(decideIncomingRequest(req(), 'reject', NOW)).toMatchObject({ status: 'rejected', rejectCount: 1, lastRejectedGreeting: '嗨' });
        expect(decideIncomingRequest(req(), 'block', NOW).status).toBe('blocked');
        expect(unblockIncomingRequest(req({ status: 'blocked' })).status).toBe('rejected');
        expect(incomingStatusText(req({ at: NOW + 5 * 60_000 }), NOW)).toBe('約 5 分鐘後來加你');
    });
    it('新的朋友一起列小號和陌生人；總開關關著不列、算擱著的', () => {
        const chars = [
            char('alt', { altOf: 'x', altFriendRequest: { personaKey: 'pA', greeting: 'a', at: NOW - 10, status: 'pending' } }),
            char('s', { incomingFriendRequests: { pB: req({ at: NOW - 5 }), pC: req({ personaKey: 'pC', at: NOW + 100 }) } }),
        ];
        const inbox = friendInbox(chars, NOW, {});
        expect(inbox.map(i => [i.kind, i.char.id, i.personaKey])).toEqual([['incoming', 's', 'pB'], ['alt', 'alt', 'pA']]);
        expect(dueIncomingEntries(chars, NOW)).toHaveLength(1);
        expect(friendInbox(chars, NOW, { strangerAddsEnabled: false })).toEqual([]);
        expect(heldFriendRequestCount(chars, { strangerAddsEnabled: false })).toBe(3);
        expect(heldFriendRequestCount(chars, {})).toBe(0);
    });
});

describe('誰都不認識的路人', () => {
    const nobody = char('n', { knowsNobody: true, primaryPersonaKey: undefined, knownPersonaKeys: undefined });
    it('讀取時不補主線', () => {
        expect(withLineFields({ name: 'me' } as UserProfile, nobody)).toBe(nobody);
        expect(knowsPersona(nobody, 'pA')).toBe(false);
    });
    it('認識第一張卡就當主線；別的角色照舊加一條線', () => {
        expect(meetPersona(nobody, 'pB')).toEqual({ primaryPersonaKey: 'pB', knownPersonaKeys: ['pB'], knowsNobody: undefined });
        expect(meetPersona(char('a'), 'pB')).toEqual({ primaryPersonaKey: 'pA', knownPersonaKeys: ['pA', 'pB'] });
        expect(meetPersona(char('a'), 'pA')).toBeNull();
    });
    it('你自己去加它：當主線、它排著的申請算通過', () => {
        const patch = knowPersonaDirectly({ ...nobody, incomingFriendRequests: { pB: req() } }, 'pB', NOW);
        expect(patch).toMatchObject({ primaryPersonaKey: 'pB', knownPersonaKeys: ['pB'] });
        expect(patch.incomingFriendRequests?.pB).toMatchObject({ status: 'accepted', decidedAt: NOW });
    });
    it('朋友圈：通過之前不是你的朋友', () => {
        const graph = buildFriendGraph([nobody, char('a')]);
        expect(graph.areFriends('user', 'n')).toBe(false);
        expect(graph.areFriends('user', 'a')).toBe(true);
        expect(canViewMoment('n', post({ author: { kind: 'user', id: 'user', name: '你' } }), graph)).toBe(false);
        expect(canViewMoment('n', post({ author: { kind: 'user', id: 'user', name: '你' }, visibility: { mode: 'public' } }), graph)).toBe(true);
    });
});
