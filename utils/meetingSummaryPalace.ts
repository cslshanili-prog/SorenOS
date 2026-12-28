/**
 * 好幾個人的見面：總結也送進其他在場角色的記憶宮殿（plans/meeting-merge.md 6.6，2026-12-28 Liora：
 * 角色 A 開的見面、配角 B、C、D 也在，總結送進記憶宮殿時只有 A 有）。
 *
 * - 主角照舊（一對一一字不差）；其他人只送給**這段總結涵蓋的每一則都在場**的那幾位（中途才來、先走的不送：
 *   總結裡有他沒看到的事；他在場的那幾段由照場景整理那條用他自己的視角寫，utils/meetingPalace.ts）。
 * - 演的那場不送（不進記憶）。
 * - 送的結果記在總結上的 `palaceGuests`（角色 id → 跟主角那幾格同一個意思），畫面照它顯示每一位。
 *
 * 這個檔是純邏輯：誰收得到、每一位現在的狀態、送完要記什麼。送出去在 utils/dateSummaryPalace.ts。
 */

import type { CharacterProfile, DatePalaceGuestState, DateStory, DateStorySummary, Message } from '../types';
import type { DatePalaceConfig, PalaceSnapshot, SummaryPalaceState } from './dateSummaryPalace';
import { summaryPalaceState } from './dateSummaryPalace';
import type { DateStorySummaryImportResult } from './memoryPalace/pipeline';
import { isFictionMeeting, isMultiMeeting, meetingGuests } from './meetingCast';
import { meetingStoryMessages, meetingWitnesses } from './meetingPalace';

/** 一位其他角色跟這段總結的關係：full＝每一則都在場、partial＝只在場了一部分、absent＝都不在 */
export type SummaryAudience = 'full' | 'partial' | 'absent';

/** 一段總結涵蓋的範圍（訊息 id，含頭尾）；沒給＝整場（故事總覽） */
export interface SummaryRange { from: number; to: number }

export const summaryRangeOf = (summary: Pick<DateStorySummary, 'fromMessageId' | 'toMessageId'>): SummaryRange =>
    ({ from: summary.fromMessageId, to: summary.toMessageId });

/**
 * 主角以外每一位跟這段的關係（照正本每段記的在場名單；沒有名單的那幾段只有主角）。
 * 不是好幾個角色的見面、演的那場回空的。範圍裡一則都沒有（訊息刪光了）全部算 absent。
 */
export function summaryAudience(story: DateStory, messages: Message[], range?: SummaryRange): Record<string, SummaryAudience> {
    const out: Record<string, SummaryAudience> = {};
    if (!isMultiMeeting(story) || isFictionMeeting(story)) return out;
    const inRange = meetingStoryMessages(messages, story).filter(m => !range || (m.id >= range.from && m.id <= range.to));
    for (const id of meetingGuests(story)) {
        const seen = inRange.filter(m => meetingWitnesses(m, story).includes(id)).length;
        out[id] = seen === 0 ? 'absent' : seen === inRange.length ? 'full' : 'partial';
    }
    return out;
}

export interface SummaryGuestPlan {
    /** 要送的：每一則都在場、開了記憶宮殿 */
    send: Array<{ char: CharacterProfile; config: DatePalaceConfig }>;
    /** 每一則都在場、但沒開記憶宮殿（或沒設 Embedding） */
    off: CharacterProfile[];
    /** 只在場了一部分（不送整段；他在場的那幾段照場景整理那條會寫） */
    partial: CharacterProfile[];
}

/** 這段要送給主角以外的哪幾位（照名單順序；找不到角色卡的跳過） */
export function planSummaryGuests(input: {
    story: DateStory;
    messages: Message[];
    range?: SummaryRange;
    characters: CharacterProfile[];
    configFor: (char: CharacterProfile) => DatePalaceConfig | null;
}): SummaryGuestPlan {
    const plan: SummaryGuestPlan = { send: [], off: [], partial: [] };
    const audience = summaryAudience(input.story, input.messages, input.range);
    for (const id of meetingGuests(input.story)) {
        const char = input.characters.find(c => c.id === id);
        if (!char) continue;
        const a = audience[id];
        if (a === 'partial') { plan.partial.push(char); continue; }
        if (a !== 'full') continue;
        const config = input.configFor(char);
        if (config) plan.send.push({ char, config });
        else plan.off.push(char);
    }
    return plan;
}

