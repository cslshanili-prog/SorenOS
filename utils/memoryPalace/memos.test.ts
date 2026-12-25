import { describe, expect, it } from 'vitest';
import type { Message } from '../../types';
import type { MemoryScene } from './scenes';
import {
    buildKnownMemosBlock, buildMemoRules, cleanMemoText, dropKnownDuplicates, formatMemoBlock, innerVoiceOf, isMemoItem,
    joinMemoBlock, memoKey, memoKindOf, memoShortDate, memoWallOn, parseMemoItems, pickKnownMemos, selectMemosForRecall,
    MEMO_BLOCK_HEADING, MEMO_RECALL_MAX, type MemoryMemo,
} from './memos';

const DAY = 24 * 60 * 60 * 1000;
const T0 = new Date(2026, 11, 24, 15, 0).getTime();

const msg = (id: number, role: 'user' | 'assistant', content: string, timestamp: number, metadata?: any): Message => ({
    id, charId: 'c1', role, type: 'text', content, timestamp, ...(metadata ? { metadata } : {}),
} as Message);

const scene = (index: number, messages: Message[], kind: MemoryScene['kind'] = 'chat', extra: Partial<MemoryScene> = {}): MemoryScene => ({
    index, kind, messages, start: messages[0]?.timestamp || 0, end: messages[messages.length - 1]?.timestamp || 0, chars: 100, ...extra,
});

const memo = (over: Partial<MemoryMemo>): MemoryMemo => ({
    id: over.id || `m_${Math.random().toString(36).slice(2)}`,
    charId: 'c1', text: '一條記事', kind: 'item', subject: 'user', at: T0, status: 'active', origin: 'extraction',
    createdAt: T0, updatedAt: T0, ...over,
});

describe('開關', () => {
    it('沒設＝開，只有 false 算關', () => {
        expect(memoWallOn(undefined)).toBe(true);
        expect(memoWallOn({})).toBe(true);
        expect(memoWallOn({ memoWall: true })).toBe(true);
        expect(memoWallOn({ memoWall: false })).toBe(false);
    });
});

describe('一句記事的整理', () => {
    it('去引號、去開頭日期、去句號', () => {
        expect(cleanMemoText('「12/24，小雨將絕版相框交給Lily。」')).toBe('小雨將絕版相框交給Lily');
        expect(cleanMemoText('2026-12-25 Lily提到她不喜歡吃海鮮')).toBe('Lily提到她不喜歡吃海鮮');
        expect(cleanMemoText('12月25日，Lily怕打雷')).toBe('Lily怕打雷');
        expect(cleanMemoText(42)).toBe('');
    });
    it('比對用的 key 不看標點空白', () => {
        expect(memoKey('Lily 不喜歡吃海鮮。')).toBe(memoKey('lily不喜歡吃海鮮'));
    });
    it('種類認中文、不認得就是東西的往來', () => {
        expect(memoKindOf('喜好')).toBe('taste');
        expect(memoKindOf('thought')).toBe('thought');
        expect(memoKindOf('我想到的')).toBe('thought');
        expect(memoKindOf('???')).toBe('item');
    });
    it('心聲只看角色的回覆、太長截掉', () => {
        expect(innerVoiceOf(msg(1, 'user', 'hi', T0, { innerState: '想問她' }))).toBe('');
        expect(innerVoiceOf(msg(1, 'assistant', 'hi', T0, { innerState: '  想問她\n生日  ' }))).toBe('想問她 生日');
        expect(Array.from(innerVoiceOf(msg(1, 'assistant', 'hi', T0, { innerState: '字'.repeat(400) }))).length).toBe(301);
    });
});

