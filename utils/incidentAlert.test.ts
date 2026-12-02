import { describe, expect, it } from 'vitest';
import type { ScheduleIncident, ScheduleIncidentSettings } from '../types';
import { collectDueIncidents, FRESH_MS, incidentAt, markIncidentsShown, markPastIncidentsSeen, planIncidentAlerts } from './incidentAlert';

const TZ = 'Asia/Taipei';
const inc = (id: string, time: string, level: 'minor' | 'major' = 'minor', shownAt?: number): ScheduleIncident => ({ id, time, title: id, narration: 'x', level, ...(shownAt ? { shownAt } : {}) });
const on: ScheduleIncidentSettings = { enabled: true, style: 'daily', display: 'major-fullscreen', frequency: 'sometimes' };

describe('collectDueIncidents', () => {
    it('只收到點了、沒呈現過、沒太久以前的，照時間排', () => {
        const now = incidentAt('2026-12-02', '15:30', TZ);
        const hits = collectDueIncidents('c1', TZ, [
            { date: '2026-12-01', incidents: [inc('old', '01:00'), inc('y', '22:00')] },
            { date: '2026-12-02', incidents: [inc('b', '15:20'), inc('a', '09:00'), inc('future', '18:00'), inc('done', '10:00', 'minor', 1)] },
            null,
        ], now);
        expect(hits.map(h => h.incident.id)).toEqual(['y', 'a', 'b']);
        expect(hits[0].dateKey).toBe('2026-12-01');
    });
    it('照角色那邊的鐘：同一刻在別的時區還沒到', () => {
        const now = incidentAt('2026-12-02', '15:30', TZ);
        expect(collectDueIncidents('c1', 'Asia/Tokyo', [{ date: '2026-12-02', incidents: [inc('t', '16:10')] }], now)).toHaveLength(1);
        expect(collectDueIncidents('c1', 'Europe/London', [{ date: '2026-12-02', incidents: [inc('t', '16:10')] }], now)).toHaveLength(0);
    });
});

describe('planIncidentAlerts', () => {
    const now = incidentAt('2026-12-02', '15:30', TZ);
    const hit = (id: string, time: string, level: 'minor' | 'major' = 'minor') => ({ charId: 'c1', dateKey: '2026-12-02', incident: inc(id, time, level), at: incidentAt('2026-12-02', time, TZ) });

    it('沒開、只進行事曆：不跳', () => {
        expect(planIncidentAlerts([hit('a', '15:29')], undefined, now).kind).toBe('none');
        expect(planIncidentAlerts([hit('a', '15:29')], { ...on, enabled: false }, now).kind).toBe('none');
        expect(planIncidentAlerts([hit('a', '15:29')], { ...on, display: 'calendar' }, now).kind).toBe('none');
    });
    it('剛到的一件一件跳：大事在全螢幕模式跳全螢幕，其他橫幅', () => {
        const p = planIncidentAlerts([hit('m', '15:29', 'major'), hit('s', '15:25')], on, now);
        expect(p).toEqual({ kind: 'each', items: [
            { hit: expect.objectContaining({ incident: expect.objectContaining({ id: 's' }) }), style: 'banner' },
            { hit: expect.objectContaining({ incident: expect.objectContaining({ id: 'm' }) }), style: 'fullscreen' },
        ] });
        const banner = planIncidentAlerts([hit('m', '15:29', 'major')], { ...on, display: 'banner' }, now);
        expect(banner.kind === 'each' && banner.items[0].style).toBe('banner');
    });
    it('有一件是錯過的（超過 FRESH_MS）：全部收成一張彙整', () => {
        const old = hit('o', '09:00');
        expect(now - old.at).toBeGreaterThan(FRESH_MS);
        const p = planIncidentAlerts([hit('m', '15:29', 'major'), old], on, now);
        expect(p.kind).toBe('summary');
        expect(p.kind === 'summary' && p.hits.map(h => h.incident.id)).toEqual(['o', 'm']);
    });
});

describe('markIncidentsShown / markPastIncidentsSeen', () => {
    it('只寫指定的、已經寫過的不動；沒改回原物件', () => {
        const s = { incidents: [inc('a', '09:00'), inc('b', '10:00', 'minor', 5)] };
        const next = markIncidentsShown(s, ['a', 'b'], 99);
        expect(next.incidents!.map(i => i.shownAt)).toEqual([99, 5]);
        expect(markIncidentsShown(next, ['a'], 100)).toBe(next);
    });
    it('預覽套用時：時間過了的記成看過，還沒到的留著', () => {
        const seenAt = incidentAt('2026-12-02', '12:00', TZ);
        const out = markPastIncidentsSeen([inc('a', '09:00'), inc('b', '18:00')], '2026-12-02', TZ, seenAt);
        expect(out!.map(i => i.shownAt)).toEqual([seenAt, undefined]);
    });
});
