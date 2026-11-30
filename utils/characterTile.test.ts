import { describe, expect, it } from 'vitest';
import { fallbackGradient, looksLikeImage, nameFontCqw, tileImage } from './characterTile';

describe('卡面用哪張圖', () => {
    it('卡面圖 > 頭像；emoji、空的不算圖', () => {
        expect(tileImage({ avatar: 'blobref:a', cardImage: 'blobref:c', cardImageFrame: { x: 0.2, y: 0.3, zoom: 2 } } as any))
            .toEqual({ url: 'blobref:c', frame: { x: 0.2, y: 0.3, zoom: 2 }, source: 'card' });
        expect(tileImage({ avatar: 'https://x/y.png' } as any)).toMatchObject({ url: 'https://x/y.png', source: 'avatar', frame: { x: 0.5, y: 0.5, zoom: 1 } });
        expect(tileImage({ avatar: '🦊' } as any)).toBeNull();
        expect(tileImage({ avatar: '' } as any)).toBeNull();
        expect(looksLikeImage('assets/sully.png')).toBe(true);
        expect(looksLikeImage('data:image/png;base64,xx')).toBe(true);
    });

    it('壞掉的取景回預設、超出範圍的夾回來', () => {
        expect(tileImage({ avatar: 'blobref:a', avatarCardFrame: { x: 9, y: -1, zoom: 99 } } as any)!.frame).toEqual({ x: 1, y: 0, zoom: 4 });
    });
});

describe('名字的字級', () => {
    it('短的中文名大、長的縮小，超過 6 個字分兩行', () => {
        const three = nameFontCqw('沈雅如');
        const five = nameFontCqw('歐陽靜如雪');
        expect(three).toBe(19);
        expect(five).toBeLessThan(three);
        expect(nameFontCqw('一二三四五六七八九十甲乙')).toBeCloseTo(86 / 6, 1);
    });

    it('英文照單字換行：最長那個字要放得下一行，不從字中間切開', () => {
        // Richard Sterling：最長的字 8 個字母 → 8×0.6＝4.8 個字寬
        expect(nameFontCqw('Richard Sterling')).toBeCloseTo(86 / Math.max(8 * 0.6, (7 * 0.6 + 0.3 + 8 * 0.6) / 2), 1);
        // 一個很長的單字也縮到放得下
        expect(nameFontCqw('Maximilianus')).toBeCloseTo(86 / (12 * 0.6), 1);
        // 再長也不小於下限
        expect(nameFontCqw('Supercalifragilisticexpialidocious')).toBe(9);
    });
});

describe('沒圖的漸層', () => {
    it('同一個名字每次一樣', () => {
        expect(fallbackGradient('沈硯')).toBe(fallbackGradient('沈硯'));
        expect(fallbackGradient('沈硯')).toMatch(/^linear-gradient/);
    });
});
