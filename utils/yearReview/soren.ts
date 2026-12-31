/**
 * 年度報告 Soren 多出來的五頁（plans/year-review.md 第 2 批）：好感度、羈絆、記事牆、見面、TA 的這一年。
 * 上游沒有這幾樣，數字一律從 Soren 自己的表現算；只放數字、名字、一句事實，不放聊天正文。
 * 規矩跟其他頁一樣：0 是「還沒有」，null 是「讀不到／沒有這樣東西」。
 * 每頁都是「純函式（原始行 → 數字）＋讀資料那層」，讀的那層在 collect 時一次叫完。
 */
import type {
    AffinityEvent, AffinityRecord, BondEntry, BondLedgerRow, BondRecord, BondRoute, CharacterProfile, DateStory, MallOrder,
} from '../../types';
import type { AffinityDimKey } from '../../types';
import { DIM_KEYS, DIM_LABEL, STAGE_NAMES } from '../affinity/engine';
import { isBeforeStart } from '../affinity/view';
import { parseBondId } from '../bond/model';
import { routeLabel, stageLabel } from '../bond/routes';
import { primaryCounter } from '../bond/spaces';
import { buildGiftViews, giftOrdersFor } from '../bond/gift';
import { isBondOpen } from '../bond/openState';
import { lineFor, lineKey, lineView } from '../chatLine';
import { getLocalDateKey } from '../localDate';
import { MEMO_KIND_LABEL, type MemoKind, type MemoryMemo } from '../memoryPalace/memos';
import { isMeetingRow, meetingStoryIdOf } from '../meetingCastMeta';
import { parsePairLineId } from '../pairLine';

const TEXT_LIMIT = 60;
const MILESTONE_LIMIT = 5;
const PAIR_LIMIT = 3;

const yearOf = (at: number) => new Date(at).getFullYear();
const inYear = (at: unknown, year: number): at is number => typeof at === 'number' && Number.isFinite(at) && yearOf(at) === year;
const clip = (text: string | undefined) => {
    const chars = Array.from((text ?? '').replace(/\s+/g, ' ').trim());
    return chars.length > TEXT_LIMIT ? `${chars.slice(0, TEXT_LIMIT).join('')}…` : chars.join('');
};

// ─── 好感度 ─────────────────────────────────────────

export interface YearReviewAffinity {
    /** 年初在哪一階（這一年才建檔的，是建檔時的起點） */
    stageFrom: number;
    /** 今年最後停在哪一階 */
    stageTo: number;
    stageFromName: string;
    stageToName: string;
    /** 今年往上走了幾階（照階段紀錄數） */
    stageUps: number;
    /** 今年記下的事（撤回的、重估以前的、只改此刻感覺的不算） */
    events: number;
    /** 今年動得最多的一件；正負都算，change 帶正負號 */
    biggest: { at: number; fact: string; change: number } | null;
    /** 六維裡現在最高的那項；都還沒判定是 null */
    topDim: { key: AffinityDimKey; label: string; value: number } | null;
    /** 這一年才開始記 */
    builtThisYear: boolean;
}

const liveEvent = (record: AffinityRecord, e: AffinityEvent) => !e.deletedAt && !e.voided && !isBeforeStart(record, e);
const counted = (record: AffinityRecord, e: AffinityEvent) => liveEvent(record, e) && e.kind !== 'state';

/** 一條線的紀錄 → 這一年的好感度。沒建檔回 null。 */
export function buildYearReviewAffinityOf(record: AffinityRecord, events: AffinityEvent[], year: number, now = Date.now()): YearReviewAffinity | null {
    if (!record.start && !record.state) return null;
    const yearStart = new Date(year, 0, 1).getTime();
    const live = events.filter(e => liveEvent(record, e)).sort((a, b) => a.at - b.at);
    const before = live.filter(e => e.at < yearStart && e.after);
    const mine = live.filter(e => inYear(e.at, year));
    const startStage = record.start?.snapshot.stage;
    const stageFrom = before.length ? before[before.length - 1].after!.stage : (startStage ?? record.state?.stage ?? 1);
    const lastInYear = [...mine].reverse().find(e => e.after);
    const stageTo = lastInYear?.after?.stage ?? (yearOf(now) === year ? record.state?.stage : undefined) ?? stageFrom;
    const scored = mine.filter(e => counted(record, e) && typeof e.change === 'number' && e.change !== 0);
    const biggest = scored.reduce<AffinityEvent | null>((best, e) => (!best || Math.abs(e.change!) > Math.abs(best.change!) ? e : best), null);
    const dims = record.state?.dims;
    // 還沒判定的那項不算（公式裡當 0，不代表 TA 真的這樣看你）
    const topKey = dims ? DIM_KEYS.reduce<AffinityDimKey | null>((best, key) => {
        const d = dims[key];
        if (!d?.judged || typeof d.value !== 'number') return best;
        return best === null || d.value > dims[best].value ? key : best;
    }, null) : null;
    return {
        stageFrom, stageTo,
        stageFromName: STAGE_NAMES[stageFrom] || '', stageToName: STAGE_NAMES[stageTo] || '',
        stageUps: (record.stageLog || []).filter(mark => inYear(mark.at, year) && !isBeforeStart(record, mark)).length,
        events: mine.filter(e => counted(record, e)).length,
        biggest: biggest ? { at: biggest.at, fact: clip(biggest.fact || biggest.set?.reason), change: Math.round(biggest.change! * 10) / 10 } : null,
        topDim: topKey ? { key: topKey, label: DIM_LABEL[topKey], value: Math.round(dims![topKey].value * 10) / 10 } : null,
        builtThisYear: !!record.start && inYear(record.start.at, year),
    };
}

