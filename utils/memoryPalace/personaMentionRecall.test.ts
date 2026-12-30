/**
 * 召回認得現在這張卡（2026-12-30）：角色跟 A 卡聊到 B 卡的事，回頭跟 B 卡聊時，
 * A 那邊整理好的記憶、記事裡提到 B 的那幾條保底帶上（標籤照舊寫是跟誰的、B 不一定知道）。
 */
import { describe, expect, it } from 'vitest';
import type { UserProfile } from '../../types';
import type { EventBox, MemoryNode } from './types';
import type { MemoryMemo } from './memos';
import { MEMO_RECALL_PERSONA_MAX, selectMemosForRecall } from './memos';
import { lookupPersonaMentionCandidates, mentionsPersona, PERSONA_MENTION_MAX } from './personRecall';
import { currentPersonaNames, memoryLineLabel, memoryLineLabelsFor } from './lineLabels';
import { MemoDB } from './memoStore';
import { recallMemos } from './memoRecall';
import { lineView } from '../chatLine';

const DAY = 86_400_000;
const NOW = Date.parse('2026-12-30T12:00:00+08:00');

const node = (over: Partial<MemoryNode> = {}): MemoryNode => ({
    id: over.id || 'n1', charId: 'c1', content: '一起去了海邊', room: 'living_room', tags: [], importance: 5, mood: 'neutral',
    embedded: false, createdAt: NOW - DAY, lastAccessedAt: 0, accessCount: 0, ...over,
} as MemoryNode);

const memo = (over: Partial<MemoryMemo>): MemoryMemo => ({
    id: over.id || `m_${Math.random().toString(36).slice(2)}`,
    charId: 'c1', text: '一條記事', kind: 'item', subject: 'user', at: NOW - DAY, status: 'active', origin: 'extraction',
    createdAt: NOW - DAY, updatedAt: NOW - DAY, ...over,
});

const target = { currentKey: 'pB', primaryKey: 'pB', names: ['小貝', '貝貝'] };

describe('記憶：別張卡那邊提到現在這張卡', () => {
    it('名字或別名出現在內容、或記在提到的人裡就算；一個字的名字不比', () => {
        expect(mentionsPersona('安安說小貝最近很累', undefined, ['小貝'])).toBe(true);
        expect(mentionsPersona('安安說貝貝最近很累', undefined, ['小貝', '貝貝'])).toBe(true);
        expect(mentionsPersona('安安說她最近很累', ['小貝'], ['小貝'])).toBe(true);
        expect(mentionsPersona('安安說她最近很累', ['阿丙'], ['小貝'])).toBe(false);
        expect(mentionsPersona('貝殼很好看', undefined, ['貝'])).toBe(false);
    });

    it('只挑別條線的、越新越先；現在這條線的、一起經歷的、合併掉的不算', () => {
        const nodes = [
            node({ id: 'own', content: '小貝說她想換工作', createdAt: NOW - DAY }),
            node({ id: 'a-old', personaKey: 'pA', content: '安安提到小貝去年搬家', createdAt: NOW - 20 * DAY, importance: 9 }),
            node({ id: 'a-new', personaKey: 'pA', content: '安安說小貝在圖書館哭', createdAt: NOW - DAY, importance: 3 }),
            node({ id: 'a-shared', personaKey: 'pA', withPersonaKeys: ['pB'], content: '跟安安、小貝一起吃火鍋' }),
            node({ id: 'a-merged', personaKey: 'pA', content: '小貝的生日', mergedInto: 'a-new' }),
            node({ id: 'a-none', personaKey: 'pA', content: '安安的貓生病了' }),
            node({ id: 'c-mid', personaKey: 'pC', content: '阿丙聽說貝貝要出國', createdAt: NOW - 5 * DAY }),
        ];
        const hits = lookupPersonaMentionCandidates(target, nodes, []);
        expect(hits.map(h => h.node.id)).toEqual(['a-new', 'c-mid', 'a-old']);
        expect(hits.every(h => h.matchSource === 'about_person')).toBe(true);
        expect(hits.length).toBeLessThanOrEqual(PERSONA_MENTION_MAX);
    });

    it('主線沒標身份：現在在別張卡那邊時，主線的記憶也算「別人那邊說的」', () => {
        const nodes = [node({ id: 'main', content: '小貝說安安很會做菜' })];
        expect(lookupPersonaMentionCandidates({ currentKey: 'pA', primaryKey: 'pB', names: ['安安'] }, nodes, []).map(h => h.node.id)).toEqual(['main']);
        expect(lookupPersonaMentionCandidates({ currentKey: 'pB', primaryKey: 'pB', names: ['小貝'] }, nodes, [])).toEqual([]);
    });

    it('封存的換成事件盒代表；代表是現在這條線的就不帶', () => {
        const box: EventBox = { id: 'b1', charId: 'c1', name: '盒', liveMemoryIds: ['a-live'], archivedMemoryIds: ['a-arch'], summaryNodeId: undefined, createdAt: NOW, updatedAt: NOW } as unknown as EventBox;
        const nodes = [
            node({ id: 'a-arch', personaKey: 'pA', content: '安安說小貝在哭', archived: true, eventBoxId: 'b1' }),
            node({ id: 'a-live', personaKey: 'pA', content: '安安後來又提到這件事' }),
        ];
        expect(lookupPersonaMentionCandidates(target, nodes, [box]).map(h => h.node.id)).toEqual(['a-live']);
        const ownBox = { ...box, liveMemoryIds: ['own-live'] } as EventBox;
        const own = [node({ id: 'a-arch', personaKey: 'pA', content: '安安說小貝在哭', archived: true, eventBoxId: 'b1' }), node({ id: 'own-live', content: '跟小貝聊了這件事' })];
        expect(lookupPersonaMentionCandidates(target, own, [ownBox])).toEqual([]);
    });

    it('帶上來的那條照舊標是跟誰的、現在這位不一定知道', () => {
        const labels = { currentKey: 'pB', primaryKey: 'pB', names: { pA: '安安', pB: '小貝' } };
        expect(memoryLineLabel({ personaKey: 'pA' }, labels)).toBe('〔這是你跟「安安」之間的事，「小貝」不一定知道〕');
    });
});

