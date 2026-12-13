import { describe, expect, it } from 'vitest';
import type { CharacterProfile } from '../../types';
import { retireStarterAffectionPatch } from '../../components/affinity/buildRun';

const meter = (id: string) => ({ id, title: id, prompt: 'x', color: '#fff' });

describe('舊的「好感度」預設條目退休', () => {
    const base = {
        id: 'c1', name: 'Julian', primaryPersonaKey: 'p1',
        affinities: [meter('cm_starter_aff_affection_c1'), meter('cm_starter_aff_possessive_c1'), meter('mine')],
        lines: { p2: { affinities: [meter('cm_starter_aff_affection_c1'), meter('other')] } },
    } as unknown as CharacterProfile;

    it('主線：只拿掉那一條，用戶自己的和佔有慾留著', () => {
        const p = retireStarterAffectionPatch(base, { charId: 'c1' })!;
        expect(p.affinities!.map(m => m.id)).toEqual(['cm_starter_aff_possessive_c1', 'mine']);
        expect(p.lines).toBeUndefined();
    });
    it('別條線：寫進 lines，主線不動', () => {
        const p = retireStarterAffectionPatch(base, { charId: 'c1', personaKey: 'p2' })!;
        expect(p.affinities).toBeUndefined();
        expect(p.lines!.p2.affinities!.map(m => m.id)).toEqual(['other']);
    });
    it('沒有那條：不用存', () => {
        expect(retireStarterAffectionPatch({ ...base, affinities: [meter('mine')] } as CharacterProfile, { charId: 'c1' })).toBeNull();
    });
});
