/**
 * 神經鏈接列表怎麼排（plans/character-tiles.md「小卡與世界裡的全部」，2026-12-26）：純邏輯。
 *
 * - 卡的大小：一排兩張大卡（原本）或一排三張小卡，記在這台裝置上。
 * - 世界裡怎麼看：照分組（原本，每組一條小標題）／全部攤平成一張表／只看某一組。
 *   照「主角／配角」分頁 × 世界各記各的：同一個世界，主角那頁常常一人一組、看全部比較好，配角那頁照分組。
 */
import type { CharacterProfile } from '../types';
import type { SwitcherSection } from './worldSections';

export type TileLayout = 'large' | 'small';

export const TILE_LAYOUT_KEY = 'soren_char_tile_layout_v1';
export const WORLD_FILTER_KEY = 'soren_world_list_filter_v1';

export function loadTileLayout(): TileLayout {
    try { return localStorage.getItem(TILE_LAYOUT_KEY) === 'small' ? 'small' : 'large'; } catch { return 'large'; }
}

export function saveTileLayout(layout: TileLayout): void {
    try {
        if (layout === 'small') localStorage.setItem(TILE_LAYOUT_KEY, 'small');
        else localStorage.removeItem(TILE_LAYOUT_KEY);
    } catch { /* 存不了就只這次有效 */ }
}

/** 沒建世界時的分頁：大卡一頁 6 張（三排），小卡一頁 12 張（四排） */
export const tilePageSize = (layout: TileLayout): number => (layout === 'small' ? 12 : 6);

/**
 * 世界裡怎麼看。'grouped'＝照分組；'all'＝全部；'sec:<分組 id>'＝只看那一組；'sec:'＝只看沒分組的（「其他」）。
 */
export type WorldListFilter = string;

const sectionValue = (part: SwitcherSection) => `sec:${part.section?.id || ''}`;

/** 記在哪一格：分頁 × 世界 */
export const worldFilterSlot = (tab: string, worldId: string) => `${tab}:${worldId}`;

export function loadWorldFilters(): Record<string, WorldListFilter> {
    try {
        const raw = localStorage.getItem(WORLD_FILTER_KEY);
        const obj = raw ? JSON.parse(raw) : null;
        if (!obj || typeof obj !== 'object' || Array.isArray(obj)) return {};
        const out: Record<string, WorldListFilter> = {};
        for (const [k, v] of Object.entries(obj)) if (typeof v === 'string') out[k] = v;
        return out;
    } catch { return {}; }
}

/** 照分組是預設，存回去時拿掉那一格 */
export function withWorldFilter(all: Record<string, WorldListFilter>, slot: string, value: WorldListFilter): Record<string, WorldListFilter> {
    const next = { ...all };
    if (value === 'grouped') delete next[slot];
    else next[slot] = value;
    return next;
}

export function saveWorldFilters(all: Record<string, WorldListFilter>): void {
    try {
        if (Object.keys(all).length) localStorage.setItem(WORLD_FILTER_KEY, JSON.stringify(all));
        else localStorage.removeItem(WORLD_FILTER_KEY);
    } catch { /* 存不了就只這次有效 */ }
}

/** 這個世界這一頁要不要給篩選：世界建了分組、而且這頁的人分在兩塊以上才有得選 */
export const worldHasFilter = (worldHasSections: boolean, parts: SwitcherSection[]): boolean =>
    worldHasSections && parts.length >= 2;

/** 存的那格對不上（分組刪了、這頁那組沒人）就回到照分組 */
export function resolveWorldFilter(stored: WorldListFilter | undefined, parts: SwitcherSection[]): WorldListFilter {
    if (stored === 'all') return 'all';
    if (stored && stored.startsWith('sec:') && parts.some(p => sectionValue(p) === stored)) return stored;
    return 'grouped';
}

export interface WorldFilterChip {
    value: WorldListFilter;
    label: string;
    /** undefined＝不寫人數（「依分組」那顆） */
    count?: number;
}

/** 篩選那排：依分組、全部、每一組（照世界裡的順序，沒分組的叫「其他」放最後） */
export function worldFilterChips(parts: SwitcherSection[]): WorldFilterChip[] {
    const total = parts.reduce((n, p) => n + p.chars.length, 0);
    return [
        { value: 'grouped', label: '依分組' },
        { value: 'all', label: '全部', count: total },
        ...parts.map(p => ({ value: sectionValue(p), label: p.section?.name || '其他', count: p.chars.length })),
    ];
}

export interface WorldListBlock {
    key: string;
    /** 有就畫一條分組小標題 */
    heading?: { name: string; count: number };
    chars: CharacterProfile[];
}

/**
 * 照篩選切成要畫的幾塊。照分組：每組一塊（世界有分組才帶小標題）；
 * 全部：一塊、不帶小標題，照分組的順序攤平，主角在前、配角在後；只看一組：那一塊、不帶小標題。
 */
export function worldListBlocks(parts: SwitcherSection[], filter: WorldListFilter, worldHasSections: boolean): WorldListBlock[] {
    if (filter === 'all') {
        const flat = parts.flatMap(p => p.chars);
        const chars = [...flat.filter(c => c.castRole !== 'supporting'), ...flat.filter(c => c.castRole === 'supporting')];
        return chars.length ? [{ key: 'all', chars }] : [];
    }
    if (filter.startsWith('sec:')) {
        const part = parts.find(p => sectionValue(p) === filter);
        if (part) return [{ key: part.section?.id || 'rest', chars: part.chars }];
    }
    return parts.map(p => ({
        key: p.section?.id || 'rest',
        ...(worldHasSections ? { heading: { name: p.section?.name || '其他', count: p.chars.length } } : {}),
        chars: p.chars,
    }));
}
