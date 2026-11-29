/**
 * 「現在排著的任務」總覽（系統設置 → 主動消息 2.0，2026-11-29）：把每個角色、每條線排著的
 * 主動消息列在一起。以前只能一個角色一個角色點進聊天裡的面板看，用戶不知道為什麼雲端
 * 一直在同步（狀態同步只對「有排著 AI 任務」或「等著雲端代回覆」的角色跑，見 utils/amsgStateSync.ts）。
 * 純邏輯；頁面在 components/settings/AmsgPendingTasksPage.tsx。
 */
import type { ActiveMsg2TaskRecord, CharacterProfile } from '../types';
import { getPendingTasks } from './amsg2Tasks';

export interface PendingTaskRow {
    task: ActiveMsg2TaskRecord;
    /** 下一次觸發（ms）；算不出來是 NaN */
    nextAt: number;
}

export interface PendingTaskGroup {
    /** 線視圖（主線就是角色本人）——取消時拿它寫回那條線 */
    view: CharacterProfile;
    rows: PendingTaskRow[];
    /** 這條線還在等雲端代回覆（延遲自動回覆） */
    delayedReply: boolean;
}

export const nextFireAt = (task: ActiveMsg2TaskRecord): number =>
    new Date(task.nextSendAt || task.firstSendTime).getTime();

/** 有排著的任務或在等雲端代回覆的線才列；照最近要響的那條排 */
export function pendingTaskGroups(
    views: CharacterProfile[],
    nowMs: number,
    hasDelayedReply: (view: CharacterProfile) => boolean,
): PendingTaskGroup[] {
    const groups: PendingTaskGroup[] = [];
    for (const view of views) {
        const rows = getPendingTasks(view.activeMsg2Config, nowMs)
            .map(task => ({ task, nextAt: nextFireAt(task) }))
            .sort((a, b) => (Number.isFinite(a.nextAt) ? a.nextAt : Infinity) - (Number.isFinite(b.nextAt) ? b.nextAt : Infinity));
        const delayedReply = hasDelayedReply(view);
        if (rows.length || delayedReply) groups.push({ view, rows, delayedReply });
    }
    const first = (g: PendingTaskGroup) => (g.rows.length && Number.isFinite(g.rows[0].nextAt) ? g.rows[0].nextAt : Infinity);
    return groups.sort((a, b) => first(a) - first(b));
}

/** 總數（設置頁那張卡上顯示） */
export const countPendingTasks = (groups: PendingTaskGroup[]): number => groups.reduce((n, g) => n + g.rows.length, 0);
