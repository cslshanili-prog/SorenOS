import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import type { CharacterProfile } from '../types';
import {
  charScheduleClock, charScheduleShifts, charScheduleTz, defaultPanelBasis, panelInputToRealMs,
  panelInputValue, scheduleInputToRealIso, scheduleInputToRealMs, scheduleInputValue, switchPanelBasis,
} from './amsgScheduleClock';
import { formatTaskTimeFor } from './amsg2Tasks';

// 排程照故事的時鐘（2026-12-31）：聊天設了自定義時間的角色，排程那幾塊照故事的鐘讀寫，交出去才換回現實。
const NOW = Date.UTC(2026, 11, 31, 1, 0); // 台北 2026-12-31 09:00
beforeEach(() => { vi.useFakeTimers({ toFake: ['Date'], now: NOW }); });
afterEach(() => { vi.useRealTimers(); });

const TPE = { customTimezoneEnabled: true, customTimezone: 'Asia/Taipei' };
const char = (over: Partial<CharacterProfile> = {}): CharacterProfile => ({
  id: 'c1', name: 'Ren', ...TPE, ...over,
} as unknown as CharacterProfile);

const story1931 = (flow: 'flowing' | 'frozen' = 'flowing') => char({
  chatTime: { source: 'custom', flow, customStart: '1931-12-04T21:00', anchorAt: NOW },
});

describe('沒設時間的角色一字不差', () => {
  it('排程照角色的時區字串，不算跟現實不一樣', () => {
    const c = char();
    expect(charScheduleShifts(c, NOW)).toBe(false);
    expect(charScheduleTz(c, NOW)).toBe('Asia/Taipei');
    expect(charScheduleClock(c, NOW)).toEqual({ tzId: 'Asia/Taipei' });
    expect(defaultPanelBasis(false)).toBe('real');
  });
});

describe('自定義時間（1931 年，流動）', () => {
  it('排程的鐘帶著故事跟現實的差', () => {
    const c = story1931();
    expect(charScheduleShifts(c, NOW)).toBe(true);
    const clock = charScheduleClock(c, NOW);
    expect(clock.storyOffsetMs).toBe(Date.UTC(1931, 11, 4, 13, 0) - NOW);
    expect(clock.storyFrozen).toBeUndefined();
    expect(formatTaskTimeFor(NOW + 12 * 3600_000, charScheduleTz(c, NOW))).toBe('1931/12/5 09:00');
  });

  it('面板的時間框照故事寫、照故事讀', () => {
    const clock = charScheduleClock(story1931(), NOW);
    expect(scheduleInputValue(NOW + 30 * 60_000, clock)).toBe('1931-12-04T21:30');
    expect(scheduleInputToRealMs('1931-12-05T09:00', clock)).toBe(NOW + 12 * 3600_000);
    expect(scheduleInputToRealIso('1931-12-05T09:00', clock)).toBe(new Date(NOW + 12 * 3600_000).toISOString());
    expect(Number.isNaN(scheduleInputToRealMs('壞的', clock))).toBe(true);
  });

  it('切換照哪把鐘填時，時刻不變只換寫法', () => {
    const clock = charScheduleClock(story1931(), NOW);
    const story = panelInputValue(NOW + 3600_000, 'story', clock);
    expect(story).toBe('1931-12-04T22:00');
    const real = switchPanelBasis(story, 'story', 'real', clock);
    expect(panelInputToRealMs(real, 'real', clock)).toBe(NOW + 3600_000);
    expect(switchPanelBasis(real, 'real', 'story', clock)).toBe(story);
  });

  it('面板預設：新建照故事；編輯照那條自己記的', () => {
    expect(defaultPanelBasis(true)).toBe('story');
    expect(defaultPanelBasis(true, { timeBasis: 'story' })).toBe('story');
    expect(defaultPanelBasis(true, {})).toBe('real');
  });
});

describe('時間停著', () => {
  it('記 frozen，差照「現在」算', () => {
    const clock = charScheduleClock(story1931('frozen'), NOW + 3600_000);
    expect(clock.storyFrozen).toBe(true);
    // 現實過了一小時、故事還停在 21:00
    expect(scheduleInputValue(NOW + 3600_000, clock)).toBe('1931-12-04T21:00');
  });
});

