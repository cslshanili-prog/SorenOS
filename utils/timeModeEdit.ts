/**
 * 時間設定那幾格怎麼改（2026-12-27，網友回報看不懂：輸入框是最早填的起點，底下「現在是」才是實際的時間；
 * Liora 實測切「靜止 → 流動」時間會被打回舊起點，跳過的三十幾次全白跳）。
 *
 * 定案：欄位只顯示一個時間＝這一刻故事裡是幾點（連同跳轉、流動），任何改動都是「從現在起」：
 * - 改「現在是」＝從現在起改成填的時間
 * - 切流動／靜止＝從現在的時間接著走
 * - 切到自定義＝從現在的時間開始；切回真實＝從現在起跟著現實（停著就停在現實的現在）
 *
 * 之前的訊息照原本的時間：設定頁的改動不動起點（source／flow／customStart／anchorAt），
 * 而是在 jumps 加一段（`kind: 'setting'`，回到現實的是 `kind: 'real'`），跟時間跳轉同一套分段（utils/timeJump.ts）。
 * 這次打開設定之後改出來的段（`keepJumpIds` 以外的）再改就併成一筆，來回切不會留一串紀錄、切回原樣就不留。
 *
 * 例外：
 * - 下一場見面的範本（`template`，還沒開始、沒有以前的訊息）照舊直接改起點，開場時才從開場那刻起算
 * - 見面的「關閉」（沒有時間）照舊改起點；從關閉打開時從那一刻起照新的設定
 *
 * 以前的也照故事時間往前推（2027-01-01，Liora：聊了一陣子才設自訂時間，之前聊的還照現實那天記進記憶）：
 * 第一段（不是切回現實的）可以帶 `backfill`，比它早、原本還照現實的訊息改照那段往前推（`backfillOption`／`setBackfill`）。
 * 是旗標不是改起點，隨時能關掉；只在那段之前原本照現實（或世界剛設時間、起點就是現實那刻）時給。
 *
 * 畫面在 components/common/TimeModeFields.tsx（私聊、見面、群聊、角色私聊、世界共用）。
 */

import type { DateStoryTime, StoryTimeJump, WorldTimeline } from '../types';
import { clockFromTime } from './dateStoryTime';
import { activeJump, jumpsOf, newJumpId, withJump } from './timeJump';
import { calendarWallNow, worldWallClockToTimestamp } from './worldCalendar';

export type TimeModeSource = DateStoryTime['source'];
export type TimeModeFlow = DateStoryTime['flow'];

/** 欄位現在顯示的樣子 */
export interface TimeModeView {
    source: TimeModeSource;
    flow: TimeModeFlow;
    /** 這一刻故事裡是幾點（範本：下一場從幾點開始） */
    now: number;
}

export interface TimeEditContext {
    tz?: string;
    timeline?: WorldTimeline;
    /** 改的那一刻（現實） */
    realNow: number;
    /** 這次打開設定之前就有的紀錄：之後在設定裡改出來的段再改就併成一筆。沒給＝都留著 */
    keepJumpIds?: readonly string[];
    /** 下一場見面的範本：沒有以前的訊息，直接改起點 */
    template?: boolean;
    /**
     * 「現在是」那格照哪個時區填、照哪個時區顯示（好幾個人的見面在同一個地方、設了那邊的時區，utils/meetingPlace.ts）。
     * 存的設定照舊照 tz（主角那條線）解讀；沒給＝照 tz。範本不看
     */
    fieldTz?: string;
}

/** 欄位照哪個時區：範本的起點照主角那邊存，不換 */
export const fieldTzOf = (ctx: Pick<TimeEditContext, 'tz' | 'fieldTz' | 'template'>): string | undefined =>
    ctx.template ? ctx.tz : (ctx.fieldTz ?? ctx.tz);

/** 在時間設定那幾格改出來的段（不是跳轉） */
export const isSettingSegment = (j: Pick<StoryTimeJump, 'kind'>): boolean => j.kind === 'setting' || j.kind === 'real';

