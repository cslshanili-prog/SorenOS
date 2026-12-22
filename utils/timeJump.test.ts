import { describe, expect, it, vi } from 'vitest';
import type { CharacterProfile, DateStory, DateStoryTime, StoryTimeJump } from '../types';
import { clockFromTime, isDefaultStoryTime, makeChatClock, nextStoryTimeAfter } from './dateStoryTime';
import { aiJumpTarget, extractTimeJumpTags, jumpTarget, parseJumpSpec, stripTimeJumpTags, withJump, withoutJump } from './timeJump';
import { meetingJumpHost } from './timeJumpRun';

vi.mock('./dateStory', () => ({ patchDateStory: vi.fn() }));

const TZ = 'Asia/Taipei';
const H = 3600_000;
const wall = (text: string) => new Date(`${text}:00+08:00`).getTime();
const jump = (p: Partial<StoryTimeJump> & Pick<StoryTimeJump, 'at' | 'to'>): StoryTimeJump =>
    ({ id: `j${p.at}`, from: 0, frozen: false, by: 'user', ...p });

describe('時鐘分段', () => {
    const real0 = wall('2026-12-15T12:00');
    const frozenAt = { source: 'custom', flow: 'frozen', customStart: '2026-12-04T18:23', anchorAt: real0 } as DateStoryTime;

    it('靜止的時鐘跳了之後停在新的時刻，跳之前的記錄照原本的', () => {
        const t = withJump(frozenAt, jump({ at: real0 + H, to: wall('2026-12-05T08:00'), frozen: true }));
        const clock = clockFromTime(t, TZ, real0 + 2 * H)!;
        expect(clock.now).toBe(wall('2026-12-05T08:00'));
        expect(clock.map(real0 + 30 * 60_000)).toBe(wall('2026-12-04T18:23'));
        expect(clock.frozen).toBe(true);
    });

    it('流動的時鐘從跳到的時刻跟著現實往下走', () => {
        const flowing = { ...frozenAt, flow: 'flowing' } as DateStoryTime;
        const t = withJump(flowing, jump({ at: real0 + H, to: wall('2026-12-05T08:00') }));
        const clock = clockFromTime(t, TZ, real0 + 2 * H)!;
        expect(clock.now).toBe(wall('2026-12-05T09:00'));
        expect(clock.map(real0 + H - 60_000)).toBe(wall('2026-12-04T19:22'));
    });

    it('照現實走的也能跳，跳了就算故事裡的時間', () => {
        const t = withJump(undefined, jump({ at: real0, to: real0 + 3 * H }));
        expect(isDefaultStoryTime(t)).toBe(false);
        const clock = clockFromTime(t, TZ, real0 + H)!;
        expect(clock.now).toBe(real0 + 4 * H);
        expect(clock.custom).toBe(true);
        expect(clock.map(real0 - H)).toBe(real0 - H);
    });

    it('跳過之後又在設定頁改了時間：改之後照新的設定，改之前那段照跳的', () => {
        const t: DateStoryTime = {
            ...withJump(frozenAt, jump({ at: real0 + H, to: wall('2026-12-05T08:00'), frozen: true })),
            customStart: '2026-12-10T10:00', anchorAt: real0 + 2 * H,
        };
        const clock = clockFromTime(t, TZ, real0 + 3 * H)!;
        expect(clock.now).toBe(wall('2026-12-10T10:00'));
        expect(clock.map(real0 + 90 * 60_000)).toBe(wall('2026-12-05T08:00'));
    });

    it('拿掉跳轉就回到原本的樣子；拿光了 jumps 也不留', () => {
        const j = jump({ at: real0 + H, to: wall('2026-12-05T08:00'), frozen: true });
        const back = withoutJump(withJump(frozenAt, j), j.id)!;
        expect(back.jumps).toBeUndefined();
        expect(clockFromTime(back, TZ, real0 + 2 * H)!.now).toBe(wall('2026-12-04T18:23'));
    });

    it('私聊時鐘也吃跳轉', () => {
        const char = { chatTime: withJump(frozenAt, jump({ at: real0 + H, to: wall('2026-12-05T08:00'), frozen: true })) } as CharacterProfile;
        expect(makeChatClock(char, real0 + 2 * H)!.now).toBe(wall('2026-12-05T08:00'));
    });

    it('下一場見面不帶上一場的跳轉，從跳到的地方接著', () => {
        const tzChar = { customTimezoneEnabled: true, customTimezone: TZ } as unknown as CharacterProfile;
        const finished = { time: withJump(frozenAt, jump({ at: real0 + H, to: wall('2026-12-06T10:18'), frozen: true })) } as DateStory;
        const next = nextStoryTimeAfter(tzChar, finished, real0 + 3 * H)!;
        expect(next).toEqual({ source: 'custom', flow: 'frozen', customStart: '2026-12-06T10:18' });
        // 真實＋流動跳過：也從跳到的時刻（加上之後走的）接著
        const realJumped = nextStoryTimeAfter(tzChar, { time: withJump(undefined, jump({ at: real0, to: wall('2026-12-20T09:00') })) } as DateStory, real0 + H)!;
        expect(realJumped).toEqual({ source: 'custom', flow: 'flowing', customStart: '2026-12-20T10:00' });
    });
});

