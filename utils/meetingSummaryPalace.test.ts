/**
 * 好幾個人的見面：總結也送進其他在場角色的記憶宮殿（2026-12-28 Liora：角色 A 開的見面，配角 B、C、D 也在，
 * 總結送進記憶宮殿時只有 A 有）。plans/meeting-merge.md 6.6
 */
import { describe, expect, it, vi } from 'vitest';
import type { CharacterProfile, DateStory, DateStorySummary, Message } from '../types';
import type { MemoryNode } from './memoryPalace/types';
import {
    guestPalaceState, guestResultState, guestsToSend, mergeGuestStates, planSummaryGuests, summaryAudience, summaryGuestRows,
} from './meetingSummaryPalace';
import { buildNearDupPrompt, parseNearDupReply, type NearDupCandidate } from './memoryPalace/nearDuplicate';
import type { DatePalaceConfig } from './dateSummaryPalace';

const story = (over: Partial<DateStory> = {}): DateStory => ({
    id: 's1', charId: 'host', title: '河堤散步', status: 'completed', createdAt: 0, updatedAt: 0, cast: ['host', 'g1', 'g2', 'g3'], ...over,
} as DateStory);
const row = (id: number, stage?: string[], extra: Record<string, unknown> = {}): Message => ({
    id, charId: 'host', role: 'assistant', type: 'text', content: `第${id}段`, timestamp: 1_700_000_000_000 + id * 60_000,
    metadata: { source: 'date', dateStoryId: 's1', ...(stage ? { dateOnStage: stage } : {}), ...extra },
} as Message);
const char = (id: string, name: string, on = true): CharacterProfile => ({ id, name, memoryPalaceEnabled: on } as CharacterProfile);
const chars = [char('host', '林知夏'), char('g1', '沈晏'), char('g2', '阿澈'), char('g3', '小芸', false)];
const config: DatePalaceConfig = { embedding: { baseUrl: 'https://e.test/v1', apiKey: 'k', model: 'emb', dimensions: 8 }, llm: { baseUrl: 'https://l.test/v1', apiKey: 'k', model: 'l' } };
const configFor = (c: CharacterProfile) => (c.memoryPalaceEnabled ? config : null);

// 1–3 四個人都在；4 阿澈先走了；5 小芸也不在
const msgs = [
    row(1, ['host', 'g1', 'g2', 'g3']),
    row(2, ['host', 'g1', 'g2', 'g3']),
    row(3, ['host', 'g1', 'g2', 'g3']),
    row(4, ['host', 'g1', 'g3']),
    row(5, ['host', 'g1']),
];

describe('誰收得到這段總結', () => {
    it('每一則都在場＝full，只在場一部分＝partial，都不在＝absent；範圍照那段總結', () => {
        expect(summaryAudience(story(), msgs)).toEqual({ g1: 'full', g2: 'partial', g3: 'partial' });
        expect(summaryAudience(story(), msgs, { from: 1, to: 3 })).toEqual({ g1: 'full', g2: 'full', g3: 'full' });
        expect(summaryAudience(story(), msgs, { from: 5, to: 5 })).toEqual({ g1: 'full', g2: 'absent', g3: 'absent' });
        // 加人之前只有主角的那幾段（沒有名單）：其他人沒看到
        expect(summaryAudience(story(), [row(1), ...msgs], { from: 1, to: 2 })).toEqual({ g1: 'partial', g2: 'partial', g3: 'partial' });
    });

    it('一對一、演的那場：誰都不送', () => {
        expect(summaryAudience(story({ cast: undefined }), msgs)).toEqual({});
        expect(summaryAudience(story({ fiction: true }), msgs)).toEqual({});
    });

    it('要送的＝全程在場又開了宮殿；沒開的、只在場一部分的照實列出來', () => {
        const plan = planSummaryGuests({ story: story(), messages: msgs, range: { from: 1, to: 4 }, characters: chars, configFor });
        expect(plan.send.map(g => g.char.id)).toEqual(['g1']);
        expect(plan.off.map(c => c.id)).toEqual(['g3']);
        expect(plan.partial.map(c => c.id)).toEqual(['g2']);
        // 角色卡刪了：跳過
        const gone = planSummaryGuests({ story: story(), messages: msgs, range: { from: 1, to: 3 }, characters: chars.filter(c => c.id !== 'g2'), configFor });
        expect(gone.send.map(g => g.char.id)).toEqual(['g1']);
    });
});

