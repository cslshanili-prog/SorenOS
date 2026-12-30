import { describe, expect, it } from 'vitest';
import type { DateStoryTime } from '../types';
import { chatHasStoryTime, clockFromTime, formatStoryClock, isDefaultStoryTime, nextStoryTimeAfter } from './dateStoryTime';
import { jumpsOf, withJump, withoutJump } from './timeJump';
import { editTimeFlow, editTimeNow, editTimeSource, flowElapsedText, flowSince, jumpCount, nowFieldText, timeModeView, type TimeEditContext } from './timeModeEdit';

const tz = 'Asia/Taipei';
const MIN = 60_000;
const t0 = Date.UTC(2026, 11, 20, 0, 0);            // 設定存下的那一刻（現實）
const jumpAt = t0 + 60 * MIN;                          // 一小時後手動跳
const jumpTo = Date.UTC(2026, 11, 7, 12, 10);          // 跳到台北 12/7 20:10
const editAt = jumpAt + 120 * MIN;                     // 再過兩小時打開設定改

/** 網友截圖那樣：自定義、靜止、起點 12/7 21:04，後來跳到 20:10 */
const screenshot: DateStoryTime = {
    source: 'custom', flow: 'frozen', customStart: '2026-12-07T21:04', anchorAt: t0,
    jumps: [{ id: 'j1', at: jumpAt, to: jumpTo, from: 0, frozen: true, by: 'user' }],
};

const ctx = (realNow: number, extra: Partial<TimeEditContext> = {}): TimeEditContext => ({ tz, realNow, ...extra });
const at = (time: DateStoryTime | undefined, realNow: number): string => {
    const clock = clockFromTime(time, tz, realNow);
    return formatStoryClock(clock ?? { now: realNow }, tz);
};
const mapped = (time: DateStoryTime | undefined, realNow: number, msgAt: number): string => {
    const clock = clockFromTime(time, tz, realNow);
    return formatStoryClock({ now: clock ? clock.map(msgAt) : msgAt }, tz);
};
/** 之前的訊息：跳之前、跳之後到改之前 */
const history = (time: DateStoryTime | undefined, realNow: number) => [mapped(time, realNow, t0 + 10 * MIN), mapped(time, realNow, jumpAt + 30 * MIN)];
const before = history(screenshot, editAt);