/** 時間跳轉那邊算「跳過幾次」：設定頁改的段不算 */
export const jumpCount = (time: DateStoryTime | null | undefined): number => jumpsOf(time).filter(j => !isSettingSegment(j)).length;

/** 「現在是」那一格的字（datetime-local 的格式，照角色時區與世界曆法） */
export const nowFieldText = (now: number, tz?: string, timeline?: WorldTimeline): string => calendarWallNow(tz, timeline, now);

const REAL_FLOWING: DateStoryTime = { source: 'real', flow: 'flowing' };
const MINUTE = 60_000;

/** 範本（下一場）從幾點開始 */
const templateStart = (value: DateStoryTime, ctx: TimeEditContext): number => {
    if (value.source !== 'custom' || !value.customStart) return ctx.realNow;
    const at = worldWallClockToTimestamp(value.customStart, ctx.tz, ctx.timeline);
    return Number.isFinite(at) ? at : ctx.realNow;
};

/** 欄位現在顯示什麼：照這一刻那一段（跳過的、改過的都算進去） */
export const timeModeView = (value: DateStoryTime | null | undefined, ctx: TimeEditContext): TimeModeView => {
    const time = value ?? REAL_FLOWING;
    if (ctx.template) return { source: time.source, flow: time.flow, now: templateStart(time, ctx) };
    if (time.source === 'off') return { source: 'off', flow: time.flow, now: ctx.realNow };
    const clock = clockFromTime(time, ctx.tz, ctx.realNow, undefined, ctx.timeline);
    if (!clock) return { source: 'real', flow: 'flowing', now: ctx.realNow };
    return { source: clock.custom ? 'custom' : 'real', flow: clock.frozen ? 'frozen' : 'flowing', now: clock.now };
};

/**
 * 流動中的那一段從哪裡開始（2026-12-30，Liora：自定義掛流動，過了幾天看不出現在走到幾點）：
 * 「現在是」那格本來就跟著走，但看起來像當初填的值；底下多一行「從 X 起已經走了多久」。
 * 自定義＋流動才有；範本（還沒開始）、靜止、照現實回 null。
 * `since`＝這一段開始的現實時刻（上次在設定裡改、或跳轉的那一刻），`from`＝那一刻故事裡的時間。
 */
export interface FlowSince { from: number; since: number }
export const flowSince = (value: DateStoryTime | null | undefined, ctx: TimeEditContext): FlowSince | null => {
    if (ctx.template || !value) return null;
    const view = timeModeView(value, ctx);
    if (view.source !== 'custom' || view.flow !== 'flowing') return null;
    const seg = activeJump(value, ctx.realNow);
    const since = Math.min(ctx.realNow, seg ? seg.at : (value.anchorAt ?? ctx.realNow));
    // 流動的那段故事時間跟現實一起走：照欄位現在的時間往回推，兩邊一定對得上
    return { from: view.now - (ctx.realNow - since), since };
};

/** 走了多久（給人看）：不到一分鐘回空字串 */
export const flowElapsedText = (ms: number): string => {
    const min = Math.floor(ms / 60_000);
    if (min < 1) return '';
    const d = Math.floor(min / 1440);
    const h = Math.floor((min % 1440) / 60);
    const m = min % 60;
    if (d) return h ? `${d} 天 ${h} 小時` : `${d} 天`;
    if (h) return m ? `${h} 小時 ${m} 分` : `${h} 小時`;
    return `${m} 分鐘`;
};

/**
 * 一份時間設定照現在的樣子抄成下一場的範本（見面跟著私聊、下一場還沒自己設時用）：
 * 真實照真實；自定義的從這一刻故事裡的時間起。沒有起算點、沒有紀錄。
 */
export const templateFromTime = (value: DateStoryTime | null | undefined, ctx: Omit<TimeEditContext, 'template'>): DateStoryTime | undefined => {
    if (!value) return undefined;
    if (value.source === 'off') return { source: 'off', flow: value.flow };
    const view = timeModeView(value, { ...ctx, template: false });
    if (view.source === 'custom') return { source: 'custom', flow: view.flow, customStart: nowFieldText(view.now, ctx.tz, ctx.timeline) };
    return view.flow === 'frozen' ? { source: 'real', flow: 'frozen' } : undefined;
};

