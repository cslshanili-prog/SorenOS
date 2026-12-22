import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { CharacterProfile, DateStory, DateStoryTime } from '../types';
import { makeChatClock } from './dateStoryTime';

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

const { applyMeetingJump, chatCatchUpToMeeting, chatWithoutCatchUps, meetingJumps, undoMeetingJump, undoMeetingJumpsForMessages } = await import('./timeJumpRun');

const TZ = 'Asia/Taipei';
const H = 3_600_000;
const wall = (text: string) => new Date(`${text}:00+08:00`).getTime();
const real0 = wall('2026-12-23T00:00');

const chatStatic: DateStoryTime = { source: 'custom', flow: 'frozen', customStart: '2026-12-05T11:28', anchorAt: real0 - 10 * H };
const meetingOwn: DateStoryTime = { source: 'custom', flow: 'frozen', customStart: '2026-12-05T20:45', anchorAt: real0 - H };

/** 照 updateCharacter 的樣子把 patch 套回角色 */
const harness = (over: Partial<CharacterProfile> = {}) => {
    let char = { id: 'c1', name: '凱恩', customTimezoneEnabled: true, customTimezone: TZ, ...over } as CharacterProfile;
    const updateCharacter = (_id: string, patch: Partial<CharacterProfile>) => { char = { ...char, ...patch }; };
    return { get char() { return char; }, updateCharacter };
};
const putStory = (time: DateStoryTime | undefined, extra: Partial<DateStory> = {}): DateStory => {
    const story = { id: 's1', charId: 'c1', status: 'ongoing', createdAt: real0 - H, updatedAt: real0 - H, ...(time ? { time } : {}), ...extra } as DateStory;
    stories.set(story.id, story);
    return story;
};

beforeEach(() => stories.clear());

// 2026-12-23 Liora：故事從私聊的 12/4 22:02 開始，轉多人後見面自己有了時間，之後跳了十幾次只跳見面，私聊停在 12/5 11:28
describe('見面自己設了時間：往前跳私聊也跟著', () => {
    it('私聊是靜止的自定義時間：跳到同一刻、記 mirrorOf，靜止照舊', async () => {
        const h = harness({ chatTime: chatStatic });
        const story = putStory(meetingOwn);
        const done = (await applyMeetingJump({ char: h.char, story, to: wall('2026-12-05T20:52'), by: 'user', updateCharacter: h.updateCharacter, realNow: real0 }))!;
        expect(done.host).toBe('story');
        expect(stories.get('s1')!.time!.jumps).toHaveLength(1);
        expect(done.chatJump).toMatchObject({ to: wall('2026-12-05T20:52'), from: wall('2026-12-05T11:28'), mirrorOf: done.jump.id, storyId: 's1', frozen: true });
        expect(makeChatClock(h.char, real0 + H)!.now).toBe(wall('2026-12-05T20:52'));
    });

    it('只往前：私聊已經比那一刻晚就不動', async () => {
        const h = harness({ chatTime: { ...chatStatic, customStart: '2026-12-07T09:00' } });
        const story = putStory(meetingOwn);
        const done = (await applyMeetingJump({ char: h.char, story, to: wall('2026-12-05T21:14'), by: 'user', updateCharacter: h.updateCharacter, realNow: real0 }))!;
        expect(done.chatJump).toBeUndefined();
        expect(h.char.chatTime!.jumps).toBeUndefined();
    });

    it('私聊照現實走、演的那場：私聊不動', async () => {
        const real = harness();
        await applyMeetingJump({ char: real.char, story: putStory(meetingOwn), to: wall('2026-12-05T22:00'), by: 'user', updateCharacter: real.updateCharacter, realNow: real0 });
        expect(real.char.chatTime).toBeUndefined();
        const play = harness({ chatTime: chatStatic });
        const done = (await applyMeetingJump({ char: play.char, story: putStory(meetingOwn, { fiction: true }), to: wall('2026-12-05T22:00'), by: 'user', updateCharacter: play.updateCharacter, realNow: real0 }))!;
        expect(done.chatJump).toBeUndefined();
        expect(play.char.chatTime!.jumps).toBeUndefined();
    });

    it('撤回見面那筆：私聊跟著跳的那筆一起拿掉；重擲、刪那段也是', async () => {
        const h = harness({ chatTime: chatStatic });
        const story = putStory(meetingOwn);
        const done = (await applyMeetingJump({ char: h.char, story, to: wall('2026-12-05T22:20'), by: 'user', updateCharacter: h.updateCharacter, realNow: real0 }))!;
        expect(await undoMeetingJump({ char: h.char, storyId: 's1', jumpId: done.jump.id, updateCharacter: h.updateCharacter })).toBe(true);
        expect(h.char.chatTime!.jumps).toBeUndefined();
        expect(stories.get('s1')!.time!.jumps).toBeUndefined();

        const ai = (await applyMeetingJump({ char: h.char, story: stories.get('s1')!, to: wall('2026-12-06T00:04'), by: 'ai', messageId: 42, updateCharacter: h.updateCharacter, realNow: real0 + 60_000 }))!;
        expect(ai.chatJump?.messageId).toBe(42);
        expect(await undoMeetingJumpsForMessages({ char: h.char, storyId: 's1', messageIds: [42], updateCharacter: h.updateCharacter })).toBe(2);
        expect(h.char.chatTime!.jumps).toBeUndefined();
    });

    it('見面的跳轉紀錄：私聊跟著跳的不另列，見面那筆標「私聊一起跳」；接上的那筆不列', async () => {
        const h = harness({ chatTime: chatStatic });
        const story = putStory(meetingOwn);
        await applyMeetingJump({ char: h.char, story, to: wall('2026-12-05T21:00'), by: 'user', updateCharacter: h.updateCharacter, realNow: real0 });
        const list = meetingJumps(h.char, stories.get('s1')!);
        expect(list).toHaveLength(1);
        expect(list[0]).toMatchObject({ host: 'story', chatToo: true });
    });
});

describe('見面結束時私聊接上', () => {
    it('這場比私聊晚：私聊加一筆 catchUp 接到這場現在；收回這場時拿掉', () => {
        const h = harness({ chatTime: chatStatic });
        const story = putStory({ ...meetingOwn, customStart: '2026-12-06T10:18' });
        const next = chatCatchUpToMeeting(h.char, story, real0)!;
        const last = next.jumps!.at(-1)!;
        expect(last).toMatchObject({ catchUp: true, storyId: 's1', to: wall('2026-12-06T10:18'), from: wall('2026-12-05T11:28') });
        expect(makeChatClock({ ...h.char, chatTime: next }, real0 + H)!.now).toBe(wall('2026-12-06T10:18'));
        expect(meetingJumps({ chatTime: next }, story)).toHaveLength(0);
        expect(chatWithoutCatchUps(next, 's1')!.jumps).toBeUndefined();
    });

    it('不用接：跟著私聊走的、私聊照現實、演的、私聊已經比較晚', () => {
        expect(chatCatchUpToMeeting(harness({ chatTime: chatStatic }).char, putStory(undefined), real0)).toBeNull();
        expect(chatCatchUpToMeeting(harness().char, putStory(meetingOwn), real0)).toBeNull();
        expect(chatCatchUpToMeeting(harness({ chatTime: chatStatic }).char, putStory(meetingOwn, { fiction: true }), real0)).toBeNull();
        const ahead = harness({ chatTime: { ...chatStatic, customStart: '2026-12-07T09:00' } });
        expect(chatCatchUpToMeeting(ahead.char, putStory(meetingOwn), real0)).toBeNull();
    });
});
