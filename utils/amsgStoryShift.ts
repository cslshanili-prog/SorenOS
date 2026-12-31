/**
 * 跳時間之後，照故事排的主動消息跟著挪（2026-12-31，時間收尾 b；plans/todo.md 主動消息 2.0 那段）。
 *
 * 照故事排的任務（timeBasis 'story'：角色在故事的鐘上排的、你在面板選「照故事時間」排的）存的是現實的那一刻，
 * 排的時候順手記下這條線的鐘（storyAnchor：現實 realAt 時故事是 storyAt、停著沒有）。之後不管是跳時間、
 * 改「現在是」、切流動／靜止、世界改了自定義時間，只要拿現在的鐘跟「沒動的話現在該是幾點」比，就知道故事
 * 往前（正）或往後（負）挪了多少，那一刻在現實裡就跟著提早或延後同樣多：
 *
 * - 一次性：挪過去還排得上（離現在至少 STORY_SHIFT_LEAD_MS、不超過一年）就重排；挪到已經過了的（往前跳過了
 *   那一刻）——到點必發的（fixed、force）馬上送，其他的收起來（storySkipped，雲端那條取消），時間倒回來、
 *   那一刻又排得上就再排一次（重擲見面那一輪撤回跳轉就是這樣），48 小時沒回來就出清單；挪到一年以後的同樣收起來；
 * - 每天／每週：照故事那個鐘點挪，挪完落在離現在最近的下一次（跳了整天整週的倍數就不用動）；
 * - 快到點（STORY_SHIFT_FIRING_MS 內）的那條不碰，免得雲端已經在送了又被換掉；
 * - 差不到一分鐘的不算（故事從整分開始、按下去那刻手機在第幾十秒的那點零頭）。
 *
 * 純邏輯；照計畫打雲端、寫回任務清單在 utils/amsgStoryShiftRun.ts。
 */
import type { ActiveMsg2TaskRecord } from '../types';
import { recurrencePeriodMs } from './amsg2ExpireGuard';
import { currentOccurrenceMs } from './amsg2Tasks';
import { type AmsgScheduleClock, scheduleAnchorOf } from './amsgFirePack';

type StoryAnchor = NonNullable<ActiveMsg2TaskRecord['storyAnchor']>;

/** 挪完至少要離現在這麼遠才交給雲端（服務端要求 ≥ 60 秒，再留打包上傳的時間；跟延遲回覆交雲端同一個數） */
export const STORY_SHIFT_LEAD_MS = 150_000;
/** 離到點不到這麼久的不碰（雲端可能已經在送了）；比交雲端的提前量短，馬上送的那條撤回時才還來得及挪回去 */
export const STORY_SHIFT_FIRING_MS = 75_000;
/** 差不到這麼多不算挪了 */
export const STORY_SHIFT_MIN_DRIFT_MS = 60_000;
/** 一次性的挪到這麼遠以後就不排了（切成架空的年代、倒回好幾十年那種），先收起來 */
export const STORY_SHIFT_MAX_AHEAD_MS = 366 * 24 * 3600_000;
/** 收起來的留多久等時間倒回來 */
export const STORY_SKIP_KEEP_MS = 48 * 3600_000;

/** 這條線此刻的鐘記成錨點（排程時記的、挪完重記的都是這一份） */
export const anchorNow = (clock: AmsgScheduleClock, realNow: number): StoryAnchor => scheduleAnchorOf(clock, realNow);

/**
 * 從錨點到現在，故事被挪了多少（正＝往前跳、負＝往後倒）。錨點那時候停著，「沒動的話」故事現在還是 storyAt；
 * 流動的話是 storyAt 加上過了的現實時間。切流動／靜止那一刻照偵測到的時候算（頁面開著時是幾秒內）
 */
export const storyDriftMs = (anchor: StoryAnchor, clock: AmsgScheduleClock, realNow: number): number => {
    const expected = anchor.frozen ? anchor.storyAt : anchor.storyAt + (realNow - anchor.realAt);
    const actual = realNow + (clock.storyOffsetMs ?? 0);
    return actual - expected;
};

/** 這條要不要照故事挪：照故事排的、還排著或收起來的、沒有錯誤記號的 */
export const followsStoryClock = (task: ActiveMsg2TaskRecord): boolean =>
    task.timeBasis === 'story' && task.status === 'scheduled' && !task.lastError;

/** 一次性任務被跳過的那一刻要不要照送（fixed 恆為到點必發；force＝你選了到點必發） */
const sendsAnyway = (task: ActiveMsg2TaskRecord): boolean => task.mode === 'fixed' || task.expirePolicy === 'force';

