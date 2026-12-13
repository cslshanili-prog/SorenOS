import { beforeEach, describe, expect, it } from 'vitest';
import type { AffinityEvent, CharacterProfile } from '../../types';
import { DB } from '../db';
import { GENERAL_WEIGHTS, buildSnapshot, openHurts, replay, settleFact } from './engine';
import { affinityPromptLines, buildAffinityEvalSection, parseAffinityEval } from './prompt';
import { affinityForChar, setAffinityRegistry } from './registry';
import { applyAffinityBuild, importLegacyFeeling, landAffinity, noteAffinityNeglect, rebaseAffinityStart, repairAffinityHurt, undoAffinityEvent } from './store';
import { carriedHurtsFromFeeling, legacyEventsFromFeeling } from './legacyFeeling';
import { migrateLegacyFeeling } from '../../components/affinity/legacyFeelingRun';

const base = () => buildSnapshot({ stage: 3, difficulty: 'normal', weights: GENERAL_WEIGHTS, dims: { admire: 30, ease: 30, values: 20, understood: 20, trust: 30, care: 20 } });

let n = 0;
const mkChar = (patch: Partial<CharacterProfile> = {}): CharacterProfile => ({
    id: `aff3_c${++n}_${Date.now()}`, name: 'Julian', avatar: '', description: '', systemPrompt: '', memories: [], primaryPersonaKey: 'p1',
    ...patch,
} as unknown as CharacterProfile);

beforeEach(() => setAffinityRegistry([]));

