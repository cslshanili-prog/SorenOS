import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { CharacterProfile, DateStory, DateStoryTime, UserProfile } from '../types';
import { makeChatClock } from './dateStoryTime';
import { lineFor, lineOf, linePatchForChar, lineView } from './chatLine';

// 這場見面的時間存在 DB；測試裡記在 stories 上，patchDateStory 照樣套
const stories = new Map<string, DateStory>();
vi.mock('./dateStory', () => ({
    patchDateStory: vi.fn(async (id: string, fn: (prev: DateStory) => Partial<DateStory>) => {
        const prev = stories.get(id)!;
        const next = { ...prev, ...fn(prev) };
        stories.set(id, next);
        return next;
    }),
}));

const {
    applyMeetingJump, catchUpMeetingFollowers, dropFollowerCatchUps, meetingFollowerLines, meetingJumps, undoMeetingJump, undoMeetingJumpsForMessages,
} = await import('./timeJumpRun');
type MeetingFollowers = import('./timeJumpRun').MeetingFollowers;

const TZ = 'Asia/Taipei';
const H = 3_600_000;
const wall = (text: string) => new Date(`${text}:00+08:00`).getTime();
const real0 = wall('2026-12-23T00:00');
const profileBase = {} as UserProfile;

const chatStatic = (start: string): DateStoryTime => ({ source: 'custom', flow: 'frozen', customStart: start, anchorAt: real0 - 10 * H });
const meetingOwn: DateStoryTime = { source: 'custom', flow: 'frozen', customStart: '2026-12-05T20:45', anchorAt: real0 - H };

const person = (id: string, name: string, keys: string[], over: Partial<CharacterProfile> = {}): CharacterProfile =>
    ({ id, name, customTimezoneEnabled: true, customTimezone: TZ, primaryPersonaKey: keys[0], knownPersonaKeys: keys, ...over }) as CharacterProfile;

/** 角色卡放在一起，updateLine 照 OSContext 的樣子寫回那條線 */
const world = (chars: CharacterProfile[]) => {
    const byId = new Map(chars.map(c => [c.id, c] as const));
    const updateLine: MeetingFollowers['updateLine'] = (view, updates) => {
        const line = lineOf(view);
        const prev = byId.get(view.id)!;
        const patch = typeof updates === 'function' ? updates(lineView(prev, line)) : updates;
        byId.set(view.id, { ...prev, ...linePatchForChar(prev, line, patch) });
    };
    const followersOf = (story: DateStory): MeetingFollowers | undefined => {
        const lines = meetingFollowerLines(story, [...byId.values()], profileBase);
        return lines.length ? { lines, updateLine } : undefined;
    };
    const view = (id: string, key: string) => { const c = byId.get(id)!; return lineView(c, lineFor(c, key)); };
    return { get: (id: string) => byId.get(id)!, view, updateLine, followersOf, host: () => byId.get('c1')! };
};

const putStory = (extra: Partial<DateStory> = {}): DateStory => {
    const story = { id: 's1', charId: 'c1', personaKey: 'pA', status: 'ongoing', createdAt: real0 - H, updatedAt: real0 - H, time: meetingOwn, ...extra } as DateStory;
    stories.set(story.id, story);
    return story;
};
const updateNothing = () => {};

/**
 * 主角 c1 跟你（pA）的線上開了一場，找來：
 * - 莉亞（g1）：認識 pA、主線就是 pA，私聊停在 12/5 上午
 * - 蘇菲（g2）：主線是 pB，跟 pA 是另一條線（那條線的私聊停在 12/4 晚上），主線照現實
 * - 里昂（g3）：只認識 pB，這場的你他不認識
 * - 安娜（g4）：認識 pA，私聊照現實走
 */
