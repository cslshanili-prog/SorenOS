/**
 * 生日、國籍、性別（2026-11-30 Liora 要的；plans/profile-basics.md）。角色卡和身份卡各自有，
 * 存的格式：生日 'MM-DD'（不知道年份）或 'YYYY-MM-DD'；國籍、性別是一行字。純邏輯。
 *
 * 生日不另存一份到行事曆：行事曆、羈絆的紀念日小卡、提示詞都從這裡現算（改角色卡就跟著變）。
 */

export interface Birthday { month: number; day: number; year?: number }

const RE_FULL = /^(\d{4})-(\d{2})-(\d{2})$/;
const RE_MD = /^(\d{2})-(\d{2})$/;
const DAY_MS = 86_400_000;

const daysInMonth = (month: number, year = 2000) => new Date(Date.UTC(year, month, 0)).getUTCDate();
const isLeap = (y: number) => (y % 4 === 0 && y % 100 !== 0) || y % 400 === 0;
const pad = (n: number) => String(n).padStart(2, '0');

/** 存著的字串 → 生日；格式不對或日期不存在回 null（2/29 可以，平年照 2/28 過） */
export function parseBirthday(raw: string | undefined | null): Birthday | null {
    const s = (raw || '').trim();
    let m = RE_FULL.exec(s);
    if (m) {
        const [year, month, day] = [Number(m[1]), Number(m[2]), Number(m[3])];
        if (month < 1 || month > 12 || day < 1 || day > daysInMonth(month, year) || year < 1) return null;
        return { year, month, day };
    }
    m = RE_MD.exec(s);
    if (m) {
        const [month, day] = [Number(m[1]), Number(m[2])];
        if (month < 1 || month > 12 || day < 1 || day > daysInMonth(month)) return null;
        return { month, day };
    }
    return null;
}

/** 生日 → 存的字串（沒有年份就 'MM-DD'） */
export const formatBirthdayValue = (b: Birthday): string =>
    b.year ? `${b.year}-${pad(b.month)}-${pad(b.day)}` : `${pad(b.month)}-${pad(b.day)}`;

/** 給人看：「11月30日」，帶年份時「1999年11月30日」 */
export function birthdayLabel(raw: string | undefined | null, withYear = true): string {
    const b = parseBirthday(raw);
    if (!b) return '';
    return `${withYear && b.year ? `${b.year}年` : ''}${b.month}月${b.day}日`;
}

/** 某一年的生日那天（2/29 在平年落到 2/28） */
export const birthdayInYear = (b: Birthday, year: number): string =>
    `${year}-${pad(b.month)}-${b.month === 2 && b.day === 29 && !isLeap(year) ? '28' : pad(b.day)}`;

const keyToUtc = (key: string) => { const [y, m, d] = key.split('-').map(Number); return Date.UTC(y, m - 1, d); };

/** 下一次（含今天）生日的日期與還有幾天；格式不對回 null */
export function nextBirthday(raw: string | undefined | null, todayKey: string): { date: string; daysLeft: number; age?: number } | null {
    const b = parseBirthday(raw);
    if (!b) return null;
    const year = Number(todayKey.slice(0, 4));
    let date = birthdayInYear(b, year);
    if (date < todayKey) date = birthdayInYear(b, year + 1);
    const daysLeft = Math.round((keyToUtc(date) - keyToUtc(todayKey)) / DAY_MS);
    const age = b.year ? Number(date.slice(0, 4)) - b.year : undefined;
    return { date, daysLeft, ...(age !== undefined && age >= 0 ? { age } : {}) };
}

/** 這一天幾歲（有年份才算；還沒出生回 undefined） */
export function ageOn(raw: string | undefined | null, dayKey: string): number | undefined {
    const b = parseBirthday(raw);
    if (!b?.year) return undefined;
    const year = Number(dayKey.slice(0, 4));
    const age = year - b.year - (dayKey < birthdayInYear(b, year) ? 1 : 0);
    return age >= 0 ? age : undefined;
}

/** 這一天是不是生日 */
export function isBirthdayOn(raw: string | undefined | null, dayKey: string): boolean {
    const b = parseBirthday(raw);
    return !!b && birthdayInYear(b, Number(dayKey.slice(0, 4))) === dayKey;
}

// ── 性別、國籍 ───────────────────────────────────────────────

/** 角色的性別選項（跟身份卡的 UserGender 同一套，外加自己填） */
export const GENDER_CHOICES = ['男', '女', '保密', '二次元', '其他'] as const;
export const GENDER_MAX_LENGTH = 12;
export const NATIONALITY_MAX_LENGTH = 24;
/** 國籍常用的幾個（只是點選建議，照樣可以自己打） */
export const NATIONALITY_SUGGESTIONS = ['台灣', '中國', '香港', '澳門', '日本', '韓國', '新加坡', '馬來西亞', '美國', '英國', '法國', '德國', '義大利', '加拿大', '澳洲', '俄羅斯', '泰國', '越南', '菲律賓', '混血'];

const clean = (s: string | undefined | null, max: number) => (s || '').replace(/\s+/g, ' ').trim().slice(0, max);
export const cleanGender = (s: string | undefined | null) => clean(s, GENDER_MAX_LENGTH);
export const cleanNationality = (s: string | undefined | null) => clean(s, NATIONALITY_MAX_LENGTH);

