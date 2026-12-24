/**
 * 各階段怎樣算（2026-12-24，網友回報一對一的線卡在③：模型把④的「有選擇時」讀成要有第三個人）。
 * 評估只帶下一階那一句、建檔八階都帶（①除外）、說明頁讀同一份。
 */
import { describe, expect, it } from 'vitest';
import { GENERAL_WEIGHTS, STAGE_EVIDENCE, STAGE_NAMES, STAGE_RULES, buildSnapshot, stageEvidenceText } from './engine';
import { buildAffinityEstimatePrompt, buildAffinityEvalSection } from './prompt';
import { stageGuideRows } from './stageGuide';

const snapAt = (stage: number) => buildSnapshot({ stage, difficulty: 'normal', weights: GENERAL_WEIGHTS, dims: { admire: 20, ease: 20, values: 10, understood: 10, trust: 5, care: 10 } });
const evalAt = (stage: number) => buildAffinityEvalSection({ state: snapAt(stage), charName: 'Julian', otherName: '小星', recent: [] });

describe('第④階不要第三個人', () => {
    it('條件那句不再寫「有選擇時」，怎樣算寫明不用第三個人、朋友家人也走得通', () => {
        expect(STAGE_RULES[4]).not.toContain('有選擇');
        expect(STAGE_RULES[4]).toContain('主動回來找對方');
        expect(STAGE_EVIDENCE[4].yes).toContain('不用有第三個人');
        expect(STAGE_EVIDENCE[4].yes).toContain('不是比誰更重要');
        expect(STAGE_EVIDENCE[4].no).toContain('被找了才回');
    });

    it('八階都有「怎樣算」，①只有第一印象、沒有「不算」；②以後兩句都有', () => {
        expect(STAGE_EVIDENCE).toHaveLength(STAGE_NAMES.length);
        expect(STAGE_EVIDENCE[1].yes).toBeTruthy();
        expect(STAGE_EVIDENCE[1].no).toBe('');
        for (let n = 2; n <= 8; n++) {
            expect(STAGE_EVIDENCE[n].yes, `第 ${n} 階`).toBeTruthy();
            expect(STAGE_EVIDENCE[n].no, `第 ${n} 階`).toBeTruthy();
            expect(stageEvidenceText(n)).toBe(`怎樣算：${STAGE_EVIDENCE[n].yes}。不算：${STAGE_EVIDENCE[n].no}。`);
        }
        expect(stageEvidenceText(0)).toBe('');
        expect(stageEvidenceText(9)).toBe('');
    });

    it('⑦寫明兩個人之間的分歧與和好也算，不用世界大事', () => {
        expect(STAGE_EVIDENCE[7].yes).toContain('不用有世界大事');
    });
});

describe('評估段只帶下一階那一句', () => {
    it('在③：stageUp 那條後面接④的怎樣算，別階的不帶', () => {
        const text = evalAt(3);
        expect(text).toContain(`- 下一階${stageEvidenceText(4)}`);
        expect(text).toContain('不用有第三個人');
        expect(text).not.toContain(STAGE_EVIDENCE[5].yes);
        expect(text).not.toContain(STAGE_EVIDENCE[3].yes);
        // 條件那句跟著改
        expect(text).toContain(`④穩定偏好：${STAGE_RULES[4]}`);
        expect(text).not.toContain('有選擇時');
    });

    it('在①：帶②的；在⑧：已經最高，沒有下一階那句', () => {
        expect(evalAt(1)).toContain(`- 下一階${stageEvidenceText(2)}`);
        expect(evalAt(8)).not.toContain('- 下一階怎樣算');
    });
});

describe('建檔八階都帶怎樣算', () => {
    it('②～⑧每階的條件底下一行怎樣算，①不帶', () => {
        const p = buildAffinityEstimatePrompt({ charName: 'Julian', otherName: 'Lily', context: '', memories: '', history: '', oldHints: [] });
        for (let n = 2; n <= 8; n++) expect(p, `第 ${n} 階`).toContain(`${STAGE_RULES[n]}\n  ${stageEvidenceText(n)}`);
        expect(p).toContain(`①${STAGE_NAMES[1]}：${STAGE_RULES[1]}\n②`);
    });
});

describe('說明頁讀同一份', () => {
    it('每一列帶 evidence，跟引擎一樣', () => {
        const rows = stageGuideRows({ stage: 3, difficulty: 'normal' });
        for (const r of rows) expect(r.evidence).toEqual(STAGE_EVIDENCE[r.stage]);
        expect(rows[3].rule).toBe(STAGE_RULES[4]);
    });
});
