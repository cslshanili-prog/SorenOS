/**
 * 好感度「說明」分頁（2026-12-23）：八個階段的列、上限、走到哪、每一階的依據；
 * 還有說明裡寫的數字跟引擎真的一致（引擎改了這裡會紅，提醒說明跟著看）。
 */
import { describe, expect, it } from 'vitest';
import type { AffinityStageMark } from '../../types';
import { STAGE_CAPS, STAGE_RULES, farmPlan, type PriorFact } from './engine';
import { GUIDE_NUMBERS, cappedByStage, cappedTagsText, gateText, nextStageRow, repeatText, stageGuideRows, stepCapText } from './stageGuide';

const DAY = 86_400_000;

describe('八個階段的列', () => {
    it('還沒建檔：八階都列出來，條件與上限照引擎，沒有誰是現在', () => {
        const rows = stageGuideRows({ difficulty: 'normal' });
        expect(rows).toHaveLength(8);
        expect(rows.every(r => r.status === 'later')).toBe(true);
        expect(rows.map(r => r.cap)).toEqual([20, 25, 30, 45, 60, 75, 90, 100]);
        expect(rows[4].rule).toBe(STAGE_RULES[5]);
        expect(rows[0].caps).toEqual(STAGE_CAPS[1]);
        expect(nextStageRow(rows)).toBeNull();
    });

    it('從②開始記、升了兩階：走過的、現在、下一階、還沒到；每一階帶走到那階的那件事', () => {
        const log: AffinityStageMark[] = [
            { stage: 2, fact: '第一次見面就幫她撿回錢包', at: 1000 },
            { stage: 3, fact: '隔天主動約了下一次', at: 2000, eventId: 'e1' },
            { stage: 4, fact: '有別的邀約還是先來找他', at: 3000, eventId: 'e2' },
        ];
        const rows = stageGuideRows({ stage: 4, difficulty: 'hard', stageLog: log });
        expect(rows.map(r => r.status)).toEqual(['passed', 'passed', 'passed', 'current', 'next', 'later', 'later', 'later']);
        expect(rows[0].reached).toBeUndefined(); // 開始記的時候就越過了
        expect(rows[1].reached).toEqual({ at: 1000, fact: '第一次見面就幫她撿回錢包', start: true });
        expect(rows[2].reached).toEqual({ at: 2000, fact: '隔天主動約了下一次', start: false });
        expect(rows[3].reached?.fact).toBe('有別的邀約還是先來找他');
        expect(rows[4].reached).toBeUndefined();
        expect(rows[3].cap).toBe(40);
        expect(nextStageRow(rows)?.stage).toBe(5);
    });

    it('手動改下來又升回去：同一階照最近那次；比現在高的不帶依據', () => {
        const log: AffinityStageMark[] = [
            { stage: 3, fact: '起點', at: 1 },
            { stage: 4, fact: '第一次', at: 2, eventId: 'a' },
            { stage: 5, fact: '磨合過', at: 3, eventId: 'b' },
            { stage: 3, fact: '手動調整', at: 4, eventId: 'm' },
            { stage: 4, fact: '第二次', at: 5, eventId: 'c' },
        ];
        const rows = stageGuideRows({ stage: 4, difficulty: 'normal', stageLog: log });
        expect(rows[3].reached).toEqual({ at: 5, fact: '第二次', start: false });
        expect(rows[2].reached).toEqual({ at: 4, fact: '手動調整', start: false });
        expect(rows[4].status).toBe('next');
        expect(rows[4].reached).toBeUndefined();
    });

    it('最高階：沒有下一階', () => {
        const rows = stageGuideRows({ stage: 8, difficulty: 'easy' });
        expect(rows[7].status).toBe('current');
        expect(nextStageRow(rows)).toBeNull();
    });
});

describe('被這一階的上限擋住', () => {
    it('看法超過上限、好感停在上限才算', () => {
        expect(cappedByStage({ stage: 4, difficulty: 'normal', actual: 45, weighted: 60 })).toBe(45);
        expect(cappedByStage({ stage: 4, difficulty: 'normal', actual: 40, weighted: 44 })).toBeNull();
        // 好感還沒碰到上限（被單次上限擋住的）不算
        expect(cappedByStage({ stage: 4, difficulty: 'normal', actual: 30, weighted: 60 })).toBeNull();
    });
});

describe('說明裡的數字跟引擎一致', () => {
    it('單次上限、重複打折、一天合計、總閘', () => {
        expect(stepCapText()).toBe('更容易 5、一般 3、更困難 1.5、地獄難 0.8');
        expect(repeatText()).toBe('第 2 次只算 5 成、第 3 次只算 2 成、第 4 次起不算');
        expect(cappedTagsText()).toBe('禮物、讚美、討好');
        expect(gateText('normal')).toMatchObject({ gated: false, who: '更困難、地獄難' });
        expect(gateText('hard')).toEqual({ gated: true, who: '更困難、地獄難', turn: '2.25', scene: '4.5', day: '4.5' });
        expect(gateText('hell')).toMatchObject({ turn: '1.2', scene: '2.4', day: '2.4' });
        expect(GUIDE_NUMBERS).toEqual({ negCap: 10, cappedDaily: 3, repairPercent: 70, apologyDays: 7, apologyBudget: 2 });
    });

    it('重複打折就是引擎照著算的那份', () => {
        const at = 10 * DAY;
        const prior = (n: number): PriorFact[] => Array.from({ length: n }, (_, i) => ({
            kind: 'fact', at: at - (i + 1) * 60_000, tag: 'sincere', applied: [{ key: 'trust', level: 'clear', dir: 1, amount: 4 }],
        } as PriorFact));
        expect(farmPlan('sincere', at, prior(0)).factor).toBe(1);
        expect(farmPlan('sincere', at, prior(1)).factor).toBe(0.5);
        expect(farmPlan('sincere', at, prior(2)).factor).toBe(0.2);
        expect(farmPlan('sincere', at, prior(3)).factor).toBe(0);
        // 隔一天就不算重複
        expect(farmPlan('sincere', at, [{ ...prior(1)[0], at: at - DAY - 1 }]).factor).toBe(1);
    });

    it('道歉：一週內第一次最多加 2、第二次不加、第三次扣信任', () => {
        const at = 30 * DAY;
        const apo = (ago: number) => ({ kind: 'fact', at: at - ago, tag: 'apology', applied: [] } as PriorFact);
        expect(farmPlan('apology', at, [])).toEqual({ factor: 1, positiveBudget: 2 });
        expect(farmPlan('apology', at, [apo(DAY)]).factor).toBe(0);
        expect(farmPlan('apology', at, [apo(DAY), apo(2 * DAY)]).forced?.key).toBe('trust');
        expect(farmPlan('apology', at, [apo(8 * DAY)])).toEqual({ factor: 1, positiveBudget: 2 });
    });
});
