import { afterEach, describe, expect, it, vi } from 'vitest';
import type { ActiveMsg2TaskRecord, CharacterProfile, DateStoryTime } from '../types';
import type { AmsgScheduleClock } from './amsgFirePack';
import { scheduleAnchorOf } from './amsgFirePack';
import { canExpire, describeTaskProgress, isPendingTask, pruneFiredTasks, pruneStaleTasks } from './amsg2Tasks';
import {
    STORY_SHIFT_LEAD_MS, emptyTally, planStoryShift, storyDriftMs, storyShiftToastText,
} from './amsgStoryShift';

const H = 3600_000;
const NOW = Date.UTC(2026, 11, 31, 5, 0);
const T0 = NOW - 10 * 60_000; // 十分鐘前排的
const OFF = -30 * 24 * H; // 故事比現實晚一個月

const clock = (offset: number, frozen = false): AmsgScheduleClock => ({
    tzId: 'Asia/Taipei', ...(offset ? { storyOffsetMs: offset } : {}), ...(frozen ? { storyFrozen: true } : {}),
});

const task = (over: Partial<ActiveMsg2TaskRecord> = {}): ActiveMsg2TaskRecord => ({
    taskUuid: 'task-1', clientTaskId: 'c-1', mode: 'auto', firstSendTime: new Date(NOW + 5 * H).toISOString(),
    recurrenceType: 'none', expirePolicy: 'expire', source: 'character', status: 'scheduled', createdAt: T0,
    timeBasis: 'story', storyAnchor: scheduleAnchorOf(clock(OFF), T0), ...over,
});

describe('照故事排的主動消息：認出故事挪了多少', () => {
    it('流動、沒跳：差是 0；往前跳兩小時：差兩小時', () => {
        const a = scheduleAnchorOf(clock(OFF), T0);
        expect(storyDriftMs(a, clock(OFF), NOW)).toBe(0);
        expect(storyDriftMs(a, clock(OFF + 2 * H), NOW)).toBe(2 * H);
    });

    it('停著、沒跳：現實過了多久都不算挪；停著時跳一小時就是一小時', () => {
        const a = scheduleAnchorOf(clock(OFF, true), T0);
        // 停著時故事的現在不動，跟現實的差每過一秒少一秒
        const later = NOW + 3 * H;
        expect(storyDriftMs(a, clock(OFF - (later - T0), true), later)).toBe(0);
        expect(storyDriftMs(a, clock(OFF - (later - T0) + H, true), later)).toBe(H);
    });
});

