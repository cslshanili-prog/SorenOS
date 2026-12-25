import { describe, expect, it } from 'vitest';

import type { Message } from '../../types';
import type { MemoryNode } from './types';
import type { MemoryMemo } from './memos';
import { planExtractionWindows } from './extraction';
import {
    MEMORY_BACKFILL_ITEM_CHARS,
    buildMemoryMemoPrompt, buildRangeMemoPrompt, memoOnlyWritingLines, memoRunErrorText, memoRunResumable,
    memoryBackfillPool, memoryEntryLine, packMemoryBatches, parseMemoryMemos, parseRangeMemos, planMemoRunUndo,
    rangeLineKey, rangeResumeFrom, scannedMemoryIdsOf,
    type MemoBackfillRun, type MemoryMemoEntry,
} from './memoBackfill';
import { replacedIsNewer } from './memos';

// 記事牆第 3 批（plans/memory-memos.md 第 8 節）：補齊過往——從一段原文、從現有的記憶補寫記事，紀錄與撤回

const DAY = 86_400_000;
const T0 = new Date(2026, 11, 1, 20, 0).getTime();

const msg = (id: number, role: 'user' | 'assistant', content: string, at = T0 + id * 60_000, over: Partial<Message> = {}): Message => ({
    id, charId: 'c1', role, type: 'text', content, timestamp: at, ...over,
} as Message);

const node = (id: string, content: string, over: Partial<MemoryNode> = {}): MemoryNode => ({
    id, charId: 'c1', content, room: 'living_room', tags: ['日常'], importance: 5, mood: 'neutral',
    embedded: true, createdAt: T0, lastAccessedAt: T0, accessCount: 0, ...over,
});

let seq = 0;
const memo = (over: Partial<MemoryMemo>): MemoryMemo => ({
    id: over.id || `memo_b_${++seq}`,
    charId: 'c1', text: '一條記事', kind: 'item', subject: 'user', at: T0, status: 'active', origin: 'extraction',
    createdAt: T0, updatedAt: T0, ...over,
});

const run = (over: Partial<MemoBackfillRun>): MemoBackfillRun => ({
    id: 'mrun_1', charId: 'c1', kind: 'range', label: '私聊原文', status: 'stopped', createdAt: T0, updatedAt: T0,
    requests: 0, totalRequests: 0, stored: 0, skipped: 0, replaced: 0, ...over,
});

describe('從一段原文補', () => {
    const messages = [
        msg(1, 'user', '我把那個絕版相框給你，你收好'),
        msg(2, 'assistant', '好，我會放在書桌上'),
        msg(3, 'user', '對了我不吃海鮮喔'),
    ];
    const [windowScenes] = planExtractionWindows(messages, '小雨', 'Lily');

    it('提示詞只寫記事，帶原文的 M# 和已經記得的小事', () => {
        const prompt = buildRangeMemoPrompt({
            scenes: windowScenes, charName: '小雨', userLabel: 'Lily',
            known: [{ id: 'm_old', text: 'Lily喜歡貓', date: '11/20' }],
        });
        expect(prompt.system).toContain('這次只寫記事');
        expect(prompt.system).toContain('"from": "M14"');
        expect(prompt.system).toContain('replaces');
        expect(prompt.system).not.toContain('"room"');
        expect(prompt.user).toContain('[M0]');
        expect(prompt.user).toContain('[M2]');
        expect(prompt.user).toContain('K0');
        expect(prompt.user).toContain('Lily喜歡貓');
        expect(prompt.user).toContain('## 以前的對話');
        // 場景標頭照記憶整理那套，但「通常寫幾條」是寫記憶的條數，只寫記事時不帶
        expect(prompt.user).toContain('### 場景 S1');
        expect(prompt.user).not.toContain('通常寫');
    });

    it('沒有已經記得的小事時不教 replaces', () => {
        const prompt = buildRangeMemoPrompt({ scenes: windowScenes, charName: '小雨', userLabel: 'Lily' });
        expect(prompt.system).not.toContain('replaces');
        expect(prompt.user).not.toContain('你已經記得的小事');
    });

    it('讀回覆：時間照那則訊息、標成補的、記上這一次', () => {
        const flat = windowScenes.flatMap(s => s.messages);
        const parsed = parseRangeMemos([
            { memo: 'Lily不吃海鮮', kind: 'taste', about: 'Lily', from: 'M2' },
            { memo: '我收下了Lily給的絕版相框', kind: 'item', about: '我', people: ['Lily'], from: 'M0' },
            { n: 'N0', verdict: 'new' },
        ], { charId: 'c1', charName: '小雨', userLabel: 'Lily', messages: flat, scenes: windowScenes }, 'mrun_x');
        expect(parsed).toHaveLength(2);
        expect(parsed[0].memo).toMatchObject({ text: 'Lily不吃海鮮', subject: 'user', origin: 'backfill', runId: 'mrun_x', at: messages[2].timestamp });
        expect(parsed[0].memo.source?.messageId).toBe(3);
        expect(parsed[1].memo).toMatchObject({ subject: 'self', at: messages[0].timestamp });
    });
});

