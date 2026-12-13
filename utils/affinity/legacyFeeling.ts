/**
 * 羈絆的「親近與信任」併進好感度（plans/affinity.md 第 3 批）。純函式，零依賴（只引型別）。
 *
 * - 舊的事件帳（`bond_feeling_log`）轉成好感度事件帳的紀錄：`scene: 'summary'`、`legacy`，保留原文、時間、類別、Δ。
 *   只留著看、不計分——建檔時已經把親近、信任那兩個數字當參考，再算一次就重複了。
 * - 還沒修好的傷照樣帶過來：已經建檔的放進起點，還沒建檔的先記在紀錄上，建檔時放進去。
 */
import type { AffinityEvent, AffinityHurt, BondFeeling, BondFeelingEvent } from '../../types';
import { AFFINITY_TAGS } from './engine';

export const legacyEventId = (oldId: string) => `legacy_${oldId}`;
export const legacyHurtId = (oldId: string) => `legacy_hurt_${oldId}`;

/** 舊事件帳 → 好感度事件帳的紀錄（撤回過的照樣標撤回） */
export function legacyEventsFromFeeling(log: BondFeelingEvent[], recordId: string): AffinityEvent[] {
    return [...log].sort((a, b) => a.at - b.at).map(e => ({
        id: legacyEventId(e.id), recordId, at: e.at, kind: 'state' as const, scene: 'summary' as const,
        fact: e.what,
        ...(AFFINITY_TAGS[e.category] ? { tag: e.category } : {}),
        legacy: {
            from: 'bondFeeling' as const, category: e.category, delta: { ...e.delta }, source: e.source,
            ...(e.hurt ? { hurt: true } : {}), ...(e.repairs ? { repairs: legacyHurtId(e.repairs) } : {}),
        },
        ...(e.deletedAt ? { deletedAt: e.deletedAt, deletedWhy: 'undo' as const } : {}),
    }));
}

/** 還沒修好的傷 → 好感度的傷（扣掉的量＝親近＋信任當初扣的，減掉回補過的） */
export function carriedHurtsFromFeeling(f: BondFeeling | undefined | null): AffinityHurt[] {
    if (!f) return [];
    return (f.openHurts || []).filter(h => !h.repairedAt).map(h => {
        const lost = Math.abs(Math.min(0, h.lost.closeness)) + Math.abs(Math.min(0, h.lost.trust));
        const recovered = Math.max(0, (h.recovered?.closeness || 0) + (h.recovered?.trust || 0));
        return {
            id: legacyHurtId(h.id), at: h.at, fact: h.what, severity: h.severity, lost,
            ...(recovered ? { recovered } : {}),
        };
    });
}

/** 兩串傷合起來（同一個 id 留前面那筆） */
export function mergeHurts(a: AffinityHurt[] | undefined, b: AffinityHurt[] | undefined): AffinityHurt[] {
    const out: AffinityHurt[] = [];
    for (const h of [...(a || []), ...(b || [])]) if (!out.some(x => x.id === h.id)) out.push({ ...h });
    return out;
}