describe('好感度第 3 批：傷', () => {
    it('負向 shift 記一筆傷；tiny／clear 不算；背叛是重大的', () => {
        const s = base();
        const small = settleFact(s, { at: 1, id: 'e1', fact: '遲到', tag: 'broken', dims: [{ key: 'trust', level: 'clear', dir: -1, amount: 5 }] });
        expect(small.hurt).toBeUndefined();
        expect(openHurts(small.after)).toEqual([]);
        expect(small.after.hurts).toBeUndefined();

        const r = settleFact(s, { at: 2, id: 'e2', fact: '把他的秘密說出去', tag: 'deceive', dims: [{ key: 'trust', level: 'shift', dir: -1, amount: 15 }, { key: 'ease', level: 'clear', dir: -1, amount: 4 }] });
        expect(r.hurt).toBe('mid');
        expect(openHurts(r.after)).toEqual([{ id: 'e2', at: 2, fact: '把他的秘密說出去', severity: 'mid', lost: 19 }]);

        const b = settleFact(s, { at: 3, id: 'e3', fact: '劈腿', tag: 'cheating', dims: [{ key: 'trust', level: 'shift', dir: -1, amount: 20 }] });
        expect(b.hurt).toBe('major');
    });

    it('補救：最多回補那筆扣掉的 70%，指回的那筆標修好；沒有傷的補救照一般算', () => {
        const hurtRes = settleFact(base(), { at: 1, id: 'h1', fact: '把秘密說出去', tag: 'deceive', dims: [{ key: 'trust', level: 'shift', dir: -1, amount: 10 }] });
        const after = hurtRes.after;
        const fix = settleFact(after, { at: 2, id: 'r1', fact: '道歉也去澄清', tag: 'repair', relates: 'h1', dims: [{ key: 'trust', level: 'shift', dir: 1, amount: 20 }, { key: 'care', level: 'clear', dir: 1, amount: 8 }] });
        expect(fix.repairs).toBe('h1');
        const sum = fix.applied.reduce((s, d) => s + d.amount, 0);
        expect(sum).toBe(7);
        const h = fix.after.hurts!.find(x => x.id === 'h1')!;
        expect(h.repairedAt).toBe(2);
        expect(h.recovered).toBe(7);
        expect(h.repairedBy).toBe('r1');
        expect(openHurts(fix.after)).toEqual([]);

        const plain = settleFact(base(), { at: 3, fact: '道歉也補救', tag: 'repair', dims: [{ key: 'trust', level: 'clear', dir: 1, amount: 6 }] });
        expect(plain.repairs).toBeUndefined();
        expect(plain.applied[0].amount).toBe(6);
    });

    it('重放：撤回那筆傷，傷就不在；撤回補救，傷又開著', () => {
        const ev = (e: Partial<AffinityEvent>): AffinityEvent => ({ recordId: 'r', kind: 'fact', scene: 'chat', ...e } as AffinityEvent);
        const events = [
            ev({ id: 'h1', at: 10, fact: '失約又說謊', tag: 'deceive', input: { dims: [{ key: 'trust', level: 'shift', dir: -1, amount: 12 }] } }),
            ev({ id: 'r1', at: 20, fact: '補救', tag: 'repair', relates: 'h1', input: { dims: [{ key: 'trust', level: 'shift', dir: 1, amount: 12 }] } }),
        ];
        const all = replay(base(), events);
        expect(all.events[0].hurt).toBe('mid');
        expect(all.events[1].repairs).toBe('h1');
        expect(openHurts(all.state)).toEqual([]);

        const noFix = replay(base(), [events[0], { ...events[1], deletedAt: 30 }]);
        expect(openHurts(noFix.state).map(h => h.id)).toEqual(['h1']);

        const noHurt = replay(base(), [{ ...events[0], deletedAt: 30 }, events[1]]);
        expect(noHurt.state.hurts).toBeUndefined();
        expect(noHurt.events[1].repairs).toBeUndefined();
    });

    it('評估段列出沒修好的事、教 repairs；解析讀得到；給角色看的那段多一句', () => {
        const s = settleFact(base(), { at: 1, id: 'A-9', fact: '把秘密說出去', tag: 'deceive', dims: [{ key: 'trust', level: 'shift', dir: -1, amount: 12 }] }).after;
        const section = buildAffinityEvalSection({ state: s, charName: 'Julian', otherName: '小星', recent: [] });
        expect(section).toContain('還沒修好的事');
        expect(section).toContain('A-9：把秘密說出去');
        expect(section).toContain('"repairs"');
        const clean = buildAffinityEvalSection({ state: base(), charName: 'Julian', otherName: '小星', recent: [] });
        expect(clean).not.toContain('還沒修好的事');
        expect(clean).not.toContain('"repairs"');

        const parsed = parseAffinityEval({ affinity: { events: [{ fact: '她去澄清了', tag: 'repair', repairs: 'A-9', dims: [{ key: 'trust', level: 'clear', dir: 1 }] }] } });
        expect(parsed!.events[0].repairs).toBe('A-9');
        const notRepair = parseAffinityEval({ affinity: { events: [{ fact: 'x', tag: 'praise', repairs: 'A-9', dims: [{ key: 'admire', level: 'tiny', dir: 1 }] }] } });
        expect(notRepair!.events[0].repairs).toBeUndefined();

        expect(affinityPromptLines(s, '小星').some(l => l.includes('還沒修好的事：把秘密說出去'))).toBe(true);
        expect(affinityPromptLines(base(), '小星').some(l => l.includes('還沒修好的事'))).toBe(false);
    });
});

