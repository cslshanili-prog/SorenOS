/**
 * 排程照哪把鐘（瀏覽器這半邊；worker 那半在 amsgFirePack 的 fireScheduleClock）。
 *
 * 2026-12-31，Liora：「不然玩過去式時間角色卡的人，2.0 基本是不能用的吧」「世界自訂時間呢...要按照世界內的時間吧」。
 * 聊天設了自己的時間（自定義、靜止、跳轉過，或跟著世界的自定義時間），角色眼裡的「現在」是故事裡的那一刻；
 * 排程那幾塊——角色排的 send_at、排程現狀、工具回話、面板的時間框——都照這把鐘寫、照這把鐘讀，
 * 交給雲端之前才換回現實的時刻（`resolveSendAtMs`／`scheduleInputToRealIso`）。
 *
 * 聊天的時鐘一律照 makeChatClock（它讀 lineChatTime，世界的自定義時間也在裡面）；跟現實一樣時
 * 這裡給出的就是角色的時區字串，原本那幾段一字不差。
 */

import type { CharacterProfile } from '../types';
import { formatTaskTime, formatTaskTimeFor } from './amsg2Tasks';
import { type AmsgScheduleClock, scheduleClockShifts, scheduleRealMs, scheduleStoryMs } from './amsgFirePack';
import { makeChatClock } from './dateStoryTime';
import { flowElapsedText } from './timeModeEdit';
import { resolveCharTimeZone, wallClockToTimestamp } from './timezone';
import { calendarWallNow, isFictionalCalendar, resolveCharCalendar, worldWallClockToTimestamp } from './worldCalendar';

const deviceTz = (): string => Intl.DateTimeFormat().resolvedOptions().timeZone;

/**
 * 這條線此刻排程照的那把鐘：時區跟 fire_pack 的 tzId 同一個（角色的，沒有就設備的），
 * 差＝聊天時鐘的現在 − 現實的現在；時間關著（來源「關閉」）當成現實。
 */
export const charScheduleClock = (char: CharacterProfile, realNow = Date.now()): AmsgScheduleClock => {
  const tzId = resolveCharTimeZone(char) ?? deviceTz();
  const clock = makeChatClock(char, realNow);
  const live = clock && !clock.off ? clock : null;
  const offset = live ? live.now - realNow : 0;
  const timeline = resolveCharCalendar(char);
  return {
    tzId,
    ...(offset ? { storyOffsetMs: offset } : {}),
    ...(live?.frozen ? { storyFrozen: true } : {}),
    ...(timeline ? { timeline } : {}),
  };
};

/**
 * 給角色看的排程時間用哪個參照：跟現實不一樣時是那把鐘，一樣時是原本的角色時區（可能 undefined＝設備），
 * 交給 formatTaskTimeFor／buildAmsg2TaskContextText，沒設時間的角色一字不差。
 */
export const charScheduleTz = (char: CharacterProfile, realNow = Date.now()): AmsgScheduleClock | string | undefined => {
  const clock = charScheduleClock(char, realNow);
  return scheduleClockShifts(clock) ? clock : resolveCharTimeZone(char);
};

/** 這條線的排程跟現實不一樣（故事的時間、架空曆法）：面板的時間框改照故事寫 */
export const charScheduleShifts = (char: CharacterProfile, realNow = Date.now()): boolean =>
  scheduleClockShifts(charScheduleClock(char, realNow));

/** 現實時刻在這把鐘上的 datetime-local 值（`YYYY-MM-DDTHH:mm`） */
export const scheduleInputValue = (realMs: number, c: AmsgScheduleClock): string =>
  calendarWallNow(c.tzId, isFictionalCalendar(c.timeline) ? c.timeline : undefined, scheduleStoryMs(realMs, c));

/** 這把鐘上的 datetime-local 值 → 現實時刻（ms）；解析不出 NaN */
export const scheduleInputToRealMs = (value: string, c: AmsgScheduleClock): number => {
  const story = isFictionalCalendar(c.timeline)
    ? worldWallClockToTimestamp(value, c.tzId, c.timeline)
    : wallClockToTimestamp(value, c.tzId);
  return Number.isFinite(story) ? scheduleRealMs(story, c) : NaN;
};

/** 同上，給排程接口的絕對時刻（UTC ISO）；解析不出原樣返回，交給下游報錯 */
export const scheduleInputToRealIso = (value: string, c: AmsgScheduleClock): string => {
  const ms = scheduleInputToRealMs(value, c);
  return Number.isFinite(ms) ? new Date(ms).toISOString() : value;
};

// ─── 面板（ActiveMsg2SettingsModal）的時間框 ───

/** 面板上這條任務照哪把鐘填：故事的（聊天設了時間、世界架空）或現實的（你手機的鐘） */
export type ScheduleTimeBasis = 'story' | 'real';

const pad2 = (n: number) => String(n).padStart(2, '0');