/**
 * 第一段之前原本是不是照現實：真實＋流動；或自定義＋流動、起點就是那一刻的現實（世界剛設時間時就是這樣存的，
 * utils/worldTime.ts），自定義沒填也當真實。真實＋靜止、自定義填了別的時間＝那段本來就是故事的時間，不給往前推
 */
const baseFollowsReality = (time: DateStoryTime, ctx: Pick<TimeEditContext, 'tz' | 'timeline'>): boolean => {
    if (time.flow === 'frozen') return false;
    if (time.source === 'real') return true;
    if (time.source !== 'custom') return false;
    if (!time.customStart) return true;
    if (time.anchorAt === undefined) return false;
    const start = worldWallClockToTimestamp(time.customStart, ctx.tz, ctx.timeline);
    return Number.isFinite(start) && Math.abs(start - time.anchorAt) < 2 * MINUTE;
};

/** 「以前的也照故事時間往前推」那一格：哪一段、開著沒 */
export interface BackfillOption {
    /** 第一段：比它早的訊息（現實的 jump.at 以前）就是會被往前推的那些 */
    jump: StoryTimeJump;
    on: boolean;
}

/**
 * 給不給「以前的也照故事時間往前推」：有第一段、它不是切回現實的、它之前原本照現實（已經開著的照樣給，才關得掉）。
 * 範本（下一場還沒開始）、時間關閉不給。
 */
export const backfillOption = (value: DateStoryTime | null | undefined, ctx: TimeEditContext): BackfillOption | null => {
    if (!value || ctx.template || value.source === 'off') return null;
    const first = jumpsOf(value)[0];
    if (!first || first.kind === 'real') return null;
    if (!first.backfill && !baseFollowsReality(value, ctx)) return null;
    return { jump: first, on: !!first.backfill };
};

/** 開／關「以前的也照故事時間往前推」（只動第一段的旗標）；沒有第一段或沒變回 null */
export const setBackfill = (value: DateStoryTime | undefined, on: boolean): DateStoryTime | null => {
    const all = jumpsOf(value);
    if (!value || !all.length || !!all[0].backfill === on) return null;
    const [first, ...rest] = all;
    const { backfill: _old, ...plain } = first;
    return { ...value, jumps: [on ? { ...plain, backfill: true } : plain, ...rest] };
};

/** 這段往前推之後，某個現實時刻在故事裡是幾點（畫面上舉例用） */
export const backfillStoryAt = (jump: StoryTimeJump, realMs: number): number => (jump.frozen ? jump.to : jump.to + (realMs - jump.at));

/** 拿掉這次打開設定之後改出來的段（還沒人看過，再改就併成一筆） */
const withoutDraftSegments = (value: DateStoryTime | undefined, keep: readonly string[] | undefined): DateStoryTime | undefined => {
    if (!value || !keep) return value;
    const kept = new Set(keep);
    const all = jumpsOf(value);
    const rest = all.filter(j => !isSettingSegment(j) || kept.has(j.id));
    if (rest.length === all.length) return value;
    const { jumps: _old, ...plain } = value;
    return rest.length ? { ...plain, jumps: rest } : plain;
};

interface Target { source: 'real' | 'custom'; flow: TimeModeFlow; to: number }

