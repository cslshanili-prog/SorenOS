import { beforeEach, describe, expect, it, vi } from 'vitest';

import type { Message } from '../../types';
import { safeFetchJson } from '../safeApi';
import { extractMemoriesFromBuffer, looksTruncated, planExtractionWindows } from './extraction';

vi.mock('../safeApi', () => ({ safeFetchJson: vi.fn() }));
const fetchJson = vi.mocked(safeFetchJson);

const llm = { baseUrl: 'https://memory.test/v1', apiKey: 'k', model: 'm' };
const T0 = new Date(2026, 11, 3, 20, 0).getTime();
const HOUR = 60 * 60 * 1000;

const messages: Message[] = [
    { id: 11, charId: 'c1', role: 'user', type: 'text', content: '晚安前想跟你說，阿哲今天又找你麻煩了嗎', timestamp: T0 },
    { id: 12, charId: 'c1', role: 'assistant', type: 'text', content: '他說我只會照譜彈', timestamp: T0 + 60_000 },
    {
        id: 13, charId: 'c1', role: 'user', type: 'text', content: '這本詩集是你的字嗎', timestamp: T0 + 5 * HOUR,
        metadata: { source: 'date', dateStoryId: 'story-1' },
    },
    {
        id: 14, charId: 'c1', role: 'assistant', type: 'text', content: '是十年前寫的', timestamp: T0 + 5 * HOUR + 60_000,
        metadata: { source: 'date', dateStoryId: 'story-1' },
    },
];
const people = [{ id: 'c1', name: '凜' }, { id: 'c2', name: '阿哲', aliases: ['哲哥'] }];

const memory = (scene: string, content: string, extra: Record<string, unknown> = {}) => ({
    scene, content, room: 'living_room', importance: 5, mood: 'neutral', tags: ['t'], date: '2026-12-03', ...extra,
});
const reply = (items: unknown[], finish = 'stop', raw?: string) => ({
    choices: [{ message: { content: raw ?? JSON.stringify(items) }, finish_reason: finish }],
}) as any;
const sentBody = (call = 0) => JSON.parse(String((fetchJson.mock.calls[call][1] as RequestInit).body));

