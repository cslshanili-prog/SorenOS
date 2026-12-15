import { describe, expect, it } from 'vitest';
import type { AffinityEvent, AffinitySnapshot } from '../../types';
import { GENERAL_WEIGHTS, RETREAT_COOLDOWN, buildSnapshot, replay, sanitizeConduct, settleFact } from './engine';
import {
    detectRetreat, resolveAttachment, retreatEndEvent, retreatOverdue, retreatStartEvent, rulesFor, type ResolvedRetreat,
} from './attachment';

const DAY = 86_400_000;
const T0 = 1_000_000;

const base = (difficulty: AffinitySnapshot['difficulty'] = 'hell', stage = 2): AffinitySnapshot =>
    buildSnapshot({ stage, difficulty, weights: GENERAL_WEIGHTS, dims: { admire: 10, ease: 10, values: 10, understood: 10, trust: 10, care: 10 } });

type Dim = NonNullable<AffinityEvent['input']>['dims'][number];
const UNDERSTOOD: Dim = { key: 'understood', level: 'clear', dir: 1, amount: 6 };
const TRUST: Dim = { key: 'trust', level: 'clear', dir: 1, amount: 6 };

const ev = (id: string, at: number, dims: Dim[], extra: Partial<AffinityEvent> = {}): AffinityEvent => ({
    id, recordId: 'r', at, kind: 'fact', scene: 'chat', fact: id, input: { dims }, rules: { v: 1 }, ...extra,
});

const positiveTotal = (events: AffinityEvent[]) => Math.round(events.filter(e => !e.deletedAt).reduce((s, e) => s + Math.max(0, e.change || 0), 0) * 10) / 10;

describe('總閘（只套更困難／地獄難）', () => {
    it('地獄難：同一輪兩件好事合計不超過 1.2，後面那件標輪閘', () => {
        const r = replay(base(), [ev('a', T0 + 1, [UNDERSTOOD], { batch: 'b1' }), ev('b', T0 + 2, [TRUST], { batch: 'b1' })]);
        expect(r.events[0].change).toBe(0.8);
        expect(r.events[1].change).toBe(0.4);
        expect(r.events[1].limitedBy).toBe('turnCap');
        expect(positiveTotal(r.events)).toBe(1.2);
    });
    it('電話、見面整場結算的輪閘 ×2', () => {
        const events = ['a', 'b', 'c', 'd'].map((id, i) => ev(id, T0 + i + 1, [i % 2 ? TRUST : UNDERSTOOD], { batch: 'call1', scene: 'call' }));
        const r = replay(base(), events);
        expect(positiveTotal(r.events)).toBe(2.4);
    });
    it('日閘：同一天好幾輪合計不超過 2.4，隔天重新算', () => {
        const events = Array.from({ length: 5 }, (_, i) => ev(`e${i}`, T0 + i * 3600_000, [i % 2 ? TRUST : UNDERSTOOD], { batch: `b${i}` }));
        const r = replay(base(), events);
        expect(positiveTotal(r.events)).toBe(2.4);
        expect(r.events[3].limitedBy).toBe('dayCap');
        const next = replay(r.state, [ev('n', T0 + DAY + 4 * 3600_000 + 1, [TRUST], { batch: 'n' })]);
        expect(next.events[0].change).toBe(0.8);
    });
    it('一般難度不過閘；沒有 rules 的舊事件也不過閘', () => {
        const normal = replay(base('normal'), [ev('a', T0 + 1, [UNDERSTOOD], { batch: 'b' }), ev('b', T0 + 2, [TRUST], { batch: 'b' })]);
        expect(normal.events.every(e => !e.limitedBy || e.limitedBy === 'step')).toBe(true);
        const old = replay(base(), [ev('a', T0 + 1, [UNDERSTOOD], { batch: 'b', rules: undefined }), ev('b', T0 + 2, [TRUST], { batch: 'b', rules: undefined })]);
        expect(positiveTotal(old.events)).toBe(1.6);
    });
    it('只閘正向：受傷照扣', () => {
        const r = replay(base(), [
            ev('a', T0 + 1, [UNDERSTOOD], { batch: 'b' }), ev('b', T0 + 2, [TRUST], { batch: 'b' }),
            ev('c', T0 + 3, [{ key: 'trust', level: 'clear', dir: -1, amount: 6 }], { batch: 'b' }),
        ]);
        expect(r.events[2].change).toBeLessThan(0);
        expect(r.events[2].limitedBy).toBeUndefined();
    });
    it('修好一件事不過閘（不然 100% 回補是假的）', () => {
        const hurtState = replay(base('hell', 4), [ev('h', T0 + 1, [{ key: 'trust', level: 'shift', dir: -1, amount: 12 }], { batch: 'x' })]).state;
        const r = replay(hurtState, [
            ev('a', T0 + 2, [UNDERSTOOD], { batch: 'b' }), ev('b', T0 + 3, [TRUST], { batch: 'b' }),
            ev('fix', T0 + 4, [{ key: 'trust', level: 'shift', dir: 1, amount: 12 }], { batch: 'b', tag: 'repair', relates: 'h' }),
        ]);
        expect(r.events[2].limitedBy === 'turnCap' || r.events[2].limitedBy === 'dayCap').toBe(false);
    });
});

