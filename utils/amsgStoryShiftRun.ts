/**
 * 照故事排的主動消息跟著挪：照計畫打雲端、寫回任務清單（計畫在 utils/amsgStoryShift.ts）。
 *
 * OSContext 在角色或世界一有變動（跳時間、改時間設定、世界改了時間都會動到）過幾秒跑一次，平常每 5 分鐘也看一次。
 * 一次只跑一份；雲端暫停（總開關關著、沒連 Worker）時只做本機那半（補錨點、收起來的那幾條換時間），
 * 要打雲端的留著，錨點不換，下次接著算。
 */
import type {
    APIConfig, ActiveMsg2TaskRecord, CharacterProfile, GroupProfile, RealtimeConfig, UserProfile,
} from '../types';
import { ActiveMsgClient } from './activeMsgClient';
import { ActiveMsgStore } from './activeMsgStore';
import { applyScheduledTask, isAmsg2EnabledForChar } from './amsg2Tasks';
import { cloudCharId, cloudLineViewsOf } from './amsgCloudLine';
import { isAmsg2WorkerActive } from './amsgGlobalGate';
import { charScheduleClock } from './amsgScheduleClock';
import { emptyTally, followsStoryClock, planStoryShift, type StoryShiftTally } from './amsgStoryShift';

export interface StoryShiftScope {
    characters: CharacterProfile[];
    userFor: (view: CharacterProfile) => UserProfile;
    groups: GroupProfile[];
    realtimeConfig: RealtimeConfig;
    apiConfig: APIConfig;
    /** 寫回這條線（view 可能是線視圖）的任務清單：fn 拿當下最新的清單改，別拿這裡讀到的那份整份蓋回去 */
    saveTasks: (view: CharacterProfile, fn: (tasks: ActiveMsg2TaskRecord[]) => ActiveMsg2TaskRecord[]) => void;
    now?: number;
}

export interface StoryShiftOutcome {
    cloudId: string;
    name: string;
    tally: StoryShiftTally;
}

let running = false;
/** 沒挪成的只提醒一次（每次 tick 都會再試，別每 5 分鐘跳一次） */
const reportedFailures = new Set<string>();

type ListOp = (list: ActiveMsg2TaskRecord[]) => ActiveMsg2TaskRecord[];

const patchTask = (uuid: string, patch: Partial<ActiveMsg2TaskRecord>): ListOp =>
    (list) => list.map((t) => (t.taskUuid === uuid ? { ...t, ...patch } : t));

/** 這一批角色裡有沒有照故事排、要看的任務（OSContext 用它決定要不要排一次） */
export const hasStoryTasks = (characters: CharacterProfile[]): boolean =>
    characters.some((c) => cloudLineViewsOf(c).some((v) => (v.activeMsg2Config?.tasks ?? []).some(followsStoryClock)));

export async function runAmsgStoryShift(scope: StoryShiftScope): Promise<StoryShiftOutcome[]> {
    if (running) return [];
    const now = scope.now ?? Date.now();
    const views = scope.characters
        .flatMap(cloudLineViewsOf)
        .filter((v) => isAmsg2EnabledForChar(v) && (v.activeMsg2Config?.tasks ?? []).some(followsStoryClock));
    if (!views.length) return [];

    running = true;
    const outcomes: StoryShiftOutcome[] = [];
    try {
        const global = await ActiveMsgStore.getGlobalConfig().catch(() => null);
        const cloudOk = !!global && isAmsg2WorkerActive(global);

        for (const view of views) {
            const config = view.activeMsg2Config!;
            const clock = charScheduleClock(view, now);
            const ops: ListOp[] = [];
            const tally = emptyTally();

            for (const task of config.tasks ?? []) {
                const plan = planStoryShift(task, clock, now);
                if (plan.kind === 'keep') continue;
                if (plan.kind === 'anchor') { ops.push(patchTask(task.taskUuid, { storyAnchor: plan.anchor })); continue; }
                if (plan.kind === 'hold') {
                    ops.push(patchTask(task.taskUuid, { firstSendTime: new Date(plan.sendAtMs).toISOString(), storyAnchor: plan.anchor }));
                    continue;
                }
                if (!cloudOk) continue;

                try {
                    if (plan.kind === 'skip') {
                        await ActiveMsgClient.cancelTask(task.taskUuid);
                        ops.push(patchTask(task.taskUuid, {
                            firstSendTime: new Date(plan.sendAtMs).toISOString(),
                            nextSendAt: undefined,
                            storyAnchor: plan.anchor,
                            storySkipped: { at: now },
                        }));
                        tally.skipped++;
                        continue;
                    }
                    // move（換掉雲端那條）／restore（收起來的重新排一條）
                    const replacing = plan.kind === 'move';
                    const result = await ActiveMsgClient.scheduleCharacterTask({
                        char: view, config,
                        task: {
                            mode: task.mode,
                            firstSendTime: new Date(plan.sendAtMs).toISOString(),
                            recurrenceType: task.recurrenceType,
                            promptHint: task.promptHint,
                            userMessage: task.userMessage,
                            expirePolicy: task.expirePolicy,
                            selfScheduled: task.source === 'character',
                        },
                        ...(replacing ? { replaceTaskUuid: task.taskUuid } : {}),
                        userProfile: scope.userFor(view),
                        groups: scope.groups,
                        realtimeConfig: scope.realtimeConfig,
                        apiConfig: scope.apiConfig,
                    });
                    const record: ActiveMsg2TaskRecord = {
                        ...task,
                        taskUuid: result.uuid,
                        clientTaskId: result.clientTaskId,
                        firstSendTime: result.firstSendAt,
                        nextSendAt: undefined,
                        storyAnchor: plan.anchor,
                        storySkipped: undefined,
                        lastError: undefined,
                    };
                    // 本機清單的換法跟面板改期同一套：舊的那條拿掉（遠端取消失敗就留著標錯）
                    ops.push((list) => applyScheduledTask(list, record, {
                        replaceTaskUuid: task.taskUuid,
                        replacedCancelFailed: replacing ? result.replacedCancelFailed : false,
                    }, Date.now()));
                    if (plan.kind === 'restore') tally.restored++;
                    else if (plan.reason === 'sendNow') tally.sentNow++;
                    else tally.moved++;
                    reportedFailures.delete(task.taskUuid);
                } catch (e) {
                    console.warn('[主動消息·跟著故事挪] 沒挪成，下次再試', task.taskUuid, e);
                    if (!reportedFailures.has(task.taskUuid)) {
                        reportedFailures.add(task.taskUuid);
                        tally.failed++;
                    }
                }
            }

            if (ops.length) scope.saveTasks(view, (list) => ops.reduce((acc, op) => op(acc), list));
            if (tally.moved || tally.sentNow || tally.skipped || tally.restored || tally.failed) {
                outcomes.push({ cloudId: cloudCharId(view), name: view.name, tally });
            }
        }
    } finally {
        running = false;
    }
    return outcomes;
}
