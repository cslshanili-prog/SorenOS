import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { CharacterProfile, DateStory, DateStoryTime } from '../types';
import { setWorldRegistry } from './charNameRegistry';
import { chatHasStoryTime, effectiveStoryTime, makeChatClock } from './dateStoryTime';
import { needsLineStories } from './lineStoryTime';
import { withoutJump } from './timeJump';
import { wallClockToTimestamp } from './timezone';
import {
    charWorldTime, followsWorldTime, hasOwnChatTime, lineChatTime, linesWithOwnTime, settleLineChatTime, worldChatTimeFor, worldTimeForTz,
} from './worldTime';

vi.mock('./dateStory', () => ({ patchDateStory: vi.fn(async () => null) }));
const { chatTimeWithJump, chatCatchUpToMeeting } = await import('./timeJumpRun');

const H = 3_600_000;
const real0 = Date.UTC(2026, 11, 30, 4, 0); // 2026-12-30 12:00 台北
const worldTime: DateStoryTime = { source: 'custom', flow: 'flowing', customStart: '1931-03-25T20:08', anchorAt: real0 - 2 * H };

const char = (over: Partial<CharacterProfile> = {}): CharacterProfile =>
    ({ id: 'c1', name: '莉亞', groupId: 'w1', ...over }) as CharacterProfile;

const setWorld = (over: Record<string, unknown> = {}) =>
    setWorldRegistry([{ id: 'w1', name: '民國上海', timezone: 'Asia/Shanghai', time: worldTime, ...over }]);

beforeEach(() => setWorld());
afterEach(() => setWorldRegistry([]));

describe('世界的自定義時間：跟著世界', () => {
    it('私聊沒設時間的成員照世界走：起點照世界的時區讀、流動照現實往前', () => {
        const clock = makeChatClock(char(), real0)!;
        expect(clock).toBeTruthy();
        expect(clock.now).toBe(wallClockToTimestamp('1931-03-25T20:08', 'Asia/Shanghai') + 2 * H);
        expect(followsWorldTime(char())).toBe(true);
        expect(chatHasStoryTime(char(), real0)).toBe(true);
        expect(needsLineStories(char())).toBe(true);
    });

    it('自己設了時區的成員：同一刻，換成那邊的牆上時間', () => {
        const paris = char({ customTimezoneEnabled: true, customTimezone: 'Europe/Paris' });
        const local = worldChatTimeFor(paris)!;
        expect(local.customStart).not.toBe(worldTime.customStart);
        expect(makeChatClock(paris, real0)!.now).toBe(makeChatClock(char(), real0)!.now);
        // 換算本身：上海晚上八點＝巴黎同一刻
        expect(wallClockToTimestamp(local.customStart!, 'Europe/Paris')).toBe(wallClockToTimestamp(worldTime.customStart!, 'Asia/Shanghai'));
    });

    it('世界沒設時區：照設備的時區，成員也沒設就原樣', () => {
        setWorld({ timezone: undefined });
        expect(lineChatTime(char())).toBe(worldTime);
    });

    it('世界的跳轉（絕對時刻）跟著世界的人一起跳', () => {
        const to = wallClockToTimestamp('1931-03-26T08:00', 'Asia/Shanghai');
        const jumped: DateStoryTime = { ...worldTime, jumps: [{ id: 'w', at: real0 - H, to, from: to - 10 * H, frozen: false, by: 'user' }] };
        setWorld({ time: jumped });
        expect(makeChatClock(char(), real0)!.now).toBe(to + H);
    });

    it('見面沒設時間時跟著私聊，私聊跟著世界', () => {
        const story = { id: 's1', charId: 'c1', status: 'ongoing' } as DateStory;
        expect(effectiveStoryTime(char(), story)).toEqual(worldTime);
    });

    it('名片給聊天設定看的世界資訊', () => {
        expect(charWorldTime(char())).toMatchObject({ worldId: 'w1', name: '民國上海', tz: 'Asia/Shanghai' });
        expect(charWorldTime(char({ groupId: undefined }))).toBeNull();
    });
});

