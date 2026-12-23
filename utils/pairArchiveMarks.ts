/**
 * 角色私聊整理到哪（兩條水位線，都照「第幾行」算，兩邊的聯絡人各存一份）：
 * - archivedThru：話題盒整理到第幾行。這之前的原文不再進他們自己的對話（只看話題盒），滿 100 行整理一次。
 * - palaceThru：兩邊的記憶寫進記憶宮殿到第幾行。停了一陣子、還沒滿 100 行的那段先寫進宮殿時只推這條，
 *   原文照樣留在他們的對話裡；之後滿 100 行整理時，這段寫過的記憶不再重寫（utils/pairChatRun.ts）。
 *
 * 讀的時候兩邊取大的（有一邊的聯絡人沒記到也不會重寫）。剛整理完那一分鐘，角色卡還沒更新到登記表，
 * 照這裡記下的算；刪改、清空那條線時要 forgetPairMarks。同一對同時只整理一份（claimPairArchive）。
 */
import type { PhoneContact } from '../types';

export interface PairMarks {
    archivedThru: number;
    /** 記憶寫到第幾行（不會小於 archivedThru：整理過話題盒的那段記憶也寫過了） */
    palaceThru: number;
}

const MEMO_MS = 60_000;
const memo = new Map<string, { archivedThru: number; palaceThru: number; at: number }>();
const busy = new Set<string>();

type MarkFields = Pick<PhoneContact, 'archivedThru' | 'palaceThru'> | undefined | null;

export function pairMarksFor(contacts: MarkFields[], pairId?: string, now = Date.now()): PairMarks {
    let archived = Math.max(0, ...contacts.map(c => c?.archivedThru ?? 0));
    let palace = Math.max(0, ...contacts.map(c => c?.palaceThru ?? 0));
    const m = pairId ? memo.get(pairId) : undefined;
    if (m && now - m.at < MEMO_MS) {
        archived = Math.max(archived, m.archivedThru);
        palace = Math.max(palace, m.palaceThru);
    }
    return { archivedThru: archived, palaceThru: Math.max(palace, archived) };
}

/** 剛推進的水位線先記一分鐘（角色卡更新到登記表之前，下一次整理照這裡的算） */
export function notePairMarks(pairId: string, marks: Partial<PairMarks>, now = Date.now()): void {
    const cur = memo.get(pairId);
    const fresh = cur && now - cur.at < MEMO_MS ? cur : { archivedThru: 0, palaceThru: 0 };
    memo.set(pairId, {
        archivedThru: Math.max(fresh.archivedThru, marks.archivedThru ?? 0),
        palaceThru: Math.max(fresh.palaceThru, marks.palaceThru ?? 0),
        at: now,
    });
}

/** 刪改、清空那條線：水位線照聯絡人上改過的算，記下的那份不要了 */
export function forgetPairMarks(pairId: string): void {
    memo.delete(pairId);
}

/** 這一對現在沒人在整理就拿走（回 true）；有人在整理回 false，這次不整理 */
export function claimPairArchive(pairId: string): boolean {
    if (busy.has(pairId)) return false;
    busy.add(pairId);
    return true;
}

export function releasePairArchive(pairId: string): void {
    busy.delete(pairId);
}
