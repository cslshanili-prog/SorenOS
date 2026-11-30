import { describe, expect, it } from 'vitest';
import { groupParts, historySources, inspectWorldbookRows, lastRealCall, roughTokens, summarizeChatInsight, summarizeScheduleInsight, tokenRatioFor } from './contextInsight';
import type { MountedWorldbook } from '../types';

const book = (over: Partial<MountedWorldbook>): MountedWorldbook => ({ id: over.id || 'b', title: over.title || '條目', content: '內容內容', ...over });

describe('世界書逐條', () => {
    it('常駐、觸發、等關鍵詞、看機率、停用、空的、巨集', () => {
        const rows = inspectWorldbookRows([
            book({ id: 'c', constant: true }),
            book({ id: 't', key: ['極光'] }),
            book({ id: 'w', key: ['京都'] }),
            book({ id: 'p', key: ['極光'], useProbability: true, probability: 40 }),
            book({ id: 'd', constant: true, disable: true }),
            book({ id: 'e', constant: true, content: '  ' }),
            book({ id: 'o', constant: true, position: 7 }),
            book({ id: 'g', constant: true, content: '{{char}}和{{user}}' }),
        ], [{ role: 'user', content: '昨天看到極光了' }], '悠真', 'Liora', new Set(['g']));
        const by = Object.fromEntries(rows.map(r => [r.id, r]));
        expect(by.c.status).toBe('constant');
        expect(by.t.status).toBe('triggered');
        expect(by.w.status).toBe('waiting');
        expect(by.p).toMatchObject({ status: 'chance', probability: 40, counted: false });
        expect(by.d.status).toBe('disabled');
        expect(by.e.status).toBe('empty');
        expect(by.o.status).toBe('outlet');
        expect(by.g).toMatchObject({ chars: '悠真和Liora'.length, global: true, counted: true });
        expect(rows.filter(r => r.counted).map(r => r.id)).toEqual(['c', 't', 'g']);
    });
});

describe('分類', () => {
    it('空段不列，對不上的字數放其他，大的在前', () => {
        const groups = groupParts([
            { group: 'character', key: 'a', label: '人設', text: '一二三' },
            { group: 'character', key: 'b', label: '空', text: '' },
            { group: 'history', key: 'h', label: '聊天', text: '', chars: 10 },
        ], 20);
        expect(groups.map(g => [g.key, g.chars])).toEqual([['history', 10], ['other', 7], ['character', 3]]);
        expect(groups.find(g => g.key === 'character')!.parts).toHaveLength(1);
    });

    it('私聊：各段加起來＝總數，深度世界書從聊天記錄裡分出來', () => {
        const core = { identity: '身'.repeat(100), worldbookBeforeCharacter: '書'.repeat(50) } as any;
        const segments = { charWorld: '身'.repeat(100) + '書'.repeat(50), relationship: '', interact: '互'.repeat(20), lifeContext: '', format: '格'.repeat(30), talk: '', emoji: '', quote: '', actions: '', voice: '', live: '時'.repeat(10), expression: '', anchor: '收'.repeat(5) } as any;
        const history = [{ content: '你好'.repeat(20) }, { content: '深'.repeat(15) }];
        const system = core.identity + core.worldbookBeforeCharacter + segments.interact + segments.format;
        const tail = segments.live + segments.anchor;
        const insight = summarizeChatInsight({
            fullMessages: [{ content: system }, ...history, { content: tail }],
            core, segments, modesBlock: '', liveExtras: '', bondLock: '',
            historyMessages: history,
            worldbook: [{ id: 'd', title: '深度', chars: 15, status: 'constant', counted: true, position: 4, global: false }],
            history: { count: 1, mode: 'adaptive', hwm: 0 },
            rawHistory: [{ content: '你好'.repeat(20), metadata: undefined } as any],
        });
        expect(insight.total).toBe(system.length + 40 + 15 + tail.length);
        expect(insight.groups.reduce((n, g) => n + g.chars, 0)).toBe(insight.total);
        expect(insight.groups.find(g => g.key === 'other')).toBeUndefined();
        expect(insight.history.chars).toBe(40);
        expect(insight.groups.find(g => g.key === 'worldbook')!.chars).toBe(65);
    });

    it('日程：說明＝總數扣掉角色、聊天、這天的事', () => {
        const core = { identity: '身'.repeat(100) } as any;
        const prompt = `${core.identity}\n## 最近的聊天記錄\n聊聊聊${'約'.repeat(10)}排日程的說明`;
        const insight = summarizeScheduleInsight({
            prompt, core, chatHistoryBlock: '\n## 最近的聊天記錄\n聊聊聊', extra: '約'.repeat(10), worldbook: [],
            history: { count: 3, mode: 'manual', hwm: 0 }, rawHistory: [],
        });
        expect(insight.groups.reduce((n, g) => n + g.chars, 0)).toBe(prompt.length);
        expect(insight.groups.find(g => g.key === 'task')!.parts.map(p => p.label)).toContain('排日程的說明與輸出格式');
    });
});

describe('聊天記錄來源', () => {
    it('照原文比例分攤', () => {
        const rows = historySources([
            { content: '一二三四五六', metadata: undefined },
            { content: '一二', metadata: { source: 'date' } },
        ] as any, 80);
        expect(rows).toEqual([{ label: '私聊', count: 1, chars: 60 }, { label: '見面', count: 1, chars: 20 }]);
    });
});

describe('token 比例', () => {
    const call = (model: string, tokens: number, chars: number, ts: number, extra = {}) => ({ timestamp: ts, ok: true, model, promptTokens: tokens, promptBreakdown: [{ chars }], ...extra });
    it('同一個模型最近幾筆的中位數，太短的不算', () => {
        const r = tokenRatioFor('claude', [
            call('claude', 7000, 10000, 1), call('claude', 7200, 10000, 2), call('claude', 9000, 10000, 3),
            call('claude', 900, 1000, 4), call('gemini', 4000, 10000, 5), { ...call('claude', 1, 10000, 6), ok: false },
        ]);
        expect(r).toEqual({ model: 'claude', ratio: 0.72, samples: 3 });
        expect(tokenRatioFor('沒用過', [])).toBeNull();
    });

    it('粗估：英數四字一 token、其他一字一 token', () => {
        expect(roughTokens('abcd你好')).toBe(3);
    });

    it('上一次真的送出去的：照角色和用途找最新一筆', () => {
        const calls = [
            call('m', 1, 3000, 1, { charId: 'a', purpose: '聊天回覆' }),
            call('m', 1, 3000, 5, { charId: 'a', purpose: '生成當日日程（備援）' }),
            call('m', 1, 3000, 9, { charId: 'b', purpose: '聊天回覆' }),
        ];
        expect(lastRealCall(calls, 'a', 'chat')!.timestamp).toBe(1);
        expect(lastRealCall(calls, 'a', 'schedule')!.timestamp).toBe(5);
    });
});
