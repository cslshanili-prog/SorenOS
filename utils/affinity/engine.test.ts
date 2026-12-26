import { describe, expect, it } from 'vitest';
import type { AffinityEvent, AffinitySnapshot, AffinityWeights } from '../../types';
import {
    GENERAL_WEIGHTS, STAGE_CAPS, anomalyReason, applyEvent, applyManual, blankDims, buildSnapshot, farmPlan, levelAmount, replay,
    settleFact, stageCap, weightedValue, type StageCapTable,
} from './engine';
import { affinityPromptLines, buildAffinityEvalSection, parseAffinityEval, parseAffinityEstimate } from './prompt';

// 規劃書的 Julian 欄寫信任 15%，六格加起來只有 95；算例 17.7 用的是 20%，照算例
const JULIAN: AffinityWeights = { admire: 20, ease: 25, values: 10, understood: 20, trust: 20, care: 5 };
const SONG: AffinityWeights = { admire: 25, ease: 10, values: 20, understood: 15, trust: 25, care: 5 };

/** 規劃書案例 A 那一刻（通用權重）：情感牽掛尚無依據 */
const caseA = (difficulty: AffinitySnapshot['difficulty'] = 'hell', weights = GENERAL_WEIGHTS): AffinitySnapshot => {
    const s = buildSnapshot({ stage: 2, difficulty, weights, dims: { admire: 26, ease: 24, values: 20, understood: 14, trust: 8.5, care: null } });
    return { ...s, actual: 16.8 };
};

/**
 * 規劃書的案例 B、C、E 用的是另一組階段上限（① 25/20/17/15、② 35/25/22/20、③ 地獄難 25），
 * 跟 4.2 那張表對不上；這裡照案例的數字驗公式本身，正式的表另外驗。
 */
const CASE_CAPS: StageCapTable = STAGE_CAPS.map((row, i) => (
    i === 1 ? { easy: 25, normal: 20, hard: 17, hell: 15 }
        : i === 2 ? { easy: 35, normal: 25, hard: 22, hell: 20 }
            : i === 3 ? { ...row, hell: 25 } : row
));

describe('六維加權值（規劃書 5.1／案例 A）', () => {
    it('通用權重 16.8，未判定當 0', () => {
        expect(caseA().weighted).toBeCloseTo(16.8, 6);
    });
    it('專屬權重：宋時聿 17.125；Julian 17.7', () => {
        expect(caseA('hell', SONG).weighted).toBeCloseTo(17.125, 6);
        expect(caseA('hell', JULIAN).weighted).toBeCloseTo(17.7, 6);
    });
    it('只改四項獨立指標，六維加權值不動', () => {
        const s = caseA();
        const t = { ...s, indicators: { attraction: 0 } };
        expect(weightedValue(t.dims, t.weights)).toBeCloseTo(16.8, 6);
    });
});

describe('案例 B：同一件事，四種難度', () => {
    const input = {
        at: 1000, tag: 'boundary' as const,
        dims: [
            { key: 'understood' as const, level: 'shift' as const, dir: 1 as const, amount: 20 },
            { key: 'trust' as const, level: 'clear' as const, dir: 1 as const, amount: 5 },
        ],
    };
    it('照案例的上限：20.8／19.8／18.3／17.6', () => {
        const got = (['easy', 'normal', 'hard', 'hell'] as const).map(d => settleFact(caseA(d), input, [], { stageCaps: CASE_CAPS }).after.actual);
        expect(got).toEqual([20.8, 19.8, 18.3, 17.6]);
        const r = settleFact(caseA('hell'), input, [], { stageCaps: CASE_CAPS });
        expect(r.after.weighted).toBeCloseTo(20.8, 6);
        expect(r.limitedBy).toBe('step');
        expect(r.after.dims.understood.value).toBe(34);
        expect(r.after.dims.trust.value).toBe(13.5);
    });
    it('照 4.2 的正式表：地獄難②上限 15，舊分 16.8 已經超過 → 不加（暫停正向成長）', () => {
        const r = settleFact(caseA('hell'), input);
        expect(r.after.actual).toBe(16.8);
        expect(r.change).toBe(0);
        expect(r.limitedBy).toBe('room');
        expect(settleFact(caseA('hard'), input).after.actual).toBe(18.3);
    });
    it('下一輪六維沒變：差額 0，不會用加權值減實際好感再領一次', () => {
        const r1 = settleFact(caseA('hell'), input, [], { stageCaps: CASE_CAPS });
        const r2 = settleFact(r1.after, { at: 2000, dims: [] }, [], { stageCaps: CASE_CAPS });
        expect(r2.after.actual).toBe(17.6);
        expect(r2.change).toBe(0);
    });
});

