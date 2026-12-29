import { describe, expect, it } from 'vitest';
import type { CharacterProfile, DateStory } from '../types';
import type { DateClock } from './dateStoryTime';
import {
    clockInTz, isApartMeeting, meetingActorMemoryTime, meetingActorTz, meetingApartBlock, meetingApartPalaceNote, meetingApartTurnNote, meetingClockFor,
    meetingClockTz, meetingLocalTimes, meetingPlaceLabel, meetingPlaceOf, youPlaceOf,
} from './meetingPlace';
import { memoryTimeOf } from './dateStoryTime';
import { meetingPalaceIntro } from './meetingPalace';

// 好幾個人的見面「大家在哪」（2026-12-29 Liora：八個角色在不同國家開線上會議，時間以誰為準）

const story = (over: Partial<DateStory> = {}): DateStory => ({ id: 'ds1', charId: 'lily', status: 'ongoing', createdAt: 1, updatedAt: 1, ...over });
const char = (id: string, name: string, tz?: string, over: Partial<CharacterProfile> = {}): CharacterProfile => ({
    id, name, avatar: '', description: '', systemPrompt: '', memories: [],
    ...(tz ? { customTimezoneEnabled: true, customTimezone: tz } : {}),
    ...over,
} as CharacterProfile);

const lily = char('lily', 'Lily', 'America/Los_Angeles');
const chen = char('chen', '小陳', 'Asia/Shanghai');
const ken = char('ken', '健', 'Asia/Tokyo');
// 洛杉磯 2026-12-12 18:00（PST，UTC-8）＝ 2026-12-13 02:00 UTC
const AT = Date.UTC(2026, 11, 13, 2, 0);
const multi = (over: Partial<DateStory> = {}) => story({ cast: ['lily', 'chen', 'ken'], ...over });

describe('這場設的地方', () => {
    it('一對一不看（設了也一樣）', () => {
        expect(meetingPlaceOf(story({ place: { mode: 'apart' } }))).toBeUndefined();
        expect(isApartMeeting(story({ place: { mode: 'apart' } }))).toBe(false);
    });
    it('同一個地方沒設時區＝跟沒設一樣', () => {
        expect(meetingPlaceOf(multi({ place: { mode: 'together' } }))).toBeUndefined();
        expect(meetingPlaceOf(multi())).toBeUndefined();
    });
    it('好幾個人：各在各的、同一個地方＋時區', () => {
        expect(meetingPlaceOf(multi({ place: { mode: 'apart', tz: 'Europe/Paris' } }))).toEqual({ mode: 'apart' });
        expect(meetingPlaceOf(multi({ place: { mode: 'together', tz: 'Europe/Paris' } }))).toEqual({ mode: 'together', tz: 'Europe/Paris' });
        // 設過在場的你也算好幾個人的寫法
        expect(meetingPlaceOf(story({ presence: [], place: { mode: 'apart' } }))).toEqual({ mode: 'apart' });
    });
});

describe('照哪個時區讀', () => {
    it('沒設：照主角那邊；每位角色的記憶也照以前', () => {
        const s = multi();
        expect(meetingClockTz(s, lily)).toBe('America/Los_Angeles');
        expect(meetingActorTz(s, lily, chen)).toBe('America/Los_Angeles');
    });
    it('同一個地方＋巴黎：大家都照巴黎', () => {
        const s = multi({ place: { mode: 'together', tz: 'Europe/Paris' } });
        expect(meetingClockTz(s, lily)).toBe('Europe/Paris');
        expect(meetingActorTz(s, lily, chen)).toBe('Europe/Paris');
    });
    it('各在各的：共用的鐘照主角，每位照自己那邊', () => {
        const s = multi({ place: { mode: 'apart' } });
        expect(meetingClockTz(s, lily)).toBe('America/Los_Angeles');
        expect(meetingActorTz(s, lily, chen)).toBe('Asia/Shanghai');
        expect(meetingActorTz(s, lily, ken)).toBe('Asia/Tokyo');
    });
    it('換時區讀鐘不動絕對時刻', () => {
        const clock: DateClock = { now: AT, frozen: false, custom: true, map: (ms: number) => ms, tz: 'America/Los_Angeles' };
        const paris = clockInTz(clock, 'Europe/Paris');
        expect(paris.now).toBe(AT);
        expect(paris.tz).toBe('Europe/Paris');
        expect('tz' in clockInTz(clock, undefined)).toBe(false);
        // 沒設地方原樣回
        expect(meetingClockFor(clock, multi(), lily)).toBe(clock);
        expect(meetingClockFor(clock, multi({ place: { mode: 'together', tz: 'Europe/Paris' } }), lily).tz).toBe('Europe/Paris');
        expect(meetingClockFor(null, multi({ place: { mode: 'apart' } }), lily)).toBeNull();
    });
});

