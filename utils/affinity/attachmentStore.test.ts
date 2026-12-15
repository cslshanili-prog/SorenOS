import { beforeEach, describe, expect, it } from 'vitest';
import type { AffinitySnapshot, CharacterProfile } from '../../types';
import { DB } from '../db';
import { affinityForChar, setAffinityRegistry } from './registry';
import { affinityEvalSectionFor } from './evalRun';
import { affinityPromptBlock } from './promptBlock';
import { affinityPromptLines, buildAffinityEvalSection, buildWeightSuggestPrompt, parseAffinityEval, parseAttachmentSuggest } from './prompt';
import { GENERAL_WEIGHTS, RETREAT_COOLDOWN, buildSnapshot } from './engine';
import { applyAffinityBuild, landAffinity, rollbackAffinityForMessages } from './store';

let n = 0;
const mkChar = (patch: Partial<CharacterProfile> = {}): CharacterProfile => ({
    id: `att_c${++n}_${Date.now()}`, name: 'Julian', avatar: '', description: '', systemPrompt: '', memories: [], primaryPersonaKey: 'p1',
    ...patch,
} as unknown as CharacterProfile);

const dims = { admire: 10, ease: 10, values: 10, understood: 10, trust: 10, care: 10 };
const stageUpEval = (to: number) => ({ affinity: { events: [{ fact: '一起熬過那晚', tag: 'shared', dims: [{ key: 'trust', level: 'clear', dir: 1, amount: 6 }], stageUp: { to, fact: '一起熬過那晚' } }] } });
const emptyEval = { affinity: { events: [] } };

beforeEach(() => setAffinityRegistry([]));