/**
 * 身份段裡的幾行（角色的「你的身份」、你的「互動對象」都用）：性別、國籍、生日（帶年份就附今年幾歲）。
 * 沒填的那行不出；都沒填回空陣列，提示詞一字不差。
 */
export function basicsLines(p: { gender?: string; nationality?: string; birthday?: string }, todayKey: string): string[] {
    const gender = cleanGender(p.gender);
    const nationality = cleanNationality(p.nationality);
    const label = birthdayLabel(p.birthday, false);
    const age = ageOn(p.birthday, todayKey);
    return [
        gender ? `- 性別: ${gender}` : '',
        nationality ? `- 國籍: ${nationality}` : '',
        label ? `- 生日: ${label}${age !== undefined ? `（現在 ${age} 歲）` : ''}` : '',
    ].filter(Boolean);
}

// ── 提示詞：生日快到了 ────────────────────────────────────────

/** 生日快到時角色會知道的天數（含當天） */
export const BIRTHDAY_NOTICE_DAYS = 3;
/** 主動消息的模板到點才渲染，相對說法會過期，所以放寬、只寫絕對日期（跟紀念日同一招） */
export const BIRTHDAY_NOTICE_DAYS_FIRE_PACK = 7;

export interface BirthdayPerson {
    /** 提示詞裡怎麼稱呼：自己就是「你」 */
    name: string;
    birthday?: string;
    self?: boolean;
}

const mdLabel = (key: string) => `${Number(key.slice(5, 7))}月${Number(key.slice(8, 10))}日`;

/**
 * 「🎂 生日」段：自己、你（身份卡）、認識的人，生日在幾天內（含今天）的才列。沒有就回空字串。
 */
export function buildBirthdayInjection(people: BirthdayPerson[], todayKey: string, opts: { forFirePack?: boolean } = {}): string {
    const forFirePack = opts.forFirePack === true;
    const window = forFirePack ? BIRTHDAY_NOTICE_DAYS_FIRE_PACK : BIRTHDAY_NOTICE_DAYS;
    const seen = new Set<string>();
    const rows = people
        .map(p => ({ p, next: nextBirthday(p.birthday, todayKey) }))
        .filter(({ p, next }) => {
            if (!next || next.daysLeft > window) return false;
            const key = `${p.self ? '\u0000' : p.name}`;
            if (seen.has(key)) return false;
            seen.add(key);
            return true;
        })
        .sort((a, b) => a.next!.daysLeft - b.next!.daysLeft || (a.p.self ? -1 : b.p.self ? 1 : 0));
    if (!rows.length) return '';
    const whose = (p: BirthdayPerson) => (p.self ? '你自己' : `「${p.name}」`);
    const ageNote = (age?: number) => (age !== undefined ? `（滿 ${age} 歲）` : '');
    if (forFirePack) {
        const lines = rows.map(({ p, next }) => `- ${mdLabel(next!.date)} 是${whose(p)}的生日${ageNote(next!.age)}`);
        return `\n### 🎂【生日】\n${lines.join('\n')}\n（對照當前時間：是今天的話自然地提起或祝福；還沒到的放在心上就好。）\n`;
    }
    const lines = rows.map(({ p, next }) => {
        const when = next!.daysLeft === 0 ? '今天' : next!.daysLeft === 1 ? '明天' : `${next!.daysLeft} 天後`;
        return `- ${when}（${mdLabel(next!.date)}）是${whose(p)}的生日${ageNote(next!.age)}。`;
    });
    return `\n### 🎂【生日】\n${lines.join('\n')}\n（今天的那個，照你的個性自然地提起：自己的生日可以在意也可以裝不在意；別人的生日，祝福、準備點什麼、或只是記得，都好，別像在唸備忘錄。還沒到的可以默默記著。）\n`;
}

/**
 * 這個角色在提示詞裡要看的生日：自己、這條線上的你（身份卡）、認識的人（關係清單兩邊：自己記的、別人記到自己的）。
 * 認識的人照角色卡現在的生日；小號不算（另一張臉的生日是小號自己的）。
 */
export function birthdayPeopleFor(args: {
    char: { id: string; birthday?: string; relationships?: ReadonlyArray<{ targetId: string; description?: string }> };
    user?: { name: string; birthday?: string };
    relations: ReadonlyArray<{ id: string; relationships: ReadonlyArray<{ targetId: string }> }>;
    lookup: (id: string) => { name: string; birthday?: string; altOf?: string } | undefined;
}): BirthdayPerson[] {
    const { char, user, relations, lookup } = args;
    const people: BirthdayPerson[] = [];
    if (char.birthday) people.push({ name: '你', birthday: char.birthday, self: true });
    if (user?.birthday) people.push({ name: user.name, birthday: user.birthday });
    const ids = new Set<string>();
    for (const r of char.relationships || []) if (r.targetId && r.targetId !== 'user' && r.targetId !== char.id && r.description?.trim()) ids.add(r.targetId);
    for (const o of relations) if (o.id !== char.id && o.relationships.some(r => r.targetId === char.id)) ids.add(o.id);
    for (const id of ids) {
        const c = lookup(id);
        if (c?.birthday && !c.altOf) people.push({ name: c.name, birthday: c.birthday });
    }
    return people;
}