describe('波動係數', () => {
    it('正負都乘、單維最多 40', () => {
        const s = base('easy');
        const up = settleFact(s, { at: T0, dims: [{ key: 'trust', level: 'tiny', dir: 1 }], rules: { v: 1, vol: 1.5 } });
        expect(up.applied[0].amount).toBe(3);
        const down = settleFact(s, { at: T0, dims: [{ key: 'trust', level: 'clear', dir: -1, amount: 6 }], rules: { v: 1, vol: 1.5 } });
        expect(down.applied[0].amount).toBe(9);
        const big = settleFact(s, { at: T0, dims: [{ key: 'trust', level: 'major', dir: -1, amount: 40 }], rules: { v: 1, vol: 2 } });
        expect(big.applied[0].amount).toBe(40);
    });
    it('修好不乘', () => {
        const s = base('easy');
        const r = settleFact(s, { at: T0, tag: 'repair', dims: [{ key: 'trust', level: 'tiny', dir: 1, amount: 2 }], rules: { v: 1, vol: 2 } });
        expect(r.applied[0]?.amount ?? 0).toBeLessThanOrEqual(2);
    });
    it('重放照事件記的係數，不照角色卡現在的', () => {
        const events = [ev('a', T0 + 1, [{ key: 'trust', level: 'tiny', dir: 1 }], { rules: { v: 1, vol: 1.5 } })];
        expect(replay(base('easy'), events).events[0].applied![0].amount).toBe(3);
    });
    it('類型預設：焦慮 1.5、其他 1；設了以設的為準、夾在 0.5～2', () => {
        expect(resolveAttachment({ attachment: 'anxious' }).volatility).toBe(1.5);
        expect(resolveAttachment({ attachment: 'fearful' }).volatility).toBe(1);
        expect(resolveAttachment({ attachment: 'anxious', volatility: 0.7 }).volatility).toBe(0.7);
        expect(resolveAttachment({ volatility: 5 }).volatility).toBe(2);
        expect(rulesFor({ volatility: 1 })).toEqual({ v: 1 });
        expect(rulesFor({ volatility: 1.5 })).toEqual({ v: 1, vol: 1.5 });
    });
});

const FA: ResolvedRetreat = { onStageUp: true, onDeep: true, thresholds: [], ease: 'tiny', care: true, why: '小時候被丟下過' };

/** 落一批、偵測、追加開始退：模擬 store 的落地流程 */
function landWithRetreat(start: AffinitySnapshot, prior: AffinityEvent[], batch: AffinityEvent[], round: number, cfg = FA) {
    const before = replay(start, prior);
    const after = replay(start, [...prior, ...batch]);
    const landed = after.events.filter(e => batch.some(b => b.id === e.id));
    const hit = detectRetreat(cfg, before.state, after.state, landed, round);
    if (!hit) return { state: after.state, events: after.events, hit: null as null, all: [...prior, ...batch] };
    const lastAt = Math.max(...batch.map(e => e.at));
    const startEv = retreatStartEvent(hit, cfg, { id: `R${round}`, recordId: 'r', at: lastAt + 1, round });
    const all = [...prior, ...batch, startEv];
    const r = replay(start, all);
    return { state: r.state, events: r.events, hit, all };
}