/** 從現在起變成 target：在後面加一段（跟現在一樣就不加） */
const appendSegment = (value: DateStoryTime | undefined, target: Target, ctx: TimeEditContext): DateStoryTime | undefined => {
    const base = withoutDraftSegments(value, ctx.keepJumpIds);
    const prev = timeModeView(base, ctx);
    // 跟原樣一樣（照欄位顯示到分鐘比：流動了幾秒又切回靜止，不留一筆）
    const sameMinute = nowFieldText(prev.now, fieldTzOf(ctx), ctx.timeline) === nowFieldText(target.to, fieldTzOf(ctx), ctx.timeline);
    if (prev.source === target.source && prev.flow === target.flow && sameMinute) return base;
    // 這次打開才改出來的第一段勾了「以前的也往前推」，再改一次時換成新的這段，勾選跟著過來
    const carryBackfill = target.source === 'custom' && !!jumpsOf(value)[0]?.backfill && !jumpsOf(base).length;
    const jump: StoryTimeJump = {
        id: newJumpId(), at: ctx.realNow, from: prev.now, to: target.to,
        frozen: target.flow === 'frozen', by: 'user', kind: target.source === 'real' ? 'real' : 'setting',
        ...(carryBackfill ? { backfill: true } : {}),
    };
    return withJump(base, jump);
};

/** 從關閉打開：沒有時間的那段不用留，從這一刻起照新的設定 */
const reopenFromOff = (value: DateStoryTime, source: 'real' | 'custom', ctx: TimeEditContext): DateStoryTime => {
    const { customStart: _start, ...rest } = value;
    return source === 'custom'
        ? { ...rest, source, customStart: nowFieldText(ctx.realNow, ctx.tz, ctx.timeline), anchorAt: ctx.realNow }
        : { ...rest, source, anchorAt: ctx.realNow };
};

/** 換來源；跟現在顯示的一樣回 null（不用存）。回 undefined＝回到預設（真實＋流動、沒有紀錄） */
export const editTimeSource = (value: DateStoryTime | undefined, source: TimeModeSource, ctx: TimeEditContext): DateStoryTime | undefined | null => {
    const view = timeModeView(value, ctx);
    if (source === view.source) return null;
    const time = value ?? REAL_FLOWING;
    if (ctx.template) {
        const { customStart: _start, anchorAt: _anchor, jumps: _jumps, ...rest } = time;
        return source === 'custom' ? { ...rest, source, customStart: nowFieldText(view.now, ctx.tz, ctx.timeline) } : { ...rest, source };
    }
    if (source === 'off') return { ...time, source: 'off', anchorAt: ctx.realNow };
    if (view.source === 'off') return reopenFromOff(time, source, ctx);
    if (source === 'custom') return appendSegment(value, { source: 'custom', flow: view.flow, to: view.now }, ctx);
    return appendSegment(value, { source: 'real', flow: view.flow, to: ctx.realNow }, ctx);
};

/** 換流動／靜止：從現在的時間接著走（真實的：流動跟著現實、靜止停在現實的現在） */
export const editTimeFlow = (value: DateStoryTime | undefined, flow: TimeModeFlow, ctx: TimeEditContext): DateStoryTime | undefined | null => {
    const view = timeModeView(value, ctx);
    if (flow === view.flow) return null;
    const time = value ?? REAL_FLOWING;
    if (ctx.template || view.source === 'off') return { ...time, flow };
    if (view.source === 'real') return appendSegment(value, { source: 'real', flow, to: ctx.realNow }, ctx);
    return appendSegment(value, { source: 'custom', flow, to: view.now }, ctx);
};

/** 「現在是」改成填的時間（從現在起）；沒填、填壞了或跟現在一樣回 null */
export const editTimeNow = (value: DateStoryTime | undefined, typed: string, ctx: TimeEditContext): DateStoryTime | undefined | null => {
    const text = typed.trim();
    const view = timeModeView(value, ctx);
    if (!text || text === nowFieldText(view.now, fieldTzOf(ctx), ctx.timeline)) return null;
    const to = worldWallClockToTimestamp(text, fieldTzOf(ctx), ctx.timeline);
    if (!Number.isFinite(to)) return null;
    const time = value ?? REAL_FLOWING;
    if (ctx.template) {
        const { anchorAt: _anchor, jumps: _jumps, ...rest } = time;
        return { ...rest, source: 'custom', customStart: text };
    }
    if (view.source === 'off') return null;
    return appendSegment(value, { source: 'custom', flow: view.flow, to }, ctx);
};