describe('從現有的記憶補', () => {
    it('挑記憶：封存的、重整掉的、推論的、看過的、太短的都不拿，照時間排', () => {
        const pool = memoryBackfillPool([
            node('n3', 'Lily說她下個月要搬去台中，問我要不要幫忙打包', { createdAt: T0 + 3 * DAY }),
            node('n1', 'Lily把絕版相框交給我，說是她外婆留下的', { createdAt: T0 + DAY }),
            node('n_arch', '已經壓進事件盒的一條記憶內容很長', { archived: true }),
            node('n_redo', '照新寫法重整過、舊的封存起來的那條', { redoneIn: 'tidy_1' } as any),
            node('n_dig', '從好幾條記憶推論出來的想法', { origin: 'digestion' } as any),
            node('n_seen', '上次補齊時已經看過的這一條記憶'),
            node('n_short', '〔私聊〕嗯'),
        ], new Set(['n_seen']));
        expect(pool.map(n => n.id)).toEqual(['n1', 'n3']);
    });

    it('分批：同一條線放一起、主線先，超過條數就切', () => {
        const nodes = [
            node('a1', '主線的第一條記憶內容', { createdAt: T0 }),
            node('b1', '另一張身份卡那條線的記憶', { createdAt: T0 + 1, personaKey: 'pB' }),
            node('a2', '主線的第二條記憶內容', { createdAt: T0 + 2 }),
            node('a3', '主線的第三條記憶內容', { createdAt: T0 + 3 }),
        ];
        const batches = packMemoryBatches(nodes, { maxCount: 2 });
        expect(batches.map(b => b.map(n => n.id))).toEqual([['a1', 'a2'], ['a3'], ['b1']]);
        const byChars = packMemoryBatches(nodes.filter(n => !n.personaKey), { maxChars: 60 });
        expect(byChars.length).toBeGreaterThan(1);
    });

    it('一條記憶那一行：日期、來源、拿掉開頭的〔來源〕、太長截掉', () => {
        const entry: MemoryMemoEntry = { node: node('n1', '〔見面〈雨夜的書店〉的故事總覽〕我們在書店躲雨'), date: '2026-12-05', sourceText: '見面〈雨夜的書店〉' };
        expect(memoryEntryLine(entry, 3)).toBe('R3. [2026-12-05] （見面〈雨夜的書店〉）我們在書店躲雨');
        const long = memoryEntryLine({ node: node('n2', '長'.repeat(MEMORY_BACKFILL_ITEM_CHARS + 50)) }, 0);
        expect(long).toContain('（後略）');
        expect(long.length).toBeLessThan(MEMORY_BACKFILL_ITEM_CHARS + 20);
    });

    it('提示詞帶 R# 與寫法（from 寫哪一條）', () => {
        const prompt = buildMemoryMemoPrompt({
            entries: [{ node: node('n1', 'Lily說她不吃海鮮') }], charName: '小雨', userLabel: 'Lily',
        });
        expect(prompt.system).toContain('"from": "R3"');
        expect(prompt.system).toContain('只寫記憶裡真的寫了的事');
        expect(prompt.user).toContain('## 以前的記憶');
        expect(prompt.user).toContain('R0. Lily說她不吃海鮮');
    });

    it('讀回覆：每條算在它出自的那條記憶（時間、故事日、來源、線、群）', () => {
        const entries: MemoryMemoEntry[] = [
            { node: node('n1', '私聊裡Lily提到她不吃海鮮', { createdAt: T0 + DAY, source: { kind: 'chat', firstMsgId: 41, lastMsgId: 45 } as any }) },
            { node: node('n2', '群裡大家約好週末去爬山', { createdAt: T0 + 2 * DAY, personaKey: 'pB', withPersonaKeys: ['pC'], groupId: 'g1' }) },
        ];
        const parsed = parseMemoryMemos([
            { memo: 'Lily不吃海鮮', kind: 'taste', about: 'Lily', from: 'R0' },
            { memo: '大家約好週末去爬山', kind: 'promise', about: '我', from: 'R1' },
            { memo: '寫不出出自哪條的', kind: 'item', about: '我' },
            { memo: '對不到的編號', kind: 'item', about: '我', from: 'R9' },
        ], {
            charId: 'c1', charName: '小雨', userLabel: 'Lily', entries, runId: 'mrun_m',
            storyDateOf: n => (n.id === 'n1' ? '2026-12-05' : undefined),
        });
        expect(parsed).toHaveLength(2);
        expect(parsed[0].memo).toMatchObject({ at: T0 + DAY, storyDateKey: '2026-12-05', origin: 'backfill', runId: 'mrun_m' });
        expect(parsed[0].memo.source).toMatchObject({ memoryId: 'n1', messageId: 41 });
        expect(parsed[1].memo).toMatchObject({ personaKey: 'pB', withPersonaKeys: ['pC'], groupId: 'g1', at: T0 + 2 * DAY });
        expect(parsed[1].memo.storyDateKey).toBeUndefined();
    });

    it('只有一條記憶時沒寫 from 也算它；replaces 對到已經記得的那條', () => {
        const parsed = parseMemoryMemos([
            { memo: 'Lily現在敢吃蝦了', kind: 'taste', about: 'Lily', replaces: 'K0' },
        ], {
            charId: 'c1', charName: '小雨', userLabel: 'Lily',
            entries: [{ node: node('n1', 'Lily說她現在敢吃蝦了') }],
            known: [{ id: 'm_old', text: 'Lily不吃海鮮', date: '11/20' }],
        });
        expect(parsed).toHaveLength(1);
        expect(parsed[0].replacesId).toBe('m_old');
        expect(parsed[0].memo.source?.memoryId).toBe('n1');
    });
});

