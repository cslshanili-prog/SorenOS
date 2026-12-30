import { describe, it, expect } from 'vitest';
import {
  type AmsgScheduleClock, fireScheduleClock, formatFireTimeShort, formatScheduleShort, scheduleClockShifts,
} from './amsgFirePack';
import {
  buildFireRenewTool, buildFireScheduleBlock, buildFireScheduleTool, buildSendAtExample,
  parseFireRenewSendAt, parseFireScheduleArgs, resolveSendAtMs, scheduleClockNote, wallClockIso,
} from './amsgFireSchedule';
import { buildFireTaskListBlock, formatTaskTime, formatTaskTimeFor } from './amsg2Tasks';
import type { ActiveMsg2TaskRecord, WorldTimeline } from '../types';

// 排程照故事的時鐘（2026-12-31，Liora：「不然玩過去式時間角色卡的人，2.0 基本是不能用的吧」）。
// 現實 2026-12-31 01:00Z＝台北 09:00；故事停在／走到 1931-12-04 21:00（台北）。
const NOW = Date.UTC(2026, 11, 31, 1, 0);
const TPE = 'Asia/Taipei';
const storyNow = Date.UTC(1931, 11, 4, 13, 0); // 1931-12-04 21:00 台北
const OFFSET = storyNow - NOW;
const STORY: AmsgScheduleClock = { tzId: TPE, storyOffsetMs: OFFSET };
const FROZEN: AmsgScheduleClock = { tzId: TPE, storyOffsetMs: OFFSET, storyFrozen: true };
const MIDDLE_EARTH: WorldTimeline = { epochLabel: '第三紀元 {年} 年', anchorReal: '2026-12-31', anchorWorld: '3019-03-25' };

const task = (over: Partial<ActiveMsg2TaskRecord>): ActiveMsg2TaskRecord => ({
  taskUuid: 'abcdef12-0000-0000-0000-000000000000',
  clientTaskId: 'c1',
  mode: 'auto',
  firstSendTime: new Date(NOW + 3 * 3600_000).toISOString(),
  recurrenceType: 'none',
  expirePolicy: 'expire',
  source: 'character',
  status: 'scheduled',
  createdAt: NOW,
  ...over,
} as ActiveMsg2TaskRecord);

describe('沒有故事、曆法時一字不差', () => {
  const PLAIN = { tzId: TPE };
  it('短格式、示例、解析、清單跟以前一樣', () => {
    expect(scheduleClockShifts(PLAIN)).toBe(false);
    expect(formatScheduleShort(NOW, PLAIN)).toBe(formatFireTimeShort(NOW, PLAIN));
    expect(buildSendAtExample(NOW, PLAIN)).toBe('2027-01-01T09:00:00');
    expect(resolveSendAtMs('2026-12-31T12:00:00', PLAIN)).toBe(Date.UTC(2026, 11, 31, 4, 0));
    expect(scheduleClockNote(PLAIN, NOW)).toBe('');
    const list = [task({})];
    expect(buildFireTaskListBlock(list, { nowMs: NOW, tzId: TPE, clock: PLAIN }))
      .toBe(buildFireTaskListBlock(list, { nowMs: NOW, tzId: TPE }));
  });

  it('工具說明不多那句', () => {
    const plain = JSON.stringify(buildFireScheduleTool({ nowMs: NOW, tz: PLAIN, abilities: { allowRecurring: true, allowForce: true } }));
    expect(plain).not.toContain('故事裡的時間');
    expect(buildFireScheduleBlock('text', { nowMs: NOW, tz: PLAIN })).not.toContain('故事裡的時間');
  });

  it('formatTaskTimeFor 給時區字串或跟現實一樣的鐘就是 formatTaskTime', () => {
    expect(formatTaskTimeFor(NOW, TPE)).toBe(formatTaskTime(NOW, TPE));
    expect(formatTaskTimeFor(NOW, undefined)).toBe(formatTaskTime(NOW));
    expect(formatTaskTimeFor(NOW, PLAIN)).toBe(formatTaskTime(NOW, TPE));
  });

  it('fire_pack 沒有時鐘、曆法 → 只有 tzId', () => {
    expect(fireScheduleClock({ tzId: TPE }, NOW)).toEqual({ tzId: TPE });
  });
});

