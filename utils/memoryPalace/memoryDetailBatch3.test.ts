/**
 * 記憶宮殿細節規劃第 3 批（plans/memory-palace-detail.md 第 4 節）：
 * 來源推斷與一句話、召回標出來、跳回原文、照人找。
 */
import { describe, expect, it } from 'vitest';
import type { Message } from '../../types';
import type { EventBox, MemoryNode } from './types';
import {
    memoryJumpTarget, memorySourceKind, memorySourceText, resolveMemorySource, stripSourcePrefix,
} from './sourceLabel';
import { lookupPersonCandidates, mentionedPeople, peopleInMemories, PERSON_RECALL_MAX } from './personRecall';
import { pairLinesAsMessages, pairNodeSource } from '../pairChatRun';
import { parseTranscript } from '../relationshipChat';
import { MemoryNodeDB } from './db';
import { expandAndFormat } from './formatter';
import { createElement as h } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { MemorySourceChip, MemorySourceFilter, MemorySourcePanel, filterBySource } from '../../components/memoryPalace/MemorySourceBits';

const node = (over: Partial<MemoryNode> = {}): MemoryNode => ({
    id: over.id || 'm1', charId: 'c1', content: '一起去了海邊', room: 'living_room', tags: [], importance: 5, mood: 'neutral',
    embedded: false, createdAt: Date.now() - 3600_000, lastAccessedAt: 0, accessCount: 0, ...over,
} as MemoryNode);

const names: Record<string, string> = { c1: '阿澄', c2: '小渝', c3: '沈硯' };
const opts = { nameOf: (id: string) => names[id], ownerId: 'c1', absentNames: ['Liora'] };

describe('來源：新記憶照存的寫', () => {
    it('私聊、電話、群聊、劇情、日記', () => {
        expect(memorySourceText(node({ source: { kind: 'chat', firstMsgId: 3 } }))).toBe('私聊');
        expect(memorySourceText(node({ source: { kind: 'call' } }))).toBe('電話');
        expect(memorySourceText(node({ source: { kind: 'group', label: '週末團', refId: 'g1' } }))).toBe('群聊「週末團」');
        expect(memorySourceText(node({ source: { kind: 'story', label: '雨夜' } }))).toBe('劇情〈雨夜〉');
        expect(memorySourceText(node({ source: { kind: 'diary' } }))).toBe('交換日記');
    });

    it('見面：一場、總覽、手動送的一段摘要', () => {
        expect(memorySourceText(node({ source: { kind: 'date', label: '書店', refId: 's1' } }))).toBe('見面〈書店〉');
        expect(memorySourceText(node({ source: { kind: 'date', label: '書店', overview: true }, content: '〔見面〈書店〉的故事總覽〕…' }))).toBe('見面〈書店〉的故事總覽');
        expect(memorySourceText(node({ source: { kind: 'date', label: '書店', overview: true }, content: '〔見面〈書店〉的劇情摘要〕…' }))).toBe('見面〈書店〉的劇情摘要');
    });

    it('角色私聊照 aboutIds 找對方名字（跳過自己），他們的故事帶章名', () => {
        expect(memorySourceText(node({ source: { kind: 'pair', label: '小渝', refId: 'pair~c1~c2' }, aboutIds: ['c1', 'c2'] }), opts)).toBe('和「小渝」私下聊（「Liora」不在場）');
        expect(memorySourceText(node({ source: { kind: 'pair', label: '第三章' }, tags: ['角色故事'], aboutIds: ['c2'] }), opts)).toBe('和「小渝」的故事〈第三章〉（「Liora」不在場）');
        // 他們的故事沒有對方 id：label 是章名，不能當成名字
        expect(memorySourceText(node({ source: { kind: 'pair', label: '第三章' }, tags: ['角色故事'] }), opts)).toBe('你們的故事〈第三章〉（「Liora」不在場）');
    });
});