describe('寫記事的規則', () => {
    it('單人：我自己、from、沒有心聲那句', () => {
        const rules = buildMemoRules({ userLabel: 'Lily' });
        expect(rules).toContain('## 記事（一句話的小事）');
        expect(rules).toContain('Lily不喜歡吃海鮮');
        expect(rules).toContain('"from": "M14"');
        expect(rules).not.toContain('〔心聲〕');
        expect(rules).not.toContain('replaces');
        expect(rules).not.toContain('"who"');
    });
    it('有心聲、有已記得的、好幾個人', () => {
        const rules = buildMemoRules({ userLabel: 'Lily', innerVoice: true, hasKnown: true, owners: ['小雨', '阿哲'] });
        expect(rules).toContain('〔心聲〕');
        expect(rules).toContain('"replaces": "K3"');
        expect(rules).toContain('{"who": "小雨", "memo"');
    });
    it('已記得的小事清單照 K 編號、好幾個人標是誰的', () => {
        expect(buildKnownMemosBlock([])).toBe('');
        const single = buildKnownMemosBlock([{ id: 'a', text: 'Lily怕打雷', date: '12/24' }, { id: 'b', text: '我借她一把傘' }]);
        expect(single).toContain('K0. [12/24] Lily怕打雷');
        expect(single).toContain('K1. 我借她一把傘');
        const multi = buildKnownMemosBlock([{ id: 'a', text: 'x', ownerId: 'c2' }], [{ id: 'c1', name: '小雨' }, { id: 'c2', name: '阿哲' }]);
        expect(multi).toContain('（阿哲）K0. x');
    });
});

describe('解析', () => {
    const messages = [
        msg(10, 'user', '我不太吃海鮮', T0),
        msg(11, 'assistant', '那我記住了', T0 + 60_000, { innerState: '下次帶她去吃烤肉' }),
        msg(12, 'user', '對了阿哲說他下週要搬家', T0 + DAY),
    ];
    const scenes = [scene(1, messages.slice(0, 2)), scene(2, messages.slice(2), 'date', { refId: 's1', label: '雨夜的書店' })];
    const people = [{ id: 'c1', name: '小雨', aliases: ['雨'] }, { id: 'c2', name: '阿哲' }];
    const ctx = { charId: 'c1', charName: '小雨', userLabel: 'Lily', messages, scenes, people, now: T0 + 2 * DAY };

    it('時間照 from 那則、來源照那一場、提到的人認成 id', () => {
        const out = parseMemoItems([
            { content: '一條記憶', room: 'living_room', scene: 'S1' },
            { memo: 'Lily不喜歡吃海鮮', kind: 'taste', about: 'Lily', scene: 'S1', from: 'M0' },
            { memo: '阿哲下週要搬家', kind: 'people', about: '阿哲', scene: 'S2', from: 'M2' },
            { memo: '下次帶Lily去吃烤肉', kind: 'thought', about: '我', people: ['Lily'], scene: 'S1', from: 'M1' },
        ], ctx);
        expect(out).toHaveLength(3);
        const [taste, people_, thought] = out.map(p => p.memo);
        expect(taste).toMatchObject({ text: 'Lily不喜歡吃海鮮', kind: 'taste', subject: 'user', at: T0, source: { kind: 'chat', messageId: 10 } });
        expect(taste.aboutIds).toBeUndefined();
        expect(people_).toMatchObject({ subject: 'other', aboutIds: ['c2'], at: T0 + DAY, source: { kind: 'date', refId: 's1', label: '雨夜的書店', messageId: 12 } });
        expect(thought).toMatchObject({ kind: 'thought', subject: 'self', at: T0 + 60_000 });
    });

    it('沒寫 from 照那一場最後一則；不認得的名字留名字；寫自己的別名也是我', () => {
        const out = parseMemoItems([
            { memo: '雨把相框交給Lily', kind: 'item', about: '雨', people: ['小林'], scene: 'S1' },
        ], ctx);
        expect(out[0].memo).toMatchObject({ subject: 'self', aboutNames: ['小林'], at: T0 + 60_000 });
        expect(out[0].memo.source?.messageId).toBeUndefined();
    });

    it('同一次重複的、太短的、不是記事的都不收', () => {
        const out = parseMemoItems([
            { memo: 'Lily怕打雷' }, { memo: 'lily 怕打雷。' }, { memo: '嗯' }, { unpin: 'P0' }, { memo: '' },
        ], ctx);
        expect(out).toHaveLength(1);
    });

    it('replaces 對到已有記事的 id', () => {
        const out = parseMemoItems([{ memo: 'Lily現在敢吃蝦了', kind: 'taste', replaces: 'K1', from: 'M0' }],
            { ...ctx, known: [{ id: 'k0', text: 'x' }, { id: 'k1', text: 'Lily不喜歡吃海鮮' }] });
        expect(out[0].replacesId).toBe('k1');
    });

    it('故事的時鐘記成故事裡的那天', () => {
        const story = new Date(2026, 11, 5, 20, 0).getTime();
        const out = parseMemoItems([{ memo: 'Lily怕打雷', from: 'M0' }], { ...ctx, timeOf: () => story });
        expect(out[0].memo.storyDateKey).toBe('2026-12-05');
        expect(out[0].memo.at).toBe(T0);
    });

    it('isMemoItem 只認 memo', () => {
        expect(isMemoItem({ memo: 'x' })).toBe(true);
        expect(isMemoItem({ content: 'x', room: 'y' })).toBe(false);
    });
});