describe('故事的時間（自定義、流動）', () => {
  it('示例和「現在」照故事寫', () => {
    expect(buildSendAtExample(NOW, STORY)).toBe('1931-12-05T21:00:00');
    expect(formatScheduleShort(NOW, STORY)).toBe('12月4日 21:00');
    expect(wallClockIso(NOW, STORY)).toBe('1931-12-04T21:00:00');
  });

  it('角色寫故事裡的明早九點 → 現實 12 小時後', () => {
    const real = resolveSendAtMs('1931-12-05T09:00:00', STORY);
    expect(real - NOW).toBe(12 * 3600_000);
    const parsed = parseFireScheduleArgs({ send_at: '1931-12-05T09:00:00' }, NOW, STORY) as { sendAt: string };
    expect(parsed.sendAt).toBe(new Date(NOW + 12 * 3600_000).toISOString());
  });

  it('寫成現實的日子會被當成很久以後（不再被當成過去打回）；寫故事裡的過去照樣打回，現在照故事說', () => {
    const past = parseFireScheduleArgs({ send_at: '1931-12-04T20:00:00' }, NOW, STORY) as { reason: string; message: string };
    expect(past.reason).toBe('send_at_too_soon');
    expect(past.message).toContain('12月4日 21:00');
  });

  it('續期也照故事讀', () => {
    const r = parseFireRenewSendAt('1931-12-05T09:00:00', NOW, STORY) as { sendAt: string };
    expect(r.sendAt).toBe(new Date(NOW + 12 * 3600_000).toISOString());
  });

  it('清單照故事寫', () => {
    const list = buildFireTaskListBlock([task({})], { nowMs: NOW, tzId: TPE, clock: STORY });
    expect(list).toContain('12月5日 00:00');
  });

  it('formatTaskTimeFor 寫故事的年份', () => {
    expect(formatTaskTimeFor(NOW + 12 * 3600_000, STORY)).toBe('1931/12/5 09:00');
  });

  it('工具說明和說明塊多一句照故事寫', () => {
    const note = scheduleClockNote(STORY, NOW);
    expect(note).toContain('1931-12-04 21:00');
    expect(note).toContain('不要寫現實的日期');
    const tool = JSON.stringify(buildFireScheduleTool({ nowMs: NOW, tz: STORY, abilities: { allowRecurring: false, allowForce: false } }));
    expect(tool).toContain('故事裡的時間');
    expect(tool).toContain('1931-12-05T21:00:00');
    expect(JSON.stringify(buildFireRenewTool({ nowMs: NOW, tz: STORY }))).toContain('1931-12-05T21:00:00');
    expect(buildFireScheduleBlock('text', { nowMs: NOW, tz: STORY })).toContain('故事裡的時間');
  });
});

describe('故事的時間停著', () => {
  it('照從現在起過多久排，說明講清楚', () => {
    expect(resolveSendAtMs('1931-12-05T00:00:00', FROZEN) - NOW).toBe(3 * 3600_000);
    const note = scheduleClockNote(FROZEN, NOW);
    expect(note).toContain('停在 1931-12-04 21:00');
    expect(note).toContain('從現在起過多久');
  });
});

describe('fire_pack 的時鐘換成排程的鐘', () => {
  it('流動：差＝故事的現在 − 現實的現在', () => {
    const c = fireScheduleClock({ tzId: TPE, clock: { base: storyNow - 3600_000, anchor: NOW - 3600_000, frozen: false, custom: true, note: '' } }, NOW);
    expect(c).toEqual({ tzId: TPE, storyOffsetMs: OFFSET });
  });
  it('停著：差隨現實變大，記 frozen', () => {
    const c = fireScheduleClock({ tzId: TPE, clock: { base: storyNow, anchor: NOW - 3600_000, frozen: true, custom: true, note: '' } }, NOW);
    expect(c).toEqual({ tzId: TPE, storyOffsetMs: OFFSET, storyFrozen: true });
  });
  it('架空曆法帶進來', () => {
    const c = fireScheduleClock({ tzId: TPE, timeline: MIDDLE_EARTH }, NOW);
    expect(c.timeline).toEqual(MIDDLE_EARTH);
    expect(scheduleClockShifts(c)).toBe(true);
  });
});

describe('架空曆法', () => {
  const ME: AmsgScheduleClock = { tzId: TPE, timeline: MIDDLE_EARTH };
  it('示例、現在、解析照世界的日子', () => {
    expect(buildSendAtExample(NOW, ME)).toBe('3019-03-26T09:00:00');
    expect(formatScheduleShort(NOW, ME)).toBe('3月25日 09:00');
    expect(resolveSendAtMs('3019-03-25T21:00:00', ME) - NOW).toBe(12 * 3600_000);
    expect(formatTaskTimeFor(NOW + 12 * 3600_000, ME)).toBe('3019/3/25 21:00');
  });

  it('年份寫法（民國）日子不換，不算跟現實不一樣', () => {
    const roc: AmsgScheduleClock = { tzId: TPE, timeline: { ...MIDDLE_EARTH, kind: 'era', eraStart: 1912 } };
    expect(scheduleClockShifts(roc)).toBe(false);
    expect(buildSendAtExample(NOW, roc)).toBe('2027-01-01T09:00:00');
  });
});