describe('案例 C：接近門檻、換場與重複結算（地獄難）', () => {
    const start = (): AffinitySnapshot => ({ ...caseA('hell'), actual: 19.8 });
    it('剩 0.2 → 20.0；升③不補分；之後相處自在 +3 → 20.6', () => {
        const cfg = { stageCaps: CASE_CAPS };
        const r1 = settleFact(start(), { at: 1, dims: [{ key: 'understood', level: 'shift', dir: 1, amount: 20 }, { key: 'trust', level: 'clear', dir: 1, amount: 5 }] }, [], cfg);
        expect(r1.after.actual).toBe(20);
        expect(r1.limitedBy).toBe('room');
        const r2 = settleFact(r1.after, { at: 2, dims: [], stageUp: { to: 3, fact: '幾天後兩人再度見面' } }, [], cfg);
        expect(r2.after.stage).toBe(3);
        expect(r2.after.actual).toBe(20);
        const r3 = settleFact(r2.after, { at: 3, dims: [{ key: 'ease', level: 'tiny', dir: 1, amount: 3 }] }, [], cfg);
        expect(r3.change).toBe(0.6);
        expect(r3.after.actual).toBe(20.6);
    });
    it('升階一次最多一階、沒有事實不升', () => {
        const r = settleFact(start(), { at: 1, dims: [], stageUp: { to: 6, fact: '她守住了秘密' } });
        expect(r.after.stage).toBe(3);
        expect(settleFact(start(), { at: 1, dims: [], stageUp: { to: 3, fact: ' ' } }).after.stage).toBe(2);
    });
});

describe('案例 D：信任受損，牽掛仍在', () => {
    it('80.8 → 72.8，四檔都一樣', () => {
        for (const difficulty of ['easy', 'normal', 'hard', 'hell'] as const) {
            const s = buildSnapshot({ stage: 7, difficulty, weights: GENERAL_WEIGHTS, dims: { admire: 80, ease: 84, values: 74, understood: 78, trust: 90, care: 72 }, fixedActual: 80.8 });
            expect(s.weighted).toBeCloseTo(80.8, 6);
            const r = settleFact(s, { at: 1, tag: 'betrayal', dims: [{ key: 'trust', level: 'major', dir: -1, amount: 40 }] });
            expect(r.after.actual).toBe(72.8);
            expect(r.change).toBe(-8);
            expect(r.after.dims.care.value).toBe(72);
        }
    });
    it('扣分每件事最多 10', () => {
        const s = buildSnapshot({ stage: 7, difficulty: 'normal', weights: GENERAL_WEIGHTS, dims: { admire: 80, ease: 84, values: 74, understood: 78, trust: 90, care: 72 }, fixedActual: 80.8 });
        const r = settleFact(s, { at: 1, dims: [{ key: 'trust', level: 'major', dir: -1, amount: 40 }, { key: 'ease', level: 'major', dir: -1, amount: 40 }] });
        expect(r.change).toBe(-10);
        expect(r.limitedBy).toBe('negCap');
    });
});