describe('世界沒設時間、或是架空曆法：一切照舊', () => {
    it('世界沒設時間：私聊沒設就照現實', () => {
        setWorld({ time: undefined });
        expect(makeChatClock(char(), real0)).toBeNull();
        expect(lineChatTime(char())).toBeUndefined();
        expect(followsWorldTime(char())).toBe(false);
    });

    it('架空曆法的世界不看自定義時間', () => {
        setWorld({ timeline: { epochLabel: '第三紀元 {年} 年', anchorReal: '2026-01-01', anchorWorld: '3019-03-01' } });
        expect(lineChatTime(char())).toBeUndefined();
        expect(charWorldTime(char())).toBeNull();
    });

    it('不在任何世界的角色', () => {
        expect(lineChatTime(char({ groupId: undefined }))).toBeUndefined();
    });
});

describe('這條聊天自己設', () => {
    it('自己設了自定義：照自己的', () => {
        const own: DateStoryTime = { source: 'custom', flow: 'frozen', customStart: '1949-10-01T10:00', anchorAt: real0 };
        expect(lineChatTime(char({ chatTime: own }))).toBe(own);
        expect(followsWorldTime(char({ chatTime: own }))).toBe(false);
    });

    it('自己照現實走：帶 own 的「真實＋流動」', () => {
        const realOwn: DateStoryTime = { source: 'real', flow: 'flowing', own: true };
        expect(hasOwnChatTime(realOwn)).toBe(true);
        expect(makeChatClock(char({ chatTime: realOwn }), real0)).toBeNull();
    });

    it('沒帶 own 的「真實＋流動」空殼（撤回跳轉留下的）算跟著世界', () => {
        expect(hasOwnChatTime({ source: 'real', flow: 'flowing' })).toBe(false);
        expect(lineChatTime(char({ chatTime: { source: 'real', flow: 'flowing', anchorAt: real0 } }))).toEqual(worldTime);
    });

    it('世界頁列出自己設了時間的線', () => {
        const lines = [char({ id: 'a' }), char({ id: 'b', chatTime: { source: 'custom', flow: 'frozen', customStart: '1950-01-01T00:00' } }), char({ id: 'c', chatTime: { source: 'real', flow: 'flowing', own: true } })];
        expect(linesWithOwnTime(lines).map(c => c.id)).toEqual(['b', 'c']);
    });
});

