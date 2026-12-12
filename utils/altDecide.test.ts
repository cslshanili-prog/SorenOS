import { describe, expect, it } from 'vitest';
import type { CharacterProfile } from '../types';
import {
    altCanAdd, altDecideScope, altThoughtActionText, altThoughtOf, buildAltDecidePrompt, hasAltDecision,
    parseAltDecision, pickSummaryForAltDecide, recentAltThoughts,
} from './altDecide';

const owner = { id: 'o', name: '阿澈' } as CharacterProfile;
const alt = (patch: Partial<CharacterProfile> = {}) => ({ id: 'a1', name: '夜航', altOf: 'o', altCreatedBy: 'char', ...patch }) as CharacterProfile;
const req = (status: 'pending' | 'accepted' | 'rejected' | 'blocked', extra = {}) => ({ personaKey: 'p', greeting: '嗨', at: 0, status, ...extra });

describe('誰能（再）來加你', () => {
    it('沒加過、被拒過的可以；等回覆、封鎖、好友、被認出來的不行', () => {
        expect(altCanAdd(alt())).toBe(true);
        expect(altCanAdd(alt({ altFriendRequest: req('rejected') }))).toBe(true);
        expect(altCanAdd(alt({ altFriendRequest: req('pending') }))).toBe(false);
        expect(altCanAdd(alt({ altFriendRequest: req('blocked') }))).toBe(false);
        expect(altCanAdd(alt({ altFriendRequest: req('accepted') }))).toBe(false);
        expect(altCanAdd(alt({ altUserFriend: true }))).toBe(false);
        expect(altCanAdd(alt({ altRevealed: { at: 1, how: 'told' } }))).toBe(false);
    });

    it('範圍：名額照 altSelfLimit、總開關關著沒有能加的', () => {
        const chars = [owner, alt(), alt({ id: 'a2', name: '雨夜', altFriendRequest: req('pending') })];
        const on = altDecideScope(owner, chars, true);
        expect(on.room).toBe(1);
        expect(on.addable.map(a => a.name)).toEqual(['夜航']);
        expect(on.alts).toHaveLength(2);
        expect(altDecideScope(owner, chars, false).addable).toEqual([]);
        // 沒名額又沒能加的：不叫 AI
        expect(hasAltDecision(altDecideScope({ ...owner, altSelfLimit: 0 }, chars, false))).toBe(false);
        expect(hasAltDecision(altDecideScope({ ...owner, altSelfLimit: 0 }, chars, true))).toBe(true);
    });
});

describe('挑哪一筆總結來想', () => {
    const m = (id: string, date: string, summary = '今天去了海邊') => ({ id, date, summary });
    it('最新那天；離今天超過 3 天、空的、想過的不挑', () => {
        expect(pickSummaryForAltDecide([m('a', '2026-12-10'), m('b', '2026-12-11')], '2026-12-12')?.id).toBe('b');
        expect(pickSummaryForAltDecide([m('a', '2026-12-01')], '2026-12-12')).toBeNull();
        expect(pickSummaryForAltDecide([m('a', '2026-12-11', '  ')], '2026-12-12')).toBeNull();
        expect(pickSummaryForAltDecide([m('b', '2026-12-11')], '2026-12-12', { memoryId: 'b' })).toBeNull();
        expect(pickSummaryForAltDecide([m('a', '2026-12-09')], '2026-12-12')?.id).toBe('a');
    });
});

describe('提示詞', () => {
    it('帶總結、朋友圈、小號狀態、名額、上次想的', () => {
        const chars = [owner, alt({ altPurpose: '偷看她', altFriendRequest: req('rejected', { rejectCount: 1, lastRejectedGreeting: '你好' }) })];
        const p = buildAltDecidePrompt({
            owner, userName: '小星', scope: altDecideScope(owner, chars, true), addsOn: true,
            summary: { date: '2026-12-12', summary: '她說最近很累' }, moments: '小星發了一張貓的照片',
            last: { date: '2026-12-10', thought: '再等等', added: ['夜航'] },
        });
        expect(p).toContain('今天（2026-12-12）的總結：\n她說最近很累');
        expect(p).toContain('小星發了一張貓的照片');
        expect(p).toContain('「夜航」；你開它是因為：偷看她；加小星好友被拒絕了，小星拒絕過 1 次（上次你說「你好」）');
        expect(p).toContain('你還能自己開 2 個新的小號');
        expect(p).toContain('2 天前（2026-12-10）：用「夜航」加小星');
        expect(p).toContain('能加的只有：「夜航」');
        expect(p).toContain('"open":{"name"');
    });

    it('總開關關著：不問加你、招呼留空；沒名額 open 是 null', () => {
        const p = buildAltDecidePrompt({
            owner: { name: '阿澈' }, userName: '小星', scope: altDecideScope({ ...owner, altSelfLimit: 0 }, [owner, alt()], false), addsOn: false,
            summary: { date: '2026-12-12', summary: 'x' }, moments: '',
        });
        expect(p).toContain('小星現在不收陌生人的好友申請');
        expect(p).toContain('你不能再開新的小號了');
        expect(p).toContain('"open":null');
        expect(p).toContain('"add":[]');
        expect(p).toContain('（最近沒有什麼）');
    });
});