describe('記憶的日期', () => {
    const clock: DateClock = { now: AT, frozen: false, custom: true, map: (ms: number) => ms, tz: 'America/Los_Angeles' };
    const dayOf = (t: ReturnType<typeof meetingActorMemoryTime>) => {
        const d = new Date(t!.now);
        return `${d.getMonth() + 1}/${d.getDate()} ${d.getHours()}`;
    };
    it('沒設地方一字不差（跟原本的 memoryTimeOf 一樣）', () => {
        const s = multi();
        expect(meetingActorMemoryTime(clock, s, lily, chen, AT)?.now).toBe(memoryTimeOf(clock, 'Asia/Shanghai', AT)?.now);
        expect(meetingActorMemoryTime(null, s, lily, chen, AT)?.now).toBe(memoryTimeOf(null, 'Asia/Shanghai', AT)?.now);
    });
    it('各在各的：上海那位的記憶是 12/13 早上十點，洛杉磯那位是 12/12 晚上六點', () => {
        const s = multi({ place: { mode: 'apart' } });
        expect(dayOf(meetingActorMemoryTime(clock, s, lily, chen, AT))).toBe('12/13 10');
        expect(dayOf(meetingActorMemoryTime(clock, s, lily, lily, AT))).toBe('12/12 18');
    });
    it('同一個地方＋巴黎：上海那位也照巴黎（12/13 凌晨三點）', () => {
        const s = multi({ place: { mode: 'together', tz: 'Europe/Paris' } });
        expect(dayOf(meetingActorMemoryTime(clock, s, lily, chen, AT))).toBe('12/13 3');
    });
});

describe('每個人那邊幾點', () => {
    it('照各自的時區、時間感知；你照主角的時間感知', () => {
        const coarse = char('ken', '健', 'Asia/Tokyo', { timeAwareness: 'coarse' } as Partial<CharacterProfile>);
        const none = char('mo', '默', undefined, { timeAwareness: 'none' } as Partial<CharacterProfile>);
        const rows = meetingLocalTimes({
            now: AT, host: lily, actors: [lily, chen, coarse, none], timeOn: true,
            you: [youPlaceOf({ name: 'Liora', timezone: 'Asia/Taipei' })],
        });
        expect(rows.map(r => r.name)).toEqual(['Lily', '小陳', '健', '默', 'Liora']);
        expect(rows[0].text).toMatch(/^2026-12-12 18:00/);
        expect(rows[1].text).toMatch(/^2026-12-13 10:00/);
        expect(rows[2].text).toBe('2026年12月13日 週日 上午');
        expect(rows[3].text).toBe('');
        expect(rows[4]).toMatchObject({ you: true, tz: 'Asia/Taipei' });
        expect(rows[4].text).toMatch(/^2026-12-13 10:00/);
        expect(rows[0].where).toBe('洛杉磯');
        expect(rows[1].where).toBe('北京');
    });
    it('時間關著（純架空）只寫在哪', () => {
        const rows = meetingLocalTimes({ now: AT, host: lily, actors: [lily, chen], timeOn: false });
        expect(rows.every(r => r.text === '')).toBe(true);
        const block = meetingApartBlock({ rows, hostName: 'Lily' });
        expect(block).toContain('【Lily】在洛杉磯');
        expect(block).not.toContain('當地');
    });
    it('自己填的所在地優先於時區的地名', () => {
        const sh = char('chen', '小陳', 'Asia/Shanghai', { locationCity: 'Shanghai', locationName: '上海' } as Partial<CharacterProfile>);
        expect(meetingLocalTimes({ now: AT, host: lily, actors: [sh], timeOn: true })[0].where).toBe('上海');
    });
});