describe('寫法（補齊過往、總結共用）', () => {
    it('總結那條路用 of 指出哪一段，有已經記得的才教 replaces', () => {
        const lines = memoOnlyWritingLines('Lily', 'summary', { hasKnown: true }).join('\n');
        expect(lines).toContain('"N0"');
        expect(lines).toContain('replaces');
        expect(memoOnlyWritingLines('Lily', 'summary').join('\n')).not.toContain('replaces');
    });
});

describe('舊的不蓋新的', () => {
    it('補的那件事比牆上那條早，牆上那條才是現在的樣子；手寫的一律算現在的', () => {
        expect(replacedIsNewer({ at: T0, origin: 'backfill' }, { at: T0 + DAY })).toBe(true);
        expect(replacedIsNewer({ at: T0 + 2 * DAY, origin: 'backfill' }, { at: T0 + DAY })).toBe(false);
        expect(replacedIsNewer({ at: T0, origin: 'manual' }, { at: T0 + DAY })).toBe(false);
    });
});

describe('紀錄', () => {
    it('看過的記憶不算撤回了的那幾次', () => {
        const ids = scannedMemoryIdsOf([
            run({ id: 'r1', kind: 'memories', status: 'done', scannedMemoryIds: ['n1', 'n2'] }),
            run({ id: 'r2', kind: 'memories', status: 'undone', scannedMemoryIds: ['n3'] }),
            run({ id: 'r3', kind: 'range', status: 'done' }),
        ]);
        expect([...ids].sort()).toEqual(['n1', 'n2']);
    });

    it('原文接著補照每條線記到哪裡', () => {
        const key = rangeLineKey({ personaKey: 'pB', withPersonaKeys: ['pD', 'pC'] });
        expect(key).toBe('pB|pC,pD');
        const r = run({ range: { from: 100, to: 10 }, doneThru: { [key]: 55 } });
        expect(rangeResumeFrom(r, key)).toBe(56);
        expect(rangeResumeFrom(r, rangeLineKey({}))).toBe(10);
        expect(memoRunResumable(r)).toBe(true);
        expect(memoRunResumable({ ...r, status: 'done' })).toBe(false);
        expect(memoRunResumable(run({ kind: 'memories', status: 'error' }))).toBe(true);
    });

    it('錯誤訊息遮掉像 Key 的東西', () => {
        const text = memoRunErrorText(new Error('401 invalid key sk-abcdefghijklmnop1234 for model'));
        expect(text).not.toContain('abcdefghijklmnop1234');
        expect(text).toContain('401');
    });
});