const cast = () => world([
    person('c1', '凱恩', ['pA'], { chatTime: chatStatic('2026-12-05T11:28') }),
    person('g1', '莉亞', ['pA'], { chatTime: chatStatic('2026-12-05T09:00') }),
    person('g2', '蘇菲', ['pB', 'pA'], { lines: { pA: { chatTime: chatStatic('2026-12-04T22:00') } } }),
    person('g3', '里昂', ['pB'], { chatTime: chatStatic('2026-12-01T08:00') }),
    person('g4', '安娜', ['pA']),
]);
const CAST = ['c1', 'g1', 'g2', 'g3', 'g4'];

beforeEach(() => stories.clear());

describe('哪幾條線跟著這場走', () => {
    it('被找來的角色認識這場的你的那條線；不認識的、主角這場那條線不算', () => {
        const w = cast();
        const lines = meetingFollowerLines(putStory({ cast: CAST }), [w.get('c1'), w.get('g1'), w.get('g2'), w.get('g3'), w.get('g4')], profileBase);
        expect(lines.map(v => `${v.id}:${lineOf(v).personaKey ?? '主線'}`)).toEqual(['g1:主線', 'g2:pA', 'g4:主線']);
    });

    it('一對一、演的那場沒有', () => {
        const w = cast();
        const all = [w.get('c1'), w.get('g1')];
        expect(meetingFollowerLines(putStory(), all, profileBase)).toEqual([]);
        expect(meetingFollowerLines(putStory({ cast: ['c1', 'g1'], fiction: true }), all, profileBase)).toEqual([]);
    });

    it('設過在場的你：照在場的卡；主角別條線認識在場的卡也算', () => {
        const w = world([
            person('c1', '凱恩', ['pA', 'pB']),
            person('g3', '里昂', ['pB']),
        ]);
        const story = putStory({ cast: ['c1', 'g3'], presence: [{ type: 'persona', key: 'pA' }, { type: 'persona', key: 'pB' }] });
        const lines = meetingFollowerLines(story, [w.get('c1'), w.get('g3')], { personas: [{ id: 'pB', name: 'B' }] } as unknown as UserProfile);
        expect(lines.map(v => `${v.id}:${lineOf(v).personaKey ?? '主線'}`)).toEqual(['c1:pB', 'g3:主線']);
    });
});

