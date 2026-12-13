import { beforeEach, describe, expect, it } from 'vitest';
import type { CharacterProfile } from '../../types';
import { DB } from '../db';
import { affinityForChar, setAffinityRegistry } from './registry';
import {
    adjustAffinity, applyAffinityBuild, applyWeightsToRecords, landAffinity, refreshAffinityRegistry, rollbackAffinityForMessages,
    undoAffinityEvent,
} from './store';

let n = 0;
const mkChar = (patch: Partial<CharacterProfile> = {}): CharacterProfile => ({
    id: `aff_c${++n}_${Date.now()}`, name: 'Julian', avatar: '', description: '', systemPrompt: '', memories: [], primaryPersonaKey: 'p1',
    ...patch,
} as unknown as CharacterProfile);

const caseADims = { admire: 26, ease: 24, values: 20, understood: 14, trust: 8.5, care: null };

beforeEach(() => setAffinityRegistry([]));

describe('好感度的讀寫', () => {
    it('還沒建檔：不結算（等建檔讀到這一輪）', async () => {
        const char = mkChar();
        expect(await landAffinity(char, { affinity: { events: [{ fact: 'x', dims: [{ key: 'ease', level: 'tiny', dir: 1 }] }] } }, { scene: 'chat' })).toBe(false);
        expect(affinityForChar(char)).toBeUndefined();
    });

    it('建檔 → 結算 → 同一件事 sameAs 不再算 → 指標 → 撤回重放', async () => {
        const char = mkChar({ affinity: { difficulty: 'hard' } });
        const built = await applyAffinityBuild(char, { stage: 2, dims: caseADims }, { how: 'estimate', stageFact: '她替同事解圍時的分寸讓他留下印象' });
        expect(built.state!.weighted).toBeCloseTo(16.8, 6);
        expect(built.state!.actual).toBe(16.8);
        expect(built.state!.difficulty).toBe('hard');
        expect(built.stageLog[0].fact).toContain('解圍');

        const raw = JSON.stringify({ buffs: [], affinity: {
            events: [{ fact: '她替他擋下公開追問，也守住受託的私事', known: '他親自確認', tag: 'boundary', dims: [
                { key: 'understood', level: 'shift', dir: 1, amount: 20 }, { key: 'trust', level: 'clear', dir: 1, amount: 5 },
            ] }],
            indicators: { attraction: 94.4, romance: 12 },
            conduct: '願意再單獨約她，暫時不願對外定義兩人的關係。',
        } });
        expect(await landAffinity(char, raw, { scene: 'date', messageIds: [101] })).toBe(true);
        let rec = affinityForChar(char)!;
        expect(rec.state!.actual).toBe(18.3);
        expect(rec.state!.indicators.romance).toBe(12);
        expect(rec.state!.conduct).toContain('願意再單獨約她');
        const evId = rec.recent![0].id;
        expect(rec.recent![0].fact).toContain('他親自確認');

        // 電話裡又提起同一件事：沿用，不再算
        expect(await landAffinity(char, { affinity: { events: [{ fact: '又提起那件事', sameAs: evId, dims: [] }] } }, { scene: 'call', messageIds: [102] })).toBe(false);
        expect(affinityForChar(char)!.state!.actual).toBe(18.3);

        // 指標一樣、分寸一樣：不多寫一筆
        expect(await landAffinity(char, { affinity: { events: [], indicators: { attraction: 94.4 } } }, { scene: 'chat' })).toBe(false);

        // 撤回那筆：回到 16.8，指標也回去
        rec = (await undoAffinityEvent(rec.id, evId))!;
        expect(rec.state!.actual).toBe(16.8);
        expect(rec.state!.indicators.romance).toBeUndefined();
        expect(rec.recent).toEqual([]);
    });

    it('重新生成：那則訊息結算的事件撤回、後面的照新起點重算', async () => {
        const char = mkChar();
        await applyAffinityBuild(char, { stage: 3, dims: caseADims }, { how: 'manual' });
        await landAffinity(char, { affinity: { events: [{ fact: '一起把展看完', tag: 'shared', dims: [{ key: 'ease', level: 'clear', dir: 1, amount: 5 }] }] } }, { scene: 'chat', messageIds: [7] });
        await landAffinity(char, { affinity: { events: [{ fact: '她記得他討厭臨時邀約', tag: 'understood', dims: [{ key: 'understood', level: 'clear', dir: 1, amount: 5 }] }] } }, { scene: 'chat', messageIds: [9] });
        expect(affinityForChar(char)!.state!.actual).toBe(18.6); // 16.8 + 自在 5×20% + 被理解 5×15%
        await rollbackAffinityForMessages(char.id, [7], 'regenerate');
        const rec = affinityForChar(char)!;
        expect(rec.state!.actual).toBe(17.6);
        const events = await DB.getAffinityEvents(rec.id);
        expect(events.find(e => e.messageIds?.includes(7))!.deletedWhy).toBe('regenerate');
    });

    it('換權重、手動改階段：實際好感不動；登記表重讀一致', async () => {
        const char = mkChar();
        const built = await applyAffinityBuild(char, { stage: 2, dims: caseADims }, { how: 'estimate' });
        await applyWeightsToRecords(char.id, { admire: 20, ease: 25, values: 10, understood: 20, trust: 20, care: 5 });
        let rec = affinityForChar(char)!;
        expect(rec.state!.actual).toBe(16.8);
        expect(rec.state!.weighted).toBeCloseTo(17.7, 6);
        rec = (await adjustAffinity(built.id, { stage: 4, reason: '補登：大學室友四年' }))!;
        expect(rec.state!.stage).toBe(4);
        expect(rec.state!.actual).toBe(16.8);
        expect(rec.stageLog.at(-1)!.fact).toBe('補登：大學室友四年');
        setAffinityRegistry([]);
        await refreshAffinityRegistry();
        expect(affinityForChar(char)!.state!.stage).toBe(4);
    });

    it('角色把系統關掉：不結算', async () => {
        const char = mkChar();
        await applyAffinityBuild(char, { stage: 2, dims: caseADims }, { how: 'estimate' });
        const off = { ...char, affinity: { enabled: false } } as CharacterProfile;
        expect(await landAffinity(off, { affinity: { events: [{ fact: 'x', dims: [{ key: 'ease', level: 'tiny', dir: 1 }] }] } }, { scene: 'chat' })).toBe(false);
    });
});