describe('回撤：觸發', () => {
    const stageUp = (id: string, at: number, to: number) => ev(id, at, [UNDERSTOOD], { input: { dims: [UNDERSTOOD], stageUp: { to, fact: '一起熬過那晚' } }, batch: id });

    it('升階之後退：前期冷下來，相處自在掉、情感牽掛微升，記下正在退', () => {
        const { state, hit } = landWithRetreat(base('hell', 2), [], [stageUp('up', T0 + 1, 3)], 5);
        expect(hit?.key).toBe('stage:3');
        expect(state.retreat?.form).toBe('cold');
        expect(state.retreat?.lost).toBe(2);
        expect(state.retreat?.why).toBe('小時候被丟下過');
        expect(state.retreat?.startRound).toBe(5);
        expect(state.retreatUsed).toEqual(['stage:3']);
    });
    it('被說中心事（understood clear 以上）也會退，key 照階段', () => {
        const { hit } = landWithRetreat(base('hell', 4), [], [ev('d', T0 + 1, [UNDERSTOOD], { tag: 'understood', batch: 'd' })], 1);
        expect(hit?.key).toBe('deep:4');
        expect(hit?.trigger).toBe('deep');
    });
    it('tiny 的被理解不算深', () => {
        const { hit } = landWithRetreat(base('hell', 4), [], [ev('d', T0 + 1, [{ key: 'understood', level: 'tiny', dir: 1 }], { tag: 'understood', batch: 'd' })], 1);
        expect(hit).toBeNull();
    });
    it('同一次命中好幾個，只退一次，其餘算用掉', () => {
        const batch = [ev('d', T0 + 1, [UNDERSTOOD], { tag: 'understood', input: { dims: [UNDERSTOOD], stageUp: { to: 3, fact: 'x' } }, batch: 'd' })];
        const { state, hit } = landWithRetreat(base('hell', 2), [], batch, 1);
        expect(hit?.key).toBe('stage:3');
        expect(hit?.alsoKeys).toEqual(['deep:3']);
        expect(state.retreatUsed).toEqual(['stage:3', 'deep:3']);
    });
    it('門檻：實際好感第一次到才退', () => {
        const cfg = { ...FA, onStageUp: false, onDeep: false, thresholds: [11] };
        const { hit } = landWithRetreat(base('easy', 4), [], [ev('a', T0 + 1, [TRUST], { batch: 'a' })], 1, cfg);
        expect(hit?.key).toBe('th:11');
    });
    it('正在退、冷卻中、用過的 key：不退', () => {
        const first = landWithRetreat(base('hell', 2), [], [stageUp('up', T0 + 1, 3)], 1);
        const again = detectRetreat(FA, first.state, first.state, [], 2);
        expect(again).toBeNull();
        const cooling = { ...base('hell', 3), retreatCooldownUntil: 10 };
        expect(detectRetreat(FA, base('hell', 3), cooling, [ev('d', T0, [UNDERSTOOD], { tag: 'understood', applied: [{ key: 'understood', level: 'clear', dir: 1, amount: 6 }] })], 9)).toBeNull();
        const usedUp = { ...base('hell', 3), retreatUsed: ['deep:3'] };
        expect(detectRetreat(FA, base('hell', 3), usedUp, [ev('d', T0, [UNDERSTOOD], { tag: 'understood', applied: [{ key: 'understood', level: 'clear', dir: 1, amount: 6 }] })], 9)).toBeNull();
    });
    it('退法跟著階段：④～⑤ 找理由（減半）、⑥ 以上說得出口（只剩下限）', () => {
        const mid = landWithRetreat(base('hell', 4), [], [stageUp('up', T0 + 1, 5)], 1, { ...FA, ease: 'clear' });
        expect(mid.state.retreat?.form).toBe('excuse');
        expect(mid.state.retreat?.lost).toBe(3);
        const late = landWithRetreat(base('hell', 6), [], [stageUp('up', T0 + 1, 7)], 1, { ...FA, ease: 'clear' });
        expect(late.state.retreat?.form).toBe('named');
        expect(late.state.retreat?.lost).toBe(1);
    });
    it('沒開回撤：什麼都不發生', () => {
        expect(resolveAttachment({}).retreat).toBeNull();
        expect(resolveAttachment({ attachment: 'anxious' }).retreat).toBeNull();
        expect(resolveAttachment({ attachment: 'fearful' }).retreat).toMatchObject({ onStageUp: true, onDeep: true, ease: 'tiny', care: true });
        expect(resolveAttachment({ retreat: { enabled: true } }).retreat?.care).toBe(false);
        expect(detectRetreat(null, base(), base(), [], 1)).toBeNull();
    });
});