describe('照故事排的主動消息：怎麼挪', () => {
    it('沒有錨點（以前排的）：只補錨點，不動', () => {
        const plan = planStoryShift(task({ storyAnchor: undefined }), clock(OFF), NOW);
        expect(plan.kind).toBe('anchor');
    });

    it('照現實排的、帶錯誤記號的：不碰', () => {
        expect(planStoryShift(task({ timeBasis: undefined }), clock(OFF + H), NOW).kind).toBe('keep');
        expect(planStoryShift(task({ lastError: 'x' }), clock(OFF + H), NOW).kind).toBe('keep');
    });

    it('沒跳、或差不到一分鐘：不動', () => {
        expect(planStoryShift(task(), clock(OFF), NOW).kind).toBe('keep');
        expect(planStoryShift(task(), clock(OFF + 30_000), NOW).kind).toBe('keep');
    });

    it('往前跳兩小時：五小時後那條提早成三小時後；往後倒一小時就晚一小時', () => {
        expect(planStoryShift(task(), clock(OFF + 2 * H), NOW)).toMatchObject({ kind: 'move', sendAtMs: NOW + 3 * H, reason: 'shift' });
        expect(planStoryShift(task(), clock(OFF - H), NOW)).toMatchObject({ kind: 'move', sendAtMs: NOW + 6 * H });
    });

    it('往前跳過了那一刻：一般的收起來、到點必發的馬上送', () => {
        const skip = planStoryShift(task(), clock(OFF + 6 * H), NOW);
        expect(skip).toMatchObject({ kind: 'skip', sendAtMs: NOW - H });
        expect(planStoryShift(task({ expirePolicy: 'force' }), clock(OFF + 6 * H), NOW))
            .toMatchObject({ kind: 'move', sendAtMs: NOW + STORY_SHIFT_LEAD_MS, reason: 'sendNow' });
        expect(planStoryShift(task({ mode: 'fixed', expirePolicy: 'force' }), clock(OFF + 6 * H), NOW).kind).toBe('move');
    });

    it('收起來之後時間倒回來（重擲撤回跳轉）：照原本那一刻排回去；還是過了就只換時間', () => {
        const jumped = clock(OFF + 6 * H);
        const skipPlan = planStoryShift(task(), jumped, NOW);
        if (skipPlan.kind !== 'skip') throw new Error('should skip');
        const skipped = task({
            firstSendTime: new Date(skipPlan.sendAtMs).toISOString(), storyAnchor: skipPlan.anchor, storySkipped: { at: NOW },
        });
        const later = NOW + 60_000;
        // 撤回：故事回到原本的鐘（流動，過了一分鐘）
        expect(planStoryShift(skipped, clock(OFF), later)).toMatchObject({ kind: 'restore', sendAtMs: NOW + 5 * H });
        // 沒撤回、又往前跳：還是過了
        expect(planStoryShift(skipped, clock(OFF + 8 * H), later)).toMatchObject({ kind: 'hold', sendAtMs: NOW - 3 * H });
        // 什麼都沒動
        expect(planStoryShift(skipped, jumped, later).kind).toBe('keep');
    });

    it('到點必發的馬上送、送出前又撤回：照原本那一刻排回去', () => {
        const plan = planStoryShift(task({ expirePolicy: 'force' }), clock(OFF + 6 * H), NOW);
        if (plan.kind !== 'move') throw new Error('should move');
        const moved = task({ expirePolicy: 'force', firstSendTime: new Date(plan.sendAtMs).toISOString(), storyAnchor: plan.anchor });
        const later = NOW + 30_000;
        expect(planStoryShift(moved, clock(OFF), later)).toMatchObject({ kind: 'move', sendAtMs: NOW + STORY_SHIFT_LEAD_MS + 6 * H });
    });

    it('切成架空的年代（倒回好幾十年）：一次性的那條排不到、先收起來', () => {
        expect(planStoryShift(task(), clock(OFF - 95 * 365 * 24 * H), NOW).kind).toBe('skip');
    });

    it('快到點的那條不碰', () => {
        const soon = task({ firstSendTime: new Date(NOW + 60_000).toISOString() });
        expect(planStoryShift(soon, clock(OFF + H), NOW).kind).toBe('keep');
    });

    it('每天的：跳整天不用動；跳三小時就提早三小時；跳過了就落到下一次', () => {
        const daily = task({ recurrenceType: 'daily', firstSendTime: new Date(NOW + 5 * H).toISOString() });
        expect(planStoryShift(daily, clock(OFF + 24 * H), NOW).kind).toBe('anchor');
        expect(planStoryShift(daily, clock(OFF + 3 * H), NOW)).toMatchObject({ kind: 'move', sendAtMs: NOW + 2 * H });
        expect(planStoryShift(daily, clock(OFF + 6 * H), NOW)).toMatchObject({ kind: 'move', sendAtMs: NOW + 23 * H });
        // 往後倒三天：照故事的鐘點，還是最近的下一次
        expect(planStoryShift(daily, clock(OFF - 3 * 24 * H - 2 * H), NOW)).toMatchObject({ kind: 'move', sendAtMs: NOW + 7 * H });
    });

    it('停著的鐘：現實過了很久、沒跳，不挪；切成流動但沒跳：只換錨點', () => {
        const frozenTask = task({ storyAnchor: scheduleAnchorOf(clock(OFF, true), T0) });
        const later = NOW + H;
        const stillFrozen = clock(OFF - (later - T0), true);
        expect(planStoryShift(frozenTask, stillFrozen, later).kind).toBe('keep');
        const unfrozen = clock(OFF - (later - T0));
        expect(planStoryShift(frozenTask, unfrozen, later).kind).toBe('anchor');
    });
});

describe('收起來的那幾條在清單裡', () => {
    const skipped = task({ firstSendTime: new Date(NOW - H).toISOString(), storySkipped: { at: NOW } });

    it('不算排著、不會被當成作廢、面板寫跳過了', () => {
        expect(isPendingTask(skipped, NOW)).toBe(false);
        expect(isPendingTask(task({ storySkipped: { at: NOW }, firstSendTime: new Date(NOW + 9 * H).toISOString() }), NOW)).toBe(false);
        expect(canExpire(skipped)).toBe(false);
        expect(describeTaskProgress(skipped, new Set(), NOW)).toBe('跳時間跳過了');
    });

    it('面板對帳不清掉；48 小時沒回來才出清單', () => {
        expect(pruneFiredTasks([skipped], new Set(), NOW)).toHaveLength(1);
        expect(pruneStaleTasks([skipped], NOW + 47 * H)).toHaveLength(1);
        expect(pruneStaleTasks([skipped], NOW + 49 * H)).toHaveLength(0);
    });
});

describe('跳出來的那一句', () => {
    it('只說做成的；沒事不說', () => {
        expect(storyShiftToastText('小雨', emptyTally())).toBe('');
        expect(storyShiftToastText('小雨', { ...emptyTally(), moved: 2, skipped: 1 }))
            .toBe('小雨照故事排的主動消息：2 則跟著挪了時間，1 則跳過了那一刻、先收起來（時間倒回來會再排上）');
    });
});

