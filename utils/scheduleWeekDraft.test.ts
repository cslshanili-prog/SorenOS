import { afterEach, describe, expect, it, vi } from 'vitest';
import { generateWeekDraft } from './scheduleGenerator';
import type { SchedulePerson } from './schedulePerson';
import type { UserProfile } from '../types';

/** 一週的草稿：平常一次請求排完；沒排齊的再分批補（一批最多 4 天） */
const person: SchedulePerson = {
    kind: 'persona', scheduleId: 'persona~me', participant: { kind: 'persona', id: 'me' }, name: '我', avatar: '',
    timezone: 'Asia/Taipei', style: 'lifestyle', personaProfile: { name: '我' } as UserProfile,
};
const user = { name: '我' } as UserProfile;
const api = { baseUrl: 'https://x.test/v1', apiKey: 'k', model: 'm' };
const days = ['2026-12-02', '2026-12-03', '2026-12-04', '2026-12-05', '2026-12-06', '2026-12-07', '2026-12-08'];
const dayObj = (date: string) => ({ date, slots: [{ startTime: '09:00', activity: `做事 ${date}` }] });

const reply = (obj: unknown) => new Response(JSON.stringify({ choices: [{ message: { content: JSON.stringify(obj) } }] }), { status: 200, headers: { 'Content-Type': 'application/json' } });

afterEach(() => { vi.unstubAllGlobals(); });

describe('generateWeekDraft', () => {
    it('一次就排齊 7 天 → 只叫 1 次', async () => {
        const fetchMock = vi.fn(async () => reply({ days: days.map(dayObj), todos: ['買貓砂'] }));
        vi.stubGlobal('fetch', fetchMock);
        const d = await generateWeekDraft(person, user, api, { startKey: days[0], force: true, events: [], trips: [], people: [] });
        expect(fetchMock).toHaveBeenCalledTimes(1);
        expect(d.calls).toBe(1);
        expect(d.days.map(x => x.date)).toEqual(days);
        expect(d.days.every(x => !x.failed && x.slots.length === 1)).toBe(true);
        expect(d.newTodos).toEqual(['買貓砂']);
        const body = JSON.parse((fetchMock.mock.calls[0] as any)[1].body);
        expect(body.max_tokens).toBe(16000);
        for (const day of days) expect(body.messages[0].content).toContain(day);
    });

    it('第一次只回 4 天 → 剩下 3 天再補一次（共 2 次），補排那次知道前面排了什麼', async () => {
        const fetchMock = vi.fn()
            .mockResolvedValueOnce(reply({ days: days.slice(0, 4).map(dayObj) }))
            .mockResolvedValueOnce(reply({ days: days.slice(4).map(dayObj) }));
        vi.stubGlobal('fetch', fetchMock);
        const d = await generateWeekDraft(person, user, api, { startKey: days[0], force: true, events: [], trips: [], people: [] });
        expect(d.calls).toBe(2);
        expect(d.days.every(x => !x.failed)).toBe(true);
        const second = JSON.parse((fetchMock.mock.calls[1] as any)[1].body).messages[0].content as string;
        expect(second).toContain('前後已經排好的日子');
        expect(second).toContain('做事 2026-12-02');
        expect(second).not.toContain('"todos"');
    });

    it('第一次整個壞掉 → 分兩批補（4＋3，共 3 次）；還是沒排出的標 failed', async () => {
        const fetchMock = vi.fn()
            .mockResolvedValueOnce(new Response('oops', { status: 500 }))
            .mockResolvedValueOnce(reply({ days: days.slice(0, 4).map(dayObj) }))
            .mockResolvedValueOnce(reply({ days: [dayObj(days[4])] }));
        vi.stubGlobal('fetch', fetchMock);
        const d = await generateWeekDraft(person, user, api, { startKey: days[0], force: true, events: [], trips: [], people: [] });
        expect(d.calls).toBe(3);
        expect(d.days.filter(x => x.failed).map(x => x.date)).toEqual(days.slice(5));
    });
});
