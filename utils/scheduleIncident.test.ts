import { describe, expect, it } from 'vitest';
import {
    buildIncidentDayBlock, buildIncidentWeekBlock, DEFAULT_INCIDENT_SETTINGS, incidentsSoFar, parseIncidents, renderIncidentsForPrompt, resolveIncidentPlan,
} from './scheduleIncident';
import { buildScheduleInjection } from './scheduleInjection';
import { chunkDays, parseMultiDayResult, parseScheduleDay, summarizeScheduleDay } from './scheduleGenParts';
import { buildCharMultiDaySchedulePrompt, buildPersonaMultiDaySchedulePrompt } from './schedulePromptCore';
import type { ScheduleIncident } from '../types';

const on = { ...DEFAULT_INCIDENT_SETTINGS, enabled: true };
const self = { kind: 'char' as const, id: 'c1' };

describe('突發事件設定', () => {
    it('沒開、角色不參與 → 不排；角色可以單獨換文風', () => {
        expect(resolveIncidentPlan(undefined, undefined)).toBeNull();
        expect(resolveIncidentPlan(DEFAULT_INCIDENT_SETTINGS, undefined)).toBeNull();
        expect(resolveIncidentPlan(on, { off: true })).toBeNull();
        expect(resolveIncidentPlan(on, undefined)?.styleText).toContain('細膩日常');
        expect(resolveIncidentPlan(on, { style: 'humor' })?.styleText).toContain('輕鬆幽默');
        expect(resolveIncidentPlan({ ...on, style: 'custom', customStyle: '日劇感' }, undefined)?.styleText).toBe('自定義：日劇感');
        // 角色選自定義卻沒填 → 退回細膩日常
        expect(resolveIncidentPlan(on, { style: 'custom' })?.styleText).toContain('細膩日常');
    });

    it('沒排時提示詞段是空的（一字不差）', () => {
        expect(buildIncidentDayBlock(null)).toBe('');
        expect(buildIncidentWeekBlock(null)).toBe('');
        const day = buildIncidentDayBlock(resolveIncidentPlan(on, undefined));
        expect(day).toContain('"incidents"');
        expect(day).toContain('三四成');
        expect(buildIncidentWeekBlock(resolveIncidentPlan({ ...on, frequency: 'often' }, undefined))).toContain('四到六件');
    });
});

describe('突發事件解析', () => {
    it('壞的略過、補零、照時間排、最多兩件', () => {
        const out = parseIncidents([
            { time: '9:05', title: '停電', narration: '整棟樓停電了', level: 'major', scene: '黑暗裡…', emoji: '🕯️' },
            { time: '25:00', title: '壞時間', narration: 'x' },
            { time: '08:00', title: '', narration: '沒標題' },
            { time: '07:30', title: '貓打翻水杯', narration: '桌上全濕了' },
            { time: '20:00', title: '第三件', narration: '超過上限' },
        ], '2026-12-02');
        expect(out.map(i => i.time)).toEqual(['07:30', '09:05']);
        expect(out[1].level).toBe('major');
        expect(out[0].level).toBe('minor');
        expect(out[1].scene).toBe('黑暗裡…');
        expect(parseIncidents('nope', '2026-12-02')).toEqual([]);
    });
});

describe('角色只知道已經發生的', () => {
    const incidents: ScheduleIncident[] = [
        { id: 'a', time: '10:00', title: '樓上漏水', narration: '天花板在滴水', level: 'minor' },
        { id: 'b', time: '18:00', title: '錢包掉了', narration: '回家才發現', level: 'major' },
    ];
    const at = (h: number, m = 0) => { const d = new Date(2026, 11, 2, h, m); return d; };

    it('沒到點的不寫', () => {
        expect(incidentsSoFar(incidents, at(9)).length).toBe(0);
        expect(incidentsSoFar(incidents, at(10)).map(i => i.id)).toEqual(['a']);
        expect(renderIncidentsForPrompt(incidents, at(12))).toContain('樓上漏水');
        expect(renderIncidentsForPrompt(incidents, at(12))).not.toContain('錢包');
        expect(renderIncidentsForPrompt(incidents, at(19))).toContain('錢包掉了（大事）');
        expect(renderIncidentsForPrompt(incidents, at(12), false)).not.toContain('10:00');
    });

    it('日程注入：沒有突發事件時跟以前一字不差，有的話接在當前時段後面', () => {
        const slots = [{ startTime: '08:00', activity: '起床' }, { startTime: '12:00', activity: '午餐' }];
        const plain = buildScheduleInjection({ slots }, undefined, at(13));
        expect(buildScheduleInjection({ slots, incidents: [] }, undefined, at(13))).toBe(plain);
        const withInc = buildScheduleInjection({ slots, incidents }, undefined, at(13));
        expect(withInc).toContain('今天到現在發生的意外');
        expect(withInc).toContain('樓上漏水');
        expect(withInc).not.toContain('錢包');
        expect(withInc.indexOf('當前時段')).toBeLessThan(withInc.indexOf('樓上漏水'));
    });
});

