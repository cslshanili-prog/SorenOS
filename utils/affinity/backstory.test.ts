/**
 * 建檔：材料裡寫明的前史也算共同經歷（2026-12-15，Liora：A 的大學好友、A 無條件投資他開公司，
 * 因為兩人沒在 App 裡聊過被估成①、六維個位數；A 跟爸爸沒互動過，爸爸只給物質，六維全負連牽掛也負）。
 */
import { describe, expect, it } from 'vitest';
import {
    anomalyReason, backstoryQuoteHolds, estimateEvidence, fitEstimateToEvidence, mixedFeelingsReason, pairHasBackstory,
} from './engine';
import { buildAffinityEstimatePrompt, parseAffinityEstimate } from './prompt';

const persona = '沈硯，三十二歲，沈氏集團繼承人。大學時跟周敘是室友，是他少數真正信任的人；周敘創業時，他二話不說投了第一筆錢。'
    + '父親沈立言只提供物質，從沒出席過他的任何一場比賽。';

describe('照抄的前史要真的在材料裡', () => {
    it('整句找得到、小改幾個字也認得；找不到、太短都不算', () => {
        expect(backstoryQuoteHolds('周敘創業時，他二話不說投了第一筆錢。', persona)).toBe(true);
        expect(backstoryQuoteHolds('周敘創業時 他二話不說投了第一筆錢', persona)).toBe(true);
        // 模型改了後半句：前半段 8 字以上原文找得到就算
        expect(backstoryQuoteHolds('大學時跟周敘是室友，兩人無話不談', persona)).toBe(true);
        expect(backstoryQuoteHolds('兩人一起出生入死過很多次', persona)).toBe(false);
        expect(backstoryQuoteHolds('室友', persona)).toBe(false);
        expect(backstoryQuoteHolds(undefined, persona)).toBe(false);
    });

    it('要講兩人之間：提到對方、或有稱謂關係的字；只寫個性的不算（12-14 Julian 那種不能從人設長出來）', () => {
        const names = ['周敘', '阿敘'];
        expect(backstoryQuoteHolds('周敘創業時，他二話不說投了第一筆錢。', persona, names)).toBe(true);
        expect(backstoryQuoteHolds('沈硯，三十二歲，沈氏集團繼承人。', persona, names)).toBe(false);
        // 沒點名，但寫的是父子
        expect(backstoryQuoteHolds('父親沈立言只提供物質', persona, ['沈立言'])).toBe(true);
        expect(backstoryQuoteHolds('只提供物質，從沒出席過他的任何一場比賽', persona, ['爸'])).toBe(false);
        const julian = 'Julian 是溫柔的鋼琴家，習慣半夜練琴。';
        expect(backstoryQuoteHolds('Julian 是溫柔的鋼琴家，習慣半夜練琴。', julian, ['Lily'])).toBe(false);
        // 單字的女、兒不拿來認（「獨立的女性」不是一段關係）
        const her = '她是個獨立的女性，習慣一個人把事情扛下來。';
        expect(backstoryQuoteHolds('她是個獨立的女性，習慣一個人把事情扛下來。', her, ['Lily'])).toBe(false);
    });

    it('有照抄到前史：不照聊天的量限制；沒有就照舊擋', () => {
        const none = estimateEvidence({ times: [] });
        const est = { stage: 5, dims: { admire: 60, ease: 55, values: 50, understood: 50, trust: 70, care: 65 } };
        expect(anomalyReason(est, none)).toMatch(/最多①/);
        expect(anomalyReason(est, { ...none, backstory: true })).toBeNull();
        // 收的時候也照有前史收：階段、六維都留著
        const kept = fitEstimateToEvidence(est, { ...none, backstory: true });
        expect(kept.stage).toBe(5);
        expect(kept.dims.trust).toBe(70);
    });
});

describe('角色之間：人設直接提到對方就算有前史', () => {
    const zhou = { id: 'c-zhou', name: '周敘', aliases: ['阿敘'] };
    it('名字、別名、關係欄都算；只看自己這邊', () => {
        expect(pairHasBackstory({ systemPrompt: persona }, zhou)).toBe(true);
        expect(pairHasBackstory({ systemPrompt: '他常提起阿敘。' }, zhou)).toBe(true);
        expect(pairHasBackstory({ systemPrompt: '', relationships: [{ targetId: 'c-zhou', description: '大學室友' } as any] }, zhou)).toBe(true);
        expect(pairHasBackstory({ systemPrompt: '一個人住。' }, zhou)).toBe(false);
        // 一個字的名字不拿來認，太容易誤中
        expect(pairHasBackstory({ systemPrompt: '他安靜地坐著。' }, { id: 'x', name: '安' })).toBe(false);
    });
});

describe('第二眼：有前史卻六維全負、連牽掛也負', () => {
    const allNeg = { dims: { admire: -10, ease: -30, values: -20, understood: -40, trust: -25, care: -15 } };
    it('有前史才看；care 不負、或有任何一面不負就不看', () => {
        expect(mixedFeelingsReason(allNeg, { messages: 0, occasions: 0, memories: 0, backstory: true })).toMatch(/在乎不等於喜歡/);
        expect(mixedFeelingsReason(allNeg, { messages: 0, occasions: 0, memories: 0 })).toBeNull();
        expect(mixedFeelingsReason({ dims: { ...allNeg.dims, care: 40 } }, { messages: 0, occasions: 0, memories: 0, backstory: true })).toBeNull();
        expect(mixedFeelingsReason({ dims: { ...allNeg.dims, admire: 5 } }, { messages: 0, occasions: 0, memories: 0, backstory: true })).toBeNull();
        expect(mixedFeelingsReason({ dims: { care: -10, trust: null } }, { messages: 0, occasions: 0, memories: 0, backstory: true })).toBeNull();
    });
});

describe('提示詞與解析', () => {
    const input = { charName: '沈硯', otherName: '周敘', context: persona, memories: '', history: '', oldHints: [] };
    it('寫明的前史也算；六維分開判、家人的牽掛很少負；要照抄 backstory', () => {
        const p = buildAffinityEstimatePrompt({ ...input, evidence: estimateEvidence({ times: [] }) });
        expect(p).toContain('寫明的沈硯跟周敘之間的前史');
        expect(p).toContain('什麼都沒有才是①');
        expect(p).toContain('在乎不等於喜歡');
        expect(p).toContain('care（情感牽掛）很少是負的');
        expect(p).toContain('"backstory"');
        // 不知道有沒有前史：照量限制那句留著，但只限「材料沒寫明」
        expect(p).toContain('材料沒寫明前史的話');
        const known = buildAffinityEstimatePrompt({ ...input, evidence: estimateEvidence({ times: [], backstory: true }) });
        expect(known).not.toContain('材料沒寫明前史的話');
        const fixed = buildAffinityEstimatePrompt({ ...input, evidence: estimateEvidence({ times: [] }), setupStart: { stage: 5, reason: '大學室友' } });
        expect(fixed).toContain('跟這一階相稱');
        expect(fixed).not.toContain('不要因為階段就往高寫');
    });
    it('解析帶回 backstory', () => {
        const est = parseAffinityEstimate({ backstory: '  周敘創業時，他二話不說投了第一筆錢。 ', stage: 5, dims: { trust: 70 } });
        expect(est?.backstory).toBe('周敘創業時，他二話不說投了第一筆錢。');
        expect(parseAffinityEstimate({ stage: 2, dims: {} })?.backstory).toBeUndefined();
    });
});