describe('某條聊天自己跳時間：從世界抄一份再跳，撤回後收回', () => {
    it('跟著世界的線跳一次：抄世界那份（不是掉回現實）', () => {
        const c = char();
        const to = makeChatClock(c, real0)!.now + 5 * H;
        const next = chatTimeWithJump(c, to, real0);
        expect(next.source).toBe('custom');
        expect(next.customStart).toBe(worldTime.customStart);
        expect(next.jumps).toHaveLength(1);
        const forked = char({ chatTime: next });
        expect(followsWorldTime(forked)).toBe(false);
        expect(makeChatClock(forked, real0)!.now).toBe(to);
        // 世界和其他人不動
        expect(makeChatClock(char({ id: 'c2' }), real0)!.now).toBe(to - 5 * H);
    });

    it('跳轉都撤回、剩下的跟世界那份一樣：收回成跟著世界', () => {
        const c = char();
        const next = chatTimeWithJump(c, makeChatClock(c, real0)!.now + 5 * H, real0);
        const undone = withoutJump(next, next.jumps![0].id);
        expect(settleLineChatTime(c, undone)).toBeUndefined();
    });

    it('自己的時區不同時，抄來的是換算過的那份，撤回一樣收得回去', () => {
        const paris = char({ customTimezoneEnabled: true, customTimezone: 'Europe/Paris' });
        const next = chatTimeWithJump(paris, makeChatClock(paris, real0)!.now + H, real0);
        expect(next.customStart).toBe(worldChatTimeFor(paris)!.customStart);
        expect(settleLineChatTime(paris, withoutJump(next, next.jumps![0].id))).toBeUndefined();
    });

    it('撤回後還有自己的東西（或世界改過）就留著', () => {
        const c = char();
        const once = chatTimeWithJump(c, makeChatClock(c, real0)!.now + H, real0);
        const twice = chatTimeWithJump(char({ chatTime: once }), makeChatClock(char({ chatTime: once }), real0)!.now + H, real0);
        const undone = withoutJump(twice, twice.jumps![1].id);
        expect(settleLineChatTime(c, undone)).toBe(undone);
        setWorld({ time: { ...worldTime, customStart: '1932-01-01T00:00' } });
        expect(settleLineChatTime(c, withoutJump(once, once.jumps![0].id))).toBeDefined();
    });

    it('世界沒設時間時撤回照舊（不收回）', () => {
        setWorld({ time: undefined });
        const t: DateStoryTime = { source: 'real', flow: 'flowing' };
        expect(settleLineChatTime(char(), t)).toBe(t);
    });

    it('見面結束接上私聊：從世界那份接', () => {
        const c = char();
        const chatNow = makeChatClock(c, real0)!.now;
        const story = {
            id: 's1', charId: 'c1', status: 'ongoing', createdAt: real0 - H, updatedAt: real0 - H,
            time: { source: 'custom', flow: 'frozen', customStart: '1931-03-26T09:00', anchorAt: real0 - H },
        } as DateStory;
        const next = chatCatchUpToMeeting(c, story, real0);
        expect(next).toBeTruthy();
        expect(next!.customStart).toBe(worldTime.customStart);
        expect(makeChatClock(char({ chatTime: next! }), real0)!.now).toBeGreaterThan(chatNow);
    });
});

describe('換算工具', () => {
    it('時區一樣原樣回傳', () => {
        expect(worldTimeForTz(worldTime, 'Asia/Shanghai', 'Asia/Shanghai')).toBe(worldTime);
    });
    it('沒有起點的（真實）原樣回傳', () => {
        const t: DateStoryTime = { source: 'real', flow: 'frozen', anchorAt: real0 };
        expect(worldTimeForTz(t, 'Asia/Shanghai', 'Europe/Paris')).toBe(t);
    });
});