describe('撤回一次', () => {
    it('那一次寫的刪掉，被它換掉的回到牆上', () => {
        const old = memo({ id: 'old', text: 'Lily不吃海鮮', status: 'changed', changedTo: 'new', changedAt: T0 + DAY });
        const added = memo({ id: 'new', text: 'Lily敢吃蝦了', runId: 'mrun_1', origin: 'backfill' });
        const other = memo({ id: 'keep', text: '別的記事' });
        const plan = planMemoRunUndo('mrun_1', [old, added, other], T0 + 5 * DAY);
        expect(plan.deleteIds).toEqual(['new']);
        expect(plan.put).toHaveLength(1);
        expect(plan.put[0]).toMatchObject({ id: 'old', status: 'active' });
        expect(plan.put[0].changedTo).toBeUndefined();
        expect(plan.put[0].changedAt).toBeUndefined();
    });

    it('補的那條後來又被換掉：被它換掉的那條改掛在後來那條底下', () => {
        const old = memo({ id: 'old', status: 'changed', changedTo: 'mid', changedAt: T0 });
        const mid = memo({ id: 'mid', status: 'changed', changedTo: 'latest', changedAt: T0 + DAY, runId: 'mrun_1' });
        const latest = memo({ id: 'latest' });
        const plan = planMemoRunUndo('mrun_1', [old, mid, latest]);
        expect(plan.deleteIds).toEqual(['mid']);
        expect(plan.put).toEqual([expect.objectContaining({ id: 'old', status: 'changed', changedTo: 'latest' })]);
    });

    it('好幾條直接被同一條換掉：最近換的那條回牆上，其他掛在它底下', () => {
        const a = memo({ id: 'a', status: 'changed', changedTo: 'x', changedAt: T0 });
        const b = memo({ id: 'b', status: 'changed', changedTo: 'x', changedAt: T0 + DAY });
        const x = memo({ id: 'x', runId: 'mrun_1' });
        const plan = planMemoRunUndo('mrun_1', [a, b, x]);
        const byId = new Map(plan.put.map(m => [m.id, m]));
        expect(byId.get('b')).toMatchObject({ status: 'active' });
        expect(byId.get('a')).toMatchObject({ status: 'changed', changedTo: 'b' });
    });

    it('補的那條掛在舊的底下當「以前」：撤回只刪它，牆上的不動', () => {
        const wall = memo({ id: 'wall', text: 'Lily敢吃蝦了' });
        const earlier = memo({ id: 'earlier', text: 'Lily不吃海鮮', status: 'changed', changedTo: 'wall', runId: 'mrun_1' });
        const plan = planMemoRunUndo('mrun_1', [wall, earlier]);
        expect(plan.deleteIds).toEqual(['earlier']);
        expect(plan.put).toEqual([]);
    });

    it('別次的記事不動', () => {
        expect(planMemoRunUndo('mrun_1', [memo({ runId: 'mrun_2' })])).toEqual({ deleteIds: [], put: [] });
    });
});