export type StoryShiftPlan =
    /** 不用動 */
    | { kind: 'keep' }
    /** 只換錨點（舊任務第一次看到、或切了流動／靜止但時間沒挪） */
    | { kind: 'anchor'; anchor: StoryAnchor }
    /** 雲端那條換成這一刻（replace） */
    | { kind: 'move'; sendAtMs: number; anchor: StoryAnchor; reason: 'shift' | 'sendNow' }
    /** 收起來：雲端那條取消、本機留著等時間倒回來（sendAtMs＝照現在的鐘算的那一刻） */
    | { kind: 'skip'; sendAtMs: number; anchor: StoryAnchor }
    /** 收起來的又排得上了：重新排一條 */
    | { kind: 'restore'; sendAtMs: number; anchor: StoryAnchor }
    /** 收起來的還是排不上，只更新那一刻與錨點 */
    | { kind: 'hold'; sendAtMs: number; anchor: StoryAnchor };

/** 每天／每週的那一刻挪完，落到離現在最近的下一次（至少隔 lead） */
const nextOccurrenceAfter = (ms: number, periodMs: number, earliest: number): number => {
    const k = Math.ceil((earliest - ms) / periodMs);
    return ms + k * periodMs;
};

export const planStoryShift = (
    task: ActiveMsg2TaskRecord,
    clock: AmsgScheduleClock,
    realNow: number,
): StoryShiftPlan => {
    if (!followsStoryClock(task)) return { kind: 'keep' };
    const fresh = anchorNow(clock, realNow);
    if (!task.storyAnchor) return { kind: 'anchor', anchor: fresh };

    const drift = storyDriftMs(task.storyAnchor, clock, realNow);
    const frozenChanged = !!task.storyAnchor.frozen !== !!clock.storyFrozen;
    const earliest = realNow + STORY_SHIFT_LEAD_MS;

    if (task.storySkipped) {
        const virtual = new Date(task.firstSendTime).getTime();
        if (!Number.isFinite(virtual)) return { kind: 'keep' };
        const target = Math.abs(drift) < STORY_SHIFT_MIN_DRIFT_MS ? virtual : virtual - drift;
        if (target >= earliest && target <= realNow + STORY_SHIFT_MAX_AHEAD_MS) {
            return { kind: 'restore', sendAtMs: target, anchor: fresh };
        }
        if (target === virtual && !frozenChanged) return { kind: 'keep' };
        return { kind: 'hold', sendAtMs: target, anchor: fresh };
    }

    if (Math.abs(drift) < STORY_SHIFT_MIN_DRIFT_MS) {
        return frozenChanged ? { kind: 'anchor', anchor: fresh } : { kind: 'keep' };
    }

    const base = currentOccurrenceMs(task, realNow);
    if (base === null) return { kind: 'keep' };
    // 快到點的那條不碰（錨點也不換，送完之後每天／每週那種下一次照舊挪）
    if (base < realNow + STORY_SHIFT_FIRING_MS) return { kind: 'keep' };

    const periodMs = recurrencePeriodMs(task.recurrenceType);
    if (periodMs !== null) {
        const target = nextOccurrenceAfter(base - drift, periodMs, earliest);
        if (Math.abs(target - base) < STORY_SHIFT_MIN_DRIFT_MS) return { kind: 'anchor', anchor: fresh };
        return { kind: 'move', sendAtMs: target, anchor: fresh, reason: 'shift' };
    }

    const target = base - drift;
    if (target < earliest) {
        return sendsAnyway(task)
            ? { kind: 'move', sendAtMs: earliest, anchor: fresh, reason: 'sendNow' }
            : { kind: 'skip', sendAtMs: target, anchor: fresh };
    }
    if (target > realNow + STORY_SHIFT_MAX_AHEAD_MS) return { kind: 'skip', sendAtMs: target, anchor: fresh };
    return { kind: 'move', sendAtMs: target, anchor: fresh, reason: 'shift' };
};

/** 一條線這一輪的結果（跳出提示用；數字只算真的做成的） */
export interface StoryShiftTally {
    moved: number;
    sentNow: number;
    skipped: number;
    restored: number;
    failed: number;
}

export const emptyTally = (): StoryShiftTally => ({ moved: 0, sentNow: 0, skipped: 0, restored: 0, failed: 0 });

/** 跳出來的那一句（沒有要說的回空字串） */
export const storyShiftToastText = (name: string, t: StoryShiftTally): string => {
    const parts: string[] = [];
    if (t.moved) parts.push(`${t.moved} 則跟著挪了時間`);
    if (t.sentNow) parts.push(`${t.sentNow} 則到點必發的跳過了那一刻、馬上送`);
    if (t.skipped) parts.push(`${t.skipped} 則跳過了那一刻、先收起來（時間倒回來會再排上）`);
    if (t.restored) parts.push(`${t.restored} 則時間倒回來了、重新排上`);
    if (t.failed) parts.push(`${t.failed} 則沒挪成，等一下再試`);
    return parts.length ? `${name}照故事排的主動消息：${parts.join('，')}` : '';
};