describe('本機查重', () => {
    it('同一條線一模一樣的不存、別條線的不算', () => {
        const existing = [memo({ text: 'Lily怕打雷' }), memo({ text: '我借她傘', personaKey: 'pB' })];
        const parsed = [
            { memo: memo({ text: 'Lily 怕打雷。' }) },
            { memo: memo({ text: '我借她傘' }) },
            { memo: memo({ text: '我借她傘', personaKey: 'pB' }) },
        ];
        const kept = dropKnownDuplicates(parsed, existing);
        expect(kept.map(p => [p.memo.text, p.memo.personaKey])).toEqual([['我借她傘', undefined]]);
    });
    it('換掉了的不擋', () => {
        const kept = dropKnownDuplicates([{ memo: memo({ text: 'Lily怕打雷' }) }], [memo({ text: 'Lily怕打雷', status: 'changed' })]);
        expect(kept).toHaveLength(1);
    });
});

describe('已有記事清單', () => {
    it('只看這條線、還是這樣的；不多時全給、照日期排', () => {
        const memos = [memo({ id: 'b', at: T0 + 10 }), memo({ id: 'a', at: T0 }), memo({ id: 'x', personaKey: 'pB' }), memo({ id: 'y', status: 'changed' })];
        expect(pickKnownMemos(memos, '', {}).map(m => m.id)).toEqual(['a', 'b']);
    });
    it('太多時：釘起來的 → 跟這段有重疊的 → 最近的', () => {
        const memos = [
            memo({ id: 'old', text: '我們去過貓咪咖啡廳', at: T0 - 100 * DAY }),
            memo({ id: 'pin', text: '我答應每天早上說早安', pinned: true, at: T0 - 200 * DAY }),
            memo({ id: 'new', text: '我買了新的筆記本', at: T0 }),
            memo({ id: 'mid', text: '她喜歡藍色', at: T0 - 10 * DAY }),
        ];
        const picked = pickKnownMemos(memos, '今天又想去貓咪咖啡廳坐坐', { cap: 2 });
        expect(picked.map(m => m.id).sort()).toEqual(['old', 'pin']);
    });
});