describe('時間欄位只有一個「現在是」', () => {
    it('「現在是」那格顯示跳轉之後的時間，不是最早填的起點', () => {
        const view = timeModeView(screenshot, ctx(editAt));
        expect(view).toMatchObject({ source: 'custom', flow: 'frozen' });
        expect(nowFieldText(view.now, tz)).toBe('2026-12-07T20:10');
        expect(before).toEqual(['2026-12-07 21:04 週一', '2026-12-07 20:10 週一']);
    });

    it('靜止切流動：從現在的 20:10 接著走，不打回舊起點；之前的訊息一分不動（回歸）', () => {
        const next = editTimeFlow(screenshot, 'flowing', ctx(editAt))!;
        expect(at(next, editAt)).toBe('2026-12-07 20:10 週一');
        expect(at(next, editAt + 30 * MIN)).toBe('2026-12-07 20:40 週一');
        expect(timeModeView(next, ctx(editAt + 30 * MIN))).toMatchObject({ source: 'custom', flow: 'flowing' });
        expect(history(next, editAt + 30 * MIN)).toEqual(before);
        // 起點沒動，多一段
        expect(next).toMatchObject({ source: 'custom', flow: 'frozen', customStart: '2026-12-07T21:04', anchorAt: t0 });
        expect(jumpsOf(next).at(-1)).toMatchObject({ at: editAt, to: jumpTo, frozen: false, kind: 'setting' });
        expect(jumpCount(next)).toBe(1);
    });

    it('流動切回靜止：停在切的那一刻', () => {
        const flowing = editTimeFlow(screenshot, 'flowing', ctx(editAt))!;
        const later = editAt + 45 * MIN;
        const stopped = editTimeFlow(flowing, 'frozen', ctx(later))!;
        expect(at(stopped, later + 60 * MIN)).toBe('2026-12-07 20:55 週一');
        expect(history(stopped, later)).toEqual(before);
    });

    it('改「現在是」：從現在起變成填的時間、馬上算得出來；之前的訊息不動', () => {
        const next = editTimeNow(screenshot, '2026-12-08T09:00', ctx(editAt))!;
        expect(at(next, editAt)).toBe('2026-12-08 09:00 週二');
        expect(at(next, editAt + 60 * MIN)).toBe('2026-12-08 09:00 週二'); // 照舊靜止
        expect(history(next, editAt)).toEqual(before);
        expect(editTimeNow(screenshot, '2026-12-07T20:10', ctx(editAt))).toBeNull();
        expect(editTimeNow(screenshot, '', ctx(editAt))).toBeNull();
        expect(editTimeNow(screenshot, 'nope', ctx(editAt))).toBeNull();
    });

    it('同一次打開設定裡來回改，併成一筆；改回原樣就不留', () => {
        const keepJumpIds = jumpsOf(screenshot).map(j => j.id);
        const a = editTimeNow(screenshot, '2026-12-08T09:00', ctx(editAt, { keepJumpIds }))!;
        const b = editTimeFlow(a, 'flowing', ctx(editAt + MIN, { keepJumpIds }))!;
        expect(jumpsOf(b)).toHaveLength(2);
        expect(jumpsOf(b)[1]).toMatchObject({ to: Date.UTC(2026, 11, 8, 1, 0), frozen: false, kind: 'setting' });
        expect(at(b, editAt + 61 * MIN)).toBe('2026-12-08 10:00 週二');
        const c = editTimeNow(b, '2026-12-07T20:10', ctx(editAt + 2 * MIN, { keepJumpIds }))!;
        const back = editTimeFlow(c, 'frozen', ctx(editAt + 2 * MIN, { keepJumpIds }));
        expect(back).toEqual(screenshot);
        // 切流動走了幾秒又切回靜止（瀏覽器實測：差 0.4 秒），照分鐘比，不留一筆
        const flowing = editTimeFlow(screenshot, 'flowing', ctx(editAt, { keepJumpIds }))!;
        expect(editTimeFlow(flowing, 'frozen', ctx(editAt + 400, { keepJumpIds }))).toEqual(screenshot);
        // 沒給 keepJumpIds（例如另一次打開）就留著
        expect(jumpsOf(editTimeFlow(a, 'flowing', ctx(editAt + MIN))!)).toHaveLength(3);
    });

    it('真實切自定義：從現在的時間開始，不是舊的起點；以前的訊息照現實', () => {
        const old: DateStoryTime = { source: 'real', flow: 'flowing', customStart: '2025-01-01T00:00', anchorAt: t0 };
        const next = editTimeSource(old, 'custom', ctx(editAt))!;
        expect(timeModeView(next, ctx(editAt))).toMatchObject({ source: 'custom', flow: 'flowing' });
        expect(at(next, editAt)).toBe(at(undefined, editAt));
        expect(mapped(next, editAt, t0 + 10 * MIN)).toBe(mapped(undefined, editAt, t0 + 10 * MIN));
        expect(editTimeSource(undefined, 'custom', ctx(editAt))).toMatchObject({ source: 'real', flow: 'flowing', jumps: [{ kind: 'setting' }] });
        expect(editTimeSource(undefined, 'real', ctx(editAt))).toBeNull();
    });

    it('自定義切回真實：從現在起跟著現實，之前的訊息照原本的時間；不算故事時間線', () => {
        const next = editTimeSource(screenshot, 'real', ctx(editAt))!;
        expect(timeModeView(next, ctx(editAt))).toMatchObject({ source: 'real', flow: 'frozen' });
        // 截圖那份是靜止的：回到現實的現在、停著
        expect(at(next, editAt + 60 * MIN)).toBe(at(undefined, editAt));
        expect(history(next, editAt)).toEqual(before);
        const live = editTimeFlow(next, 'flowing', ctx(editAt + MIN))!;
        expect(at(live, editAt + 60 * MIN)).toBe(at(undefined, editAt + 60 * MIN));
        expect(history(live, editAt + 60 * MIN)).toEqual(before);
        expect(timeModeView(live, ctx(editAt + 60 * MIN))).toMatchObject({ source: 'real', flow: 'flowing' });
        expect(clockFromTime(live, tz, editAt + 60 * MIN)).toMatchObject({ custom: false, frozen: false });
        expect(chatHasStoryTime({ chatTime: live }, editAt + 60 * MIN)).toBe(false);
        expect(chatHasStoryTime({ chatTime: screenshot }, editAt)).toBe(true);
    });

    it('照現實走但跳過的：來源顯示自定義，按真實才回到現實', () => {
        const jumped: DateStoryTime = { source: 'real', flow: 'flowing', jumps: [{ id: 'j', at: jumpAt, to: jumpTo, from: jumpAt, frozen: false, by: 'user' }] };
        expect(timeModeView(jumped, ctx(editAt)).source).toBe('custom');
        const back = editTimeSource(jumped, 'real', ctx(editAt))!;
        expect(at(back, editAt)).toBe(at(undefined, editAt));
        expect(mapped(back, editAt, jumpAt + 30 * MIN)).toBe('2026-12-07 20:40 週一');
    });

    it('真實的流動／靜止：停在現實的現在', () => {
        const stopped = editTimeFlow(undefined, 'frozen', ctx(editAt))!;
        expect(timeModeView(stopped, ctx(editAt + 60 * MIN))).toMatchObject({ source: 'real', flow: 'frozen' });
        expect(at(stopped, editAt + 60 * MIN)).toBe(at(undefined, editAt));
        expect(isDefaultStoryTime(stopped)).toBe(false);
        // 同一次打開又切回流動：回到預設、什麼都不留
        expect(editTimeFlow(stopped, 'flowing', ctx(editAt + MIN, { keepJumpIds: [] }))).toEqual({ source: 'real', flow: 'flowing' });
    });

    it('紀錄能撤回：拿掉那一段就回到改之前', () => {
        const next = editTimeFlow(screenshot, 'flowing', ctx(editAt))!;
        const seg = jumpsOf(next).at(-1)!;
        expect(withoutJump(next, seg.id)).toEqual(screenshot);
    });

    it('改完再跳轉、AI 再跳：照新的那段接著（流動的不會又被停住）', () => {
        const flowing = editTimeFlow(screenshot, 'flowing', ctx(editAt))!;
        const jumpTime = editAt + 10 * MIN;
        const clock = clockFromTime(flowing, tz, jumpTime)!;
        expect(clock.frozen).toBe(false);
        const jumped = withJump(flowing, { id: 'j2', at: jumpTime, to: clock.now + 60 * MIN, from: clock.now, frozen: clock.frozen, by: 'ai' });
        expect(at(jumped, jumpTime + 30 * MIN)).toBe('2026-12-07 21:50 週一');
    });

    it('下一場見面的範本：直接改起點，不加段、不帶起算點', () => {
        const t = { template: true };
        const next = editTimeNow({ source: 'real', flow: 'flowing' }, '2026-12-08T09:00', ctx(editAt, t))!;
        expect(next).toEqual({ source: 'custom', flow: 'flowing', customStart: '2026-12-08T09:00' });
        expect(timeModeView(next, ctx(editAt, t)).now).toBe(Date.UTC(2026, 11, 8, 1, 0));
        expect(editTimeFlow(next, 'frozen', ctx(editAt, t))).toEqual({ ...next, flow: 'frozen' });
        expect(editTimeSource(next, 'real', ctx(editAt, t))).toEqual({ source: 'real', flow: 'flowing' });
        expect(editTimeSource({ source: 'real', flow: 'frozen' }, 'custom', ctx(editAt, t))).toEqual({ source: 'custom', flow: 'frozen', customStart: nowFieldText(editAt, tz) });
    });

    it('見面的關閉：關掉沒有時間，打開從那一刻起', () => {
        const off = editTimeSource(screenshot, 'off', ctx(editAt))!;
        expect(timeModeView(off, ctx(editAt))).toMatchObject({ source: 'off' });
        expect(editTimeNow(off, '2026-12-08T09:00', ctx(editAt))).toBeNull();
        const on = editTimeSource(off, 'custom', ctx(editAt + MIN))!;
        expect(on).toMatchObject({ source: 'custom', customStart: nowFieldText(editAt + MIN, tz), anchorAt: editAt + MIN });
        expect(at(on, editAt + MIN)).toBe(at(undefined, editAt + MIN));
    });

    it('下一場接著上一場：照現在那一段的流動', () => {
        const flowing = editTimeFlow(screenshot, 'flowing', ctx(editAt))!;
        const host = { customTimezoneEnabled: true, customTimezone: tz };
        expect(nextStoryTimeAfter(host, { time: flowing }, editAt + 30 * MIN)).toEqual({ source: 'custom', flow: 'flowing', customStart: '2026-12-07T20:40' });
        const backToReal = editTimeFlow(editTimeSource(screenshot, 'real', ctx(editAt))!, 'flowing', ctx(editAt + MIN))!;
        expect(nextStoryTimeAfter(host, { time: backToReal }, editAt + 30 * MIN)).toBeUndefined();
    });
});

