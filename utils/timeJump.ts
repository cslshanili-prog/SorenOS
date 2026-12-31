/**
 * 時間跳轉（plans/time-jump.md）：故事裡的時間往前（或你手動往回）跳一段，之前的記錄留在原本的時間。
 *
 * 一份時間設定（DateStoryTime）多一串 jumps：從現實的 at 那一刻起，故事裡變成 to；
 * 靜止的就停在 to，流動的從 to 跟著現實往下走。之後在設定頁改時間（anchorAt 晚於某次跳轉）就照新的設定，
 * 那次跳轉只管它到設定改之前那段。
 *
 * 這個檔只放純邏輯（時鐘分段、跳到哪、標籤解析、提示詞那句）；存到哪、撤回在 utils/timeJumpRun.ts。
 */

import type { DateStoryTime, StoryTimeJump, WorldTimeline } from '../types';
import { calendarWallNow, worldWallClockToTimestamp } from './worldCalendar';

const MINUTE = 60_000;
const DAY = 24 * 60 * MINUTE;
/** AI 一次最多往前跳多遠（寫錯年份之類的不收） */
export const AI_JUMP_MAX_MS = 3 * 365 * DAY;

const validJump = (j: StoryTimeJump | null | undefined): j is StoryTimeJump =>
    !!j && Number.isFinite(j.at) && Number.isFinite(j.to);

/** 照現實時刻排好的跳轉 */
export const jumpsOf = (time: Pick<DateStoryTime, 'jumps'> | null | undefined): StoryTimeJump[] =>
    (time?.jumps ?? []).filter(validJump).slice().sort((a, b) => a.at - b.at);

export const hasJumps = (time: Pick<DateStoryTime, 'jumps'> | null | undefined): boolean => jumpsOf(time).length > 0;

/** 一段的時鐘：靜止停在 to，流動從 to 跟著現實走（往前推也是同一條線） */
const segmentAt = (jump: StoryTimeJump, realMs: number): number => (jump.frozen ? jump.to : jump.to + (realMs - jump.at));

/**
 * 把跳轉疊到原本的時鐘上：realMs 落在哪一次跳轉之後，就照那次跳到的時刻算；
 * 設定在那次跳轉之後改過（anchorAt 比較晚、realMs 也過了 anchorAt），照新的設定。
 * 第一段帶 `backfill`（以前的也照這段往前推，utils/timeModeEdit.ts）時，比它早的也照那一段。
 */
export const segmentedMap = (
    base: (realMs: number) => number,
    anchorAt: number | undefined,
    jumps: StoryTimeJump[],
) => (realMs: number): number => {
    let pick: StoryTimeJump | undefined;
    for (const jump of jumps) {
        if (jump.at <= realMs) pick = jump;
        else break;
    }
    if (!pick) return jumps[0]?.backfill && jumps[0].kind !== 'real' ? segmentAt(jumps[0], realMs) : base(realMs);
    if (anchorAt !== undefined && anchorAt > pick.at && anchorAt <= realMs) return base(realMs);
    return segmentAt(pick, realMs);
};

/**
 * 這一刻落在哪一次跳轉之後（設定在那次跳轉之後又改過就不算）；跟 segmentedMap 同一套分段。
 * 時鐘的靜止／流動、是不是故事裡的時間（utils/dateStoryTime.ts）和設定頁顯示（utils/timeModeEdit.ts）都照它。
 */
export const activeJump = (time: Pick<DateStoryTime, 'jumps' | 'anchorAt'> | null | undefined, realNow: number): StoryTimeJump | undefined => {
    let pick: StoryTimeJump | undefined;
    for (const jump of jumpsOf(time)) {
        if (jump.at <= realNow) pick = jump;
        else break;
    }
    if (!pick) return undefined;
    const anchorAt = time?.anchorAt;
    if (anchorAt !== undefined && anchorAt > pick.at && anchorAt <= realNow) return undefined;
    return pick;
};

/** 加一次跳轉；沒有設定時（照現實走）先當成真實＋流動 */
export const withJump = (time: DateStoryTime | undefined, jump: StoryTimeJump): DateStoryTime => {
    const base: DateStoryTime = time ?? { source: 'real', flow: 'flowing' };
    return { ...base, jumps: [...jumpsOf(base), jump] };
};

