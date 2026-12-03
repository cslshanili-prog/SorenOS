/**
 * 行事曆裡改單一個時段（2026-12-03，Liora：日程只能整天刪，不能改一則）。
 * 純邏輯：改一段／加一段／刪一段，回傳新的一天；照開始時間重排。
 *
 * 跟著時段走的東西：
 * - 意識流獨白 flowNarrative 用開始時間當鍵：改了時間就把那段搬到新時間（新時間已經有一段就不蓋）；刪時段不刪獨白，
 *   它是「截止這個時間的整段心聲」，留著不影響注入挑最近一段。
 * - 小劇場 theater 是照「這段在做什麼」生成的快取：活動或時間改了就丟掉，下次要看再生成。
 * - 「跟誰」改了，對回的 participants 也丟掉（顯示和注入都讀 with 原文）。
 */
import type { DailySchedule, ScheduleSlot } from '../types';

export const sortSlots = (slots: ScheduleSlot[]): ScheduleSlot[] =>
    [...slots].sort((a, b) => a.startTime.localeCompare(b.startTime));

/** 存之前清乾淨：活動要有字、時間要是 HH:MM，可空的欄位空字串拿掉 */
export function normalizeSlot(slot: ScheduleSlot): ScheduleSlot | null {
    const activity = slot.activity.trim();
    if (!activity || !/^\d{2}:\d{2}$/.test(slot.startTime)) return null;
    const out: ScheduleSlot = { ...slot, activity };
    for (const k of ['description', 'emoji', 'location', 'with', 'innerThought'] as const) {
        const v = out[k]?.trim();
        if (v) out[k] = v; else delete out[k];
    }
    return out;
}

/**
 * index 是舊的那段在 schedule.slots 裡的位置；null＝加一段。
 * 回 null 表示這段不能存（沒寫活動或時間不對）。
 */
export function applySlotEdit(schedule: DailySchedule, index: number | null, draft: ScheduleSlot): DailySchedule | null {
    const slot = normalizeSlot(draft);
    if (!slot) return null;
    const old = index !== null ? schedule.slots[index] : undefined;
    if (old) {
        if (old.activity !== slot.activity || old.startTime !== slot.startTime) delete slot.theater;
        if ((old.with || '') !== (slot.with || '')) delete slot.participants;
    }
    const slots = old
        ? schedule.slots.map((s, i) => (i === index ? slot : s))
        : [...schedule.slots, slot];
    let flowNarrative = schedule.flowNarrative;
    if (old && old.startTime !== slot.startTime && flowNarrative?.[old.startTime] && !flowNarrative[slot.startTime]) {
        const { [old.startTime]: moved, ...rest } = flowNarrative;
        flowNarrative = { ...rest, [slot.startTime]: moved };
    }
    return { ...schedule, slots: sortSlots(slots), ...(flowNarrative ? { flowNarrative } : {}) };
}

/** 刪一段；刪到一段都不剩回 null（整天的紀錄一起刪掉） */
export function removeSlot(schedule: DailySchedule, index: number): DailySchedule | null {
    const slots = schedule.slots.filter((_, i) => i !== index);
    return slots.length ? { ...schedule, slots } : null;
}

/** 加一段的預設：接在最後一段後面一小時 */
export function newSlotDraft(schedule: DailySchedule | null): ScheduleSlot {
    const last = schedule?.slots[schedule.slots.length - 1]?.startTime || '08:00';
    const [h, m] = last.split(':').map(Number);
    return { startTime: `${String(Math.min(23, (h || 0) + 1)).padStart(2, '0')}:${String(m || 0).padStart(2, '0')}`, activity: '', emoji: '✨' };
}
