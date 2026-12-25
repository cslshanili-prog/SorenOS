/**
 * 記事牆的畫面那半（plans/memory-memos.md 第 2 批）：分頁、篩選、搜尋、排、被換掉的那串。
 * 純邏輯，畫面在 components/memoryPalace/MemoWallPage.tsx，讀寫在 memoStore.ts。
 */
import { getLocalDateKey, parseLocalDateKey } from '../localDate';
import { personKey } from '../personMatch';
import { cleanMemoText, memoKey, MEMO_KIND_LABEL, MEMO_RECALL_PINNED_MAX, type MemoKind, type MemoryMemo, type MemoSubject } from './memos';
import { memoryJumpTarget, type MemoryJumpTarget } from './sourceLabel';
import { mentionedPeople, type RecallPerson } from './personRecall';

// ─── 分頁 ──────────────────────────────────────────────

export type MemoWallTab = 'all' | 'user' | 'self' | 'thought' | 'people' | 'past';

/** 「你」那格寫的是那條線的那張卡，畫面上照卡名換字 */
export const MEMO_WALL_TABS: { key: MemoWallTab; label: string }[] = [
    { key: 'all', label: '全部' },
    { key: 'user', label: '你' },
    { key: 'self', label: '我' },
    { key: 'thought', label: '我想到的' },
    { key: 'people', label: '身邊的人' },
    { key: 'past', label: '往事' },
];

/** 一條記事放在哪一格：我想到的、往事照種類，其他照關於誰 */
export function memoWallTabOf(memo: Pick<MemoryMemo, 'kind' | 'subject'>): Exclude<MemoWallTab, 'all'> {
    if (memo.kind === 'thought') return 'thought';
    if (memo.kind === 'past') return 'past';
    if (memo.kind === 'people' || memo.subject === 'other') return 'people';
    return memo.subject === 'user' ? 'user' : 'self';
}

// ─── 日期 ──────────────────────────────────────────────

/** 牆上那條的日期：寫的時候記了故事裡的那天就用那天，沒有照現實 */
export function memoWallDate(memo: Pick<MemoryMemo, 'at' | 'storyDateKey'>): number {
    if (memo.storyDateKey) {
        const d = parseLocalDateKey(memo.storyDateKey);
        if (d) return d.getTime() + 12 * 60 * 60 * 1000;
    }
    return memo.at;
}

export const memoWallDayKey = (memo: Pick<MemoryMemo, 'at' | 'storyDateKey'>): string =>
    memo.storyDateKey || getLocalDateKey(new Date(memo.at));

/** 「2026年12月24日」 */
export function memoDayLabel(dayKey: string): string {
    const d = parseLocalDateKey(dayKey);
    if (!d) return dayKey;
    return `${d.getFullYear()}年${d.getMonth() + 1}月${d.getDate()}日`;
}

// ─── 被換掉的那串 ──────────────────────────────────────

/** 這條換掉了哪些（舊的在前，一路往回找；繞圈的不會卡死） */
export function memoHistory(memo: Pick<MemoryMemo, 'id'>, all: ReadonlyArray<MemoryMemo>): MemoryMemo[] {
    const byNext = new Map<string, MemoryMemo[]>();
    for (const m of all) {
        if (m.status !== 'changed' || !m.changedTo) continue;
        const list = byNext.get(m.changedTo) || [];
        list.push(m);
        byNext.set(m.changedTo, list);
    }
    const out: MemoryMemo[] = [];
    const seen = new Set<string>([memo.id]);
    let frontier = [memo.id];
    while (frontier.length) {
        const next: string[] = [];
        for (const id of frontier) {
            for (const prev of byNext.get(id) || []) {
                if (seen.has(prev.id)) continue;
                seen.add(prev.id);
                out.push(prev);
                next.push(prev.id);
            }
        }
        frontier = next;
    }
    return out.sort((a, b) => (a.changedAt || a.updatedAt) - (b.changedAt || b.updatedAt));
}

/** 被換掉、換成的那條卻不在了（舊資料或沒刪乾淨）：自己列出來，劃掉顯示 */
export function orphanChangedMemos(all: ReadonlyArray<MemoryMemo>): MemoryMemo[] {
    const ids = new Set(all.map(m => m.id));
    return all.filter(m => m.status === 'changed' && (!m.changedTo || !ids.has(m.changedTo)));
}