describe('召回挑選', () => {
    const now = T0 + 30 * DAY;
    it('四條來源：釘起來、提到的人、跟這一輪有關、這條線最近記下的', () => {
        const memos = [
            memo({ id: 'pin', text: '我答應每天說早安', pinned: true, at: T0 - 90 * DAY }),
            memo({ id: 'zhe', text: '阿哲下週要搬家', subject: 'other', aboutIds: ['c2'], at: T0, personaKey: 'pB' }),
            memo({ id: 'sea', text: 'Lily不喜歡吃海鮮', kind: 'taste', at: T0 - 5 * DAY }),
            memo({ id: 'recent', text: '我把傘忘在她家', at: now - DAY }),
            memo({ id: 'recentOther', text: '別條線的最近', at: now - DAY, personaKey: 'pB' }),
            memo({ id: 'none', text: '完全無關的一件事情', at: T0 }),
        ];
        const picks = selectMemosForRecall({
            memos, queryTexts: ['晚餐要不要吃海鮮料理'], mentionedIds: ['c2'], now, names: ['Lily'],
        });
        expect(picks.map(p => p.memo.id)).toEqual(['pin', 'sea', 'zhe', 'recent']);
        expect(Object.fromEntries(picks.map(p => [p.memo.id, p.why]))).toEqual({ pin: 'pinned', sea: 'match', zhe: 'person', recent: 'recent' });
    });
    it('向量夠近也算有關、換掉了的不帶、總數有上限', () => {
        const memos = Array.from({ length: 30 }, (_, i) => memo({ id: `v${i}`, text: `第${i}件小事`, at: T0 + i }));
        memos.push(memo({ id: 'changed', text: '舊的', status: 'changed', pinned: true }));
        const vectors = new Map(memos.map(m => [m.id, [1, 0]]));
        const picks = selectMemosForRecall({ memos, vectors, queryVectors: [[1, 0]], queryTexts: [], now });
        expect(picks.length).toBeLessThanOrEqual(MEMO_RECALL_MAX);
        expect(picks.some(p => p.memo.id === 'changed')).toBe(false);
        expect(picks.length).toBe(8);
    });
    it('沒有記事就是空的', () => {
        expect(selectMemosForRecall({ memos: [], queryTexts: ['x'], now })).toEqual([]);
    });
});

describe('召回那一段', () => {
    const now = new Date(2026, 11, 26, 12, 0).getTime();
    it('沒有就是空字串、記憶宮殿那段一字不差', () => {
        expect(formatMemoBlock([], { now })).toBe('');
        expect(joinMemoBlock('### 記憶宮殿 (Memory Palace)\n- a', '')).toBe('### 記憶宮殿 (Memory Palace)\n- a');
    });
    it('日期、以前、我想到的、別條線', () => {
        const next = memo({ id: 'n', text: 'Lily現在敢吃蝦了', kind: 'taste', at: new Date(2026, 11, 25, 9).getTime() });
        const prev = memo({ id: 'p', text: 'Lily不喜歡吃海鮮', status: 'changed', changedTo: 'n', changedAt: next.at });
        const thought = memo({ id: 't', text: '下次帶她去吃烤肉', kind: 'thought', subject: 'self', at: new Date(2026, 11, 24, 9).getTime(), personaKey: 'pB' });
        const block = formatMemoBlock([{ memo: thought, why: 'match' }, { memo: next, why: 'match' }], {
            now, all: [prev, next, thought], lineLabel: m => (m.personaKey ? '〔這是你跟「B」之間的事〕' : ''),
        });
        expect(block.startsWith(MEMO_BLOCK_HEADING)).toBe(true);
        expect(block).toContain('- [2026年12月24日（約2天前的事）] 〔這是你跟「B」之間的事〕 下次帶她去吃烤肉〔我想到的〕');
        expect(block).toContain('- [2026年12月25日（約1天前的事）] Lily現在敢吃蝦了（以前：Lily不喜歡吃海鮮）');
        expect(joinMemoBlock('A', block)).toBe(`A\n\n${block}`);
    });
    it('日期照故事的時鐘', () => {
        const m = memo({ text: 'x', at: now });
        const block = formatMemoBlock([{ memo: m, why: 'pinned' }], { now: new Date(2026, 11, 6).getTime(), storyAt: () => new Date(2026, 11, 5).getTime() });
        expect(block).toContain('[2026年12月5日（約1天前的事）]');
    });
    it('牆上的短日期', () => {
        expect(memoShortDate(new Date(2026, 11, 24).getTime(), now)).toBe('12/24');
        expect(memoShortDate(new Date(2025, 0, 3).getTime(), now)).toBe('2025/1/3');
    });
});
