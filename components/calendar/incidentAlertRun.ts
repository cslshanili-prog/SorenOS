/**
 * 突發事件第 2 批：掃一遍「到點了、還沒呈現過」的事件，決定怎麼跳，並在交給畫面之前寫上 shownAt
 * （plans/schedule-incidents.md 第 4 節；純判斷在 utils/incidentAlert.ts，畫面在 IncidentAlertLayer.tsx）。
 *
 * 看哪些角色：在戲上（isOnStage）、不是小號、開著日程、這位角色沒說不參與突發事件。
 * 每個人只讀角色那邊的「今天」和「昨天」兩份日程。寫 shownAt 前重讀一次，只改那幾件，不蓋掉別處剛存的。
 */

import type { CharacterProfile, ScheduleIncidentSettings } from '../../types';
import { DB } from '../../utils/db';
import { isAltChar } from '../../utils/charAlt';
import { isOnStage } from '../../utils/castRole';
import { isScheduleFeatureOn } from '../../utils/scheduleFeature';
import { scheduleStoryAt } from '../../utils/scheduleStoryDay';
import { resolveCharTimeZone, nowInTimeZone } from '../../utils/timezone';
import { getLocalDateKey } from '../../utils/localDate';
import { addDays } from '../../utils/calendarView';
import { collectDueIncidents, markIncidentsShown, planIncidentAlerts, type IncidentAlertPlan, type IncidentHit } from '../../utils/incidentAlert';

export interface IncidentAlertScope {
    characters: CharacterProfile[];
    settings: ScheduleIncidentSettings | undefined;
}

/** 這一輪已經交出去的（寫庫失敗也不要每分鐘再跳一次） */
const handedOut = new Set<string>();
let running = false;

const wouldShow = (s: ScheduleIncidentSettings | undefined) => !!s?.enabled && (s.display || 'banner') !== 'calendar';

/** 看一遍；回傳這次要跳什麼（沒有就 none）。同時只跑一個 */
export async function scanIncidentAlerts(scope: IncidentAlertScope, now = Date.now()): Promise<IncidentAlertPlan> {
    if (running || !wouldShow(scope.settings)) return { kind: 'none' };
    running = true;
    try {
        const hits: IncidentHit[] = [];
        for (const c of scope.characters) {
            if (isAltChar(c) || !isOnStage(c) || !isScheduleFeatureOn(c) || c.scheduleIncident?.off) continue;
            const tz = resolveCharTimeZone(c);
            // 「到了沒」照日程的時鐘：主線私聊設了時間就是故事裡的鐘（時間停著，後面的事就不會到；utils/scheduleStoryDay.ts）
            const storyNow = scheduleStoryAt(c, now);
            const today = getLocalDateKey(nowInTimeZone(tz, new Date(storyNow)));
            const schedules = await DB.getDailySchedulesInRange(c.id, addDays(today, -1), today).catch(() => []);
            // 發生的那一刻換回現實的尺（跟其他角色一起排、算剛到還是錯過）
            const shift = now - storyNow;
            hits.push(...collectDueIncidents(c.id, tz, schedules, storyNow)
                .filter(h => !handedOut.has(h.incident.id))
                .map(h => (shift ? { ...h, at: h.at + shift } : h)));
        }
        const plan = planIncidentAlerts(hits, scope.settings, now);
        if (plan.kind === 'none') return plan;
        const shown = plan.kind === 'summary' ? plan.hits : plan.items.map(i => i.hit);
        await markShown(shown, now);
        return plan;
    } finally {
        running = false;
    }
}

async function markShown(hits: IncidentHit[], at: number): Promise<void> {
    const byDay = new Map<string, { charId: string; dateKey: string; ids: string[] }>();
    for (const h of hits) {
        handedOut.add(h.incident.id);
        const key = `${h.charId}_${h.dateKey}`;
        const entry = byDay.get(key) || { charId: h.charId, dateKey: h.dateKey, ids: [] };
        entry.ids.push(h.incident.id);
        byDay.set(key, entry);
    }
    for (const { charId, dateKey, ids } of byDay.values()) {
        try {
            const fresh = await DB.getDailySchedule(charId, dateKey);
            if (!fresh) continue;
            const next = markIncidentsShown(fresh, ids, at);
            if (next !== fresh) await DB.saveDailySchedule(next);
        } catch (e) {
            console.warn('⚡ [IncidentAlert] 記不上已呈現', e);
        }
    }
}
