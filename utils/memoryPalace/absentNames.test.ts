/**
 * 角色之間的記憶寫「誰不在場」：照角色認識的你的名字，不寫「用戶」（2026-12-28，網友對「用戶」兩個字反感）。
 * 新寫的照名字存；以前存的「用戶不在場」只在顯示與召回時換掉，存的不動。
 */
import { describe, expect, it } from 'vitest';
import type { UserProfile } from '../../types';
import {
    absentNamesText, displayMemoryContent, memorySourceText, pairChatPrefix, pairStoryPrefix,
    resolveMemorySource, stripSourcePrefix,
} from './sourceLabel';
import { knownPersonaNames } from '../chatLine';
import { storyPalaceContent } from '../bond/storyExtract';

const profile = {
    name: 'Liora',
    personas: [
        { id: 'pA', name: '小煦' },
        { id: 'pB', name: '阿晴' },
    ],
} as unknown as UserProfile;

describe('誰不在場那半句', () => {
    it('一個、好幾個、重複、沒有', () => {
        expect(absentNamesText(['Liora'])).toBe('「Liora」不在場');
        expect(absentNamesText(['小煦', '阿晴'])).toBe('「小煦」「阿晴」都不在場');
        expect(absentNamesText(['小煦', ' 小煦 ', ''])).toBe('「小煦」不在場');
        expect(absentNamesText([])).toBe('');
        expect(absentNamesText(undefined)).toBe('');
    });

    it('開頭那句：有名字寫名字，沒名字就不寫這半句（絕不寫「用戶」）', () => {
        expect(pairChatPrefix('小渝', ['Liora'])).toBe('〔這是你跟「小渝」私下聊的，「Liora」不在場〕');
        expect(pairChatPrefix('小渝')).toBe('〔這是你跟「小渝」私下聊的〕');
        expect(pairStoryPrefix('小渝', ['小煦', '阿晴'])).toBe('〔這是你跟「小渝」之間發生的事，「小煦」「阿晴」都不在場〕');
        expect(pairStoryPrefix('小渝')).toBe('〔這是你跟「小渝」之間發生的事〕');
        expect(storyPalaceContent('小渝', ' 吵了一架 ', ['Liora'])).toBe('〔這是你跟「小渝」之間發生的事，「Liora」不在場〕吵了一架');
        expect(storyPalaceContent('小渝', '吵了一架')).not.toContain('用戶');
    });

    it('以前存的「用戶不在場」顯示時換成名字；沒名字拿掉那半句；別的不動', () => {
        expect(displayMemoryContent('〔這是你跟「小渝」私下聊的，用戶不在場〕約了週末', ['Liora']))
            .toBe('〔這是你跟「小渝」私下聊的，「Liora」不在場〕約了週末');
        expect(displayMemoryContent('〔這是你跟「小渝」之間發生的事，用戶不在場〕吵了一架', ['小煦', '阿晴']))
            .toBe('〔這是你跟「小渝」之間發生的事，「小煦」「阿晴」都不在場〕吵了一架');
        expect(displayMemoryContent('〔這是你跟「小渝」私下聊的，用戶不在場〕約了週末'))
            .toBe('〔這是你跟「小渝」私下聊的〕約了週末');
        const plain = '我跟用戶說用戶不在場也沒關係';
        expect(displayMemoryContent(plain, ['Liora'])).toBe(plain);
        expect(displayMemoryContent('〔這是你跟「小渝」私下聊的，「Liora」不在場〕約了週末', ['小煦']))
            .toBe('〔這是你跟「小渝」私下聊的，「Liora」不在場〕約了週末');
        expect(displayMemoryContent('', ['Liora'])).toBe('');
    });

    it('新舊寫法都認得出來源、召回時都拿得掉', () => {
        for (const content of [
            '〔這是你跟「小渝」私下聊的，用戶不在場〕約了週末',
            '〔這是你跟「小渝」私下聊的，「Liora」不在場〕約了週末',
            '〔這是你跟「小渝」私下聊的，「小煦」「阿晴」都不在場〕約了週末',
            '〔這是你跟「小渝」私下聊的〕約了週末',
        ]) {
            expect(resolveMemorySource({ content } as never)).toMatchObject({ kind: 'pair', label: '小渝', inferred: true });
            expect(stripSourcePrefix(content)).toBe('約了週末');
        }
        expect(stripSourcePrefix('〔這是你跟「小渝」之間發生的事，「Liora」不在場〕吵了一架')).toBe('吵了一架');
        expect(memorySourceText({ content: '〔這是你跟「小渝」之間發生的事〕吵了一架' } as never, { absentNames: ['Liora'] }))
            .toBe('和「小渝」的故事（「Liora」不在場）');
        expect(memorySourceText({ content: '〔這是你跟「小渝」私下聊的〕約了' } as never)).toBe('和「小渝」私下聊');
    });
});

describe('角色認識的你叫什麼', () => {
    it('照認識的卡列名字、去重；不認識任何卡就沒有', () => {
        expect(knownPersonaNames(profile, { id: 'c1', knownPersonaKeys: ['pA', 'pB'], primaryPersonaKey: 'pA' })).toEqual(['小煦', '阿晴']);
        expect(knownPersonaNames(profile, { id: 'c1', knownPersonaKeys: ['pA'], primaryPersonaKey: 'pA' })).toEqual(['小煦']);
        expect(knownPersonaNames(profile, { id: 'c1', primaryPersonaKey: 'pB' })).toEqual(['阿晴']);
        expect(knownPersonaNames(profile, { id: 'c1', knownPersonaKeys: ['pA'], knowsNobody: true })).toEqual([]);
        expect(knownPersonaNames(null, { id: 'c1', knownPersonaKeys: ['pA'] })).toEqual([]);
    });

    it('舊角色沒有線欄位：照跟它聊天用的那張（沒指定就是真實身份）', () => {
        expect(knownPersonaNames(profile, { id: 'c1' })).toEqual(['Liora']);
    });

    it('刪掉的卡退回真實身份的名字，兩張都退回時只寫一次', () => {
        expect(knownPersonaNames(profile, { id: 'c1', knownPersonaKeys: ['gone1', 'gone2'] })).toEqual(['Liora']);
    });
});
