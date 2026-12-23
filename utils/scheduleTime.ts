import type { ScheduleSlot } from '../types';
import { getLocalDateKey } from './localDate';
import { scheduleWallAt, type ScheduleClockChar } from './scheduleStoryDay';

type ScheduleCharacter = ScheduleClockChar;

/**
 * 當前絕對時刻 → 角色所在地的牆上時間；未啟用自定義時區時跟隨設備。
 * 主線私聊設了時間（自定義、靜止、跳過）就照故事裡的鐘點：日程照故事的日子走（utils/scheduleStoryDay.ts）。
 */
export const getScheduleWallClock = (
    char?: ScheduleCharacter | null,
    base: Date = new Date(),
): Date => scheduleWallAt(char, base);

/** 角色所在地的日曆日 key。 */
export const getScheduleDateKey = (
    char?: ScheduleCharacter | null,
    base: Date = new Date(),
): string => getLocalDateKey(getScheduleWallClock(char, base));

/** 按角色所在地的當前時間，找到已經開始的最後一條日程。 */
export const getCurrentScheduleSlotIndex = (
    slots: ScheduleSlot[],
    char?: ScheduleCharacter | null,
    base: Date = new Date(),
): number => {
    const now = getScheduleWallClock(char, base);
    const currentMinutes = now.getHours() * 60 + now.getMinutes();
    for (let i = slots.length - 1; i >= 0; i--) {
        const [h, m] = slots[i].startTime.split(':').map(Number);
        if (!Number.isFinite(h) || !Number.isFinite(m)) continue;
        if (currentMinutes >= h * 60 + m) return i;
    }
    return -1;
};