/** 一位的狀態換成 summaryPalaceState 看得懂的樣子（同一套判斷：in／missing／dup／queued／none） */
export function guestPalaceState(
    target: { text: string; palaceGuests?: Record<string, DatePalaceGuestState> },
    charId: string,
    palace: PalaceSnapshot | null,
): SummaryPalaceState {
    const g = target.palaceGuests?.[charId];
    if (!g) return 'none';
    return summaryPalaceState({
        text: target.text,
        ...(g.at ? { palaceAt: g.at } : {}),
        ...(g.memoryId ? { palaceMemoryId: g.memoryId } : {}),
        ...(g.dup ? { palaceDup: g.dup } : {}),
        ...(g.queuedAt ? { palaceQueuedAt: g.queuedAt } : {}),
    }, palace);
}

/** 送完要記在那一位上的（跟主角的 palaceResultPatch 同一個意思）；鎖住、出錯不記（呼叫的人排進待存記憶） */
export function guestResultState(result: DateStorySummaryImportResult, now = Date.now()): DatePalaceGuestState | null {
    if (result.error) return null;
    if (result.stored > 0 || result.alreadyStored) return { at: now, ...(result.nodeId ? { memoryId: result.nodeId } : {}) };
    return { dup: { ...(result.dupOf?.memoryId ? { memoryId: result.dupOf.memoryId } : {}), why: result.dupOf?.why || 'judged', at: now } };
}

/** 套一批改動到 palaceGuests：null＝拿掉那一位（回到沒送的樣子）；部分欄位＝蓋上去 */
export function mergeGuestStates(
    prev: Record<string, DatePalaceGuestState> | undefined,
    patch: Record<string, Partial<DatePalaceGuestState> | null>,
): Record<string, DatePalaceGuestState> | undefined {
    const next: Record<string, DatePalaceGuestState> = { ...(prev || {}) };
    for (const [id, change] of Object.entries(patch)) {
        if (change === null) { delete next[id]; continue; }
        const merged: DatePalaceGuestState = { ...(next[id] || {}), ...change };
        for (const key of Object.keys(merged) as (keyof DatePalaceGuestState)[]) if (merged[key] === undefined) delete merged[key];
        next[id] = merged;
    }
    return Object.keys(next).length ? next : undefined;
}

/** 這一段送過哪幾位、各自的狀態（給畫面一行一行列）；名單照故事 */
export interface GuestRow {
    char: CharacterProfile;
    state: SummaryPalaceState | 'off' | 'partial';
}

export function summaryGuestRows(input: {
    story: DateStory;
    target: { text: string; palaceGuests?: Record<string, DatePalaceGuestState> };
    plan: SummaryGuestPlan;
    palaceOf: (charId: string) => PalaceSnapshot | null;
}): GuestRow[] {
    const rows: GuestRow[] = [];
    for (const { char } of input.plan.send) rows.push({ char, state: guestPalaceState(input.target, char.id, input.palaceOf(char.id)) });
    for (const char of input.plan.off) rows.push({ char, state: 'off' });
    for (const char of input.plan.partial) rows.push({ char, state: 'partial' });
    const order = new Map([input.story.charId, ...(input.story.cast || [])].map((id, i) => [id, i]));
    return rows.sort((a, b) => (order.get(a.char.id) ?? 99) - (order.get(b.char.id) ?? 99));
}

/** 還沒送、沒送成、宮殿裡找不到的那幾位（按「送給其他人」時照它送） */
export const guestsToSend = (rows: GuestRow[]): string[] =>
    rows.filter(r => r.state === 'none' || r.state === 'missing').map(r => r.char.id);
