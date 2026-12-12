/**
 * 私下找人交給雲端（plans/side-messages-lively.md 第 3 批）：哪幾條線的「聊完想一想」交出去了還沒回來。
 * 本機 30 秒 tick 看這張表讓路（components/chat/sideThinkRun.ts）：交出去的那段本機不想，
 * 到點後半小時還沒回來就當雲端沒跑成，本機接手。結果落地時銷掉（components/chat/sideCloud.ts）。
 */
const KEY = 'soren_side_cloud_pending_v1';
/** 到點之後多久還沒回來，本機接手 */
export const SIDE_CLOUD_GRACE_MS = 30 * 60_000;

export interface SideCloudPending {
    jobId: string;
    uuid: string;
    /** 預計幾點到點 */
    fireAt: number;
    /** 交的是哪一段（角色回你的那一刻） */
    replyAt: number;
    at: number;
}

export function readSideCloudPending(): Record<string, SideCloudPending> {
    try {
        if (typeof localStorage === 'undefined') return {};
        return JSON.parse(localStorage.getItem(KEY) || '{}') || {};
    } catch { return {}; }
}

function write(all: Record<string, SideCloudPending>): void {
    try { if (typeof localStorage !== 'undefined') localStorage.setItem(KEY, JSON.stringify(all)); } catch { /* 存不了就算了 */ }
}

export function putSideCloudPending(lineKey: string, p: SideCloudPending): void {
    const all = readSideCloudPending();
    all[lineKey] = p;
    // 兩天前的不留
    for (const [k, v] of Object.entries(all)) if (p.at - v.at > 2 * 86_400_000) delete all[k];
    write(all);
}

/** 結果回來了：jobId 對得上才銷（對不上＝後來又交了一份，那份還在等） */
export function takeSideCloudPending(lineKey: string, jobId: string): SideCloudPending | null {
    const all = readSideCloudPending();
    const hit = all[lineKey];
    if (!hit || hit.jobId !== jobId) return null;
    delete all[lineKey];
    write(all);
    return hit;
}

/** 這一段（replyAt）交給雲端了、還在等：本機不想 */
export function sideCloudCovers(lineKey: string, replyAt: number, now: number): boolean {
    const p = readSideCloudPending()[lineKey];
    return !!p && p.replyAt >= replyAt && now < p.fireAt + SIDE_CLOUD_GRACE_MS;
}
