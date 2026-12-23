/**
 * 日程舊資料搬家（2026-12-23，utils/scheduleStoryDay.ts）。
 *
 * 12/16～12/23 那版：主線私聊設了時間的角色，日程照**現實**的日子存、內容卻是照故事裡的日子寫的
 * （給模型看的「這天」換成了故事的日子）。改成照故事的日子存之後，那段時間寫的放在現實那天就對不上了。
 * 這裡把它們搬到當初寫的那天：
 * - 只看那版上線之後（`SCHEDULE_SHIFT_SHIPPED_AT`）、而且是現在這份時間設定之後（`anchorAt`）生成的
 *   ——之前的設定不知道是什麼，算不出來就不動
 * - 生成那一刻的時鐘：設定照現在的、跳轉只算那時已經跳過的
 * - 目標那天空著才搬；好幾天落在同一個故事日（時間停著）只搬最晚生成的那份，其他留在原地
 * - 新的（照故事的日子存的，`storyDay`）不碰
 * 每個角色在這台裝置上只做一次。
 */
import type { CharacterProfile, DailySchedule } from '../types';
import { isDefaultStoryTime, makeChatClock, type DateClock } from './dateStoryTime';
import { addDayKeys, scheduleStoryShift, scheduleUsesStoryDays } from './scheduleStoryDay';
import { resolveCharTimeZone } from './timezone';

/** 12/16 那版（PR #398）合進 dev 的時刻 */
export const SCHEDULE_SHIFT_SHIPPED_AT = Date.UTC(2026, 11, 16, 4, 36);
const DONE_KEY = 'soren_schedule_storyday_moved_v1';
/** 最早看到哪天的日程：那版上線前一天起 */
const SCAN_FROM = '2026-11-01';
const SCAN_TO = '2099-12-31';

/** 生成那一刻（at）的私聊時鐘：設定照現在的，跳轉只算那時已經跳過的 */
export const clockAsOf = (char: Pick<CharacterProfile, 'chatTime' | 'customTimezoneEnabled' | 'customTimezone'>, at: number): DateClock | null => {
    const time = char.chatTime;
    if (isDefaultStoryTime(time)) return null;
    const jumps = time!.jumps?.filter(j => j.at <= at);
    const view = { ...char, chatTime: { ...time!, jumps: jumps?.length ? jumps : undefined } } as CharacterProfile;
    const clock = makeChatClock(view, at);
    return clock && !clock.off ? clock : null;
};

export interface ScheduleMove { from: string; to: string }

/**
 * 純判斷：哪幾天要搬到哪天。storyDayOf 回這份當初寫的是故事裡哪天（不知道／不用搬回 null）。
 * 最晚生成的先挑；搬走的那天空出來，別份也能搬進去（多跑幾輪直到不動）。
 */
export const planScheduleMoves = (
    schedules: Array<Pick<DailySchedule, 'date' | 'generatedAt' | 'storyDay'>>,
    storyDayOf: (s: Pick<DailySchedule, 'date' | 'generatedAt'>) => string | null,
): ScheduleMove[] => {
    const taken = new Set(schedules.map(s => s.date));
    const wants = [...schedules]
        .filter(s => !s.storyDay)
        .map(s => ({ s, to: storyDayOf(s) }))
        .filter((w): w is { s: typeof w.s; to: string } => !!w.to && w.to !== w.s.date)
        .sort((a, b) => b.s.generatedAt - a.s.generatedAt);
    const moves: ScheduleMove[] = [];
    const moved = new Set<string>();
    for (let pass = 0, changed = true; changed && pass < wants.length + 1; pass++) {
        changed = false;
        for (const w of wants) {
            if (moved.has(w.s.date) || taken.has(w.to)) continue;
            taken.delete(w.s.date);
            taken.add(w.to);
            moved.add(w.s.date);
            moves.push({ from: w.s.date, to: w.to });
            changed = true;
        }
    }
    return moves;
};

/** 這份當初寫的是故事裡哪天（照生成那一刻的時鐘）；不在那版的範圍裡回 null */
export const shiftedStoryDayOf = (char: CharacterProfile, s: Pick<DailySchedule, 'date' | 'generatedAt'>): string | null => {
    if (!s.generatedAt || s.generatedAt < SCHEDULE_SHIFT_SHIPPED_AT) return null;
    if (s.generatedAt < (char.chatTime?.anchorAt ?? 0)) return null;
    const clock = clockAsOf(char, s.generatedAt);
    if (!clock) return null;
    const shift = scheduleStoryShift(clock, resolveCharTimeZone(char), s.date, s.generatedAt);
    return shift ? addDayKeys(s.date, shift) : null;
};

type DoneMap = Record<string, true>;
const readDone = (): DoneMap => { try { return JSON.parse(localStorage.getItem(DONE_KEY) || '{}') || {}; } catch { return {}; } };
const writeDone = (d: DoneMap) => { try { localStorage.setItem(DONE_KEY, JSON.stringify(d)); } catch { /* 存不了下次再做 */ } };

let running = false;

/** 搬一輪（OSContext 的日程 tick 開頭叫）：主線私聊設了時間、還沒搬過的角色各做一次 */
export const moveShiftedSchedulesOnce = async (chars: CharacterProfile[]): Promise<number> => {
    if (running) return 0;
    const done = readDone();
    const due = chars.filter(c => !done[c.id] && scheduleUsesStoryDays(c));
    if (!due.length) return 0;
    running = true;
    let total = 0;
    try {
        const { DB } = await import('./db');
        for (const c of due) {
            try {
                const list = await DB.getDailySchedulesInRange(c.id, SCAN_FROM, SCAN_TO);
                const moves = planScheduleMoves(list, s => shiftedStoryDayOf(c, s));
                const byDate = new Map(list.map(s => [s.date, s]));
                for (const m of moves) {
                    const s = byDate.get(m.from);
                    if (s) await DB.moveDailySchedule(s, m.to);
                }
                if (moves.length) console.log(`📅 [Schedule] ${c.name} 的 ${moves.length} 天日程搬到故事裡的日子：${moves.map(m => `${m.from}→${m.to}`).join('、')}`);
                total += moves.length;
                done[c.id] = true;
                writeDone(done);
            } catch (e) {
                console.warn(`📅 [Schedule] ${c.name} 的日程沒搬成（下次再試）`, e);
            }
        }
    } finally {
        running = false;
    }
    return total;
};