describe('每一位的狀態', () => {
    const summary = { text: '他們沿著河堤走到天黑。' } as DateStorySummary;
    const palace = { ids: new Set(['m1']), dateNodes: [] };

    it('跟主角那幾格同一套判斷：存了／宮殿裡找不到／很像沒存／排隊中／還沒送', () => {
        const target = { ...summary, palaceGuests: { g1: { at: 1, memoryId: 'm1' }, g2: { at: 1, memoryId: 'gone' }, g3: { dup: { why: 'judged' as const, at: 1 } }, g4: { queuedAt: 1 } } };
        expect(guestPalaceState(target, 'g1', palace)).toBe('in');
        expect(guestPalaceState(target, 'g2', palace)).toBe('missing');
        expect(guestPalaceState(target, 'g3', palace)).toBe('dup');
        expect(guestPalaceState(target, 'g4', palace)).toBe('queued');
        expect(guestPalaceState(target, 'g5', palace)).toBe('none');
        // 還沒讀到快照：照打的勾
        expect(guestPalaceState(target, 'g2', null)).toBe('in');
    });

    it('送完要記的：存了記 at 與記憶 id、很像記 dup、出錯不記', () => {
        expect(guestResultState({ stored: 1, skipped: 0, nodeId: 'n1' }, 5)).toEqual({ at: 5, memoryId: 'n1' });
        expect(guestResultState({ stored: 0, skipped: 1, dupOf: { memoryId: 'o1', why: 'judged' } }, 5)).toEqual({ dup: { memoryId: 'o1', why: 'judged', at: 5 } });
        expect(guestResultState({ stored: 0, skipped: 0, error: 'lock' }, 5)).toBeNull();
    });

    it('合併：蓋上去、undefined 拿掉那格、null 拿掉那一位、全空回 undefined', () => {
        const prev = { g1: { dup: { why: 'judged' as const, at: 1 }, queuedAt: 2 } };
        expect(mergeGuestStates(prev, { g1: { at: 3, memoryId: 'm', dup: undefined, queuedAt: undefined } })).toEqual({ g1: { at: 3, memoryId: 'm' } });
        expect(mergeGuestStates(prev, { g1: null })).toBeUndefined();
        expect(mergeGuestStates(undefined, { g2: { queuedAt: 9 } })).toEqual({ g2: { queuedAt: 9 } });
    });

    it('畫面一行一位、照名單排；按「送給」送還沒送、找不到的', () => {
        const plan = planSummaryGuests({ story: story(), messages: msgs, range: { from: 1, to: 4 }, characters: chars, configFor });
        const rows = summaryGuestRows({ story: story(), target: summary, plan, palaceOf: () => null });
        expect(rows.map(r => [r.char.id, r.state])).toEqual([['g1', 'none'], ['g2', 'partial'], ['g3', 'off']]);
        expect(guestsToSend(rows)).toEqual(['g1']);
    });
});

describe('好幾個人一起問存前檢查', () => {
    const at = (d: number) => new Date(2026, 11, d, 12).getTime();
    const mem = (id: string, charId: string, content: string): MemoryNode => ({
        id, charId, content, room: 'living_room', tags: ['見面'], importance: 6, mood: 'neutral',
        embedded: false, createdAt: at(20), lastAccessedAt: at(20), accessCount: 0,
    });
    const text = '〔見面〈河堤散步〉的劇情摘要〕他們沿著河堤走到天黑。';
    const cands: NearDupCandidate[] = [
        { node: mem('n0', 'g1', text), matches: [], ownerName: '沈晏' },
        { node: mem('n1', 'g2', text), matches: [], ownerName: '阿澈' },
    ];
    const links = [mem('l0', 'g1', '沈晏上週的事'), mem('l1', 'g2', '阿澈上週的事')];

    it('提示詞：每組標是誰的、L 也標、只能連自己的；分類照每組那一位的角度', () => {
        const prompt = buildNearDupPrompt(cands, undefined, at(28), links, { userLabel: '小雨', importance: [4, 8] }, { summary: {} });
        expect(prompt).toContain('N0（新・沈晏的記憶）');
        expect(prompt).toContain('N1（新・阿澈的記憶）');
        expect(prompt).toContain('L0（沈晏的）');
        expect(prompt).toContain('L1（阿澈的）');
        expect(prompt).toContain('不同人的記憶不互連');
        expect(prompt).toContain('下面的「我」是每組標的那一位');
        expect(prompt).not.toContain('下面的「我」是記憶的主人');
    });

    it('讀回覆：連到別人的舊記憶的關聯丟掉，各自的分類照收', () => {
        const out = parseNearDupReply([
            { n: 'N0', verdict: 'new', links: [{ to: 'L0', type: 'person' }, { to: 'L1', type: 'person' }], room: 'living_room', importance: 6 },
            { n: 'N1', verdict: 'new', links: [{ to: 'L0', type: 'causal' }], room: 'bedroom', importance: 7 },
        ], cands, links, { importance: [4, 8] }, {});
        expect(out.get('n0')?.links?.map(l => l.targetId)).toEqual(['l0']);
        expect(out.get('n1')?.links || []).toEqual([]);
        expect(out.get('n1')?.meta?.room).toBe('bedroom');
    });
});