describe('見面往前跳：其他人的私聊也跟著', () => {
    it('這場自己設了時間：跟到同一刻、記 mirrorOf；照現實的、已經比較晚的不動', async () => {
        const w = cast();
        const story = putStory({ cast: CAST });
        const to = wall('2026-12-06T08:00');
        const done = (await applyMeetingJump({ char: w.host(), story, to, by: 'user', updateCharacter: updateNothing, followers: w.followersOf(story), realNow: real0 }))!;
        expect(done.followed).toEqual(['莉亞', '蘇菲']);
        expect(makeChatClock(w.get('g1'), real0 + H)!.now).toBe(to);
        expect(w.get('g1').chatTime!.jumps!.at(-1)).toMatchObject({ mirrorOf: done.jump.id, storyId: 's1', from: wall('2026-12-05T09:00'), frozen: true });
        // 蘇菲跟 pA 那條線跳了，主線不動
        expect(makeChatClock(w.view('g2', 'pA'), real0 + H)!.now).toBe(to);
        expect(w.get('g2').chatTime).toBeUndefined();
        expect(w.get('g3').chatTime!.jumps).toBeUndefined();
        expect(w.get('g4').chatTime).toBeUndefined();
        // 紀錄上標誰也跟著跳
        const list = meetingJumps(w.host(), stories.get('s1')!, meetingFollowerLines(story, [w.get('g1'), w.get('g2'), w.get('c1')], profileBase));
        expect(list[0]).toMatchObject({ host: 'story', alsoNames: ['莉亞', '蘇菲'] });
    });

    it('見面跟著主角的私聊：跳主角私聊，其他人跟著；撤回一起撤', async () => {
        const w = cast();
        const story = putStory({ cast: CAST, time: undefined });
        let host = w.host();
        const updateHost = (_id: string, patch: Partial<CharacterProfile>) => { host = { ...host, ...patch }; };
        const done = (await applyMeetingJump({ char: host, story, to: wall('2026-12-05T18:00'), by: 'user', updateCharacter: updateHost, followers: w.followersOf(story), realNow: real0 }))!;
        expect(done.host).toBe('chat');
        expect(done.followed).toEqual(['莉亞', '蘇菲']);
        expect(await undoMeetingJump({ char: host, storyId: 's1', jumpId: done.jump.id, updateCharacter: updateHost, followers: w.followersOf(story) })).toBe(true);
        expect(host.chatTime!.jumps).toBeUndefined();
        expect(w.get('g1').chatTime!.jumps).toBeUndefined();
        expect(w.view('g2', 'pA').chatTime!.jumps).toBeUndefined();
    });

    it('AI 那段帶來的：重擲、刪那段照訊息撤回', async () => {
        const w = cast();
        const story = putStory({ cast: CAST });
        await applyMeetingJump({ char: w.host(), story, to: wall('2026-12-06T09:00'), by: 'ai', messageId: 77, updateCharacter: updateNothing, followers: w.followersOf(story), realNow: real0 });
        expect(w.get('g1').chatTime!.jumps!.at(-1)!.messageId).toBe(77);
        await undoMeetingJumpsForMessages({ char: w.host(), storyId: 's1', messageIds: [77], updateCharacter: updateNothing, followers: w.followersOf(story) });
        expect(w.get('g1').chatTime!.jumps).toBeUndefined();
        expect(w.view('g2', 'pA').chatTime!.jumps).toBeUndefined();
    });

    it('演的那場：誰都不動', async () => {
        const w = cast();
        const story = putStory({ cast: CAST, fiction: true });
        const followers = { lines: [w.get('g1')], updateLine: w.updateLine };
        const done = (await applyMeetingJump({ char: w.host(), story, to: wall('2026-12-06T09:00'), by: 'user', updateCharacter: updateNothing, followers, realNow: real0 }))!;
        expect(done.followed).toBeUndefined();
        expect(w.get('g1').chatTime!.jumps).toBeUndefined();
    });
});

describe('見面結束時其他人的私聊接上', () => {
    it('這場比那條線晚：接到這場現在（catchUp）；收回這場時拿掉', () => {
        const w = cast();
        const story = putStory({ cast: CAST, time: { ...meetingOwn, customStart: '2026-12-06T10:18' } });
        const done = catchUpMeetingFollowers(w.host(), story, w.followersOf(story), real0);
        expect(done.map(v => v.name)).toEqual(['莉亞', '蘇菲']);
        expect(w.get('g1').chatTime!.jumps!.at(-1)).toMatchObject({ catchUp: true, storyId: 's1', to: wall('2026-12-06T10:18') });
        expect(makeChatClock(w.view('g2', 'pA'), real0 + H)!.now).toBe(wall('2026-12-06T10:18'));
        expect(dropFollowerCatchUps(w.followersOf(story), 's1')).toBe(2);
        expect(w.get('g1').chatTime!.jumps).toBeUndefined();
    });

    it('跟著主角私聊的那場也接（主角私聊是故事時間）；這場照現實、演的不接', () => {
        const w = cast();
        const follow = putStory({ cast: CAST, time: undefined });
        expect(catchUpMeetingFollowers(w.host(), follow, w.followersOf(follow), real0).map(v => v.name)).toEqual(['莉亞', '蘇菲']);
        expect(makeChatClock(w.get('g1'), real0)!.now).toBe(wall('2026-12-05T11:28'));

        const w2 = cast();
        const realHost = { ...w2.host(), chatTime: undefined };
        const realStory = putStory({ cast: CAST, time: undefined });
        expect(catchUpMeetingFollowers(realHost, realStory, w2.followersOf(realStory), real0)).toEqual([]);
        const play = putStory({ cast: CAST, fiction: true });
        expect(catchUpMeetingFollowers(w2.host(), play, { lines: [w2.get('g1')], updateLine: w2.updateLine }, real0)).toEqual([]);
    });
});
