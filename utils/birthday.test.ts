import { describe, expect, it } from 'vitest';
import { ageOn, basicsLines, birthdayLabel, buildBirthdayInjection, formatBirthdayValue, isBirthdayOn, nextBirthday, parseBirthday } from './birthday';

describe('生日', () => {
    it('解析：有沒有年份都行，日期不存在的不收', () => {
        expect(parseBirthday('11-30')).toEqual({ month: 11, day: 30 });
        expect(parseBirthday('1999-11-30')).toEqual({ year: 1999, month: 11, day: 30 });
        expect(parseBirthday('02-29')).toEqual({ month: 2, day: 29 });
        expect(parseBirthday('2001-02-29')).toBeNull();
        expect(parseBirthday('13-01')).toBeNull();
        expect(parseBirthday('')).toBeNull();
        expect(formatBirthdayValue({ month: 3, day: 5 })).toBe('03-05');
        expect(formatBirthdayValue({ year: 1999, month: 3, day: 5 })).toBe('1999-03-05');
        expect(birthdayLabel('1999-11-30')).toBe('1999年11月30日');
        expect(birthdayLabel('1999-11-30', false)).toBe('11月30日');
    });

    it('下一次、年齡、2/29 在平年', () => {
        expect(nextBirthday('11-30', '2026-11-30')).toEqual({ date: '2026-11-30', daysLeft: 0 });
        expect(nextBirthday('1999-12-02', '2026-11-30')).toEqual({ date: '2026-12-02', daysLeft: 2, age: 27 });
        expect(nextBirthday('01-05', '2026-11-30')!.date).toBe('2027-01-05');
        expect(nextBirthday('02-29', '2027-02-01')!.date).toBe('2027-02-28');
        expect(isBirthdayOn('02-29', '2027-02-28')).toBe(true);
        expect(ageOn('1999-12-02', '2026-12-01')).toBe(26);
        expect(ageOn('1999-12-02', '2026-12-02')).toBe(27);
        expect(ageOn('12-02', '2026-12-02')).toBeUndefined();
    });

    it('身份段幾行：沒填就沒有', () => {
        expect(basicsLines({}, '2026-11-30')).toEqual([]);
        expect(basicsLines({ gender: '男', nationality: '日本', birthday: '1999-12-02' }, '2026-11-30'))
            .toEqual(['- 性別: 男', '- 國籍: 日本', '- 生日: 12月2日（現在 26 歲）']);
    });

    it('生日段：只列幾天內的，自己排前面；fire_pack 寫絕對日期', () => {
        const people = [
            { name: '小林', birthday: '12-02' },
            { name: '你', birthday: '1999-11-30', self: true },
            { name: '遠的', birthday: '03-01' },
        ];
        const text = buildBirthdayInjection(people, '2026-11-30');
        expect(text).toContain('今天（11月30日）是你自己的生日（滿 27 歲）');
        expect(text).toContain('2 天後（12月2日）是「小林」的生日');
        expect(text).not.toContain('遠的');
        expect(text.indexOf('你自己')).toBeLessThan(text.indexOf('小林'));
        const fire = buildBirthdayInjection(people, '2026-11-30', { forFirePack: true });
        expect(fire).toContain('- 12月2日 是「小林」的生日');
        expect(buildBirthdayInjection([{ name: 'x', birthday: '06-01' }], '2026-11-30')).toBe('');
    });
});

import { birthdayPeopleFor } from './birthday';
describe('誰的生日要給角色看', () => {
    it('自己、這條線的你、關係清單兩邊的人；小號、沒生日的不算', () => {
        const chars: Record<string, { name: string; birthday?: string; altOf?: string }> = {
            b: { name: '小林', birthday: '12-02' }, c: { name: '阿澄', birthday: '01-01' }, d: { name: '沒填' }, e: { name: '小號', birthday: '12-01', altOf: 'x' },
        };
        const people = birthdayPeopleFor({
            char: { id: 'a', birthday: '11-30', relationships: [{ targetId: 'b', description: '同事' }, { targetId: 'user', description: '戀人' }, { targetId: 'd', description: '鄰居' }, { targetId: 'e', description: '?' }] },
            user: { name: 'Liora', birthday: '03-03' },
            relations: [{ id: 'c', relationships: [{ targetId: 'a' }] }, { id: 'z', relationships: [{ targetId: 'q' }] }],
            lookup: id => chars[id],
        });
        expect(people.map(p => p.name)).toEqual(['你', 'Liora', '小林', '阿澄']);
        expect(people[0].self).toBe(true);
    });
});