describe('好感度第 3 批：傷的讀寫', () => {
    it('聊天裡的傷 → 模型寫 repairs 修好；紀錄頁按鈕修最近那筆；撤回補救傷又回來', async () => {
        const char = mkChar();
        await applyAffinityBuild(char, { stage: 3, dims: { admire: 30, ease: 30, values: 20, understood: 20, trust: 30, care: 20 } }, { how: 'estimate' });
        await landAffinity(char, { affinity: { events: [{ fact: '把秘密說出去', tag: 'deceive', dims: [{ key: 'trust', level: 'shift', dir: -1, amount: 12 }] }] } }, { scene: 'chat', messageIds: [1] });
        let rec = affinityForChar(char)!;
        const hurt = openHurts(rec.state)[0];
        expect(hurt.fact).toBe('把秘密說出去');

        await landAffinity(char, { affinity: { events: [{ fact: '她去澄清了', tag: 'repair', repairs: hurt.id, dims: [{ key: 'trust', level: 'shift', dir: 1, amount: 15 }] }] } }, { scene: 'chat', messageIds: [2] });
        rec = affinityForChar(char)!;
        expect(openHurts(rec.state)).toEqual([]);

        // 撤回那筆補救：傷回來，紀錄頁的按鈕修它
        const repairEv = (await DB.getAffinityEvents(rec.id)).find(e => e.repairs === hurt.id)!;
        await undoAffinityEvent(rec.id, repairEv.id);
        expect(openHurts(affinityForChar(char)!.state).map(h => h.id)).toEqual([hurt.id]);
        const fixed = await repairAffinityHurt(rec.id, { fact: '好好談過了' });
        expect(openHurts(fixed!.state)).toEqual([]);
        expect(await repairAffinityHurt(rec.id, { fact: '再一次' })).toBeNull();
    });

    it('重估、改起點：還沒修好的傷留著', async () => {
        const char = mkChar();
        await applyAffinityBuild(char, { stage: 3, dims: { trust: 30 } }, { how: 'estimate' });
        await landAffinity(char, { affinity: { events: [{ fact: '失約又說謊', tag: 'deceive', dims: [{ key: 'trust', level: 'shift', dir: -1, amount: 12 }] }] } }, { scene: 'chat' });
        const id = openHurts(affinityForChar(char)!.state)[0].id;
        const rebuilt = await applyAffinityBuild(char, { stage: 4, dims: { trust: 20 } }, { how: 'estimate' });
        expect(openHurts(rebuilt.state).map(h => h.id)).toEqual([id]);
        const rebased = await rebaseAffinityStart(char, { stage: 2, reason: '其實才剛認識' });
        expect(openHurts(rebased!.state).map(h => h.id)).toEqual([id]);
    });
});

describe('好感度第 3 批：羈絆的親近與信任搬過來', () => {
    const feelingOf = (hurts: any[]) => ({
        closeness: 60, trust: 40, tier: { closeness: 3, trust: 2 }, start: { closeness: 50, trust: 50, at: 1, how: 'estimate' as const },
        openHurts: hurts, updatedAt: 5,
    });
    const logOf = (bondId: string) => [
        { id: 'f1', bondId, at: 1000, what: '一起看了海', category: 'shared', cause: 'positive' as const, delta: { closeness: 3, trust: 0 }, before: { closeness: 50, trust: 50 }, source: 'eval' as const },
        { id: 'f2', bondId, at: 2000, what: '說好的事沒做到', category: 'broken', cause: 'careless' as const, delta: { closeness: -4, trust: -10 }, before: { closeness: 53, trust: 50 }, hurt: { id: 'f2', severity: 'mid' as const }, source: 'eval' as const },
        { id: 'f3', bondId, at: 3000, what: '撤回的', category: 'praise', cause: 'positive' as const, delta: { closeness: 1, trust: 0 }, before: { closeness: 49, trust: 40 }, source: 'manual' as const, deletedAt: 3500 },
    ];
    const hurt = { id: 'f2', at: 2000, what: '說好的事沒做到', severity: 'mid' as const, lost: { closeness: -4, trust: -10 }, recovered: { closeness: 1, trust: 2 } };

    it('轉成紀錄：不計分、留原文、時間、Δ；撤回的照標；傷的扣分＝兩項加起來減掉回補過的', () => {
        const evs = legacyEventsFromFeeling(logOf('c::p1'), 'aff:c::p1');
        expect(evs.map(e => e.id)).toEqual(['legacy_f1', 'legacy_f2', 'legacy_f3']);
        expect(evs.every(e => e.kind === 'state' && e.scene === 'summary' && !e.messageIds)).toBe(true);
        expect(evs[1]).toMatchObject({ fact: '說好的事沒做到', tag: 'broken', at: 2000, legacy: { category: 'broken', delta: { closeness: -4, trust: -10 }, hurt: true } });
        expect(evs[2].deletedAt).toBe(3500);
        expect(carriedHurtsFromFeeling(feelingOf([hurt]) as any)).toEqual([{ id: 'legacy_hurt_f2', at: 2000, fact: '說好的事沒做到', severity: 'mid', lost: 14, recovered: 3 }]);
        expect(carriedHurtsFromFeeling(feelingOf([{ ...hurt, repairedAt: 9 }]) as any)).toEqual([]);
    });

    it('還沒建檔：開一筆紀錄、傷先記著，建檔時放進起點；搬過不再搬', async () => {
        const char = mkChar();
        const bondId = `${char.id}::p1`;
        await DB.saveBond({ id: bondId, feeling: feelingOf([hurt]) } as any);
        await DB.saveBondFeelingEvents(logOf(bondId) as any);
        expect(await migrateLegacyFeeling()).toBeGreaterThanOrEqual(1);
        let rec = affinityForChar(char)!;
        expect(rec.legacyFeelingAt).toBeTruthy();
        expect(rec.carriedHurts?.map(h => h.id)).toEqual(['legacy_hurt_f2']);
        expect((await DB.getAffinityEvents(rec.id)).filter(e => e.legacy).length).toBe(3);
        expect(await importLegacyFeeling(bondId, feelingOf([hurt]) as any, logOf(bondId) as any)).toBeNull();

        rec = await applyAffinityBuild(char, { stage: 3, dims: { trust: 30 } }, { how: 'estimate' });
        expect(openHurts(rec.state).map(h => h.id)).toEqual(['legacy_hurt_f2']);
        expect(rec.carriedHurts).toBeUndefined();
        // 舊紀錄不動分數，可以修那筆傷（回補上限照搬過來的量）
        const fixed = await repairAffinityHurt(rec.id, { fact: '好好談過了' });
        expect(openHurts(fixed!.state)).toEqual([]);
        expect(fixed!.state!.dims.trust.value - rec.state!.dims.trust.value).toBeLessThanOrEqual(14 * 0.7 - 3 + 0.01);
    });

    it('已經建檔：傷放進起點、重放後還在；舊紀錄不改分數', async () => {
        const char = mkChar();
        const built = await applyAffinityBuild(char, { stage: 3, dims: { trust: 30 } }, { how: 'estimate' });
        const bondId = built.lineKey;
        const r = await importLegacyFeeling(bondId, feelingOf([hurt]) as any, logOf(bondId) as any);
        expect(openHurts(r!.state).map(h => h.id)).toEqual(['legacy_hurt_f2']);
        expect(r!.state!.actual).toBe(built.state!.actual);
        expect(r!.lastChange).toBeUndefined();
        expect(r!.recent ?? []).toEqual([]);
    });
});

