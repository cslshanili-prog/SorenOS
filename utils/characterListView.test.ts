import { beforeEach, describe, expect, it } from 'vitest';
import type { CharacterGroup, CharacterProfile } from '../types';
import { groupForSwitcher } from './worldSections';
import {
    TILE_LAYOUT_KEY, WORLD_FILTER_KEY,
    loadTileLayout, loadWorldFilters, resolveWorldFilter, saveTileLayout, saveWorldFilters,
    tilePageSize, withWorldFilter, worldFilterChips, worldFilterSlot, worldHasFilter, worldListBlocks,
} from './characterListView';

const char = (id: string, extra: Partial<CharacterProfile> = {}) => ({ id, name: id, groupId: 'w1', ...extra }) as CharacterProfile;
const world: CharacterGroup = {
    id: 'w1', name: '第一世界', createdAt: 0,
    sections: [{ id: 'sa', name: '甲組' }, { id: 'sb', name: '乙組' }],
} as CharacterGroup;

const partsOf = (chars: CharacterProfile[]) => groupForSwitcher(chars, [world])[0].sections;

describe('卡的大小', () => {
    beforeEach(() => localStorage.clear());

    it('沒存過是大卡；存了小卡讀得回來，換回大卡就不留', () => {
        expect(loadTileLayout()).toBe('large');
        saveTileLayout('small');
        expect(loadTileLayout()).toBe('small');
        saveTileLayout('large');
        expect(localStorage.getItem(TILE_LAYOUT_KEY)).toBeNull();
        expect(loadTileLayout()).toBe('large');
    });

    it('看不懂的值當大卡', () => {
        localStorage.setItem(TILE_LAYOUT_KEY, 'huge');
        expect(loadTileLayout()).toBe('large');
    });

    it('沒建世界時的分頁：大卡 6、小卡 12', () => {
        expect(tilePageSize('large')).toBe(6);
        expect(tilePageSize('small')).toBe(12);
    });
});

describe('世界裡的篩選', () => {
    beforeEach(() => localStorage.clear());

    const a = char('A', { worldSectionId: 'sa' });
    const b = char('B', { worldSectionId: 'sb' });
    const c = char('C');
    const s = char('S', { worldSectionId: 'sa', castRole: 'supporting' });

    it('照分頁 × 世界各記各的，照分組是預設、存回去就拿掉', () => {
        let all = withWorldFilter({}, worldFilterSlot('characters', 'w1'), 'all');
        all = withWorldFilter(all, worldFilterSlot('supporting', 'w1'), 'sec:sa');
        saveWorldFilters(all);
        expect(loadWorldFilters()).toEqual({ 'characters:w1': 'all', 'supporting:w1': 'sec:sa' });
        all = withWorldFilter(all, 'characters:w1', 'grouped');
        all = withWorldFilter(all, 'supporting:w1', 'grouped');
        saveWorldFilters(all);
        expect(localStorage.getItem(WORLD_FILTER_KEY)).toBeNull();
    });

    it('存壞的資料當沒存', () => {
        localStorage.setItem(WORLD_FILTER_KEY, '[1,2]');
        expect(loadWorldFilters()).toEqual({});
        localStorage.setItem(WORLD_FILTER_KEY, '{"x":1,"y":"all"}');
        expect(loadWorldFilters()).toEqual({ y: 'all' });
    });

    it('分在兩塊以上才給篩選；世界沒建分組就不給', () => {
        expect(worldHasFilter(true, partsOf([a, b]))).toBe(true);
        expect(worldHasFilter(true, partsOf([a, c]))).toBe(true);
        expect(worldHasFilter(true, partsOf([a]))).toBe(false);
        expect(worldHasFilter(false, partsOf([a, b]))).toBe(false);
    });

    it('篩選那排：依分組、全部（總數）、每一組，沒分組的叫其他放最後', () => {
        expect(worldFilterChips(partsOf([c, b, a, s]))).toEqual([
            { value: 'grouped', label: '依分組' },
            { value: 'all', label: '全部', count: 4 },
            { value: 'sec:sa', label: '甲組', count: 2 },
            { value: 'sec:sb', label: '乙組', count: 1 },
            { value: 'sec:', label: '其他', count: 1 },
        ]);
    });

    it('存的那組刪了或這頁沒人，回到照分組', () => {
        const parts = partsOf([a, b]);
        expect(resolveWorldFilter(undefined, parts)).toBe('grouped');
        expect(resolveWorldFilter('all', parts)).toBe('all');
        expect(resolveWorldFilter('sec:sb', parts)).toBe('sec:sb');
        expect(resolveWorldFilter('sec:gone', parts)).toBe('grouped');
        expect(resolveWorldFilter('sec:', parts)).toBe('grouped');
        expect(resolveWorldFilter('nonsense', parts)).toBe('grouped');
    });

    it('照分組：每組一塊帶小標題；世界沒分組就不帶', () => {
        const blocks = worldListBlocks(partsOf([a, b, c]), 'grouped', true);
        expect(blocks.map(x => [x.key, x.heading?.name, x.chars.map(ch => ch.id)])).toEqual([
            ['sa', '甲組', ['A']], ['sb', '乙組', ['B']], ['rest', '其他', ['C']],
        ]);
        expect(worldListBlocks(partsOf([a, b]), 'grouped', false).every(x => !x.heading)).toBe(true);
    });

    it('全部：一塊、沒有小標題，照分組順序攤平、主角在前配角在後', () => {
        const blocks = worldListBlocks(partsOf([c, s, b, a]), 'all', true);
        expect(blocks).toHaveLength(1);
        expect(blocks[0].heading).toBeUndefined();
        expect(blocks[0].chars.map(ch => ch.id)).toEqual(['A', 'B', 'C', 'S']);
    });

    it('只看一組：那一塊、沒有小標題；找不到那組照分組', () => {
        const parts = partsOf([a, b, c, s]);
        const one = worldListBlocks(parts, 'sec:sa', true);
        expect(one).toEqual([{ key: 'sa', chars: [a, s] }]);
        expect(worldListBlocks(parts, 'sec:', true)).toEqual([{ key: 'rest', chars: [c] }]);
        expect(worldListBlocks(parts, 'sec:gone', true)).toHaveLength(3);
    });
});
