import { describe, expect, it } from 'vitest';
import type { PhoneEvidence } from '../types';
import { buildPhoneMemoInstruction, phoneMemoLook, phoneMemosOf, splitPhoneMemos } from './phoneMemo';

const memo = (id: string, timestamp: number, detail = '雨還在下。', type = 'social'): PhoneEvidence =>
    ({ id, type, title: `第${id}張`, detail, timestamp });

describe('查手機的小紙條', () => {
    it('只挑小紙條、新的在前，以前那種朋友圈記錄也算', () => {
        const records = [memo('1', 1), memo('2', 9, '打給媽', 'call'), memo('3', 5)];
        expect(phoneMemosOf(records).map(r => r.id)).toEqual(['3', '1']);
        expect(records.map(r => r.id)).toEqual(['1', '2', '3']);
    });

    it('任務說明寫的是寫給自己的心情，帶三格格式；沒留過就沒有「已經留過」那段', () => {
        const text = buildPhoneMemoInstruction('阿離', []);
        expect(text).toContain('寫給自己看');
        expect(text).toContain('「阿離」');
        for (const key of ['"title"', '"value"', '"detail"']) expect(text).toContain(key);
        expect(text).not.toContain('已經留過的紙條');
    });

    it('留過的帶最近 12 張，寫成一行', () => {
        const past = Array.from({ length: 15 }, (_, i) => memo(String(i), i, `第一行\n第二行 ${i}`));
        const text = buildPhoneMemoInstruction('阿離', past);
        const lines = text.split('### 已經留過的紙條\n')[1].split('\n').filter(l => l.startsWith('- '));
        expect(lines).toHaveLength(12);
        expect(lines[0]).toBe('- 第14張：第一行 第二行 14');
        expect(text).not.toContain('第2張');
    });

    it('同一張紙每次長一樣，角度只歪一點點', () => {
        expect(phoneMemoLook('rec-1-0.5')).toEqual(phoneMemoLook('rec-1-0.5'));
        for (let i = 0; i < 50; i++) expect(Math.abs(phoneMemoLook(`rec-${i}`).tilt)).toBeLessThanOrEqual(1.5);
    });

    it('兩欄往比較短的那欄貼，一張不漏', () => {
        const [left, right] = splitPhoneMemos([memo('長', 4, '很長的一段話'.repeat(20)), memo('a', 3), memo('b', 2), memo('c', 1)]);
        expect(left.map(r => r.id)).toEqual(['長']);
        expect(right.map(r => r.id)).toEqual(['a', 'b', 'c']);
    });
});
