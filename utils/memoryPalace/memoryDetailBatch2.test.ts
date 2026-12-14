/**
 * 記憶宮殿細節第 2 批（plans/memory-palace-detail.md 第 3 節）：
 * 群聊、角色私聊一次寫好幾個人；存前檢查好幾個人併一次；見面完結時照場景整理；總結改成總覽。
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { DateStory, Message } from '../../types';
import type { MemoryNode } from './types';
import { safeFetchJson } from '../safeApi';
import {
    buildPerspectiveRules, extractPerspectives, parsePerspectiveReply, planPerspectiveWindows, type PerspectiveInput,
} from './perspectiveExtraction';
import { buildNearDupPrompt, type NearDupCandidate } from './nearDuplicate';
import { vectorizeAndStoreMany } from './vectorStore';
import { MemoryNodeDB } from './db';
import { chunkOwners, groupLineOf, nextGroupThrough } from './groupPipeline';
import { handledByGroupPalace } from './pipeline';
import { pairLinesAsMessages } from '../pairChatRun';
import { dateStoryPalaceDue, DATE_PALACE_RETRY_MS, DATE_STALE_MS } from '../dateStoryPalace';
import { datePalaceSummaryContent, datePalaceSummarySource } from '../dateSummaryPalace';
import { parseTranscript } from '../relationshipChat';

vi.mock('../safeApi', async importOriginal => ({ ...(await importOriginal<typeof import('../safeApi')>()), safeFetchJson: vi.fn() }));
const fetchJson = vi.mocked(safeFetchJson);

beforeEach(() => { fetchJson.mockReset(); });
afterEach(() => { vi.unstubAllGlobals(); });

const at = (d: number, h: number, m = 0) => new Date(2026, 11, d, h, m).getTime();
const msg = (id: number, charId: string, content: string, timestamp: number, extra: Partial<Message> = {}): Message => ({
    id, charId, role: 'assistant', type: 'text', content, timestamp, ...extra,
} as Message);
const reply = (items: unknown[], finish = 'stop') => ({ choices: [{ message: { content: JSON.stringify(items) }, finish_reason: finish }] });

const owners = [{ id: 'c-lin', name: '林夏' }, { id: 'c-zhou', name: '周遠', aliases: ['阿遠'] }];
const speaker: Record<string, string> = { 'c-lin': '林夏', 'c-zhou': '周遠' };
const groupMsgs = [
    msg(1, 'c-lin', '今天面試沒過', at(3, 20, 0), { role: 'user' } as any),
    msg(2, 'c-lin', '下次一定行', at(3, 20, 5)),
    msg(3, 'c-zhou', '我打給你', at(3, 20, 6)),
    // 隔了一天：另一場
    msg(4, 'c-zhou', '早安', at(4, 9, 0)),
];
const baseInput = (over: Partial<PerspectiveInput> = {}): PerspectiveInput => ({
    messages: groupMsgs,
    owners,
    lineOf: groupLineOf(m => (m.role === 'user' ? '小雨' : speaker[m.charId] || '群友')),
    setting: { kind: 'group', label: '夜貓群', refId: 'g1' },
    intro: '下面是群聊【夜貓群】的聊天記錄。',
    userLabel: '小雨',
    people: owners,
    llm: { baseUrl: 'https://llm.invalid', apiKey: 'k', model: 'm' },
    meta: { appName: '記憶宮殿', purpose: '群記憶整理' },
    ...over,
});

describe('一次寫好幾個人：場景與提示詞', () => {
    it('照時間切場景、標頭帶群名、條數是每個人的', () => {
        const windows = planPerspectiveWindows(baseInput());
        expect(windows).toHaveLength(1);
        expect(windows[0].map(s => s.messages.map(m => m.id))).toEqual([[1, 2, 3], [4]]);
        expect(windows[0][0]).toMatchObject({ kind: 'group', label: '夜貓群', refId: 'g1' });
    });

    it('規則：每條屬於一個人、各寫各的、角色私聊多話題盒', () => {
        const group = buildPerspectiveRules(baseInput());
        expect(group).toContain('who 寫這條是誰的記憶（林夏、周遠 其中一位）');
        expect(group).toContain('小雨（用戶）直接寫「小雨」');
        expect(group).not.toContain('話題盒');
        const pair = buildPerspectiveRules(baseInput({ setting: { kind: 'pair', label: '林夏與周遠', refId: 'pair~a~b' }, userLabel: undefined, topics: true }));
        expect(pair).toContain('這段聊天用戶不在場');
        expect(pair).toContain('**話題盒**');
    });
});

describe('一次寫好幾個人：讀回覆', () => {
    it('照 who 分給每個人（別名也認得），話題盒另外收，來源與提到的人照本機回填', () => {
        const scenes = planPerspectiveWindows(baseInput())[0];
        const out = parsePerspectiveReply([
            { who: '林夏', topic: '這段我們聊到面試。' },
            { who: '林夏', scene: 'S1', content: '12月3日晚上小雨說面試沒過，我只回了一句。', people: ['小雨', '周遠'], room: 'user_room', importance: 6, date: '2026-12-03' },
            { who: '阿遠', scene: 'S2', content: '12月4日早上我在群裡說早安。', people: [], room: 'living_room', importance: 2, date: '2026-12-04' },
            { who: '路人', scene: 'S1', content: '不是成員的不收', room: 'living_room' },
        ], scenes, { owners, userLabel: '小雨', people: owners });
        expect(out.topics).toEqual({ 'c-lin': '這段我們聊到面試。' });
        expect(out.byOwner['c-lin']).toHaveLength(1);
        expect(out.byOwner['c-lin'][0]).toMatchObject({ charId: 'c-lin', aboutIds: ['c-zhou'], source: { kind: 'group', label: '夜貓群', refId: 'g1' } });
        expect(out.byOwner['c-lin'][0].source?.lastMsgId).toBe(3);
        expect(out.byOwner['c-zhou'][0]).toMatchObject({ charId: 'c-zhou', source: { kind: 'group', firstMsgId: 4 } });
        expect(Object.keys(out.byOwner)).toEqual(['c-lin', 'c-zhou']);
    });

    it('被截斷：寫完的照收，沒寫到的場景補送一次；補送還是沒寫到就回 uncoveredFromId', async () => {
        fetchJson
            .mockResolvedValueOnce(reply([{ who: '林夏', scene: 'S1', content: '一', room: 'living_room', date: '2026-12-03' }], 'length'))
            .mockResolvedValueOnce(reply([], 'length'));
        const result = await extractPerspectives(baseInput());
        expect(fetchJson).toHaveBeenCalledTimes(2);
        expect(result.truncated).toBe(true);
        expect(result.byOwner['c-lin']).toHaveLength(1);
        expect(result.uncoveredFromId).toBe(4);
        expect(result.coveredIds).toEqual([1, 2, 3]);
    });

    it('請求失敗：一條都不收，從這一窗開頭算沒寫到', async () => {
        fetchJson.mockRejectedValue(new Error('down'));
        const result = await extractPerspectives(baseInput());
        expect(result).toMatchObject({ failed: true, uncoveredFromId: 1, coveredIds: [], byOwner: {} });
    });
});

describe('存前檢查：好幾個人併一次', () => {
    const mem = (id: string, charId: string, content = id): MemoryNode => ({
        id, charId, content, room: 'living_room', tags: [], importance: 5, mood: 'neutral',
        embedded: false, createdAt: at(3, 12), lastAccessedAt: 0, accessCount: 0,
    });

    it('提示詞每組標是誰的記憶，說明不同人記同一件事不算重複；不帶 L 清單', () => {
        const cands: NearDupCandidate[] = [
            { node: mem('n0', 'a'), matches: [{ node: mem('o0', 'a'), similarity: 0.85 }], ownerName: '林夏' },
            { node: mem('n1', 'b'), matches: [{ node: mem('o1', 'b'), similarity: 0.83 }], ownerName: '周遠' },
        ];
        const prompt = buildNearDupPrompt(cands, undefined, at(10, 12));
        expect(prompt).toContain('林夏、周遠各自的記憶');
        expect(prompt).toContain('N0（新・林夏的記憶）');
        expect(prompt).toContain('N1（新・周遠的記憶）');
        expect(prompt).toContain('不同人記同一件事不算重複');
        expect(prompt).not.toContain('最近的記憶');
        // 只有一個人時跟以前一樣
        expect(buildNearDupPrompt([{ node: mem('n0', 'a'), matches: [{ node: mem('o0', 'a'), similarity: 0.85 }] }], '林夏', at(10, 12))).toContain('N0（新）');
    });

    it('兩個人各自跟自己的宮殿比，很像的一起送一次', async () => {
        const seed = async (charId: string, id: string) => MemoryNodeDB.saveVectorizedMany([{
            node: { ...mem(id, charId, `舊的 ${id}`), embedded: true }, vector: { memoryId: id, charId, vector: [1, 0], dimensions: 2, model: 'm' },
        }]);
        await seed('many-a', 'many-old-a');
        await seed('many-b', 'many-old-b');
        // cos ≈ 0.85：兩個人各一條落在要問的那一段
        vi.stubGlobal('fetch', vi.fn(async () => ({ ok: true, json: async () => ({ data: [[0.85, 0.527], [0.85, -0.527]].map((embedding, index) => ({ index, embedding })) }) })));
        fetchJson.mockResolvedValue(reply([
            { n: 'N0', verdict: 'dup', target: 'O0' },
            { n: 'N1', verdict: 'new' },
        ]));
        const emb = { baseUrl: 'https://emb.invalid', apiKey: 'k', model: 'm', dimensions: 2 };
        const results = await vectorizeAndStoreMany([
            { nodes: [mem('many-1', 'many-a')], embeddingConfig: emb, ownerName: '林夏' },
            { nodes: [mem('many-2', 'many-b')], embeddingConfig: emb, ownerName: '周遠' },
        ], { nearDup: { llm: { baseUrl: 'https://llm.invalid', apiKey: 'k', model: 'm' } } });
        expect(fetchJson).toHaveBeenCalledTimes(1);
        const prompt = (JSON.parse((fetchJson.mock.calls[0][1] as any).body).messages[0].content) as string;
        expect(prompt).toContain('（新・林夏的記憶）');
        expect(results.map(r => [r.stored, r.skipped])).toEqual([[0, 1], [1, 0]]);
        expect(await MemoryNodeDB.getById('many-1')).toBeUndefined();
        expect((await MemoryNodeDB.getById('many-2'))?.charId).toBe('many-b');
    });

    it('一個人向量化失敗不連累別人', async () => {
        const good = { baseUrl: 'https://emb-good.invalid', apiKey: 'k', model: 'm', dimensions: 2 };
        const bad = { baseUrl: 'https://emb-bad.invalid', apiKey: 'k', model: 'm', dimensions: 2 };
        vi.stubGlobal('fetch', vi.fn(async (url: string) => (String(url).includes('emb-bad')
            ? { ok: false, status: 500, text: async () => 'down', json: async () => ({}) }
            : { ok: true, json: async () => ({ data: [{ index: 0, embedding: [0, 1] }] }) })));
        const results = await vectorizeAndStoreMany([
            { nodes: [mem('solo-ok', 'solo-a')], embeddingConfig: good },
            { nodes: [mem('solo-bad', 'solo-b')], embeddingConfig: bad },
        ]);
        expect(results[0].stored).toBe(1);
        expect(results[0].error).toBeUndefined();
        expect(results[1].error).toBeInstanceOf(Error);
        expect(await MemoryNodeDB.getById('solo-bad')).toBeUndefined();
    });
});

describe('群聊', () => {
    it('超過 6 位就拆、照順序', () => {
        expect(chunkOwners([1, 2, 3, 4, 5, 6, 7, 8]).map(c => c.length)).toEqual([6, 2]);
        expect(chunkOwners([1, 2])).toEqual([[1, 2]]);
    });

    it('水位線：全部寫到推到最後；有沒寫到的停在它前面；前面沒有就不動', () => {
        expect(nextGroupThrough(groupMsgs, undefined, 0)).toBe(4);
        expect(nextGroupThrough(groupMsgs, 4, 0)).toBe(3);
        expect(nextGroupThrough(groupMsgs, 1, 0)).toBe(0);
    });

    it('一行：圖片、表情、紅包換成說明', () => {
        const line = groupLineOf(() => '林夏');
        expect(line(msg(1, 'x', 'blob:abc', 0, { type: 'image' } as any))).toBe('林夏: [圖片]');
        expect(line(msg(2, 'x', '', 0, { type: 'transfer', metadata: { amount: 8.8 } } as any))).toBe('林夏: [紅包: 8.8]');
    });

    it('群聊那條寫好的話題盒卡片，私聊整理不再拿它寫一次', () => {
        const card = (palaceByGroup?: boolean) => msg(1, 'c', '[群聊公共話題盒]', 0, {
            role: 'system', type: 'group_topic_card', metadata: { groupTopicBox: { id: 'b', palaceByGroup } },
        } as any);
        expect(handledByGroupPalace(card(true))).toBe(true);
        expect(handledByGroupPalace(card())).toBe(false);
        expect(handledByGroupPalace(msg(2, 'c', '你好', 0))).toBe(false);
    });
});

describe('角色私聊：腳本換回訊息', () => {
    const a = { id: 'pa' };
    const b = { id: 'pb' };
    const stored = [
        msg(10, 'pair~pa~pb', '早\n今天去哪', at(5, 9), { metadata: { pairSpeakerId: 'pa' } } as any),
        msg(11, 'pair~pa~pb', '海邊', at(5, 9, 2), { metadata: { pairSpeakerId: 'pb' } } as any),
    ];

    it('行數對得上：每一行帶回時間和說話的人，id 是行號＋1', () => {
        const lines = parseTranscript('我: 早\n今天去哪\n對方: 海邊');
        const out = pairLinesAsMessages(lines, stored, a, b);
        expect(out.map(m => [m.id, m.content, m.timestamp, m.metadata?.pairSpeakerId])).toEqual([
            [1, '早', at(5, 9), 'pa'], [2, '今天去哪', at(5, 9), 'pa'], [3, '海邊', at(5, 9, 2), 'pb'],
        ]);
    });

    it('對不起來就照腳本排、沒有時間', () => {
        const lines = parseTranscript('我: 早\n對方: 海邊\n我: 好');
        const out = pairLinesAsMessages(lines, stored, a, b);
        expect(out.map(m => [m.timestamp, m.metadata?.pairSpeakerId])).toEqual([[0, 'pa'], [0, 'pb'], [0, 'pa']]);
    });
});

describe('見面', () => {
    const story = (over: Partial<DateStory> = {}): DateStory => ({ id: 's1', charId: 'c', status: 'ongoing', createdAt: 1, updatedAt: 1, title: '雨夜的書店', ...over });
    const last = [msg(5, 'c', '晚安', at(6, 22))];

    it('完結了、或放了超過一天才整理；整理過的、剛失敗的不重來', () => {
        const now = at(6, 23);
        expect(dateStoryPalaceDue(story({ status: 'completed' }), last, now)).toBe(true);
        expect(dateStoryPalaceDue(story(), last, now)).toBe(false);
        expect(dateStoryPalaceDue(story(), last, at(6, 22) + DATE_STALE_MS)).toBe(true);
        expect(dateStoryPalaceDue(story({ status: 'completed', palaceExtractedThroughId: 5 }), last, now)).toBe(false);
        expect(dateStoryPalaceDue(story({ status: 'completed', palaceTriedAt: now - 1000 }), last, now)).toBe(false);
        expect(dateStoryPalaceDue(story({ status: 'completed', palaceTriedAt: now - DATE_PALACE_RETRY_MS }), last, now)).toBe(true);
        expect(dateStoryPalaceDue(story({ status: 'completed' }), [], now)).toBe(false);
    });

    it('總結送進宮殿標成總覽', () => {
        expect(datePalaceSummaryContent(story(), ' 兩人在書店躲雨。 ', true)).toBe('〔見面〈雨夜的書店〉的故事總覽〕兩人在書店躲雨。');
        expect(datePalaceSummaryContent(story(), '一段', false)).toBe('〔見面〈雨夜的書店〉的劇情摘要〕一段');
        expect(datePalaceSummarySource(story())).toEqual({ kind: 'date', label: '雨夜的書店', refId: 's1', overview: true });
    });
});