describe('跳到哪', () => {
    const now = wall('2026-12-04T18:23');
    it('看得懂的寫法', () => {
        expect(parseJumpSpec('+3小時')).toEqual({ kind: 'add', minutes: 180 });
        expect(parseJumpSpec('3 小時後')).toEqual({ kind: 'add', minutes: 180 });
        expect(parseJumpSpec('+1天2小時')).toEqual({ kind: 'add', minutes: 26 * 60 });
        expect(parseJumpSpec('+1小時半')).toEqual({ kind: 'add', minutes: 90 });
        expect(parseJumpSpec('+30分鐘')).toEqual({ kind: 'add', minutes: 30 });
        expect(parseJumpSpec('隔天 08:00')).toEqual({ kind: 'nextDay', hour: 8, minute: 0 });
        expect(parseJumpSpec('隔天早上')).toEqual({ kind: 'nextDay', hour: 8, minute: 0 });
        expect(parseJumpSpec('明天晚上7點')).toEqual({ kind: 'nextDay', hour: 19, minute: 0 });
        expect(parseJumpSpec('2026-12-05 08:00')).toEqual({ kind: 'at', wall: '2026-12-05T08:00' });
        expect(parseJumpSpec('2026/12/5 8:05')).toEqual({ kind: 'at', wall: '2026-12-05T08:05' });
        expect(parseJumpSpec('過了一會兒')).toBeNull();
        expect(parseJumpSpec('+3光年')).toBeNull();
    });

    it('算出時刻', () => {
        expect(jumpTarget(now, { kind: 'add', minutes: 180 }, TZ)).toBe(wall('2026-12-04T21:23'));
        expect(jumpTarget(now, { kind: 'nextDay', hour: 8, minute: 0 }, TZ)).toBe(wall('2026-12-05T08:00'));
        expect(jumpTarget(now, { kind: 'at', wall: '2026-12-06T10:00' }, TZ)).toBe(wall('2026-12-06T10:00'));
    });

    it('AI 只收往前跳、不離譜的；好幾個接著算', () => {
        expect(aiJumpTarget(['+3小時'], now, TZ)).toBe(wall('2026-12-04T21:23'));
        expect(aiJumpTarget(['+1天', '+3小時'], now, TZ)).toBe(wall('2026-12-05T21:23'));
        expect(aiJumpTarget(['2026-12-01 08:00'], now, TZ)).toBeNull();
        expect(aiJumpTarget(['2099-01-01 08:00'], now, TZ)).toBeNull();
        expect(aiJumpTarget(['亂寫'], now, TZ)).toBeNull();
    });

    it('剝標籤', () => {
        const { cleaned, raws } = extractTimeJumpTags('他關上燈。\n\n「晚安。」\n[[時間|隔天 08:00]]');
        expect(raws).toEqual(['隔天 08:00']);
        expect(cleaned).toBe('他關上燈。\n\n「晚安。」');
        expect(stripTimeJumpTags('沒有標籤')).toBe('沒有標籤');
        expect(stripTimeJumpTags('a [[时间：+3小時]] b')).toBe('a  b');
    });
});

describe('見面的跳轉存在哪', () => {
    const story = { time: undefined } as DateStory;
    it('見面自己設了時間：只跳見面', () => {
        expect(meetingJumpHost({ chatTime: { source: 'custom', flow: 'frozen' } }, { time: { source: 'real', flow: 'frozen' } })).toBe('story');
    });
    it('跟著私聊、私聊是自定義或靜止：私聊一起跳', () => {
        expect(meetingJumpHost({ chatTime: { source: 'custom', flow: 'frozen', customStart: '2026-12-04T18:23' } }, story)).toBe('chat');
        expect(meetingJumpHost({ chatTime: { source: 'real', flow: 'frozen' } }, story)).toBe('chat');
    });
    it('跟著私聊、私聊照現實：只跳見面', () => {
        expect(meetingJumpHost({}, story)).toBe('story');
        expect(meetingJumpHost({ chatTime: { source: 'real', flow: 'flowing' } }, story)).toBe('story');
    });
    it('時間關著、或還沒開始：不能跳', () => {
        expect(meetingJumpHost({}, { time: { source: 'off', flow: 'flowing' } })).toBe('none');
        expect(meetingJumpHost({ dateTimeAwarenessEnabled: false }, story)).toBe('none');
        expect(meetingJumpHost({}, null)).toBe('none');
    });
});