describe('故事跟現實差了零頭秒數', () => {
  it('來回切換不掉一分鐘，提示照整分寫', async () => {
    const { roundToBasisMinute } = await import('./amsgScheduleClock');
    const c = char({ chatTime: { source: 'custom', flow: 'flowing', customStart: '1931-12-04T21:00', anchorAt: NOW - 37_000 } });
    const clock = charScheduleClock(c, NOW);
    expect(clock.storyOffsetMs! % 60_000).not.toBe(0);
    const story = '1931-12-04T21:30';
    const real = switchPanelBasis(story, 'story', 'real', clock);
    expect(switchPanelBasis(real, 'real', 'story', clock)).toBe(story);
    const realMs = panelInputToRealMs(real, 'real', clock);
    expect(formatTaskTimeFor(roundToBasisMinute(realMs, 'story', clock), clock)).toBe('1931/12/4 21:30');
  });
});

describe('面板時間框底下那幾句（現在／送出分開寫）', () => {
  // Liora 的實測：角色在舊金山、世界的自定義時間流動中，故事比現實的整分快了幾十秒
  const LA = { customTimezoneEnabled: true, customTimezone: 'America/Los_Angeles' };
  const sf = () => char({ ...LA, chatTime: { source: 'custom', flow: 'flowing', customStart: '2026-12-18T09:40', anchorAt: NOW - 43_000 } });
  const at = NOW + 30_000; // 台北 09:00:30；故事裡舊金山 09:41:13

  it('照故事填：先說故事裡那邊現在幾點，再說現實裡哪一刻送出、還有多久', async () => {
    const { panelTimeHint } = await import('./amsgScheduleClock');
    const { formatTaskTime } = await import('./amsg2Tasks');
    const clock = charScheduleClock(sf(), at);
    const lines = panelTimeHint({ value: '2026-12-18T15:40', basis: 'story', clock, now: at, name: 'Julian', place: '洛杉磯 / 舊金山' });
    expect(lines).toEqual([
      '故事裡 Julian 那邊現在是 2026/12/18 09:41（洛杉磯 / 舊金山）。',
      // 故事 15:40 ＝ 現實 14:59:17（故事快 43 秒），照整分寫 14:59；還有多久照眼睛看到的 09:41 → 15:40
      `照這格的時間，會在現實的 ${formatTaskTime(Date.UTC(2026, 11, 31, 6, 59))} 送出（你手機的時間，5 小時 59 分後）。`,
    ]);
  });

  it('照現實填：這格是手機的時間、多久後送出、送到時故事裡是幾點', async () => {
    const { panelTimeHint } = await import('./amsgScheduleClock');
    const clock = charScheduleClock(sf(), at);
    const value = panelInputValue(Date.UTC(2026, 11, 31, 6, 59), 'real', clock);
    expect(panelTimeHint({ value, basis: 'real', clock, now: at, name: 'Julian' })).toEqual([
      '這格照你手機的時間填，5 小時 59 分後送出。送到的時候，故事裡 Julian 那邊是 2026/12/18 15:40。',
    ]);
  });

  it('時間已經過了就直說；沒有地方就不寫括號', async () => {
    const { panelTimeHint } = await import('./amsgScheduleClock');
    const { formatTaskTime } = await import('./amsg2Tasks');
    const clock = charScheduleClock(sf(), at);
    const lines = panelTimeHint({ value: '2026-12-18T09:00', basis: 'story', clock, now: at, name: 'Julian' });
    expect(lines[0]).toBe('故事裡 Julian 那邊現在是 2026/12/18 09:41。');
    expect(lines[1]).toBe(`這個時間已經過了（現實的 ${formatTaskTime(Date.UTC(2026, 11, 31, 0, 19))}）。`);
  });

  it('時間停著多一句「從現在起過多久」', async () => {
    const { panelTimeHint } = await import('./amsgScheduleClock');
    const clock = charScheduleClock(story1931('frozen'), NOW);
    const lines = panelTimeHint({ value: '1931-12-04T23:00', basis: 'story', clock, now: NOW, name: 'Ren' });
    expect(lines[0]).toBe('故事裡 Ren 那邊現在是 1931/12/4 21:00。');
    expect(lines[1]).toContain('2 小時後');
    expect(lines[2]).toBe('故事的時間停著，照「從現在起過多久」排。');
  });
});

describe('中文名不留空格', () => {
  it('故事裡段司宴那邊', async () => {
    const { panelTimeHint } = await import('./amsgScheduleClock');
    const clock = charScheduleClock(story1931(), NOW);
    expect(panelTimeHint({ value: '1931-12-04T23:00', basis: 'story', clock, now: NOW, name: '段司宴' })[0])
      .toBe('故事裡段司宴那邊現在是 1931/12/4 21:00。');
  });
});