describe('提示詞那段', () => {
    const rows = meetingLocalTimes({ now: AT, host: lily, actors: [lily, chen], you: [{ name: 'Liora', tz: 'Asia/Taipei' }], timeOn: true });
    it('大家在哪：列每位的當地時間、跳轉照主角、離席是下線', () => {
        const block = meetingApartBlock({ rows, hostName: 'Lily', clockNote: '這是故事裡的時間。', jumpRule: true, castTags: true });
        expect(block).toContain('### 大家在哪（各在各的地方）');
        expect(block).toContain('- 【Lily】在洛杉磯，當地 2026-12-12 18:00');
        expect(block).toContain('- 【小陳】在北京，當地 2026-12-13 10:00');
        expect(block).toContain('- Liora（用戶這一方）');
        expect(block).toContain('這是故事裡的時間。');
        expect(block).toContain('[[離席|名字]]');
        expect(block).toContain('這場記錄裡標的時間、時間跳轉（[[時間|…]]）寫的時刻，都照【Lily】那邊的時間。');
        const plain = meetingApartBlock({ rows, hostName: 'Lily' });
        expect(plain).not.toContain('[[離席');
        expect(plain).not.toContain('時間跳轉');
    });
    it('每輪最後那句：各自那邊', () => {
        expect(meetingApartTurnNote(rows, true)).toMatch(/^故事裡現在各自那邊是：Lily 2026-12-12 18:00.*、小陳 2026-12-13 10:00.*、Liora 2026-12-13 10:00/);
        expect(meetingApartTurnNote(rows.map(r => ({ ...r, text: '' })), false)).toBe('');
    });
    it('畫面那一行', () => {
        expect(meetingPlaceLabel(multi({ place: { mode: 'apart' } }), lily)).toBe('各在各的地方（線上）');
        expect(meetingPlaceLabel(multi({ place: { mode: 'together', tz: 'Europe/Paris' } }), lily)).toBe('同一個地方：巴黎');
        expect(meetingPlaceLabel(multi(), lily)).toBe('同一個地方（照Lily那邊：洛杉磯）');
    });
});

describe('整理記憶時那句', () => {
    it('各在各的：記錄照主角那邊，其他人差幾小時', () => {
        const note = meetingApartPalaceNote({ charId: 'lily', cast: ['lily', 'chen', 'ken'], place: { mode: 'apart' } }, lily, [lily, chen, ken], new Date(AT));
        expect(note).toContain('記錄裡標的時間是「Lily」那邊的');
        expect(note).toContain('小陳比記錄快 16 小時');
        expect(note).toContain('健比記錄快 17 小時');
        expect(note).toContain('date 照記錄裡的日期寫');
    });
    it('不是各在各的：空字串', () => {
        expect(meetingApartPalaceNote({ charId: 'lily', cast: ['lily', 'chen'] }, lily, [lily, chen], new Date(AT))).toBe('');
        expect(meetingApartPalaceNote({ charId: 'lily', cast: ['lily', 'chen'], place: { mode: 'together', tz: 'Europe/Paris' } }, lily, [lily, chen], new Date(AT))).toBe('');
    });
    it('整理的開頭：沒給一字不差、給了接在最後', () => {
        const base = meetingPalaceIntro({ title: '線上會議', names: ['Lily', '小陳'], userName: '我' });
        expect(meetingPalaceIntro({ title: '線上會議', names: ['Lily', '小陳'], userName: '我', apartNote: '' })).toBe(base);
        expect(meetingPalaceIntro({ title: '線上會議', names: ['Lily', '小陳'], userName: '我', apartNote: 'X' })).toBe(`${base}\nX`);
    });
});