/** 拿掉一次跳轉（沒有剩下的就連 jumps 一起拿掉） */
export const withoutJump = (time: DateStoryTime | undefined, jumpId: string): DateStoryTime | undefined => {
    if (!time) return time;
    const rest = jumpsOf(time).filter(j => j.id !== jumpId);
    const { jumps: _old, ...plain } = time;
    return rest.length ? { ...plain, jumps: rest } : plain;
};

/** 拿掉某段訊息帶來的跳轉（重新生成、刪掉那段時） */
export const jumpsForMessages = (time: DateStoryTime | undefined, messageIds: Iterable<number>): StoryTimeJump[] => {
    const ids = new Set(messageIds);
    return jumpsOf(time).filter(j => j.messageId !== undefined && ids.has(j.messageId));
};

export const newJumpId = (): string => `tj_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`;

// ── 跳到哪 ──

export type JumpSpec =
    | { kind: 'add'; minutes: number }
    | { kind: 'nextDay'; hour: number; minute: number }
    | { kind: 'at'; wall: string };

const pad = (n: number) => String(n).padStart(2, '0');

/** 照故事裡現在的時刻算出跳到哪（絕對時間戳）；算不出來回 NaN */
export const jumpTarget = (storyNow: number, spec: JumpSpec, tz?: string, timeline?: WorldTimeline): number => {
    if (spec.kind === 'add') return Number.isFinite(spec.minutes) ? storyNow + spec.minutes * MINUTE : NaN;
    if (spec.kind === 'nextDay') {
        const day = calendarWallNow(tz, timeline, storyNow + DAY).slice(0, 10);
        return worldWallClockToTimestamp(`${day}T${pad(spec.hour)}:${pad(spec.minute)}`, tz, timeline);
    }
    return worldWallClockToTimestamp(spec.wall, tz, timeline);
};

const UNIT_MINUTES: Array<[RegExp, number]> = [
    [/^(分鐘|分钟|分|min|mins|minutes?|m)$/i, 1],
    [/^(小時|小时|個小時|个小时|鐘頭|钟头|時|h|hrs?|hours?)$/i, 60],
    [/^(天|日|d|days?)$/i, 24 * 60],
    [/^(週|周|星期|禮拜|礼拜|w|weeks?)$/i, 7 * 24 * 60],
];

const DAYPART_HOUR: Record<string, number> = {
    凌晨: 3, 清晨: 6, 早上: 8, 早晨: 8, 上午: 9, 中午: 12, 下午: 15, 傍晚: 18, 晚上: 20, 夜裡: 22, 夜里: 22, 深夜: 23,
};

/** 標籤裡那段字 → 要怎麼跳；看不懂回 null */
export const parseJumpSpec = (raw: string): JumpSpec | null => {
    const text = raw.trim().replace(/[：]/g, ':').replace(/\s+/g, ' ');
    if (!text) return null;

    const abs = /^(-?\d{1,6})[-/年](\d{1,2})[-/月](\d{1,2})日?[ T]?(\d{1,2})[:點点時时](\d{1,2})?分?$/.exec(text);
    if (abs) {
        const [, y, mo, d, h, mi] = abs;
        const hour = Number(h);
        const minute = Number(mi ?? 0);
        if (hour > 23 || minute > 59 || Number(mo) < 1 || Number(mo) > 12 || Number(d) < 1 || Number(d) > 31) return null;
        return { kind: 'at', wall: `${y}-${pad(Number(mo))}-${pad(Number(d))}T${pad(hour)}:${pad(minute)}` };
    }

    const next = /^(隔天|明天|第二天|翌日|次日|隔日|tomorrow)\s*(凌晨|清晨|早上|早晨|上午|中午|下午|傍晚|晚上|夜裡|夜里|深夜)?\s*(\d{1,2})?(?:[:點点時时](\d{1,2})?分?)?$/i.exec(text);
    if (next) {
        const [, , part, h, mi] = next;
        let hour = h !== undefined ? Number(h) : part ? DAYPART_HOUR[part] : 8;
        if (h !== undefined && part && ['下午', '傍晚', '晚上', '夜裡', '夜里', '深夜'].includes(part) && hour < 12) hour += 12;
        const minute = mi !== undefined ? Number(mi) : 0;
        if (hour > 23 || minute > 59) return null;
        return { kind: 'nextDay', hour, minute };
    }

    const rel = text.replace(/^\+\s*/, '').replace(/\s*(以後|之後|后|後|later)$/i, '');
    const pairs = [...rel.matchAll(/(\d+(?:\.\d+)?)\s*([^\d\s.]+)/g)];
    if (pairs.length && pairs.map(p => p[0]).join('').replace(/\s/g, '') === rel.replace(/\s/g, '')) {
        let minutes = 0;
        for (const [, num, unitRaw] of pairs) {
            const unit = unitRaw.replace(/(半)$/, '');
            const hit = UNIT_MINUTES.find(([re]) => re.test(unit));
            if (!hit) return null;
            minutes += Number(num) * hit[1] + (unitRaw.endsWith('半') && hit[1] >= 60 ? hit[1] / 2 : 0);
        }
        return minutes > 0 ? { kind: 'add', minutes: Math.round(minutes) } : null;
    }
    return null;
};