describe('標籤帶上現在這張卡的別名', () => {
    const profile = {
        name: '真名', avatar: '', bio: '',
        personas: [
            { id: 'pA', name: '安安', avatar: '' },
            { id: 'pB', name: '小貝', avatar: '', aliases: ['貝貝', '小貝'] },
        ],
    } as unknown as UserProfile;
    it('有別名才寫、名字不重複', () => {
        const char = { id: 'c1', name: '朱利安', primaryPersonaKey: 'pB', knownPersonaKeys: ['pB', 'pA'] } as any;
        const labels = memoryLineLabelsFor(char, profile)!;
        expect(labels.currentAliases).toEqual(['貝貝']);
        expect(currentPersonaNames(labels)).toEqual(['小貝', '貝貝']);
        const viewA = lineView(char, { charId: 'c1', personaKey: 'pA' });
        const fromA = memoryLineLabelsFor(viewA, profile)!;
        expect(fromA.currentAliases).toBeUndefined();
        expect(currentPersonaNames(fromA)).toEqual(['安安']);
        expect(currentPersonaNames(undefined)).toEqual([]);
    });
});

describe('記事：別張卡那邊提到現在這張卡', () => {
    it('給了名字才挑、只挑別條線的、最多 MEMO_RECALL_PERSONA_MAX 條', () => {
        const memos = [
            memo({ id: 'own', text: '小貝喜歡喝熱可可' }),
            ...Array.from({ length: MEMO_RECALL_PERSONA_MAX + 2 }, (_, i) => memo({ id: `a${i}`, personaKey: 'pA', text: `安安說小貝第${i}件事`, at: NOW - (i + 1) * DAY })),
            memo({ id: 'a-about', personaKey: 'pA', text: '她不吃香菜', aboutNames: ['小貝'], at: NOW - 30 * DAY }),
            memo({ id: 'a-none', personaKey: 'pA', text: '安安養了一隻貓' }),
        ];
        const none = selectMemosForRecall({ memos, queryTexts: [], now: NOW });
        expect(none.some(p => p.memo.personaKey === 'pA')).toBe(false);
        const picks = selectMemosForRecall({ memos, queryTexts: [], now: NOW, personaNames: ['小貝'] });
        const fromA = picks.filter(p => p.memo.personaKey === 'pA');
        expect(fromA.map(p => p.memo.id).sort()).toEqual(['a0', 'a1', 'a2']);
        expect(fromA.every(p => p.why === 'person')).toBe(true);
    });

    it('recallMemos：照現在這張卡的名字找，標籤寫是跟誰的', async () => {
        await MemoDB.put(memo({ id: 'rm-a', charId: 'rm-c', personaKey: 'pA', text: '安安說小貝下週生日' }));
        await MemoDB.put(memo({ id: 'rm-b', charId: 'rm-c', text: '小貝怕打雷', at: NOW - 40 * DAY }));
        const labels = { currentKey: 'pB', primaryKey: 'pB', names: { pA: '安安', pB: '小貝' } };
        const res = await recallMemos({
            char: { id: 'rm-c', name: '朱利安', primaryPersonaKey: 'pB', knownPersonaKeys: ['pB', 'pA'] },
            messages: [], userName: '小貝', lineLabels: labels, now: NOW,
        });
        expect(res.picks.map(p => p.memo.id)).toEqual(['rm-a']);
        expect(res.block).toContain('安安說小貝下週生日');
        expect(res.block).toContain('「安安」');
        const solo = await recallMemos({ char: { id: 'rm-c', name: '朱利安', primaryPersonaKey: 'pB' }, messages: [], userName: '小貝', now: NOW });
        expect(solo.picks).toEqual([]);
    });
});
