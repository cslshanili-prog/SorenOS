import { describe, expect, it } from 'vitest';
import { groupClockFor, groupOwnFromCurrent, groupTimeFromPatch, groupTimePatch, groupTimeSource, groupTimeWithJump, memberGroupLine } from './groupClock';
import { makeChatClock } from '../dateStoryTime';

const custom = (customStart: string, flow: 'flowing' | 'frozen' = 'frozen', extra: object = {}) =>
    ({ source: 'custom', flow, customStart, anchorAt: 0, ...extra }) as any;

const member = (id: string, name: string, chatTime?: any, extra: object = {}) => ({
    id, name, primaryPersonaKey: 'me', knownPersonaKeys: ['me'],
    customTimezoneEnabled: true, customTimezone: 'Asia/Taipei',
    ...(chatTime ? { chatTime } : {}), ...extra,
}) as any;

const envOf = (members: any[], group: object = {}, extra: object = {}) => ({
    group: { id: 'g1', members: members.map(m => m.id), ...group },
    characters: members,
    profileBase: { name: '我' } as any,
    presentKeys: ['me'],
    groupPersonaKey: 'me',
    userTz: 'Asia/Taipei',
    ...extra,
}) as any;

describe('群聊現在幾點：自動跟著成員的私聊', () => {
    it('大家都照現實＝沒有時鐘（提示詞一字不差）', () => {
        const env = envOf([member('a', 'A'), member('b', 'B')]);
        expect(groupClockFor(env)).toBeNull();
        expect(groupTimeSource(env)).toEqual({ mode: 'follow', auto: true });
    });
    it('只有一位設了時間就跟那位（連同跳轉）', () => {
        const b = member('b', 'B', custom('2026-12-05T11:28'));
        const env = envOf([member('a', 'A'), b]);
        const gc = groupClockFor(env, 5_000)!;
        expect(gc.clock.now).toBe(makeChatClock(b, 5_000)!.now);
        expect(gc.followName).toBe('B');
        expect(gc.tz).toBe('Asia/Taipei');
    });
    it('好幾位設了又不一樣：跟最早的那位', () => {
        const a = member('a', 'A', custom('2026-12-10T08:00'));
        const b = member('b', 'B', custom('2026-12-05T11:28'));
        const gc = groupClockFor(envOf([a, b]), 5_000)!;
        expect(gc.followName).toBe('B');
        expect(gc.clock.now).toBe(makeChatClock(b, 5_000)!.now);
    });
    it('看的是群裡在場那張卡在成員身上的那條線，不是主線', () => {
        const a = member('a', 'A', undefined, {
            knownPersonaKeys: ['me', 'alt'],
            lines: { alt: { chatTime: custom('2026-11-01T09:00') } },
        });
        const onMain = envOf([a]);
        expect(groupClockFor(onMain)).toBeNull();
        const onAlt = envOf([a], {}, { presentKeys: ['alt'], groupPersonaKey: 'alt' });
        expect(groupClockFor(onAlt, 5_000)!.followName).toBe('A');
        expect(memberGroupLine(a, onAlt)!.chatTime).toEqual(custom('2026-11-01T09:00'));
    });
    it('成員不認識在場的卡：它的私聊不算數', () => {
        const stranger = member('s', 'S', custom('2026-12-05T11:28'), { knownPersonaKeys: ['other'], primaryPersonaKey: 'other' });
        expect(groupClockFor(envOf([stranger]))).toBeNull();
    });
    it('旁觀時看成員的主線', () => {
        const a = member('a', 'A', custom('2026-12-05T11:28'));
        expect(groupClockFor(envOf([a], {}, { presentKeys: [] }), 5_000)!.followName).toBe('A');
    });
});