describe('照場景整理', () => {
    beforeEach(() => { localStorage.clear(); fetchJson.mockReset(); });

    it('送出去的是照場景分好的原文，見面帶故事名', async () => {
        fetchJson.mockResolvedValue(reply([]));
        await extractMemoriesFromBuffer(messages, 'c1', '凜', llm, undefined, 'Liora', [], [], { sceneLabels: { 'date:story-1': '雨夜的書店' } });
        const text: string = sentBody().messages[1].content;
        expect(text).toMatch(/### 場景 S1｜私聊｜2026-12-03 20:00～20:01｜約 \d+ 字｜通常寫 0–1 條/);
        expect(text).toContain('### 場景 S2｜見面〈雨夜的書店〉｜2026-12-04 01:00～01:01');
        expect(text).toContain('[M2]');
        expect(sentBody().max_tokens).toBe(16000);
        expect(sentBody().messages[0].content).toContain('**別人的事也要記**');
    });

    it('來源、時間、原文範圍照本機回填；people 認成角色 id，認不出的留名字', async () => {
        fetchJson.mockResolvedValue(reply([
            memory('S1', 'Liora 問我阿哲是不是又找我麻煩', { people: ['Liora', '哲哥', '小玫'] }),
            memory('S2', '在舊書店 Liora 翻到我十年前的字', { people: ['凜', 'Liora'], date: '2026-12-04' }),
        ]));
        const result = await extractMemoriesFromBuffer(messages, 'c1', '凜', llm, undefined, 'Liora', [], [], {
            people, sceneLabels: { 'date:story-1': '雨夜的書店' },
        });
        expect(result.uncoveredFromId).toBeUndefined();
        expect(result.memories[0].source).toEqual({ kind: 'chat', start: T0, end: T0 + 60_000, firstMsgId: 11, lastMsgId: 12 });
        expect(result.memories[0].aboutIds).toEqual(['c2']);
        expect(result.memories[0].aboutNames).toEqual(['小玫']);
        expect(result.memories[1].source).toMatchObject({ kind: 'date', refId: 'story-1', label: '雨夜的書店', firstMsgId: 13, lastMsgId: 14 });
        expect(result.memories[1]).not.toHaveProperty('aboutIds');
    });

    it('被截斷時丟掉最後那場沒寫完的、只把沒寫到的場景補送一次', async () => {
        const cut = JSON.stringify([memory('S1', '第一場'), memory('S2', '第二場寫一半')]).slice(0, -30);
        fetchJson
            .mockResolvedValueOnce(reply([], 'length', cut))
            .mockResolvedValueOnce(reply([memory('S1', '第二場完整')]));
        const result = await extractMemoriesFromBuffer(messages, 'c1', '凜', llm, undefined, 'Liora');
        expect(fetchJson).toHaveBeenCalledTimes(2);
        expect(sentBody(1).messages[1].content).not.toContain('晚安前');
        expect(sentBody(1).messages[1].content).toContain('### 場景 S1｜見面');
        expect(result.truncated).toBe(true);
        expect(result.uncoveredFromId).toBeUndefined();
        expect(result.memories.map(m => [m.content, m.source?.kind])).toEqual([['第一場', 'chat'], ['第二場完整', 'date']]);
    });

    it('補送也截斷：沒寫到的從哪則開始交回去，水位線不推過它', async () => {
        const three: Message[] = [
            ...messages,
            { id: 15, charId: 'c1', role: 'user', type: 'text', content: '隔天的事', timestamp: T0 + 30 * HOUR },
        ];
        fetchJson
            .mockResolvedValueOnce(reply([], 'length', JSON.stringify([memory('S1', '一'), memory('S2', '二')])))
            // 補送 S2、S3：S1（=原本的 S2）被截在第一場就收下，S3 沒寫到
            .mockResolvedValueOnce(reply([], 'length', JSON.stringify([memory('S1', '二（補）')])));
        const result = await extractMemoriesFromBuffer(three, 'c1', '凜', llm, undefined, 'Liora');
        expect(fetchJson).toHaveBeenCalledTimes(2);
        expect(result.memories.map(m => m.content)).toEqual(['一', '二（補）']);
        expect(result.uncoveredFromId).toBe(15);
    });

    it('請求本身失敗：整窗沒寫到', async () => {
        fetchJson.mockRejectedValue(new Error('boom'));
        const result = await extractMemoriesFromBuffer(messages, 'c1', '凜', llm, undefined, 'Liora');
        expect(result).toMatchObject({ memories: [], failed: true, uncoveredFromId: 11 });
    });
});

describe('截斷判斷與裝窗', () => {
    it('finish_reason 或尾巴沒收完才算截斷；後面多一句話不算', () => {
        expect(looksTruncated('[]', 'length')).toBe(true);
        expect(looksTruncated('[{"a":1}]', 'stop')).toBe(false);
        expect(looksTruncated('[{"a":1}]\n以上是記憶。', 'stop')).toBe(false);
        expect(looksTruncated('[{"a":1,"tags":["x"]},{"a":', 'stop')).toBe(true);
        expect(looksTruncated('[{"a":1},{"b"', undefined)).toBe(true);
        expect(looksTruncated('沒有記憶', undefined)).toBe(false);
    });

    it('一窗裝不下就分好幾窗，場景不拆', () => {
        const windows = planExtractionWindows(messages, '凜', 'Liora', { windowChars: 60 });
        expect(windows.length).toBeGreaterThan(1);
        expect(windows.flat().flatMap(s => s.messages.map(m => m.id))).toEqual([11, 12, 13, 14]);
    });
});
