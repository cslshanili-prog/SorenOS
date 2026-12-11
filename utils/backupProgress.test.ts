import { describe, expect, it } from 'vitest';
import { backupCancelledError, backupStoreLabel, formatElapsed, formatProgressCount, isBackupCancelled } from './backupProgress';

describe('備份進度視窗的字', () => {
    it('資料表換成中文，沒列到的叫其他資料', () => {
        expect(backupStoreLabel('messages')).toBe('聊天記錄');
        expect(backupStoreLabel('memory_links')).toBe('記憶連結');
        expect(backupStoreLabel('something_new')).toBe('其他資料');
    });

    it('第幾筆／共幾筆，讀超過先數的就只報讀了幾條', () => {
        expect(formatProgressCount(22785, 55848, '條')).toBe('22,785 / 55,848 條');
        expect(formatProgressCount(0, 12, '張')).toBe('0 / 12 張');
        expect(formatProgressCount(60001, 60000, '條')).toBe('已讀 60,001 條');
    });

    it('已用時間', () => {
        expect(formatElapsed(3)).toBe('00:03');
        expect(formatElapsed(187)).toBe('03:07');
        expect(formatElapsed(3787)).toBe('1:03:07');
    });

    it('取消認得出來', () => {
        expect(isBackupCancelled(backupCancelledError())).toBe(true);
        expect(isBackupCancelled(new Error('x'))).toBe(false);
        expect(isBackupCancelled(new DOMException('a', 'AbortError'))).toBe(true);
    });
});