/** 一條被換掉的，最後換成了哪條（還在的那條；找不到回 undefined） */
export function memoCurrentVersion(memo: MemoryMemo, all: ReadonlyArray<MemoryMemo>): MemoryMemo | undefined {
    const byId = new Map(all.map(m => [m.id, m]));
    const seen = new Set<string>();
    let cur: MemoryMemo | undefined = memo;
    while (cur && cur.status === 'changed' && cur.changedTo && !seen.has(cur.id)) {
        seen.add(cur.id);
        cur = byId.get(cur.changedTo);
    }
    return cur && cur.status === 'active' ? cur : undefined;
}

// ─── 篩選、搜尋 ────────────────────────────────────────

export interface MemoWallFilter {
    tab: MemoWallTab;
    kind?: MemoKind | 'all';
    /** 哪條線（身份鍵；主線用 primaryKey 那張） */
    line?: string | 'all';
    pinnedOnly?: boolean;
    query?: string;
}

export interface MemoWallContext {
    /** 角色主線那張卡的身份鍵（沒標線的記事算這條） */
    primaryKey?: string;
    /** 角色 id → 名字（搜尋「提到的人」用） */
    nameOf?: (id: string) => string | undefined;
}

/** 這條記事在哪條線（沒標＝主線） */
export const memoLineOf = (memo: Pick<MemoryMemo, 'personaKey'>, primaryKey?: string): string =>
    memo.personaKey || primaryKey || '';

const norm = (s: string) => (s || '').normalize('NFKC').toLowerCase();

/** 搜尋：每個詞都要出現在內文、提到的人或種類裡 */
export function memoMatchesQuery(memo: MemoryMemo, query: string, ctx: MemoWallContext = {}): boolean {
    const words = norm(query).split(/\s+/).filter(Boolean);
    if (!words.length) return true;
    const hay = norm([
        memo.text,
        MEMO_KIND_LABEL[memo.kind] || '',
        ...(memo.aboutNames || []),
        ...(memo.aboutIds || []).map(id => ctx.nameOf?.(id) || ''),
        memo.source?.label || '',
    ].join(' '));
    return words.every(w => hay.includes(w));
}

/** 牆上要列的：還是這樣的（加上沒有下一條的被換掉的），照篩選 */
export function filterMemoWall(all: ReadonlyArray<MemoryMemo>, filter: MemoWallFilter, ctx: MemoWallContext = {}): MemoryMemo[] {
    const orphans = new Set(orphanChangedMemos(all).map(m => m.id));
    return all.filter(m => {
        if (m.status !== 'active' && !orphans.has(m.id)) return false;
        if (filter.tab !== 'all' && memoWallTabOf(m) !== filter.tab) return false;
        if (filter.kind && filter.kind !== 'all' && m.kind !== filter.kind) return false;
        if (filter.line && filter.line !== 'all' && memoLineOf(m, ctx.primaryKey) !== filter.line) return false;
        if (filter.pinnedOnly && !m.pinned) return false;
        if (filter.query && !memoMatchesQuery(m, filter.query, ctx)) return false;
        return true;
    });
}

/** 每一格幾條（還是這樣的那些，不看分頁本身） */
export function memoWallCounts(all: ReadonlyArray<MemoryMemo>, filter: Omit<MemoWallFilter, 'tab'>, ctx: MemoWallContext = {}): Record<MemoWallTab, number> {
    const counts: Record<MemoWallTab, number> = { all: 0, user: 0, self: 0, thought: 0, people: 0, past: 0 };
    for (const m of filterMemoWall(all, { ...filter, tab: 'all' }, ctx)) {
        counts.all++;
        counts[memoWallTabOf(m)]++;
    }
    return counts;
}

// ─── 排、分組 ──────────────────────────────────────────

const newestFirst = (a: MemoryMemo, b: MemoryMemo) =>
    memoWallDate(b) - memoWallDate(a) || b.createdAt - a.createdAt;

export interface MemoWallSection {
    key: string;
    title: string;
    memos: MemoryMemo[];
}

