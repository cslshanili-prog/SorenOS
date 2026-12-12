import { describe, expect, it } from 'vitest';
import type { AltFriendRequest, CharacterProfile } from '../types';
import { altOverview, altOwnerCandidates, heldFriendRequestCount, strangerAddsOn, visibleFriendRequests } from './newFriends';
import { buildOwnerAltPrompt } from './altFriend';

const req = (over: Partial<AltFriendRequest> = {}): AltFriendRequest => ({ personaKey: 'p', greeting: '嗨', at: 100, status: 'pending', ...over });
const ch = (over: Partial<CharacterProfile>): CharacterProfile => ({ id: 'x', name: 'x', ...over } as CharacterProfile);

describe('陌生人與小號總開關', () => {
    it('沒設就是開，只有明確 false 才關', () => {
        expect(strangerAddsOn({})).toBe(true);
        expect(strangerAddsOn(undefined)).toBe(true);
        expect(strangerAddsOn({ strangerAddsEnabled: true })).toBe(true);
        expect(strangerAddsOn({ strangerAddsEnabled: false })).toBe(false);
    });

    it('開著列出到了的申請；關著一則都不給、算出擱著幾則', () => {
        const chars = [
            ch({ id: 'a1', altOf: 'o', altFriendRequest: req({ at: 50 }) }),
            ch({ id: 'a2', altOf: 'o', altFriendRequest: req({ at: 500 }) }),
            ch({ id: 'a3', altOf: 'o', altFriendRequest: req({ status: 'rejected' }) }),
            ch({ id: 'o' }),
        ];
        expect(visibleFriendRequests(chars, 100, {}).map(c => c.id)).toEqual(['a1']);
        expect(visibleFriendRequests(chars, 100, { strangerAddsEnabled: false })).toEqual([]);
        expect(heldFriendRequestCount(chars, {})).toBe(0);
        expect(heldFriendRequestCount(chars, { strangerAddsEnabled: false })).toBe(2);
    });
});

describe('小號總覽', () => {
    it('照本人分組、照清單順序，沒有小號的人不列；本人不在的小號不列', () => {
        const chars = [
            ch({ id: 'b', name: '阿澈' }),
            ch({ id: 'b1', altOf: 'b', name: '夜航' }),
            ch({ id: 'a', name: '小安' }),
            ch({ id: 'c', name: '沒小號' }),
            ch({ id: 'b2', altOf: 'b', name: '雨夜' }),
            ch({ id: 'z1', altOf: 'gone', name: '孤兒' }),
        ];
        const groups = altOverview(chars);
        expect(groups.map(g => [g.owner.id, g.alts.map(a => a.id)])).toEqual([['b', ['b1', 'b2']]]);
        expect(altOwnerCandidates(chars).map(c => c.id)).toEqual(['b', 'a', 'c']);
    });
});

describe('角色私聊的「你的小號」跟著總開關', () => {
    const owner = { id: 'o', name: '阿澈', altSelfLimit: 3 };
    const alt = ch({ id: 'a1', altOf: 'o', altCreatedBy: 'char', name: '夜航' });
    const pair = { scene: 'pair' as const, partnerName: '小林' };

    it('沒給＝開：教 ALT_ADD 與帶招呼的 OPEN_ALT', () => {
        const p = buildOwnerAltPrompt(owner, [ch(owner), alt], '小星', pair);
        expect(p).toContain('ALT_ADD');
        expect(p).toContain('加小星好友的招呼]]');
        expect(p).toContain('「小林」也不知道');
        expect(buildOwnerAltPrompt(owner, [ch(owner), alt], '小星', { ...pair, addsOn: true })).toBe(p);
    });

    it('關著：不教 ALT_ADD，OPEN_ALT 不帶招呼', () => {
        const p = buildOwnerAltPrompt(owner, [ch(owner), alt], '小星', { ...pair, addsOn: false });
        expect(p).not.toContain('ALT_ADD');
        expect(p).toContain('[[ACTION:OPEN_ALT|網名|帳號簡介|為什麼開]]');
        expect(p).toContain('不收陌生人的好友申請');
    });
});