describe('案例 E：開局異常值', () => {
    const dims = { admire: 94.4, ease: 94.4, values: 94.4, understood: 94.4, trust: 94.4, care: 94.4 };
    it('觸發依據檢查', () => {
        expect(anomalyReason({ stage: 1, dims }, false)).toBeTruthy();
        expect(anomalyReason({ stage: 1, dims: { admire: 5, ease: 3 } }, false)).toBeNull();
        expect(anomalyReason({ stage: 4, dims: { admire: 5 } }, false)).toBeTruthy();
        expect(anomalyReason({ stage: 4, dims: { admire: 50 } }, true)).toBeNull();
    });
    it('錯誤數值直接進來，①仍受 25／20／15／10 限制（正式表）', () => {
        const got = (['easy', 'normal', 'hard', 'hell'] as const).map(d => buildSnapshot({ stage: 1, difficulty: d, weights: GENERAL_WEIGHTS, dims }).actual);
        expect(got).toEqual([25, 20, 15, 10]);
        expect((['easy', 'normal', 'hard', 'hell'] as const).map(d => buildSnapshot({ stage: 1, difficulty: d, weights: GENERAL_WEIGHTS, dims }, { stageCaps: CASE_CAPS }).actual)).toEqual([25, 20, 17, 15]);
    });
    it('94.4 只出現在吸引力：六維完全不受影響', () => {
        const s = buildSnapshot({ stage: 1, difficulty: 'hell', weights: GENERAL_WEIGHTS, dims: {}, indicators: { attraction: 94.4 } });
        expect(s.weighted).toBe(0);
        expect(s.actual).toBe(0);
        expect(s.indicators.attraction).toBe(94.4);
    });
});

describe('驗收：升階、換難度、重設權重都不加不扣', () => {
    it('applyManual 保留實際好感、重算基準', () => {
        const s = caseA('normal');
        const a = applyManual(s, { difficulty: 'hell' });
        expect(a.actual).toBe(16.8);
        const b = applyManual(s, { weights: JULIAN });
        expect(b.actual).toBe(16.8);
        expect(b.weighted).toBeCloseTo(17.7, 6);
        // 加總不是 100 的權重不收
        expect(applyManual(s, { weights: { ...JULIAN, trust: 15 } }).weights).toEqual(GENERAL_WEIGHTS);
        // 換權重後下一輪沒變：差額 0
        expect(settleFact(b, { at: 1, dims: [] }).change).toBe(0);
        const c = applyManual(s, { stage: 5, dims: { care: 10 } });
        expect(c.actual).toBe(16.8);
        expect(c.stage).toBe(5);
        expect(c.dims.care).toEqual({ value: 10, judged: true });
    });
    it('手動調低階段：好感超過新上限的那截拿掉，記在那筆的 change；撤回（重放不帶它）就回來（2026-12-26）', () => {
        const all80 = { admire: 80, ease: 80, values: 80, understood: 80, trust: 80, care: 80 };
        const s = buildSnapshot({ stage: 5, difficulty: 'hell', weights: GENERAL_WEIGHTS, dims: all80 });
        expect(s.actual).toBe(50); // 看法 80，被⑤ 地獄難的上限 50 擋住
        const down = applyManual(s, { stage: 4 });
        expect(down.stage).toBe(4);
        expect(down.actual).toBe(35);
        expect(down.weighted).toBe(80);
        const ev: AffinityEvent = { id: 'm1', recordId: 'r', at: 10, kind: 'manual', scene: 'manual', set: { stage: 4, reason: '覺得估高了' } };
        const landed = applyEvent(s, ev, []);
        expect(landed.change).toBe(-15);
        expect(landed.stageTo).toBe(4);
        expect(landed.after!.actual).toBe(35);
        // 再調回⑤：不補分
        expect(applyManual(down, { stage: 5 }).actual).toBe(35);
        // 撤回那筆＝重放時它標了 deletedAt
        expect(replay(s, [{ ...ev, deletedAt: 20 }]).state.actual).toBe(50);
        expect(replay(s, [ev]).state.actual).toBe(35);
        // 沒超過新上限：不動
        const low = { ...s, actual: 20 };
        expect(applyManual(low, { stage: 4 }).actual).toBe(20);
        // 換成更難的難度照規劃書不扣，高過新上限先留著
        const normal5 = buildSnapshot({ stage: 5, difficulty: 'normal', weights: GENERAL_WEIGHTS, dims: all80 });
        expect(normal5.actual).toBe(60);
        expect(applyManual(normal5, { difficulty: 'hell' }).actual).toBe(60);
        // 改六維、換權重：不動
        expect(applyManual(s, { dims: { care: 0 } }).actual).toBe(50);
    });
    it('多年好友第一次線下見面：保留既有交情，不自動進戀愛', () => {
        const s = buildSnapshot({ stage: 7, difficulty: 'normal', weights: GENERAL_WEIGHTS, dims: { admire: 70, ease: 80, values: 60, understood: 75, trust: 80, care: 70 }, indicators: { romance: 0 } });
        expect(s.actual).toBeGreaterThan(70);
        expect(affinityPromptLines(s, '小星').join('\n')).toContain('不想把這段關係定義成戀愛');
    });
});