describe('年份寫法（民國、年號）', () => {
    const at = wallClockToTimestamp('1931-03-25T20:08', 'Asia/Shanghai');

    it('民國：公元 1931＝民國 20 年，不平移日期、寫星期、記錄戳照公元', async () => {
        const { eraCalendar, formatCalendarText, calendarStamp, isFictionalCalendar, isEraCalendar } = await import('./worldCalendar');
        const roc = eraCalendar({ style: 'roc' })!;
        expect(isEraCalendar(roc)).toBe(true);
        expect(isFictionalCalendar(roc)).toBe(false);
        expect(formatCalendarText(at, 'Asia/Shanghai', roc)).toBe('民國 20 年 3 月 25 日 週三 20:08');
        expect(calendarStamp(at, 'Asia/Shanghai', roc)).toBe('1931-03-25 20:08');
    });

    it('自己寫年號：{年} 換成第幾年；沒寫 {年} 接在後面；元年以前照公元', async () => {
        const { eraCalendar, formatEpochYear } = await import('./worldCalendar');
        const showa = eraCalendar({ style: 'custom', label: '昭和 {年} 年', start: 1926 })!;
        expect(formatEpochYear(showa, 1931)).toBe('昭和 6 年');
        expect(formatEpochYear(eraCalendar({ style: 'custom', label: '大正', start: 1912 })!, 1915)).toBe('大正 4 年');
        expect(formatEpochYear(showa, 1900)).toBe('1900 年');
        expect(eraCalendar({ style: 'custom', label: '', start: 1926 })).toBeUndefined();
        expect(eraCalendar({ style: 'custom', label: '昭和', start: Number.NaN })).toBeUndefined();
    });

    it('畫面上只有公元／自己寫：舊資料的民國攤成自己寫、照舊生效（2026-12-31）', async () => {
        const { eraCalendar, eraEditFields, formatEpochYear } = await import('./worldCalendar');
        expect(eraEditFields(undefined)).toEqual({ label: '', start: '' });
        expect(eraEditFields({ style: 'roc' })).toEqual({ label: '民國 {年} 年', start: '1912' });
        expect(eraEditFields({ style: 'custom', label: '星曆 {年} 年', start: 2000 })).toEqual({ label: '星曆 {年} 年', start: '2000' });
        expect(eraEditFields({ style: 'custom', label: '' })).toEqual({ label: '', start: '' });
        // 攤開來存回去，寫出來的跟原本一樣
        const f = eraEditFields({ style: 'roc' });
        const asCustom = eraCalendar({ style: 'custom', label: f.label, start: Number(f.start) })!;
        expect(formatEpochYear(asCustom, 1931)).toBe(formatEpochYear(eraCalendar({ style: 'roc' })!, 1931));
    });

    it('世界設了年份寫法：成員的曆法是它；架空曆法的世界照架空', async () => {
        const { resolveCharCalendar } = await import('./worldCalendar');
        setWorld({ era: { style: 'roc' } });
        expect(resolveCharCalendar(char())?.kind).toBe('era');
        setWorld({ era: { style: 'roc' }, timeline: { epochLabel: '第三紀元 {年} 年', anchorReal: '2026-01-01', anchorWorld: '3019-03-01' } });
        expect(resolveCharCalendar(char())?.kind).toBeUndefined();
    });

    it('時間段：寫民國那句，不寫架空那句', async () => {
        const { eraCalendar } = await import('./worldCalendar');
        const { renderTimeBlock } = await import('./timeBlockCore');
        const text = renderTimeBlock({ level: 'precise', tz: 'Asia/Shanghai', timeline: eraCalendar({ style: 'roc' }) }, at);
        expect(text).toContain('現在是 民國 20 年 3 月 25 日 週三 晚上 20:08');
        expect(text).toContain('這個世界的年份照「民國 20 年」這樣寫（就是公元 1931 年）');
        expect(text).not.toContain('別換算成公元');
    });

    it('交給雲端：年份寫法放 era、不放 timeline；雲端組回來一樣寫', async () => {
        const { eraCalendar, cloudCalendarFields, calendarFromCloud, formatCalendarText } = await import('./worldCalendar');
        const { renderTimeBlock } = await import('./timeBlockCore');
        const roc = eraCalendar({ style: 'roc' })!;
        const fields = cloudCalendarFields(roc);
        expect(fields.timeline).toBeUndefined();
        expect(fields.era).toEqual({ label: '民國 {年} 年', start: 1912 });
        expect(formatCalendarText(at, 'Asia/Shanghai', calendarFromCloud(undefined, fields.era))).toBe(formatCalendarText(at, 'Asia/Shanghai', roc));
        expect(renderTimeBlock({ level: 'precise', tz: 'Asia/Shanghai', ...fields }, at)).toBe(renderTimeBlock({ level: 'precise', tz: 'Asia/Shanghai', timeline: roc }, at));
        // 舊的 Worker 只看 timeline：沒有就照公元
        expect(renderTimeBlock({ level: 'precise', tz: 'Asia/Shanghai' }, at)).toContain('1931年3月25日');
        // 架空曆法照舊放 timeline
        const fictional = { epochLabel: '第三紀元 {年} 年', anchorReal: '2026-01-01', anchorWorld: '3019-03-01' };
        expect(cloudCalendarFields(fictional)).toEqual({ timeline: fictional });
        expect(cloudCalendarFields(undefined)).toEqual({});
    });

    it('fire_pack 的曆法：年份寫法不算「不是現實的日子」', async () => {
        const { firePackCalendar, fireClockIsReal } = await import('./amsgFirePack');
        expect(firePackCalendar({ era: { label: '民國 {年} 年', start: 1912 } })?.kind).toBe('era');
        expect(fireClockIsReal({ era: { label: '民國 {年} 年', start: 1912 } } as never)).toBe(true);
    });
});
