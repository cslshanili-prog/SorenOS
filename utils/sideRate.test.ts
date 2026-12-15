import { describe, expect, it } from 'vitest';
import {
    rollSideRound, sideRate, sideRateHint, sideRoll, sideSwitchOn, sideSwitchValue,
    SIDE_RATE_GROUP_DEFAULT, SIDE_RATE_LINE_DEFAULT, SIDE_RATE_OPTIONS,
} from './sideRate';

describe('開關：沒設＝關（plans/side-messages-lively.md 第 10 節）', () => {
    it('只有明確存了 false 才算開', () => {
        expect(sideSwitchOn(undefined)).toBe(false);
        expect(sideSwitchOn(null)).toBe(false);
        expect(sideSwitchOn(true)).toBe(false);
        expect(sideSwitchOn(false)).toBe(true);
    });
    it('寫：開存 false、關存 true，讀回來一致', () => {
        expect(sideSwitchOn(sideSwitchValue(true))).toBe(true);
        expect(sideSwitchOn(sideSwitchValue(false))).toBe(false);
    });
});

describe('多常', () => {
    it('預設：群 30、私聊與角色私聊 100', () => {
        expect(SIDE_RATE_GROUP_DEFAULT).toBe(30);
        expect(SIDE_RATE_LINE_DEFAULT).toBe(100);
        expect(SIDE_RATE_OPTIONS).toEqual([10, 20, 30, 40, 50, 60, 70, 80, 90, 100]);
    });
    it('沒設照預設、夾在 10～100、對齊到一格', () => {
        expect(sideRate(undefined, 30)).toBe(30);
        expect(sideRate('50', 30)).toBe(30);
        expect(sideRate(NaN, 100)).toBe(100);
        expect(sideRate(0, 30)).toBe(10);
        expect(sideRate(250, 30)).toBe(100);
        expect(sideRate(44, 30)).toBe(40);
        expect(sideRate(45, 30)).toBe(50);
    });
    it('擲：100 一定中（不叫亂數），其他照比例', () => {
        let called = 0;
        expect(sideRoll(100, () => { called++; return 0.999; })).toBe(true);
        expect(called).toBe(0);
        expect(sideRoll(30, () => 0.29)).toBe(true);
        expect(sideRoll(30, () => 0.3)).toBe(false);
    });
    it('一輪擲一次：兩種各擲各的，開關關著的那種一定不中', () => {
        const seq = [0.1, 0.9];
        const rand = () => seq.shift() ?? 0;
        expect(rollSideRound({ sidePrivateOff: false, sideDmOff: false, sidePrivateRate: 30, sideDmRate: 30 }, 30, rand)).toEqual({ private: true, dm: false });
        expect(rollSideRound({}, 100, () => 0)).toEqual({ private: false, dm: false });
        expect(rollSideRound(undefined, 100, () => 0)).toEqual({ private: false, dm: false });
        expect(rollSideRound({ sidePrivateOff: true, sideDmOff: false }, 100, () => 0.99)).toEqual({ private: false, dm: true });
        // 沒設頻率照傳進來的預設
        expect(rollSideRound({ sidePrivateOff: false }, 30, () => 0.5).private).toBe(false);
        expect(rollSideRound({ sidePrivateOff: false }, 100, () => 0.5).private).toBe(true);
    });
    it('給人看的一句', () => {
        expect(sideRateHint(100)).toBe('每一輪都會想要不要找人');
        expect(sideRateHint(30)).toBe('大約十輪裡有 3 輪會想要不要找人');
        expect(sideRateHint(70, '段')).toBe('大約十段裡有 7 段會想要不要找人');
    });
});