describe('等級 → 幅度', () => {
    it('夾進那一檔；沒寫取中間；正的 major 當 shift 最高', () => {
        expect(levelAmount('tiny', 1, 9)).toBe(3);
        expect(levelAmount('clear', 1)).toBe(6);
        expect(levelAmount('shift', -1, 2)).toBe(9);
        expect(levelAmount('major', 1, 35)).toBe(20);
        expect(levelAmount('major', -1)).toBe(30.5);
    });
});

describe('防刷', () => {
    const ev = (at: number, tag: string, amount: number): AffinityEvent => ({
        id: `e${at}`, recordId: 'r', at, kind: 'fact', scene: 'chat', tag,
        applied: [{ key: 'understood', level: 'clear', dir: 1, amount }],
    });
    it('同一類好事一天內第 2 次 ×0.5、第 3 次 ×0.2、之後 0', () => {
        expect(farmPlan('supported', 10, []).factor).toBe(1);
        expect(farmPlan('supported', 10, [ev(1, 'supported', 6)]).factor).toBe(0.5);
        expect(farmPlan('supported', 10, [ev(1, 'supported', 6), ev(2, 'supported', 3)]).factor).toBe(0.2);
        expect(farmPlan('supported', 10, [ev(1, 'supported', 6), ev(2, 'supported', 3), ev(3, 'supported', 1)]).factor).toBe(0);
        // 隔天就重新算
        expect(farmPlan('supported', 2 * 86_400_000, [ev(1, 'supported', 6)]).factor).toBe(1);
    });
    it('禮物、讚美、討好一天合計最多 +3', () => {
        const s = caseA('easy');
        const r1 = settleFact(s, { at: 10, tag: 'gift', dims: [{ key: 'admire', level: 'clear', dir: 1, amount: 6 }] });
        expect(r1.applied[0].amount).toBe(3);
        const r2 = settleFact(r1.after, { at: 20, tag: 'praise', dims: [{ key: 'admire', level: 'clear', dir: 1 }] }, [{ ...ev(10, 'gift', 3), applied: r1.applied }]);
        expect(r2.applied).toEqual([]);
    });
    it('道歉沒有行動：第 1 次最多 +2、第 2 次 0、第 3 次信任 −2', () => {
        const s = caseA('easy');
        const a1 = settleFact(s, { at: 10, tag: 'apology', dims: [{ key: 'understood', level: 'clear', dir: 1 }] });
        expect(a1.applied[0].amount).toBe(2);
        const prior1 = [{ ...ev(10, 'apology', 2) }];
        const a2 = settleFact(a1.after, { at: 20, tag: 'apology', dims: [{ key: 'understood', level: 'clear', dir: 1 }] }, prior1);
        expect(a2.applied).toEqual([]);
        const a3 = settleFact(a2.after, { at: 30, tag: 'apology', dims: [{ key: 'understood', level: 'clear', dir: 1 }] }, [...prior1, { ...ev(20, 'apology', 0), applied: [] }]);
        expect(a3.applied).toEqual([{ key: 'trust', level: 'tiny', dir: -1, amount: 2, why: '一再道歉卻沒有行動' }]);
        expect(a3.change).toBeLessThan(0);
    });
});