describe('importDateStorySummaryForOwners（走真庫）：好幾位併一次', () => {
    const emb = { baseUrl: 'https://e.test/v1', apiKey: 'k', model: 'emb', dimensions: 8 };
    const llm = { baseUrl: 'https://l.test/v1', apiKey: 'k', model: 'l' };
    const vector = Array.from({ length: 8 }, (_, i) => (i + 1) / 10);
    const json = (body: unknown) => new Response(JSON.stringify(body), { status: 200, headers: { 'Content-Type': 'application/json' } });
    const content = '〔見面〈河堤散步〉的劇情摘要〕12月5日，他們沿著河堤走到天黑，阿澈先回去了。';

    it('一次向量化、一次存前檢查替兩位各存一條；記那條線、提到誰；再送一次一模一樣的不問模型', async () => {
        const { importDateStorySummaryForOwners } = await import('./memoryPalace/pipeline');
        const { MemoryNodeDB } = await import('./memoryPalace/db');
        const realFetch = globalThis.fetch;
        const calls = { emb: 0, llm: 0 };
        const prompts: string[] = [];
        globalThis.fetch = vi.fn(async (url: any, init?: any) => {
            const body = JSON.parse(String(init?.body));
            if (String(url).includes('/embeddings')) {
                calls.emb++;
                const inputs = Array.isArray(body.input) ? body.input : [body.input];
                return json({ data: inputs.map((_: unknown, index: number) => ({ index, embedding: vector })) });
            }
            calls.llm++;
            prompts.push(body.messages[0].content);
            return json({ choices: [{ message: { content: JSON.stringify([{ n: 'N0', verdict: 'new', importance: 7 }, { n: 'N1', verdict: 'new', importance: 6 }]) } }] });
        }) as any;
        try {
            const owners = [
                { charId: 'mg1', charName: '沈晏', embeddingConfig: emb, aboutIds: ['host', 'mg2'], personaKey: 'pB' },
                { charId: 'mg2', charName: '阿澈', embeddingConfig: emb, aboutIds: ['host', 'mg1'] },
            ];
            const input = { content, happenedAt: new Date(2026, 11, 20, 12).getTime(), tags: ['河堤散步'], userName: '小雨', source: { kind: 'date' as const, label: '河堤散步', refId: 's1', overview: true, cast: ['host', 'mg1', 'mg2'] } };
            const first = await importDateStorySummaryForOwners(owners, input, llm);
            expect(first.mg1.stored).toBe(1);
            expect(first.mg2.stored).toBe(1);
            expect(calls).toEqual({ emb: 1, llm: 1 });
            expect(prompts[0]).toContain('沈晏的記憶');
            expect(prompts[0]).toContain('阿澈的記憶');
            const a = (await MemoryNodeDB.getByCharId('mg1'))[0];
            const b = (await MemoryNodeDB.getByCharId('mg2'))[0];
            expect(a.personaKey).toBe('pB');
            expect(b.personaKey).toBeUndefined();
            expect(a.aboutIds).toEqual(['host', 'mg2']);
            expect(a.importance).toBe(7);
            expect(b.importance).toBe(6);
            expect(a.source?.cast).toEqual(['host', 'mg1', 'mg2']);

            const again = await importDateStorySummaryForOwners(owners, input, llm);
            expect(again.mg1.stored).toBe(0);
            expect(again.mg1.dupOf?.why).toBe('identical');
            expect(again.mg2.dupOf?.why).toBe('identical');
            expect(calls.llm).toBe(1);
        } finally {
            globalThis.fetch = realFetch;
        }
    });
});