describe('恐懼迴避：落地流程', () => {
    it('升階之後在同一次落地裡開始退：狀態、輪數、提示詞那行、評估反向段', async () => {
        const char = mkChar({ affinity: { difficulty: 'hell', attachment: 'fearful', retreat: { why: '小時候被丟下過' } } });
        await applyAffinityBuild(char, { stage: 2, dims }, { how: 'manual' });
        expect(await landAffinity(char, stageUpEval(3), { scene: 'chat', messageIds: [11] })).toBe(true);
        const rec = affinityForChar(char)!;
        expect(rec.rounds).toBe(1);
        expect(rec.state!.stage).toBe(3);
        expect(rec.state!.retreat).toMatchObject({ key: 'stage:3', form: 'cold', startRound: 1, why: '小時候被丟下過' });
        // 回撤那筆不進「已經記過的事」
        expect(rec.recent!.every(r => !r.fact.includes('想拉開一點距離'))).toBe(true);
        const events = await DB.getAffinityEvents(rec.id);
        const start = events.find(e => e.retreat?.kind === 'start')!;
        expect(start.scene).toBe('retreat');
        expect(start.messageIds).toEqual([11]);
        const block = affinityPromptBlock(char, '小林');
        expect(block).toContain('你正在退半步');
        expect(block).toContain('不消失、不已讀不回');
        expect(block).toContain('你怕的是：小時候被丟下過');
        const section = affinityEvalSectionFor(char, '小林');
        expect(section).toContain('"retreat": "warm 或 press');
        expect(section).toContain('tag 為 boundary');
    });

    it('對方給了空間：回暖、補回、開始冷卻；冷卻中再升階不退', async () => {
        const char = mkChar({ affinity: { difficulty: 'hell', attachment: 'fearful' } });
        await applyAffinityBuild(char, { stage: 2, dims }, { how: 'manual' });
        await landAffinity(char, stageUpEval(3), { scene: 'chat', messageIds: [21] });
        const dropped = affinityForChar(char)!.state!;
        const lostActual = dropped.retreat!.lostActual;
        await landAffinity(char, { affinity: {
            events: [{ fact: '沒有追問，只說等你想說再說', tag: 'boundary', dims: [{ key: 'understood', level: 'tiny', dir: 1, amount: 2 }] }],
            retreat: 'warm',
        } }, { scene: 'chat', messageIds: [22] });
        const rec = affinityForChar(char)!;
        expect(rec.state!.retreat).toBeUndefined();
        expect(rec.state!.retreatCooldownUntil).toBe(2 + RETREAT_COOLDOWN);
        const events = await DB.getAffinityEvents(rec.id);
        const warm = events.find(e => e.retreat?.kind === 'warm')!;
        expect(warm.change).toBeCloseTo(lostActual, 5);
        expect(rec.state!.dims.ease.value).toBe(10);
        // 冷卻中：再升一階也不退
        await landAffinity(char, stageUpEval(4), { scene: 'chat', messageIds: [23] });
        expect(affinityForChar(char)!.state!.retreat).toBeUndefined();
        expect(affinityForChar(char)!.state!.stage).toBe(4);
    });

    it('被逼：負向那筆標被逼、不會讓退結束', async () => {
        const char = mkChar({ affinity: { difficulty: 'hell', attachment: 'fearful' } });
        await applyAffinityBuild(char, { stage: 2, dims }, { how: 'manual' });
        await landAffinity(char, stageUpEval(3), { scene: 'chat', messageIds: [31] });
        await landAffinity(char, { affinity: {
            events: [{ fact: '一直追問他為什麼變冷淡', tag: 'overstep', dims: [{ key: 'ease', level: 'clear', dir: -1, amount: 5 }] }],
            retreat: 'press',
        } }, { scene: 'chat', messageIds: [32] });
        const rec = affinityForChar(char)!;
        expect(rec.state!.retreat).toBeTruthy();
        const events = await DB.getAffinityEvents(rec.id);
        expect(events.find(e => e.tag === 'overstep')!.retreat?.kind).toBe('press');
    });

    it('一直沒回暖：到了最多輪數自己平復（沒事的輪也數）', async () => {
        const char = mkChar({ affinity: { difficulty: 'hell', attachment: 'fearful' } });
        await applyAffinityBuild(char, { stage: 2, dims }, { how: 'manual' });
        await landAffinity(char, stageUpEval(3), { scene: 'chat', messageIds: [41] });
        for (let i = 0; i < 5; i++) await landAffinity(char, emptyEval, { scene: 'chat' });
        expect(affinityForChar(char)!.rounds).toBe(6);
        expect(affinityForChar(char)!.state!.retreat).toBeTruthy();
        await landAffinity(char, emptyEval, { scene: 'chat' });
        const rec = affinityForChar(char)!;
        expect(rec.state!.retreat).toBeUndefined();
        const events = await DB.getAffinityEvents(rec.id);
        expect(events.some(e => e.retreat?.kind === 'calm')).toBe(true);
    });

    it('重新生成觸發它的那則：開始退的那筆跟著撤回', async () => {
        const char = mkChar({ affinity: { difficulty: 'hell', attachment: 'fearful' } });
        await applyAffinityBuild(char, { stage: 2, dims }, { how: 'manual' });
        await landAffinity(char, stageUpEval(3), { scene: 'chat', messageIds: [51] });
        await rollbackAffinityForMessages(char.id, [51], 'regenerate');
        const rec = affinityForChar(char)!;
        expect(rec.state!.stage).toBe(2);
        expect(rec.state!.retreat).toBeUndefined();
        expect(rec.state!.retreatUsed).toBeUndefined();
    });

    it('關掉回撤時還在退：下一輪當自己平復，不留一個永遠在退的狀態', async () => {
        const char = mkChar({ affinity: { difficulty: 'hell', attachment: 'fearful' } });
        await applyAffinityBuild(char, { stage: 2, dims }, { how: 'manual' });
        await landAffinity(char, stageUpEval(3), { scene: 'chat', messageIds: [61] });
        const off = { ...char, affinity: { difficulty: 'hell' as const } };
        await landAffinity(off, emptyEval, { scene: 'chat' });
        expect(affinityForChar(off)!.state!.retreat).toBeUndefined();
    });
});