describe('來源：舊記憶照線索推', () => {
    it('群聊 id', () => {
        const s = resolveMemorySource(node({ groupId: 'g1', groupName: '週末團' }));
        expect(s).toMatchObject({ kind: 'group', refId: 'g1', label: '週末團', inferred: true });
    });

    it('見面：內容開頭的總覽、或舊的「見面」標籤', () => {
        expect(memorySourceText(node({ content: '〔見面〈書店〉的故事總覽〕那天…' }))).toBe('見面〈書店〉的故事總覽');
        expect(memorySourceText(node({ tags: ['見面', '線下故事', '雨夜的書店'] }))).toBe('見面〈雨夜的書店〉的故事總覽');
    });

    it('角色私聊與他們的故事', () => {
        expect(memorySourceText(node({ content: '〔這是你跟「小渝」私下聊的，用戶不在場〕約了週末' }), opts)).toBe('和「小渝」私下聊（「Liora」不在場）');
        expect(memorySourceText(node({ tags: ['角色私聊', '小渝'] }), opts)).toBe('和「小渝」私下聊（「Liora」不在場）');
        expect(memorySourceText(node({ content: '〔這是你跟「小渝」之間發生的事，用戶不在場〕吵了一架' }), opts)).toBe('和「小渝」的故事（「Liora」不在場）');
    });

    it('推不出來就不標，篩選算「不知道」', () => {
        expect(resolveMemorySource(node())).toBeNull();
        expect(memorySourceText(node())).toBe('');
        expect(memorySourceKind(node())).toBe('unknown');
        expect(memorySourceKind(node({ groupId: 'g' }))).toBe('group');
    });

    it('內容開頭那句只在召回時拿掉，不認得的不動', () => {
        expect(stripSourcePrefix('〔見面〈書店〉的故事總覽〕那天下雨')).toBe('那天下雨');
        expect(stripSourcePrefix('〔這是你跟「小渝」私下聊的，用戶不在場〕 約了週末')).toBe('約了週末');
        expect(stripSourcePrefix('〔別的〕原樣')).toBe('〔別的〕原樣');
    });
});

describe('看原文', () => {
    it('私聊／電話要有第一則訊息，帶身份卡', () => {
        expect(memoryJumpTarget(node({ source: { kind: 'chat', firstMsgId: 12 }, personaKey: 'pB' }))).toEqual({ kind: 'chat', charId: 'c1', personaKey: 'pB', messageId: 12 });
        expect(memoryJumpTarget(node({ source: { kind: 'chat' } }))).toBeNull();
        expect(memoryJumpTarget(node({ source: { kind: 'call', firstMsgId: 4 } }))).toEqual({ kind: 'chat', charId: 'c1', messageId: 4 });
    });

    it('見面要有故事 id 和第一則', () => {
        expect(memoryJumpTarget(node({ source: { kind: 'date', refId: 's1', firstMsgId: 7 } }))).toEqual({ kind: 'date', charId: 'c1', storyId: 's1', messageId: 7 });
        expect(memoryJumpTarget(node({ source: { kind: 'date', overview: true, label: '書店' } }))).toBeNull();
    });

    it('角色私聊照線跳（沒有訊息 id 就只開那條線），他們的故事不跳', () => {
        expect(memoryJumpTarget(node({ source: { kind: 'pair', refId: 'pair~c1~c2', firstMsgId: 30 } }))).toEqual({ kind: 'pair', pairId: 'pair~c1~c2', messageId: 30 });
        expect(memoryJumpTarget(node({ source: { kind: 'pair', refId: 'pair~c1~c2' } }))).toEqual({ kind: 'pair', pairId: 'pair~c1~c2' });
        expect(memoryJumpTarget(node({ source: { kind: 'pair', refId: 'pair~c1~c2' }, tags: ['角色故事'] }))).toBeNull();
        expect(memoryJumpTarget(node({ tags: ['角色私聊', '小渝'] }))).toBeNull();
    });

    it('群聊開那個群', () => {
        expect(memoryJumpTarget(node({ groupId: 'g1' }))).toEqual({ kind: 'group', groupId: 'g1' });
    });
});

