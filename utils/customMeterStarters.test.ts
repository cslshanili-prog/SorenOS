import { describe, expect, it } from 'vitest';
import type { CharacterCustomMeter, CharacterProfile } from '../types';
import { METER_STARTERS_VERSION, meterStarterPatch, STARTER_AFFINITIES, STARTER_INNER_VOICES, withMeterStarters } from './customMeterStarters';

const char = (extra: Partial<CharacterProfile> = {}) => ({ id: 'c1', name: '沈硯', ...extra } as CharacterProfile);
const mine: CharacterCustomMeter = { id: 'mine', title: '我自己的', prompt: 'x', color: '#fff' };

describe('meterStarterPatch', () => {
    it('沒放過：四條心聲、三條（好感度那條交給好感度系統），每 10 輪、帶進聊天、單向', () => {
        const p = meterStarterPatch(char())!;
        expect(p.innerVoices!.map(e => e.title)).toEqual(['核心心聲', '陰暗面', '撤回的心聲', '待辦行動']);
        expect(p.affinities!.map(e => e.title)).toEqual(['佔有慾', '焦慮值', '醋意值']);
        for (const e of [...p.innerVoices!, ...p.affinities!]) {
            expect(e.autoUpdate).toEqual({ mode: 'turns', interval: 10 });
            expect(e.shareWithChar).toBe(true);
            expect(e.range).toBeUndefined();
            expect(e.prompt.length).toBeGreaterThan(5);
        }
        expect(p.meterStartersVersion).toBe(METER_STARTERS_VERSION);
        expect(STARTER_INNER_VOICES).toHaveLength(4);
        expect(STARTER_AFFINITIES).toHaveLength(3);
    });
    it('原本有的留著，模板接在後面', () => {
        const p = meterStarterPatch(char({ innerVoices: [mine], affinities: [mine] }))!;
        expect(p.innerVoices![0]).toBe(mine);
        expect(p.innerVoices).toHaveLength(5);
        expect(p.affinities![0]).toBe(mine);
        expect(p.affinities).toHaveLength(4);
    });
    it('放過了就不再放（刪掉的不會長回來）', () => {
        const once = withMeterStarters(char());
        const deleted = { ...once, innerVoices: [], affinities: once.affinities!.slice(0, 1) };
        expect(meterStarterPatch(deleted)).toBeNull();
        expect(withMeterStarters(deleted)).toBe(deleted);
    });
    it('沒有版本號但已經有同一批（從舊備份還原）：不重複', () => {
        const once = withMeterStarters(char());
        const { meterStartersVersion: _v, ...noVersion } = once;
        const p = meterStarterPatch(noVersion as CharacterProfile)!;
        expect(p.innerVoices).toHaveLength(4);
        expect(p.affinities).toHaveLength(3);
    });
    it('不同角色的 id 不撞', () => {
        const a = meterStarterPatch(char({ id: 'a' }))!;
        const b = meterStarterPatch(char({ id: 'b' }))!;
        expect(a.innerVoices![0].id).not.toBe(b.innerVoices![0].id);
    });
});