// ─── 跑法：照計畫打雲端、寫回清單 ───
vi.mock('./activeMsgClient', () => ({
    ActiveMsgClient: {
        scheduleCharacterTask: vi.fn(async (p: { task: { firstSendTime: string } }) => ({
            uuid: `new-${p.task.firstSendTime}`, clientTaskId: 'c-new', firstSendAt: p.task.firstSendTime, replacedCancelFailed: false,
        })),
        cancelTask: vi.fn(async (uuid: string) => ({ uuid, alreadyGone: false })),
    },
}));
vi.mock('./activeMsgStore', () => ({ ActiveMsgStore: { getGlobalConfig: vi.fn(async () => ({})) } }));
vi.mock('./amsgGlobalGate', () => ({ isAmsg2WorkerActive: () => true }));

describe('跑法', () => {
    afterEach(() => vi.clearAllMocks());

    const flowingAt = (wall: string): DateStoryTime => ({ source: 'custom', flow: 'flowing', customStart: wall, anchorAt: NOW });
    const charWith = (tasks: ActiveMsg2TaskRecord[], chatTime: DateStoryTime): CharacterProfile => ({
        id: 'c1', name: '小雨', customTimezoneEnabled: true, customTimezone: 'Asia/Taipei', chatTime,
        activeMsg2Config: { enabled: true, tasks },
    } as unknown as CharacterProfile);

    it('跳了兩小時：雲端那條換成提早兩小時的、清單換成新的那條；沒照故事排的不碰', async () => {
        const { ActiveMsgClient } = await import('./activeMsgClient');
        const { runAmsgStoryShift } = await import('./amsgStoryShiftRun');
        const { charScheduleClock } = await import('./amsgScheduleClock');
        // 排的時候：故事 2026-12-01 13:00（台北），現實 12/31 13:00
        const base = charWith([], flowingAt('2026-12-01T13:00'));
        const anchor = scheduleAnchorOf(charScheduleClock(base, NOW), NOW);
        const story = task({ storyAnchor: anchor, createdAt: NOW });
        const real = task({ taskUuid: 'real-1', timeBasis: undefined, storyAnchor: undefined });
        // 之後往前跳兩小時：故事現在是 15:00
        const jumped = charWith([story, real], flowingAt('2026-12-01T15:00'));
        let saved: ActiveMsg2TaskRecord[] = [];
        const out = await runAmsgStoryShift({
            characters: [jumped], userFor: () => ({ name: '你' }) as never, groups: [], realtimeConfig: {} as never, apiConfig: {} as never,
            saveTasks: (_v, fn) => { saved = fn([story, real]); }, now: NOW,
        });
        expect(ActiveMsgClient.scheduleCharacterTask).toHaveBeenCalledTimes(1);
        const call = (ActiveMsgClient.scheduleCharacterTask as unknown as { mock: { calls: Array<[{ task: { firstSendTime: string; selfScheduled?: boolean }; replaceTaskUuid?: string }]> } }).mock.calls[0][0];
        expect(new Date(call.task.firstSendTime).getTime()).toBe(NOW + 3 * H);
        expect(call.replaceTaskUuid).toBe('task-1');
        expect(call.task.selfScheduled).toBe(true);
        expect(saved.map(t => t.taskUuid).sort()).toEqual([`new-${new Date(NOW + 3 * H).toISOString()}`, 'real-1'].sort());
        expect(out).toEqual([{ cloudId: 'c1', name: '小雨', tally: { ...emptyTally(), moved: 1 } }]);
    });

    it('跳過了那一刻：取消雲端那條、清單留著標收起來', async () => {
        const { ActiveMsgClient } = await import('./activeMsgClient');
        const { runAmsgStoryShift } = await import('./amsgStoryShiftRun');
        const { charScheduleClock } = await import('./amsgScheduleClock');
        const base = charWith([], flowingAt('2026-12-01T13:00'));
        const story = task({ storyAnchor: scheduleAnchorOf(charScheduleClock(base, NOW), NOW) });
        const jumped = charWith([story], flowingAt('2026-12-01T20:00'));
        let saved: ActiveMsg2TaskRecord[] = [];
        await runAmsgStoryShift({
            characters: [jumped], userFor: () => ({ name: '你' }) as never, groups: [], realtimeConfig: {} as never, apiConfig: {} as never,
            saveTasks: (_v, fn) => { saved = fn([story]); }, now: NOW,
        });
        expect(ActiveMsgClient.cancelTask).toHaveBeenCalledWith('task-1');
        expect(saved[0].storySkipped).toEqual({ at: NOW });
        expect(new Date(saved[0].firstSendTime).getTime()).toBe(NOW - 2 * H);
    });
});