describe('角色私聊：行號換回真正的訊息 id', () => {
    const a = { id: 'pa' };
    const b = { id: 'pb' };
    const stored = [
        { id: 10, charId: 'pair~pa~pb', content: '早\n今天去哪', timestamp: 1000, metadata: { pairSpeakerId: 'pa' } },
        { id: 11, charId: 'pair~pa~pb', content: '海邊', timestamp: 2000, metadata: { pairSpeakerId: 'pb' } },
    ] as any[];

    it('對得上：每一行記那則的 id，來源照它換', () => {
        const lines = parseTranscript('我: 早\n今天去哪\n對方: 海邊');
        const asMessages = pairLinesAsMessages(lines, stored, a, b);
        expect(asMessages.map(m => m.metadata?.pairMessageId)).toEqual([10, 10, 11]);
        const src = pairNodeSource({ kind: 'pair', firstMsgId: 2, lastMsgId: 3 }, '小渝', 'pair~pa~pb', asMessages);
        expect(src).toEqual({ kind: 'pair', label: '小渝', refId: 'pair~pa~pb', firstMsgId: 10, lastMsgId: 11 });
    });

    it('對不起來就不記訊息 id（只開那條線）', () => {
        const lines = parseTranscript('我: 早\n對方: 海邊\n我: 好');
        const asMessages = pairLinesAsMessages(lines, stored, a, b);
        expect(asMessages.some(m => m.metadata?.pairMessageId !== undefined)).toBe(false);
        const src = pairNodeSource({ kind: 'pair', firstMsgId: 1, lastMsgId: 3, start: 5 }, '小渝', 'pair~pa~pb', asMessages as Message[]);
        expect(src).toEqual({ kind: 'pair', label: '小渝', refId: 'pair~pa~pb', start: 5 });
    });
});

describe('召回：來源標在日期前面', () => {
    it('有來源的標出來、內容開頭那句拿掉；推不出來的照舊', async () => {
        const date = node({ id: 'mp-b3-date', charId: 'b3-c', content: '〔見面〈書店〉的故事總覽〕那天下雨，你借了我傘', source: { kind: 'date', label: '書店', overview: true } });
        const plain = node({ id: 'mp-b3-plain', charId: 'b3-c', content: '你說最近睡不好' });
        await MemoryNodeDB.save(date); await MemoryNodeDB.save(plain);
        const out = await expandAndFormat([{ node: date, finalScore: 1 }, { node: plain, finalScore: 0.9 }] as any, 'b3-c', [], '你');
        const lines = out.split('\n');
        const at = (text: string) => lines.findIndex(l => l.includes(text));
        // 來源和日期在內容上面那行
        expect(lines[at('那天下雨') - 1]).toMatch(/\(見面〈書店〉的故事總覽 · .+, 重要性: 5\)$/);
        expect(out).not.toContain('〔見面〈書店〉的故事總覽〕');
        expect(lines[at('睡不好') - 1]).toMatch(/\(\d{4}年.+, 重要性: 5\)$/);
    });

    it('角色之間的事標「誰不在場」：照這條線你的名字，舊的「用戶不在場」也換掉', async () => {
        const pair = node({ id: 'mp-b3-pair', charId: 'b3-c', content: '〔這是你跟「小渝」私下聊的，用戶不在場〕約了週末去看海', source: { kind: 'pair', label: '小渝', refId: 'pair~b3-c~c2' } });
        await MemoryNodeDB.save(pair);
        const out = await expandAndFormat([{ node: pair, finalScore: 1 }] as any, 'b3-c', [], 'Liora');
        expect(out).toContain('和「小渝」私下聊（「Liora」不在場）');
        expect(out).not.toContain('用戶不在場');
        expect(out).toContain('約了週末去看海');
    });
});