describe('解析', () => {
    const chars = [owner, alt(), alt({ id: 'a2', name: '雨夜', altFriendRequest: req('blocked') })];
    const scope = altDecideScope(owner, chars, true);

    it('開一個、加一個；能加的才收、重複的只收一次', () => {
        const raw = '```json\n{"thought":"想換個身份看看她","open":{"name":"晚風","brief":"只發夜景","purpose":"想看她","appearance":"城市夜景","greeting":"你好呀"},"add":[{"alt":"夜航","greeting":"又是我"},{"alt":"夜航","greeting":"重複"},{"alt":"雨夜","greeting":"封鎖了"}]}\n```';
        const d = parseAltDecision(raw, { owner, scope, addsOn: true })!;
        expect(d.thought).toBe('想換個身份看看她');
        expect(d.open).toEqual({ name: '晚風', brief: '只發夜景', purpose: '想看她', appearance: '城市夜景', greeting: '你好呀' });
        expect(d.add).toEqual([{ name: '夜航', greeting: '又是我' }]);
    });

    it('撞名、沒名額的 open 丟掉；總開關關著不收 add、招呼清空', () => {
        expect(parseAltDecision('{"thought":"","open":{"name":"夜航"},"add":[]}', { owner, scope, addsOn: true })!.open).toBeNull();
        expect(parseAltDecision('{"thought":"","open":{"name":"阿澈"}}', { owner, scope, addsOn: true })!.open).toBeNull();
        const none = altDecideScope({ ...owner, altSelfLimit: 1 }, chars, true);
        expect(parseAltDecision('{"open":{"name":"晚風"}}', { owner, scope: none, addsOn: true })!.open).toBeNull();
        const off = parseAltDecision('{"open":{"name":"晚風","greeting":"嗨"},"add":[{"alt":"夜航","greeting":"嗨"}]}', { owner, scope: altDecideScope(owner, chars, false), addsOn: false })!;
        expect(off.open?.greeting).toBe('');
        expect(off.add).toEqual([]);
    });

    it('什麼都不做、看不懂', () => {
        expect(parseAltDecision('<think>想想</think>{"thought":"今天不用","open":null,"add":[]}', { owner, scope, addsOn: true })).toEqual({ thought: '今天不用', open: null, add: [] });
        expect(parseAltDecision('沒有 JSON', { owner, scope, addsOn: true })).toBeNull();
    });
});

describe('記下來與上帝視角', () => {
    it('altThought 與那一行字', () => {
        const t = altThoughtOf({ thought: '想想', open: { name: '晚風', brief: '', purpose: '', appearance: '', greeting: '' }, add: [{ name: '夜航', greeting: '' }] }, { memory: { id: 'm1', date: '2026-12-12 晚上' }, personaKey: 'p', now: 5 });
        expect(t).toEqual({ at: 5, memoryId: 'm1', date: '2026-12-12', personaKey: 'p', thought: '想想', opened: '晚風', added: ['夜航'] });
        expect(altThoughtActionText(t)).toBe('開了「晚風」，用「夜航」來加你');
        expect(altThoughtActionText({})).toBe('想了想，沒做什麼');
    });

    it('7 天內、不是小號的，新的在前', () => {
        const day = 86_400_000;
        const now = 100 * day;
        const th = (at: number) => ({ at, memoryId: 'm', date: '2026-12-12', thought: '' });
        const list = recentAltThoughts([
            { id: 'x', altThought: th(now - 8 * day) }, { id: 'y', altThought: th(now - day) }, { id: 'z', altThought: th(now - 2 * day) },
            { id: 'w', altOf: 'o', altThought: th(now) }, { id: 'v' },
        ] as any, now);
        expect(list.map((c: any) => c.id)).toEqual(['y', 'z']);
    });
});
