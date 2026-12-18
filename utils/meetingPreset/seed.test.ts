import { describe, expect, it } from 'vitest';
import { applyRegexScripts, REGEX_PLACEMENT } from './regex';
import { mixSeed, seededRng } from './seed';
import type { MeetingRegexScript } from './types';

const script = (patch: Partial<MeetingRegexScript>): MeetingRegexScript => ({
    id: 'r1', scriptName: '抽籤', findRegex: '/<抽>/g', replaceString: '{{random::甲::乙::丙::丁::戊::己::庚::辛}}',
    trimStrings: [], placement: [REGEX_PLACEMENT.aiOutput], disabled: false, markdownOnly: true, promptOnly: false,
    runOnEdit: true, substituteRegex: 0, minDepth: null, maxDepth: null, ...patch,
});

const run = (text: string, seed?: number, scripts = [script({})]) => applyRegexScripts(text, scripts, {
    placement: REGEX_PLACEMENT.aiOutput, stage: 'display', depth: 0,
    env: { charName: 'A', userName: 'B', vars: {}, globalVars: {}, ...(seed !== undefined ? { randomSeed: seed } : {}) },
});

describe('見面回覆的亂數種子（plans/date-performance.md 第 6 節）', () => {
    it('同一個種子跑幾次都抽到一樣的：生成中、存檔、列表的卡片不會換內容', () => {
        const text = '<抽> <抽> <抽> <抽>';
        const first = run(text, 12345);
        for (let i = 0; i < 5; i++) expect(run(text, 12345)).toBe(first);
    });

    it('每一個命中各抽各的，寫到一半多了後面的命中，前面那幾個不會變', () => {
        const partial = run('<抽> <抽>', 777);
        const full = run('<抽> <抽> <抽> <抽>', 777);
        expect(full.startsWith(partial)).toBe(true);
    });

    it('不同種子大多抽到不一樣的；沒給種子照舊真亂數', () => {
        const text = Array.from({ length: 12 }, () => '<抽>').join('');
        const outs = new Set([1, 2, 3, 4, 5].map(seed => run(text, seed)));
        expect(outs.size).toBeGreaterThan(1);
        expect(run('沒有標記', undefined)).toBe('沒有標記');
    });

    it('換一條正則（id 不同）就是另一串', () => {
        expect(mixSeed(1, 'r1', 0)).not.toBe(mixSeed(1, 'r2', 0));
        expect(mixSeed(1, 'r1', 0)).not.toBe(mixSeed(1, 'r1', 1));
        const a = seededRng(42); const b = seededRng(42);
        expect([a(), a(), a()]).toEqual([b(), b(), b()]);
    });
});