/** 一個角色（含小號）對你的幾條線，挑今年記得最多的那條；都沒建檔回 null。 */
export function buildYearReviewAffinity(lines: { record: AffinityRecord; events: AffinityEvent[] }[], year: number, now = Date.now()): YearReviewAffinity | null {
    const built = lines.flatMap(({ record, events }) => {
        const view = buildYearReviewAffinityOf(record, events, year, now);
        return view ? [{ view, updatedAt: record.updatedAt }] : [];
    });
    built.sort((a, b) => b.view.events - a.view.events || b.updatedAt - a.updatedAt);
    return built[0]?.view ?? null;
}

// ─── 羈絆 ───────────────────────────────────────────

export interface YearReviewBondSpace {
    route: BondRoute | undefined;
    routeLabel: string;
    stageLabel: string;
    /** 首頁那個天數（第幾天）與它的名字（相識、交往…）；沒填日期是 null */
    days: number | null;
    daysLabel: string;
    lettersSent: number;
    lettersReceived: number;
    giftsGiven: number;
    giftsReceived: number;
    /** 約定的完成紀錄（每一次做到都算一筆） */
    promisesKept: number;
    /** 今年記下的片刻（你收存的、TA 寫的片段都算） */
    moments: number;
    /** 今年的里程碑，照時間先後，最多五件 */
    milestones: { at: number; title: string }[];
}

/** 一個羈絆空間（身份卡 × 角色）今年的數字。gifts 是這條線的禮物圖鑑（buildGiftViews 現排的）。 */
export function buildYearReviewBondSpace(input: {
    bond: BondRecord; metDate: string | undefined; todayKey: string; charIds: string[];
    entries: BondEntry[]; ledger: BondLedgerRow[]; gifts: { dir: 'out' | 'in'; state: string; at: number; secret?: boolean }[]; year: number;
}): YearReviewBondSpace {
    const { bond, entries, year } = input;
    const counter = primaryCounter(bond, input.metDate, input.todayKey);
    const published = entries.filter(e => e.status === 'published' && !e.hidden);
    const fromUser = (e: BondEntry) => e.author === 'user';
    const fromChar = (e: BondEntry) => input.charIds.includes(e.author);
    const letters = published.filter(e => e.kind === 'letter' && e.letter);
    const eventAt = (e: BondEntry) => {
        const d = e.eventDate;
        if ((d.precision === 'day' || d.precision === 'month') && d.date) {
            const [y, m, day] = d.date.split('-').map(Number);
            if (y) return new Date(y, (m || 1) - 1, day || 1).getTime();
        }
        return e.writtenAt;
    };
    const milestones = published.filter(e => e.kind === 'milestone' && inYear(eventAt(e), year))
        .map(e => ({ at: eventAt(e), title: clip(e.title || e.text) })).filter(m => m.title)
        .sort((a, b) => a.at - b.at);
    const realGifts = input.gifts.filter(g => g.state === 'given' && !g.secret && inYear(g.at, year));
    return {
        route: bond.route,
        routeLabel: routeLabel(bond.route),
        stageLabel: stageLabel(bond),
        days: counter.days,
        daysLabel: counter.label,
        lettersSent: letters.filter(e => fromUser(e) && inYear(e.letter!.sentAt, year)).length,
        lettersReceived: letters.filter(e => fromChar(e) && inYear(e.letter!.arrivedAt ?? e.letter!.sentAt, year)).length,
        giftsGiven: realGifts.filter(g => g.dir === 'out').length,
        giftsReceived: realGifts.filter(g => g.dir === 'in').length,
        promisesKept: input.ledger.filter(row => row.promiseId && !row.miss && !row.revokedAt && inYear(row.at, year)).length,
        moments: published.filter(e => e.kind === 'moment' && inYear(e.writtenAt, year)).length,
        milestones: milestones.slice(-MILESTONE_LIMIT),
    };
}