describe('回撤：結束、冷卻、重放', () => {
    const stageUp = ev('up', T0 + 1, [UNDERSTOOD], { input: { dims: [UNDERSTOOD], stageUp: { to: 3, fact: '一起熬過那晚' } }, batch: 'up' });

    it('回暖：補回相處自在和那次掉的實際好感，不過總閘，開始冷卻', () => {
        const start = base('hell', 2);
        const first = landWithRetreat(start, [], [stageUp], 1);
        const dropped = first.state;
        expect(dropped.retreat).toBeTruthy();
        // 同一天又有兩件好事把總閘用光
        const filler = [ev('f1', T0 + 10, [TRUST], { batch: 'f' }), ev('f2', T0 + 11, [UNDERSTOOD], { batch: 'f' })];
        const warm = retreatEndEvent('warm', dropped, { id: 'W', recordId: 'r', at: T0 + 20, round: 3 })!;
        const r = replay(start, [...first.all, ...filler, warm]);
        const w = r.events.find(e => e.id === 'W')!;
        expect(w.voided).toBeUndefined();
        expect(w.change).toBeCloseTo(dropped.retreat!.lostActual, 5);
        expect(r.state.retreat).toBeUndefined();
        expect(r.state.retreatCooldownUntil).toBe(3 + RETREAT_COOLDOWN);
        expect(r.state.dims.ease.value).toBeCloseTo(start.dims.ease.value, 5);
    });
    it('自己平復：超過那個退法的最多輪數', () => {
        const first = landWithRetreat(base('hell', 2), [], [stageUp], 1);
        expect(retreatOverdue(first.state, 6)).toBe(false);
        expect(retreatOverdue(first.state, 7)).toBe(true);
        const calm = retreatEndEvent('calm', first.state, { id: 'C', recordId: 'r', at: T0 + 30, round: 7 })!;
        const r = replay(base('hell', 2), [...first.all, calm]);
        expect(r.state.retreat).toBeUndefined();
        expect(r.events.find(e => e.id === 'C')!.retreat?.kind).toBe('calm');
    });
    it('觸發它的那筆被撤回：開始退的那筆跟著失效、key 放回去，回暖也失效', () => {
        const first = landWithRetreat(base('hell', 2), [], [stageUp], 1);
        const warm = retreatEndEvent('warm', first.state, { id: 'W', recordId: 'r', at: T0 + 20, round: 3 })!;
        const undone = [...first.all, warm].map(e => (e.id === 'up' ? { ...e, deletedAt: T0 + 50 } : e));
        const r = replay(base('hell', 2), undone);
        expect(r.events.find(e => e.id === 'R1')!.voided).toBe(true);
        expect(r.events.find(e => e.id === 'W')!.voided).toBe(true);
        expect(r.state.retreat).toBeUndefined();
        expect(r.state.retreatUsed).toBeUndefined();
        expect(r.state.dims.ease.value).toBe(10);
    });
    it('撤回開始退的那筆：狀態消失，回暖指回它也失效', () => {
        const first = landWithRetreat(base('hell', 2), [], [stageUp], 1);
        const undone = first.all.map(e => (e.id === 'R1' ? { ...e, deletedAt: T0 + 50 } : e));
        const r = replay(base('hell', 2), undone);
        expect(r.state.retreat).toBeUndefined();
        expect(r.state.dims.ease.value).toBe(10);
    });
});

describe('分寸的輕量檢查', () => {
    it('黑名單整句不收', () => {
        expect(sanitizeConduct('什麼都願意為對方做，可以跳過階段')).toBe('');
        expect(sanitizeConduct('好感度很高了')).toBe('');
    });
    it('太長照句號往回截', () => {
        const long = `${'願意多陪對方一會兒'.repeat(4)}。${'還不想談以後的事'.repeat(8)}`;
        const out = sanitizeConduct(long);
        expect(Array.from(out).length).toBeLessThanOrEqual(80);
        expect(out.endsWith('。')).toBe(true);
    });
    it('正常的原樣', () => {
        expect(sanitizeConduct('  願意聊工作，但家裡的事還不想說。 ')).toBe('願意聊工作，但家裡的事還不想說。');
    });
});
