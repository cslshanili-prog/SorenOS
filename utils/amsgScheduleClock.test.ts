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
