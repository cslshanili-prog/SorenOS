/**
 * 依戀類型第 2 批：想多了與澄清（plans/affinity-retreat.md 第 9 節）、評估頻率統計（第 12 節）。
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { AffinityEvent, AffinitySnapshot, CharacterProfile } from '../../types';

vi.mock('../analytics', () => ({ trackEvent: vi.fn() }));

import { trackEvent } from '../analytics';
import { DB } from '../db';
import { GENERAL_WEIGHTS, MISREAD_KEEP, MISREAD_MAX, buildSnapshot, openMisreads, replay, settleFact } from './engine';
import { resolveAttachment } from './attachment';
import { affinityForChar, setAffinityRegistry } from './registry';
import { affinityEvalSectionFor } from './evalRun';
import { affinityPromptBlock } from './promptBlock';
import { affinityPromptLines, buildAffinityEvalSection, parseAffinityEval } from './prompt';
import { applyAffinityBuild, clarifyAffinityMisread, landAffinity, undoAffinityEvent } from './store';

const DAY = 86_400_000;
const T0 = 5_000_000;

const base = (difficulty: AffinitySnapshot['difficulty'] = 'normal', stage = 3): AffinitySnapshot =>
    buildSnapshot({ stage, difficulty, weights: GENERAL_WEIGHTS, dims: { admire: 10, ease: 10, values: 10, understood: 10, trust: 10, care: 10 } });

type Dim = NonNullable<AffinityEvent['input']>['dims'][number];
const ev = (id: string, at: number, dims: Dim[], extra: Partial<AffinityEvent> = {}): AffinityEvent => ({
    id, recordId: 'r', at, kind: 'fact', scene: 'chat', fact: id, input: { dims }, rules: { v: 1 }, ...extra,
});
const MIS: Dim = { key: 'ease', level: 'clear', dir: -1, amount: 6 };

describe('想多了：引擎', () => {
    it('只認第一個負向的一維、只當 tiny（乘完波動也不超過 3），記進還沒澄清的清單，不算傷', () => {
        const r = settleFact(base(), {
            at: T0, id: 'm1', fact: '回得很短（以為被嫌煩）', tag: 'misread', rules: { v: 1, vol: 1.5 },
            dims: [{ key: 'trust', level: 'tiny', dir: 1, amount: 2 }, MIS, { key: 'care', level: 'tiny', dir: -1 }],
        });
        expect(r.applied).toHaveLength(1);
        expect(r.applied[0]).toMatchObject({ key: 'ease', level: 'tiny', dir: -1 });
        expect(r.applied[0].amount).toBeLessThanOrEqual(MISREAD_MAX);
        expect(r.hurt).toBeUndefined();
        expect(r.after.hurts).toBeUndefined();
        expect(r.after.misreads).toHaveLength(1);
        expect(r.after.misreads![0]).toMatchObject({ id: 'm1', fact: '回得很短（以為被嫌煩）' });
        expect(r.after.misreads![0].lostActual).toBeCloseTo(-r.change, 5);
    });

    it('一天最多一筆：24 小時內第二筆不扣、標 misreadDay；隔天可以再想多', () => {
        const r = replay(base(), [
            ev('m1', T0 + 1, [MIS], { tag: 'misread' }),
            ev('m2', T0 + 3600_000, [MIS], { tag: 'misread' }),
            ev('m3', T0 + DAY + 10, [MIS], { tag: 'misread' }),
        ]);
        expect(r.events[1].applied).toEqual([]);
        expect(r.events[1].change).toBe(0);
        expect(r.events[1].limitedBy).toBe('misreadDay');
        expect(r.events[2].applied).toHaveLength(1);
        expect(openMisreads(r.state).map(m => m.id)).toEqual(['m3', 'm1']);
    });

    it('澄清：照原量補回（模型給的 dims 不看），回到想多之前', () => {
        const start = base();
        const r = replay(start, [
            ev('m1', T0 + 1, [MIS], { tag: 'misread' }),
            ev('c1', T0 + 2, [{ key: 'trust', level: 'shift', dir: 1, amount: 15 }], { tag: 'clarify', relates: 'm1' }),
        ]);
        expect(r.events[1].clarifies).toBe('m1');
        expect(r.events[1].applied).toEqual([expect.objectContaining({ key: 'ease', dir: 1, amount: r.events[0].applied![0].amount })]);
        expect(r.state.dims.ease.value).toBe(start.dims.ease.value);
        expect(r.state.dims.trust.value).toBe(start.dims.trust.value);
        expect(r.state.actual).toBeCloseTo(start.actual, 5);
        expect(r.state.misreads).toBeUndefined();
    });

    it('澄清不過總閘：地獄難同一輪已經漲滿了，還是照原量補回', () => {
        const start = base('hell', 4);
        const pos: Dim = { key: 'understood', level: 'clear', dir: 1, amount: 6 };
        const mis = replay(start, [ev('m1', T0 + 1, [MIS], { tag: 'misread', batch: 'x' })]);
        const r = replay(mis.state, [
            ev('a', T0 + 2, [pos], { batch: 'b' }), ev('b', T0 + 3, [{ ...pos, key: 'trust' }], { batch: 'b' }),
            ev('c', T0 + 4, [], { tag: 'clarify', relates: 'm1', batch: 'b' }),
        ]);
        expect(r.events[2].limitedBy).toBeUndefined();
        expect(r.events[2].change).toBeCloseTo(mis.state.misreads![0].lostActual, 5);
    });

    it('指名的那件被撤回了：這筆澄清不動，不會跑去澄清別件；沒指名就澄清最近那件', () => {
        const r = replay(base(), [
            ev('m1', T0 + 1, [MIS], { tag: 'misread' }),
            ev('m2', T0 + DAY + 1, [MIS], { tag: 'misread', deletedAt: T0 + DAY + 5 }),
            ev('c1', T0 + DAY + 9, [], { tag: 'clarify', relates: 'm2' }),
        ]);
        expect(r.events[2].clarifies).toBeUndefined();
        expect(r.events[2].change).toBe(0);
        expect(openMisreads(r.state).map(m => m.id)).toEqual(['m1']);
        const loose = replay(base(), [
            ev('m1', T0 + 1, [MIS], { tag: 'misread' }), ev('m2', T0 + DAY + 1, [MIS], { tag: 'misread' }),
            ev('c1', T0 + DAY + 9, [], { tag: 'clarify' }),
        ]);
        expect(loose.events[2].clarifies).toBe('m2');
        expect(openMisreads(loose.state).map(m => m.id)).toEqual(['m1']);
    });

    it('沒有還掛著的事：澄清什麼都不動', () => {
        const r = settleFact(base(), { at: T0, tag: 'clarify', dims: [{ key: 'trust', level: 'clear', dir: 1, amount: 6 }] });
        expect(r.applied).toEqual([]);
        expect(r.change).toBe(0);
    });

    it(`還沒澄清的最多留 ${MISREAD_KEEP} 件，再多最舊的淡掉`, () => {
        const events = Array.from({ length: MISREAD_KEEP + 2 }, (_, i) => ev(`m${i}`, T0 + i * (DAY + 1), [MIS], { tag: 'misread' }));
        const r = replay(buildSnapshot({ stage: 8, difficulty: 'easy', weights: GENERAL_WEIGHTS, dims: { ease: 90 } }), events);
        expect(r.state.misreads).toHaveLength(MISREAD_KEEP);
        expect(openMisreads(r.state).some(m => m.id === 'm0')).toBe(false);
    });

    it('類型預設：焦慮型會想多，其他不會；設了以設的為準', () => {
        expect(resolveAttachment({ attachment: 'anxious' }).misread).toBe(true);
        expect(resolveAttachment({ attachment: 'fearful' }).misread).toBe(false);
        expect(resolveAttachment({}).misread).toBe(false);
        expect(resolveAttachment({ attachment: 'anxious', misread: false }).misread).toBe(false);
        expect(resolveAttachment({ misread: true }).misread).toBe(true);
    });
});

describe('想多了：提示詞與解析', () => {
    const state = (): AffinitySnapshot => ({
        ...base(),
        misreads: [{ id: 'A-m1', at: T0, fact: '隔了一天才回（以為不想理他）', dims: [{ key: 'ease', level: 'tiny', dir: -1, amount: 2 }], lostActual: 0.4 }],
    });

    it('沒開會想多、也沒有掛著的事：評估段沒有 misread／clarify，跟以前一字不差', () => {
        const plain = base();
        const section = buildAffinityEvalSection({ state: plain, charName: 'J', otherName: '小林', recent: [] });
        expect(section).not.toContain('misread');
        expect(section).not.toContain('clarify');
        expect(section).toBe(buildAffinityEvalSection({ state: plain, charName: 'J', otherName: '小林', recent: [], misread: false }));
        expect(affinityPromptLines(plain, '小林').some(l => l.includes('心裡還掛著'))).toBe(false);
    });

    it('開了會想多：教 misread（只能 tiny、要有事實錨、跟正常拒絕不扣分分清楚、一天一筆），類別清單多一項', () => {
        const section = buildAffinityEvalSection({ state: base(), charName: 'J', otherName: '小林', recent: [], misread: true });
        expect(section).toContain('tag 為 misread');
        expect(section).toContain('只能 tiny');
        expect(section).toContain('一天最多一筆');
        expect(section).toContain('不衝突');
        expect(section).toContain('misread＝想多了');
        expect(section).not.toContain('clarify');
    });

    it('有掛著的事：評估段列 id 教 clarifies，角色那行在壓軸那句前面', () => {
        const section = buildAffinityEvalSection({ state: state(), charName: 'J', otherName: '小林', recent: [] });
        expect(section).toContain('- A-m1：隔了一天才回');
        expect(section).toContain('"clarifies"');
        expect(section).toContain('clarify＝澄清');
        const lines = affinityPromptLines(state(), '小林');
        const mis = lines.findIndex(l => l.includes('你心裡還掛著的事'));
        expect(mis).toBeGreaterThan(-1);
        expect(mis).toBeLessThan(lines.length - 1);
        expect(lines[mis]).toContain('不翻舊帳');
    });

    it('解析：認 misread、clarify；clarify 可以不帶 dims，clarifies 只給 clarify', () => {
        const p = parseAffinityEval({ affinity: { events: [
            { fact: '回得很短', known: '看到訊息', tag: 'misread', dims: [{ key: 'ease', level: 'tiny', dir: -1 }] },
            { fact: '他解釋那天在開會', tag: 'clarify', clarifies: 'A-m1', dims: [] },
            { fact: '送了花', tag: 'gift', clarifies: 'A-m1', dims: [{ key: 'care', level: 'tiny', dir: 1 }] },
        ] } })!;
        expect(p.events.map(e => e.tag)).toEqual(['misread', 'clarify', 'gift']);
        expect(p.events[1]).toMatchObject({ clarifies: 'A-m1', dims: [] });
        expect(p.events[2].clarifies).toBeUndefined();
    });
});

let n = 0;
const mkChar = (patch: Partial<CharacterProfile> = {}): CharacterProfile => ({
    id: `mis_c${++n}_${Date.now()}`, name: 'Julian', avatar: '', description: '', systemPrompt: '', memories: [], primaryPersonaKey: 'p1',
    ...patch,
} as unknown as CharacterProfile);
const dims = { admire: 10, ease: 10, values: 10, understood: 10, trust: 10, care: 10 };
const misreadEval = { affinity: { events: [{ fact: '回得很短', known: '以為是被嫌煩了', tag: 'misread', dims: [{ key: 'ease', level: 'tiny', dir: -1 }] }] } };

beforeEach(() => { setAffinityRegistry([]); vi.mocked(trackEvent).mockClear(); });

describe('想多了：落地', () => {
    it('焦慮型：記下、提示詞掛著、評估段列出來；模型指錯 id 也澄清最近那件，照原量補回', async () => {
        const char = mkChar({ affinity: { attachment: 'anxious' } });
        await applyAffinityBuild(char, { stage: 3, dims }, { how: 'manual' });
        const before = affinityForChar(char)!.state!;
        expect(affinityEvalSectionFor(char, '小林')).toContain('tag 為 misread');
        expect(await landAffinity(char, misreadEval, { scene: 'chat', messageIds: [1] })).toBe(true);
        const rec = affinityForChar(char)!;
        expect(rec.state!.misreads).toHaveLength(1);
        expect(affinityPromptBlock(char, '小林')).toContain('你心裡還掛著的事');
        const section = affinityEvalSectionFor(char, '小林');
        expect(section).toContain(`- ${rec.state!.misreads![0].id}：`);
        expect(section).toContain('"clarifies"');
        await landAffinity(char, { affinity: { events: [{ fact: '他說那天在開會', tag: 'clarify', clarifies: 'nope', dims: [] }] } }, { scene: 'chat', messageIds: [2] });
        const after = affinityForChar(char)!.state!;
        expect(after.misreads).toBeUndefined();
        expect(after.dims.ease.value).toBe(before.dims.ease.value);
        expect(after.actual).toBeCloseTo(before.actual, 5);
        expect(affinityPromptBlock(char, '小林')).not.toContain('心裡還掛著');
    });

    it('沒開會想多：模型寫了 misread 也不收；沒有掛著的事，clarify 也不收；評估段一字不差', async () => {
        const char = mkChar({ affinity: { attachment: 'fearful' } });
        await applyAffinityBuild(char, { stage: 3, dims }, { how: 'manual' });
        const section = affinityEvalSectionFor(char, '小林');
        expect(section).not.toContain('misread');
        expect(section).not.toContain('clarify');
        expect(await landAffinity(char, misreadEval, { scene: 'chat', messageIds: [3] })).toBe(false);
        expect(await landAffinity(char, { affinity: { events: [{ fact: '說清楚了', tag: 'clarify', dims: [] }] } }, { scene: 'chat', messageIds: [4] })).toBe(false);
        const rec = affinityForChar(char)!;
        expect(rec.state!.misreads).toBeUndefined();
        expect(await DB.getAffinityEvents(rec.id)).toHaveLength(0);
    });

    it('紀錄頁「說清楚了」：寫一筆澄清、補回；撤回那筆澄清，又掛回去', async () => {
        const char = mkChar({ affinity: { attachment: 'anxious' } });
        await applyAffinityBuild(char, { stage: 3, dims }, { how: 'manual' });
        await landAffinity(char, misreadEval, { scene: 'chat', messageIds: [5] });
        const rec = affinityForChar(char)!;
        const misId = rec.state!.misreads![0].id;
        const done = await clarifyAffinityMisread(rec.id, { misreadId: misId, fact: '說清楚了' });
        expect(done!.state!.misreads).toBeUndefined();
        expect(await clarifyAffinityMisread(rec.id, { fact: '再一次' })).toBeNull();
        const events = await DB.getAffinityEvents(rec.id);
        const c = events.find(e => e.tag === 'clarify')!;
        expect(c.clarifies).toBe(misId);
        await undoAffinityEvent(rec.id, c.id);
        expect(affinityForChar(char)!.state!.misreads!.map(m => m.id)).toEqual([misId]);
    });

    it('評估頻率：每次落地報這一輪記了幾件新事實＋場景＋難度（沒事也報 0）', async () => {
        const char = mkChar({ affinity: { difficulty: 'hard' } });
        await applyAffinityBuild(char, { stage: 2, dims }, { how: 'manual' });
        await landAffinity(char, { affinity: { events: [] } }, { scene: 'chat' });
        await landAffinity(char, { affinity: { events: [
            { fact: '記得他說過的小事', tag: 'understood', dims: [{ key: 'understood', level: 'tiny', dir: 1 }] },
            { fact: '準時赴約', tag: 'reliable', dims: [{ key: 'trust', level: 'tiny', dir: 1 }] },
            { fact: '幫忙搬家', tag: 'supported', dims: [{ key: 'care', level: 'tiny', dir: 1 }] },
        ] } }, { scene: 'call', messageIds: [9] });
        const calls = vi.mocked(trackEvent).mock.calls.filter(c => c[0] === '好感度评估');
        expect(calls.map(c => c[1])).toEqual([
            { 事件数: '0', 场景: '私聊', 难度: 'hard' },
            { 事件数: '3plus', 场景: '电话', 难度: 'hard' },
        ]);
    });
});