/** 現實時刻在手機上的 datetime-local 值（`YYYY-MM-DDTHH:mm`） */
const deviceInputValue = (realMs: number): string => {
  const d = new Date(realMs);
  return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}T${pad2(d.getHours())}:${pad2(d.getMinutes())}`;
};

/** 現實時刻 → 面板時間框的值（照故事的鐘，或照手機） */
export const panelInputValue = (realMs: number, basis: ScheduleTimeBasis, c: AmsgScheduleClock): string =>
  basis === 'story' ? scheduleInputValue(realMs, c) : deviceInputValue(realMs);

/** 面板時間框的值 → 現實時刻（ms）；解析不出 NaN */
export const panelInputToRealMs = (value: string, basis: ScheduleTimeBasis, c: AmsgScheduleClock): number => {
  if (basis === 'story') return scheduleInputToRealMs(value, c);
  const ms = new Date(value).getTime();
  return Number.isFinite(ms) ? ms : NaN;
};

/**
 * 面板上新建／編輯一條時時間框預設照哪把鐘：編輯照那條自己記的（照故事排的照故事、其他照現實）；
 * 新建時這條線有故事的鐘就照故事。
 */
export const defaultPanelBasis = (
  shifts: boolean,
  editing?: { timeBasis?: 'story' } | null,
): ScheduleTimeBasis => {
  if (!shifts) return 'real';
  if (editing) return editing.timeBasis === 'story' ? 'story' : 'real';
  return 'story';
};

/**
 * 把現實時刻挪到「照 basis 那把鐘看是整分」的最近一刻。故事跟現實的差帶著零頭秒數，
 * 不挪的話每換一次寫法都往下截一分鐘（21:30 → 現實 → 21:29）。
 */
export const roundToBasisMinute = (realMs: number, basis: ScheduleTimeBasis, c: AmsgScheduleClock): number => {
  if (!Number.isFinite(realMs)) return realMs;
  const shown = basis === 'story' ? scheduleStoryMs(realMs, c) : realMs;
  return realMs + (Math.round(shown / 60_000) * 60_000 - shown);
};

/** 切換照哪把鐘填時，時間框裡那個時刻不變、只換寫法（落在那把鐘的整分）；舊值解析不出就原樣 */
export const switchPanelBasis = (
  value: string, from: ScheduleTimeBasis, to: ScheduleTimeBasis, c: AmsgScheduleClock,
): string => {
  if (from === to) return value;
  const real = panelInputToRealMs(value, from, c);
  return Number.isFinite(real) ? panelInputValue(roundToBasisMinute(real, to, c), to, c) : value;
};

/** 手機的時區（面板照現實排的重複任務照它推進） */
export const deviceTimeZone = deviceTz;

/**
 * 面板時間框底下那幾句（2026-12-31 第二版）。Liora 問「現實裡是 07:39」是不是送出的時間——
 * 舊寫法「故事裡現在是 X。現實裡是 Y（你手機的時間）。」兩句並排，讀起來像兩邊各報一個「現在」，
 * 其實 Y 是送出那一刻。改成分開寫：
 * - 照故事填：故事裡誰那邊現在幾點（哪裡）；照這格的時間，現實裡哪一刻送出（手機的時間，還有多久）
 * - 照現實填：這格照手機的時間填、還有多久送出；送到的時候故事裡是幾點
 *
 * 「還有多久」照那把鐘上看到的整分算：故事跟現實的差帶著零頭秒數，直接相減會跟眼睛算的差一分鐘。
 * `place` 是角色那邊的地方（架空曆法沒有）。
 */
export const panelTimeHint = (opts: {
  value: string;
  basis: ScheduleTimeBasis;
  clock: AmsgScheduleClock;
  now: number;
  name: string;
  place?: string;
}): string[] => {
  const { value, basis, clock: c, now } = opts;
  // 英文名前後留空格（故事裡 Julian 那邊），中文名直接接（故事裡段司宴那邊）
  const name = opts.name.trim();
  const who = `${/^[A-Za-z0-9]/.test(name) ? ' ' : ''}${name}${/[A-Za-z0-9.]$/.test(name) ? ' ' : ''}那邊`;
  const lines: string[] = [];
  if (basis === 'story') {
    lines.push(`故事裡${who}現在是 ${formatTaskTimeFor(now, c)}${opts.place ? `（${opts.place}）` : ''}。`);
  }
  const realMs = panelInputToRealMs(value, basis, c);
  if (Number.isFinite(realMs)) {
    const target = roundToBasisMinute(realMs, basis, c);
    const shownNow = basis === 'story' ? scheduleStoryMs(now, c) : now;
    const nowMinute = now - (shownNow - Math.floor(shownNow / 60_000) * 60_000);
    const diff = target - nowMinute;
    const until = diff > 0 ? (flowElapsedText(diff) || '不到 1 分鐘') : '';
    if (basis === 'story') {
      const realText = formatTaskTime(roundToBasisMinute(realMs, 'real', c));
      lines.push(until
        ? `照這格的時間，會在現實的 ${realText} 送出（你手機的時間，${until}後）。`
        : `這個時間已經過了（現實的 ${realText}）。`);
    } else {
      const storyText = formatTaskTimeFor(roundToBasisMinute(realMs, 'story', c), c);
      lines.push(until
        ? `這格照你手機的時間填，${until}後送出。送到的時候，故事裡${who}是 ${storyText}。`
        : '這個時間已經過了。');
    }
  }
  if (basis === 'story' && c.storyFrozen) lines.push('故事的時間停著，照「從現在起過多久」排。');
  return lines;
};