describe('召回照人找', () => {
    const people = [
        { id: 'c1', name: '阿澄' },
        { id: 'c2', name: '小渝', aliases: ['渝渝'] },
        { id: 'c3', name: '硯' },
    ];

    it('名字或別名出現就算，自己不算，一個字的名字不比', () => {
        expect(mentionedPeople('渝渝昨天跟阿澄說了什麼', people, 'c1')).toEqual(['c2']);
        expect(mentionedPeople('硯台在桌上', people, 'c1')).toEqual([]);
        expect(mentionedPeople('', people)).toEqual([]);
    });

    it('只去找記憶裡出現過的人', () => {
        expect([...peopleInMemories([node({ aboutIds: ['c2'] }), node({ id: 'm2', aboutIds: ['c2', 'c3'] }), node({ id: 'm3' })])]).toEqual(['c2', 'c3']);
    });

    it('照重要性、新舊挑，每人有上限、全部有上限，封存的換成事件盒的代表', () => {
        const nodes = [
            node({ id: 'a1', aboutIds: ['c2'], importance: 3, createdAt: 1 }),
            node({ id: 'a2', aboutIds: ['c2'], importance: 8, createdAt: 2 }),
            node({ id: 'a3', aboutIds: ['c2'], importance: 8, createdAt: 3 }),
            node({ id: 'a4', aboutIds: ['c2'], importance: 1, createdAt: 4 }),
            node({ id: 'x1', aboutIds: ['c3'], importance: 9, archived: true, eventBoxId: 'eb1' } as any),
            node({ id: 'sum', importance: 5, createdAt: 5 }),
            node({ id: 'gone', aboutIds: ['c3'], importance: 9, mergedInto: 'a1' } as any),
        ];
        const box = { id: 'eb1', summaryNodeId: 'sum', liveMemoryIds: [], archivedMemoryIds: ['x1'] } as unknown as EventBox;
        const c2 = lookupPersonCandidates(['c2'], nodes, [box]);
        expect(c2.map(c => c.node.id)).toEqual(['a3', 'a2', 'a1']);
        expect(c2[0]).toMatchObject({ matchSource: 'about_person', matchStrength: 0.9 });
        const both = lookupPersonCandidates(['c3', 'c2'], nodes, [box]);
        expect(both.map(c => c.node.id)).toEqual(['sum', 'a3', 'a2', 'a1'].slice(0, PERSON_RECALL_MAX));
        expect(lookupPersonCandidates([], nodes, [box])).toEqual([]);
    });
});

describe('宮殿畫面', () => {
    const noop = () => {};
    const html = (el: Parameters<typeof renderToStaticMarkup>[0]) => renderToStaticMarkup(el);

    it('小標：見面總覽另外標；推不出來不標', () => {
        expect(html(h(MemorySourceChip, { node: node({ tags: ['見面', '線下故事', '書店'] }) }))).toContain('見面總覽');
        expect(html(h(MemorySourceChip, { node: node({ source: { kind: 'chat' } }) }))).toContain('私聊');
        expect(html(h(MemorySourceChip, { node: node() }))).toBe('');
    });

    it('篩選：只有一種來源不出現；能篩出「不知道」', () => {
        const nodes = [node({ id: 'a', source: { kind: 'chat' } }), node({ id: 'b', groupId: 'g' }), node({ id: 'c' })];
        expect(html(h(MemorySourceFilter, { nodes: [nodes[0]], value: 'all', onChange: noop }))).toBe('');
        const bar = html(h(MemorySourceFilter, { nodes: nodes, value: 'all', onChange: noop }));
        expect(bar).toContain('私聊');
        expect(bar).toContain('群聊');
        expect(bar).toContain('不知道');
        expect(filterBySource(nodes, 'unknown').map(n => n.id)).toEqual(['c']);
        expect(filterBySource(nodes, 'group').map(n => n.id)).toEqual(['b']);
        expect(filterBySource(nodes, 'all')).toHaveLength(3);
    });

    it('詳情：完整來源、看原文、提到的人（刪掉的角色不列、配角只列字）', () => {
        const out = html(h(MemorySourcePanel, {
            node: node({ source: { kind: 'chat', firstMsgId: 3, start: 1, end: 2 }, aboutIds: ['c1', 'c2', 'gone'], aboutNames: ['房東'] }),
            nameOf: (id: string) => names[id], onJump: noop, onOpenPerson: noop,
        }));
        expect(out).toContain('看原文');
        expect(out).toContain('那一場');
        expect(out).toContain('小渝');
        expect(out).not.toContain('阿澄'); // 自己
        expect(out).toContain('房東');
        const pairOnly = html(h(MemorySourcePanel, { node: node({ source: { kind: 'pair', refId: 'pair~c1~c2' } }), nameOf: (id: string) => names[id], onJump: noop, onOpenPerson: noop }));
        expect(pairOnly).toContain('打開他們的私聊');
        const nothing = html(h(MemorySourcePanel, { node: node({ aboutIds: ['gone'] }), nameOf: (id: string) => names[id], onJump: noop, onOpenPerson: noop }));
        expect(nothing).not.toContain('這條提到');
        expect(html(h(MemorySourcePanel, { node: node({ tags: ['見面', '書店'] }), nameOf: () => undefined, onJump: noop, onOpenPerson: noop }))).toContain('舊記憶，照線索推的');
    });
});
