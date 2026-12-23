/**
 * 突發事件第 2 批：時間到了跳出來（plans/schedule-incidents.md 第 4 節）——只算不渲染。
 *
 * - 一件事「到了」＝照那個角色那邊的鐘，那天的 time 已經過了，而且還沒呈現過（`shownAt`）。
 * - 剛到的（FRESH_MS 以內）一件一件跳：大事在「重大事件全螢幕」時跳全螢幕卡，其他都是橫幅。
 * - 有任何一件是 App 關著時錯過的（超過 FRESH_MS），就把這次要跳的全部收成一張「你不在的時候」，不一件一件跳。
 * - 只往回看 LOOKBACK_MS（兩天前的就不提了）；「只進行事曆」一律不跳。
 * 畫面在 components/calendar/IncidentAlertLayer.tsx，掃描與寫 shownAt 在 components/calendar/incidentAlertRun.ts。
 */

import type { DailySchedule, ScheduleIncident, ScheduleIncidentSettings } from '../types';
import { wallClockToTimestamp } from './timezone';

/** 到點後幾分鐘內還算「剛發生」，一件一件跳 */
export const FRESH_MS = 10 * 60_000;
/** 再早的就不補了 */
export const LOOKBACK_MS = 36 * 60 * 60_000;

export interface IncidentHit {
    charId: string;
    /** 那件事是角色那邊的哪一天（日程的 date） */
    dateKey: string;
    incident: ScheduleIncident;
    /** 發生的那一刻（毫秒） */
    at: number;
}

export type IncidentAlertStyle = 'banner' | 'fullscreen';

export type IncidentAlertPlan =
    | { kind: 'none' }
    | { kind: 'each'; items: Array<{ hit: IncidentHit; style: IncidentAlertStyle }> }
    | { kind: 'summary'; hits: IncidentHit[] };

/** 角色那邊某天的 HH:MM 是哪一刻 */
export const incidentAt = (dateKey: string, time: string, tz: string | undefined): number =>
    wallClockToTimestamp(`${dateKey}T${time}`, tz);

/** 這幾天的日程裡，到點了、還沒呈現過、沒太久以前的那幾件（照時間排） */
export const collectDueIncidents = (
    charId: string,
    tz: string | undefined,
    schedules: Array<Pick<DailySchedule, 'date' | 'incidents'> | null | undefined>,
    now: number,
): IncidentHit[] => {
    const out: IncidentHit[] = [];
    for (const s of schedules) {
        if (!s?.incidents?.length) continue;
        for (const incident of s.incidents) {
            if (incident.shownAt) continue;
            const at = incidentAt(s.date, incident.time, tz);
            if (!Number.isFinite(at) || at > now || now - at > LOOKBACK_MS) continue;
            out.push({ charId, dateKey: s.date, incident, at });
        }
    }
    return out.sort((a, b) => a.at - b.at);
};

/** 這次要怎麼呈現；calendar／沒開＝不跳 */
export const planIncidentAlerts = (
    hits: IncidentHit[],
    settings: ScheduleIncidentSettings | undefined,
    now: number,
): IncidentAlertPlan => {
    if (!hits.length || !settings?.enabled) return { kind: 'none' };
    const display = settings.display || 'banner';
    if (display === 'calendar') return { kind: 'none' };
    const sorted = [...hits].sort((a, b) => a.at - b.at);
    if (sorted.some(h => now - h.at > FRESH_MS)) return { kind: 'summary', hits: sorted };
    return {
        kind: 'each',
        items: sorted.map(hit => ({
            hit,
            style: display === 'major-fullscreen' && hit.incident.level === 'major' ? 'fullscreen' : 'banner',
        })),
    };
};

/** 呈現過了：照 id 寫上 shownAt（其他不動）；沒有要改的回原物件 */
export const markIncidentsShown = <T extends Pick<DailySchedule, 'incidents'>>(schedule: T, ids: string[], at: number): T => {
    if (!schedule.incidents?.length || !ids.length) return schedule;
    let changed = false;
    const incidents = schedule.incidents.map(i => {
        if (i.shownAt || !ids.includes(i.id)) return i;
        changed = true;
        return { ...i, shownAt: at };
    });
    return changed ? { ...schedule, incidents } : schedule;
};

/**
 * 套用預覽時：你已經在預覽頁看過、而且時間已經過了的，當作呈現過（不然一套用就跳「你不在的時候」）。
 * seenAt 照日程的時鐘比（私聊設了時間是故事裡的那一刻，utils/scheduleStoryDay.ts）；stampAt 是寫進 shownAt 的現實時刻，沒給＝seenAt。
 */
export const markPastIncidentsSeen = (incidents: ScheduleIncident[] | undefined, dateKey: string, tz: string | undefined, seenAt: number, stampAt: number = seenAt): ScheduleIncident[] | undefined => {
    if (!incidents?.length) return incidents;
    return incidents.map(i => (i.shownAt || incidentAt(dateKey, i.time, tz) > seenAt ? i : { ...i, shownAt: stampAt }));
};
