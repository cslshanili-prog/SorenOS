import { describe, expect, it } from 'vitest';
import type { CalendarEvent } from '../../types';
import { anniversaryBelongs, spaceAnniversaries, upcomingAnniversaries } from './spaces';

const ev = (id: string, start: string, opts: Partial<CalendarEvent> = {}): CalendarEvent => ({
    id, owner: { kind: 'persona', id: 'pA' }, participants: [{ kind: 'char', id: 'c1' }], title: id, start, allDay: true,
    kind: 'anniversary', repeat: 'yearly', source: 'user', createdAt: 0, updatedAt: 0, ...opts,
});

describe('紀念日小卡', () => {
    const who = { charIds: ['c1'], personaKey: 'pA' };

    it('只收這段關係的：角色要在、身份卡對得上或沒指定', () => {
        expect(anniversaryBelongs(ev('a', '2026-05-18'), who)).toBe(true);
        expect(anniversaryBelongs(ev('b', '2026-05-18', { owner: { kind: 'persona', id: 'pB' } }), who)).toBe(false);
        expect(anniversaryBelongs(ev('c', '2026-05-18', { participants: [{ kind: 'char', id: 'c2' }] }), who)).toBe(false);
        expect(anniversaryBelongs(ev('d', '2026-05-18', { kind: 'event' }), who)).toBe(false);
        expect(anniversaryBelongs(ev('e', '2026-05-18', { owner: { kind: 'char', id: 'c1' }, participants: [] }), who)).toBe(true);
    });

    it('至今第幾天（那天算第 1 天）、下一次還有幾天，近的在前、過了不重複的放最後', () => {
        const today = '2026-11-29';
        const cards = spaceAnniversaries([
            ev('定居', '2026-05-18'),
            ev('極光', '2025-12-25'),
            ev('一次性舊的', '2024-03-01', { repeat: undefined }),
            ev('還沒到', '2027-02-14', { repeat: undefined }),
        ], who, today);
        expect(cards.map(c => c.event.id)).toEqual(['極光', '還沒到', '定居', '一次性舊的']);
        const settle = cards.find(c => c.event.id === '定居')!;
        expect(settle.since).toBe(196);
        expect(settle.next).toBe('2027-05-18');
        const aurora = cards[0];
        expect(aurora.next).toBe('2026-12-25');
        expect(aurora.daysLeft).toBe(26);
        const future = cards[1];
        expect(future.since).toBeNull();
        expect(future.daysLeft).toBe(77);
        expect(cards[3].daysLeft).toBeNull();
    });

    it('upcomingAnniversaries 照舊（過了不重複的不列）', () => {
        const list = upcomingAnniversaries([ev('一次性舊的', '2024-03-01', { repeat: undefined }), ev('極光', '2025-12-25')], who, '2026-11-29');
        expect(list.map(x => x.event.id)).toEqual(['極光']);
    });
});