describe('重放：重新生成或回溯只保留被採用的結果', () => {
    it('撤回的那筆不算，後面的照新起點重算', () => {
        const start = caseA('normal');
        const mk = (id: string, at: number, amount: number, deletedAt?: number): AffinityEvent => ({
            id, recordId: 'r', at, kind: 'fact', scene: 'chat', tag: id,
            input: { dims: [{ key: 'ease', level: 'clear', dir: 1, amount }] }, ...(deletedAt ? { deletedAt } : {}),
        });
        const all = replay(start, [mk('a', 1, 5), mk('b', 2, 5)]);
        expect(all.state.actual).toBe(18.8);
        const undone = replay(start, [mk('a', 1, 5, 99), mk('b', 2, 5)]);
        expect(undone.state.actual).toBe(17.8);
        expect(undone.events.find(e => e.id === 'b')!.before!.actual).toBe(16.8);
    });
    it('state 事件只改指標和分寸，不動分數', () => {
        const start = caseA('normal');
        const r = replay(start, [{ id: 's', recordId: 'r', at: 1, kind: 'state', scene: 'chat', indicators: { romance: 12 }, conduct: '願意再單獨約她' }]);
        expect(r.state.actual).toBe(16.8);
        expect(r.state.indicators.romance).toBe(12);
        expect(r.state.conduct).toBe('願意再單獨約她');
    });
});

describe('提示詞', () => {
    it('給角色看的那段沒有任何數字', () => {
        const s = { ...caseA('hell'), conduct: '願意再單獨約她，暫時不願對外定義兩人的關係', indicators: { romance: 12, attraction: 94 } };
        const text = affinityPromptLines(s, '小星', '她替同事解圍時的分寸讓他留下印象').join('\n');
        expect(text).toContain('首次相處');
        expect(text).toContain('還沒有把私事');
        expect(text).not.toMatch(/\d/);
    });
    it('評估段帶階段、最近的事，不帶分數', () => {
        const text = buildAffinityEvalSection({ state: caseA('hell'), charName: 'Julian', otherName: '小星', recent: [{ id: 'A-003', fact: '她替他擋下公開追問' }] });
        expect(text).toContain('A-003：她替他擋下公開追問');
        expect(text).toContain('③再度往來');
        expect(text).not.toContain('16.8');
    });
    it('解析：不合法的 dims 丟掉，沒有事實的事件丟掉，sameAs 留著', () => {
        const p = parseAffinityEval({
            affinity: {
                events: [
                    { fact: '她守住了秘密', tag: 'reliable', dims: [{ key: 'trust', level: 'clear', dir: 1, amount: 6 }, { key: 'love', level: 'clear', dir: 1 }] },
                    { fact: '', dims: [{ key: 'ease', level: 'tiny', dir: 1 }] },
                    { fact: '又提起那件事', sameAs: 'A-003', dims: [] },
                ],
                indicators: { attraction: 120, romance: 'x' },
                conduct: '願意再見面',
            },
        })!;
        expect(p.events).toHaveLength(2);
        expect(p.events[0].dims).toEqual([{ key: 'trust', level: 'clear', dir: 1, amount: 6 }]);
        expect(p.events[1].sameAs).toBe('A-003');
        expect(p.indicators).toEqual({ attraction: 100 });
        expect(p.conduct).toBe('願意再見面');
        expect(parseAffinityEval({ buffs: [] })).toBeNull();
    });
    it('建檔解析：沒依據的寫 null＝未判定', () => {
        const p = parseAffinityEstimate({ stage: 2, stageFact: '一起吃過飯', dims: { admire: 10, trust: null }, conduct: '願意再聊' })!;
        expect(p.dims.admire).toBe(10);
        expect(p.dims.trust).toBeNull();
        expect(p.dims.care).toBeNull();
        expect(parseAffinityEstimate({ stage: 9 })).toBeNull();
        const s = buildSnapshot({ stage: p.stage, difficulty: 'normal', weights: GENERAL_WEIGHTS, dims: p.dims });
        expect(s.dims.trust.judged).toBe(false);
        expect(blankDims().admire.judged).toBe(false);
        expect(stageCap(2, 'normal')).toBe(25);
    });
});
