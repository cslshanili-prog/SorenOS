import { describe, expect, it } from 'vitest';
import { birthdayEventOwner, birthdayEvents, isBirthdayEvent, spaceBirthdayEvents } from './calendarBirthdays';
import { eventOnDay } from './calendarEvents';
import { anniversaryBelongs, spaceAnniversaries } from './bond/spaces';

describe('行事曆的生日', () => {
    const chars = [{ id: 'c1', name: '悠真', birthday: '1999-12-02' }, { id: 'c2', name: '沒填' }, { id: 'c3', name: '小號', birthday: '01-01', altOf: 'c1' }];
    const base = { birthday: '02-29', personas: [{ id: 'p1', name: 'L', avatar: '', bio: '', birthday: '05-05' }] } as any;

    it('角色、身份卡各一條，小號和沒填的不算；每年都排得出來', () => {
        const evs = birthdayEvents(chars, base, k => (k === 'p1' ? 'L' : '我'));
        expect(evs.map(e => e.id)).toEqual(['birthday~char~c1', 'birthday~persona~__real__', 'birthday~persona~p1']);
        expect(evs[0].title).toBe('悠真的生日');
        expect(evs.every(isBirthdayEvent)).toBe(true);
        expect(birthdayEventOwner(evs[2])).toEqual({ kind: 'persona', id: 'p1' });
        expect(eventOnDay(evs[0], '2026-12-02')).toBe(true);
        expect(eventOnDay(evs[1], '2027-02-28')).toBe(true);
    });

    it('羈絆：兩人的生日都算這對的', () => {
        const evs = spaceBirthdayEvents({ chars: [chars[0]], persona: { key: 'p1', name: 'L', birthday: '05-05' } });
        expect(evs).toHaveLength(2);
        const who = { charIds: ['c1'], personaKey: 'p1' };
        expect(evs.every(e => anniversaryBelongs(e, who))).toBe(true);
        expect(anniversaryBelongs(evs[0], { charIds: ['c1'], personaKey: 'p2' })).toBe(false);
        const cards = spaceAnniversaries(evs, who, '2026-11-30');
        expect(cards[0].event.title).toBe('悠真的生日');
        expect(cards[0].daysLeft).toBe(2);
    });
});

import { nextOccurrenceDate } from './anniversary';
describe('每年重複的 2/29', () => {
    it('平年落到 2/28', () => {
        expect(nextOccurrenceDate({ date: '2000-02-29', repeatAnnually: true }, '2027-01-10')).toBe('2027-02-28');
        expect(nextOccurrenceDate({ date: '2000-02-29', repeatAnnually: true }, '2027-03-01')).toBe('2028-02-29');
        expect(nextOccurrenceDate({ date: '2000-05-18', repeatAnnually: true }, '2027-05-19')).toBe('2028-05-18');
    });
});