describe('沒開依戀類型：照舊', () => {
    it('提示詞一字不差（沒有正在退那行、評估段沒有 retreat），事件照樣記規則版本', async () => {
        const char = mkChar({ affinity: { difficulty: 'hell' } });
        await applyAffinityBuild(char, { stage: 2, dims }, { how: 'manual' });
        await landAffinity(char, stageUpEval(3), { scene: 'chat', messageIds: [71] });
        const rec = affinityForChar(char)!;
        expect(rec.rounds).toBeUndefined();
        expect(rec.state!.retreat).toBeUndefined();
        expect(affinityPromptBlock(char, '小林')).not.toContain('退半步');
        expect(affinityEvalSectionFor(char, '小林')).not.toContain('retreat');
        const events = await DB.getAffinityEvents(rec.id);
        expect(events[0].rules).toEqual({ v: 1 });
        expect(events[0].batch).toBeTruthy();
    });
    it('焦慮型：事件記下波動係數', async () => {
        const char = mkChar({ affinity: { difficulty: 'normal', attachment: 'anxious' } });
        await applyAffinityBuild(char, { stage: 2, dims }, { how: 'manual' });
        await landAffinity(char, { affinity: { events: [{ fact: '記得他說過的小事', tag: 'understood', dims: [{ key: 'understood', level: 'tiny', dir: 1 }] }] } }, { scene: 'chat', messageIds: [81] });
        const events = await DB.getAffinityEvents(affinityForChar(char)!.id);
        expect(events[0].rules).toEqual({ v: 1, vol: 1.5 });
        expect(events[0].applied![0].amount).toBe(3);
    });
});

describe('提示詞', () => {
    const state = (): AffinitySnapshot => ({
        ...buildSnapshot({ stage: 3, difficulty: 'hell', weights: GENERAL_WEIGHTS, dims, conduct: '願意聊工作，家裡的事還不想說。' }),
        retreat: { key: 'stage:3', eventId: 'R', startRound: 1, form: 'named', reason: '關係往前走了一步之後，察覺自己放了太多防備', lost: 1, lostActual: 0.2 },
    });
    it('分寸、正在退那行都在壓軸那句前面', () => {
        const lines = affinityPromptLines(state(), '小林');
        const lock = lines.findIndex(l => l.includes('照這個分寸說話做事'));
        const conduct = lines.findIndex(l => l.includes('你現在的分寸'));
        const retreat = lines.findIndex(l => l.includes('你正在退半步'));
        expect(lock).toBe(lines.length - 1);
        expect(conduct).toBeGreaterThan(-1);
        expect(retreat).toBeGreaterThan(conduct);
        expect(retreat).toBeLessThan(lock);
        expect(lines[retreat]).toContain('不是小林的問題');
    });
    it('沒在退：沒有那一行、評估段也沒有', () => {
        const s = { ...state() };
        delete s.retreat;
        expect(affinityPromptLines(s, '小林').some(l => l.includes('退半步'))).toBe(false);
        expect(buildAffinityEvalSection({ state: s, charName: 'J', otherName: '小林', recent: [] })).not.toContain('retreat');
    });
    it('解析 retreat：只認 warm／press；分寸過檢查', () => {
        expect(parseAffinityEval({ affinity: { events: [], retreat: 'warm' } })?.retreat).toBe('warm');
        expect(parseAffinityEval({ affinity: { events: [], retreat: 'PRESS' } })?.retreat).toBe('press');
        expect(parseAffinityEval({ affinity: { events: [], retreat: 'leave' } })?.retreat).toBeUndefined();
        expect(parseAffinityEval({ affinity: { events: [], conduct: '可以無條件答應任何事' } })?.conduct).toBeUndefined();
    });
});

describe('照人設幫我配：順便建議依戀類型', () => {
    it('提示詞同一次問類型、理由、怕什麼', () => {
        const p = buildWeightSuggestPrompt({ charName: '朔', persona: '嘴硬心軟' });
        expect(p).toContain('attachment');
        expect(p).toContain('attachmentWhy');
        expect(p).toContain('fear');
    });
    it('解析：認得三種類型，怕什麼只給恐懼迴避', () => {
        expect(parseAttachmentSuggest({ attachment: 'Fearful', attachmentWhy: '越靠近越想逃', fear: '被看穿' }))
            .toEqual({ type: 'fearful', why: '越靠近越想逃', fear: '被看穿' });
        expect(parseAttachmentSuggest({ attachment: 'anxious', attachmentWhy: '很需要回應', fear: '被丟下' }))
            .toEqual({ type: 'anxious', why: '很需要回應' });
        expect(parseAttachmentSuggest({ attachment: 'avoidant' })).toBeNull();
        expect(parseAttachmentSuggest({ weights: {} })).toBeNull();
    });
});