describe('一次排好幾天', () => {
    const dates = ['2026-12-02', '2026-12-03', '2026-12-04'];
    const slot = (a: string) => ({ startTime: '09:00', activity: a });

    it('照日期對、日期寫錯照順序、沒時段的那天算沒排出', () => {
        const r = parseMultiDayResult({
            days: [
                { date: '2026-12-03', slots: [slot('三號')], incidents: [{ time: '10:00', title: '下雨', narration: '沒帶傘' }] },
                { date: 'oops', slots: [slot('照順序')] },
                { date: '2026-12-04', slots: [] },
            ],
            todos: ['買貓砂', '', 3],
            doneTodos: ['回信'],
        }, dates, [], self, [], true);
        expect([...r.days.keys()].sort()).toEqual(['2026-12-02', '2026-12-03']);
        expect(r.days.get('2026-12-03')?.incidents?.[0].title).toBe('下雨');
        expect(r.days.get('2026-12-02')?.slots[0].activity).toBe('照順序');
        expect(r.todos).toEqual(['買貓砂']);
        expect(r.doneTodos).toEqual(['回信']);
    });

    it('沒開突發事件就不解析 incidents', () => {
        const d = parseScheduleDay({ slots: [slot('x')], incidents: [{ time: '10:00', title: 't', narration: 'n' }] }, dates[0], [], self, [], false);
        expect(d?.incidents).toBeUndefined();
    });

    it('補排切批、濃縮一行', () => {
        expect(chunkDays(['a', 'b', 'c', 'd', 'e'], 4)).toEqual([['a', 'b', 'c', 'd'], ['e']]);
        expect(summarizeScheduleDay('2026-12-02', [slot('寫稿')], [{ time: '10:00', title: '停電' }])).toBe('- 2026-12-02（週三）：09:00 寫稿；意外：10:00 停電');
    });

    it('多天提示詞：每天都列、每天自己的段標日期、突發事件欄位只在開著時出現', () => {
        const base = { days: dates.map(d => ({ date: d, dayOfWeek: '三', extra: d === dates[1] ? '約了看牙' : '' })), commonExtra: 'COMMON', contextDays: '- 前一天：…', askTodos: true };
        const p = buildCharMultiDaySchedulePrompt({ ...base, withIncidents: true, style: 'lifestyle', baseContext: 'BASE', charName: '沈硯', userName: '小雨', chatHistoryBlock: '' });
        for (const d of dates) expect(p).toContain(d);
        expect(p).toContain('### 2026-12-03（星期三）這天的事\n約了看牙');
        expect(p).toContain('"incidents": []');
        expect(p).toContain('"todos"');
        expect(p).toContain('前後已經排好的日子');
        expect(p).toContain('意識流獨白');
        const off = buildCharMultiDaySchedulePrompt({ ...base, askTodos: false, withIncidents: false, style: 'mindful', baseContext: 'BASE', charName: '沈硯', userName: '小雨', chatHistoryBlock: '' });
        expect(off).not.toContain('"incidents"');
        expect(off).not.toContain('"todos"');
        const persona = buildPersonaMultiDaySchedulePrompt({ ...base, withIncidents: false, name: '我', lines: '名字：我' });
        expect(persona).not.toContain('flowNarrative');
    });
});
