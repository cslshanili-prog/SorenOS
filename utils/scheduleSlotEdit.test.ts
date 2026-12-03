import { describe, it, expect } from 'vitest';
import type { DailySchedule } from '../types';
import { applySlotEdit, removeSlot, newSlotDraft } from './scheduleSlotEdit';

const day = (): DailySchedule => ({
    id: 'c1_2026-12-03', charId: 'c1', date: '2026-12-03', generatedAt: 1,
    slots: [
        { startTime: '08:00', activity: '晨跑', emoji: '🏃', theater: { script: 'x' } as any },
        { startTime: '12:00', activity: '午餐', with: '阿凱', participants: [{ kind: 'char', id: 'c2' }] as any },
        { startTime: '20:00', activity: '看書' },
    ],
    flowNarrative: { '08:00': '早上的心聲', '12:00': '中午的心聲' },
});

describe('行事曆改單一時段', () => {
    it('改活動：小劇場快取丟掉，其他欄位照留', () => {
        const out = applySlotEdit(day(), 0, { ...day().slots[0], activity: '游泳' })!;
        expect(out.slots[0].activity).toBe('游泳');
        expect(out.slots[0].theater).toBeUndefined();
        expect(out.slots[0].emoji).toBe('🏃');
    });

    it('只改備註：小劇場留著', () => {
        const out = applySlotEdit(day(), 0, { ...day().slots[0], description: '在河邊' })!;
        expect(out.slots[0].theater).toBeDefined();
        expect(out.slots[0].description).toBe('在河邊');
    });

    it('改時間：照時間重排，心聲搬到新時間', () => {
        const out = applySlotEdit(day(), 0, { ...day().slots[0], startTime: '13:00' })!;
        expect(out.slots.map(s => s.startTime)).toEqual(['12:00', '13:00', '20:00']);
        expect(out.flowNarrative).toEqual({ '12:00': '中午的心聲', '13:00': '早上的心聲' });
    });

    it('改「跟誰」：對回的人丟掉', () => {
        const out = applySlotEdit(day(), 1, { ...day().slots[1], with: '小雨' })!;
        expect(out.slots[1].participants).toBeUndefined();
        expect(out.slots[1].with).toBe('小雨');
    });

    it('加一段、空活動不存、空欄位拿掉', () => {
        expect(applySlotEdit(day(), null, { startTime: '15:00', activity: '  ' })).toBeNull();
        const out = applySlotEdit(day(), null, { startTime: '15:00', activity: '午睡', location: ' ' })!;
        expect(out.slots.map(s => s.activity)).toEqual(['晨跑', '午餐', '午睡', '看書']);
        expect('location' in out.slots[2]).toBe(false);
    });

    it('刪一段；刪到沒有回 null', () => {
        expect(removeSlot(day(), 1)!.slots.map(s => s.activity)).toEqual(['晨跑', '看書']);
        const one: DailySchedule = { ...day(), slots: [day().slots[0]] };
        expect(removeSlot(one, 0)).toBeNull();
    });

    it('加一段的預設時間接在最後一段後', () => {
        expect(newSlotDraft(day()).startTime).toBe('21:00');
        expect(newSlotDraft(null).startTime).toBe('09:00');
    });
});