/** 釘起來的在最上面，其他照那件事的日子分組、新的在上 */
export function memoWallSections(list: ReadonlyArray<MemoryMemo>): MemoWallSection[] {
    const sorted = [...list].sort(newestFirst);
    const pinned = sorted.filter(m => m.pinned && m.status === 'active');
    const sections: MemoWallSection[] = [];
    if (pinned.length) sections.push({ key: 'pinned', title: '釘起來的', memos: pinned });
    const byDay = new Map<string, MemoryMemo[]>();
    for (const m of sorted) {
        if (m.pinned && m.status === 'active') continue;
        const day = memoWallDayKey(m);
        const bucket = byDay.get(day) || [];
        bucket.push(m);
        byDay.set(day, bucket);
    }
    for (const [day, memos] of byDay) sections.push({ key: day, title: memoDayLabel(day), memos });
    return sections;
}

/** 釘太多時聊天裡只帶最新的那幾條（memos.ts 的召回上限）；超過了回超過幾條 */
export function pinnedOverflow(all: ReadonlyArray<MemoryMemo>): number {
    const n = all.filter(m => m.status === 'active' && m.pinned).length;
    return Math.max(0, n - MEMO_RECALL_PINNED_MAX);
}

// ─── 跳回原文 ──────────────────────────────────────────

/** 這條記事能不能跳回原文、跳去哪（跟記憶的「看原文」同一套，sourceLabel.ts 的 memoryJumpTarget） */
export function memoJumpTarget(memo: Pick<MemoryMemo, 'charId' | 'personaKey' | 'source' | 'groupId' | 'text'>): MemoryJumpTarget | null {
    if (!memo.source) return null;
    const msgId = memo.source.messageId;
    return memoryJumpTarget({
        content: memo.text,
        tags: [],
        source: {
            kind: memo.source.kind,
            ...(memo.source.label ? { label: memo.source.label } : {}),
            ...(memo.source.refId ? { refId: memo.source.refId } : {}),
            ...(msgId && msgId > 0 ? { firstMsgId: msgId, lastMsgId: msgId } : {}),
        },
        ...(memo.groupId ? { groupId: memo.groupId } : {}),
        charId: memo.charId,
        ...(memo.personaKey ? { personaKey: memo.personaKey } : {}),
    });
}

// ─── 手寫一條 ──────────────────────────────────────────

/** 沒選關於誰時先猜一個：我開頭＝我，提到你那張卡＝你，其他＝身邊的人 */
export function guessMemoSubject(text: string, opts: { userNames?: ReadonlyArray<string>; charNames?: ReadonlyArray<string> } = {}): MemoSubject {
    const clean = cleanMemoText(text);
    if (/^我/.test(clean)) return 'self';
    const hay = personKey(clean);
    if ((opts.charNames || []).some(n => n && hay.startsWith(personKey(n)))) return 'self';
    if ((opts.userNames || []).some(n => n && personKey(n).length >= 1 && hay.includes(personKey(n)))) return 'user';
    return 'other';
}

/** 手寫或改過的那句能不能存（去掉標點至少兩個字） */
export const memoTextUsable = (text: string): boolean => Array.from(memoKey(cleanMemoText(text))).length >= 2;

/**
 * 手寫那條記在哪天：
 * - 這條線有故事的時鐘：`storyDateKey` 記選的那天（故事裡的日子），`at` 記現在（現實）
 * - 照現實：選的是今天就記現在，其他天記那天中午
 */
export function manualMemoTime(dayKey: string, opts: { hasClock: boolean; now: number }): { at: number; storyDateKey?: string } {
    if (opts.hasClock) return { at: opts.now, storyDateKey: dayKey };
    if (dayKey === getLocalDateKey(new Date(opts.now))) return { at: opts.now };
    const d = parseLocalDateKey(dayKey);
    return { at: d ? d.getTime() + 12 * 60 * 60 * 1000 : opts.now };
}

/** 提到的人：原本記著的留著（代名詞也算），內文裡新出現的角色補上；自己不算 */
export function memoAboutIds(text: string, people: ReadonlyArray<RecallPerson>, ownerId: string, keep: ReadonlyArray<string> = []): string[] {
    const out = keep.filter(id => id && id !== ownerId);
    for (const id of mentionedPeople(text, [...people], ownerId)) if (!out.includes(id)) out.push(id);
    return out;
}
