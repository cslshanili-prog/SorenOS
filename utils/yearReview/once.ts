/**
 * 「只有過一次的事」：今年剛好做過一次的，照日期從早到晚取三件（照上游 SullyOS 改寫）。
 * 每類只讀建立時間、名字和一起做的角色，不帶正文。
 * Soren 這邊：劇情已退場（搬成見面）、沒有 App 鎖，這兩樣不算；多了羈絆裡你寄出的信、你封起來的「留給以後」。
 */
import type { BondEntry, CharacterProfile } from '../../types';
import { DB } from '../db';
import { parseBondId } from '../bond/model';

export type YearReviewOnceKey = 'game' | 'novel' | 'song' | 'guidebook' | 'course' | 'letter' | 'capsule' | 'valentine' | 'whiteday' | 'like520';

export interface YearReviewOnce {
    key: YearReviewOnceKey;
    at: number;
    /** 作品名，可能很私密，預設收著 */
    title: string;
    /** 一起做的角色，沒有或已刪除是空字串 */
    who: string;
}

type OnceChar = Pick<CharacterProfile, 'id' | 'name' | 'specialMomentRecords'>;
export type OnceFound = { at: unknown; title?: unknown; charId?: unknown };

const LIMIT = 3;
/** 這幾張表的行裡帶全文，一頁少讀幾行 */
const PAGE = 20;
const TABLES: { key: YearReviewOnceKey; store: string; pick: (row: any) => OnceFound | null | undefined | 0 }[] = [
    // 只建了個名字、裡面還是空的不算做過
    { key: 'game', store: 'games', pick: row => row.logs?.length && ({ at: row.createdAt, title: row.title, charId: row.playerCharIds?.[0] }) },
    { key: 'novel', store: 'novels', pick: row => row.segments?.length && ({ at: row.createdAt, title: row.title, charId: row.collaboratorIds?.[0] }) },
    { key: 'song', store: 'songs', pick: row => row.lines?.length && ({ at: row.createdAt, title: row.title, charId: row.collaboratorId }) },
    { key: 'guidebook', store: 'guidebook', pick: row => ({ at: row.createdAt, charId: row.charId }) },
    { key: 'course', store: 'courses', pick: row => ({ at: row.createdAt, title: row.title }) },
];
/** 一年本來就只有一次，前面的不夠三件才拿來補 */
const MOMENTS: [YearReviewOnceKey, string][] = [['valentine', 'valentine_2026'], ['whiteday', 'whiteday_2026'], ['like520', 'like520_2026']];

async function readTable(store: string, pick: (typeof TABLES)[number]['pick']): Promise<OnceFound[]> {
    const found: OnceFound[] = [];
    let after: IDBValidKey | null = null;
    for (;;) {
        const page = await DB.getStoreRowsPage(store, after, PAGE);
        for (const row of page.rows) { const item = pick(row); if (item) found.push(item); }
        if (page.lastKey === null || page.rows.length < PAGE) return found;
        after = page.lastKey;
    }
}

/** 羈絆裡你做的：寄出去的信（照寄出那刻）、封起來的留給以後（照封起來那刻）。角色之間的空間不算，那不是你做的。 */
export function bondOnceItems(entries: BondEntry[]): { key: YearReviewOnceKey; items: OnceFound[] }[] {
    const mine = (entry: BondEntry) => {
        const space = parseBondId(entry.bondId);
        return entry.author === 'user' && entry.status === 'published' && space?.kind === 'persona' ? space.charId : null;
    };
    const letters: OnceFound[] = [];
    const capsules: OnceFound[] = [];
    for (const entry of entries) {
        const charId = mine(entry);
        if (!charId) continue;
        if (entry.kind === 'letter' && entry.letter?.sentAt) letters.push({ at: entry.letter.sentAt, title: entry.title, charId });
        if (entry.kind === 'capsule' && entry.capsule?.sealedAt) capsules.push({ at: entry.capsule.sealedAt, title: entry.title, charId });
    }
    return [{ key: 'letter', items: letters }, { key: 'capsule', items: capsules }];
}

export function pickOnce(found: { key: YearReviewOnceKey; items: OnceFound[] }[], characters: OnceChar[], year: number): YearReviewOnce[] {
    const names = new Map(characters.map(c => [c.id, c.name]));
    const only = found.flatMap(({ key, items }) => {
        const mine = items.filter((item): item is OnceFound & { at: number } => typeof item.at === 'number' && new Date(item.at).getFullYear() === year);
        if (mine.length !== 1) return [];
        const [{ at, title, charId }] = mine;
        return [{ key, at, title: typeof title === 'string' ? title.trim() : '', who: names.get(String(charId)) ?? '' }];
    }).sort((a, b) => a.at - b.at);
    const isMoment = (key: YearReviewOnceKey) => MOMENTS.some(([moment]) => moment === key);
    return [...only.filter(o => !isMoment(o.key)), ...only.filter(o => isMoment(o.key))].slice(0, LIMIT).sort((a, b) => a.at - b.at);
}

export async function readYearReviewOnce(characters: OnceChar[], year: number): Promise<YearReviewOnce[]> {
    const tables = await Promise.all(TABLES.map(async ({ key, store, pick }) => ({ key, items: await readTable(store, pick) })));
    const bond = bondOnceItems(await DB.getAllBondEntries().catch(() => [] as BondEntry[]));
    const moments = MOMENTS.map(([key, record]) => ({
        key,
        items: characters.flatMap(c => { const moment = c.specialMomentRecords?.[record]; return moment ? [{ at: moment.timestamp, charId: c.id }] : []; }),
    }));
    return pickOnce([...tables, ...bond, ...moments], characters, year);
}