describe('群聊現在幾點：指定成員、自己設', () => {
    it('指定跟著某位：那位照現實就照現實', () => {
        const a = member('a', 'A');
        const b = member('b', 'B', custom('2026-12-05T11:28'));
        expect(groupClockFor(envOf([a, b], { timeFrom: 'a' }))).toBeNull();
        const src = groupTimeSource(envOf([a, b], { timeFrom: 'a' }));
        expect(src.mode === 'follow' && !src.auto && src.member?.id).toBe('a');
    });
    it('指定的那位退群了：算自動', () => {
        const b = member('b', 'B', custom('2026-12-05T11:28'));
        const src = groupTimeSource(envOf([b], { timeFrom: 'gone' }));
        expect(src.mode === 'follow' && src.auto).toBe(true);
    });
    it('自己設：照你的時區換算；舊資料只有 time 也算自己設', () => {
        const a = member('a', 'A', custom('2026-12-05T11:28'));
        const env = envOf([a], { time: custom('2031-01-02T03:04') });
        const gc = groupClockFor(env, 5_000)!;
        // 台北 2031-01-02 03:04 = UTC 2031-01-01 19:04
        expect(gc.clock.now).toBe(Date.UTC(2031, 0, 1, 19, 4));
        expect(gc.followName).toBeUndefined();
        expect(groupClockFor(envOf([a], { timeFrom: 'own' }))).toBeNull();
    });
    it('設定頁的寫法', () => {
        expect(groupTimePatch({ source: 'real', flow: 'flowing' })).toEqual({ timeFrom: 'own', time: undefined });
        // 照原樣存：起算點不蓋成存的那刻（之前的訊息才照原本的時間，utils/timeModeEdit.ts）
        expect(groupTimePatch(custom('2031-01-02T03:04'))).toEqual({ timeFrom: 'own', time: custom('2031-01-02T03:04') });
        // 跟著成員換成自己設：從群現在的時間接著走，不跳回現實
        const env = envOf([member('a', 'A', custom('2031-01-02T03:04'))]);
        const now = groupClockFor(env, 5_000)!.clock.now;
        const own = groupOwnFromCurrent(env, 5_000);
        expect(own).toEqual({ timeFrom: 'own', time: { source: 'custom', flow: 'frozen', customStart: '2031-01-02T03:04', anchorAt: 5_000 } });
        expect(groupClockFor({ ...env, group: { ...env.group, ...own } }, 9_000)!.clock.now).toBe(now);
        expect(groupOwnFromCurrent(envOf([member('a', 'A')]), 5_000)).toEqual({ timeFrom: 'own', time: undefined });
        expect(groupTimeFromPatch('auto')).toEqual({ timeFrom: undefined, time: undefined });
        expect(groupTimeFromPatch('b')).toEqual({ timeFrom: 'b', time: undefined });
    });
});

describe('群聊的時間跳轉', () => {
    it('自己設的直接加一筆', () => {
        const env = envOf([member('a', 'A')], { timeFrom: 'own', time: custom('2031-01-02T03:04') });
        const patch = groupTimeWithJump(env, Date.UTC(2031, 0, 2, 0, 0), 10_000);
        expect(patch.timeFrom).toBe('own');
        expect(patch.time!.jumps).toHaveLength(1);
        const after = groupClockFor({ ...env, group: { ...env.group, ...patch } }, 20_000)!;
        expect(after.clock.now).toBe(Date.UTC(2031, 0, 2, 0, 0));
    });
    it('跟著成員的：改成自己設、從群現在接著，成員的私聊不動', () => {
        const b = member('b', 'B', custom('2026-12-05T11:28', 'flowing'));
        const env = envOf([b]);
        const before = groupClockFor(env, 60_000)!.clock.now;
        const to = before + 3 * 3600_000;
        const patch = groupTimeWithJump(env, to, 60_000);
        expect(patch.timeFrom).toBe('own');
        const next = { ...env, group: { ...env.group, ...patch } };
        expect(groupClockFor(next, 60_000)!.clock.now).toBe(to);
        expect(groupClockFor(next, 120_000)!.clock.now).toBe(to + 60_000);
        expect(b.chatTime).toEqual(custom('2026-12-05T11:28', 'flowing'));
    });
    it('照現實的群也能跳', () => {
        const env = envOf([member('a', 'A')]);
        const patch = groupTimeWithJump(env, 99_000_000, 10_000);
        expect(groupClockFor({ ...env, group: { ...env.group, ...patch } }, 10_000)!.clock.now).toBe(99_000_000);
    });
});