// ─── 記事牆 ─────────────────────────────────────────

export interface YearReviewMemos {
    /** 今年 TA 記下關於你的小事（你手寫的不算，那是你記的；被換掉的舊版本不算） */
    noted: number;
    /** 最常記的那一類 */
    topKind: { kind: MemoKind; label: string; count: number } | null;
    /** 今年做到的約定 */
    promisesDone: number;
    /** 現在還沒做到的約定（不限今年說的） */
    promisesPending: number;
}

export function buildYearReviewMemos(memos: MemoryMemo[], year: number): YearReviewMemos {
    const noted = memos.filter(m => m.subject === 'user' && m.origin !== 'manual' && m.status !== 'changed' && inYear(m.at, year));
    const kinds = new Map<MemoKind, number>();
    for (const m of noted) kinds.set(m.kind, (kinds.get(m.kind) ?? 0) + 1);
    const top = [...kinds].sort((a, b) => b[1] - a[1])[0];
    const promises = memos.filter(m => m.kind === 'promise' && m.promise && m.status === 'active');
    return {
        noted: noted.length,
        topKind: top ? { kind: top[0], label: MEMO_KIND_LABEL[top[0]], count: top[1] } : null,
        promisesDone: promises.filter(m => m.promise!.state === 'done' && inYear(m.promise!.settledAt, year)).length,
        promisesPending: promises.filter(m => m.promise!.state === 'pending').length,
    };
}

// ─── 見面 ───────────────────────────────────────────

export interface YearReviewMeetings {
    /** 今年 TA 在的見面（TA 開的、被找去的都算；演的那場另外數） */
    meetings: number;
    /** 好幾個角色一起的 */
    group: number;
    /** 這場是演的 */
    plays: number;
    completed: number;
    /** 最常一起來的另一位角色 */
    companion: { name: string; count: number } | null;
    /** 說最多話的那一場（照 TA 這邊看得到的段落數） */
    longest: { title: string; at: number; messages: number } | null;
}

export function buildYearReviewMeetings(input: {
    stories: DateStory[]; charIds: string[]; year: number;
    /** 每場在 TA 那幾條線上的段落數（正本＋副本） */
    rows: Map<string, number>;
    nameOf: (id: string) => string | undefined;
}): YearReviewMeetings {
    const ids = new Set(input.charIds);
    const mine = input.stories.filter(s => inYear(s.createdAt, input.year) && (ids.has(s.charId) || (s.cast || []).some(id => ids.has(id))));
    const real = mine.filter(s => !s.fiction);
    const castOf = (s: DateStory) => [...new Set([s.charId, ...(s.cast || [])])];
    const others = new Map<string, number>();
    for (const s of real) for (const id of castOf(s)) if (!ids.has(id) && input.nameOf(id)) others.set(id, (others.get(id) ?? 0) + 1);
    const top = [...others].sort((a, b) => b[1] - a[1])[0];
    const longest = real.map(s => ({ s, n: input.rows.get(s.id) ?? 0 })).filter(x => x.n > 0)
        .sort((a, b) => b.n - a.n || a.s.createdAt - b.s.createdAt)[0];
    return {
        meetings: real.length,
        group: real.filter(s => castOf(s).length > 1).length,
        plays: mine.length - real.length,
        completed: real.filter(s => s.status === 'completed').length,
        companion: top ? { name: input.nameOf(top[0])!, count: top[1] } : null,
        longest: longest ? { title: (longest.s.title || '').trim(), at: longest.s.createdAt, messages: longest.n } : null,
    };
}

/** 讀私聊時順便數：每場見面在 TA 這邊有幾段（年度報告讀聊天那一趟一起數，不另讀一次） */
export function countMeetingRows(into: Map<string, number>, message: { metadata?: any; isHidden?: boolean }): void {
    if (!isMeetingRow(message as any) || (message as any).isHidden) return;
    const id = meetingStoryIdOf(message as any);
    if (id) into.set(id, (into.get(id) ?? 0) + 1);
}

// ─── TA 的這一年（跟別的角色私下聊的） ────────────────

export interface YearReviewTaYear {
    /** 今年 TA 在角色私聊裡的訊息（兩人一起的那條線，雙方都算） */
    messages: number;
    /** 跟幾位聊過 */
    people: number;
    /** 聊最多的幾位，只有名字與則數 */
    top: { name: string; messages: number }[];
}