// ── AI 的標籤 [[時間|…]] ──

const TAG_RE = /\[\[\s*(?:時間|时间|TIME|time)\s*[|｜:：]\s*([^\]\n]{1,40}?)\s*\]\]/g;

/** 剝掉標籤，交出裡面寫的（照出現順序） */
export const extractTimeJumpTags = (text: string): { cleaned: string; raws: string[] } => {
    const raws: string[] = [];
    const cleaned = text.replace(TAG_RE, (_m, raw: string) => { raws.push(raw); return ''; })
        .replace(/[ \t]+\n/g, '\n').replace(/\n{3,}/g, '\n\n').trim();
    return { cleaned: raws.length ? cleaned : text, raws };
};

/** 只剝不收（顯示、歷史裡漏網的） */
export const stripTimeJumpTags = (text: string): string => (text.includes('[[') ? extractTimeJumpTags(text).cleaned : text);

/**
 * AI 這段寫的幾個標籤 → 最後跳到哪；只收往前跳、不超過三年的，一個都不收回 null。
 * 好幾個就依序接著算（「+1天」再「+3小時」），取最後落在哪。
 */
export const aiJumpTarget = (raws: string[], storyNow: number, tz?: string, timeline?: WorldTimeline): number | null => {
    let cursor = storyNow;
    let moved = false;
    for (const raw of raws) {
        const spec = parseJumpSpec(raw);
        if (!spec) continue;
        const target = jumpTarget(cursor, spec, tz, timeline);
        if (!Number.isFinite(target) || target <= cursor + MINUTE / 2 || target - storyNow > AI_JUMP_MAX_MS) continue;
        cursor = target;
        moved = true;
    }
    return moved ? cursor : null;
};

/** 教 AI 的那句（見面內建規則、自訂預設、劇情；時間關著不帶） */
export const TIME_JUMP_RULE = '時間跳轉：這一段讓故事裡的時間往前跳了（你寫到「三小時後」「隔天早上」，或對方那句已經跳過一段時間）時，在這段最後單獨一行寫 [[時間|跳到的時刻]]，時刻照上面故事裡的日期寫成 YYYY-MM-DD HH:mm，或寫過了多久，例如 [[時間|+3小時]]、[[時間|+1天]]、[[時間|隔天 08:00]]。時間沒有往前跳就不要寫；回憶、做夢、說以後要做的事都不算。';

/** 快捷鍵 */
export const QUICK_JUMPS: ReadonlyArray<{ label: string; spec: JumpSpec }> = [
    { label: '+30 分鐘', spec: { kind: 'add', minutes: 30 } },
    { label: '+1 小時', spec: { kind: 'add', minutes: 60 } },
    { label: '+3 小時', spec: { kind: 'add', minutes: 180 } },
    { label: '隔天早上', spec: { kind: 'nextDay', hour: 8, minute: 0 } },
    { label: '+1 天', spec: { kind: 'add', minutes: 24 * 60 } },
    { label: '+1 週', spec: { kind: 'add', minutes: 7 * 24 * 60 } },
];
