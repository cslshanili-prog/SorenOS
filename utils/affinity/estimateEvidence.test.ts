import { describe, expect, it } from 'vitest';
import {
    anomalyReason, countOccasions, estimateEvidence, evidenceLimits, fitEstimateToEvidence,
} from './engine';
import { buildAffinityEstimatePrompt } from './prompt';

const H = 3600_000;
const base = Date.UTC(2026, 11, 14, 12);
// Julian：聊過一個晚上（20 則，間隔幾分鐘）
const oneEvening = Array.from({ length: 20 }, (_, i) => base + i * 5 * 60_000);
const julianDims = { admire: 72, ease: 68, values: 75, understood: 58, trust: 45, care: 51 };

describe('建檔照相處的量檢查（2026-12-14）', () => {
    it('照 3 小時空檔切段', () => {
        expect(countOccasions([])).toBe(0);
        expect(countOccasions(oneEvening)).toBe(1);
        expect(countOccasions([base, base + 4 * H, base + 4.5 * H, base + 30 * H])).toBe(3);
    });

    it('相處量：訊息不到 4 則不算一段；更早還有訊息多算一段；記憶照日子', () => {
        expect(estimateEvidence({ times: [base, base + 1] }).occasions).toBe(0);
        expect(estimateEvidence({ times: oneEvening }).occasions).toBe(1);
        expect(estimateEvidence({ times: oneEvening, totalMessages: 300 }).occasions).toBe(2);
        expect(estimateEvidence({ times: oneEvening, memoryDates: ['2026-12-01', '2026-12-02', '2026-12-02', '2026-12-05'] }).occasions).toBe(3);
    });

    it('Julian：只聊過一個晚上，估成④、六維五六十 → 擋下來', () => {
        const ev = estimateEvidence({ times: oneEvening });
        expect(anomalyReason({ stage: 4, dims: julianDims }, ev)).toMatch(/最多②/);
        expect(anomalyReason({ stage: 2, dims: julianDims }, ev)).toMatch(/超過 50|平均/);
        expect(anomalyReason({ stage: 2, dims: { admire: 20, ease: 15, values: 10, understood: null, trust: 0, care: null } }, ev)).toBeNull();
    });

    it('用戶指定③：階段不檢查，六維照「兩段相處」檢查，Julian 的數字還是太高', () => {
        const ev = estimateEvidence({ times: oneEvening });
        expect(evidenceLimits(ev, 3)).toMatchObject({ maxStage: 3, avgCap: 45 });
        expect(anomalyReason({ stage: 3, dims: julianDims }, ev, 3)).toMatch(/平均卻有 62|超過 65/);
        expect(anomalyReason({ stage: 3, dims: { admire: 40, ease: 30, values: 35, understood: 20, trust: 10, care: 15 } }, ev, 3)).toBeNull();
        // 指定⑤以上＝有長的前史，不照量限制
        expect(anomalyReason({ stage: 6, dims: julianDims }, ev, 6)).toBeNull();
    });

    it('相處太少，吸引力／性慾／戀愛意願都很高也擋', () => {
        const ev = estimateEvidence({ times: oneEvening });
        const dims = { admire: 10, ease: 5 };
        expect(anomalyReason({ stage: 1, dims, indicators: { attraction: 88, desire: 85 } }, ev)).toMatch(/吸引力/);
        expect(anomalyReason({ stage: 1, dims, indicators: { attraction: 88, curiosity: 90 } }, ev)).toBeNull();
        expect(anomalyReason({ stage: 1, dims, indicators: { romance: 75 } }, ev)).toMatch(/戀愛意願/);
    });

    it('角色之間有寫明的前史：不照量限制，只擋全滿', () => {
        const ev = estimateEvidence({ times: [], backstory: true });
        expect(anomalyReason({ stage: 6, dims: julianDims }, ev)).toBeNull();
        expect(anomalyReason({ stage: 3, dims: { admire: 90, ease: 90, values: 90, understood: 90, trust: 90, care: 90 } }, ev)).toBeTruthy();
    });

    it('舊的說法（boolean）照舊', () => {
        expect(anomalyReason({ stage: 4, dims: { admire: 50 } }, true)).toBeNull();
        expect(anomalyReason({ stage: 3, dims: {} }, false)).toBeTruthy();
    });

    it('重估還是不對：照量往下收（指定的階段不動、平均壓到上限、指標收）', () => {
        const ev = estimateEvidence({ times: oneEvening });
        const fit = fitEstimateToEvidence({ stage: 4, dims: julianDims, indicators: { attraction: 88, desire: 85, curiosity: 90 } }, ev);
        expect(fit.stage).toBe(2);
        const vals = Object.values(fit.dims).filter((v): v is number => typeof v === 'number');
        expect(Math.max(...vals)).toBeLessThanOrEqual(50);
        expect(vals.reduce((a, b) => a + b, 0) / vals.length).toBeLessThanOrEqual(30.1);
        expect(fit.indicators).toEqual({ attraction: 70, desire: 60, curiosity: 90 });
        expect(anomalyReason(fit, ev)).toBeNull();

        const fixed = fitEstimateToEvidence({ stage: 3, dims: julianDims }, ev, 3);
        expect(fixed.stage).toBe(3);
        expect(anomalyReason(fixed, ev, 3)).toBeNull();
        // 負的不往上拉
        const neg = fitEstimateToEvidence({ stage: 1, dims: { admire: 60, trust: -30 } }, estimateEvidence({ times: [] }));
        expect(neg.dims.trust).toBe(-30);
    });

    it('提示詞寫出實際相處的量；指定階段時改說「六維照依據」；沒給量時一字不差', () => {
        const ev = estimateEvidence({ times: oneEvening, memoryDates: ['2026-12-14'] });
        const input = { charName: 'Julian', otherName: 'Lily', context: '', memories: '', history: '', oldHints: [] };
        const p = buildAffinityEstimatePrompt({ ...input, evidence: ev });
        expect(p).toContain('Julian和Lily在這裡留下的相處紀錄：20 則訊息、大約 1 段不同時間的相處、1 條記憶／摘要。');
        expect(p).toContain('只相處過一段的最多②');
        expect(p).toContain('感情迴避');
        const fixed = buildAffinityEstimatePrompt({ ...input, evidence: ev, setupStart: { stage: 3, reason: '派對上認識過' } });
        expect(fixed).toContain('階段是用戶給的');
        expect(fixed).not.toContain('只相處過一段的最多②');
        expect(buildAffinityEstimatePrompt(input)).not.toContain('留下的相處紀錄');
    });
});