export function buildYearReviewTaYear(
    pairs: { pairId: string; messages: number }[], charIds: string[], nameOf: (id: string) => string | undefined,
    /** 對方的小號併回對方本人 */
    ownerOf: (id: string) => string = id => id,
): YearReviewTaYear {
    const ids = new Set(charIds);
    const byOther = new Map<string, number>();
    let messages = 0;
    for (const { pairId, messages: n } of pairs) {
        const pair = parsePairLineId(pairId);
        if (!pair || !n) continue;
        const [a, b] = pair;
        const raw = ids.has(a) ? b : ids.has(b) ? a : null;
        const other = raw && ownerOf(raw);
        if (!other || ids.has(other)) continue;
        messages += n;
        byOther.set(other, (byOther.get(other) ?? 0) + n);
    }
    const named = [...byOther].map(([id, n]) => ({ name: nameOf(id) || '', messages: n })).sort((a, b) => b.messages - a.messages);
    return { messages, people: byOther.size, top: named.filter(x => x.name).slice(0, PAIR_LIMIT) };
}

// ─── 讀資料那層 ──────────────────────────────────────

/** 羈絆那頁要的原料：幾張表整張讀好的行 */
export interface BondSpaceSource {
    char: CharacterProfile;
    /** 本人＋小號的角色卡（同一份 id 也在 charIds 裡） */
    profiles: CharacterProfile[];
    charIds: string[];
    year: number;
    now: number;
    bonds: BondRecord[];
    bondEntries: BondEntry[];
    ledger: BondLedgerRow[];
    orders: MallOrder[];
}

/** 這個角色（含小號）對你的每條線的好感紀錄，連事件帳 */
export async function readAffinityLines(
    charIds: string[], records: AffinityRecord[], eventsOf: (recordId: string) => Promise<AffinityEvent[]>,
): Promise<{ record: AffinityRecord; events: AffinityEvent[] }[]> {
    const ids = new Set(charIds);
    const mine = records.filter(r => ids.has(r.charId) && r.toKind === 'persona');
    return Promise.all(mine.map(async record => ({ record, events: await eventsOf(record.id) })));
}

/** 這個角色跟你的羈絆空間（只看開著的），挑主線那個；沒有主線就挑今年東西最多的。數字照所有開著的空間加起來。 */
export function buildCharBondSpace(src: BondSpaceSource): YearReviewBondSpace | null {
    const ids = new Set(src.charIds);
    const spaces = src.bonds.filter(b => b.kind === 'persona' && ids.has(b.charId) && isBondOpen(b));
    if (!spaces.length) return null;
    const todayKey = getLocalDateKey(new Date(Math.min(src.now, new Date(src.year, 11, 31, 12).getTime())));
    const views = spaces.map(bond => {
        const parsed = parseBondId(bond.id);
        const personaKey = parsed?.kind === 'persona' ? parsed.personaKey : undefined;
        const owner = src.profiles.find(c => c.id === bond.charId) || src.char;
        const line = lineFor(owner, personaKey);
        const entries = src.bondEntries.filter(e => e.bondId === bond.id);
        const gifts = buildGiftViews({ orders: giftOrdersFor(src.orders, bond.charId, lineKey(line)), entries, forViewer: 'user', now: src.now });
        const metDate = lineView(owner, line).acquaintanceStartDate;
        const view = buildYearReviewBondSpace({
            bond, metDate, todayKey, charIds: src.charIds, entries,
            ledger: src.ledger.filter(row => row.bondId === bond.id), gifts, year: src.year,
        });
        return { bond, view, main: bond.charId === src.char.id && (!personaKey || personaKey === src.char.primaryPersonaKey) };
    });
    const weight = (v: YearReviewBondSpace) => v.lettersSent + v.lettersReceived + v.giftsGiven + v.giftsReceived + v.promisesKept + v.moments + v.milestones.length;
    views.sort((a, b) => Number(b.main) - Number(a.main) || weight(b.view) - weight(a.view));
    const [lead] = views;
    const sum = (key: keyof Pick<YearReviewBondSpace, 'lettersSent' | 'lettersReceived' | 'giftsGiven' | 'giftsReceived' | 'promisesKept' | 'moments'>) =>
        views.reduce((total, v) => total + v.view[key], 0);
    return {
        ...lead.view,
        lettersSent: sum('lettersSent'), lettersReceived: sum('lettersReceived'),
        giftsGiven: sum('giftsGiven'), giftsReceived: sum('giftsReceived'),
        promisesKept: sum('promisesKept'), moments: sum('moments'),
        milestones: views.flatMap(v => v.view.milestones).sort((a, b) => a.at - b.at).slice(-MILESTONE_LIMIT),
    };
}