/**
 * 好幾個人的見面在同一個地方、設了那邊的時區（utils/meetingPlace.ts）：「現在是」照那邊填、照那邊顯示，
 * 存的設定照舊照主角那邊解讀。沒給 fieldTz 一字不差。
 */
describe('「現在是」照這場的地方填', () => {
    const custom: DateStoryTime = { source: 'custom', flow: 'flowing', customStart: '2026-12-12T18:00', anchorAt: t0 };
    const LA = 'America/Los_Angeles';
    const PARIS = 'Europe/Paris';
    it('沒給 fieldTz 跟原本一樣', () => {
        const a = editTimeNow(custom, '2026-12-13T09:00', { tz: LA, realNow: t0 + MIN });
        const b = editTimeNow(custom, '2026-12-13T09:00', { tz: LA, realNow: t0 + MIN, fieldTz: undefined });
        const noId = (t: DateStoryTime | null | undefined) => ({ ...t, jumps: jumpsOf(t ?? undefined).map(({ id: _id, ...j }) => j) });
        expect(noId(b)).toEqual(noId(a));
    });
    it('填巴黎的 12/13 09:00＝洛杉磯的 12/13 00:00', () => {
        const next = editTimeNow(custom, '2026-12-13T09:00', { tz: LA, realNow: t0 + MIN, fieldTz: PARIS })!;
        const clock = clockFromTime(next, LA, t0 + 2 * MIN)!;
        expect(formatStoryClock(clock, PARIS)).toContain('2026-12-13 09:0');
        expect(formatStoryClock(clock, LA)).toContain('2026-12-13 00:0');
    });
    it('跟欄位顯示的一樣不算改', () => {
        const view = timeModeView(custom, { tz: LA, realNow: t0 + MIN });
        const shown = nowFieldText(view.now, PARIS);
        expect(editTimeNow(custom, shown, { tz: LA, realNow: t0 + MIN, fieldTz: PARIS })).toBeNull();
    });
    it('下一場的範本照主角那邊存', () => {
        const next = editTimeNow(undefined, '2026-12-13T09:00', { tz: LA, realNow: t0, template: true, fieldTz: PARIS });
        expect(next).toEqual({ source: 'custom', flow: 'flowing', customStart: '2026-12-13T09:00' });
    });
});