describe('好感度第 3 批：冷落', () => {
    it('一週以上沒說話記一筆冷落（牽掛往下一點），一週內不重記', async () => {
        const char = mkChar();
        const rec = await applyAffinityBuild(char, { stage: 3, dims: { care: 30 } }, { how: 'estimate' });
        const now = Date.now() + 10 * 86_400_000;
        expect(await noteAffinityNeglect(rec.id, now - 3 * 86_400_000, now)).toBeNull();
        const r = await noteAffinityNeglect(rec.id, Date.now(), now);
        expect(r!.state!.dims.care.value).toBe(28);
        expect(openHurts(r!.state)).toEqual([]);
        expect(await noteAffinityNeglect(rec.id, Date.now(), now + 3 * 86_400_000)).toBeNull();
        expect(await noteAffinityNeglect(rec.id, Date.now(), now + 8 * 86_400_000)).not.toBeNull();
    });
});

describe('好感度第 3 批：提示詞', () => {
    it('羈絆的關係段不再帶親近與信任；好感段帶路線那句（羈絆開著、定了路線才有）', async () => {
        const { bondPromptBlock } = await import('../bond/prompt');
        const { blankBond } = await import('../bond/model');
        const bond = blankBond('c1::p1', 1);
        const withFeeling = { ...bond, feeling: { closeness: 60, trust: 35, tier: { closeness: 4, trust: 3 }, start: { closeness: 60, trust: 35, at: 1, how: 'manual' }, openHurts: [], updatedAt: 1 } } as any;
        expect(bondPromptBlock({ bond: withFeeling, selfName: 'Sully', otherName: 'Liora', entries: [], selfId: 'c1' })).toBe('');

        const lines = affinityPromptLines(base(), '小星', undefined, 'friendship');
        expect(lines.some(l => l.includes('這是友情'))).toBe(true);
        expect(affinityPromptLines(base(), '小星').some(l => l.includes('這是'))).toBe(false);
    });
});
