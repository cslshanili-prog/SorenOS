import { describe, expect, it } from 'vitest';
import { ENTRY_NAME_FIT, PEEK_NAME_FIT, entryNameStyle, fitNameOneLine, nameEms, peekNameStyle } from './nameFit';

describe('nameEms', () => {
    it('全形字一個字寬、拉丁字母比較窄、大寫顯示比較寬', () => {
        expect(nameEms('沈言', 0)).toBe(2);
        expect(nameEms('ab', 0)).toBeCloseTo(1.2);
        expect(nameEms('ab', 0, true)).toBeCloseTo(1.44);
        expect(nameEms('Ab', 0)).toBeCloseTo(1.32);
        expect(nameEms('a b', 0)).toBeCloseTo(1.5);
    });
    it('每個字後面加一份字距，再加置中補的那一份', () => {
        expect(nameEms('沈言', 0.5)).toBeCloseTo(2 + 3 * 0.5);
    });
    it('空名字不會變成零寬', () => {
        expect(nameEms('  ', 0)).toBe(1);
    });
});

describe('fitNameOneLine', () => {
    it('短名字放得下：字級比原本的上限大，畫面照原本的', () => {
        expect(fitNameOneLine('沈言', ENTRY_NAME_FIT).cqw).toBeGreaterThan(5.5);
        // 截圖裡的兩個英文名，入口照原本的字級排一行
        expect(fitNameOneLine('Celeste Moreau', ENTRY_NAME_FIT).cqw).toBeGreaterThan(5.5);
        expect(fitNameOneLine('Julian Sterling', ENTRY_NAME_FIT).spacing).toBe(0.22);
    });
    it('長名字縮小但字距照舊；再長才收緊字距', () => {
        const long = fitNameOneLine('Alexander Montgomery', ENTRY_NAME_FIT);
        expect(long.spacing).toBe(0.22);
        expect(long.cqw).toBeLessThan(5.5);
        const veryLong = fitNameOneLine('Alexander Montgomery-Whitfield III', ENTRY_NAME_FIT);
        expect(veryLong.spacing).toBe(0.1);
        // 收緊之後排得下：算回去不超過能用的寬度
        expect(veryLong.cqw * nameEms('Alexander Montgomery-Whitfield III', 0.1)).toBeLessThanOrEqual(ENTRY_NAME_FIT.width);
    });
    it('感知頁的大寫名字：JULIAN STERLING 縮到一行放得下、字距照舊', () => {
        const fit = fitNameOneLine('Julian Sterling', PEEK_NAME_FIT);
        expect(fit.spacing).toBe(0.3);
        expect(fit.cqw * nameEms('Julian Sterling', 0.3, true)).toBeLessThanOrEqual(PEEK_NAME_FIT.width);
        // 中文名字短，照原本 36px
        expect(fitNameOneLine('沈言', PEEK_NAME_FIT).cqw).toBeGreaterThan(9);
    });
});

describe('畫面用的樣式', () => {
    it('入口：夾在原本的字級和 13px 之間，字距和縮排一樣', () => {
        const s = entryNameStyle('Celeste Moreau');
        expect(s.fontSize).toMatch(/^max\(13px, min\(clamp\(19px, 5\.5cqw, 29px\), [\d.]+cqw\)\)$/);
        expect(s.letterSpacing).toBe(s.textIndent);
    });
    it('感知頁：夾在 36px 和 15px 之間', () => {
        expect(peekNameStyle('Julian Sterling').fontSize).toMatch(/^max\(15px, min\(2\.25rem, [\d.]+cqw\)\)$/);
    });
});