describe('流動中：從幾點起走了多久', () => {
    const DAY = 24 * 60 * MIN;
    it('沒跳過：從填的時間、存下的那刻起算，欄位＝起點＋走了的時間', () => {
        const time: DateStoryTime = { source: 'custom', flow: 'flowing', customStart: '2026-12-15T20:08', anchorAt: t0 };
        const now = t0 + 14 * DAY + 11 * 60 * MIN + 30_000;
        const since = flowSince(time, ctx(now))!;
        expect(since.since).toBe(t0);
        expect(nowFieldText(since.from, tz)).toBe('2026-12-15T20:08');
        expect(nowFieldText(timeModeView(time, ctx(now)).now, tz)).toBe('2026-12-30T07:08');
        expect(flowElapsedText(now - since.since)).toBe('14 天 11 小時');
    });
    it('跳過或改過：從最後那一段開始算', () => {
        const flowing = editTimeFlow(screenshot, 'flowing', ctx(editAt))!;
        const since = flowSince(flowing, ctx(editAt + 90 * MIN))!;
        expect(since.since).toBe(editAt);
        expect(nowFieldText(since.from, tz)).toBe('2026-12-07T20:10');
        expect(flowElapsedText(editAt + 90 * MIN - since.since)).toBe('1 小時 30 分');
    });
    it('靜止、照現實、還沒開始的下一場都沒有這行', () => {
        expect(flowSince(screenshot, ctx(editAt))).toBeNull();
        expect(flowSince(undefined, ctx(editAt))).toBeNull();
        expect(flowSince({ source: 'real', flow: 'flowing' }, ctx(editAt))).toBeNull();
        expect(flowSince({ source: 'custom', flow: 'flowing', customStart: '2026-12-15T20:08' }, ctx(editAt, { template: true }))).toBeNull();
    });
    it('走了多久的寫法', () => {
        expect(flowElapsedText(30_000)).toBe('');
        expect(flowElapsedText(12 * MIN)).toBe('12 分鐘');
        expect(flowElapsedText(3 * 60 * MIN)).toBe('3 小時');
        expect(flowElapsedText(2 * DAY)).toBe('2 天');
    });
});
