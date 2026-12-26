import { describe, expect, it } from 'vitest';
import type { AffinityEvent } from '../../types';
import { buildSnapshot, GENERAL_WEIGHTS } from './engine';
import { parseWeightSuggest } from './prompt';
import { capCutText, dimChangesText, eventTitle, isBeforeStart, isQuietEvent, limitedText, manualText, showWeighted, signed, stageChipText, visibleEvents, weightedNote, weightsLabel } from './view';

const snap = buildSnapshot({ stage: 2, difficulty: 'hell', weights: GENERAL_WEIGHTS, dims: { admire: 30, ease: 30, values: 20, understood: 20, trust: 10, care: null } });

describe('好感度畫面的文字', () => {
    it('階段 chip、權重、看法要不要另外寫', () => {
        expect(stageChipText(snap)).toBe('② 首次相處 · 上限 15');
        expect(weightsLabel(snap)).toBe('通用權重');
        expect(weightsLabel({ weights: { ...GENERAL_WEIGHTS, admire: 25, care: 5 } })).toBe('專屬權重');
        expect(showWeighted(snap)).toBe(true); // 加權 20 被② 地獄難上限 15 擋住
        expect(showWeighted({ actual: 12.3, weighted: 12.34 })).toBe(false);
        expect(signed(3)).toBe('+3');
        expect(signed(-2.26)).toBe('-2.3');
        expect(signed(0)).toBe('0');
    });
    it('好感旁邊那句照實說：頂到上限、高過上限、其他（2026-12-26）', () => {
        expect(weightedNote(snap)).toBe('經歷還不夠，先停在上限'); // 看法 20、好感 15＝② 地獄難的上限
        expect(weightedNote({ ...snap, actual: 50, stage: 4 })).toBe('比這一階的上限 35 高，先留著，暫停往上加');
        expect(weightedNote({ ...snap, actual: 12 })).toBe('好感跟著發生的事慢慢動，不直接等於看法');
        expect(weightedNote({ ...snap, actual: 12, weighted: 12 })).toBe('');
        expect(capCutText({ kind: 'manual', change: -15, after: { ...snap, actual: 35 } })).toBe('上限變低了，好感降到 +35（撤回這筆就回來）');
        expect(capCutText({ kind: 'manual', change: 0, after: snap })).toBe('');
        expect(capCutText({ kind: 'fact', change: -3, after: snap })).toBe('');
    });
    it('事件：動了哪幾維、被哪一條擋住、手動改了什麼', () => {
        const ev = {
            id: 'A-1', recordId: 'r', at: 1, kind: 'fact', scene: 'date', fact: '她守住了私事',
            applied: [{ key: 'trust', level: 'clear', dir: 1, amount: 5 }, { key: 'understood', level: 'shift', dir: 1, amount: 0 }],
            limitedBy: 'step', before: snap,
        } as AffinityEvent;
        expect(dimChangesText(ev)).toBe('信任 +5');
        expect(dimChangesText({ applied: [{ key: 'ease', level: 'clear', dir: -1, amount: 8 }] })).toBe('相處自在 -8');
        expect(limitedText(ev)).toBe('地獄難單次上限');
        expect(limitedText({ limitedBy: 'room' })).toBe('已到這一階的上限');
        expect(limitedText({ limitedBy: 'negCap' })).toBe('單次負向上限');
        expect(eventTitle(ev)).toBe('她守住了私事');
        const manual = { ...ev, kind: 'manual', set: { stage: 4, dims: { care: null, trust: 30 }, reason: '補登' } } as AffinityEvent;
        expect(eventTitle(manual)).toBe('補登');
        expect(manualText(manual)).toBe('階段改成④ 穩定偏好；六維：情感牽掛 未判定、信任 +30');
        expect(visibleEvents([{ ...ev, id: 'x', at: 1 }, { ...ev, id: 'y', at: 5 }, { ...ev, id: 'z', at: 9, deletedAt: 10 }]).map(e => e.id)).toEqual(['y', 'x']);
    });
});

describe('照人設配權重', () => {
    it('加總不是 100 照比例換成 100 的整數', () => {
        const out = parseWeightSuggest({ weights: { admire: 10, ease: 10, values: 10, understood: 10, trust: 10, care: 10 }, why: '平均' })!;
        expect(Object.values(out.weights).reduce((a, b) => a + b, 0)).toBe(100);
        expect(out.why).toBe('平均');
        const exact = parseWeightSuggest({ weights: { admire: 15, ease: 15, values: 10, understood: 15, trust: 35, care: 10 } })!;
        expect(exact.weights.trust).toBe(35);
    });
    it('有負數、全零、不是數字回 null', () => {
        expect(parseWeightSuggest({ weights: { admire: -5, ease: 30, values: 20, understood: 20, trust: 20, care: 15 } })).toBeNull();
        expect(parseWeightSuggest({ weights: { admire: 0, ease: 0, values: 0, understood: 0, trust: 0, care: 0 } })).toBeNull();
        expect(parseWeightSuggest({ weights: { admire: 'a' } })).toBeNull();
    });

    it('起點以前的紀錄、只更新了感覺的那種（紀錄頁收起來）', () => {
        const record = { start: { at: 1000 } } as any;
        expect(isBeforeStart(record, { at: 999 })).toBe(true);
        expect(isBeforeStart(record, { at: 1000 })).toBe(true);
        expect(isBeforeStart(record, { at: 1001 })).toBe(false);
        expect(isBeforeStart({}, { at: 1 })).toBe(false);
        expect(isBeforeStart(undefined, { at: 1 })).toBe(false);
        expect(isQuietEvent({ kind: 'state' })).toBe(true);
        expect(isQuietEvent({ kind: 'fact' })).toBe(false);
        expect(isQuietEvent({ kind: 'manual' })).toBe(false);
    });
});
