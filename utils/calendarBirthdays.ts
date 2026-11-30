/**
 * 行事曆和羈絆裡的生日（plans/profile-basics.md）：不存進 calendar_events，從角色卡和身份卡現排成
 * 「每年重複的紀念日」，id 帶 BIRTHDAY_EVENT_PREFIX，畫面靠它認出來（不能在行事曆裡改或刪，點了去角色頁／身份卡改）。
 * 純邏輯。
 */
import type { CalendarEvent, CharacterProfile, Participant, UserProfile } from '../types';
import { parseBirthday } from './birthday';
import { REAL_IDENTITY_PERSONA_ID } from './userPersona';

export const BIRTHDAY_EVENT_PREFIX = 'birthday~';
export const isBirthdayEvent = (e: Pick<CalendarEvent, 'id'>): boolean => e.id.startsWith(BIRTHDAY_EVENT_PREFIX);

/** 生日事件是誰的：角色 id 或身份卡鍵 */
export function birthdayEventOwner(e: Pick<CalendarEvent, 'id'>): { kind: 'char' | 'persona'; id: string } | null {
    if (!isBirthdayEvent(e)) return null;
    const [, kind, ...rest] = e.id.split('~');
    const id = rest.join('~');
    return (kind === 'char' || kind === 'persona') && id ? { kind, id } : null;
}

/** 錨點：有年份用那年，沒有用 2000 年（閏年，2/29 也排得出來） */
const anchorOf = (raw: string): string | null => {
    const b = parseBirthday(raw);
    if (!b) return null;
    return `${b.year ?? 2000}-${String(b.month).padStart(2, '0')}-${String(b.day).padStart(2, '0')}`;
};

const make = (id: string, owner: Participant, name: string, raw: string, participants: Participant[] = []): CalendarEvent | null => {
    const start = anchorOf(raw);
    if (!start) return null;
    return {
        id, owner, title: `${name}的生日`, start, allDay: true, kind: 'anniversary', repeat: 'yearly',
        // note 放原始生日（算歲數用；沒寫年份的那年是假的 2000）
        note: raw, participants, source: 'user', createdAt: 0, updatedAt: 0,
    };
};

/** 身份卡們的生日：鍵 → 生日（真實身份讀 profileBase 本身） */
export function personaBirthdays(profileBase: Pick<UserProfile, 'birthday' | 'personas'>): Array<{ key: string; birthday: string }> {
    const out: Array<{ key: string; birthday: string }> = [];
    if (profileBase.birthday) out.push({ key: REAL_IDENTITY_PERSONA_ID, birthday: profileBase.birthday });
    for (const p of profileBase.personas || []) if (p.birthday) out.push({ key: p.id, birthday: p.birthday });
    return out;
}

/** 行事曆用：每個角色（小號不算）、每張身份卡的生日 */
export function birthdayEvents(
    characters: ReadonlyArray<Pick<CharacterProfile, 'id' | 'name' | 'birthday' | 'altOf'>>,
    profileBase: Pick<UserProfile, 'birthday' | 'personas'>,
    personaName: (key: string) => string,
): CalendarEvent[] {
    const out: CalendarEvent[] = [];
    for (const c of characters) {
        if (!c.birthday || c.altOf) continue;
        const e = make(`${BIRTHDAY_EVENT_PREFIX}char~${c.id}`, { kind: 'char', id: c.id }, c.name, c.birthday);
        if (e) out.push(e);
    }
    for (const { key, birthday } of personaBirthdays(profileBase)) {
        const e = make(`${BIRTHDAY_EVENT_PREFIX}persona~${key}`, { kind: 'persona', id: key }, personaName(key), birthday);
        if (e) out.push(e);
    }
    return out;
}

/**
 * 羈絆一段關係裡兩人的生日：參與者寫成這段關係的兩邊，紀念日小卡和「下一個紀念日」才認得是這對的。
 * 身份卡 × 角色：角色、那張卡；角色 × 角色：兩人。
 */
export function spaceBirthdayEvents(args: {
    chars: ReadonlyArray<Pick<CharacterProfile, 'id' | 'name' | 'birthday'>>;
    persona?: { key: string; name: string; birthday?: string };
}): CalendarEvent[] {
    const people: Participant[] = [
        ...args.chars.map(c => ({ kind: 'char' as const, id: c.id })),
        ...(args.persona ? [{ kind: 'persona' as const, id: args.persona.key }] : []),
    ];
    const others = (self: Participant) => people.filter(p => !(p.kind === self.kind && p.id === self.id));
    const out: CalendarEvent[] = [];
    for (const c of args.chars) {
        if (!c.birthday) continue;
        const owner: Participant = { kind: 'char', id: c.id };
        const e = make(`${BIRTHDAY_EVENT_PREFIX}char~${c.id}`, owner, c.name, c.birthday, others(owner));
        if (e) out.push(e);
    }
    if (args.persona?.birthday) {
        const owner: Participant = { kind: 'persona', id: args.persona.key };
        const e = make(`${BIRTHDAY_EVENT_PREFIX}persona~${args.persona.key}`, owner, args.persona.name, args.persona.birthday, others(owner));
        if (e) out.push(e);
    }
    return out;
}

/** 排日程用：這個人自己的生日（角色卡或身份卡上的），排進「這天已經約好的事」 */
export function ownBirthdayEvents(person: { participant: Participant; name: string; char?: Pick<CharacterProfile, 'birthday'>; personaProfile?: Pick<UserProfile, 'birthday'> }): CalendarEvent[] {
    const raw = person.char?.birthday || person.personaProfile?.birthday;
    if (!raw) return [];
    const e = make(`${BIRTHDAY_EVENT_PREFIX}${person.participant.kind === 'persona' ? 'persona' : 'char'}~${person.participant.id}`, person.participant, person.name, raw);
    return e ? [{ ...e, title: `${person.name}自己的生日`, note: undefined }] : [];
}
